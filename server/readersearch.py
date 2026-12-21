"""Search inside the documents the Reader lists.

The Reader's search box filters its rows by title in the browser. This module
answers the other half: which documents hold the words in their TEXT. It
returns the Reader's own address for each one, so the screen can add those
rows under its title matches.

Three kinds of document are covered, each addressed the way the Reader
addresses it:

  main vault note      `wiki/<name>.md`, `Briefs/<name>.md`,
                       `Sessions/<name>.md`, `plans/<name>.md`, and a saved
                       capture still waiting for its summary
                       (`raw/<routine>/.../capture.md`)      locator_kind vault
  Sessions vault note  `@sessions/<path under that vault>`   locator_kind vault
  HTML document        `/docs/dossiers/<slug>/` and the other addresses in
                       the documents registry, `/explainer/<name>/`
                                                             locator_kind url

WHY NOT FIND'S VAULT SEARCH. `vault.query_notes` already searches the main
vault and the Sessions vault from a full-text index, and it was measured
first (2026-12-20, the owner's vaults): 0.2 s for the whole main vault, where
most of the first 200 matches were files the Reader does not list, and 0.4 to
1.3 s once limited to the Reader's folders. It matches whole words inside one
chunk of a note and widens to any-word matches, so it cannot promise what the
screen's title filter promises: every term present, a part of a word enough,
punctuation ignored. It does not cover the HTML documents at all. One matcher
for all three kinds keeps the text half and the title half of the search box
behaving the same way.

HOW IT WORKS. The folded text of every covered file is held in memory:
13,480 documents and 66 MB on the owner's vaults (2026-12-20), built by the
first search in 2.4 s and searched in 0.02 to 0.07 s after that. A search
first checks the files' modification times and sizes, at most once every
REFRESH_S seconds, and reads again only the files that changed. Nothing is
written anywhere.

TWO THINGS A READER OF THIS FILE WOULD NOT GUESS. A page's
`<script type="application/json">` blocks are searched (see _html_text): a
deep dive keeps most of its words there. And a saved capture with no summary
yet is searched only once the feed has been loaded in this process (see
_pending_captures).

Matching folds both sides the way the screen does: lowercase, every run of
characters other than a-z and 0-9 becomes one space. Terms are ANDed, a
"quoted phrase" is one term, and a term matches as a substring, so `read`
finds `reader` and `cap-rates` finds `cap rates`.
"""
from __future__ import annotations

import html
import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import readinglist, settings

DEFAULT_LIMIT = 80
MAX_LIMIT = 200
SNIPPET_CHARS = 160
# How much of the snippet comes before the matched term.
SNIPPET_LEAD = 50
# A term shorter than this matches nearly every document.
MIN_TERM = 2
# The text of one HTML page is kept up to this many characters; a match past
# it is not found. The longest page on the owner's install holds 1.4 million
# (2026-12-20), so today nothing is cut; the cap is there for a page that is
# not a document at all.
HTML_TEXT_CAP = 2_000_000
# A string in a page's data block that is this long with no space in it is an
# encoded picture or an address, not reading text.
DATA_WORD_MAX = 200
# How much of a note is cleaned of Markdown to make one snippet: this many
# characters on each side of the match. Cleaning whole notes for 80 hits took
# 0.14 s; a note can be 200,000 characters.
SNIPPET_WINDOW = 400
# Files are read on a few threads when many are new: the first search after
# a restart reads 13,000 small files, and the disk is what it waits for.
LOAD_THREADS = 8
LOAD_THREADS_FROM = 200

# A burst of searches (one per pause in typing) pays for one check of the
# files. The check measured 0.06 s over 13,480 files.
REFRESH_S = 4.0
# Listing the Sessions vault walks every session folder (0.5 s measured), and
# the captures waiting for a summary come from the feed's own scan. Both are
# listed again this often; a file that already is listed is still checked for
# changes on the faster clock above.
SLOW_REFRESH_S = 30.0

# Folders of the main vault whose notes the Reader lists, named as the Reader
# names them in its addresses (ingestfeed for wiki, readinglist for the rest).
WIKI_DIR = "wiki"
PLANS_DIR = "plans"

_FOLD = bytearray(b" " * 256)
for _c in b"abcdefghijklmnopqrstuvwxyz0123456789":
    _FOLD[_c] = _c
for _c in b"ABCDEFGHIJKLMNOPQRSTUVWXYZ":
    _FOLD[_c] = _c + 32
_FOLD = bytes(_FOLD)

_TERM_RE = re.compile(r'"[^"]+"|\S+')
_DAY_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
# The frontmatter block at the top of a note. Bytes, because the notes are
# folded as bytes (0.45 s for the 61 MB of wiki notes).
_FM_RE = re.compile(rb"\A(?:\xef\xbb\xbf)?---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)",
                    re.S)
# The date fields ingestfeed reads for a card, in its order of preference.
_FM_DATE_FIELDS = (b"created", b"published", b"date", b"updated", b"captured")
_FM_DATE_RE = re.compile(
    rb"^(created|published|date|updated|captured)[ \t]*:[ \t]*[\"']?(\d{4}-\d{2}-\d{2})",
    re.M)

_HTML_HIDDEN_RE = re.compile(
    r"<(script|style)\b([^>]*)>(.*?)</\1\s*>|<!--.*?-->", re.S | re.I)
_JSON_TYPE_RE = re.compile(r"\btype\s*=\s*[\"']?[^\"'\s>]*json", re.I)
# A tag starts with a letter, a slash or `!`; a bare `<` in prose is text.
_HTML_TAG_RE = re.compile(r"<[a-zA-Z/!][^>]*>")

_MD_FENCE_RE = re.compile(r"^[ \t]*(?:```|~~~).*$", re.M)
_MD_EMBED_RE = re.compile(r"!\[\[[^\]]*\]\]")
_MD_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\([^)]*\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_MD_WIKILINK_RE = re.compile(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]")
_MD_LINE_MARK_RE = re.compile(r"^[ \t]*(?:#{1,6}[ \t]+|>+[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)",
                              re.M)
_MD_RULE_RE = re.compile(r"^[ \t]*(?:[-*_=][ \t]*){3,}$", re.M)
_MD_CHARS_RE = re.compile(r"[*`|]+|__+|~~+")
# Used when the match sits where the cleaner above removes it (a link's
# address): every character that reads as markup becomes a space.
_BARE_RE = re.compile(r"[<>\[\]()*`#|]+")

_lock = threading.Lock()
_state = {"docs": {}, "list": (), "at": None, "slow_at": None, "slow": [],
          "roots": None}


class _Doc:
    """One covered file. Never changed after it is made: a file that changed
    on disk gets a new one, so a search can read these without the lock."""
    __slots__ = ("locator", "kind", "path", "sig", "is_html", "folded",
                 "plain", "date")

    def __init__(self, locator, kind, path, sig, is_html, folded, plain, date):
        self.locator = locator
        self.kind = kind
        self.path = path
        self.sig = sig
        self.is_html = is_html
        self.folded = folded
        self.plain = plain
        self.date = date


# ------------------------------------------------------------------ folding --

def _fold_bytes(data):
    return b" ".join(data.translate(_FOLD).split())


def fold(text):
    """Lowercase, and every run of anything but a-z and 0-9 becomes one space.
    The same result as `rdocFold` in static/app.js."""
    return _fold_bytes(str(text or "").encode("utf-8", "replace")).decode("ascii")


def terms(q):
    """The query as folded terms. A "quoted phrase" is one term; the quotes
    themselves fold away. Terms under MIN_TERM characters are left out."""
    out = []
    for m in _TERM_RE.finditer(str(q or "")):
        t = fold(m.group(0))
        if len(t) >= MIN_TERM and t not in out:
            out.append(t)
    return out


# ------------------------------------------------------------- reading text --

def _split_note(data):
    """(frontmatter, body) of a note's bytes; the frontmatter is not text the
    reader sees, so it is not searched."""
    m = _FM_RE.match(data)
    if not m:
        return b"", data[3:] if data.startswith(b"\xef\xbb\xbf") else data
    return m.group(1), data[m.end():]


def _data_strings(value, out):
    """Every string value in a parsed data block, in document order. Keys are
    field names, not text, and are left out."""
    stack = [value]
    while stack:
        v = stack.pop()
        if isinstance(v, str):
            if len(v) <= DATA_WORD_MAX or " " in v:
                out.append(v)
        elif isinstance(v, list):
            stack.extend(reversed(v))
        elif isinstance(v, dict):
            stack.extend(reversed(list(v.values())))


def _html_text(raw):
    """The text a reader can get to on an HTML page: no code, no style
    blocks, no comments, no tags, entities turned into their characters.

    A `<script type="application/json">` block is data, not code, and it is
    read: a deep dive keeps what its detail column shows in such blocks. On
    the owner's install 29 of 112 pages have them and they hold 7.0 MB of
    text against 1.3 MB in the visible HTML, so leaving them out would miss
    most of what those pages say."""
    blocks = []

    def hide(m):
        if (m.group(1) or "").lower() == "script" and _JSON_TYPE_RE.search(m.group(2) or ""):
            blocks.append(m.group(3))
        return " "

    parts = [_HTML_HIDDEN_RE.sub(hide, raw)]
    for block in blocks:
        try:
            _data_strings(json.loads(block), parts)
        except (ValueError, RecursionError):
            continue
    text = _HTML_TAG_RE.sub(" ", "\n".join(parts))
    return " ".join(html.unescape(text).split())[:HTML_TEXT_CAP]


def _md_plain(body):
    """A note's body as plain reading text: link and image syntax reduced to
    the words shown, heading, list and emphasis marks removed."""
    text = _MD_FENCE_RE.sub(" ", body)
    text = _MD_EMBED_RE.sub(" ", text)
    text = _MD_IMAGE_RE.sub(r"\1", text)
    text = _MD_LINK_RE.sub(r"\1", text)
    text = _MD_WIKILINK_RE.sub(r"\1", text)
    text = _HTML_TAG_RE.sub(" ", text)
    text = _MD_RULE_RE.sub(" ", text)
    text = _MD_LINE_MARK_RE.sub("", text)
    text = _MD_CHARS_RE.sub(" ", text)
    return " ".join(html.unescape(text).split())


def _date_in(name, locator):
    """A day at the start of the file name, else the first one in the path."""
    m = _DAY_RE.match(name) or _DAY_RE.search(locator)
    return m.group(0) if m else ""


def _day(value):
    """`YYYY-MM-DD` from the start of a date or timestamp, else ""."""
    m = _DAY_RE.match(str(value or ""))
    return m.group(0) if m else ""


def _fm_date(fm):
    found = {}
    for m in _FM_DATE_RE.finditer(fm):
        found.setdefault(m.group(1), m.group(2))
    for name in _FM_DATE_FIELDS:
        if name in found:
            return found[name].decode("ascii")
    return ""


def _load(entry):
    """Read one listed file into a _Doc, or None when it cannot be read."""
    locator, kind, path, sig, is_html, date = entry
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError:
        return None
    if is_html:
        plain = _html_text(data.decode("utf-8", errors="replace"))
        folded = _fold_bytes(plain.encode("utf-8", "replace"))
    else:
        fm, body = _split_note(data)
        plain = None             # read again for the few hits that are shown
        folded = _fold_bytes(body)
        date = date or _date_in(os.path.basename(path), locator) or _fm_date(fm)
    return _Doc(locator, kind, path, sig, is_html, folded, plain, _day(date))


# ------------------------------------------------------------------ listing --
# Each lister yields (locator, locator_kind, file path, (mtime, size),
# is_html, date or ""). A folder that is missing or unreadable yields nothing.

def _notes_in(folder, prefix):
    """The Markdown files directly in `folder`, addressed `prefix + name`."""
    try:
        with os.scandir(folder) as it:
            for e in it:
                if not e.name.lower().endswith(".md") or e.name.startswith("."):
                    continue
                try:
                    if not e.is_file():
                        continue
                    st = e.stat()
                except OSError:
                    continue
                yield (prefix + e.name, "vault", e.path,
                       (st.st_mtime_ns, st.st_size), False, "")
    except OSError:
        return


def _main_vault(root):
    if not root:
        return
    base = str(Path(str(root)).expanduser())
    folders = [WIKI_DIR] + [sub for sub, _kind in readinglist.VAULT_SOURCES]
    try:
        # A vault made by hand may spell the plans folder `Plans`
        # (readinglist._vault_plans); the address carries the real name.
        with os.scandir(base) as it:
            folders += sorted(e.name for e in it
                              if e.name.lower() == PLANS_DIR and e.is_dir())
    except OSError:
        return
    for sub in folders:
        yield from _notes_in(os.path.join(base, sub), sub + "/")


def _pending_captures(root):
    """Saved captures the feed lists that have no summary yet. Only these:
    a capture with a summary is read through the summary, and the raw folders
    hold far more text than the summaries do."""
    if not root:
        return
    from . import ingestfeed
    # The feed's scan reads every summary (3.3 s measured from nothing). The
    # Reader loads the feed when it opens, so in the server the scan is in
    # memory before anyone can type a search; a process that never loaded it
    # does not pay for it here, and finds no waiting captures until it has.
    if ingestfeed._cache.get("cards") is None:
        return
    base = str(Path(str(root)).expanduser())
    cards, _counts = ingestfeed.scan()
    for card in cards:
        rel = str(card.get("path") or "")
        if not card.get("pending") or not rel or ".." in rel.split("/"):
            continue
        path = os.path.join(base, *rel.split("/"))
        try:
            st = os.stat(path)
        except OSError:
            continue
        yield (rel, "vault", path, (st.st_mtime_ns, st.st_size), False,
               str(card.get("date") or ""))


def _sessions_vault(root):
    """Retros and rollups in the Sessions vault: the files
    `sessionvault.retro_files()` lists, found by a walk that does not enter
    the folders it skips (its own listing took 4.3 s on 2,800 retros; this
    takes 0.5 s and was checked to give the same files)."""
    if not root:
        return
    from . import sessionvault
    skip_dirs = sessionvault._SKIP_DIRS
    skip_names = (sessionvault.CONVERSATION, "README.md")
    base = str(root)
    stack = [base]
    while stack:
        folder = stack.pop()
        try:
            with os.scandir(folder) as it:
                entries = list(it)
        except OSError:
            continue
        for e in entries:
            try:
                # Links to folders are not followed, as in retro_files().
                if e.is_dir(follow_symlinks=False):
                    if e.name not in skip_dirs:
                        stack.append(e.path)
                    continue
                if (not e.name.endswith(".md") or e.name in skip_names
                        or not e.is_file()):
                    continue
                st = e.stat()
            except OSError:
                continue
            rel = os.path.relpath(e.path, base).replace(os.sep, "/")
            yield (readinglist.SESSIONS_PREFIX + rel, "vault", e.path,
                   (st.st_mtime_ns, st.st_size), False, "")


def _page(path):
    """(file, signature) for an HTML page given as a file or as a folder
    holding index.html, or None."""
    try:
        st = os.stat(path)
        if not os.path.isfile(path):
            path = os.path.join(path, "index.html")
            st = os.stat(path)
    except OSError:
        return None
    if not path.lower().endswith((".html", ".htm")):
        return None
    return path, (st.st_mtime_ns, st.st_size)


def _folders_of_pages(folder, prefix):
    """Each folder in `folder` that holds an index.html, as `prefix<name>/`."""
    try:
        with os.scandir(folder) as it:
            names = sorted(e.name for e in it
                           if e.is_dir() and not e.name.startswith("."))
    except OSError:
        return
    for name in names:
        page = _page(os.path.join(folder, name, "index.html"))
        if page:
            yield (f"{prefix}{name}/", "url", page[0], page[1], True, "")


def _html_documents():
    """The pages under the documents folder and the explainer folder.

    The registry is read first because it holds the addresses the Reader
    uses (a few end in a file name, a few sit outside `dossiers/`); a dossier
    folder the registry does not know yet is then added by its folder."""
    docs_dir = str(readinglist.DOCS_DIR)
    seen = set()
    try:
        from . import sitedocs
        rows = sitedocs.registry_rows(readinglist.DOCS_DIR)
    except Exception:                         # noqa: BLE001 - as readinglist
        rows = []
    for row in rows:
        locator = str(row.get("locator") or "")
        if not locator.startswith("/docs/"):
            continue
        parts = [p for p in locator[len("/docs/"):].split("/") if p]
        if not parts or ".." in parts:
            continue
        page = _page(os.path.join(docs_dir, *parts))
        if not page or page[0] in seen:
            continue
        seen.add(page[0])
        yield (locator, "url", page[0], page[1], True,
               str(row.get("created") or ""))
    for entry in _folders_of_pages(os.path.join(docs_dir, "dossiers"),
                                   "/docs/dossiers/"):
        if entry[2] not in seen:
            seen.add(entry[2])
            yield entry
    yield from _folders_of_pages(str(readinglist.EXPLAINER_DIR), "/explainer/")


def _listed(lister, *args):
    """A lister's entries; one that fails contributes nothing."""
    try:
        return list(lister(*args))
    except Exception:                         # noqa: BLE001 - a missing vault
        return []                             # is a state, not a failure


def _restat(entries):
    """The same entries with each file's current signature; a file that is
    gone is dropped."""
    out = []
    for locator, kind, path, _sig, is_html, date in entries:
        try:
            st = os.stat(path)
        except OSError:
            continue
        out.append((locator, kind, path, (st.st_mtime_ns, st.st_size),
                    is_html, date))
    return out


# -------------------------------------------------------------------- cache --

def _roots():
    try:
        main = settings.get("vault_root") or ""
    except Exception:                         # noqa: BLE001
        main = ""
    try:
        from . import sessionvault
        sessions = sessionvault.vault_root()
    except Exception:                         # noqa: BLE001
        sessions = None
    return (str(main), str(sessions or ""), str(readinglist.DOCS_DIR),
            str(readinglist.EXPLAINER_DIR))


def _docs():
    """Every covered document, current to within REFRESH_S seconds.

    The lock covers the check and the rebuild, so two searches arriving
    together build once: the second waits, then finds the cache fresh."""
    with _lock:
        now = time.monotonic()
        roots = _roots()
        same = _state["roots"] == roots
        if same and _state["at"] is not None and now - _state["at"] < REFRESH_S:
            return _state["list"]
        main, sessions = roots[0], roots[1]
        if (not same or _state["slow_at"] is None
                or now - _state["slow_at"] >= SLOW_REFRESH_S):
            slow = _listed(_sessions_vault, sessions) + _listed(_pending_captures, main)
            _state["slow_at"] = now
        else:
            slow = _restat(_state["slow"])
        _state["slow"] = slow
        entries = _listed(_main_vault, main) + slow + _listed(_html_documents)
        old = _state["docs"] if same else {}
        kept, fresh = {}, []
        for entry in entries:
            locator = entry[0]
            if locator in kept:
                continue
            doc = old.get(locator)
            if doc is None or doc.sig != entry[3] or doc.path != entry[2]:
                fresh.append(entry)
                doc = None
            kept[locator] = doc
        if len(fresh) >= LOAD_THREADS_FROM:
            with ThreadPoolExecutor(max_workers=LOAD_THREADS) as pool:
                loaded = list(pool.map(_load, fresh))
        else:
            loaded = [_load(entry) for entry in fresh]
        for entry, doc in zip(fresh, loaded):
            kept[entry[0]] = doc
        docs = {locator: doc for locator, doc in kept.items() if doc is not None}
        _state.update(docs=docs, list=tuple(docs.values()), at=now, roots=roots)
        return _state["list"]


def reset():
    """Forget everything held. For tests, and harmless anywhere else: the
    next search builds again."""
    with _lock:
        _state.update(docs={}, list=(), at=None, slow_at=None, slow=[],
                      roots=None)


# ------------------------------------------------------------------ snippet --

def _term_re(term):
    """A folded term as a pattern over unfolded text: the same letters in
    either case, with any run of other characters where the term has a space."""
    return re.compile("[^a-z0-9]+".join(re.escape(w) for w in term.split(" ")),
                      re.I)


def _first_match(text, patterns):
    best = None
    for p in patterns:
        m = p.search(text)
        if m and (best is None or m.start() < best):
            best = m.start()
    return best


def _cut(text, at, before=False, after=False):
    """About SNIPPET_CHARS of `text` around position `at`, cut at spaces,
    with an ellipsis on each side that was cut. `before` and `after` say
    that `text` is itself a piece cut out of something longer."""
    start = max(0, at - SNIPPET_LEAD)
    if start:
        space = text.find(" ", start, at)
        start = space + 1 if space != -1 else start
    end = min(len(text), start + SNIPPET_CHARS)
    if end < len(text):
        space = text.rfind(" ", max(at, start) + 1, end)
        end = space if space != -1 else end
    out = text[start:end].strip()
    if not out:
        return ""
    return (("\u2026" if start or before else "") + out
            + ("\u2026" if end < len(text) or after else ""))


def _note_snippet(body, patterns):
    """A snippet from a note's Markdown: the lines around the first match,
    cleaned of markup."""
    at = _first_match(body, patterns)
    lo = max(0, (at or 0) - SNIPPET_WINDOW)
    hi = min(len(body), (at or 0) + SNIPPET_WINDOW)
    # Start and end on a line break when one is near, so a heading or list
    # mark is still at the start of its line when the piece is cleaned.
    brk = body.rfind("\n", max(0, lo - SNIPPET_WINDOW), lo)
    lo = brk + 1 if brk != -1 else lo
    brk = body.find("\n", hi, hi + SNIPPET_WINDOW)
    hi = brk if brk != -1 else hi
    piece = body[lo:hi]
    text = _md_plain(piece)
    pos = _first_match(text, patterns)
    if pos is None and at is not None:
        # The words sit in something the cleaner removed, such as a link's
        # address. Show them where they are, without the markup characters.
        text = " ".join(_BARE_RE.sub(" ", piece).split())
        pos = _first_match(text, patterns)
    return _cut(text, pos or 0, before=lo > 0, after=hi < len(body))


def _snippet(doc, patterns):
    if doc.is_html:
        return _cut(doc.plain, _first_match(doc.plain, patterns) or 0)
    try:
        with open(doc.path, "rb") as f:
            data = f.read()
    except OSError:
        return ""
    body = _split_note(data)[1].decode("utf-8", errors="replace")
    return _note_snippet(body, patterns)


# ------------------------------------------------------------------- search --

def search(q, limit=DEFAULT_LIMIT):
    """The documents whose text holds every term of `q`.

    {"q": q, "hits": [{"locator", "locator_kind", "snippet"}], "more": bool,
    "took_ms": int}. Newest first where a document has a date (in its file
    name, its path, its frontmatter or the documents registry), then the rest
    by address. Never raises for a vault or folder that is missing."""
    started = time.monotonic()
    q = str(q or "")
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = DEFAULT_LIMIT
    limit = max(1, min(limit, MAX_LIMIT))
    out = {"q": q, "hits": [], "more": False, "took_ms": 0}
    wanted = terms(q)
    if wanted:
        try:
            docs = _docs()
        except Exception:                     # noqa: BLE001 - never a 500 for
            docs = ()                         # a search box
        # The longest term first: it rules out the most documents.
        needles = sorted((t.encode("ascii") for t in wanted), key=len, reverse=True)
        found = [d for d in docs if all(n in d.folded for n in needles)]
        found.sort(key=lambda d: d.locator.lower())
        found.sort(key=lambda d: d.date, reverse=True)
        out["more"] = len(found) > limit
        patterns = [_term_re(t) for t in wanted]
        for doc in found[:limit]:
            try:
                snippet = _snippet(doc, patterns)
            except Exception:                 # noqa: BLE001
                snippet = ""
            out["hits"].append({"locator": doc.locator,
                                "locator_kind": doc.kind,
                                "snippet": snippet})
    out["took_ms"] = int((time.monotonic() - started) * 1000)
    return out
