"""Local backup rotation for the canonical, non-regenerable data in data/.
Everything else under data/ is a cache or index that rebuilds itself; these
are the real loss risk since data/ is git-ignored.

Covered: ideas.json (cross-session backlog), config.json (instance config),
subscriptions.json (curated merchant registry), routines.json (standing
agent loops), circuit-runs.json (circuit state), brief-journal.json (every
note told to Vira), atlas-groups.json (curated network groups),
jobs-log.json (the durable job ledger). The last five joined 2026-07-20
closing the external audit's P1-8 gap list (decision D5 bucket A).
applications.json (job-application owner state), mail-accounts.json (mail
account registry), and circuits.json (circuit definitions) joined
2026-07-21 (module-audit wave 1). evidence.json (Evidence Ledger case
studies — curated owner work, not regenerable) joined 2026-07-25. The
2026-08-10 data audit added seven more sole-copy files and the DIRS pass
below.

One dated snapshot per file per day into ~/.vira-backups/ (outside the
repo), keeping the newest 14 of each. DIRS get the same treatment as
dated directory copies (built under a .tmp name, then renamed, so a
half-copied tree is never mistaken for a snapshot). Runs at startup and
then daily from a daemon thread. Pure stdlib, never raises into the
caller.
"""
from contextlib import closing
import sqlite3
import shutil
import threading
import time
from datetime import date
from pathlib import Path

from . import runtimework

DATA = Path(__file__).resolve().parent.parent / "data"
DEST = Path.home() / ".vira-backups"
FILES = ("research-topics.json", "ideas.json", "config.json", "subscriptions.json",
         "routines.json", "circuit-runs.json", "brief-journal.json",
         # the Forge's editor sidecar (card placement, source cards, the
         # Input card's ask) and its saved environments
         "flow-graphs.json", "forge-environments.json",
         # every typed change to a code card's file, with its backup's path
         # (the backups themselves sit in data/card-code/)
         "card-code-changes.json",
         # atlas-groups.json is created lazily on the FIRST group edit
         # (atlas._groups_write); until then it does not exist on disk and
         # the missing-file skip below is the correct behavior, not a dead
         # entry (verified against the writer 2026-08-10).
         "atlas-groups.json", "jobs-log.json", "applications.json",
         "atlas-circles.json",   # circle names, stories, history, renames
         "event-prep.json",      # owner ticks and added items per event
         "land-projects.sqlite",  # private reference boards and scale models
         "world-subsets.json",   # the owner's saved World subsets (recipes)
         # Assistant ledgers contain owner decisions and pending work.
         # Losing the calendar/delivery claims risks replaying side effects;
         # the contact queue also contains unprocessed source evidence.
         "assistant-state.json", "assistant-commitments.json",
         "calendar-plans.json", "contact-intelligence.json",
         # The childcare routine is owner-entered and exists nowhere else;
         # its gap ledger is what keeps a question from being asked twice.
         "coverage.json",
         # Family moments: the owner's photo sources and relay list, and the
         # sends already made (so a person is never sent a moment twice).
         "moments.json",
         # Call follow-ups: which calls were already asked about, so a call
         # is never asked about twice after a restore.
         "call-loops.json",
         "mail-accounts.json", "circuits.json", "evidence.json",
         # Duplicate decisions (Not the same) and the merge/fold log: owner
         # judgement that nothing can recompute.
         "crm-merge.json",
         # The Reader's documents list: which documents are worth reading.
         # The documents themselves live at their sources, but the curation
         # is only here.
         "reading-list.json",
         # Lesson recurrence: rules/verdicts/evidence are regenerable from
         # the ledger + retros, but owner verdict overrides, dismissals and
         # aliases exist nowhere else.
         "lesson-recurrence.json",
         # Glossary: the term NOTES live in the vault (backed up with it),
         # but which terms have been looked up, by which rung, and how often
         # exists only here — and losing it makes every banked term climb
         # the ladder again.
         "glossary.json",
         # 2026-08-10 data audit: sole-copy stores that had quietly grown
         # outside the rotation.
         "brain-chat.json",      # Brain conversation history
         "plans.json",           # forged plans — owner decisions, no other copy
         "contact-cards.json",   # owner-curated contact cards
         "ui-state.json",        # workspace layouts and owner arrangements
         "modules.json",         # module registry + owner enable/disable state
         "maps.json",            # saved maps, their briefs and undo copies
         "library-subsets.json", # Library subsets the owner named and saved
         "orphan-work.json",     # orphaned-work ledger
         "doc-index.json",       # doc registry: curation + read state
         # The applied skin's look. Usually a manifest's values, but a skin
         # moved out of the tracked stylesheets keeps any later tuning only here.
         "active-skin.json",
         # Command routines' run history (start, end, exit, counts, errors).
         # The programs' own log files keep their lines, but the record of
         # which run did what exists only here.
         "routine-runs.json",
         # Scans: where each scan was filed and under what name, so a
         # filing can be undone; the files themselves live in the vault.
         "scans.json",
         # Records the stores above trim (Flow runs past the newest 120,
         # texts past 200, journal notes past 400) and the owner's Merge and
         # Discard presses: each exists only in its archive once trimmed.
         "circuit-runs-archive.jsonl", "notify-log-archive.jsonl",
         "brief-journal-archive.jsonl", "branch-actions.jsonl",
         "pii-patterns.txt")     # anonymization scanner's learned patterns
# Sole-copy DIRECTORIES: one dated tree copy per day, same 14-day window.
DIRS = (
    "research-packets",  # resumable research stage receipts
    # WhatsApp device-link credentials (creds + signal keys). Losing this
    # unlinks the phone and nothing can regenerate it — the single most
    # unrecoverable thing under data/.
    "whatsapp/session",
    "blog/posts",        # canonical blog source (published HTML is derived)
    "reading/rooms",     # reading-room curation and annotations
    "genres",            # genre definitions + poster/specimen assets
    "idea-images",       # images attached to ideas — referenced nowhere else
    "walkthrough-anon",  # anonymized walkthrough output + scanner state
    # The history store: every event kept forever, including runs and texts
    # their own stores have since trimmed.
    "history",
)
KEEP = 14


@runtimework.tracked("Local backup")
def snapshot():
    stamp = date.today().isoformat()
    for name in FILES:
        src = DATA / name
        if not src.exists():
            continue
        try:
            DEST.mkdir(exist_ok=True)
            target = DEST / f"{src.stem}-{stamp}{src.suffix}"
            if not target.exists():
                # A crash during copy must not leave a partial JSON file
                # that later daily runs mistake for a completed backup.
                tmp = target.with_name(target.name + ".tmp")
                if src.suffix == ".sqlite":
                    # A concurrent studio save may still be in its journal.
                    # SQLite exports one consistent committed version.
                    with closing(sqlite3.connect(src.resolve().as_uri()+"?mode=ro", uri=True)) as db, \
                            closing(sqlite3.connect(tmp)) as dest:
                        db.backup(dest)
                else:
                    shutil.copy2(src, tmp)
                tmp.replace(target)
            olds = sorted(DEST.glob(f"{src.stem}-*{src.suffix}"))
            for old in olds[:-KEEP]:
                old.unlink()
        except (OSError,sqlite3.Error):
            continue  # best-effort; try again on the next tick
    for rel in DIRS:
        _snapshot_dir(rel, stamp)


def _snapshot_dir(rel, stamp):
    """Dated copy of one data/ subtree into DEST/<slug>-<stamp>/. The tree
    is copied under a .tmp name and renamed into place, so a crash mid-copy
    leaves debris (swept on the next tick), never a plausible-looking
    partial snapshot."""
    src = DATA / rel
    if not src.is_dir():
        return
    slug = rel.replace("/", "-")
    try:
        DEST.mkdir(exist_ok=True)
        for debris in DEST.glob(f"{slug}-*.tmp"):
            shutil.rmtree(debris, ignore_errors=True)
        target = DEST / f"{slug}-{stamp}"
        if not target.exists():
            tmp = DEST / f"{slug}-{stamp}.tmp"
            shutil.copytree(src, tmp)
            tmp.replace(target)
        olds = sorted(p for p in DEST.glob(f"{slug}-*") if p.is_dir())
        for old in olds[:-KEEP]:
            shutil.rmtree(old, ignore_errors=True)
    except OSError:
        pass  # best-effort; try again on the next tick


def start():
    def loop():
        while True:
            snapshot()
            time.sleep(6 * 3600)  # re-check 4x/day; snapshot() is per-day idempotent
    threading.Thread(target=loop, daemon=True, name="vira-backup").start()
