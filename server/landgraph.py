"""Private city index derived from already indexed passages, captions and media.

A save can support many independent claims. A posting contains a pointer and
the words that earned it a place, never a copy of the original or a vector.
Serving a posting always goes back through Lands' current source permissions.
"""
from collections import Counter, defaultdict
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import threading
import time

from . import ingestfeed, lands, mediaindex, settings, vault

# One address per craft. A concept can occur at multiple addresses.
# A shared noun is a navigable edge, not a claim of common authorship.
PLACES = {
    "workshop": {
        "technique": "carpentry|woodworking|joinery|woodwork|half lap|kerf|dovetail|mortise|tenon|woodturning|baseboard|window trim|cabinetmaking|dowel joint|wood carving|wood finishing|mitre joint|miter joint|bent plywood|flitch beam",
        "tool": "workbench|miter saw|table saw|mitre saw|dowel|hand plane|track saw|router jig|chisel|jigsaw|pocket hole",
        "problem": "flush fit|concealed hinge|scribe trim|inside corner|gap free|out of square|bending wood|folding shelves",
    },
    "lumber": {
        "material": "lumber|plywood|hardwood|softwood|timber|veneer|white oak|red oak|walnut wood|birch|cedar|wood grain|wood slab|mdf|bamboo|wood stain",
        "technique": "kerf|lamination|bent plywood|wood drying|rough sawn|sawmill|edge banding|wood finishing",
        "problem": "wood movement|wood warp|bowed boards|cut list|material selection|grain direction|sheet layout",
    },
    "machine": {
        "tool": "cnc|laser cutter|drill press|3d printer|metal lathe|angle grinder|cutting tool|milling machine|plasma cutter|jig|welding torch|bench vise",
        "material": "aluminum|aluminium|sheet metal|stainless steel|carbon steel|brass|steel plate|acrylic sheet|filament",
        "technique": "machining|welding|fabrication|metalworking|3d printing|laser cutting|cnc milling|waterjet|soldering|casting metal|sheet bending",
        "problem": "part tolerance|drill guide|tool alignment|blade alignment|square holes|concentric",
    },
    "furniture": {
        "object": "furniture|cabinet|cabinetry|wardrobe|drawer|coffee table|dining table|bookshelf|shelving|stool|concealed hinge|sofa|folding chair|desk design|reception desk|sideboard|workbench|wooden chair",
        "technique": "joinery|upholstery|bent plywood|flat pack|furniture design|dovetail|dowel joint|kerf",
        "problem": "hidden storage|space saving|folding shelves|concealed hinge|soft close|cable management|access panel",
    },
    "architecture": {
        "object": "architecture|architectural|architect|floor plan|staircase|facade|façade|window trim|site plan|interior design|reception desk|building section|cladding|interior rendering|partition wall|door frame|kitchen layout|access panel|millwork",
        "tool": "sketchup|revit|autocad|rhino 3d|bim|archicad|cad drawing",
        "material": "terrazzo|concrete|bent plywood|marble|cladding|timber|veneer|steel plate|brickwork",
        "problem": "curved wall|access panel|stair layout|clearance height|material selection|hidden door",
    },
    "lighting": {
        "object": "pendant light|fixture|chandelier|lighting design|interior lighting|lamp|led strip|wall sconce|stage lighting|neon sign|track lighting",
        "technique": "backlighting|diffusion|color temperature|light spill|lighting setup|indirect light|volumetric light",
        "problem": "glare|light diffusion|dimming|concealed lighting",
    },
    "office": {
        "technique": "pricing|contractor|subcontractor|profit margin|project management|cost estimate|quotation|invoicing|invoice|client proposal|fixed price|billing|bidding|hourly rate|labor cost|job costing|construction contract|estimating|business advice",
        "problem": "cash flow|scope creep|unpaid quote|change order|overhead costs|cost overrun|late payment|charge clients|project budget",
    },
    "exchange": {
        "technique": "entrepreneurship|marketing|negotiation|business advice|sales pitch|sales strategy|branding|venture capital|pricing|customer acquisition|business strategy|ecommerce|e commerce|advertising|social media strategy|product launch|lead generation|startup|entrepreneur",
        "problem": "profit margin|cash flow|customer retention|sales funnel|conversion rate|finding clients|brand identity",
    },
    "lab": {
        "tool": "artificial intelligence|machine learning|neural network|language model|llm|chatgpt|claude code|open source|ai agent|python|javascript|software development|coding agent|generative ai|computer vision|image recognition|embedding|api design|webgl|three js",
        "technique": "vibe coding|software engineering|prompt engineering|fine tuning|semantic search|workflow automation|retrieval augmented generation|image generation|deep learning",
        "problem": "debugging|performance optimization|data privacy|context window|visual search",
    },
    "robotics": {
        "object": "robot|robotics|robot arm|servo|sensor|microcontroller|arduino|raspberry pi|drone|actuator|motor controller|humanoid|electronics|3d printer",
        "technique": "computer vision|automation|soldering|3d printing|motion control|inverse kinematics|circuit design|autonomous navigation",
        "problem": "obstacle avoidance|object detection|machine vision|battery life",
    },
    "cinema": {
        "object": "cinematography|filmmaking|film production|screenplay|director of photography|animation|storyboard|movie scene|visual effects|special effects|cinematic|vfx|short film",
        "tool": "davinci resolve|premiere pro|final cut|after effects|cinema camera|unreal engine|blender 3d",
        "technique": "video editing|color grading|camera movement|lighting setup|sound design|stop motion|motion capture|green screen|dolly shot|wide shot",
    },
    "darkroom": {
        "tool": "photography|photographer|camera lens|lightroom|photoshop|film camera|mirrorless|dslr|telephoto|wide angle|darkroom|shutter speed",
        "technique": "depth of field|long exposure|portrait photography|photo editing|color grading|lighting setup|macro photography|backlighting|aperture|camera angle|photo retouching",
    },
    "garden": {
        "object": "greenhouse|garden|gardening|landscaping|landscape design|irrigation|raised bed|planter|seedling|houseplant|terrarium|hydroponics|pergola|botanical|bonsai|potting soil",
        "technique": "planting|pruning|composting|grafting|plant propagation|mulching|landscape architecture|drip irrigation|seed starting",
        "problem": "soil drainage|garden pests|watering schedule|root rot|shade plants|erosion control",
    },
    "kitchen": {
        "object": "recipe|restaurant|chef|kitchen knife|ingredients|sourdough|dough|cocktail|pasta|barbecue|marinade|pastry|sushi|dessert",
        "technique": "cooking|baking|braising|grilling|saute|sauté|simmer|kneading|fermentation|sous vide|meal prep|knife skills|stir fry|caramelize",
        "problem": "food storage|meal planning|ingredient substitution|leftovers",
    },
    "travel": {
        "object": "travel|tourism|hotel|itinerary|airbnb|vacation|tourist|road trip|hiking trail|backpacking|city guide|night market|restaurant|resort|landmark",
        "technique": "trip planning|travel tips|travel photography|packing list|sightseeing|travel guide",
    },
    "archives": {
        "object": "family photo|personal photo|photo album|home movie|wedding|birthday party|family trip|reunion|family history|personal journal|diary|memories|childhood",
    },
}
DB = Path(__file__).resolve().parents[1] / "data" / "lands.sqlite"
VERSION = 2
_LOCK = threading.Lock()
_TERMS = defaultdict(list)
for _place, _categories in PLACES.items():
    for _role, _words in _categories.items():
        for _term in _words.split("|"):
            _TERMS[_term].append((_place, _role))
# Index by the first token to avoid testing every phrase against each word.
_PHRASES = defaultdict(list)
for _term in sorted(_TERMS, key=len, reverse=True):
    _PHRASES[_term.split()[0]].append(_term)
_WORDS = re.compile(r"[^\W_]+")
_URL = re.compile(r"https?://\S+", re.I)
_HEADING = re.compile(r"(?im)^#{1,6}\s+(?:related|see also|cross.references|backlinks|links)\s*$")
SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes(
 id INTEGER PRIMARY KEY, src TEXT NOT NULL, rel TEXT NOT NULL, kind TEXT NOT NULL,
 stamp TEXT NOT NULL, moment REAL NOT NULL, UNIQUE(src,rel));
CREATE TABLE IF NOT EXISTS facts(
 node INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
 place TEXT NOT NULL, role TEXT NOT NULL, term TEXT NOT NULL,
 lane TEXT NOT NULL, chunk INTEGER, frame TEXT NOT NULL, weight INTEGER NOT NULL,
 PRIMARY KEY(node,place,term)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS by_place ON facts(place,weight DESC,node);
CREATE INDEX IF NOT EXISTS by_term ON facts(term,node);
CREATE TABLE IF NOT EXISTS labels(
 node INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
 label TEXT NOT NULL, PRIMARY KEY(node,label)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS by_label ON labels(label,node);
CREATE TABLE IF NOT EXISTS generations(src TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS storefronts(
 slot INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS progress(k TEXT PRIMARY KEY,v REAL NOT NULL);
"""


def _connect():
    DB.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB, timeout=5)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(SCHEMA)
    return con


def concepts(text):
    words = _WORDS.findall(text.casefold())
    words = [w[:-1] if w.endswith("s") and w not in _PHRASES and w[:-1] in _PHRASES else w for w in words]
    found = set()
    for index, word in enumerate(words):
        for phrase in _PHRASES.get(word, ()):
            if phrase in found:
                continue
            parts = phrase.split()
            if len(parts) == 1 or all(
                index+i < len(words) and words[index+i] in (p, p+"s")
                for i, p in enumerate(parts)
            ):
                found.add(phrase)
    return found


def query_terms(query):
    """Normalize a few conversational forms without inventing evidence."""
    found = concepts(query)
    lower = " ".join(_WORDS.findall(query.casefold()))
    if re.search(r"\b(?:business (?:tips?|advice)|run(?:ning)? (?:a |my )?business)\b", lower):
        found.update(_TERMS_FOR_BUSINESS)
    if "plywood" in found and re.search(r"\b(?:curv\w*|bend\w*|bent|flex\w*)\b", lower):
        found.update(("kerf","bent plywood"))
    if "carpentry" in found or "woodworking" in found:
        found.update(lands.CRAFT)
    if "pricing" in found or re.search(r"\b(?:price|charge|quotes?|estimate)\b",lower):
        found.update(("pricing","quotation","job costing","hourly rate","cost estimate","charge clients"))
    if re.search(r"\b(?:photos?|videos?)\b",lower):
        found.update(w.rstrip("s") for w in lower.split() if w.rstrip("s") in ("photo","video"))
    return found


_TERMS_FOR_BUSINESS = ("business advice", "entrepreneurship", "business strategy", "profit margin",
                       "pricing", "cash flow", "finding clients", "negotiation", "lead generation",
                       "marketing", "customer acquisition", "sales strategy", "customer retention")


def _collect(evidence, text, lane, weight, chunk=None, frame=""):
    for term in concepts(text):
        for place, role in _TERMS[term]:
            key = (place, term)
            old = evidence.get(key)
            if not old or old[-1] < weight:
                evidence[key] = (place, role, term, lane, chunk, frame, weight)


def _passage(evidence, text, chunk):
    # Do not classify a reference list as the content of this save.
    text = _HEADING.split(text, 1)[0]
    if "![[" in text:
        for m in ingestfeed.VIS_RE.finditer(text):
            caption = ingestfeed._plain(ingestfeed.DEEP_RE.sub("", m[2]))
            _collect(evidence, caption, "frame", 9, chunk, m[1].strip())
        text = ingestfeed.EMBED_RE.sub("", ingestfeed.VIS_RE.sub("", text))
    if "[[" in text:
        text = ingestfeed.WIKI_RE.sub(lambda m: m[2] or "", text)
    _collect(evidence, _URL.sub("", text), "text", 3, chunk)


def _sources():
    return {s["id"]: dict(s, excluded=vault.exclude_names(s),
                          prefixes=["" if d in ("", ".") else d.rstrip("/")+"/" for d in s["dirs"] or []])
            for s in vault.source_specs() if s.get("read_enabled")}


def _signature(spec):
    if spec is None:
        config = [str(mediaindex.DB.resolve())]
    else:
        config = [spec["id"], str(spec["root"].resolve()), str(spec["db"].resolve()),
                  spec["dirs"], sorted(spec["excluded"])]
    return hashlib.sha256(json.dumps([VERSION, config, PLACES], sort_keys=True).encode()).hexdigest()


def _store(out, sid, rel, kind, stamp, date, evidence, labels=()):
    cur = out.execute("INSERT INTO nodes(src,rel,kind,stamp,moment) VALUES(?,?,?,?,?) "
                      "ON CONFLICT(src,rel) DO UPDATE SET kind=excluded.kind,stamp=excluded.stamp,"
                      "moment=excluded.moment RETURNING id", (sid, rel, kind, stamp, date or 0))
    node = cur.fetchone()[0]
    out.execute("DELETE FROM facts WHERE node=?", (node,))
    out.execute("DELETE FROM labels WHERE node=?", (node,))
    out.executemany("INSERT INTO facts VALUES(?,?,?,?,?,?,?,?)",
                    ((node, *r) for r in evidence.values()))
    out.executemany("INSERT OR IGNORE INTO labels VALUES(?,?)", ((node, s) for s in labels))


def _sync_notes(out, con, sid, spec, known):
    """Stream the changed rows. Large first imports publish in batches."""
    rows = con.execute("SELECT path,title,mtime FROM notes ORDER BY path LIKE 'wiki/%' DESC,mtime DESC")
    policy = vault._read_policy()
    changed = 0
    for rel, title, date in rows:
        if not lands._visible(spec, rel):
            continue
        stamp = "tags:" + str(date)
        if known.pop(rel, None) == stamp:
            continue
        if not vault._path_allowed(spec, rel, policy):
            out.execute("DELETE FROM nodes WHERE src=? AND rel=?", (sid, rel))
            continue
        evidence = {}
        _collect(evidence, title or "", "title", 8)
        tags = lands._wiki_tags(spec["root"], rel, date)
        labels = set()
        for label in tags:
            if label.strip():
                labels.add(label.casefold())
                _collect(evidence, label, "tag", 7)
        for chunk, text in con.execute("SELECT id,text FROM chunks WHERE path=? ORDER BY id", (rel,)):
            _passage(evidence, text or "", chunk)
        _store(out, sid, rel, "note", stamp, date, evidence, labels)
        changed += 1
        if not changed % 200:
            out.commit()
    return changed


def _sync_media(out, con, known):
    changed = 0
    rows = con.execute("""SELECT i.seq,i.kind,i.date_ns,i.name,i.id,
      c.title,c.caption,c.context,c.ocr,c.transcript,c.doc_text FROM items i LEFT JOIN content c USING(seq)
      WHERE i.kind IN ('photo','video','link','audio','doc') ORDER BY i.date_ns DESC""")
    for seq, kind, date, name, ident, *fields in rows:
        rel = str(seq)
        stamp = hashlib.sha256(json.dumps([kind, ident, name, date, *fields]).encode()).hexdigest()
        if known.pop(rel, None) == stamp:
            continue
        evidence = {}
        for value, lane, weight in zip([name, *fields], ["title","title","caption","message","ocr","speech","document"],
                                       [5,8,9,3,6,6,3]):
            if value:
                _collect(evidence, value, lane, weight)
        if kind in ("photo", "video"):
            evidence["archives",kind] = ("archives", "object", kind, "collection", None, "", 2)
        # Messages use nanoseconds since Apple's 2001 epoch, just like Mail imports.
        _store(out, "", rel, kind, stamp, (date or 0)/1e9+978307200, evidence)
        changed += 1
        if not changed % 500:
            out.commit()
    return changed


STOREFRONTS = 11


def _themes(con, sources):
    if not sources:
        return []
    return [dict(label=label, total=n) for label,n in con.execute(f"""
        SELECT label,count(*) AS total FROM labels JOIN nodes ON node=id
        WHERE src IN {_in(sources)} GROUP BY label HAVING total>=3
        ORDER BY total DESC,label""", list(sources))]


def _subject(label):
    """A capture format can be browsed as a tag without taking a whole room."""
    name = re.split(r"[/\\]", label)[-1].strip().casefold()
    words = " ".join(_WORDS.findall(name))
    if len(name) < 3 or not words or words in _TERMS or words.replace(" ","-") in ingestfeed.PLATFORM_TAGS:
        return ""
    if re.fullmatch(r"(?:(?:web|instagram|youtube|tiktok|social|facebook|x) )?"
                    r"(?:clips?|reels?|shorts?|bookmarks?|posts?|videos?|links?|screenshots?|transcripts?)",
                    words):
        return ""
    return words


def _addresses(topics, previous):
    # Once assigned, keep the storefront while the collection exists. An
    # owner is free to have interests outside the built-in place vocabulary.
    names = {t["label"] for t in topics}
    addresses, subjects = {}, set()
    for k, name in sorted(previous, key=lambda r:r[0]):
        subject = _subject(name)
        if 0 <= k < STOREFRONTS and name in names and subject and subject not in subjects:
            addresses[k] = name
            subjects.add(subject)
    slots = iter(i for i in range(STOREFRONTS) if i not in addresses)
    for t in topics:
        name = t["label"]
        subject = _subject(name)
        if not subject or subject in subjects:
            continue
        slot = next(slots,None)
        if slot is None:
            break
        addresses[slot] = name
        subjects.add(subject)
    return addresses


def _tenants(con, topics):
    if not con.execute("SELECT 1 FROM sqlite_master WHERE name='storefronts'").fetchone():
        return _addresses(topics,[])
    return _addresses(topics,con.execute("SELECT slot,label FROM storefronts"))


def sync(force=False):
    """Incremental import. Only a completed source pass may remove missing rows."""
    with _LOCK, closing(_connect()) as out:
        sources = {**_sources(), "": None}
        for sid, in out.execute("SELECT src FROM generations").fetchall():
            if sid not in sources:
                out.execute("DELETE FROM nodes WHERE src=?", (sid,))
                out.execute("DELETE FROM generations WHERE src=?", (sid,))
        if force:
            lands._wiki_tags.cache_clear()
        counts = Counter()
        for sid, spec in sources.items():
            db = spec["db"] if spec else mediaindex.DB
            sig = _signature(spec)
            try:
                if spec and not spec["root"].is_dir():
                    raise FileNotFoundError
                with lands._open(db) as con:
                    old = out.execute("SELECT value FROM generations WHERE src=?", (sid,)).fetchone()
                    if not old or old[0] != sig:
                        out.execute("DELETE FROM nodes WHERE src=?", (sid,))
                        out.execute("INSERT OR REPLACE INTO generations VALUES(?,?)", (sid,sig))
                    known = {r[0]: None if force else r[1] for r in
                             out.execute("SELECT rel,stamp FROM nodes WHERE src=?", (sid,))}
                    counts["changed"] += (_sync_notes(out, con, sid, spec, known) if spec
                                          else _sync_media(out, con, known))
                    out.executemany("DELETE FROM nodes WHERE src=? AND rel=?", ((sid,k) for k in known))
                    counts["removed"] += len(known)
                    out.commit()
            except (sqlite3.Error, ValueError, OSError):
                out.rollback()
                counts["unavailable"] += 1
        if not counts["unavailable"]:
            addresses = _tenants(out,_themes(out,_active(out)))
            out.execute("DELETE FROM storefronts")
            out.executemany("INSERT INTO storefronts VALUES(?,?)",addresses.items())
            out.execute("INSERT OR REPLACE INTO progress VALUES('updated',?)", (time.time(),))
            if force:
                out.execute("INSERT OR REPLACE INTO progress VALUES('reviewed',?)", (time.time(),))
            else:
                out.execute("INSERT OR IGNORE INTO progress VALUES('reviewed',?)", (time.time(),))
        out.commit()
        counts["indexed"] = out.execute("SELECT count(*) FROM nodes").fetchone()[0]
        counts["facts"] = out.execute("SELECT count(*) FROM facts").fetchone()[0]
        return dict(counts)





_WORKER = None
_LAUNCH = threading.Lock()
_LAST_REQUEST = 0.0
_LAST_ERROR = ""


def _progress():
    if not DB.exists():
        return {}
    with lands._open(DB) as con:
        return dict(con.execute("SELECT k,v FROM progress"))


def _refresh(force):
    global _LAST_ERROR
    try:
        done = sync(force)
        _LAST_ERROR = "Some indexes are unavailable." if done.get("unavailable") else ""
    except (sqlite3.Error, OSError, ValueError):
        _LAST_ERROR = "City index refresh interrupted. Your originals are unchanged."


def schedule(*, changed=False, manual=False, enable=False):
    """Only build for installs that have opened Lands. Coalesce scan bursts.

    Scope follows the configured owner on every pass. Synthetic test vaults
    never update the installed owner's graph.
    """
    global _WORKER, _LAST_REQUEST
    if not enable and not DB.exists():
        return False
    if Path(vault.DB_PATH).resolve().parent != DB.resolve().parent:
        return False
    now = time.time()
    with _LAUNCH:
        if _WORKER and _WORKER.is_alive():
            return True
        if not manual and now-_LAST_REQUEST < 30:
            return False
        try:
            times = _progress()
        except sqlite3.Error:
            times = {}
        # A daily incremental pass catches media captions, a weekly re-read
        # catches repaired tags even if the file's indexed timestamp survived.
        weekly = now - times.get("reviewed", times.get("updated", 0)) >= 7*86400
        if not (manual or changed or weekly or now-times.get("updated", 0) >= 86400):
            return False
        _LAST_REQUEST = now
        _WORKER = threading.Thread(target=_refresh, args=(weekly,), name="vira-landgraph", daemon=True)
        _WORKER.start()
        return True


def _active(con):
    valid = dict(con.execute("SELECT src,value FROM generations"))
    return {sid: s for sid, s in {**_sources(), "": None}.items()
            if valid.get(sid) == _signature(s) and
            (s["db"].is_file() and s["root"].is_dir() if s else mediaindex.DB.is_file())}


def _in(values):
    return "(" + ",".join("?" for _ in values) + ")"


def overview():
    working = schedule(enable=True)
    result = dict(counts={}, topics=[], working=working, warning=_LAST_ERROR, updated=0)
    if not DB.exists():
        return result
    try:
        with lands._open(DB) as con:
            sources = _active(con)
            result["updated"] = _progress().get("updated", 0)
            if sources:
                result["counts"] = dict(con.execute(f"""
                    SELECT place,count(DISTINCT node) FROM facts JOIN nodes ON node=id
                    WHERE src IN {_in(sources)} GROUP BY place""", list(sources)))
                # Repeated author tags create their own destinations outside
                # the hand-built trades. Never send a private label to a model.
                topics = _themes(con, sources)
                result["topics"] = topics[:64]
                addresses = _tenants(con,topics)
                totals = {t["label"]:t["total"] for t in topics}
                result["storefronts"] = {f"collection{i}":name for i,name in addresses.items()}
                result["counts"].update({f"collection{i}":totals[name] for i,name in addresses.items()})
    except sqlite3.Error:
        result["warning"] = "City index is being prepared."
    return result


def _identity(key, sources):
    if key.startswith("n:"):
        row, rel = vault._source_path(key[2:])
        spec = sources.get(row["spec"]["id"])
        if spec and lands._allowed(spec, rel):
            return spec["id"], rel
    if key.startswith("m:") and "" in sources and key[2:].isdigit():
        return "", str(int(key[2:]))
    raise ValueError("Unknown save")


def _read(spec, rel, chunk=None, term=""):
    with lands._open(spec["db"] if spec else mediaindex.DB) as con:
        if spec:
            return lands._note(con, spec, rel, chunk, term)
        return lands._media(con, int(rel), term)


def resolve(key):
    """A saved reference confers no access to disconnected or deleted items."""
    sources = {**_sources(), "": None}
    sid, rel = _identity(key, sources)
    try:
        return _read(sources[sid], rel)
    except (OSError, sqlite3.Error, ValueError, OverflowError):
        return None


def _hints(con, node):
    return [dict(place=p, role=role, term=term, lane=lane)
            for p, role, term, lane in con.execute(
                "SELECT place,role,term,lane FROM facts WHERE node=? "
                "ORDER BY weight DESC,place,term", (node,))]


def _enrich(con, row, sources, place="", terms=(), label=""):
    """Resolve the winning passage. Never use a still to illustrate speech."""
    args = [row["id"]]
    where = "node=?"
    if place:
        where += " AND place=?"
        args.append(place)
    if terms:
        where += f" AND term IN {_in(terms)}"
        args.extend(terms)
    # A tag collection does not need a second, unrelated passage or frame.
    fact = None
    if not label or terms or place:
        fact = con.execute(f"SELECT * FROM facts WHERE {where} "
                           "ORDER BY weight DESC,length(term) DESC,term LIMIT 1", args).fetchone()
    lane = fact["lane"] if fact else "tag"
    term = fact["term"] if fact else label
    spec = sources[row["src"]]
    item = _read(spec, row["rel"], fact["chunk"] if fact else None, term)
    if not item:
        return None
    item.update(address=place or (fact["place"] if fact else "archives"), lane=lane,
                reason=term, facets=_hints(con, row["id"]), moment=row["moment"])
    if spec:
        for image in item["images"]:
            image["matched"] = (lane=="frame" and
                                term in concepts(image["label"]+" "+image["caption"]))
        # Keep all corroborating stills on a clip. The exact indexed frame
        # comes first even when a second illustration uses the same term.
        if lane == "frame":
            original = vault._public_path(spec, fact["frame"])
            item["images"].sort(key=lambda im: (not im["matched"], im["path"] != original))
            if not any(i["matched"] for i in item["images"]):
                if term not in concepts(item["title"]+" "+item["blurb"]):
                    return None
                item["lane"] = lane = "title"
        if lane in ("title", "tag"):
            item["match"] = item.get("blurb") or item["title"]
    elif lane in ("speech", "ocr", "caption", "message", "document"):
        field = {"speech":"transcript", "message":"context", "document":"doc_text"}.get(lane, lane)
        with lands._open(mediaindex.DB) as src:
            evidence = src.execute(f"SELECT {field} FROM content WHERE seq=?", (row["rel"],)).fetchone()
            if not evidence or term not in concepts(evidence[0] or ""):
                return None
            item["match"] = lands._excerpt(evidence[0], term)
    return item


def _ranked(con, sources, place, terms, label, kind, related, year):
    filters = [f"n.src IN {_in(sources)}"]
    args = list(sources)
    if place:
        filters.append("f.place=?")
        args.append(place)
    if terms:
        filters.append(f"f.term IN {_in(terms)}")
        args.extend(terms)
    if label:
        filters.append("n.id IN (SELECT node FROM labels WHERE label=?)")
        args.append(label)
    if kind != "all":
        filters.append("n.kind=?")
        args.append(kind)
    if year:
        filters.append("strftime('%Y',n.moment,'unixepoch')=?")
        args.append(str(year))
    if related:
        filters.append("n.id!=?")
        args.append(related)
    # Keep all matches reachable. Title or visual evidence outranks a
    # passing reference. Shared concepts outrank isolated word overlap.
    rank = ("n.moment DESC" if place=="archives" and not terms else
            "max(f.weight) + min(count(DISTINCT f.term),4) * 1.35 DESC,"
            "max(length(f.term)) DESC,n.moment DESC" if terms else
            "max(f.weight) DESC,min(count(DISTINCT f.term),4) DESC,n.moment DESC")
    return con.execute(f"""SELECT n.* FROM nodes n LEFT JOIN facts f ON f.node=n.id
        WHERE {' AND '.join(filters)} GROUP BY n.id ORDER BY {rank},n.id""", args).fetchall()


@settings.pinned()
def locate(result, query=""):
    """Add city directions without substituting evidence from another match."""
    if not result.get("items") or not DB.exists():
        return result
    terms = concepts(query)
    try:
        with lands._open(DB) as con:
            sources = _active(con)
            for item in result["items"]:
                try:
                    sid, rel = _identity(item["key"], sources)
                except (ValueError, KeyError, OSError):
                    continue
                row = con.execute("SELECT id,moment FROM nodes WHERE src=? AND rel=?", (sid,rel)).fetchone()
                if not row:
                    continue
                facets = _hints(con, row[0])
                item.update(facets=facets, moment=row[1])
                if facets:
                    winner = next((f for f in facets if f["term"] in terms),facets[0])
                    item["address"] = winner["place"]
    except (sqlite3.Error, OSError):
        pass  # Original library search is usable during the first build.
    return result


@settings.pinned()
def discover(place="", query="", label="", related="", kind="all", page=0, year=None, key=""):
    """Browse a place or follow a path across it using indexed evidence."""
    if (place and place not in PLACES) or kind not in ("all", *lands.KINDS):
        raise ValueError("Invalid city selection")
    terms = sorted(concepts(query) if key else query_terms(query))
    empty = dict(items=[], page=0, size=lands.PAGE, total=0, warnings=[], terms=terms)
    if not DB.exists():
        return empty
    with lands._open(DB) as con:
        sources = _active(con)
        if not sources:
            return empty
        seed = None
        links = []
        if related:
            sid, rel = _identity(related, sources)
            seed = con.execute("SELECT id FROM nodes WHERE src=? AND rel=?", (sid,rel)).fetchone()
            if not seed or not _read(sources[sid], rel):
                return empty
            seed = seed[0]
            links = _hints(con, seed)
            choices = {r["term"] for r in links} - {"photo", "video"}
            terms = sorted(choices.intersection(terms) if terms else choices)
            if not terms:
                return dict(empty, links=links)
        if query and not terms and not (key and query in ("photo","video")):
            return empty
        if key:
            if query in ("photo", "video"):
                terms = [query]
            sid, rel = _identity(key, sources)
            row = con.execute("SELECT * FROM nodes WHERE src=? AND rel=?", (sid,rel)).fetchone()
            if not row or not any((not place or f["place"] == place) and
                                  (not terms or f["term"] in terms) for f in _hints(con, row["id"])):
                return empty
            rows = [row]
        else:
            rows = _ranked(con, sources, place, terms, label.casefold(), kind, seed, year)
        page = max(0,min(page,(len(rows)-1)//lands.PAGE))
        items, warnings = [], []
        for row in rows[page*lands.PAGE:(page+1)*lands.PAGE]:
            try:
                item = _enrich(con, row, sources, place, terms, label)
            except (sqlite3.Error, ValueError, OSError):
                item = None
            if item:
                items.append(item)
            else:
                warnings.append("A source has changed or is no longer available.")
        return dict(items=items, page=page, size=lands.PAGE, total=len(rows), terms=terms,
                    warnings=list(dict.fromkeys(warnings)), links=links)



if __name__ == "__main__":
    print(json.dumps(sync()))
