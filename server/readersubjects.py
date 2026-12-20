"""One short list of subjects for the Reader, and which of them each item has.

The Reader's captures and documents carry free-form tags, and free-form tags
grow without limit: hundreds of groups holding one item each, which filter
nothing. This module is the opposite shape. The owner keeps ONE short list
of subjects (about a dozen), and every capture and dossier is given at most
PER_ITEM of them, so a subject filter always offers the same few choices.

Three rules follow from that:

  - The list is the owner's. The model never adds to it, renames it or
    merges it; an answer that is not on the list is dropped.
  - Nothing is written into the owner's vault files. What the pass decided
    lives in a small derived store in data/, which can be deleted and
    rebuilt.
  - A subject taken off the list disappears from every item at once.
    annotate() reads the stored choice through the current list, so that
    needs no pass.

Same kind of module as doctags: a store keyed by item id plus a hash of what
was read, a bounded model pass through suggest.complete (the model proposes,
this code checks every answer against the list), a fresh read per operation
and locked writes through jsonstore.

An entry also keeps a fingerprint of the list the pass used. Editing the list
makes every item pending again, because an item that fit nothing before may
fit the new subject; until the pass reaches it, annotate() keeps showing the
subjects that are still on the list.

There is no prune. Callers pass whatever part of the library they hold, so
"not in this call" never means "gone".
"""
import re
import time
from pathlib import Path

from . import ideatags, jsonstore, modulemodels, runtimework, settings, suggest

ROOT = Path(__file__).resolve().parent.parent
STORE = ROOT / "data" / "reader-subjects.json"

# Named once and read through settings.raw(), which answers None for a key
# nobody has saved, so a fresh install gets the default list.
SETTING = "reader_subjects"

DEFAULT_SUBJECTS = ("AI and Anthropic", "Building and construction", "Design",
                    "Real estate and finance", "Business", "Health", "Family",
                    "Tools and software")
MAX_SUBJECTS = 24          # cap on the owner's list
PER_ITEM = 2               # at most two subjects on one item

# The reply is one short line per item, so a batch can be larger than
# doctags' twelve; past a few dozen, answers start going missing.
BATCH = 30                 # items per model call
MAX_BATCHES = 20           # ceiling on one refresh, so a click is bounded

# What one item may put in the prompt. These are fixed numbers on purpose:
# the hash is taken over this text, so a cap that moved with the model's
# window would make every item pending whenever the backend changed.
_NAME_CHARS = 60           # one subject name
_TITLE_CHARS = 200
_BLURB_CHARS = 300
_TOPICS = 8                # free-form tags shown for one item
_TOPIC_CHARS = 40
_ITEM_CHARS = _TITLE_CHARS + _BLURB_CHARS + _TOPICS * (_TOPIC_CHARS + 2) + 80

# The pass may be started by a click, so it asks for the middle budget class
# and not the one for work nobody is waiting on.
BUDGET_CLASS = "standard"


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def _squash(value):
    """One line of text: runs of whitespace become single spaces."""
    return " ".join(str(value or "").split())


# ------------------------------------------------------------- the list ---

def _clean(names):
    """The owner's list as it is used: trimmed, blank and non-text entries
    dropped, repeats dropped whatever their capitals, cut at MAX_SUBJECTS."""
    out, seen = [], set()
    if not isinstance(names, (list, tuple)):
        return out
    for name in names:
        if not isinstance(name, str):
            continue
        name = _squash(name)[:_NAME_CHARS].strip()
        key = name.casefold()
        if not name or key in seen:
            continue
        seen.add(key)
        out.append(name)
        if len(out) >= MAX_SUBJECTS:
            break
    return out


def subjects():
    """The owner's list, or the default one when none is saved."""
    return _clean(settings.raw().get(SETTING)) or list(DEFAULT_SUBJECTS)


def set_subjects(names):
    """Save the owner's list and return it as saved.

    An empty list means "back to the default". The settings writer has no
    way to delete a key, so the reset is stored as an empty list, which
    subjects() reads as "nothing saved"."""
    if not isinstance(names, (list, tuple)):
        raise ValueError("subjects must be a list of names")
    settings.save({SETTING: _clean(names)})
    return subjects()


def _by_fold(names):
    """{name without capitals: the list's own spelling}."""
    return {n.casefold(): n for n in names}


def _fingerprint(names):
    """Which list a pass used. Order and capitals are left out: moving a
    subject up the list or fixing its capitals changes no item's answer, so
    neither should send the whole library through the pass again."""
    return ideatags._hash("\n".join(sorted(n.casefold() for n in names)))


# ------------------------------------------------------------ the store ---

def _blank():
    return {"entries": {}, "last_pass": ""}


def _shape(s):
    """A store that can be used whatever was on disk."""
    if not isinstance(s, dict):
        s = _blank()
    if not isinstance(s.get("entries"), dict):
        s["entries"] = {}
    return s


def _read():
    return _shape(jsonstore.read(STORE, _blank()))


def _write(answers, hashes, mark):
    """Store one batch's answers. Locked, because a request and a background
    pass can both be writing."""
    stamp = _now()

    def apply(s):
        s = _shape(s)
        for iid, names in answers.items():
            s["entries"][iid] = {"hash": hashes[iid], "subjects": names,
                                 "list": mark, "tagged": stamp}
        s["last_pass"] = stamp
        return s
    jsonstore.mutate(STORE, apply, _blank())


# ------------------------------------------------------------ the items ---

def item_text(it):
    """What the model reads for one item, and what the hash is taken over:
    its kind and title, a sentence or two about it, and a few of its tags."""
    kind = _squash(it.get("kind")) or "item"
    lines = [f"[{kind}] {_squash(it.get('title'))[:_TITLE_CHARS]}"]
    blurb = _squash(it.get("blurb") or it.get("summary"))[:_BLURB_CHARS]
    if blurb:
        lines.append(f"about: {blurb}")
    topics = it.get("topics")
    if isinstance(topics, (list, tuple)):
        shown = [t for t in (_squash(t)[:_TOPIC_CHARS] for t in topics
                             if isinstance(t, str)) if t][:_TOPICS]
        if shown:
            lines.append("tags: " + ", ".join(shown))
    return "\n   ".join(lines)


def _usable(items):
    """The dicts with a text id, each id once, in the order given."""
    out, seen = [], set()
    for it in items or ():
        if not isinstance(it, dict):
            continue
        iid = it.get("id")
        if not isinstance(iid, str) or not iid or iid in seen:
            continue
        seen.add(iid)
        out.append(it)
    return out


def _pending(items, entries, mark):
    """[(item, hash)] for items the pass has not read as they are now, with
    the list as it is now."""
    out = []
    for it in _usable(items):
        h = ideatags._hash(item_text(it))
        e = entries.get(it["id"])
        if (not isinstance(e, dict) or e.get("hash") != h
                or e.get("list") != mark):
            out.append((it, h))
    return out


# ------------------------------------------------------------ read side ---

def annotate(items):
    """Set it["subjects"] on every item: the stored subjects that are still
    on the owner's list, in the list's current spelling. One store read and
    one settings read for the whole call, and nothing per item but lookups."""
    entries = _read()["entries"]
    spell = _by_fold(subjects())
    for it in items:
        if not isinstance(it, dict):
            continue
        e = entries.get(it.get("id")) if isinstance(it.get("id"), str) else None
        got = []
        if isinstance(e, dict):
            for name in e.get("subjects") or ():
                name = spell.get(str(name).casefold())
                if name and name not in got:
                    got.append(name)
        it["subjects"] = got[:PER_ITEM]
    return items


def status(items):
    """The list, and how many of these items the pass has and has not read.
    An item the model matched to no subject counts as tagged."""
    names = subjects()
    pend = len(_pending(items, _read()["entries"], _fingerprint(names)))
    return {"subjects": names, "tagged": len(_usable(items)) - pend,
            "pending": pend}


# ------------------------------------------------------------- the pass ---

def _batch_size():
    """Items in one call: BATCH, or fewer when the model's window is small."""
    from . import modelbudget
    try:
        total = modelbudget.split(BUDGET_CLASS, 1)[0]
    except Exception:  # noqa: BLE001 - sizing must never stop the pass
        return BATCH
    return max(1, min(BATCH, int(total // _ITEM_CHARS)))


def _prompt(batch, names):
    """One call: the owner's list, then the items to sort."""
    listed = "\n".join(f"{i + 1}. {n}" for i, n in enumerate(names))
    rows = "\n".join(f"{i + 1}. {item_text(it)}"
                     for i, it in enumerate(batch))
    return (
        "You are sorting items in one person's reading library by subject. "
        "The subjects below are the owner's fixed list. Do not add, rename "
        "or combine subjects.\n\n"
        "SUBJECTS:\n" + listed + "\n\n"
        f"For each item pick between zero and {PER_ITEM} subjects: the ones "
        "it is mainly about. Pick none when no subject fits. Do not force a "
        "match.\n\n"
        "ITEMS:\n" + rows + "\n\n"
        "Reply with ONLY a JSON object with one key per item number. Each "
        "value is a list of subject numbers or exact subject names, and an "
        'empty list means none. Example: {"1": [3], "2": [], "3": [1, 5]}'
    )


_NONE_WORDS = frozenset(("", "none", "none of these", "n/a", "null"))


def _choose(value, names, spell):
    """One item's answer checked against the list: a list of the list's own
    spellings, at most PER_ITEM. None means the answer cannot be read at all,
    and the item stays pending.

    An answer that names only things off the list becomes an empty list: the
    model did read the item, and nothing the owner listed fit it."""
    if value is None:
        return []
    if isinstance(value, (str, int)) and not isinstance(value, bool):
        value = [value]
    if not isinstance(value, list):
        return None
    out = []
    for v in value:
        name = None
        if isinstance(v, bool):
            continue
        if isinstance(v, str):
            v = _squash(v)
            if v.casefold() in _NONE_WORDS:
                continue
            name = spell.get(v.casefold())
            if name is None and re.fullmatch(r"\d+\.?", v):
                v = int(v.rstrip("."))
        if name is None and isinstance(v, int) and 1 <= v <= len(names):
            name = names[v - 1]
        if name and name not in out:
            out.append(name)
    return out[:PER_ITEM]


def _parse(raw, batch, names):
    """Model output -> {item id: [subject]}. Raises ValueError when the reply
    holds no JSON object; items the reply leaves out are simply absent."""
    obj = suggest._extract_json(str(raw or ""))
    if not isinstance(obj, dict):
        raise ValueError("the reply was not a JSON object")
    spell = _by_fold(names)
    out = {}
    for key, value in obj.items():
        try:
            idx = int(str(key).strip().rstrip(".")) - 1
        except ValueError:
            continue
        if not 0 <= idx < len(batch):
            continue
        chosen = _choose(value, names, spell)
        if chosen is not None:
            out[batch[idx]["id"]] = chosen
    return out


@modulemodels.scoped("reader")
@runtimework.tracked("Reader subjects")
def refresh(items, batches=1):
    """Give subjects to pending items, newest first as given, in at most
    `batches` model calls (never more than MAX_BATCHES).

    A model failure is reported in "error" and never raised; the items it
    was asked about stay pending. Each item is asked about at most once per
    call, so one the model keeps skipping cannot use up every batch."""
    try:
        want = int(batches or 0)
    except (TypeError, ValueError):
        want = 1
    want = max(0, min(want, MAX_BATCHES))
    names = subjects()
    mark = _fingerprint(names)
    todo = _pending(items, _read()["entries"], mark)
    size = _batch_size()
    tagged = ran = 0
    error = ""
    while ran < want and todo:
        batch, todo = todo[:size], todo[size:]
        ran += 1
        runtimework.progress(done=tagged, total=tagged + len(batch) + len(todo))
        try:
            raw = suggest.complete(_prompt([it for it, _h in batch], names))
            got = _parse(raw, [it for it, _h in batch], names)
        except Exception as exc:  # noqa: BLE001 - reported, never raised
            error = _squash(exc)[:200] or type(exc).__name__
            break
        if not got:
            error = "the model answered for none of the items it was sent"
            break
        _write(got, {it["id"]: h for it, h in batch}, mark)
        tagged += len(got)
    left = len(_pending(items, _read()["entries"], mark))
    return {"tagged": tagged, "pending": left, "batches": ran, "error": error}
