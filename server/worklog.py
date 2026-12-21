"""The Reader's Work log: what each retro is, read from where it is filed.

A retro is the record of one working session, or the rollup of a day or a
week. The Reader listed all of them as documents to read, 2,472 of 4,463 rows
when counted (2026-11-30), every one titled with a date, a time and a project
(`2026-12-20 0634 mail-check`). That title says nothing about what the
session did, and two thirds of the session retros come from runs Vira starts
by schedule or as a helper inside another job.

This module gives each retro row the facts the Work log is drawn from:

  level     week | cross | day | session | brief
  day       the calendar day it belongs to
  project   the project it ran in
  run       the session's own title ("Mail check- Read the mail")
  repeated  True when that title belongs to a run that keeps recurring
  headline  the retro's one-line account of what happened
  shipped   how many things it lists under "Shipped"

LEVEL, DAY, PROJECT AND RUN COME FROM THE ADDRESS. The Sessions vault files a
session retro inside its session's folder, a day rollup in the day folder and
a week rollup in `weeks/`, and names each for what it is, so no file is opened
to know them. Headline and shipped are read from the file, once, and kept in
memory against the file's size and change time.

A REPEATED RUN IS A TITLE THAT RECURS. A session whose title has appeared
REPEAT_MIN times or more is one run of a routine. The Work log folds a day's
runs of one routine into one row; the rule is stated here because it is a
count over titles, not a fact Vira records about the session.

DERIVED, NEVER STORED, like the capture list (ingestfeed): the retros change
every day and a stored copy would be stale by morning.

It also links a dossier to the session that wrote it, both ways. The
documents record names the session when the save step passed one
(sitedocs `sessions`); a dossier saved before that is matched to a session
retro of the same day that names the dossier, and that link is marked
`inferred`.
"""
from __future__ import annotations

import re
import threading

from . import readinglist

# A title seen this many times is a run that recurs.
REPEAT_MIN = 3

_DAY = r"(\d{4}-\d{2}-\d{2})"
_WEEK_RE = re.compile(r"^" + _DAY + r" week$")
_CROSS_RE = re.compile(r"^" + _DAY + r" cross-project$")
_DAYROLL_RE = re.compile(r"^" + _DAY + r" day (.+)$")
_SESSION_RE = re.compile(r"^" + _DAY + r" (\d{3,4}) (.+)$")
_FM_RE = re.compile(r"^---\n(.*?)\n---\n?", re.S)
_HEAD_RE = re.compile(r"^#{1,6}\s")
_SHIPPED_RE = re.compile(r"^##\s+Shipped\s*$", re.M | re.I)
_ITEM_RE = re.compile(r"^\s*[-*]\s+(.+)$")
# A second retro of one session carries a short id after a dash.
_SUFFIX_RE = re.compile(r"\s+[\u2013\u2014-]\s+[0-9a-f]{6}$")

_lock = threading.Lock()
_files = {}        # path -> (size, mtime_ns, facts read from the file)


def describe(locator, title=""):
    """What a retro is, from its address: {level, day, time, project, run}.

    `locator` is the Reader's address of the note; the last two parts of it
    are the folder the note sits in and the note's own name. None when the
    name is not one a retro or rollup carries."""
    parts = [p for p in str(locator or "").split("/") if p]
    if not parts:
        return None
    stem = parts[-1][:-3] if parts[-1].lower().endswith(".md") else parts[-1]
    stem = stem or title
    m = _WEEK_RE.match(stem)
    if m:
        return {"level": "week", "day": m.group(1), "time": "",
                "project": "", "run": ""}
    m = _CROSS_RE.match(stem)
    if m:
        return {"level": "cross", "day": m.group(1), "time": "",
                "project": "", "run": ""}
    m = _DAYROLL_RE.match(stem)
    if m:
        return {"level": "day", "day": m.group(1), "time": "",
                "project": m.group(2).strip(), "run": ""}
    m = _SESSION_RE.match(stem)
    if not m:
        return None
    project = _SUFFIX_RE.sub("", m.group(3)).strip()
    run = ""
    if len(parts) > 1:
        # The session's folder is named `<day> <time> <project> - <title>`.
        # Its day and time are when the session began; the retro's are when
        # it was written, a minute or a day later, so only the project is
        # matched.
        fm = _SESSION_RE.match(parts[-2])
        if fm and fm.group(3).startswith(project + " - "):
            run = fm.group(3)[len(project) + 3:].strip()
    return {"level": "session", "day": m.group(1), "time": m.group(2),
            "project": project, "run": run}


def _fm_field(fm, name):
    m = re.search(r"^%s:\s*(.+)$" % re.escape(name), fm, re.M)
    return m.group(1).strip().strip('"').strip("'").strip() if m else ""


def read_facts(text):
    """What is read from a retro's own text: its project and session id (the
    frontmatter), its headline (the first line of prose under the title) and
    how many things it lists under Shipped."""
    m = _FM_RE.match(text)
    fm, body = (m.group(1), text[m.end():]) if m else ("", text)
    headline = ""
    for raw in body.split("\n"):
        line = raw.strip()
        if not line or _HEAD_RE.match(line):
            continue
        if line.startswith(("-", "*", "_", ">", "|")):
            break
        headline = line[:240]
        break
    shipped = 0
    sm = _SHIPPED_RE.search(body)
    if sm:
        for raw in body[sm.end():].split("\n"):
            if raw.startswith("#"):
                break
            im = _ITEM_RE.match(raw)
            if im and im.group(1).strip().strip("_").lower() != "none":
                shipped += 1
    return {"project": _fm_field(fm, "project"),
            "session_id": _fm_field(fm, "session_id"),
            "headline": headline, "shipped": shipped,
            # Folded text, kept to match a dossier to the session that names
            # it. A retro is about 2 KB.
            "text": text.lower()}


def _facts(path):
    """read_facts for a file, from memory while the file has not changed."""
    try:
        st = path.stat()
    except OSError:
        return None
    key = str(path)
    with _lock:
        hit = _files.get(key)
    if hit and hit[0] == st.st_size and hit[1] == st.st_mtime_ns:
        return hit[2]
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    facts = read_facts(text)
    with _lock:
        _files[key] = (st.st_size, st.st_mtime_ns, facts)
    return facts


def _mentions(text, row):
    """True when a retro's text names this dossier: its address, or its
    whole title when the title is long enough not to be a common phrase."""
    loc = str(row.get("locator") or "").strip("/").lower()
    if loc and loc.split("/")[-1] and ("dossiers/" + loc.split("/")[-1]) in text:
        return True
    title = str(row.get("title") or "").strip().lower()
    return len(title) >= 12 and title in text


def annotate(rows):
    """Give each Work log row its `log` facts, and link dossiers and the
    sessions that wrote them. Mutates and returns `rows`."""
    sessions = []                       # (row, facts) of every session retro
    for it in rows:
        kind = it.get("kind")
        if kind == "brief":
            it["log"] = {"level": "brief",
                         "day": str(it.get("created") or "")[:10],
                         "time": "", "project": "", "run": "",
                         "repeated": False, "headline": "", "shipped": 0}
            continue
        if kind != "retro":
            continue
        log = describe(it.get("locator"), it.get("title"))
        if not log:
            log = {"level": "session",
                   "day": str(it.get("created") or "")[:10], "time": "",
                   "project": "", "run": ""}
        log.update(repeated=False, headline="", shipped=0)
        path = None if it.get("missing") else readinglist.source_path(it)
        facts = _facts(path) if path else None
        if facts:
            log["headline"] = facts["headline"]
            log["shipped"] = facts["shipped"]
            if facts["project"] and log["level"] in ("session", "day"):
                log["project"] = facts["project"]
        it["log"] = log
        if log["level"] == "session":
            sessions.append((it, facts))

    seen = {}
    for it, _ in sessions:
        run = it["log"]["run"]
        if run:
            seen[run] = seen.get(run, 0) + 1
    for it, _ in sessions:
        it["log"]["repeated"] = seen.get(it["log"]["run"], 0) >= REPEAT_MIN

    by_sid, by_day = {}, {}
    for it, facts in sessions:
        if not facts:
            continue
        if facts["session_id"]:
            by_sid.setdefault(facts["session_id"], (it, facts))
        by_day.setdefault(it["log"]["day"], []).append((it, facts))

    def link(doc, ret, inferred):
        entry = {"id": ret.get("id"), "title": ret.get("title"),
                 "day": ret["log"]["day"],
                 "headline": ret["log"]["headline"],
                 "locator": ret.get("locator"), "inferred": inferred}
        if all(w["id"] != entry["id"] for w in doc.setdefault("written_by", [])):
            doc["written_by"].append(entry)
        back = ret.setdefault("wrote", [])
        if all(w["id"] != doc.get("id") for w in back):
            back.append({"id": doc.get("id"), "title": doc.get("title"),
                         "inferred": inferred})
        if not doc.get("project") and ret["log"].get("project"):
            doc["project"] = ret["log"]["project"]

    for doc in rows:
        if doc.get("kind") != "dossier":
            continue
        named = [by_sid[s] for s in doc.get("sessions") or [] if s in by_sid]
        for ret, _ in named:
            link(doc, ret, False)
        if named:
            continue
        days = {str(doc.get("created") or "")[:10],
                str(doc.get("updated") or "")[:10]} - {""}
        for day in sorted(days):
            for ret, facts in by_day.get(day, ()):
                if not ret["log"]["repeated"] and _mentions(facts["text"], doc):
                    link(doc, ret, True)
    return rows
