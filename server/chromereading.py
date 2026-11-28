"""Chrome reading list capture: pages read in Chrome, saved into a vault.

The Chrome extension in bridge/chrome-reading-list/ reads the owner's Chrome
reading list (the chrome.readingList API; Python has no supported way in),
opens each unread page in a background tab, extracts the article with the
Obsidian Web Clipper's own library (Defuddle), and posts it here. This
module keeps what arrived, writes each page into the vault as a
Web-Clipper-shaped raw note (the same frontmatter fullingest writes for
reading-room items), and tells the extension which pages are saved so it
can mark them read in Chrome.

"Chrome reading list" is spelled out everywhere on purpose: in Vira,
"reading list" alone is the Reader's queue (server/readinglist.py).

Flow of one page:
  1. extension -> POST /api/chrome-reading/check  {urls}      which to send
  2. extension -> POST /api/chrome-reading/clip   {page}      receive()
  3. `python -m server.chromereading file` (a Forge Program card, or the
     Config card's Save now button)                          file_pending()
  4. extension -> check again; a "filed" url is marked read in Chrome only
     now, after its note exists. A crash anywhere in between leaves the
     Chrome entry unread, and the page is sent again and de-duplicated by
     its normalised url.

Store: data/chrome-reading/clips.json (one small entry per url, kept after
filing so a page left unread in Chrome is never saved twice) and
data/chrome-reading/bodies/<id>.md (the received text, deleted keep_days
after filing). The vault note is the record, so neither joins backup.FILES:
the store is rebuildable from the notes' chrome_reading_url frontmatter.

Statuses: received (waiting to be saved), filed (in the vault), thin (too
few words; held back and listed, never written, because a raw note cannot
be rewritten), failed (extraction failed; retried on later days), given_up
(failed on GIVE_UP_DAYS different days; listed, never dropped silently).

Pairing: the extension sends a token in X-Vira-Token, kept in the Keychain
(settings.keychain_service), never in config. The extension fetches it
itself (pair(), below) or the owner pastes one made on the Config card. The
routes also answer loopback callers only.

CLI:  python -m server.chromereading file     save every received page
      python -m server.chromereading status   counts, as JSON
      python -m server.chromereading prune    delete old received text
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets as _pysecrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from . import jsonstore, settings, vaultwrite
from . import secrets as keystore

ROOT = Path(__file__).resolve().parent.parent
STORE_DIR = ROOT / "data" / "chrome-reading"

# A page whose extraction failed on this many different days is given up,
# the Notes capture's rule: days, not tries, so a site that is down for an
# afternoon is not abandoned after three quick passes.
GIVE_UP_DAYS = 3
# 1.5 MB of Markdown: vaultwrite.write_note refuses notes over 4 MB, and the
# frontmatter and UTF-8 widening need headroom under that. A longer
# "article" is a page dump (an endless feed, a whole PDF viewer), which the
# ingest would not summarise usefully anyway, so it is cut and flagged.
MAX_BODY_CHARS = 1_500_000
# Bound on a page title or other one-line field, so a hostile page cannot
# put a megabyte into the store's index file.
MAX_FIELD_CHARS = 2_000
# Longest url kept; longer ones are tracking blobs, not addresses.
MAX_URL_CHARS = 4_000
# Pages listed per status in status(); the counts are always complete.
LIST_CAP = 50

STATUSES = ("received", "filed", "thin", "failed", "given_up")
TRACKING_PARAMS = re.compile(r"^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref_src)$", re.I)


# ------------------------------------------------------------------ store

def _clips_path():
    return STORE_DIR / "clips.json"


def _bodies_dir():
    return STORE_DIR / "bodies"


def _empty():
    return {"clips": {}, "last_check_in": "", "last_filed": ""}


def _load():
    state = jsonstore.read(_clips_path(), _empty())
    if not isinstance(state, dict) or not isinstance(state.get("clips"), dict):
        return _empty()
    return state


def _mutate(fn):
    return jsonstore.mutate(_clips_path(), fn, _empty(), ensure_ascii=False, indent=1)


def _now():
    return datetime.now(timezone.utc)


def _stamp(dt=None):
    return (dt or _now()).isoformat(timespec="seconds")


def _local_day(dt=None):
    """The owner's calendar day, for the retry rule (UTC stamps are stored;
    a day boundary is the local one)."""
    return (dt or _now()).astimezone().date().isoformat()


def normalise_url(url):
    """The url a page is known by: no fragment, no tracking parameters, a
    lower-case scheme and host. Two Chrome entries for one article (one
    from a newsletter link with utm_ tags) are one page."""
    raw = str(url or "").strip()[:MAX_URL_CHARS]
    parts = urlsplit(raw)
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        raise ValueError("only http and https pages can be captured")
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
                       if not TRACKING_PARAMS.match(k)])
    path = parts.path or "/"
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path, query, ""))


def clip_id(url):
    return hashlib.sha256(normalise_url(url).encode("utf-8")).hexdigest()[:16]


# ------------------------------------------------------------------ pairing

def _token_service():
    return settings.keychain_service("vira-chrome-reading")


def make_token():
    """A new pairing token; the old one stops working at once."""
    token = _pysecrets.token_urlsafe(24)
    storage = keystore.set(_token_service(), "extension", token)
    return {"token": token, "storage": storage}


def token_ok(given):
    stored = keystore.get(_token_service(), "extension", max_age=60)
    return bool(stored) and bool(given) and hmac.compare_digest(str(given), stored)


def paired():
    return bool(keystore.get(_token_service(), "extension", max_age=60))


# ------------------------------------------------------------------ automatic pairing
#
# Pasting a token into the extension's options page is a step people skip
# (the first install did: the extension loaded, never paired, and never
# called). So the extension asks for the token itself, and Vira hands it
# over only to a loopback call whose Origin is this install's own extension.
# A web page cannot set Origin to chrome-extension://..., so a site the
# owner visits cannot pair. Chrome names an unpacked extension after the
# folder it was loaded from, so Vira can compute the id it expects; an
# extension loaded from anywhere else is remembered as "asked" and allowed
# from the Config card (chrome_reading_extension_ids).

EXTENSION_DIR = ROOT / "bridge" / "chrome-reading-list"


def unpacked_extension_id(path):
    """The id Chrome gives an extension loaded unpacked from `path`: the
    first 128 bits of SHA-256 over the absolute path, each hex digit
    written as a letter a-p. (Chrome hashes the path's UTF-8 bytes on macOS
    and Linux; on Windows it hashes the wide string, so Windows installs
    allow their id from the Config card instead.)"""
    digest = hashlib.sha256(str(path).encode("utf-8")).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def allowed_extension_ids():
    ids = {unpacked_extension_id(EXTENSION_DIR)}
    ids.update(str(i).strip() for i in (_setting("chrome_reading_extension_ids") or [])
               if str(i).strip())
    return ids


def _origin_id(origin):
    m = re.fullmatch(r"chrome-extension://([a-p]{32})/?", str(origin or "").strip())
    return m.group(1) if m else ""


def pair(origin):
    """The pairing token for this install's extension, made on first ask.
    Returns {"token"} or {"refused", "extension_id"}; a refused extension id
    is remembered so the Config card can offer to allow it."""
    ext = _origin_id(origin)
    if not ext:
        return {"refused": "only the Vira Chrome extension can pair", "extension_id": ""}
    if ext not in allowed_extension_ids():
        def note(s):
            s["asked_by"] = {"extension_id": ext, "at": _stamp()}
        _mutate(note)
        return {"refused": "this extension is not allowed yet: allow it on Vira's "
                           "Config > Chrome reading list card", "extension_id": ext}
    token = keystore.get(_token_service(), "extension", max_age=60)
    if not token:
        token = make_token()["token"]

    def note(s):
        s["paired_by"] = {"extension_id": ext, "at": _stamp()}
        s.pop("asked_by", None)
    _mutate(note)
    return {"token": token}


# ------------------------------------------------------------------ settings

def _setting(key):
    return settings.get(key)


def extension_config():
    """What the extension reads on every check: the owner's choices live in
    Vira's settings, so the extension's own options are only the address and
    the token."""
    return {"after_filed": _setting("chrome_reading_after_filed"),
            "interval_min": int(_setting("chrome_reading_interval_min")),
            "per_pass": int(_setting("chrome_reading_per_pass"))}


# ------------------------------------------------------------------ the extension's two calls

def check(urls):
    """{url: status} for the urls the extension sees unread in Chrome.

    "new" means never received; "failed" may be sent again (the day rule
    is applied when the failure arrives). Every other status tells the
    extension to leave the page alone, or, for "filed", to apply the owner's
    after-filed choice."""
    statuses = {}
    clips = _load()["clips"]
    for url in list(urls or [])[:2000]:
        try:
            cid = clip_id(url)
        except ValueError:
            statuses[str(url)[:MAX_URL_CHARS]] = "unsupported"
            continue
        statuses[url] = clips.get(cid, {}).get("status", "new")

    def touch(s):
        s["last_check_in"] = _stamp()
    _mutate(touch)
    return {"statuses": statuses, **extension_config()}


def _field(value, cap=MAX_FIELD_CHARS):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:cap]


def receive(clip):
    """Keep one page the extension read. Returns {"id", "status"}.

    A url already filed or held is never stored twice. An extraction error
    sent by the extension counts one failed day."""
    url = normalise_url(clip.get("url"))
    cid = clip_id(url)
    now = _now()
    error = _field(clip.get("error"), 500)
    body = str(clip.get("markdown") or "")
    truncated = len(body) > MAX_BODY_CHARS
    if truncated:
        body = body[:MAX_BODY_CHARS]
    words = len(re.findall(r"\w+", body))
    min_words = int(_setting("chrome_reading_min_words"))
    meta = {"url": url,
            "final_url": _field(clip.get("final_url"), MAX_URL_CHARS),
            "title": _field(clip.get("title")) or url,
            "author": _field(clip.get("author"), 300),
            "site": _field(clip.get("site"), 300),
            "published": _field(clip.get("published"), 60),
            "description": _field(clip.get("description")),
            "added": _field(clip.get("added"), 60),
            "words": words, "truncated": truncated}
    out = {}
    known = _load()["clips"].get(cid, {}).get("status")
    if known in ("received", "filed", "thin", "given_up"):
        return {"id": cid, "status": known, "duplicate": True}

    def apply(s):
        entry = s["clips"].get(cid)
        if entry and entry.get("status") in ("received", "filed", "thin", "given_up"):
            out.update(id=cid, status=entry["status"], duplicate=True)
            return
        entry = dict(entry or {}, id=cid, url=url, updated=_stamp(now))
        entry.setdefault("first_seen", _stamp(now))
        if error:
            days = sorted(set(entry.get("failed_days", [])) | {_local_day(now)})
            entry.update(failed_days=days, error=error,
                         status="given_up" if len(days) >= GIVE_UP_DAYS else "failed",
                         title=meta["title"])
        else:
            entry.update(meta)
            entry.pop("error", None)
            entry["status"] = "thin" if words < min_words else "received"
        s["clips"][cid] = entry
        out.update(id=cid, status=entry["status"])

    if not error and words >= min_words:
        # The text goes beside the index before the entry says "received",
        # so a filer never finds a received entry with no body.
        _bodies_dir().mkdir(parents=True, exist_ok=True)
        tmp = _bodies_dir() / f"{cid}.md.tmp"
        tmp.write_text(body, encoding="utf-8")
        tmp.replace(_bodies_dir() / f"{cid}.md")
    _mutate(apply)
    return out


# ------------------------------------------------------------------ filing

def _yaml(v):
    return '"' + str(v).replace("\\", "\\\\").replace('"', '\\"') + '"'


def _slug(title):
    s = re.sub(r"[^a-z0-9]+", "-", str(title or "").lower()).strip("-")
    return s[:60].strip("-") or "page"


def _published(value):
    """A page's own date as YAML: the calendar date when the page gave an
    ISO one (as the Web Clipper writes it), else its words, quoted."""
    m = re.match(r"(\d{4}-\d{2}-\d{2})", value or "")
    if m:
        return m.group(1)
    return _yaml(value) if value else ""


def raw_note(entry, body, tags, today=None, source_id=None):
    """The note, in the Obsidian Web Clipper's shape (the same fields
    fullingest.raw_note writes for reading-room items, and its author link),
    plus where it came from so the store can be rebuilt from the vault."""
    from .fullingest import author_link
    today = today or _local_day()
    author = entry.get("author") or ""
    published = _published(entry.get("published"))
    fm = ["---",
          f"title: {_yaml(entry.get('title') or entry['url'])}",
          f"source: {_yaml(entry.get('final_url') or entry['url'])}",
          "author:",
          f"  - {_yaml(author_link(author, source_id) if author else 'unknown')}",
          f"published: {published}" if published else "published:",
          f"created: {today}",
          f"description: {_yaml(entry.get('description', ''))}"]
    if entry.get("site"):
        fm.append(f"site: {_yaml(entry['site'])}")
    fm.append("tags:")
    fm += [f"  - {_yaml(t)}" for t in (tags or [])] or ["  - clippings"]
    fm += [f"chrome_reading_url: {_yaml(entry['url'])}",
           f"chrome_reading_id: {entry['id']}"]
    if entry.get("added"):
        fm.append(f"chrome_reading_added: {entry['added']}")
    fm.append(f"capture_quality: {'truncated' if entry.get('truncated') else 'full'}")
    fm += ["---", ""]
    return "\n".join(fm) + "\n" + body.strip() + "\n"


def _destination():
    """(spec, folder) or a named status. Never raises."""
    try:
        spec = vaultwrite.resolve_destination(
            _setting("chrome_reading_destination") or None, operation="capture")
    except vaultwrite.VaultRoutingRequired:
        return None, None, "choose a vault for Chrome reading list pages (Config > Chrome reading list)"
    except (ValueError, PermissionError, OSError) as exc:
        return None, None, f"vault unavailable: {exc}"
    folder = str(_setting("chrome_reading_subdir") or "").strip().strip("/")
    if not folder:
        folder = ("raw/chrome-reading-list" if spec.get("primary")
                  else f"{spec['capture_dir'].rstrip('/')}/chrome-reading-list")
    return dict(spec, root=Path(spec["root"]).resolve()), folder, ""


def file_pending(limit=None):
    """Write every received page into the vault, create-only. Returns a
    summary; a refused write leaves the page received for the next run."""
    spec, folder, problem = _destination()
    pending = [e for e in _load()["clips"].values() if e.get("status") == "received"]
    pending.sort(key=lambda e: e.get("first_seen", ""))
    result = {"filed": [], "errors": [], "waiting": len(pending), "problem": problem}
    if problem:
        return result
    tags = [str(t) for t in (_setting("chrome_reading_tags") or []) if str(t).strip()]
    for entry in pending[:limit] if limit else pending:
        body_path = _bodies_dir() / f"{entry['id']}.md"
        try:
            body = body_path.read_text(encoding="utf-8")
        except OSError:
            result["errors"].append({"id": entry["id"], "title": entry.get("title"),
                                     "error": "received text is missing"})
            continue
        rel = f"{folder}/{_local_day()}-{_slug(entry.get('title'))}-{entry['id'][:8]}.md"
        try:
            receipt = vaultwrite.write_note(spec, rel, raw_note(entry, body, tags, source_id=spec["id"]))
        except FileExistsError:
            # Same page, same day, same name: an earlier run wrote it and
            # crashed before recording that. The note is there; record it.
            receipt = {"relative_path": rel, "source_id": spec["id"]}
        except (ValueError, PermissionError, OSError) as exc:
            result["errors"].append({"id": entry["id"], "title": entry.get("title"),
                                     "error": str(exc)})
            continue

        def mark(s, cid=entry["id"], receipt=receipt):
            e = s["clips"].get(cid)
            if e is not None:
                e.update(status="filed", filed=_stamp(), updated=_stamp(),
                         vault=receipt.get("source_id", spec["id"]),
                         path=receipt.get("relative_path", rel))
            s["last_filed"] = _stamp()
        _mutate(mark)
        result["filed"].append({"id": entry["id"], "title": entry.get("title"),
                                "path": receipt.get("relative_path", rel)})
    result["waiting"] = len(pending) - len(result["filed"])
    return result


def prune(keep_days=None, now=None):
    """Delete the received text of pages filed more than keep_days ago.
    The index entry stays (it is what stops a second save). Reads the whole
    store itself; never trusts a caller's list."""
    keep = int(keep_days if keep_days is not None else _setting("chrome_reading_keep_days"))
    cutoff = (now or _now()) - timedelta(days=keep)
    removed = 0
    for entry in _load()["clips"].values():
        if entry.get("status") != "filed" or not entry.get("filed"):
            continue
        try:
            filed = datetime.fromisoformat(entry["filed"])
        except ValueError:
            continue
        if filed < cutoff:
            path = _bodies_dir() / f"{entry['id']}.md"
            if path.exists():
                path.unlink()
                removed += 1
    # Held-back and given-up pages never get a body file past receive(),
    # so there is nothing else to delete.
    return {"removed": removed, "keep_days": keep}


# ------------------------------------------------------------------ status

def status():
    state = _load()
    clips = list(state["clips"].values())
    counts = {k: 0 for k in STATUSES}
    for e in clips:
        counts[e.get("status", "received")] = counts.get(e.get("status", "received"), 0) + 1
    clips.sort(key=lambda e: e.get("updated", ""), reverse=True)

    def listed(kind):
        return [{"title": e.get("title") or e.get("url"), "url": e.get("url"),
                 "path": e.get("path", ""), "words": e.get("words"),
                 "error": e.get("error", ""), "updated": e.get("updated", "")}
                for e in clips if e.get("status") == kind][:LIST_CAP]
    _, folder, problem = _destination()
    asked = state.get("asked_by") or {}
    return {"paired": paired(), "last_check_in": state.get("last_check_in", ""),
            "expected_extension_id": unpacked_extension_id(EXTENSION_DIR),
            "asked_by": asked if asked.get("extension_id") not in allowed_extension_ids() else {},
            "paired_by": state.get("paired_by") or {},
            "last_filed": state.get("last_filed", ""), "counts": counts,
            "folder": folder or "", "problem": problem,
            "recent_filed": listed("filed"), "held_thin": listed("thin"),
            "given_up": listed("given_up"), "failing": listed("failed"),
            "list_cap": LIST_CAP, **extension_config()}


def summary_line(result):
    """The closing line a Forge report card reads, like the other captures."""
    line = (f"done: {len(result['filed'])} saved, {len(result['errors'])} failed, "
            f"{result['waiting']} waiting")
    return line + (f" ({result['problem']})" if result.get("problem") else "")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    cmd = argv[0] if argv else "status"
    if cmd == "file":
        result = file_pending()
        for item in result["filed"]:
            print(f"saved: {item['path']}")
        for item in result["errors"]:
            print(f"failed: {item['title']}: {item['error']}")
        pruned = prune()
        if pruned["removed"]:
            print(f"pruned received text of {pruned['removed']} saved pages")
        st = status()
        if st["counts"]["thin"]:
            print(f"held back (too short, clip by hand): {st['counts']['thin']}")
        if st["counts"]["given_up"]:
            print(f"given up after {GIVE_UP_DAYS} failed days: {st['counts']['given_up']}")
        print(summary_line(result))
        return 1 if result["problem"] else 0
    if cmd == "status":
        print(json.dumps(status(), indent=1, ensure_ascii=False))
        return 0
    if cmd == "prune":
        print(json.dumps(prune()))
        return 0
    print(__doc__.split("CLI:", 1)[1])
    return 2


if __name__ == "__main__":
    sys.exit(main())
