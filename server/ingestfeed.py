"""The Inflow — the nightly ingest, as one browsable shelf.

Six routines feed this vault every night: x-bookmarks-poll, youtube-subs-poll,
the Voice Memos export, plaud-ingest, the Notes-app export, and the Chrome
reading list capture (added 2026-11-28). Each lands a
raw capture in `raw/`, and the nightly `tcil-full-ingest` turns it into a
`type: source-summary` note in `wiki/` — which is where the reading actually
is: the takeaways, the extracted charts with their timestamps, the links back
to the original. Nothing surfaced those as a SET. They were reachable one at a
time through Find, and only if you already knew what you were looking for.

THE ITEM IS THE SUMMARY, NOT THE RAW FILE. That is the whole modelling
decision and it is forced by the data: five voice memos from one morning
became ONE summary (`coffee-and-cap-rates-summer-2026`), and a raw with no
summary yet has nothing to read. The summary is the readable unit; its raws
are provenance hanging off it.

ONE EXCEPTION: A CAPTURE WITH NO SUMMARY YET IS STILL LISTED. The summary is
written by a nightly run, so a page saved this morning was invisible until
tomorrow, and for as long as that run failed (84 Chrome reading list pages
sat unlisted for twelve days in 2026-11). Such a capture gets a card built
from the raw file itself, marked `pending`; when its summary arrives the
card is the summary's.

DERIVED, NEVER STORED — the atlasvault/walkthroughs discipline. A nightly
routine keeps adding to this corpus, so a stored copy would be stale by
morning. The whole scan is a 1.24s read of 8,239 notes (measured on the real
vault), cached on a fingerprint of (count, newest mtime) that costs 0.03s to
compute, so an unchanged vault answers from memory and an ingest that landed
overnight is picked up on the first read after it.

BUCKETING IS A THREE-RUNG LADDER, and the second rung is not optional. The
obvious implementation reads the `source: "[[raw/...]]"` pointer, and on this
vault that alone finds 626 of the 1,027 items — it misses every YouTube
summary written without a raw pointer, and it misses voice memos entirely,
because the merged one names its recordings only in prose. Tags and the
source_url domain recover the rest. Measured: 626 -> 1,027.

WHAT IS LEFT OUT IS REPORTED, NEVER SILENT. Instagram is 5,454 summaries on
this vault against 1,027 for the five named routines, so including it by
default would bury the shelf in exactly the way ranking buried the retros in
Find. It is a SOURCE THAT IS OFF, not a source that is absent: the chip is
there, the count is stated, one click turns it on.

WHERE IT IS FROM AND HOW IT WAS SAVED ARE TWO FACTS. `source` says which
routine fetched a capture; `origin` says where the content itself is from.
They differ for most of what the Notes routine brings in: 707 of its 860
summaries are Instagram posts the owner saved by pasting a link into Notes,
and the Reader named every one "Notes capture". The Reader filters by
origin and states the routine beside it.

A STUB IS LISTED ONLY WHEN ASKED FOR. The nightly ingest writes a placeholder
summary (`source_type: stub`) for a note that is private or empty, so its own
bookkeeping stays complete. It has nothing to read; the feed leaves stubs
out and says how many, the same rule as a source that is off.
"""
from __future__ import annotations

import hashlib
import re
import shutil
import subprocess
import time
from pathlib import Path

from . import settings

ROOT = Path(__file__).resolve().parent.parent
THUMB_DIR = ROOT / "data" / "vault-thumbs"
THUMB_PX = 520

# One table drives the bucketing, the chips, the labels and the defaults, so a
# sixth ingest routine is a row rather than an edit in four places.
#   paths  — fragments of the `source:` raw pointer (rung 1)
#   tags   — whole-word tag matches (rung 2)
#   hosts  — source_url domains (rung 3)
#   raw    — the folders under raw/ a capture routine saves into. A capture
#            there that no summary points to yet is listed as PENDING (see
#            _raw_units). Only routines that keep saving name one: Plaud has no
#            folder of its own, and a reading room's raw folder holds items
#            that were never meant to get a summary each.
SOURCES = [
    {"id": "youtube", "label": "YouTube", "on": True, "glyph": "video",
     "paths": ("/youtube-subs/",), "tags": ("youtube",),
     "hosts": ("youtube.com", "youtu.be"), "raw": ("youtube-subs",)},
    {"id": "x", "label": "X", "on": True, "glyph": "post",
     "paths": ("/x-bookmarks/",), "tags": ("x-bookmark",),
     "hosts": ("x.com", "twitter.com"), "raw": ("x-bookmarks",)},
    {"id": "voice-memo", "label": "Voice memos", "on": True, "glyph": "audio",
     "paths": ("/voice-memos/", "voicememo"), "tags": ("voice-memo",),
     "hosts": (), "raw": ("voice-memos",)},
    {"id": "plaud", "label": "Plaud", "on": True, "glyph": "audio",
     "paths": ("plaud",), "tags": ("plaud-transcript",), "hosts": ()},
    {"id": "notes", "label": "Notes", "on": True, "glyph": "note",
     "paths": ("/notes-app/",), "tags": ("notes-app",), "hosts": (),
     "raw": ("notes-app",)},
    # The Chrome reading list capture (server/chromereading.py) writes raws
    # under raw/chrome-reading-list/. Only the pointer identifies them: their
    # tags (clippings, web-clip) are shared with hand-made Web Clipper saves,
    # and a page from any host can be on the Chrome reading list.
    {"id": "chrome-reading", "label": "Chrome reading list", "on": True,
     "glyph": "read", "paths": ("/chrome-reading-list/",), "tags": (),
     "hosts": (), "raw": ("chrome-reading-list",)},
    # Off by default. Real ingest, wrong scale for this shelf — see the module
    # docstring. The count is always reported so "off" never reads as "none".
    {"id": "instagram", "label": "Instagram", "on": False, "glyph": "image",
     "paths": ("/instagram/",), "tags": ("instagram",),
     "hosts": ("instagram.com",), "raw": ("instagram",)},
    {"id": "reading-room", "label": "Reading rooms", "on": False,
     "glyph": "read", "paths": ("/reading-room/",), "tags": (), "hosts": ()},
]
BY_ID = {s["id"]: s for s in SOURCES}
DEFAULT_ON = tuple(s["id"] for s in SOURCES if s["on"])

# Where a capture's content is from, in the order the Reader offers them. A
# host decides first; with no host the routine does (a Plaud recording has no
# address). `web` is any other page with an address; `note` is the owner's own
# note; `document` is the rest: files added to the vault by hand.
ORIGINS = [
    {"id": "youtube", "label": "YouTube", "hosts": ("youtube.com", "youtu.be"),
     "sources": ("youtube",)},
    {"id": "instagram", "label": "Instagram", "hosts": ("instagram.com",),
     "sources": ("instagram",)},
    {"id": "x", "label": "X", "hosts": ("x.com", "twitter.com"),
     "sources": ("x",)},
    {"id": "recording", "label": "Recordings", "hosts": (),
     "sources": ("plaud", "voice-memo")},
    {"id": "web", "label": "Web pages", "hosts": (), "sources": ()},
    {"id": "note", "label": "Your notes", "hosts": (), "sources": ("notes",)},
    {"id": "document", "label": "Documents", "hosts": (), "sources": ()},
]
STUB_TYPE = "stub"

FM_RE = re.compile(r"^---\n(.*?)\n---\n?", re.S)
SUMMARY_RE = re.compile(r"^type:\s*source-summary\s*$", re.M)
# `![[path]]` and `![[path|size]]` — Obsidian's embed. Every one of the 12,002
# in this vault carries a full vault-relative path and every one resolves on
# disk (measured), so the card never needs the stem map to show a picture.
EMBED_RE = re.compile(r"!\[\[([^\]|\n]+?)(?:\|[^\]\n]*)?\]\]")
# A Visuals row: the embed, then a bold label, then prose, then a deep link.
VIS_RE = re.compile(
    r"^\s*[-*]\s*!\[\[([^\]|\n]+?)(?:\|[^\]\n]*)?\]\]\s*(.*)$", re.M)
BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
DEEP_RE = re.compile(r"\[[^\]]*\]\((https?://[^)\s]+)\)")
WIKI_RE = re.compile(r"\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]")
HEAD_RE = re.compile(r"^#{1,6}\s")
TIME_RE = re.compile(r"^(\d{1,2}:\d{2}(?::\d{2})?)\s*[-\u2014]\s*(.*)$")
IMG_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".heic"}

# Tags that say which pipe a note came down rather than what it is about. The
# card already states its source, so repeating it as a topic chip is noise.
PLATFORM_TAGS = {
    "youtube", "x-bookmark", "x-com", "instagram", "notes-app", "voice-memo",
    "plaud-transcript", "note-to-self", "reading-room",
}

_cache = {"key": None, "cards": None, "counts": None, "root": None, "at": 0.0,
          "summaries": None, "refs": None, "raw_key": None, "watch": None,
          "units": None}
_TTL = 4.0        # a burst of requests pays for one fingerprint walk


# ------------------------------------------------------------------ helpers --

def vault_root():
    root = settings.get("vault_root")
    if not root:
        return None
    p = Path(root).expanduser()
    return p if p.exists() else None


def _fm_field(fm, name):
    """One scalar out of the frontmatter, unquoted.

    A DOUBLE-QUOTED value carries YAML escapes and they have to come back
    off: 163 titles in this vault are quotes-within-a-quoted-scalar
    (`title: "\\"Please stay\\" — saved music clip"`), and stripping only the
    outer quotes renders the backslashes on the card."""
    m = re.search(r"^%s:\s*(.+)$" % re.escape(name), fm, re.M)
    if not m:
        return ""
    v = m.group(1).strip()
    if len(v) > 1 and v[0] == '"' and v[-1] == '"':
        return v[1:-1].replace('\\"', '"').replace("\\\\", "\\").strip()
    return v.strip("'").strip('"').strip()


def _fm_tags(fm):
    """Tags in either shape this vault writes: an inline `[a, b]` list or a
    block of `  - a` rows."""
    m = re.search(r"^tags:\s*\[(.*?)\]", fm, re.S | re.M)
    if m:
        raw = m.group(1)
    else:
        m = re.search(r"^tags:\s*\n((?:\s*-\s*.+\n?)+)", fm, re.M)
        raw = re.sub(r"^\s*-\s*", "", m.group(1), flags=re.M) if m else ""
    out = []
    for t in re.split(r"[,\n]", raw):
        t = t.strip().strip('"').strip("'").strip()
        if t and t not in out:
            out.append(t)
    return out


def _plain(s):
    """Prose with the markup that only means something inside a note taken
    out: wikilinks become their label, bold/italic markers go."""
    s = WIKI_RE.sub(lambda m: (m.group(2) or m.group(1).split("/")[-1]), s)
    s = re.sub(r"\*\*|__|`", "", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()


_HOST_RE = re.compile(r"^https?://([^/?#:]+)", re.I)


def _host(url):
    """The host of an address, lowercased, without a leading `www.`."""
    m = _HOST_RE.match(url or "")
    host = m.group(1).lower() if m else ""
    return host[4:] if host.startswith("www.") else host


def _host_is(host, name):
    """True when `host` is `name` or a subdomain of it. A plain substring
    test read xerox.com as x.com."""
    return bool(host) and (host == name or host.endswith("." + name))


def _origin(src, url):
    """Where the content is from: one of ORIGINS' ids."""
    host = _host(url)
    for o in ORIGINS:
        if any(_host_is(host, h) for h in o["hosts"]):
            return o["id"]
    for o in ORIGINS:
        if src in o["sources"] and (o["id"] != "note" or not host):
            return o["id"]
    return "web" if host else "document"


def _seconds(duration):
    """A running time written `3:57`, `01:16` or `2:47:17`, in seconds; 0
    when there is none or it is not in that form."""
    parts = (duration or "").strip().split(":")
    if not 2 <= len(parts) <= 3 or not all(p.isdigit() for p in parts):
        return 0
    n = 0
    for p in parts:
        n = n * 60 + int(p)
    return n


def _bucket(pointer, tags, url):
    """Which ingest routine this came down. Ladder order is precedence: the
    raw pointer is a fact, the tag is an assertion, the domain is a guess."""
    tagset = {t.lower() for t in tags}
    host = _host(url)
    for rung in ("paths", "tags", "hosts"):
        for s in SOURCES:
            if rung == "paths" and pointer:
                if any(x in pointer for x in s["paths"]):
                    return s["id"]
            elif rung == "tags":
                if tagset & set(s["tags"]):
                    return s["id"]
            elif rung == "hosts" and host:
                if any(_host_is(host, h) for h in s["hosts"]):
                    return s["id"]
    return "other"


def _blurb(body, cap=340):
    """The first real paragraph — what this note is, in the author's words.

    Skips headings, the Visuals rows, blockquotes (this vault opens several
    summaries on a transcription caveat, which is true and is not what the
    note is about) and bare embeds."""
    for raw in body.split("\n"):
        line = raw.strip()
        if not line or HEAD_RE.match(line) or line.startswith(">"):
            continue
        if line.startswith("!") or line.startswith("|"):
            continue
        if re.match(r"^\s*[-*]\s*!\[\[", raw):
            continue
        text = _plain(line)
        if len(text) < 40:
            continue
        if len(text) <= cap:
            return text
        cut = text[:cap].rsplit(" ", 1)[0]
        return cut.rstrip(",;:.-") + "\u2026"
    return ""


def _visuals(body, root):
    """Every extracted image, with whatever the note says about it.

    A Visuals row carries four things and they are worth keeping apart: the
    embed, a bold `1:29 - Archival reactor core cross-sections` label, the
    prose that reads it, and a `[-> video](...&t=89s)` deep link back to the
    exact second. The timestamp and that link are what turn a contact sheet
    into 'watch from here', which is the decision this shelf exists to serve.
    """
    seen, out = set(), []
    for m in VIS_RE.finditer(body):
        rel, rest = m.group(1).strip(), m.group(2) or ""
        if rel in seen:
            continue
        seen.add(rel)
        out.append(_image(rel, rest, root))
    # Embeds outside the Visuals list still count as pictures — a note that
    # opens on a chart should show it.
    for m in EMBED_RE.finditer(body):
        rel = m.group(1).strip()
        if rel in seen:
            continue
        seen.add(rel)
        out.append(_image(rel, "", root))
    return [i for i in out if i]


def _image(rel, rest, root):
    if Path(rel).suffix.lower() not in IMG_EXT:
        return None
    if not (root / rel).is_file():
        return None
    label = ""
    bold = BOLD_RE.search(rest)
    if bold:
        label = _plain(bold.group(1)).rstrip(".")
        rest = rest[:bold.start()] + rest[bold.end():]
    link = ""
    deep = DEEP_RE.search(rest)
    if deep:
        link = deep.group(1)
        rest = rest[:deep.start()] + rest[deep.end():]
    at = ""
    tm = TIME_RE.match(label)
    if tm:
        at, label = tm.group(1), tm.group(2)
    return {"path": rel, "label": label, "at": at, "link": link,
            "caption": _plain(rest)[:300]}


def _pointers(fm, body):
    """The raw captures behind this summary. Frontmatter first; the merged
    voice-memo summary names its five recordings only in the prose, so the
    body is swept for `raw/` wikilinks too."""
    out = []
    for m in WIKI_RE.finditer(fm + "\n" + body):
        ref = m.group(1).strip()
        if ref.startswith("raw/") and ref not in out:
            out.append(ref)
    return out


def _card(path, text, root, refs=None):
    """One summary note as a card, or None. `refs`, when given, collects EVERY
    raw capture the note points to (the card itself keeps the first eight)."""
    m = FM_RE.match(text)
    if not m or not SUMMARY_RE.search(m.group(1)):
        return None
    fm, body = m.group(1), text[m.end():]
    tags = _fm_tags(fm)
    url = _fm_field(fm, "source_url")
    pointers = _pointers(fm, body)
    if refs is not None:
        for ref in pointers:
            refs.update(_ref_keys(ref))
    pointers = pointers[:8]            # a card shows a few; refs keeps all
    src = _bucket(pointers[0] if pointers else _fm_field(fm, "source"),
                  tags, url)
    date = (_fm_field(fm, "created") or _fm_field(fm, "published")
            or _fm_field(fm, "date") or _fm_field(fm, "updated"))[:10]
    images = _visuals(body, root)
    words = len(body.split())
    topics = [t for t in tags
              if t.lower() not in PLATFORM_TAGS and not t.startswith("cat/")]
    rel = "wiki/" + path.name
    kind = _fm_field(fm, "source_type")
    duration = _fm_field(fm, "duration")
    return {
        # HASHED, NOT THE STEM: 102 of this vault's 8,239 note names are
        # longer than 64 characters, and a digest is a short id that is
        # stable across rebuilds.
        "id": "if" + hashlib.sha1(rel.encode("utf-8")).hexdigest()[:14],
        "path": rel,
        "title": _plain(_fm_field(fm, "title")) or path.stem.replace("-", " "),
        "source": src,
        "origin": _origin(src, url),
        "kind": kind,
        "stub": (kind.lower() == STUB_TYPE
                 or STUB_TYPE in {t.lower() for t in tags}),
        "date": date,
        "url": url,
        "raws": pointers,
        "duration": duration,
        "seconds": _seconds(duration),
        "blurb": _blurb(body),
        "images": images,
        "image_count": len(images),
        "topics": topics[:8],
        "links": len(set(WIKI_RE.findall(body))),
        "words": words,
        "minutes": max(1, round(words / 220)),
    }


# ----------------------------------------------------------------- pending --

CAPTURE_FILE = "capture.md"
_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")
_H1_RE = re.compile(r"^#\s+(.+?)\s*$", re.M)


def _unit_key(rel):
    """What a capture is called when a summary points to it, however the
    pointer was spelled: case folded, `.md` and a trailing `/capture` off, so
    `raw/x/Post.md`, `raw/x/post` and `raw/x/post/capture.md` are one key."""
    key = rel.split("#", 1)[0].strip().rstrip("/").lower()
    if key.endswith(".md"):
        key = key[:-3]
    if key.endswith("/capture"):
        key = key[:-len("/capture")]
    return key


def _ref_keys(ref):
    """Every capture a pointer covers. A pointer INTO a capture's folder
    (`raw/x/post/frames/1.jpg`) covers that capture, so each prefix from
    `raw/<folder>/<name>` down is a key."""
    parts = [p for p in ref.split("#", 1)[0].split("/") if p]
    return {_unit_key("/".join(parts[:i])) for i in range(3, len(parts) + 1)}


def _raw_units(root):
    """Every capture the routines have saved, and the folders to watch.

    Returns (units, watch). A unit is (source id, vault path, mtime). A capture
    is a Markdown file directly in the routine's raw folder, or a folder
    holding capture.md, either directly there or one folder down (the Notes
    routine keeps its fetched posts under `captures/`). Nothing else in a
    capture's folder is a capture.

    `watch` is every folder where a capture can still APPEAR: each raw folder,
    and each folder inside one that holds no capture.md yet (a group folder
    such as `captures/`, or a capture whose file is still being written). A
    folder's own mtime moves when an entry is added to it, so those few stats
    say whether this walk (0.2 s over 8,009 captures, measured) must run
    again; see _watch_key."""
    out, watch = [], []

    def take(src, p):
        try:
            st = p.stat()
        except OSError:
            return
        out.append((src, p.relative_to(root).as_posix(), st.st_mtime_ns))

    def entries(d):
        try:
            return sorted((e for e in d.iterdir()
                           if not e.name.startswith((".", "_"))),
                          key=lambda e: e.name)
        except OSError:
            return []

    for s in SOURCES:
        for folder in s.get("raw", ()):
            top = root / "raw" / folder
            watch.append(top)
            for e in entries(top):
                if e.is_file():
                    if e.suffix.lower() == ".md":
                        take(s["id"], e)
                elif (e / CAPTURE_FILE).is_file():
                    take(s["id"], e / CAPTURE_FILE)
                else:
                    watch.append(e)
                    for sub in entries(e):
                        if not sub.is_dir():
                            continue
                        if (sub / CAPTURE_FILE).is_file():
                            take(s["id"], sub / CAPTURE_FILE)
                        else:
                            watch.append(sub)
    return out, watch


def _watch_key(watch):
    """The watched folders' mtimes: changes when a capture is added, removed,
    or gets its capture.md. A folder that is gone reads as 0."""
    key = []
    for d in watch:
        try:
            key.append((str(d), d.stat().st_mtime_ns))
        except OSError:
            key.append((str(d), 0))
    return tuple(key)


def _pending_card(src, rel, mtime_ns, root):
    """A card for a saved capture that has no summary yet, read from the raw
    file itself. Same fields as a summary's card, plus `pending`."""
    path = root / rel
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    m = FM_RE.match(text)
    fm, body = (m.group(1), text[m.end():]) if m else ("", text)
    title = _plain(_fm_field(fm, "title"))
    if not title:
        h = _H1_RE.search(body)
        stem = path.parent.name if path.name == CAPTURE_FILE else path.stem
        title = _plain(h.group(1)) if h else stem.replace("-", " ")
    date = ""
    for name in ("captured", "created", "published", "date"):
        v = _fm_field(fm, name)[:10]
        if _DAY_RE.match(v):
            date = v
            break
    if not date:
        date = time.strftime("%Y-%m-%d", time.localtime(mtime_ns / 1e9))
    url = _fm_field(fm, "source_url") or _fm_field(fm, "source")
    words = len(body.split())
    desc = _plain(_fm_field(fm, "description"))
    url = url if url.startswith(("http://", "https://")) else ""
    duration = _fm_field(fm, "duration")
    return {
        "id": "if" + hashlib.sha1(rel.encode("utf-8")).hexdigest()[:14],
        "path": rel,
        "title": title,
        "source": src,
        "origin": _origin(src, url),
        "kind": _fm_field(fm, "source_type"),
        # A capture still waiting for its summary is never a stub: the stub
        # is what the ingest writes once it has looked.
        "stub": False,
        "date": date,
        "url": url,
        "raws": [rel],
        "duration": duration,
        "seconds": _seconds(duration),
        # Capped like a summary's blurb (_blurb): one line on a card.
        "blurb": desc[:340],
        "images": [],
        "image_count": 0,
        "topics": [],
        "links": 0,
        "words": words,
        "minutes": max(1, round(words / 220)),
        "pending": True,
    }


# --------------------------------------------------------------------- scan --

def _fingerprint(wiki):
    n = 0
    newest = 0
    for p in wiki.glob("*.md"):
        try:
            st = p.stat()
        except OSError:
            continue
        n += 1
        if st.st_mtime_ns > newest:
            newest = st.st_mtime_ns
    return (str(wiki), n, newest)


def scan(force=False):
    """Every source-summary in the vault, and every saved capture still
    waiting for one, as cards. Cached on two fingerprints: the wiki's and the
    raw folders'. Only a changed wiki re-reads the summaries (the slow part);
    a newly saved capture re-reads just the captures that are waiting.

    Returns (cards, counts) where counts is per-source over EVERYTHING found,
    including the sources that are off — that is what lets the UI state what
    it is not showing."""
    root = vault_root()
    if root is None:
        return [], {}
    wiki = root / "wiki"
    if not wiki.is_dir():
        return [], {}
    now = time.monotonic()
    if (not force and _cache["cards"] is not None
            and _cache["root"] == str(root) and now - _cache["at"] < _TTL):
        return _cache["cards"], _cache["counts"]
    key = _fingerprint(wiki)
    same_root = _cache["root"] == str(root)
    watch = _cache["watch"] if same_root else None
    raw_key = _watch_key(watch) if watch is not None else None
    _cache["root"], _cache["at"] = str(root), now
    if (not force and _cache["key"] == key and raw_key is not None
            and _cache["raw_key"] == raw_key and _cache["cards"] is not None):
        return _cache["cards"], _cache["counts"]
    if force or raw_key is None or _cache["raw_key"] != raw_key:
        units, watch = _raw_units(root)
        raw_key = _watch_key(watch)
        _cache["units"], _cache["watch"] = units, watch
    units = _cache["units"]
    if (force or not same_root or _cache["key"] != key
            or _cache["summaries"] is None):
        summaries, refs = [], set()
        for p in sorted(wiki.glob("*.md")):
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            card = _card(p, text, root, refs)
            if card:
                summaries.append(card)
        _cache["summaries"], _cache["refs"] = summaries, refs
    summaries, refs = _cache["summaries"], _cache["refs"]
    cards = list(summaries)
    for src, rel, mtime_ns in units:
        if _unit_key(rel) in refs:
            continue
        card = _pending_card(src, rel, mtime_ns, root)
        if card:
            cards.append(card)
    counts = {}
    for card in cards:
        counts[card["source"]] = counts.get(card["source"], 0) + 1
    cards.sort(key=lambda c: (c["date"], c["title"]), reverse=True)
    _cache["key"], _cache["raw_key"] = key, raw_key
    _cache["cards"], _cache["counts"] = cards, counts
    return cards, counts


def feed(sources=None, force=False, cover_only=False, stubs=True):
    """The shelf: cards for the selected sources, plus what was left out.

    `cover_only` is for the Reader, which draws one picture per card: it
    keeps that picture's path and leaves the rest of the list out (it was
    7 of the payload's 9 MB). `image_count` still says how many there are.

    `stubs=False` leaves placeholder summaries out; `stubs` in the answer is
    how many the selected sources hold either way, so what is hidden is
    counted."""
    cards, counts = scan(force=force)
    want = set(sources) if sources else set(DEFAULT_ON)
    picked = [c for c in cards if c["source"] in want]
    stub_count = sum(1 for c in picked if c.get("stub"))
    # Copies, never the cached dicts: `scan()` hands back the cache itself.
    shown = [dict(c) for c in picked if stubs or not c.get("stub")]
    if cover_only:
        for card in shown:
            card["images"] = [{"path": im["path"]} for im in card["images"][:1]]
    known = {s["id"] for s in SOURCES}
    chips = [{"id": s["id"], "label": s["label"], "glyph": s["glyph"],
              "count": counts.get(s["id"], 0), "on": s["id"] in want}
             for s in SOURCES]
    other = sum(v for k, v in counts.items() if k not in known)
    if other:
        chips.append({"id": "other", "label": "Other captures",
                      "glyph": "note", "count": other,
                      "on": "other" in want})
    by_origin = {}
    for c in shown:
        by_origin[c["origin"]] = by_origin.get(c["origin"], 0) + 1
    return {
        "items": shown,
        "sources": chips,
        # Where the shown items are from, counted over what is shown.
        "origins": [{"id": o["id"], "label": o["label"],
                     "count": by_origin.get(o["id"], 0)} for o in ORIGINS],
        "stubs": stub_count,
        "total": len(cards),
        "shown": len(shown),
        "images": sum(c["image_count"] for c in shown),
        # Saved, shown, and still waiting for a summary.
        "pending": sum(1 for c in shown if c.get("pending")),
        "vault": bool(vault_root()),
    }


def status():
    cards, counts = scan()
    waiting = sum(1 for c in cards if c.get("pending"))
    return {"vault": bool(vault_root()), "summaries": len(cards) - waiting,
            "pending": waiting, "by_source": counts}


# ------------------------------------------------------------------- assets --

def asset_path(rel):
    """A vault-relative path to a real file inside the vault, or None.

    Containment is checked at READ time and against the resolved path, so a
    `..` segment or a symlink pointing out of the vault refuses rather than
    serving whatever it lands on — the _vault_file pattern."""
    root = vault_root()
    if not root or not rel:
        return None
    try:
        p = (root / rel).resolve()
        p.relative_to(root.resolve())
    except (OSError, ValueError):
        return None
    if not p.is_file() or p.suffix.lower() == ".md":
        return None
    return p


def thumb_path(rel):
    """A downscaled copy for grid tiles, or the original when we cannot make
    one. The source mtime is IN THE NAME, so an image replaced in place gets a
    fresh thumb instead of a stale cached one (the docthumbs invalidation)."""
    src = asset_path(rel)
    if src is None or src.suffix.lower() not in IMG_EXT:
        return None
    try:
        mt = int(src.stat().st_mtime)
    except OSError:
        return None
    key = hashlib.sha1(rel.encode("utf-8")).hexdigest()[:16]
    out = THUMB_DIR / ("%s-%d.jpg" % (key, mt))
    if out.is_file():
        return out
    sips = shutil.which("sips")
    if not sips:
        return src            # honest fallback: full size beats no picture
    try:
        THUMB_DIR.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [sips, "-s", "format", "jpeg", "-Z", str(THUMB_PX),
             str(src), "--out", str(out)],
            capture_output=True, timeout=25, check=True)
    except (OSError, subprocess.SubprocessError):
        return src
    if not out.is_file():
        return src
    for old in THUMB_DIR.glob(key + "-*.jpg"):
        if old != out:
            try:
                old.unlink()
            except OSError:
                pass
    return out
