"""Walkable search results from the existing note and shared media indexes.

Word search uses indexed chunks and tags. Meaning and Visual search embed
only the query locally. Neighbour searches reuse existing vectors.
"""
from collections import Counter
from contextlib import closing
from functools import lru_cache
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlsplit

from . import admission, ingestfeed, mediaindex, retrieval, settings, vault

PAGE = 36  # Three contact sheets per visit. Older saves remain pageable.
# Words used for the same craft in notes and captions. The workshop appears
# only when there is evidence for it in the connected library.
CRAFT = ("carpentry", "woodworking", "joinery", "woodwork", "half lap",
         "dovetail", "mortise", "tenon", "kerf", "baseboard", "workbench",
         "mitre saw", "miter saw", "window trim", "flitch beam", "woodturning",
         "wood carving", "cabinetmaking", "table saw", "wood finishing", "woodshop")
KINDS = ("note", "photo", "video", "link", "audio", "doc")


# The first visit samples different jobs. Keep the normal paginated search
# exhaustive, including incidental mentions deep in long transcripts.
_WORK = {
    "desk": r"pric(?:e|ing)|client|profit|estimat|quot(?:e|ing)|runs? (?:a|his|her|their).*shop",
    "bend": r"kerf.?bend|curv|bent |bending|flexwood|laminat",
    "bench": r"half.lap|dovetail|mortis|tenon|dowel|dado|joint|joinery",
    "trim": r"trim|casing|baseboard|mou?lding|plinth|skirting|mit[er]{2}(?! saw)",
    "cabinet": r"cabinet|wardrobe|drawer|hinge|cupboard|shim|shel(?:f|v)",
    "tools": r"\bsaw\b|\bplane\b|router|drill|chisel|jig\b|clamp|sander|cnc\b|festool",
    "rack": r"beam|lumber|timber|frame|framing|plywood|veneer|hardwood|flooring",
    "plans": r"fold|furniture|table|chair|workbench|sketchup|design|model(?:l?ing|ler)",
}


def _station(title):
    text = title.casefold().replace("-", " ")
    return next((key for key, pattern in _WORK.items() if re.search(pattern, text)), "screen")


def _shop_topic(title, frame):
    # "Workbench" also appears in software and productivity notes. Keep
    # these searchable, but require another craft cue to stage them.
    text = title.casefold().replace("-", " ")
    if "workbench" in text and not re.search(
            r"wood|fold|shop|mobile|bench dog|saw|cast[eo]r|storage|clamp|plywood|tool|vise|vice", text):
        return False
    return frame or any(term in text for term in CRAFT) or bool(re.search(
        r"carpenter|woodshop|plywood|[a-z]+ saw|hardwood|timber|cabinet|lumber|wooden|furniture", text))


def _expression(query):
    words = re.findall(r"[^\W_]+", query.casefold())
    if not words:
        return ""
    craft = "(" + " OR ".join(f'"{term}"' for term in CRAFT) + ")"
    return " AND ".join(craft if word == "carpentry" else f'"{word}"'
                        for word in dict.fromkeys(words))


def _open(db):
    con = sqlite3.connect(Path(db).resolve().as_uri() + "?mode=ro", uri=True, timeout=1)
    con.row_factory = sqlite3.Row
    return closing(con)


def _visible(spec, rel):
    if not rel or not rel.lower().endswith(".md") or rel.startswith(("/", "\\")):
        return False
    parts = rel.replace("\\", "/").split("/")
    if parts[-1].startswith(".") or ".." in parts or (":" in parts[0] and Path(rel).drive):
        return False
    if any(p.startswith(".") or p in spec["excluded"] for p in parts[:-1]):
        return False
    return spec["dirs"] is None or any(rel.startswith(prefix) for prefix in spec["prefixes"])


def _allowed(spec, rel):
    return _visible(spec, rel) and vault._path_allowed(spec, rel, vault._read_policy())


def _web(url):
    try:
        parsed = urlsplit(url)
        return url if parsed.scheme in ("https", "http") and parsed.hostname else ""
    except ValueError:
        return ""


def _excerpt(text, query):
    # Keep the matched words visible in the inspector, even in a long OCR row.
    text = " ".join((text or "").split())
    words = re.findall(r"[^\W_]+", query.casefold())
    if "carpentry" in words:
        words.extend(CRAFT)
    folded = text.casefold()
    pos = folded.find(query.casefold()) if query else 0
    if pos < 0:
        pos = min((i for w in words if (i := folded.find(w)) >= 0), default=0)
    start = max(0, pos - 75)
    return ("..." if start else "") + text[start:start + 260] + (
        "..." if len(text) > start + 260 else "")


def _atlas(spec):
    # Atlas files are optional. A detached index must not grant access to a
    # different vault, even when an old database still mentions its pictures.
    db = spec["root"] / ".chaska" / "atlas.sqlite"
    if db.is_file() and db.resolve().is_relative_to(spec["root"].resolve()):
        return db


def _indexed_frames(spec, images):
    db = _atlas(spec)
    if not db or not images:
        return
    with _open(db) as con:
        for image in images:
            if con.execute("SELECT 1 FROM vecs WHERE path=?", (image["path"],)).fetchone():
                image["visual"] = True


def _image_seed(sources, near):
    if near.startswith("i:"):
        row, rel = vault._source_path(near[2:])
        spec = sources[row["spec"]["id"]]
        db = _atlas(spec)
        if db and vault.asset_path(near[2:]):
            with _open(db) as con:
                r = con.execute("""SELECT wiki,v FROM items JOIN vecs USING(path)
                    WHERE path=? AND ok=1 AND model='siglip2'""", (rel,)).fetchone()
                if r and _allowed(spec, r[0]):
                    return retrieval.unpack_vec(r[1]), _key(spec, r[0])
    if near.startswith("p:"):
        with _open(mediaindex.DB) as con:
            seq = int(near[2:])
            r = con.execute("""SELECT v FROM items JOIN vec_scene USING(seq)
                WHERE seq=? AND kind IN ('photo','video')""", (seq,)).fetchone()
            if r:
                return retrieval.unpack_vec(r[0]), f"m:{seq}"
    return None, ""


def _visual(sources, near, vector, kind, page):
    """Compare in the shared SigLIP space. Keep the best frame of each clip."""
    np = retrieval.np
    warnings, best = [], {}
    seed = ""
    if vector is None and np is not None:
        try:
            vector, seed = _image_seed(sources, near)
        except (ValueError, OverflowError, KeyError, OSError, sqlite3.Error):
            pass
    if vector is None or np is None:
        return dict(items=[], total=0, warnings=["No visual index available for this search."])
    vector = retrieval.unit(vector)
    scanned = 0
    for sid, spec in [*sources.items(), (None, None)]:
        if spec and kind not in ("note", "all"):
            continue
        if not spec and kind not in ("photo", "video", "all"):
            continue
        try:
            if spec:
                db = _atlas(spec)
                if not db:
                    continue
                sql = """SELECT wiki,path,v FROM items JOIN vecs USING(path)
                         WHERE ok=1 AND model='siglip2' AND length(v)=? AND wiki!=''"""
                params = (vector.size*2,)
            else:
                db = mediaindex.DB
                sql = """SELECT seq,kind,v FROM items JOIN vec_scene USING(seq)
                         WHERE length(v)=? AND kind IN ('photo','video') AND (?='all' OR kind=?)"""
                params = (vector.size*2, kind, kind)
            with _open(db) as con:
                rows = con.execute(sql, params)
                while batch := rows.fetchmany(1024):
                    scanned += len(batch)
                    scores = retrieval.stack_vecs([r[2] for r in batch]) @ vector
                    for (key, frame, _), score in zip(batch, scores):
                        if score > 0 and (float(score), frame) > best.get((sid,key), (0, "")):
                            best[sid,key] = float(score), frame
        except (sqlite3.Error, OSError):
            warnings.append((spec["name"] if spec else "Shared media") + " visual index unavailable.")
    candidates = []
    for sid, key in sorted(best, key=lambda k: (-best[k][0], k[0] or "", k[1])):
        spec = sources.get(sid)
        if _key(spec,key) == seed:
            continue
        frame = best[sid,key][1]
        if spec and not _visible(spec, key):
            continue
        candidates.append((spec,key,frame))
    page = min(max(0, page), max(0, (len(candidates)-1)//PAGE))
    items = []
    for spec, key, frame in candidates[page*PAGE:(page+1)*PAGE]:
        try:
            with _open(spec["db"] if spec else mediaindex.DB) as con:
                item = _note(con, spec, key, None, "") if spec else _media(con,key,"")
            if not item:
                raise ValueError
            if spec:
                asset = vault._public_path(spec,frame)
                item["images"].sort(key=lambda i: i["path"] != asset)
                if not item["images"] or item["images"][0]["path"] != asset:
                    raise ValueError
            item["visualMatch"] = True
            items.append(item)
        except (ValueError, OSError, sqlite3.Error):
            warnings.append("An image is no longer in its indexed source.")
    if not scanned:
        warnings.append("No indexed pictures in this collection.")
    return dict(items=items, total=len(candidates), page=page, size=PAGE,
                scanned=scanned, warnings=list(dict.fromkeys(warnings)))


@lru_cache(maxsize=24000)
def _wiki_tags(root, rel, mtime):
    """The note index strips frontmatter. Cache just tags by indexed version."""
    path = (root / rel).resolve()
    if not path.is_relative_to(root.resolve()):
        return ()
    try:
        with path.open(encoding="utf-8", errors="replace") as stream:
            match = ingestfeed.FM_RE.match(stream.read(8192))
    except OSError:
        return ()
    if not match:
        return ()
    return tuple(ingestfeed._fm_tags(match[1]))


def _contains(text, terms):
    normalized = " " + " ".join(re.findall(r"[^\W_]+", text.casefold())) + " "
    return bool(terms) and all(
        any(" " + t + " " in normalized for t in (CRAFT if term == "carpentry" else [term]))
        for term in terms)


def _frame_match(image, query):
    # Exclude filenames and the parent note. A transcript match must never
    # make an arbitrary frame look like the evidence for a statement.
    text = (image["label"] + " " + image["caption"]).casefold()
    terms = re.findall(r"[^\W_]+", query.casefold())
    return _contains(text, terms)


def _note(con, spec, rel, chunk, query):
    if not _allowed(spec, rel):
        return None
    row = con.execute("SELECT title FROM notes WHERE path=?", (rel,)).fetchone()
    if not row:
        return None
    path = vault._public_path(spec, rel)
    # Read full note bodies only for this page, through the same confined reader
    # as Find. A note can disappear between the last scan and this request.
    text = vault.note_text(path)
    match = ingestfeed.FM_RE.match(text)
    fm, body = (match[1], text[match.end():]) if match else ("", text)
    get = lambda field: ingestfeed._fm_field(fm, field)
    url = _web(get("source_url") or get("url") or get("source"))
    if not url:
        # Only accept a labelled source. An incidental link in a transcript
        # may point to someone else's video.
        source = re.search(r"(?im)^\s*(?:source|original|url)[:-]\s*(https?://[^\s)]+)", body)
        if source:
            url = _web(source[1])
    tags = ingestfeed._fm_tags(fm)
    images = []
    frames = ingestfeed._visuals(body, spec["root"])
    try:
        _indexed_frames(spec, frames)
    except sqlite3.Error:
        pass  # An older Atlas schema cannot provide visual neighbours.
    for image in frames:
        asset = vault._public_path(spec, image["path"])
        if vault.asset_path(asset):
            images.append(dict(image, path=asset, link=_web(image["link"]),
                               matched=_frame_match(image, query)))
    images.sort(key=lambda im: not im["matched"])
    hit = con.execute("SELECT text FROM chunks WHERE path=? AND id=?", (rel, chunk)).fetchone()
    return dict(key="n:" + path, path=path, title=row["title"] or Path(rel).stem,
                kind="note", origin=spec["name"], url=url, tags=tags, images=images,
                blurb=ingestfeed._blurb(body),
                match=_excerpt(ingestfeed._plain(ingestfeed.EMBED_RE.sub("", ingestfeed.VIS_RE.sub("", hit[0]))), query) if hit else "")


def _media(con, seq, query):
    row = con.execute("""SELECT i.kind,i.name,i.id,i.source,i.purged,
        c.title,c.caption,c.context,c.ocr,c.transcript,c.doc_text,c.url FROM items i
        LEFT JOIN content c ON c.seq=i.seq WHERE i.seq=?""", (seq,)).fetchone()
    if not row or row["kind"] not in KINDS[1:]:
        return None
    text = " ".join(row[k] or "" for k in ("caption", "context", "ocr", "transcript", "doc_text"))
    visual = con.execute("SELECT 1 FROM vec_scene WHERE seq=?", (seq,)).fetchone()
    return dict(visual=bool(visual), key=f"m:{seq}", id=str(row["id"]), kind=row["kind"],
                title=row["title"] or row["name"] or row["kind"].title(),
                origin="Mail" if row["source"] == "email" else "Messages",
                url=_web(row["url"] or ""), purged=bool(row["purged"]),
                match=_excerpt(text, query), tags=[], images=[])


def _indexed_tags(spec):
    """Reuse the incremental import, including its known tagless notes."""
    from . import landgraph
    if landgraph.DB.is_file():
        try:
            with _open(landgraph.DB) as graph:
                graph.execute("BEGIN")
                generation = graph.execute("SELECT value FROM generations WHERE src=?",
                                           (spec["id"],)).fetchone()
                if generation and generation[0] == landgraph._signature(spec):
                    return {path: (stamp, tags or "") for path, stamp, tags in graph.execute("""
                        SELECT rel,stamp,group_concat(label,' ') FROM nodes
                        LEFT JOIN labels ON node=id WHERE src=? GROUP BY id""", (spec["id"],))}
        except sqlite3.Error:
            pass  # The first city import may still be creating its tables.
    return {}


def _matches(con, spec, expression, kind, query, sample=False):
    """Yield one lightweight row per result, with a matching chunk as evidence."""
    if spec:
        if expression:
            rows = con.execute("""SELECT c.path,c.id,n.title,n.mtime,
                CASE WHEN instr(c.text,'![[')>0 THEN c.text END
                FROM chunks_fts f JOIN chunks c ON c.id=f.rowid
                JOIN notes n ON n.path=c.path WHERE chunks_fts MATCH ?
                ORDER BY rank,c.id""", (expression,))
        else:
            rows = con.execute("SELECT path,NULL,title,mtime,NULL FROM notes")
        terms = re.findall(r"[^\W_]+", query.casefold())
        seen = {}
        for path, chunk, title, mtime, body in rows:
            if not _visible(spec, path) or (path in seen and seen[path][-1]):
                continue
            # A lower-ranked chunk of this note can contain the actual
            # illustration. Ignore the embed path and video URL as evidence.
            frame = bool(body) and any(
                _contains(ingestfeed.DEEP_RE.sub("", line[2]), terms)
                for line in ingestfeed.VIS_RE.finditer(body))
            if path not in seen or frame:
                seen[path] = "note", path, chunk, title or path, mtime, frame
        yield from seen.values()
        if expression:
            indexed = {} if sample else _indexed_tags(spec)
            for path, title, mtime in con.execute(
                    "SELECT path,title,mtime FROM notes ORDER BY path"):
                if path in seen or not _visible(spec, path):
                    continue
                # The entrance is a curated sample. A cold launch should not
                # reopen every Markdown file merely to populate nine counters.
                stamp, tags = indexed.get(path, (None, ""))
                if not sample and stamp != "tags:" + str(mtime):
                    tags = " ".join(_wiki_tags(spec["root"], path, mtime))
                if (tags and _contains(tags, terms)) or _contains(title or "", terms):
                    yield "note", path, None, title or path, mtime, False
    else:
        sql = "SELECT i.kind,i.seq,NULL,i.name,i.date_ns FROM items i"
        if expression:
            sql += " JOIN fts ON fts.rowid=i.seq WHERE fts MATCH ? ORDER BY rank,i.seq"
        for k, seq, _, name, date in con.execute(sql, (expression,) if expression else ()):
            if k in KINDS[1:] and kind in ("all", k):
                yield k, seq, None, name or "", date, False


def _anchor(sources, near):
    np = retrieval.np
    if np is None:
        return None
    if near.startswith("n:"):
        row, rel = vault._source_path(near[2:])
        spec = sources[row["spec"]["id"]]
        if not _allowed(spec, rel):
            return None
        with _open(spec["db"]) as con:
            rows = con.execute("""SELECT vec FROM vecs JOIN chunks c ON c.id=chunk_id
                JOIN notes n ON c.path=n.path WHERE c.path=?""", (rel,)).fetchall()
    elif near.startswith("m:"):
        with _open(mediaindex.DB) as con:
            rows = con.execute("""SELECT v FROM vec_text JOIN items USING(seq)
                WHERE seq=? AND kind IN ('photo','video','link','audio','doc')""", (int(near[2:]),)).fetchall()
    else:
        return None
    if rows:
        return retrieval.unit(retrieval.stack_vecs([r[0] for r in rows]).mean(axis=0))
    return None


def _similar(con, spec, vector, kind):
    """Stream existing nomic vectors in blocks, retaining the best hit per source item."""
    np = retrieval.np
    if spec:
        sql = "SELECT chunk_id,vec,path FROM vecs JOIN chunks ON chunks.id=chunk_id"
        args = ()
    else:
        sql = """SELECT seq,v,kind FROM vec_text JOIN items USING(seq)
                 WHERE kind IN ('photo','video','link','audio','doc')"""
        args = () if kind == "all" else (kind,)
        if args:
            sql += " AND kind=?"
    cur = con.execute(sql, args)
    best = {}
    # A block occupies about 6 MB in float32. No second resident index.
    while rows := cur.fetchmany(2048):
        valid = [row for row in rows if len(row[1]) == vector.size * 2]
        if not valid:
            continue
        matrix = np.frombuffer(b"".join(r[1] for r in valid), dtype="float16")
        scores = matrix.reshape(-1, vector.size).astype("float32") @ vector
        for i in np.flatnonzero(scores >= .55):
            key, _, label = valid[i]
            if spec and not _visible(spec, label):
                continue
            identity = label if spec else key
            hit = float(scores[i]), key, label
            if identity not in best or hit > best[identity]:
                best[identity] = hit
    for score, key, label in sorted(best.values(), reverse=True):
        yield ("note", label, key, score) if spec else (label, key, None, score)


def _key(spec, key):
    return "n:" + vault._public_path(spec, key) if spec else f"m:{key}"


def explore(q="", kind="all", page=0, near="", overview=False):
    vector = None
    if near in ("visual", "meaning"):
        if not q.strip():
            return dict(items=[], total=0, warnings=["Enter a search description."])
        # Model loading must never hold the CPU admission gate.
        try:
            from . import localmodels
            if near == "visual":
                if kind in ("link", "audio", "doc"):
                    return dict(items=[], total=0, warnings=["Choose notes, photos or videos for visual search."])
                vector = localmodels.siglip_embed_text(q.strip())
            elif retrieval.np is not None:
                raw = localmodels.query_embedding(q.strip())
                if raw is not None:
                    vector = retrieval.unit(retrieval.np.asarray(raw, dtype="float32"))
        except (RuntimeError, ImportError, OSError, ValueError, TypeError):
            vector = None
        if vector is None:
            model = "SigLIP" if near == "visual" else "text embedding"
            return dict(items=[], total=0, warnings=[f"Local {model} model unavailable. Try word search."])
    with admission.cpu("World search"):
        return _explore(q.strip(), kind, page, near, overview, vector)


@settings.pinned()
def _explore(q, kind, page, near, overview, query_vector):
    sources = {s["id"]: dict(s, excluded=vault.exclude_names(s))
               for s in vault.source_specs() if s.get("read_enabled")}
    for spec in sources.values():
        spec["prefixes"] = ["" if d in ("", ".") else d.rstrip("/") + "/" for d in spec["dirs"] or []]
    warnings, results = [], []
    if near.startswith(("i:", "p:")) or near == "visual":
        return _visual(sources, near, query_vector, kind, page)
    expression = _expression(q)
    if q and not expression:
        return {"items": [], "total": 0, "warnings": ["Enter a word to search."]}
    workshop = near == "workshop" and q.casefold() == "carpentry" and not overview
    stations = {}
    if workshop:
        near = ""
    vector = query_vector
    if near and vector is None:
        try:
            vector = _anchor(sources, near)
        except (ValueError, OSError, KeyError, OverflowError, sqlite3.Error):
            pass
        if vector is None:
            return {"items": [], "total": 0, "warnings": ["No indexed text vector for this item."]}
    counts = Counter()
    if not sources and kind in ("all", "note"):
        warnings.append("No readable vault connected.")
    for sid, spec in [*sources.items(), (None, None)]:
        if (spec and kind not in ("all", "note")) or (not spec and kind == "note"):
            continue
        db = spec["db"] if spec else mediaindex.DB
        try:
            if spec and not spec["root"].is_dir():
                raise FileNotFoundError
            with _open(db) as con:
                if overview:
                    if spec:
                        counts["note"] += sum(_visible(spec, r[0]) for r in
                                              con.execute("SELECT path FROM notes"))
                    else:
                        counts.update(dict(con.execute("SELECT kind,count(*) FROM items GROUP BY kind")))
                    expression = _expression("carpentry")
                if near:
                    for k, key, chunk, score in _similar(con, spec, vector, kind):
                        if _key(spec, key) != near:
                            results.append((-score, sid, k, key, chunk))
                    continue
                for rank, (k, key, chunk, title, date, frame) in enumerate(_matches(
                        con, spec, expression, kind, "carpentry" if overview else q, sample=workshop)):
                    if overview:
                        counts["carpentry"] += 1
                        continue
                    # Prefer matching frames, then titles and tags. Rank within each index
                    # so a large vault cannot bury all the shared photos.
                    if expression:
                        hit = q.casefold() in title.casefold()
                        craft = q.casefold() == "carpentry" and any(t in title.lower().replace("-", " ") for t in CRAFT)
                        topic = hit or craft or (chunk is None and spec is not None)
                        order = (0 if frame and topic else 1 if frame else 2 if topic else 3, rank)
                    else:
                        order = (0, -(date or 0) if spec else -((date or 0)/1e9 + 978307200))
                    if workshop:
                        if spec and not _shop_topic(title, frame):
                            continue
                        station = _station(title)
                        stations[sid, key] = station
                        if station == "desk":
                            order = (-1 if re.search(r"pric|quot|profit|estimat", title.lower()) else 1, rank)
                        elif station != "screen" and (topic or _shop_topic(title, False)):
                            order = (-1 if frame else 0, rank)
                    results.append((order, sid, k, key, chunk))
        except (sqlite3.Error, OSError):
            warnings.append((spec["name"] if spec else "Shared media") + " index unavailable.")
    if overview:
        return {"counts": {k: counts[k] for k in (*KINDS, "carpentry")}, "warnings": warnings}
    results.sort(key=lambda r: (r[0], r[1] or "", r[3]))
    if workshop:
        # Round robin before opening files, bounded even on large libraries.
        pools = {}
        for row in results:
            pools.setdefault(stations[row[1], row[3]], []).append(row)
        results = [pool[i] for i in range(max(map(len, pools.values()), default=0))
                   for pool in pools.values() if i < len(pool)]
    total = len(results)
    size = min(PAGE, max(1, total)) if workshop else PAGE
    page = min(max(0, page), max(0, (total - 1) // size))
    items = []
    for _, sid, k, key, chunk in results[page * size:(page + 1) * size]:
        spec = sources.get(sid)
        try:
            with _open(spec["db"] if spec else mediaindex.DB) as con:
                item = _note(con, spec, key, chunk, q) if spec else _media(con, key, q)
            if not item:
                raise ValueError
            if workshop:
                item["station"] = stations[sid, key]
                # The topic query can hit a cross-reference in a different
                # chunk. Use the saved summary on an order slip.
                if item["station"] == "desk" and item.get("blurb"):
                    item["match"] = item["blurb"]
            items.append(item)
        except (sqlite3.Error, OSError, ValueError):
            warnings.append("An indexed item is no longer available.")
    return dict(items=items, total=total, page=page, size=size, warnings=list(dict.fromkeys(warnings)))
