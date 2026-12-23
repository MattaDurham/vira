"""Browse connected libraries in a room, independently of the concept index."""
import os
from pathlib import Path
from urllib.parse import quote

from qocha.config import EXCLUDE_DIRS

from . import data as crm, landgraph, lands, readinglist, retrieval, settings, textindex, vault


def _window(page, total):
    return max(0, min(page, (total - 1) // lands.PAGE))


def _page(rows, page, convert=lambda r: r):
    total = len(rows)
    page = _window(page, total)
    start = page * lands.PAGE
    return dict(total=total, page=page, size=lands.PAGE, warnings=[],
                items=[convert(r) for r in rows[start:start + lands.PAGE]])


def _card(kind, title, origin="Library", **fields):
    return dict(kind=kind, title=title, origin=origin, tags=[], images=[], **fields)


def _folder(title, shelf, **state):
    return _card("folder", title, destination=dict(shelf=shelf, **state))


def _scope(spec, rel, directory, policy):
    """Only configured trees and their navigation ancestors. Never follow links."""
    parts = rel.split("/") if rel else []
    if any(not p or p.startswith(".") or p in spec["excluded"] or p in EXCLUDE_DIRS or
           (os.name == "nt" and ":" in p) or "\\" in p or "\0" in p for p in parts):
        return False

    def includes(path, prefix):
        return not prefix or path == prefix or path.startswith(prefix + "/")

    if spec["dirs"] is not None and not any(
            includes(rel, d.rstrip("/")) or (directory and includes(d, rel))
            for d in spec["prefixes"]):
        return False
    if policy.for_model and not spec.get("model_exposure"):
        return False
    if policy.source_ids is not None and spec["id"] not in policy.source_ids:
        return False
    if directory and policy.path_prefixes:
        public = vault._public_path(spec, rel).rstrip("/")
        if any(includes(p, public) for p in policy.path_prefixes):
            return True
        if not rel:
            return False
    return not rel or vault._path_allowed(spec, rel, policy, actual=rel)


def _files(spec, folder, q, page):
    policy = vault._read_policy()
    root = spec["root"].resolve(strict=True)
    target = root / folder
    if (not _scope(spec, folder, True, policy) or target.resolve(strict=True) != target
            or not target.is_relative_to(root)):
        raise ValueError("Unknown folder")
    rows = []
    with os.scandir(target) as listing:
        for entry in listing:
            if q not in entry.name.casefold():
                continue
            directory = entry.is_dir(follow_symlinks=False)
            if not directory and not entry.is_file(follow_symlinks=False):
                continue
            rel = f"{folder}/{entry.name}" if folder else entry.name
            if _scope(spec, rel, directory, policy):
                rows.append((not directory, entry.name.casefold(), entry.name, rel))
    rows.sort()

    def card(row):
        file, _, name, rel = row
        if not file:
            return _folder(name, "files", source=spec["id"], folder=rel)
        return _file(spec, rel)

    return _page(rows, page, card)


def _file(spec, rel):
    public = vault._public_path(spec, rel)
    name = Path(rel).name
    key = {"path": public} if Path(name).suffix.lower() == ".md" else {"asset": public}
    return _card("note" if "path" in key else "asset", name, spec["name"],
                 match=rel, ref="file:" + public, **key)


def _messages(q, page, seq=None, uid=None):
    if not retrieval.allows_corpus("messages"):
        raise ValueError("Messages unavailable")
    where, args = [], []
    allowed = retrieval.request_for().policy.message_sources
    if allowed is not None:
        where.append("source IN " + landgraph._in(allowed))
        args.extend(allowed)
    if uid is not None:
        where.append("uid=?")
        args.append(uid)
    if seq is not None:
        where.append("seq=?")
        args.append(seq)
    if q:
        expression = lands._expression(q)
        if not expression:
            raise ValueError("Enter a word")
        where.append("seq IN (SELECT rowid FROM fts WHERE fts MATCH ?)")
        args.append(expression)
    clause = " WHERE " + " AND ".join(where) if where else ""
    with lands._open(textindex.DB) as con:
        con.execute("BEGIN")
        if seq is not None:
            row = con.execute("SELECT text FROM items" + clause, args).fetchone()
            if not row:
                raise ValueError("Unknown message")
            return dict(text=row[0] or "")
        total = con.execute("SELECT count(*) FROM items" + clause, args).fetchone()[0]
        page = _window(page, total)
        rows = con.execute("""SELECT seq,subject,source,from_me,sender_handle,
            datetime(date_ns/1000000000+978307200,'unixepoch','localtime'),text,uid FROM items"""
            + clause + " ORDER BY date_ns DESC,seq DESC LIMIT ? OFFSET ?",
            [*args, lands.PAGE, page * lands.PAGE])
        items = []
        for key, subject, source, sent, sender, when, body, identity in rows:
            origin = "Mail" if source == "email" else "Messages"
            who = "You" if sent else sender or origin
            items.append(_card("message", subject or who, origin, message=key, ref="message:" + (identity or ""),
                               match=lands._excerpt(body, q), blurb=f"{who} · {when or ''}"))
        return dict(items=items, page=page, total=total, size=lands.PAGE, warnings=[])


def _document(row):
    kind, loc = row["locator_kind"], row["locator"]
    item = _card("document", row["title"], "Reader", match=row.get("kind", ""),
                 ref="reader:" + row["id"])
    if kind == "vault":
        item.update(path=loc)
    elif kind == "plan":
        item.update(plan=row.get("ref") or loc)
    elif kind == "file":
        item.update(url="/api/reading/file/" + quote(row["id"], safe=""))
    elif kind == "url":
        item.update(url=loc if loc.startswith("/") and not loc.startswith("//") and "\\" not in loc
                    else lands._web(loc))
    return item


def _person(r):
    return _card("person", r["name"] or "Unnamed contact", "People", person=r["id"],
                 ref="people:" + str(r["id"]),
                 match=r["relationship_class"] or r["class_hint"] or "Contact")


def _resolve_file(path, sources):
    # Use the same public path format as vault._source_path. Resolve the
    # configured sources once per collection, not once per Reader entry.
    sid, rel = "primary", path
    if path.startswith(vault.SOURCE_PREFIX):
        sid, _, rel = path[len(vault.SOURCE_PREFIX):].partition("/")
    spec = sources.get(sid)
    if not spec or not rel or not _scope(spec, rel, False, vault._read_policy()):
        raise ValueError("File unavailable")
    root = spec["root"].resolve()
    target = root / rel
    if not target.is_relative_to(root) or target.resolve() != target or not target.is_file():
        raise ValueError("File unavailable")
    return _file(spec, rel)


def _readable(row, sources):
    if row["locator_kind"] == "file":
        return readinglist.source_path(row) is not None
    if row["locator_kind"] == "vault":
        try:
            _resolve_file(row["locator"], sources)
        except (OSError, RuntimeError, ValueError):
            return False
    return True


def resolve(ref):
    """Resolve a private model's source again under today's access rules."""
    shelf, _, key = ref.partition(":")
    if shelf == "message" and key:
        rows = _messages("", 0, uid=key)["items"]
        return rows[0] if rows else None
    if shelf == "people" and retrieval.allows_corpus("people"):
        return next((_person(r) for r in crm.search_people(limit=None)
                     if str(r["id"]) == key), None)
    sources = landgraph._sources()
    if shelf == "file":
        return _resolve_file(key, sources)
    if shelf == "reader":
        row = readinglist.get(key)
        if row and _readable(row, sources):
            return _document(row)
    return None


@settings.pinned()
def browse(shelf, source="", folder="", q="", page=0):
    q = q.strip().casefold()
    if shelf == "messages":
        return _messages(q, page)
    if shelf == "people" and retrieval.allows_corpus("people"):
        rows = crm.search_people(q, limit=None, sort="alpha")
        return _page(rows, page, _person)
    if shelf == "reader":
        # Keep every edition and room. Never send an external folder's path.
        sources = landgraph._sources()
        rows = [r for r in readinglist._load()["items"] if q in r["title"].casefold()
                and _readable(r, sources)]
        rows.sort(key=readinglist._newest_key, reverse=True)
        return _page(rows, page, _document)
    if shelf == "tags" and retrieval.allows_corpus("notes"):
        with lands._open(landgraph.DB) as con:
            sources = landgraph._active(con)
            rows = con.execute(f"""SELECT label,count(*) FROM labels JOIN nodes ON node=id
                WHERE src IN {landgraph._in(sources)} AND instr(label,?)>0
                GROUP BY label ORDER BY count(*) DESC,label""", [*sources, q]).fetchall()
            return _page(rows, page, lambda r: _folder(f"{r[0]} · {r[1]}", "tag", label=r[0]))
    sources = landgraph._sources() if retrieval.allows_corpus("notes") else {}
    if shelf == "files" and source in sources:
        return _files(sources[source], folder, q, page)
    if shelf != "library":
        raise ValueError("Unknown collection")
    rows = [_folder("All indexed notes and shared media", "index", kind="all")]
    rows.extend(_folder(s["name"], "files", source=s["id"]) for s in sources.values()
                if _scope(s, "", True, vault._read_policy()))
    rows.extend(_folder(title, "index", kind=kind) for kind, title in [
        ("note", "Indexed notes"), ("photo", "Photos"), ("video", "Videos"),
        ("audio", "Audio"), ("doc", "Shared documents"), ("link", "Links")])
    rows.extend([_folder("All indexed tags", "tags"), _folder("Reader", "reader"),
                 _folder("Messages and mail", "messages"), _folder("People", "people")])
    return _page([r for r in rows if q in r["title"].casefold()], page)
