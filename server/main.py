"""Vira server: CRM surface + live iMessage feed + reply suggestions +
Claude Code cockpit, served as one mobile-ready web app.

Run: .venv/bin/uvicorn server.main:app --host 0.0.0.0 --port 8377
"""
import asyncio
import base64
import gzip
import json
import mimetypes
import os
import queue
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import (FileResponse, HTMLResponse, JSONResponse,
                               Response, StreamingResponse)
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import (
    actions, admission, agentbackend, agentslocal, aihealth, applecontacts, instance,
               applicationmap, applications,
               atlas, attention, circles,
               backup, brainchat, brief, virachat, sourcehealth,
               admininbox, briefstate, changelog,
               circuits,
               companion, compress,
               contactcard, contactsync,
               correspondence, reminderstickies, workresults,
               crmindex,
               data as crm, dataconnections,
               define,
               designstudio,
               draftcheck,
               evidence,
               executive,
               feedstate,
               find,
               fleet, fleetread,
               flows,
               frontdoor,
               reading,
               readinglist,
               readersearch,
               readersubjects,
               worklog,
               docthumbs,
               readingroom,
               fixtures, groupchat, ideaimages, ideas, ideatags, imessage,
               inbound,
               ingestfeed,
               jobboards,
               jobdesc,
               jobrescore,
               jobfiles,
               joblog,
               journal,
               judge,
               library,
               lessonwatch,
               loopwatch,
               mail,
               mailarchive,
               mailread,
               media,
               mediaarchive,
               maps,
               mediaindex, mercury, models, modulemap, modulemodels, modulestory, msgraph,
               notify, onboard,
               orphanwork,
               showroom,
               photos, pickfolder, folders, plans, profilerefresh, radar, reconnect,
               textindex,
               receipts,
               research,
               imageatlasroutes, landroutes,
               resumeviewroutes,
               resolver,
               reviewqueue,
               roomvault,
               routines,
               routinerun,
               routinesrc,
               crmmerge,
               launchdjobs, runlist, claudetasks, adopt, cardcode,
               search as msearch, secrets, send, sendpref, session,
               sessiondiag, settings, settingschema, restart, runtimework,
               fractallink, genreroutes,
               scanroutes, scans,
               skins,
               subs_visuals, worldgraph, worldsubsets, lands,
               subscriptions, suggest, threadread, triage, uistate, update, vault,
               doctags, walkthroughs, webcache,
               whatsapp, workers,
)

ROOT = Path(__file__).resolve().parent.parent

# Python only learned .webmanifest in 3.13, and this ships on 3.10+ (the
# Windows install). Without it StaticFiles hands the PWA manifest out as
# application/octet-stream and Chrome drops it — no install, no icon.
mimetypes.add_type("application/manifest+json", ".webmanifest")

app = FastAPI(title="Vira")
# Added first, so it sits innermost: it sees a JSON answer as one body, and
# the request still counts as work until its last compressed byte is sent.
app.add_middleware(compress.Middleware)
app.add_middleware(runtimework.Middleware)
app.include_router(correspondence.router)
app.include_router(reminderstickies.router)
app.include_router(workresults.router)
# History: one store of every event, and the API every history view reads
# (server/history*.py, modules/fleet/history/README.md).
from . import historyroutes  # noqa: E402 - beside the router it registers
app.include_router(historyroutes.router)
# Chrome reading list capture: the extension's check/clip and the Config
# card (server/chromereading*.py, bridge/chrome-reading-list/).
from . import chromereadingroutes  # noqa: E402 - beside the router it registers
app.include_router(chromereadingroutes.router)


def _work_filing_receipts():
    return [{**item, "status": item["state"],
             "path": item.get("receipt", {}).get("path", "")}
            for item in correspondence.receipts()]


workresults.receipt_provider = _work_filing_receipts


# Static assets ship with no Cache-Control by default, so browsers cache
# them heuristically — an open tab (or a revisited RECYCLED test port) can
# run week-old app.js and silently skip new behavior (bit us twice
# 2026-07-16: the live layout seeding, and the :8379 instance clobber).
# no-cache = revalidate every load; StaticFiles' ETag makes that a 304.
# Only an answer proven to be the version its address names says otherwise
# (server/webcache.py), and setdefault leaves that alone.
#
# The icon types are on the list for the same reason, learned the hard way
# 2026-07-22: a phone was wearing a months-old favicon as its home-screen
# app icon. Safari had cached the icon heuristically (no Cache-Control, so
# it invents its own freshness window), and iOS copies whatever the browser
# hands it at Add-to-Home-Screen time and then never re-fetches. Ship a new
# icon without this and the tile keeps the stale one.
_REVALIDATE = (".js", ".css", ".html", ".svg", ".png", ".ico", ".webmanifest")


@app.exception_handler(admission.Full)
async def _cpu_gate_full(request: Request, exc: admission.Full):
    """The CPU gate turned a request away. 503 + Retry-After, and a body
    that says WHY — a stall the client cannot name is the failure mode this
    whole change exists to end (see server/admission.py)."""
    return JSONResponse(
        status_code=503,
        headers={"Retry-After": "5"},
        content={"error": "server busy", "detail": str(exc),
                 "waited_s": round(exc.waited, 2), "queue_depth": exc.depth,
                 "path": request.url.path})


@app.middleware("http")
async def _module_model_scope(request, call_next):
    with modulemodels.scope(modulemodels.module_for_path(request.url.path)):
        return await call_next(request)


@app.middleware("http")
async def _static_no_cache(request, call_next):
    resp = await call_next(request)
    p = request.url.path
    if p == "/" or p.endswith(_REVALIDATE):
        resp.headers.setdefault("Cache-Control", "no-cache")
    return resp


watcher = imessage.Watcher()
mail_watcher = mail.MailWatcher(watcher)
whatsapp_watcher = whatsapp.WhatsAppWatcher(watcher)
# The job registry IS the live-session registry — /api/jobs/{id} and
# /api/session/{id}/* address the same run (the actions.Jobs wrapper was
# deleted 2026-07-21; it delegated verbatim).
jobs = session.sessions
indexer = mediaindex.Indexer()
text_indexer = textindex.Indexer()      # message bodies + CRM vectors
mercury_poller = mercury.Poller()
receipts_sweeper = receipts.Sweeper()
vault_indexer = vault.VaultIndexer()
ai_health_watcher = aihealth.Watcher()
source_health_watcher = sourcehealth.Watcher()  # "nothing found" vs "nothing there"
jobboards_poller = jobboards.Poller()
idea_indexer = ideatags.Indexer(                  # backlog tags + vectors
    settings.get("idea_tag_interval_min") or 10)
doc_indexer = doctags.Indexer(                    # document tags for the Reader
    settings.get("doc_tag_interval_min") or 10)
doc_thumb_sweeper = docthumbs.Sweeper()           # rendered faces for the grid
circle_watcher = circles.Watcher(                 # names + stories for the
    settings.get("circle_refresh_min") or 60)     # network's social circles
media_archiver = mediaarchive.Archiver()          # Vira's own copy of every
                                                  # attachment macOS may evict
mail_archiver = mailarchive.Archiver()            # and of every email, raw


@app.on_event("startup")
async def _startup():
    # AGENTS.md routes every coding or content session to AGENTS.local.md,
    # the owner's private operating file. Seed it once from the public
    # template when this install has none; an existing copy is never
    # touched, and a failure here must never keep the app from booting.
    try:
        agentslocal.seed()
    except OSError:
        pass
    # A skin applied before the look moved into data/ still sits in the
    # tracked stylesheets; move it into the store and restore the files, so
    # the live tree is clean for merges and updates. A failure leaves the
    # look where it was (still served) and must never keep the app down.
    try:
        skins.migrate_legacy()
    except Exception:  # noqa: BLE001
        skins.log.exception("skins: could not move the applied skin into data/")
    # Every instance runs the complete application lifecycle.
    loopwatch.watcher.start()
    worldgraph.display.resume()
    instance.start_automation()
    _start_account_workers()
    # Jobs run as DETACHED runner processes that survive server restarts;
    # the supervisor re-attaches to any still running from a prior boot,
    # finalizes dead ones, sweeps the ledger, then polls job dirs for SSE
    # pokes (see server/session.py + server/runner.py).
    session.sessions.start_supervisor()
    watcher.start()
    mail_watcher.start()
    whatsapp_watcher.start()   # dormant until a WhatsApp pairing exists
    photos.start_background_build()
    contactsync.start()        # People > Sync: CRM and phone reconciled on a timer
    indexer.start()
    text_indexer.start()
    idea_indexer.start()       # keeps the backlog's tags/vectors current
    doc_indexer.start()        # and the Reader's documents, one batch a tick
    doc_thumb_sweeper.start()  # captures document faces for the library grid
    circle_watcher.start()     # re-reads a circle when its chats move
    # macOS evicts ~/Library/Messages/Attachments under storage pressure and
    # keeps the chat.db row, so the media history decays into a list of
    # filenames. This keeps Vira's own copy (server/mediaarchive.py).
    media_archiver.start()
    # Mail lives only on the provider; this keeps the raw message of every
    # email, attachments inside (server/mailarchive.py).
    mail_archiver.start()
    backup.start()
    vault_indexer.start()
    circuits.driver.start()
    routines.scheduler.start()
    # The history ingest: out of process, every minute (a backfill first
    # when this instance has no history yet).
    historyroutes.ticker.start()
    # Contact Atlas: the materialized graph builds once in the background
    # when no cached view exists yet (refresh is on-demand / weekly after).
    if not atlas.GRAPH.exists():
        atlas.refresh()


def _start_account_workers():
    """Start account workers; shared effects coordinate their ownership."""
    mercury_poller.start()
    receipts_sweeper.start()
    ai_health_watcher.start()
    source_health_watcher.start()
    inbound.start()
    executive.start()
    correspondence.start()
    jobboards_poller.start()
    scans.start()              # Scans: new scans read, named and filed


# ---------- people ----------

@app.get("/api/people")
def api_people(q: str | None = None, limit: int = 60, sort: str = "recent"):
    people = crm.search_people(q, limit, sort)
    for p in people:
        p["photo_v"] = photos.version(p["id"])
        p["has_photo"] = bool(p["photo_v"])
    return {"people": people}


@app.get("/api/person/{pid}")
def api_person(pid: str):
    detail = crm.get_person(pid)
    if not detail:
        raise HTTPException(404, "unknown person")
    detail["photo_v"] = photos.version(pid)
    detail["has_photo"] = bool(detail["photo_v"])
    # the contact card rides the first load — the profile's top pane must
    # never paint a derived name and then flicker to the owner's own
    detail["card"] = contactcard.compose(pid, detail)
    # rhythm: computed cadence/initiation/open-ask arithmetic from chat.db.
    # Enrichment, never a gate — a person with no thread simply has none.
    try:
        detail["cadence"] = threadread.enrich_person(pid)
    except Exception:  # noqa: BLE001
        detail["cadence"] = None
    return detail


class CardReq(BaseModel):
    """An edited contact card. Only what changed needs to be sent; the
    server diffs against the current card to build the change list."""
    fields: dict = {}
    custom: list | None = None
    handles: dict = {}          # handle key -> {rank?, label?}
    added: list = []            # [{kind: email|phone, value: ...}]
    note: str | None = None     # the owner's own words, filed alongside


@app.get("/api/person/{pid}/card")
def api_card(pid: str):
    card = contactcard.compose(pid)
    if not card:
        raise HTTPException(404, "unknown person")
    return card


@app.post("/api/person/{pid}/card")
def api_card_save(pid: str, req: CardReq):
    try:
        out = contactcard.save(pid, req.model_dump())
    except KeyError:
        raise HTTPException(404, "unknown person")
    except ValueError as e:
        raise HTTPException(400, str(e))
    # The Apple spoke: the same edit lands on the Mac's Contacts card (and
    # from there the phone). Best-effort — a failed push never fails the
    # save; the result rides the response so the card can say what happened.
    if applecontacts.enabled():
        out["apple_push"] = contactsync.push_person(pid)
    return out


class ContactSyncRunReq(BaseModel):
    inbound: bool = True
    push: bool = False
    create: bool = False


class ContactSyncReviewReq(BaseModel):
    ids: list = []
    kinds: list = []
    all: bool = False


class ContactSyncLinesReq(BaseModel):
    """The Shared lines buttons: `marks` [{pid, value}] become lines
    (Same office); `keep` row keys are kept apart (Not the same office)."""
    marks: list = []
    keep: list = []


class ContactSyncDuplicateReq(BaseModel):
    id: str
    action: str            # same | different


class MergeReq(BaseModel):
    keep: str
    drop: str


class NotSameReq(BaseModel):
    key: str | None = None
    uids: list = []


class FoldReq(BaseModel):
    keep_uid: str
    drop_uids: list = []


# People > Sync: the CRM and the phone's address book reconciled both ways
# (server/contactsync.py). A run starts a pass on its own thread and the
# GET reports progress; the Sync tab polls it while a pass is running.
@app.get("/api/contacts/sync")
def api_contacts_sync():
    return contactsync.status()


@app.post("/api/contacts/sync/run")
def api_contacts_sync_run(req: ContactSyncRunReq):
    ok, why = contactsync.available()
    if not ok:
        raise HTTPException(400, why)
    return contactsync.run_async(inbound=req.inbound, push=req.push,
                                 create=req.create, reason="sync tab")


@app.post("/api/contacts/sync/review")
def api_contacts_sync_review(req: ContactSyncReviewReq):
    ids = [str(i) for i in (req.ids or []) if isinstance(i, str)]
    kinds = [str(k) for k in (req.kinds or []) if isinstance(k, str)]
    return contactsync.mark_reviewed(ids, everything=bool(req.all), kinds=kinds)


@app.post("/api/contacts/sync/lines")
def api_contacts_sync_lines(req: ContactSyncLinesReq):
    marks = [{"pid": str(m.get("pid") or ""), "value": str(m.get("value") or "")}
             for m in (req.marks or []) if isinstance(m, dict)]
    try:
        return contactsync.set_lines(marks, keep=[str(k) for k in req.keep or []])
    except KeyError as e:
        raise HTTPException(404, f"unknown person {e}")
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/contacts/sync/duplicate")
def api_contacts_sync_duplicate(req: ContactSyncDuplicateReq):
    try:
        return contactsync.resolve_duplicate(req.id, req.action)
    except KeyError:
        raise HTTPException(404, "no such review entry")
    except ValueError as e:
        raise HTTPException(400, str(e))


# Duplicates: CRM pairs that read as one person and phone cards that do
# (server/crmmerge.py). The owner decides every one from People > Sync.
@app.get("/api/people/duplicates")
def api_people_duplicates(phone: bool = True):
    return crmmerge.duplicates(with_phone=phone)


@app.post("/api/people/merge")
def api_people_merge(req: MergeReq):
    try:
        return crmmerge.merge(req.keep, req.drop)
    except KeyError as e:
        raise HTTPException(404, f"unknown person {e}")
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/people/duplicates/dismiss")
def api_people_duplicates_dismiss(req: NotSameReq):
    if not req.key and not req.uids:
        raise HTTPException(400, "a pair key or card uids are required")
    return crmmerge.not_same(req.key, [str(u) for u in req.uids or []])


@app.post("/api/contacts/fold")
def api_contacts_fold(req: FoldReq):
    r = crmmerge.fold(req.keep_uid, [str(u) for u in req.drop_uids or []])
    if not r.get("ok"):
        raise HTTPException(400, r.get("detail") or "fold failed")
    return r


@app.get("/api/person/{pid}/thread")
def api_thread(pid: str, limit: int = 40):
    # clamp: a negative limit flows straight into SQL LIMIT ? and returns
    # the entire message history (audit bounds finding)
    return {"messages": imessage.thread_for_person(pid,
                                                   max(1, min(limit, 500)))}


class HooksReq(BaseModel):
    hooks: list[dict]


@app.put("/api/person/{pid}/hooks")
def api_hooks_set(pid: str, req: HooksReq):
    try:
        prof = crm.save_profile_field(pid, "hooks", req.hooks)
    except KeyError:
        raise HTTPException(404, "unknown person")
    except crm.ProfileCorruptError as e:
        raise HTTPException(409, str(e))
    return {"hooks": prof.get("hooks", [])}


class LoopsReq(BaseModel):
    loops: list[dict]


@app.put("/api/person/{pid}/loops")
def api_loops_set(pid: str, req: LoopsReq):
    try:
        prof = crm.save_profile_field(pid, "open_loops", req.loops)
    except KeyError:
        raise HTTPException(404, "unknown person")
    except crm.ProfileCorruptError as e:
        raise HTTPException(409, str(e))
    return {"open_loops": prof.get("open_loops", [])}


class ProfileRefreshReq(BaseModel):
    mode: str = "current"        # current | explore


@app.post("/api/person/{pid}/refresh")
def api_profile_refresh(pid: str, req: ProfileRefreshReq):
    """The dossier-description refresh button. current = one model pass
    over what's already held; explore = a live agent session that digs
    (old mail, vault, media) and writes back through the guarded tool."""
    try:
        if req.mode == "explore":
            return profilerefresh.explore(pid)
        return profilerefresh.refresh_current(pid)
    except KeyError:
        raise HTTPException(404, "unknown person")
    except crm.ProfileCorruptError as e:
        raise HTTPException(409, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(400, str(e))


# ---------- server-synced UI state (window layout, dock order) — rides
# the branch.sh data clone so test instances open in the live arrangement
# (see server/uistate.py for the local-wins sync model) ----------

@app.get("/api/ui-state")
def api_ui_state():
    return {**uistate.load(), "instance": uistate.instance_id()}


class UiStateReq(BaseModel):
    keys: dict[str, str]


@app.post("/api/ui-state")
def api_ui_state_save(req: UiStateReq):
    try:
        return uistate.save(req.keys)
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---------- ideas / on-hold backlog (Vira's cross-session roadmap; the
# source of truth /resume reads and /close-session syncs) ----------

@app.get("/api/ideas")
def api_ideas():
    """Items carry their derived tags (owner corrections applied) plus the
    vocabulary in use, so the Queue can search, filter and group in the
    browser with no second round-trip — the whole backlog is small enough
    that client-side filtering is both instant and incapable of the silent
    truncation a paged search endpoint invites."""
    with admission.cpu("ideas.list"):
        items = ideas.list_items()
        return {"items": _ideas_out(ideatags.annotate(items)),
                "projects": ideas.list_projects(),
                "project_paths": ideas.project_paths(),
                "vocab": ideatags.vocabulary(items),
                "tag_status": ideatags.status(items)}


def _ideas_out(rows):
    """Fill each idea's image manifest in with the on-disk path the browser
    needs to compose a dispatch prompt. Done here rather than inside
    ideatags.annotate: that is the tag layer, and resolving filesystem paths
    is not its job."""
    for r in rows:
        if r.get("images"):
            r["images"] = ideaimages.images_of(r)
    return rows


class IdeaAddReq(BaseModel):
    text: str
    status: str | None = "open"
    source: str | None = "manual"
    note: str | None = ""
    project: str | None = None


@app.post("/api/ideas")
def api_ideas_add(req: IdeaAddReq):
    try:
        return ideas.add(req.text, req.status or "open",
                         req.source or "manual", req.note or "",
                         req.project)
    except ValueError as e:
        raise HTTPException(400, str(e))


class IdeaUpdateReq(BaseModel):
    text: str | None = None
    status: str | None = None
    note: str | None = None
    project: str | None = None
    tags_add: dict | None = None
    tags_drop: list[str] | None = None


@app.put("/api/ideas/{idea_id}")
def api_ideas_update(idea_id: str, req: IdeaUpdateReq):
    try:
        it = ideas.update(idea_id, text=req.text, status=req.status,
                          note=req.note, project=req.project,
                          tags_add=req.tags_add, tags_drop=req.tags_drop)
    except KeyError:
        raise HTTPException(404, "unknown idea")
    return _ideas_out(ideatags.annotate([it]))[0]


# ----- images attached to an idea (server/ideaimages.py) -----
# A screenshot of the bug, a photo of the thing, a mockup to build from.
# The bytes land under data/idea-images/; the manifest rides the idea, and
# every dispatch prompt carries the absolute path so the agent opens the
# real pixels rather than a description of them.

class IdeaImageReq(BaseModel):
    name: str | None = ""
    data: str = ""            # base64, bare or as a data: URL


@app.post("/api/ideas/{idea_id}/images")
def api_idea_image_add(idea_id: str, req: IdeaImageReq):
    try:
        ideaimages.attach(idea_id, req.name or "", req.data or "")
    except KeyError:
        raise HTTPException(404, "unknown idea")
    except ValueError as e:
        # The message is written for the owner and rendered verbatim.
        raise HTTPException(400, str(e))
    except OSError as e:
        raise HTTPException(500, f"could not store that image: {e}")
    it = next((i for i in ideas.list_items() if i["id"] == idea_id), None)
    return _ideas_out(ideatags.annotate([it]))[0]


@app.delete("/api/ideas/{idea_id}/images/{img_id}")
def api_idea_image_remove(idea_id: str, img_id: str):
    try:
        ideaimages.detach(idea_id, img_id)
    except KeyError:
        raise HTTPException(404, "unknown idea or image")
    it = next((i for i in ideas.list_items() if i["id"] == idea_id), None)
    return _ideas_out(ideatags.annotate([it]))[0]


@app.post("/api/ideas/{idea_id}/images/{img_id}/reread")
def api_idea_image_reread(idea_id: str, img_id: str):
    """Read the image again — for one attached while Ollama was down, or
    whose OCR came back empty. Synchronous: the owner asked for it and is
    waiting on the answer."""
    try:
        with admission.cpu("ideas.image.read"):
            ideaimages.reread(idea_id, img_id)
    except KeyError:
        raise HTTPException(404, "unknown idea or image")
    it = next((i for i in ideas.list_items() if i["id"] == idea_id), None)
    return _ideas_out(ideatags.annotate([it]))[0]


# nosniff on both readers: these are owner-uploaded bytes served back to a
# browser, and the type is re-sniffed off the file rather than trusted from
# the manifest.
@app.get("/api/ideas/{idea_id}/images/{img_id}/thumb")
def api_idea_image_thumb(idea_id: str, img_id: str):
    # Gated: a cache MISS decodes and resizes a full-size screenshot with
    # Pillow, on a request thread. A Queue holding several cards of fresh
    # 6K screenshots issues that many uncached thumb requests on first
    # paint at once — the GIL-starvation shape admission.py exists for, and
    # it would present as the whole server going dark with the gate idle.
    # A cache hit costs a stat and leaves the slot immediately.
    with admission.cpu("ideas.image.thumb"):
        p = ideaimages.thumbnail(idea_id, img_id)
    if p:
        return FileResponse(p, media_type="image/jpeg",
                            headers={"Cache-Control": "public, max-age=86400",
                                     "X-Content-Type-Options": "nosniff"})
    # No thumbnail is not an error — it means this machine could not render
    # one (HEIC without a plugin, no sips). Serve the original.
    return api_idea_image_file(idea_id, img_id)


@app.get("/api/ideas/{idea_id}/images/{img_id}")
def api_idea_image_file(idea_id: str, img_id: str):
    p = ideaimages.file_path(idea_id, img_id)
    if not p:
        raise HTTPException(404, "unknown image")
    return FileResponse(p, media_type=ideaimages.mime_of(p),
                        headers={"Cache-Control": "public, max-age=86400",
                                 "X-Content-Type-Options": "nosniff"})


# ----- the derived layer: tags, similarity, and the fold-in question -----

class ReindexReq(BaseModel):
    batches: int | None = 1


@app.post("/api/ideas/reindex")
def api_ideas_reindex(req: ReindexReq):
    """Tag/embed on demand. Bounded by `batches` (one model call each) so
    a click can never turn into an unbounded spend."""
    n = max(0, min(int(req.batches or 1), 20))
    # Out-of-process, exactly like the background tick. A 20-batch reindex
    # is the single heaviest thing the Queue can ask for, and running it on
    # a worker thread put 20 model calls' worth of parsing and scoring
    # inside the server's own interpreter — the click that could freeze the
    # app for everyone (see ideatags.run_pass).
    out = ideatags.run_pass(batches=n)
    with admission.cpu("ideas.reindex.status"):
        items = ideas.list_items()
        out["status"] = ideatags.status(items)
        out["vocab"] = ideatags.vocabulary(items)
    return out


@app.get("/api/ideas/duplicates")
def api_ideas_duplicates(floor: float = ideatags.DUP_FLOOR):
    with admission.cpu("ideas.duplicates"):
        return {"pairs": ideatags.duplicates(floor=floor)}


@app.get("/api/ideas/{idea_id}/related")
def api_ideas_related(idea_id: str, limit: int = 15,
                      floor: float = ideatags.RELATED_FLOOR,
                      include_parked: bool = False):
    items = ideas.list_items()
    target = next((i for i in items if i["id"] == idea_id), None)
    if not target:
        raise HTTPException(404, "unknown idea")
    # The Ollama wait happens BEFORE the gate, the scoring inside it. A
    # request blocked on the network must not sit on a CPU slot.
    ideatags.ensure_vector(target)
    with admission.cpu("ideas.related"):
        return ideatags.related(idea_id, items=items,
                                limit=max(1, min(limit, 100)),
                                floor=floor, include_parked=include_parked,
                                embed=False)


class FoldReq(BaseModel):
    candidates: list[str] = []


@app.post("/api/ideas/{idea_id}/fold-analysis")
def api_ideas_fold(idea_id: str, req: FoldReq):
    """"There are 15 things like this — which belong in this task?" The
    answer is a recommendation with reasons; the owner's checkboxes still
    decide, because widening a dispatch is a scope call."""
    try:
        return ideatags.fold_analysis(idea_id, (req.candidates or [])[:40])
    except KeyError:
        raise HTTPException(404, "unknown idea")
    except Exception as e:  # noqa: BLE001 — a dead backend is a 503, not a 500
        raise HTTPException(503, f"analysis unavailable: {e}")


class ProjectAddReq(BaseModel):
    name: str


@app.post("/api/ideas/projects")
def api_ideas_add_project(req: ProjectAddReq):
    try:
        return {"projects": ideas.add_project(req.name)}
    except ValueError as e:
        raise HTTPException(400, str(e))


class ProjectPathReq(BaseModel):
    name: str
    path: str = ""      # empty clears the connection


@app.post("/api/ideas/projects/path")
def api_ideas_project_path(req: ProjectPathReq):
    try:
        return ideas.set_project_path(req.name, req.path)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/ideas/{idea_id}")
def api_ideas_remove(idea_id: str):
    try:
        out = ideas.remove(idea_id)
    except KeyError:
        raise HTTPException(404, "unknown idea")
    # Its attachments go with it. Purged here rather than inside
    # ideas.remove: ideas.py owns the store and must not import the image
    # module, so the dependency runs one way only.
    ideaimages.purge(idea_id)
    return out


# ----- saved plans (Plan-mode output: vault note + in-app viewer) -----

@app.get("/api/plans")
def api_plans():
    return {"plans": plans.list_plans()}


@app.get("/api/plans/{pid}")
def api_plan(pid: str):
    try:
        return plans.get_plan(pid)
    except KeyError:
        raise HTTPException(404, "unknown plan")


@app.delete("/api/plans/{pid}")
def api_plan_remove(pid: str):
    try:
        return plans.delete_plan(pid)
    except KeyError:
        raise HTTPException(404, "unknown plan")
    except (ValueError, OSError) as e:
        raise HTTPException(400, str(e))


@app.get("/api/changelog")
def api_changelog():
    return changelog.api()


# ----- Evidence Ledger (build provenance -> interview case studies) -----

@app.get("/api/evidence")
def api_evidence():
    return {"cases": evidence.list_cases(), "episodes": evidence.mine(),
            "status": evidence.status()}


class EvidenceComposeReq(BaseModel):
    episode: str | None = None
    force: bool = False


@app.post("/api/evidence/compose")
def api_evidence_compose(req: EvidenceComposeReq):
    if req.episode:
        try:
            return evidence.compose_episode(req.episode, force=req.force)
        except KeyError:
            raise HTTPException(404, "unknown episode")
        except ValueError as e:
            raise HTTPException(409, str(e))
    threading.Thread(target=evidence.compose_new, daemon=True,
                     name="evidence-compose-sweep").start()
    return {"started": True}


class EvidenceEditReq(BaseModel):
    title: str | None = None
    problem: str | None = None
    direction: str | None = None
    outcome: str | None = None
    skills: list[str] | None = None
    status: str | None = None


@app.put("/api/evidence/{cid}")
def api_evidence_update(cid: str, req: EvidenceEditReq):
    try:
        return evidence.update_case(cid, req.model_dump())
    except KeyError:
        raise HTTPException(404, "unknown case")


@app.delete("/api/evidence/{cid}")
def api_evidence_delete(cid: str):
    try:
        return evidence.delete_case(cid)
    except KeyError:
        raise HTTPException(404, "unknown case")


@app.get("/api/evidence/export")
def api_evidence_export_all():
    return {"text": evidence.export_approved()}


# ---------- lesson recurrence (the corrections-ledger read-back: how often
# each standing rule has actually been broken — Work > RECORD > Rules) ----

@app.get("/api/lessons")
def api_lessons():
    return lessonwatch.report()


class LessonRefreshReq(BaseModel):
    adjudicate: bool = True


@app.post("/api/lessons/refresh")
def api_lessons_refresh(req: LessonRefreshReq):
    threading.Thread(target=lessonwatch.run_pass,
                     kwargs={"adjudicate": req.adjudicate},
                     daemon=True, name="lesson-recurrence-pass").start()
    return {"started": True}


class LessonDismissReq(BaseModel):
    dismissed: bool = True


@app.post("/api/lessons/{rule_id}/dismiss")
def api_lessons_dismiss(rule_id: str, req: LessonDismissReq):
    try:
        return lessonwatch.set_dismissed(rule_id, req.dismissed)
    except KeyError:
        raise HTTPException(404, "unknown rule")


@app.post("/api/lessons/{rule_id}/propose")
def api_lessons_propose(rule_id: str):
    try:
        return lessonwatch.force_propose(rule_id)
    except KeyError:
        raise HTTPException(404, "unknown rule")
    except ValueError as e:
        raise HTTPException(409, str(e))


class LessonBreakReq(BaseModel):
    rule_id: str
    evidence_id: str
    breaks: bool


@app.post("/api/lessons/break")
def api_lessons_break(req: LessonBreakReq):
    try:
        return lessonwatch.set_break(req.rule_id, req.evidence_id,
                                     req.breaks)
    except KeyError:
        raise HTTPException(404, "unknown rule or evidence")


@app.get("/api/evidence/{cid}/export")
def api_evidence_export_case(cid: str):
    try:
        return {"text": evidence.export_case(cid)}
    except KeyError:
        raise HTTPException(404, "unknown case")


# ---------- applications (the job-application front door: fit-scored roles
# from the careers-teardown corpora, owner star/comment/status state, and an
# Apply that dispatches the application-package skill as an agent session
# working in the self-record) ----------

@app.get("/api/applications")
def api_applications(company: str | None = None, view: str | None = None):
    return applications.compose(company, view)


class AppCompareReq(BaseModel):
    uids: list[str]


@app.post("/api/applications/compare")
def api_applications_compare(req: AppCompareReq):
    try:
        return applications.compare_roles(req.uids)
    except KeyError as e:
        raise HTTPException(404, f"unknown role: {e.args[0]}")
    except ValueError as e:
        raise HTTPException(400, str(e))


class AppStateReq(BaseModel):
    starred: bool | None = None
    status: str | None = None
    comment: str | None = None


class AppMapNoteReq(BaseModel):
    concept_key: str
    lane: str
    text: str = ""


@app.post("/api/applications/{uid}/state")
def api_applications_state(uid: str, req: AppStateReq):
    try:
        return applications.update_state(uid, starred=req.starred,
                                         status=req.status,
                                         comment=req.comment)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/applications/{uid}/description")
def api_applications_description(uid: str, refresh: bool = False):
    """The posting itself, readable in Vira; see server/jobdesc.py."""
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    return jobdesc.describe(role, refresh=refresh)


class AppRescoreReq(BaseModel):
    mode: str = "current"


@app.post("/api/applications/{uid}/rescore")
def api_applications_rescore(uid: str, req: AppRescoreReq):
    """Re-judge ONE role against the owner's record as it reads now.

    `current` is one model pass over what Vira already holds; `refetch`
    pulls the posting again first. The write goes through jobscores, which
    is what stamps the provenance the staleness report reads.
    """
    try:
        return jobrescore.rescore(uid, req.mode or "current")
    except KeyError:
        raise HTTPException(404, "unknown role")
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except jobrescore.RescoreError as e:
        raise HTTPException(400, str(e))


class AppBulkRescoreReq(BaseModel):
    uids: list[str] = []
    mode: str = "current"


@app.post("/api/applications/rescore-bulk")
def api_applications_rescore_bulk(req: AppBulkRescoreReq):
    """Rescore the roles the client names — the filtered set on screen.

    The selection is the CLIENT's: this never re-derives which roles to do,
    because a second definition of "these" could disagree with the list the
    owner is looking at. Returns immediately; progress is polled from the
    GET below.
    """
    try:
        return jobrescore.bulk_start(req.uids, req.mode or "current")
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except jobrescore.RescoreError as e:
        raise HTTPException(400, str(e))


@app.get("/api/applications/rescore-bulk")
def api_applications_rescore_bulk_status():
    return jobrescore.bulk_status()


@app.post("/api/applications/rescore-bulk/cancel")
def api_applications_rescore_bulk_cancel():
    return jobrescore.bulk_cancel()


@app.get("/api/applications/{uid}/evidence-map")
def api_applications_evidence_map(uid: str):
    """Role concepts joined to the current package and canonical self.

    The derived map never promotes a rendering or planning note into a claim
    source; the adjacent note endpoint owns the only map-specific write.
    """
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    return applicationmap.build(role)


@app.post("/api/applications/{uid}/evidence-map/note")
def api_applications_evidence_map_note(uid: str, req: AppMapNoteReq):
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    try:
        applicationmap.save_note(role, req.concept_key, req.lane, req.text)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return applicationmap.build(role)


class AppMapMaterialReq(BaseModel):
    lane: str
    filename: str
    text: str
    confirm: bool = False


@app.post("/api/applications/{uid}/evidence-map/material")
def api_applications_evidence_map_material(uid: str, req: AppMapMaterialReq):
    """Take a document dropped onto an empty lane of the evidence map.

    A canonically-named file is filed into the package deterministically and
    the rebuilt map comes back with it. Anything else writes NOTHING until
    `confirm`, and then stages the file and dispatches the session that folds
    it in — the launch lives here, as it does for Apply.
    """
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    try:
        out = applicationmap.attach_material(
            role, req.lane, req.filename, req.text, confirm=req.confirm)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    prompt = out.pop("prompt", "")
    if prompt:
        try:
            out["job_id"] = jobs.launch(
                prompt, str(applications.self_record()),
                subject=f"{role.get('company') or 'role'} — "
                        f"{req.lane} material",
                kind_label="Fold in material",
                about=(f"Fold the dropped file {out.get('name')} into the "
                       f"{req.lane} lane of the application package for "
                       f"{role.get('company')} — {role.get('title')}, "
                       "under the claim gate."))
        except ValueError as e:
            # The file is staged and harmless — no read path globs the inbox —
            # so say what happened rather than pretending nothing did.
            raise HTTPException(429, f"{out['name']} is staged, but no "
                                     f"session could start: {e}")
    if out.get("applied"):
        out["map"] = applicationmap.build(role)
    return out


class AppDraftCheckReq(BaseModel):
    filename: str = ""
    data: str = ""          # base64 - a .docx is bytes
    kind: str = ""          # resume | cover; guessed when empty


@app.post("/api/applications/{uid}/draft-check")
def api_applications_draft_check(uid: str, req: AppDraftCheckReq):
    """Check a draft against its role, return the marked copy, and save it beside the package when configured."""
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    try:
        blob = base64.b64decode(req.data or "", validate=True)
    except Exception:
        raise HTTPException(400, "the upload was not readable")
    try:
        out = draftcheck.review(role, blob, req.filename, req.kind)
    except ValueError as e:
        raise HTTPException(400, str(e))
    marked = out.pop("docx")
    out["name"] = draftcheck.marked_name(req.filename)
    out["file"] = base64.b64encode(marked).decode("ascii")
    try:
        out["saved"] = draftcheck.save_beside_package(role, marked,
                                                      req.filename)
    except PermissionError as e:
        out["saved"] = None
        out["save_note"] = str(e)
    except OSError as e:
        out["saved"] = None
        out["save_note"] = f"could not write it beside the package: {e}"
    return out


@app.get("/api/applications/{uid}/evidence-map/export")
def api_applications_evidence_map_export(uid: str):
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    return applicationmap.export_markdown(role)


@app.get("/api/applications/{uid}/evidence-map/export.md")
def api_applications_evidence_map_download(uid: str):
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    out = applicationmap.export_markdown(role)
    return Response(
        out["text"], media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition":
                 f'attachment; filename="{out["filename"]}"'})


class AppApplyReq(BaseModel):
    note: str | None = ""
    model: str | None = None
    provider: str | None = None


@app.post("/api/applications/{uid}/apply")
def api_applications_apply(uid: str, req: AppApplyReq):
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    prompt = applications.apply_prompt(role, req.note or "")
    subj = " — ".join(x for x in (role.get("company"), role.get("title")) if x)
    about = "\n".join(x for x in (
        f"Write the application package for {subj}.",
        f"Posting: {role.get('url')}" if role.get("url") else "",
        f"Location: {role.get('location')}" if role.get("location") else "",
        f"Dossier: tier {role.get('final_tier') or role.get('tier')}, "
        f"fit {role.get('fit')} — {role.get('why_fit')}"
        if role.get("why_fit") else "",
        f"Owner note: {req.note.strip()}" if (req.note or "").strip() else "",
    ) if x)
    try:
        jid = jobs.launch(prompt, str(applications.self_record()),
                          None, req.model, provider=req.provider,
                          subject=subj, about=about,
                          kind_label="Write application")
    except ValueError as e:
        raise HTTPException(429, str(e))
    applications.update_state(uid, job_id=jid)
    return {"job_id": jid}


class AppPromptReq(BaseModel):
    note: str | None = ""


@app.post("/api/applications/{uid}/apply-prompt")
def api_applications_apply_prompt(uid: str, req: AppPromptReq):
    """The composed dispatch prompt without launching anything — for
    copying into a separate session. No job, no state write."""
    role = applications.find_role(uid)
    if role is None:
        raise HTTPException(404, "unknown role")
    return {"prompt": applications.apply_prompt(role, req.note or ""),
            "cwd": str(applications.self_record())}


# ---------- job boards (registry + poller behind the Applications module:
# live board fetch/diff, new-role pings, on-demand refresh, score dispatch)

@app.get("/api/jobboards")
def api_jobboards():
    s = jobboards.status()
    s["poller"] = getattr(jobboards_poller, "status", "not running")
    return s


@app.post("/api/jobboards/poll-now")
def api_jobboards_poll_now():
    """Opening the Applications module asks for a sweep if the last one has
    aged out. Returns immediately; the rows update when it lands."""
    return jobboards.arm_if_stale(jobboards_poller)


@app.post("/api/jobboards/refresh")
def api_jobboards_refresh():
    """The on-demand Refresh button: fetch + diff + notify, synchronously."""
    r = jobboards.poll_once()
    jobboards_poller.next_poll = (
        time.time() + float(settings.raw().get("boards_poll_minutes") or 15)
        * 60)
    return r


class BoardAddReq(BaseModel):
    company: str
    ats: str
    slug: str | None = ""
    query: str | None = ""
    location: str | None = ""
    note: str | None = ""


@app.post("/api/jobboards/board")
def api_jobboards_board(req: BoardAddReq):
    try:
        reg = jobboards.add_board(req.company, req.ats, req.slug or "",
                                  req.query or "", req.location or "",
                                  req.note or "")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return reg


class BoardResolveReq(BaseModel):
    url: str


@app.post("/api/jobboards/resolve")
def api_jobboards_resolve(req: BoardResolveReq):
    """A careers URL -> the registry fields for it, confirmed against the
    board."""
    return jobboards.resolve_board_url(req.url)


class BoardScoreReq(BaseModel):
    model: str | None = None


@app.post("/api/jobboards/score")
def api_jobboards_score(req: BoardScoreReq):
    """Dispatch an agent session (cwd = the self-record) that deep-reads
    and two-scores the unscored eligible board roles into the universe."""
    prompt, n = jobboards.score_prompt()
    if not n:
        raise HTTPException(400, "nothing unscored — the universe is current")
    try:
        jid = jobs.launch(prompt, str(applications.self_record()),
                          None, req.model,
                          subject=f"{n} unscored board roles",
                          kind_label="Score roles",
                          about=(f"Deep-read and two-score the {n} eligible "
                                 "board roles that have no analysis yet, "
                                 "filing each through record_role_scores."))
    except ValueError as e:
        raise HTTPException(429, str(e))
    return {"job_id": jid, "roles": n}


# ---------- the system map (module registry + Modules atlas page) ----------

@app.get("/api/map")
def api_map():
    return modulemap.payload()


@app.get("/api/module/stories")
def api_module_stories():
    """The build-story coverage audit: one row per window, with the reasons
    a story is thin named (2026-09-02). Read-only."""
    return modulestory.coverage()


@app.get("/api/module/story/{win_id}")
def api_module_story(win_id: str):
    """The build story behind a window — right-click, "What is this?".
    Registry blurb + every library document tagged to that module."""
    s = modulestory.story(win_id)
    if not s:
        raise HTTPException(404, "no story for that module")
    return s


@app.post("/api/map/refresh")
def api_map_refresh():
    """Dispatch the map-refresh job now (same prompt the weekly routine
    composes) — watch it in the Jobs window."""
    jid = jobs.launch(modulemap.refresh_prompt(), cwd=str(ROOT),
                      meta={"kind": "map-refresh"},
                      subject="Module registry from the change log",
                      about=("Re-read the recent Vira change log and submit "
                             "the updated module registry through "
                             "update_module_map, so the System Map page "
                             "reflects what shipped."))
    return {"job_id": jid}


# ---------- maps (the System Map's diagram type, for any subject) ----------

class MapAskReq(BaseModel):
    request: str


@app.get("/api/maps")
def api_maps():
    return {"maps": maps.list_maps()}


@app.get("/api/maps/{slug}")
def api_maps_get(slug: str):
    m = maps.get(slug)
    if not m:
        raise HTTPException(404, "no map by that name")
    return m


@app.post("/api/maps/ask")
def api_maps_ask(req: MapAskReq):
    """Dispatch a session that researches the request and saves the map
    through save_map - watch it in Work; the map lands in the Maps window."""
    try:
        prompt = maps.ask_prompt(req.request)
    except maps.MapError as e:
        raise HTTPException(400, str(e)) from None
    try:
        jid = jobs.launch(prompt, cwd=str(ROOT), meta={"kind": "map-build"},
                          subject=" ".join(req.request.split())[:120],
                          kind_label="Map",
                          about=("Research the subject and save it as a "
                                 "layered map through save_map, for the "
                                 "Maps window."))
    except ValueError as e:
        raise HTTPException(429, str(e)) from None
    return {"job_id": jid}


@app.post("/api/maps/{slug}/refresh")
def api_maps_refresh(slug: str):
    """Re-run a saved map's request against how things stand now. The
    system map refreshes through /api/map/refresh instead."""
    try:
        prompt = maps.refresh_prompt(slug)
    except maps.MapError as e:
        raise HTTPException(404, str(e)) from None
    title = maps.get(slug)["spec"]["title"]
    try:
        jid = jobs.launch(prompt, cwd=str(ROOT),
                          meta={"kind": "map-build", "map": slug},
                          subject=title, kind_label="Map refresh",
                          about=("Bring the saved map up to date with how "
                                 "things stand now, keeping ids stable."))
    except ValueError as e:
        raise HTTPException(429, str(e)) from None
    return {"job_id": jid}


@app.post("/api/maps/{slug}/undo")
def api_maps_undo(slug: str):
    try:
        if not maps.undo(slug):
            raise HTTPException(404, "no earlier version of that map")
    except maps.MapError as e:
        raise HTTPException(400, str(e)) from None
    return {"ok": True}


@app.delete("/api/maps/{slug}")
def api_maps_delete(slug: str):
    try:
        if not maps.delete(slug):
            raise HTTPException(404, "no map by that name")
    except maps.MapError as e:
        raise HTTPException(400, str(e)) from None
    return {"ok": True}


# ---------- library (browse a vault by subject, read it whole) ----------

class LibraryVaultReq(BaseModel):
    vault: str = "primary"
    machine: bool = False


class LibraryAskReq(BaseModel):
    vault: str = "primary"
    path: str
    question: str


class LibraryMachineReq(BaseModel):
    vault: str = "primary"
    folder: str
    machine: bool


class LibrarySubsetReq(BaseModel):
    vault: str = "primary"
    name: str
    rels: list = []
    origin: dict = {}


class LibraryIdsReq(BaseModel):
    vault: str = "primary"
    rels: list = []


class LibraryWorldLinkReq(BaseModel):
    world_subset: str = ""


def _library(call, *args, **kwargs):
    try:
        return call(*args, **kwargs)
    except library.LibraryError as e:
        raise HTTPException(400, str(e)) from None


@app.get("/api/library")
def api_library():
    return library.overview()


@app.get("/api/library/map")
def api_library_map(request: Request, vault: str = "primary", machine: int = 0):
    """The map's pages and groups. Several MB for a large vault, so it is
    served gzipped whenever the client takes it."""
    with admission.cpu("library.map"):
        raw, packed = _library(library.map_payload, vault, bool(machine))
    if "gzip" in (request.headers.get("accept-encoding") or ""):
        return Response(packed, media_type="application/json",
                        headers={"Content-Encoding": "gzip",
                                 "Vary": "Accept-Encoding"})
    return Response(raw, media_type="application/json")


@app.post("/api/library/build")
def api_library_build(req: LibraryVaultReq):
    """Rebuild a vault's subject tree in its own process; poll status."""
    return _library(library.start_build, req.vault)


@app.get("/api/library/status")
def api_library_status(vault: str = "primary"):
    return _library(library.status, vault)


@app.get("/api/library/group")
def api_library_group(vault: str = "primary", id: str = "", machine: int = 0):
    with admission.cpu("library.group"):
        return _library(library.group, vault, id, bool(machine))


@app.get("/api/library/page")
def api_library_page(vault: str = "primary", path: str = "", machine: int = 0):
    with admission.cpu("library.page"):
        return _library(library.page, vault, path, bool(machine))


@app.post("/api/library/ask")
def api_library_ask(req: LibraryAskReq):
    """A grounded answer about one page (its chunks first, then the
    vault's best hits), through the vault's own ask."""
    try:
        return _library(library.ask, req.vault, req.path, req.question)
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001 - surface backend failures
        raise HTTPException(502, str(e)[:400]) from None


@app.post("/api/library/names")
def api_library_names(req: LibraryVaultReq):
    """Dispatch a session that names the vault's unnamed subjects through
    save_library_names - watch it in Work; the names land on the map."""
    prompt = _library(library.names_prompt, req.vault, req.machine)
    try:
        jid = jobs.launch(prompt, cwd=str(ROOT),
                          meta={"kind": "library-names", "vault": req.vault},
                          subject=f"Name the Library's subjects ({req.vault})",
                          kind_label="Library names",
                          about=("Name each subject on the Library's map "
                                 "through save_library_names."))
    except ValueError as e:
        raise HTTPException(429, str(e)) from None
    return {"job_id": jid}


@app.post("/api/library/machine")
def api_library_machine(req: LibraryMachineReq):
    return _library(library.set_machine, req.vault, req.folder, req.machine)


@app.get("/api/library/subsets")
def api_library_subsets(vault: str = ""):
    return {"subsets": library.subsets(vault or None)}


@app.get("/api/library/subsets/{subset_id}")
def api_library_subset(subset_id: str):
    return _library(library.subset, subset_id)


@app.post("/api/library/subsets")
def api_library_subset_create(req: LibrarySubsetReq):
    return _library(library.save_subset, req.vault,
                    {"name": req.name, "rels": req.rels, "origin": req.origin})


@app.put("/api/library/subsets/{subset_id}")
def api_library_subset_update(subset_id: str, req: LibrarySubsetReq):
    return _library(library.save_subset, req.vault,
                    {"name": req.name, "rels": req.rels, "origin": req.origin},
                    subset_id)


@app.put("/api/library/subsets/{subset_id}/world")
def api_library_subset_world(subset_id: str, req: LibraryWorldLinkReq):
    return _library(library.link_world_subset, subset_id, req.world_subset)


@app.delete("/api/library/subsets/{subset_id}")
def api_library_subset_delete(subset_id: str):
    return _library(library.delete_subset, subset_id)


@app.post("/api/library/world-ids")
def api_library_world_ids(req: LibraryIdsReq):
    """World node ids for a set of pages, to hand the set to the galaxy."""
    return {"ids": _library(library.world_ids, req.vault, req.rels)}


# ---------- subscriptions (ledger + renewal radar + launchpad) ----------

class BankingConnectReq(BaseModel):
    token: str
    read_only: bool = False


class BankingSetupReq(BaseModel):
    service: str = ""
    model: str | None = None


@app.get("/api/banking")
def api_banking():
    from . import banking
    return {**banking.status(), "poller": mercury_poller.status}


@app.post("/api/banking/mercury")
def api_banking_mercury(req: BankingConnectReq):
    from . import banking
    try:
        result = banking.connect_mercury(req.token, req.read_only)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    mercury_poller.poll_now()
    return result


@app.delete("/api/banking/mercury")
def api_banking_mercury_disconnect():
    from . import banking
    try:
        return banking.disconnect_mercury()
    except ValueError as e:
        raise HTTPException(400, str(e)) from None


@app.post("/api/banking/setup")
def api_banking_setup(req: BankingSetupReq):
    from . import banking
    try:
        jid = jobs.launch(banking.setup_prompt(req.service), str(ROOT), None,
                          req.model, subject="Connect a bank to Subscriptions",
                          kind_label="Bank setup",
                          about="Interview the owner and guide read-only bank access.")
    except ValueError as e:
        raise HTTPException(429, str(e)) from None
    return {"job_id": jid}

@app.get("/api/subs")
def api_subs():
    r = subscriptions.reconcile()
    r["poller"] = mercury_poller.status
    r["receipts"] = receipts_sweeper.status
    return r


@app.post("/api/subs/refresh")
def api_subs_refresh():
    try:
        n = mercury.poll_once()
    except Exception as e:  # noqa: BLE001 — surface poll failures verbatim
        raise HTTPException(502, f"mercury poll failed: {e}")
    r = subscriptions.reconcile()
    r["poller"] = mercury_poller.status
    r["ingested"] = n
    return r


class ReceiptsReq(BaseModel):
    merchant_id: str | None = None


@app.post("/api/subs/receipts")   # MUST precede the /api/subs/{mid} route
def api_subs_receipts(req: ReceiptsReq):
    """Run the receipts pass now — one merchant (card button) or all."""
    try:
        summary = receipts.sweep([req.merchant_id] if req.merchant_id else None)
    except Exception as e:  # noqa: BLE001 — surface sweep failures verbatim
        raise HTTPException(502, f"receipts sweep failed: {e}")
    r = subscriptions.reconcile()
    r["poller"] = mercury_poller.status
    r["receipts"] = receipts_sweeper.status
    r["sweep"] = summary
    return r


class SubsUpdateReq(BaseModel):
    status: str | None = None
    note: str | None = None
    url: str | None = None
    cadence_override: str | None = None   # "" clears the override
    clear_cadence_override: bool = False
    needs_review: bool | None = None
    pending_change: dict | None = None    # recorded cancel/downgrade/price change
    clear_pending_change: bool = False
    account_email: str | None = None      # login the sub bills to ("" clears)


@app.post("/api/subs/{mid}")
def api_subs_update(mid: str, req: SubsUpdateReq):
    kwargs = {"status": req.status, "note": req.note, "url": req.url,
              "needs_review": req.needs_review,
              "account_email": req.account_email}
    if req.clear_cadence_override:
        kwargs["cadence_override"] = None
    elif req.cadence_override:
        kwargs["cadence_override"] = req.cadence_override
    if req.clear_pending_change:
        kwargs["pending_change"] = None
    elif req.pending_change is not None:
        kwargs["pending_change"] = req.pending_change
    try:
        return subscriptions.update_merchant(mid, **kwargs)
    except KeyError:
        raise HTTPException(404, "unknown merchant")
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/subs/{mid}/evidence")
def api_subs_evidence(mid: str):
    return subscriptions.merchant_evidence(mid)


@app.get("/api/photo/{pid}")
def api_photo(pid: str, request: Request, s: int | None = None, v: str = ""):
    """A contact photo; `s` is the size in pixels the caller draws it at and
    `v` the photo_v its list gave. Kept by the browser only when v is still
    this photo's version before and after the read; otherwise checked on
    every load, so a refreshed photo is never pinned stale."""
    asked = bool(v) and v == photos.version(pid)
    p = photos.photo_path(pid, small=bool(s and s <= photos.SMALL_PX))
    if not p:
        raise HTTPException(404, "no photo")
    try:
        body = p.read_bytes()
    except OSError:
        raise HTTPException(404, "no photo")
    return webcache.answer(request, body, "image/jpeg", scope="private",
                           current=asked and v == photos.version(pid))


# ---------- shared media (links / photos / documents, like the Messages
# conversation-info panel) ----------

@app.get("/api/person/{pid}/media")
def api_person_media(pid: str):
    if not crm._load()["by_id"].get(pid):
        raise HTTPException(404, "unknown person")
    if settings.fixture_mode():
        return fixtures.media(pid)
    return media.person_media(pid)


# ---------- semantic search over everything ever shared ----------

@app.get("/api/search")
def api_media_search(q: str | None = None, pid: str | None = None,
                     sender: str | None = None, kind: str | None = None,
                     direction: str | None = None, face: str | None = None,
                     limit: int = 60):
    kinds = [k for k in (kind or "").split(",") if k] or None
    return {"results": msearch.search(
        q=q or None, pid=pid or None, sender_pid=sender or None,
        kind=kinds, direction=direction or None, face_pid=face or None,
        limit=max(1, min(limit, 200)))}


@app.get("/api/search/status")
def api_search_status():
    return mediaindex.status()


class AskBody(BaseModel):
    question: str


@app.post("/api/search/ask")
def api_search_ask(body: AskBody):
    q = body.question.strip()
    if not q:
        raise HTTPException(400, "empty question")
    return msearch.ask(q)


# ---------- Find: one search over all four databases ----------
# The GET runs rung 1 only (no model, safe to debounce on input); the
# POST is the deliberate ask that spends rung 2. See server/find.py.

@app.get("/api/find")
def api_find(q: str = "", limit: int = 20, db: str | None = None,
             since: str | None = None, until: str | None = None,
             kind: str | None = None, person: str | None = None):
    p = find.plan(q)
    if db in find.DATABASES:          # the UI's per-tab narrowing
        p["databases"] = [db]
        p["primary"] = db
    for key, val in (("since", since), ("until", until),
                     ("person", person)):
        if val:
            p["filters"][key] = val
    if kind:
        p["filters"]["kind"] = [k for k in kind.split(",") if k]
    if any((since, until, kind, person)):
        p["why"] = find._why(p)       # the chip must show what ran
    out = find.run(p, limit=max(1, min(limit, 100)))
    for g in out["groups"].values():
        g.pop("hits", None)           # engine-native payload; server-side
    return out


@app.post("/api/find/ask")
def api_find_ask(body: AskBody):
    q = body.question.strip()
    if not q:
        raise HTTPException(400, "empty question")
    # One answer engine for every entry point. Clients follow the returned
    # chat session; the deterministic /api/find endpoint never spends a model.
    try:
        return {"session": virachat.send(q), "sessions": virachat.summary_rows(),
                "follow": "/api/vira/chat", "status": "accepted"}
    except virachat.Busy as e:
        raise HTTPException(409, str(e))


class OmniRouteBody(BaseModel):
    text: str


@app.post("/api/omni/route")
def api_omni_route(body: OmniRouteBody):
    """The dictation door's rung 2 - one model call classifying
    unprefixed palette prose into a validated route (omniroute.route).
    A null route is a HELD answer, never an error: the palette keeps
    its deterministic rows."""
    from . import omniroute
    return {"route": omniroute.route(body.text)}


@app.get("/api/find/status")
def api_find_status():
    """One header for four corpora — what is indexed, and what is not."""
    def safe(fn):
        try:
            return fn()
        except Exception as e:      # noqa: BLE001 — a dormant corpus is
            return {"error": str(e)[:120]}      # a state, not a failure

    return {"media": safe(mediaindex.status), "notes": safe(vault.status),
            "people": safe(crmindex.status),
            # remembered: the exact count is a full scan of the index
            "messages": safe(textindex.remembered_status)}


class FindChatReq(BaseModel):
    question: str
    session_id: str | None = None


@app.get("/api/find/chat")
def api_find_chat():
    """The locally persisted vault conversation, if one has started."""
    return {"session": brainchat.current()}


@app.post("/api/find/chat/new")
def api_find_chat_new():
    return {"session": brainchat.new()}


@app.post("/api/find/chat")
def api_find_chat_ask(body: FindChatReq):
    q = body.question.strip()
    if not q:
        raise HTTPException(400, "empty question")
    try:
        return {"session": brainchat.ask(q, body.session_id)}
    except brainchat.Conflict as e:
        raise HTTPException(409, str(e))
    except Exception as e:  # noqa: BLE001 — surface configured-model failures
        raise HTTPException(502, str(e)[:400])


# ---- Chat with Vira: the conversation over everything (virachat.py) ----

class ViraChatReq(BaseModel):
    question: str
    session_id: str | None = None
    mode: str | None = None
    sources: list[str] | None = None
    origin: str | None = None


class ViraChatSwitchReq(BaseModel):
    session_id: str


@app.get("/api/vira/chat")
def api_vira_chat(session_id: str | None = None, before: int | None = None,
                  limit: int = 30):
    """The active chat (with live progress for a pending turn) plus the
    picker's list of every saved chat."""
    return {"session": virachat.current(session_id, before, limit),
            "sessions": virachat.summary_rows()}


@app.post("/api/vira/chat/new")
def api_vira_chat_new():
    return {"session": virachat.new(), "sessions": virachat.summary_rows()}


@app.post("/api/vira/chat/switch")
def api_vira_chat_switch(body: ViraChatSwitchReq):
    try:
        return {"session": virachat.switch(body.session_id),
                "sessions": virachat.summary_rows()}
    except KeyError:
        raise HTTPException(404, "no such chat")


@app.post("/api/vira/chat")
def api_vira_chat_send(body: ViraChatReq):
    q = body.question.strip()
    if not q:
        raise HTTPException(400, "empty message")
    try:
        return {"session": virachat.send(q, body.session_id, mode=body.mode,
                                         sources=body.sources, origin=body.origin),
                "sessions": virachat.summary_rows()}
    except virachat.Busy as e:
        raise HTTPException(409, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


class ViraChatControlReq(BaseModel):
    action: str
    text: str = ""


@app.post("/api/vira/chat/{sid}/control")
def api_vira_chat_control(sid: str, body: ViraChatControlReq):
    try:
        return {"session": virachat.control(sid, body.action, body.text)}
    except KeyError:
        raise HTTPException(404, "no such chat")
    except virachat.Busy as e:
        raise HTTPException(409, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/vira/chat/{sid}/visible/{turn_id}")
def api_vira_chat_visible(sid: str, turn_id: str, stage: str = "answer"):
    try:
        virachat.visible(sid, turn_id, stage)
        return {"ok": True}
    except KeyError:
        raise HTTPException(404, "no such turn")
    except ValueError as e:
        raise HTTPException(400, str(e))


@contextmanager
def _answer_scope(session_id=None):
    from . import answer_runtime, retrieval
    sources = []
    if session_id:
        saved = (virachat._load().get("sessions") or {}).get(session_id)
        if not saved:
            raise HTTPException(404, "no such chat")
        sources = saved.get("sources") or []
    with answer_runtime.scope({"evidence_scope": {"sources": sources}}), retrieval.source_scope(sources):
        yield


@app.get("/api/answer/sources")
def api_answer_sources(session_id: str | None = None):
    from . import answer_sources
    with _answer_scope(session_id):
        return answer_sources.enumerate_sources(for_model=True)


@app.get("/api/answer/evaluation")
def api_answer_evaluation():
    from . import answer_eval_guard
    return answer_eval_guard.status()


class AnswerSourceReadReq(BaseModel):
    source: str
    start: int = 0
    length: int = 12000
    version: str | None = None


@app.post("/api/answer/read")
def api_answer_read(body: AnswerSourceReadReq, session_id: str | None = None):
    from . import answer_sources
    try:
        with _answer_scope(session_id):
            return answer_sources.read_source(body.source, start=body.start,
                                              length=body.length, version=body.version,
                                              for_model=True)
    except (ValueError, KeyError, PermissionError, FileNotFoundError):
        raise HTTPException(404, "source unavailable within the model's permitted scope")


class AnswerSourceSearchReq(BaseModel):
    source: str
    query: str
    version: str | None = None
    start: int = 0
    limit: int = 10


@app.post("/api/answer/search")
def api_answer_search(body: AnswerSourceSearchReq, session_id: str | None = None):
    from . import answer_sources
    try:
        with _answer_scope(session_id):
            return answer_sources.search_source(body.source, body.query, version=body.version,
                                                 start=body.start, limit=body.limit, for_model=True)
    except (ValueError, KeyError, PermissionError, FileNotFoundError):
        raise HTTPException(404, "source unavailable within the model's permitted scope")


@app.get("/api/answer/evidence/{handle}")
def api_answer_evidence(handle: str, session_id: str | None = None):
    from . import answer_sources
    try:
        with _answer_scope(session_id):
            return answer_sources.evidence(handle, for_model=True)
    except (ValueError, KeyError, PermissionError, FileNotFoundError):
        raise HTTPException(404, "evidence unavailable within the model's permitted scope")


@app.get("/api/search/faces")
def api_search_faces():
    """People with named faces in the index (search-by-face targets)."""
    counts = msearch.face_people()
    c = crm._load()["by_id"]
    return {"people": sorted(
        ({"id": pid, "name": c[pid]["name"], "photos": n}
         for pid, n in counts.items() if pid in c),
        key=lambda x: -x["photos"])}


class TagFaceBody(BaseModel):
    face_id: int
    person_id: str


@app.post("/api/search/tag-face")
def api_tag_face(body: TagFaceBody):
    if not crm._load()["by_id"].get(body.person_id):
        raise HTTPException(404, "unknown person")
    n = mediaindex.tag_face(body.face_id, body.person_id)
    msearch.invalidate()
    return {"rematched": n}


# Both byte routes answer HEAD as well as GET. FastAPI's @app.get registers
# GET alone (Starlette's own Route would add HEAD; APIRoute does not), so a
# `curl -I` on a thumbnail returned 404 while GET served the file — and a
# dispatched session probing the URL that way concluded the thumbnail did
# not exist and fell back to printing a filesystem path (2026-09-01).
@app.api_route("/api/media/thumb/{att_id}", methods=["GET", "HEAD"])
def api_media_thumb(att_id: int):
    p = media.thumbnail(att_id)
    if not p:
        raise HTTPException(404, "no thumbnail")
    return FileResponse(p, media_type="image/jpeg",
                        headers={"cache-control": "max-age=86400"})


@app.api_route("/api/media/file/{att_id}", methods=["GET", "HEAD"])
def api_media_file(att_id: int):
    p, mime, name = media.preview_file(att_id)
    if not p:
        raise HTTPException(404, "attachment not on disk")
    return FileResponse(p, media_type=mime, filename=name,
                        content_disposition_type="inline")


@app.get("/api/media/context/{att_id}")
def api_media_context(att_id: int, pid: str,
                      before_rowid: int | None = None,
                      after_rowid: int | None = None,
                      ids: str | None = None):
    # ids-scoped (group) windows don't need a resolvable person — search
    # results open group items with a chat id and no 1:1 owner
    person = crm._load()["by_id"].get(pid)
    if not person and not ids:
        raise HTTPException(404, "unknown person")
    res = media.thread_window(pid, att_id,
                              before_rowid=before_rowid,
                              after_rowid=after_rowid,
                              chat_ids=_parse_chat_ids(ids) if ids else None)
    if not res:
        raise HTTPException(404, "attachment not in this conversation")
    res["person"] = {"id": pid,
                     "name": person["name"] if person else "Group",
                     "has_photo": bool(person)
                     and photos.photo_path(pid) is not None}
    return res


@app.get("/api/favicon")
def api_favicon(domain: str):
    p = media.favicon(domain)
    if not p:
        raise HTTPException(404, "no favicon")
    mt = "image/png" if p.suffix == ".png" else "image/x-icon"
    return FileResponse(p, media_type=mt,
                        headers={"cache-control": "max-age=604800"})


# ---------- feed ----------

@app.get("/api/feed")
def api_feed(limit: int = 50):
    if settings.fixture_mode():
        items = fixtures.feed_items(limit)
        feedstate.annotate(items)
        return {"items": items, "watcher_ok": True, "mail": mail_watcher.status,
                "whatsapp": whatsapp_watcher.status}
    items = watcher.snapshot(limit)
    for it in items:  # photo cache builds in the background; check at read time
        it["photo_v"] = photos.version(it["person_id"]) if it["person_id"] else ""
        it["has_photo"] = bool(it["photo_v"])
    feedstate.annotate(items)
    return {"items": items, "watcher_ok": getattr(watcher, "ok", False),
            "mail": mail_watcher.status,
            "whatsapp": whatsapp_watcher.status}


class FeedStateReq(BaseModel):
    rowid: str | int
    read: bool | None = None
    hidden: bool | None = None


@app.post("/api/feed/state")
def api_feed_state(req: FeedStateReq):
    return feedstate.set_state(req.rowid, req.read, req.hidden)


class ReadAllReq(BaseModel):
    rowids: list[str | int]


@app.post("/api/feed/read-all")
def api_feed_read_all(req: ReadAllReq):
    return feedstate.read_all(req.rowids)


@app.get("/api/assistant")
def api_assistant():
    if settings.fixture_mode() or settings.sandboxed():
        snap = executive.status()
    else:
        with watcher.lock:
            source_items = list(watcher.feed)
        snap = executive.status(source_items=source_items)
    # A Response, not a dict (the api_ingestfeed rule): this is the largest
    # answer a page polls, and FastAPI would walk and serialize a plain dict
    # on the event loop, holding up every other request while it did.
    return JSONResponse(executive.for_screen(snap))


@app.get("/assistant")
def assistant_page():
    return FileResponse(ROOT / "static" / "assistant-page.html", media_type="text/html")


@app.get("/api/assistant/calendars")
def api_assistant_calendars(refresh: bool = False):
    from . import calendarplan
    return calendarplan.destinations(refresh=refresh)


@app.get("/api/assistant/settings")
def api_assistant_settings():
    """What the calendar card in Config shows, without the reminder and
    draft lists that /api/assistant carries."""
    return executive.settings_view()


@app.post("/api/assistant/config")
def api_assistant_config(req: dict):
    try:
        return executive.save_config(req)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


class AssistantReminderReq(BaseModel):
    action: str
    hours: int = 24
    due: str | None = None


@app.post("/api/assistant/reminders/{rid}")
def api_assistant_reminder(rid: str, req: AssistantReminderReq):
    try:
        return executive.reminder_action(rid, req.action, req.hours, req.due)
    except (KeyError, LookupError):
        raise HTTPException(404, "Reminder is no longer open")
    except ValueError as exc:
        raise HTTPException(400, str(exc))


class AssistantCalendarReq(BaseModel):
    action: str


@app.post("/api/assistant/calendar/{draft_id}")
def api_assistant_calendar(draft_id: str, req: AssistantCalendarReq):
    from . import calendarplan
    try:
        if req.action == "create":
            return calendarplan.create_owner_event(draft_id, automatic=False)
        if req.action == "dismiss":
            return calendarplan.dismiss(draft_id)
        raise ValueError("action must be create or dismiss")
    except KeyError:
        raise HTTPException(404, "Calendar draft not found")
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/coverage")
def api_coverage():
    """The Childcare window: routine, open gaps, the coming days' pickups."""
    from . import coverage
    try:
        return coverage.status()
    except ValueError as exc:
        raise HTTPException(500, str(exc))


@app.put("/api/coverage/routine")
def api_coverage_routine(req: dict):
    from . import coverage
    try:
        coverage.save_routine(req)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return coverage.status()


@app.post("/api/coverage/check")
def api_coverage_check():
    """Read the school calendars and settle open gaps now, rather than on
    the assistant's next pass. A manual act, so any instance may run it."""
    from . import coverage
    if not coverage.enabled():
        raise HTTPException(409, "Turn on coverage watching in Config > Assistant first.")
    result = coverage.tick()
    return dict(coverage.status(), result=result)


class CoverageAnswerReq(BaseModel):
    taker: str


@app.post("/api/coverage/gaps/{gap_id}")
def api_coverage_answer(gap_id: str, req: CoverageAnswerReq):
    from . import coverage
    try:
        return coverage.answer(gap_id, req.taker)
    except KeyError:
        raise HTTPException(404, "Coverage gap not found")
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/calls")
def api_calls():
    """Call follow-ups: whether the call history reads, and the open and
    recent after-call cards."""
    from . import callloops
    return callloops.status()


@app.post("/api/calls/check")
def api_calls_check():
    """Run one after-call pass now instead of waiting for the next minute."""
    from . import callloops
    if not callloops.enabled():
        raise HTTPException(409, "Turn on call follow-ups in Config > Assistant first.")
    return dict(callloops.status(), result=callloops.tick())


class CallLoopCloseReq(BaseModel):
    index: int


@app.post("/api/calls/asks/{ask_id}/close")
def api_calls_close(ask_id: str, req: CallLoopCloseReq):
    """A loop on an after-call card was covered: close it on the person."""
    from . import callloops
    try:
        return callloops.close_loop(ask_id, req.index)
    except KeyError as exc:
        raise HTTPException(404, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))


class CallLoopAddReq(BaseModel):
    what: str
    owed_by: str = "me"


@app.post("/api/calls/asks/{ask_id}/add")
def api_calls_add(ask_id: str, req: CallLoopAddReq):
    """Something new was agreed on the call: add it as an open loop."""
    from . import callloops
    try:
        return callloops.add_loop(ask_id, req.what, req.owed_by)
    except KeyError as exc:
        raise HTTPException(404, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/moments")
def api_moments(date: str | None = None):
    """The Moments window: the setup, and each recent day's family moments
    with their ranked shots and the people who would want them."""
    from . import moments
    try:
        day = datetime.fromisoformat(date).date() if date else None
        return moments.status(day)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.put("/api/moments/setup")
def api_moments_setup(req: dict):
    from . import moments
    try:
        moments.save_setup(req)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return moments.status()


class MomentAddReq(BaseModel):
    title: str
    date: str


@app.post("/api/moments")
def api_moments_add(req: MomentAddReq):
    from . import moments
    try:
        moments.add_moment(req.title, req.date)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return moments.status(datetime.fromisoformat(req.date).date())


class MomentRecipientReq(BaseModel):
    date: str
    key: str
    text: str | None = None
    picks: list[int] | None = None
    skipped: bool | None = None


@app.put("/api/moments/{moment_id}/recipient")
def api_moments_recipient(moment_id: str, req: MomentRecipientReq):
    from . import moments
    try:
        return moments.update_recipient(moment_id, req.date, req.key, text=req.text,
                                        picks=req.picks, skipped=req.skipped)
    except KeyError:
        raise HTTPException(404, "That moment or person is not here any more")
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/moments/{moment_id}/send")
def api_moments_send(moment_id: str, req: MomentRecipientReq):
    """Send one person their message and picked shots through Messages."""
    from . import moments
    try:
        return moments.send(moment_id, req.date, req.key, text=req.text, picks=req.picks)
    except KeyError:
        raise HTTPException(404, "That moment or person is not here any more")
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:  # noqa: BLE001 — surface Messages/permission errors
        raise HTTPException(502, str(exc)[:500])


class MomentDismissReq(BaseModel):
    date: str
    restore: bool = False


@app.post("/api/moments/{moment_id}/dismiss")
def api_moments_dismiss(moment_id: str, req: MomentDismissReq):
    from . import moments
    try:
        return moments.dismiss(moment_id, req.date, restore=req.restore)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/assistant/calendar/{draft_id}.ics")
def api_assistant_calendar_ics(draft_id: str):
    from . import calendarplan
    try:
        body = calendarplan.ics(draft_id)
    except KeyError:
        raise HTTPException(404, "Calendar draft not found")
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return Response(body, media_type="text/calendar", headers={
        "Content-Disposition": 'attachment; filename="calendar-draft.ics"'})


@app.get("/api/brief")
def api_brief():
    try:
        return brief.compose(watcher.snapshot(200))
    except Exception as e:  # noqa: BLE001 — surface the failure to the UI
        raise HTTPException(502, str(e)[:400])


@app.post("/api/brief/narrative")
def api_brief_narrative(force: bool = False):
    try:
        return brief.generate_narrative(watcher.snapshot(200), force=force)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, str(e)[:400])


@app.get("/api/review")
def api_review():
    """The needs-review picker's payload: every decision waiting on the
    owner, from every registered source. Never 502s on one bad source —
    reviewqueue.items() names the failure in `errors` and serves the rest."""
    return reviewqueue.items()


@app.get("/api/review/context")
def api_review_context(id: str):
    """Full source context for one exact decision card. Read lazily so the
    overview remains fast and source documents are never silently clipped."""
    try:
        return reviewqueue.context(id)
    except KeyError as e:
        raise HTTPException(404, str(e))
    except OSError as e:
        raise HTTPException(502, str(e)[:400])


class ReviewActReq(BaseModel):
    id: str
    action: str            # "approve" | "drop"


@app.post("/api/review/act")
def api_review_act(req: ReviewActReq):
    """Rule on one queued item. The lessons source shells out to lessons.py,
    which owns LESSONS.md — Vira never writes that ledger itself."""
    try:
        return reviewqueue.act(req.id, req.action)
    except KeyError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))
    except Exception as e:  # noqa: BLE001 — subprocess/store failure detail
        raise HTTPException(502, str(e)[:400])


class BriefLoopReq(BaseModel):
    person_id: str
    what: str
    action: str            # "close" | "edit"
    new_what: str | None = None


@app.post("/api/brief/loop")
def api_brief_loop(req: BriefLoopReq):
    """Targeted loop action straight from a brief (or profile) row — no
    whole-array PUT, no opening the person page."""
    try:
        loop = crm.update_loop(req.person_id, req.what, req.action,
                               req.new_what)
    except KeyError:
        raise HTTPException(404, "unknown person")
    except crm.ProfileCorruptError as e:
        raise HTTPException(409, str(e))
    except LookupError as e:
        raise HTTPException(409, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"loop": loop}


class BriefDismissReq(BaseModel):
    key: str
    restore: bool = False


@app.post("/api/brief/dismiss")
def api_brief_dismiss(req: BriefDismissReq):
    try:
        if req.restore:
            briefstate.restore(req.key)
        else:
            briefstate.dismiss(req.key)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"ok": True}


@app.get("/api/appointments")
def api_appointments(include_closed: bool = False):
    """Appointments found in reminder texts and mail (server/appointments.py)."""
    from . import appointments
    status = appointments.refresh(watcher.snapshot(200))
    return {"items": appointments.upcoming(include_closed=include_closed), "status": status}


@app.post("/api/appointments/{appt_id}/dismiss")
def api_appointment_dismiss(appt_id: str):
    """Not an appointment: drop it from the brief and withdraw its unwritten entry."""
    from . import appointments
    try:
        return appointments.dismiss(appt_id)
    except ValueError as e:
        raise HTTPException(404, str(e))


class EventPrepReq(BaseModel):
    event_key: str
    end: str               # the event's last day, so state prunes after it
    action: str            # "check" | "uncheck" | "add" | "remove" | "dismiss" | "restore"
    item_id: str | None = None
    text: str | None = None


@app.get("/api/brief/events")
def api_brief_events():
    """The brief's event prep section on its own, for a refresh after a tick."""
    return brief._event_prep(fixture=settings.fixture_mode())


@app.post("/api/brief/events")
def api_brief_events_act(req: EventPrepReq):
    """Owner checklist state for one event. Ticking a loop item records it on
    the checklist only; the source loop stays owned by the CRM."""
    from . import eventprep
    try:
        if req.action in ("check", "uncheck"):
            return {"event": eventprep.set_checked(
                req.event_key, req.end, req.item_id or "", req.action == "check")}
        if req.action == "add":
            return {"item": eventprep.add_item(req.event_key, req.end, req.text)}
        if req.action == "remove":
            return {"event": eventprep.remove_item(
                req.event_key, req.end, req.item_id or "")}
        if req.action in ("dismiss", "restore"):
            return {"event": eventprep.dismiss(
                req.event_key, req.end, restore=req.action == "restore")}
    except KeyError:
        raise HTTPException(404, "unknown checklist item")
    except ValueError as e:
        raise HTTPException(422, str(e))
    raise HTTPException(422, "unknown action")


# ---------- admin inbox (server/admininbox.py: chores from businesses and
# automated senders, kept out of the people lists) ----------

@app.get("/api/brief/admin")
def api_brief_admin(hidden: bool = False):
    try:
        return admininbox.collect(watcher.snapshot(200), include_hidden=hidden)
    except Exception as e:  # noqa: BLE001 — surface the failure to the UI
        raise HTTPException(502, str(e)[:400])


@app.post("/api/brief/admin/extract")
def api_brief_admin_extract():
    try:
        return admininbox.extract(watcher.snapshot(200))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, str(e)[:400])


class AdminMarkReq(BaseModel):
    key: str
    restore: bool = False


@app.post("/api/brief/admin/mark")
def api_brief_admin_mark(req: AdminMarkReq):
    try:
        admininbox.mark(req.key, restore=req.restore)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"ok": True}


# ---------- module front doors (server/frontdoor.py: the path from a
# dormant module to a live one — what a module IS, a demo clip, and the
# interview that sets it up, dispatched as a live session) ----------

@app.get("/api/frontdoor")
def api_frontdoor():
    return frontdoor.state()


class ResumeReq(BaseModel):
    filename: str | None = ""
    content_b64: str


@app.post("/api/frontdoor/resume")
def api_frontdoor_resume(req: ResumeReq):
    """Stage an uploaded resume for the Applications interview."""
    try:
        return frontdoor.stage_resume(req.filename, req.content_b64)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except OSError as e:
        raise HTTPException(500, f"could not save the file: {e}")


class FrontDoorSetupReq(BaseModel):
    answers: dict | None = None
    model: str | None = None


@app.post("/api/frontdoor/{module_id}/setup")
def api_frontdoor_setup(module_id: str, req: FrontDoorSetupReq):
    """Dispatch a module's setup as a live agent session. The session
    reports through the normal job panel, and the front door polls its
    own probe — a module goes live because its data landed, never
    because a run said so."""
    if module_id not in frontdoor.BY_ID:
        raise HTTPException(404, "unknown module")
    try:
        prompt, derived = frontdoor.setup_prompt(module_id, req.answers or {})
    except ValueError as e:
        raise HTTPException(400, str(e))
    try:
        jid = jobs.launch(prompt, str(ROOT), None, req.model,
                          subject=f"Set up the {module_id} module",
                          kind_label="Module setup",
                          about=("The front-door interview for the "
                                 f"{module_id} module: collect what setup "
                                 "needs and configure it through the "
                                 "validated setup tool."))
    except ValueError as e:
        raise HTTPException(429, str(e))
    frontdoor.record_run(module_id, jid, req.answers or {})
    return {"job_id": jid, **derived}


@app.post("/api/frontdoor/{module_id}/setup-prompt")
def api_frontdoor_setup_prompt(module_id: str, req: FrontDoorSetupReq):
    """The composed prompt without launching anything — for copying into
    a separate session. No job, no state write."""
    if module_id not in frontdoor.BY_ID:
        raise HTTPException(404, "unknown module")
    try:
        prompt, derived = frontdoor.setup_prompt(module_id, req.answers or {})
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"prompt": prompt, "cwd": str(ROOT), **derived}


class DismissReq(BaseModel):
    undo: bool = False


@app.post("/api/frontdoor/{module_id}/dismiss")
def api_frontdoor_dismiss(module_id: str, req: DismissReq):
    if module_id not in frontdoor.BY_ID:
        raise HTTPException(404, "unknown module")
    return {"dismissed": frontdoor.dismiss(module_id, req.undo)}


@app.get("/api/reading/pages")
def api_reading_pages():
    """Personal reading-room pages on disk, with what a Reader card needs:
    subtitle, item count, built date (all best-effort)."""
    pages = reading.page_details()
    try:
        by_room = {row.get("room"): row for row in research.catalog()
                   if row.get("status") == "ready" and row.get("room")}
        for page in pages:
            graph = by_room.get(page.get("name"))
            if graph:
                page["research"] = {
                    "slug": graph["id"],
                    "name": graph["name"],
                    "company": graph["company"],
                }
    except Exception:  # noqa: BLE001 -- Reader remains useful without a graph
        pass
    return {"pages": pages}


@app.get("/api/research")
def api_research_catalog():
    """Available canonical research graphs; no database body is loaded."""
    return {"projects": research.catalog()}


class ResearchTopicReq(BaseModel):
    question: str
    destination: str = ""
    every_hours: float = 168


class ResearchRefreshReq(BaseModel):
    every_hours: float


@app.get("/api/research/destinations")
def api_research_destinations():
    return {"destinations": [{"id": s["id"], "name": s["name"]}
            for s in vault.source_specs() if s.get("write_enabled") and
            s.get("model_exposure") and s["root"].is_dir()]}


@app.post("/api/research/topics")
def api_research_create(req: ResearchTopicReq):
    from . import researchtopics
    try:
        return researchtopics.create(req.question, req.destination, req.every_hours)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/research/topics/{topic_id}")
def api_research_topic(topic_id: str):
    from . import researchtopics
    topic = researchtopics.get(topic_id)
    if topic is None:
        raise HTTPException(404, "no such research topic")
    return topic


@app.post("/api/research/topics/{topic_id}/update")
def api_research_topic_update(topic_id: str):
    from . import researchtopics
    try:
        return researchtopics.launch(topic_id)
    except KeyError as exc:
        raise HTTPException(404, "no such research topic") from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.put("/api/research/topics/{topic_id}/refresh")
def api_research_topic_refresh(topic_id: str, req: ResearchRefreshReq):
    from . import researchtopics
    try:
        return researchtopics.configure_refresh(topic_id, req.every_hours)
    except KeyError as exc:
        raise HTTPException(404, "no such research topic") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/research/topics/{topic_id}/cancel")
def api_research_topic_cancel(topic_id: str):
    from . import researchtopics
    topic = researchtopics.get(topic_id)
    if topic is None:
        raise HTTPException(404, "no such research topic")
    if topic.get("run_id"):
        circuits.cancel_run(topic["run_id"])
    return {"status": "canceled"}


@app.get("/api/research/{graph_id}/claims/{claim_id}")
def api_research_claim(graph_id: str, claim_id: str):
    try:
        detail = research.claim_detail(claim_id, graph_id=graph_id)
    except research.ResearchGraphError as exc:
        raise HTTPException(404, str(exc)) from exc
    if detail is None:
        raise HTTPException(404, "no such research claim")
    return detail


@app.get("/api/research/{graph_id}/sources/{source_id}")
def api_research_source(graph_id: str, source_id: str):
    try:
        detail = research.source_detail(source_id, graph_id=graph_id)
    except research.ResearchGraphError as exc:
        raise HTTPException(404, str(exc)) from exc
    if detail is None:
        raise HTTPException(404, "no such research source")
    return detail


@app.get("/api/research/{graph_id}")
def api_research_overview(graph_id: str):
    try:
        return research.overview(graph_id)
    except research.ResearchGraphError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.get("/api/reading/rooms/{name}")
def api_reading_room(name: str):
    """A native room's full store — meta + items — for the Reader's in-app
    renderer."""
    room = readingroom.load_room(name)
    if room is None:
        raise HTTPException(404, "no such reading room")
    # where each item's note actually is — DERIVED here rather than stored on
    # the item, so a renamed or deleted note can never leave a stale pointer
    try:
        roomvault.resolve(name, room.get("items") or [])
    except Exception:                                   # noqa: BLE001
        pass                                            # a room is worth more than its links
    return {"room": room}


class RoomLinkReq(BaseModel):
    item_id: str
    path: str = ""


class RoomDestinationReq(BaseModel):
    destination: str


@app.post("/api/reading/rooms/{name}/destination")
def api_reading_room_destination(name: str, req: RoomDestinationReq):
    from . import fullingest
    try:
        return fullingest.set_destination(name, req.destination)
    except fullingest.StageError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/reading/rooms/{name}/ingest")
def api_reading_room_ingest(name: str, req: RoomDestinationReq):
    from . import fullingest
    try:
        destination = fullingest.set_destination(name, req.destination)
        hub = roomvault.ingest(name, destination=destination["source_id"])
        fullingest.sync(name, destination=destination["source_id"])
        return {**destination, "hub": hub, "staging": "started"}
    except (fullingest.StageError, roomvault.IngestError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/reading/rooms/{name}/link")
def api_reading_room_link(name: str, req: RoomLinkReq):
    """Attach a vault note to an item by hand — for a note the derivation
    cannot see because nothing wrote `room_item_id` into it. Empty path
    clears the override and falls back to whatever is derivable."""
    if not req.item_id.strip():
        raise HTTPException(400, "item_id required")
    path = req.path.strip()
    if path:
        # note_text is the validator: it carries the engine's own containment
        # check, so a path outside the vault is refused rather than stored
        try:
            vault.note_text(path)
        except Exception:                               # noqa: BLE001
            raise HTTPException(404, f"no such note: {path}")
    roomvault.set_link(name, req.item_id.strip(), path)
    return {"ok": True, "path": path}


@app.get("/reading/{slug}.html")
def reading_room_page(slug: str):
    """A room's standalone page. Native rooms render on demand from the
    store (the shareable EXPORT — never the source of truth); a legacy page
    still on disk is served as the file it is."""
    room_html = None
    try:
        room_html = readingroom.export_html(slug)
    except (KeyError, ValueError):
        pass
    if room_html is not None:
        return HTMLResponse(room_html,
                            headers={"Cache-Control": "no-cache"})
    if reading.NAME_RE.match(slug):
        p = ROOT / "static" / "reading" / f"{slug}.html"
        if p.is_file():
            return FileResponse(p, media_type="text/html")
    raise HTTPException(404, "no such reading room")


class RoomDefinitionReq(BaseModel):
    subject: str = ""
    why: str = ""
    # people accepts the legacy comma string OR the pill list
    # [{name, ref, qualifier}]; clean_definition normalizes either.
    people: str | list = ""
    sources: list = []            # [{label, feed, kind}]
    watch: list = []              # standing-watch strings
    modes: list = []
    depth: str = ""
    notes: str = ""
    title: str | None = None      # None = keep; the room must stay nameable
    subtitle: str | None = None


@app.put("/api/reading/rooms/{name}/definition")
def api_reading_room_definition(name: str, req: RoomDefinitionReq):
    """Save a room's definition — the owner-visible spec of what it tracks
    and why — plus, when sent, the title and the line under it. Refreshes
    follow the definition; forking starts from it."""
    try:
        out = {"definition": readingroom.set_definition(
            name, req.dict(exclude={"title", "subtitle"}))}
        if req.title is not None or req.subtitle is not None:
            out["meta"] = readingroom.set_meta(name, req.title, req.subtitle)
        return out
    except KeyError:
        raise HTTPException(404, "no such reading room")
    except readingroom.BuildError as e:
        raise HTTPException(422, str(e))


class VaultPersonReq(BaseModel):
    name: str
    qualifier: str = ""
    destination: str = ""


@app.get("/api/vault/people")
def api_vault_people(q: str = ""):
    """Typeahead over the vault's type:person pages — the grounding layer
    for a room's people pills. Names only, never page bodies."""
    from . import vaultpeople
    return {"people": vaultpeople.search(q)}


@app.post("/api/vault/people")
def api_vault_people_create(req: VaultPersonReq):
    """Mint a stub person page for a name the index cannot resolve —
    curating a room grows the people graph as a side effect."""
    from . import vaultpeople
    try:
        return vaultpeople.create_stub(req.name, req.qualifier, destination=req.destination)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except FileExistsError as e:
        raise HTTPException(409, str(e))
    except (ValueError, FileNotFoundError) as e:
        raise HTTPException(400, str(e))


class SourceResolveReq(BaseModel):
    text: str


@app.post("/api/reading/source-resolve")
def api_reading_source_resolve(req: SourceResolveReq):
    """What the owner typed -> an enumerable feed pill, resolved once at
    save time (a @handle costs one page fetch here, never again)."""
    try:
        return readingroom.resolve_source(req.text)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:                              # noqa: BLE001
        raise HTTPException(502, f"could not reach that source: {e}")


@app.get("/api/reading/rooms/{name}/update-prompt")
def api_reading_room_update_prompt(name: str):
    """The refresh prompt for pasting into another session — no job launched."""
    try:
        return {"prompt": readingroom.update_prompt(name), "cwd": str(ROOT)}
    except (KeyError, ValueError):
        raise HTTPException(404, "no such reading room")


@app.post("/api/reading/rooms/{name}/update")
def api_reading_room_update(name: str):
    """Dispatch a session that re-researches the room's subject and rebuilds
    the same slug — item ids are URL-stable, so vault links survive. This is
    what makes a room a live tracker rather than a frozen sweep."""
    try:
        prompt = readingroom.update_prompt(name)
    except (KeyError, ValueError):
        raise HTTPException(404, "no such reading room")
    jid = jobs.launch(prompt, cwd=str(ROOT),
                      meta={"kind": "room-update", "room": name},
                      subject=f"Reading room {name}",
                      about=(f"Refresh the reading room '{name}': sweep its "
                             "feeds and the standing watch list since the "
                             "last refresh and merge the new items in."))
    return {"job_id": jid}


@app.get("/api/reading/list")
def api_reading_list():
    """Vira's Documents: every registered document, newest first. There is
    no read state (owner's call, 2026-11-04) - nothing is ever filed away as
    read, so every document stays available to read again.

    Tags and film metadata are joined HERE rather than stored on the entry:
    both are derived (a re-tag pass rewrites tags; recapturing a film changes
    its thumb), and a copy on the row would be a copy that goes stale. Same
    reason roomvault.resolve annotates at this layer. The Work log's facts
    (what each retro is, which session wrote a dossier) and the subjects join
    here for the same reason."""
    docs = docthumbs.annotate(doctags.annotate(
        worklog.annotate(readinglist.library())))
    readersubjects.annotate(docs)
    films = {f["url"]: f for f in walkthroughs.films()}

    def join(rows):
        for r in rows:
            f = films.get(r.get("locator"))
            if f:
                r["film"] = {"thumb": f["thumb"], "motion": f["motion"],
                             "project": f["project"], "subject": f["subject"],
                             "description": f["description"]}
        return rows

    return {"items": join(docs),
            "counts": readinglist.counts(),
            "vocab": doctags.vocabulary(docs),
            "tagging": doctags.status(docs),
            "subjects": readersubjects.subjects()}


def _reader_subject_items(sources=None):
    """What the subjects pass reads: the captures of the given sources (the
    routines that are on, when none is given) and the written documents.
    Retros and briefs are the Work log and take no subject."""
    feed = ingestfeed.feed(sources=sources, cover_only=True, stubs=False)
    docs = [d for d in readinglist.library()
            if d.get("section") == "dossiers"]
    return feed["items"] + docs


class ReaderSubjectsBody(BaseModel):
    subjects: list[str] = []


@app.get("/api/reading/subjects")
def api_reading_subjects():
    """The owner's short list of subjects, and how many items have been
    through the pass that assigns them."""
    return {**readersubjects.status(_reader_subject_items()),
            "default": list(readersubjects.DEFAULT_SUBJECTS)}


@app.post("/api/reading/subjects")
def api_reading_subjects_set(body: ReaderSubjectsBody):
    """Replace the list of subjects. An empty list goes back to the default.
    Items keep the subjects that are still on the list; the next pass reads
    them again against the new one."""
    try:
        readersubjects.set_subjects(body.subjects)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return api_reading_subjects()


@app.post("/api/reading/subjects/assign")
def api_reading_subjects_assign(batches: int = 1, sources: str = ""):
    """Give subjects to items that have none yet. Bounded: each call makes at
    most a few model calls, so the screen asks again until none is pending
    and the owner can stop it between calls."""
    want = [s.strip() for s in sources.split(",") if s.strip()] or None
    items = _reader_subject_items(want)
    out = readersubjects.refresh(items, batches=max(1, min(int(batches), 4)))
    return {**out, **readersubjects.status(items)}


@app.get("/api/reading/search")
def api_reading_search(q: str = "", limit: int = 80):
    """Documents whose TEXT matches, for the Reader's search box (which
    matches titles itself). Addresses come back in the Reader's own form, so
    the screen finds each hit's row."""
    with admission.cpu("readersearch"):
        return readersearch.search(q, limit=limit)


@app.get("/api/reading/count")
def api_reading_count():
    """How many documents the Reader holds: all a page needs at startup to
    decide whether the Reader has anything to open."""
    return readinglist.counts()


@app.post("/api/reading/list/tag")
def api_reading_list_tag(batches: int = 1):
    """Tag pending documents. Bounded — a click can never become an unbounded
    spend, the /api/ideas/reindex rule."""
    return doctags.refresh(batches)


@app.post("/api/reading/list/backfill")
def api_reading_list_backfill():
    """Register everything already on disk. Idempotent."""
    return readinglist.backfill()


@app.delete("/api/reading/list/{item_id}")
def api_reading_list_forget(item_id: str):
    """Drop the pointer. The document itself is never touched."""
    try:
        readinglist.forget(item_id)
    except KeyError:
        raise HTTPException(404, "no such reading-list entry")
    return {"ok": True}


@app.get("/api/reading/file/{item_id}")
def api_reading_file(item_id: str):
    """Serve a document that lives in a connected folder (locator_kind
    `file`), which is the one source outside static/ with no URL of its own.

    The path is never taken from the request. It comes from the entry, and
    readinglist.source_path re-checks containment against the CURRENT
    `reader_sources` on every call, so disconnecting a folder stops this route
    serving out of it without any other cleanup."""
    it = readinglist.get(item_id)
    if not it or it.get("locator_kind") != "file":
        raise HTTPException(404, "no such document")
    p = readinglist.source_path(it)
    if not p or not p.is_file():
        raise HTTPException(404, "that document is no longer where it was saved")
    kind = "text/html" if p.suffix.lower() in (".html", ".htm") else "text/plain"
    return FileResponse(p, media_type=f"{kind}; charset=utf-8",
                        headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/reading/thumb/{item_id}")
def api_reading_thumb(item_id: str):
    """A document's rendered face (server/docthumbs.py). The id is validated
    against the rl_ scheme before it touches the filesystem."""
    p = docthumbs.by_id(item_id)
    if not p:
        raise HTTPException(404, "no thumbnail for that document")
    return FileResponse(p, media_type="image/png",
                        headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/ingestfeed")
def api_ingestfeed(sources: str = "", force: bool = False,
                   stubs: bool = True):
    """The Inflow — the nightly ingest as one shelf.

    `sources` is a comma-separated list of source ids; empty means the
    routines this shelf is for. The payload always reports EVERY source's
    count, including the ones that are off, so the UI can state what it is
    not showing rather than implying the shelf is everything. `stubs=0`
    leaves placeholder summaries out; their count is reported either way."""
    want = [s.strip() for s in sources.split(",") if s.strip()] or None
    with admission.cpu("ingestfeed"):
        # A Response, not a dict: with everything switched on this payload is
        # ~6,300 items / ~10MB, and FastAPI's jsonable_encoder deep-walks
        # every one of them before serializing — measured 9s per request
        # against 0.08s for a plain json.dumps of the same dict. The feed is
        # already plain JSON-safe types, so encode it directly.
        feed = ingestfeed.feed(sources=want, force=force,
                               cover_only=True, stubs=stubs)
        readersubjects.annotate(feed["items"])
        return JSONResponse(feed)


@app.get("/api/vault/asset")
def api_vault_asset(path: str):
    """One image out of the vault, by its vault-relative path.

    The 12,002 `![[wiki/assets/...]]` embeds in this vault all carry a full
    path and all resolve on disk, so no stem lookup is needed here — but the
    path arrives from the REQUEST, which is why `asset_path` re-checks
    containment against the resolved file rather than trusting the string."""
    p = vault.asset_path(path)
    if p is None:
        raise HTTPException(404, "no such file in the vault")
    return FileResponse(p, media_type=_guess_media(p),
                        headers={"X-Content-Type-Options": "nosniff",
                                 "Cache-Control": "private, max-age=86400"})


@app.get("/api/vault/thumb")
def api_vault_thumb(path: str):
    """A grid-sized copy of a vault image. Falls back to the original where
    no downscaler exists, so a tile always has a picture."""
    p = (ingestfeed.thumb_path(path) if vault.primary_path(path)
         else vault.asset_path(path))
    if p is None:
        raise HTTPException(404, "no such image in the vault")
    return FileResponse(p, media_type=_guess_media(p),
                        headers={"X-Content-Type-Options": "nosniff",
                                 "Cache-Control": "private, max-age=86400"})


def _guess_media(p: Path) -> str:
    return {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
            ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif",
            ".heic": "image/heic"}.get(p.suffix.lower(),
                                       "application/octet-stream")


class BriefNoteReq(BaseModel):
    text: str
    person_id: str | None = None
    context: str | None = None


@app.post("/api/brief/note")
def api_brief_note(req: BriefNoteReq):
    """Owner knowledge typed into the brief: saved to the journal instantly,
    integrated into the CRM by a background pass (see server/journal.py)."""
    try:
        entry = journal.add(req.text, req.person_id, context=req.context)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except KeyError:
        raise HTTPException(404, "unknown person")
    return {"entry": entry}


@app.get("/api/brief/journal/export")
def api_brief_journal_export():
    """Every unapplied instruction across the journal, encoded as one
    copy-paste prompt for a full-access Claude session."""
    return journal.export_prompt()


@app.get("/api/brief/journal")
def api_brief_journal(limit: int = 12):
    # the brief bar polls a just-saved note (default 12); the Journal window
    # asks for the full history — clamp to the store's retention ceiling.
    limit = max(1, min(limit, journal.MAX_ENTRIES))
    return {"entries": journal.recent(limit)}


class JournalResolveReq(BaseModel):
    entry_id: str
    instruction: str


@app.post("/api/brief/journal/resolve")
def api_brief_journal_resolve(req: JournalResolveReq):
    """Mark one 'needs a session' instruction done — it drops off the Queue
    lane and the export, staying on its journal entry as a completed record."""
    ok = journal.resolve_unapplied(req.entry_id, req.instruction)
    if not ok:
        raise HTTPException(404, "instruction not found or already resolved")
    return {"resolved": True}


@app.post("/api/brief/journal/resolve-all")
def api_brief_journal_resolve_all():
    """Clear every open 'needs a session' instruction at once."""
    return {"count": journal.resolve_all_unapplied()}


@app.get("/api/person/{pid}/groups")
def api_groups(pid: str):
    groups = imessage.groups_for_person(pid)
    counts = media.counts_for_chats(
        [cid for g in groups for cid in g["chat_ids"]])
    for g in groups:
        tot = {"photos": 0, "links": 0, "docs": 0}
        for cid in g["chat_ids"]:
            for k in tot:
                tot[k] += counts.get(cid, {}).get(k, 0)
        g["media"] = tot
    return {"groups": groups}


def _parse_chat_ids(ids: str):
    try:
        chat_ids = [int(x) for x in ids.split(",") if x.strip()]
    except ValueError:
        raise HTTPException(400, "ids must be comma-separated integers")
    if not chat_ids:
        raise HTTPException(400, "no chat ids")
    return chat_ids[:60]


@app.get("/api/group/media")
def api_group_media(ids: str):
    return media.media_for_chats(_parse_chat_ids(ids))


@app.get("/api/group/thread")
def api_group_thread(ids: str, limit: int = 60, before: int | None = None):
    try:
        chat_ids = [int(x) for x in ids.split(",") if x.strip()]
    except ValueError:
        raise HTTPException(400, "ids must be comma-separated integers")
    if not chat_ids:
        raise HTTPException(400, "no chat ids")
    return {"messages": imessage.group_thread(chat_ids[:60],
                                              max(1, min(limit, 500)),
                                              before)}


@app.get("/api/group/profile")
def api_group_profile(ids: str = "", chat: int | None = None):
    """The group panel payload: the merged group, member dossiers, who-talks
    activity, interconnection edges, related-group diffs, media counts.
    Address by `chat` (one rowid, e.g. off a feed item) or `ids` (a merged
    leg list off a person page's group row)."""
    if chat is not None:
        return groupchat.profile(chat=chat)
    return groupchat.profile(chat_ids=_parse_chat_ids(ids))


class GroupBriefReq(BaseModel):
    ids: list[int]
    force: bool = False


@app.post("/api/group/brief")
def api_group_brief(req: GroupBriefReq):
    """The one AI pass over the group — cached until a newer message lands."""
    if not req.ids:
        raise HTTPException(400, "no chat ids")
    try:
        return groupchat.brief(req.ids[:60], force=req.force)
    except Exception as e:  # noqa: BLE001 — model/backend failure, honestly
        raise HTTPException(502, f"brief failed: {e}")


class GroupSendReq(BaseModel):
    ids: list[int]
    text: str


@app.post("/api/group/send")
def api_group_send(req: GroupSendReq):
    """Send into the group's active leg (chat-guid addressed)."""
    if not req.ids:
        raise HTTPException(400, "no chat ids")
    try:
        return groupchat.send(req.ids[:60], req.text)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(400, str(e))


@app.get("/api/stream")
async def api_stream():
    # A third kind of frame, `event: restart`, says when the restart queue
    # changes phase. It is read from the coordinator on each turn of the loop
    # below rather than published: the frame says "go and look", so a page
    # that connects late gets the current phase first, and nothing is queued
    # for it meanwhile. Pages used to ask every 2 s, which made this the most
    # requested route on the server.
    #
    # One SSE channel, two producers: the iMessage watcher (unnamed `data:`
    # frames, consumed by the feed's onmessage) and the live-session registry
    # (`event: session` frames — permission requests, transcript pokes,
    # status changes — consumed by the session panel; named events don't
    # reach onmessage, so the feed handler is untouched).
    q: queue.Queue = queue.Queue()
    watcher.subscribe(q)
    session.sessions.subscribe(q)

    async def gen():
        ticks, restart_mark = 0, None
        try:
            yield "event: hello\ndata: {}\n\n"
            while True:
                mark = restart.coordinator.mark()
                if mark != restart_mark:
                    restart_mark = mark
                    yield f"event: restart\ndata: {json.dumps(mark)}\n\n"
                try:
                    while True:  # drain bursts fully each tick
                        item = q.get_nowait()
                        if isinstance(item, dict) and item.get("_sse") == "session":
                            payload = {k: v for k, v in item.items()
                                       if k != "_sse"}
                            yield ("event: session\ndata: "
                                   f"{json.dumps(payload)}\n\n")
                        else:
                            yield f"data: {json.dumps(item)}\n\n"
                except queue.Empty:
                    pass
                await asyncio.sleep(0.25)
                ticks += 1
                if ticks % 20 == 0:
                    yield ": keepalive\n\n"
        finally:
            watcher.unsubscribe(q)
            session.sessions.unsubscribe(q)

    return StreamingResponse(gen(), media_type="text/event-stream")


# ---------- Fleet: every agent session on this machine (server/fleet.py) ----

@app.get("/api/fleet")
def api_fleet():
    """Every Claude Code, Codex and Vira session on this machine, plus the
    repository picture around them, as one snapshot. The Fleet window
    loads this once and then follows /api/fleet/stream."""
    return fleet.FLEET.snapshot()


@app.get("/api/fleet/stream")
async def api_fleet_stream():
    # Its own channel rather than frames on /api/stream: the collector runs
    # only while a Fleet window holds this connection open, and a closed
    # window is the connection closing, so no lease or heartbeat from the
    # page is needed to stop it. Frames: `fleet` (the live snapshot, sent
    # when it changes), `tick` (unchanged, still live), `fleetrepos` (the
    # slow tier, when it changes).
    q = fleet.HUB.subscribe()

    async def gen():
        try:
            yield "event: hello\ndata: {}\n\n"
            while True:
                try:
                    event, data = await asyncio.wait_for(q.get(), timeout=15)
                    yield f"event: {event}\ndata: {data}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            fleet.HUB.unsubscribe(q)

    return StreamingResponse(gen(), media_type="text/event-stream")


@app.get("/api/fleet/analysis")
def api_fleet_analysis():
    """The last Analyze read, and whether one is running now."""
    return fleetread.status()


@app.post("/api/fleet/analyze")
def api_fleet_analyze():
    """Run the Analyze read now: one model call over what Fleet shows. Only
    ever on the owner's press; each run spends model usage."""
    with admission.cpu("fleet"):
        snap = fleet.FLEET.live()
    res = fleetread.run(snap)
    if not res["ok"]:
        raise HTTPException(409 if res["error"] == "busy" else 502, res["message"])
    return res["read"]


# ---------- Android companion (pairing, message ingest, pings) ----------
# The phone-facing endpoints authenticate every request with the paired
# device's token (X-Vira-Device + Authorization: Bearer). Writes refuse on
# the companion account and its configured device permissions.

def _companion_auth(x_vira_device: str | None, authorization: str | None):
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    dev = companion.auth(x_vira_device or "", token)
    if not dev:
        raise HTTPException(401, "unknown device or bad token")
    return dev


@app.post("/api/companion/pair/start")
def api_companion_pair_start(request: Request):
    """Owner-side: mint a pairing and return the QR. The URL advertises
    the port this hub actually answers on."""
    try:
        port = request.url.port or 8377
        return companion.pair_start(url=companion.hub_url(port))
    except RuntimeError as e:
        raise HTTPException(403, str(e))


class CompanionPairReq(BaseModel):
    device_id: str
    token: str
    name: str | None = ""
    platform: str | None = ""


@app.post("/api/companion/pair")
def api_companion_pair(req: CompanionPairReq):
    """Phone-side: claim the pairing the QR carried."""
    try:
        return companion.pair_complete(req.device_id, req.token,
                                       req.name or "", req.platform or "")
    except PermissionError as e:
        raise HTTPException(401, str(e))
    except RuntimeError as e:
        raise HTTPException(403, str(e))


class CompanionBatchReq(BaseModel):
    messages: list[dict]


@app.post("/api/companion/messages")
def api_companion_messages(req: CompanionBatchReq,
                           x_vira_device: str | None = Header(None),
                           authorization: str | None = Header(None)):
    dev = _companion_auth(x_vira_device, authorization)
    if len(req.messages) > 500:
        raise HTTPException(413, "batch too large (max 500)")
    try:
        return companion.ingest(dev["id"], req.messages, watcher=watcher)
    except RuntimeError as e:
        raise HTTPException(403, str(e))


@app.get("/api/companion/pings")
def api_companion_pings(after: int = 0, wait: int = 25,
                        x_vira_device: str | None = Header(None),
                        authorization: str | None = Header(None)):
    """Phone-side long-poll (sync def — blocks a worker thread, never the
    event loop). Returns immediately when anything is newer than `after`."""
    _companion_auth(x_vira_device, authorization)
    return {"pings": companion.wait_for_pings(after, wait)}


@app.get("/api/companion/status")
def api_companion_status():
    """Owner UI: paired devices (no tokens) + ingest counters."""
    return {"devices": companion.devices(), **companion.stats(),
            "hub_url": companion.hub_url()}


@app.delete("/api/companion/device/{device_id}")
def api_companion_unpair(device_id: str):
    try:
        return companion.unpair(device_id)
    except RuntimeError as e:
        raise HTTPException(403, str(e))


# ---------- suggestions ----------

class SuggestReq(BaseModel):
    person_id: str
    channel: str = "imessage"
    extra: str = ""
    mode: str = "replies"


@app.post("/api/suggest")
def api_suggest(req: SuggestReq):
    try:
        return suggest.suggest(req.person_id, req.channel, req.extra, req.mode)
    except KeyError:
        raise HTTPException(404, "unknown person")
    except Exception as e:  # noqa: BLE001 — surface the failure to the UI
        raise HTTPException(502, str(e)[:500])


# ---------- send ----------

class SendReq(BaseModel):
    person_id: str | None = None
    handle: str | None = None
    text: str
    channel: str | None = None  # "imessage" | "sms"; None = auto/proactive


@app.post("/api/send")
def api_send(req: SendReq):
    try:
        r = send.send_message(req.text, req.person_id, req.handle, req.channel)
        return {"sent": True, "handle": r["handle"], "channel": r["channel"],
                "downgraded": r["downgraded"], "note": r["note"]}
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:  # noqa: BLE001 — surface Messages/permission errors
        raise HTTPException(502, str(e)[:500])


class SendChannelReq(BaseModel):
    channel: str | None = None  # "imessage" | "sms" | null/"auto" to clear


@app.get("/api/person/{pid}/send-channel")
def api_get_send_channel(pid: str):
    return {"pref": sendpref.get(pid)}


@app.post("/api/person/{pid}/send-channel")
def api_set_send_channel(pid: str, req: SendChannelReq):
    try:
        return {"pref": sendpref.set_channel(pid, req.channel, source="owner")}
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---------- mail: M365 connect + drafts ----------

class GraphRegistrationReq(BaseModel):
    client_id: str
    tenant: str


@app.get("/api/mail/graph/registration")
def api_graph_registration():
    return msgraph.registration_status()


@app.post("/api/mail/graph/registration")
def api_graph_registration_save(req: GraphRegistrationReq):
    try:
        return msgraph.save_registration(req.client_id, req.tenant)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(409, str(e))


class GraphStartReq(BaseModel):
    email: str


@app.post("/api/mail/graph/start")
def api_graph_start(req: GraphStartReq):
    try:
        return msgraph.start_device_flow(req.email.strip().lower())
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:  # noqa: BLE001 — surface the failure to the UI
        raise HTTPException(502, str(e)[:400])


@app.get("/api/mail/graph/status")
def api_graph_status(email: str):
    return msgraph.flow_status(email.strip().lower())


class GraphSetupReq(BaseModel):
    model: str | None = None


@app.post("/api/mail/graph/setup/prepare")
def api_graph_setup_prepare(request: Request):
    from . import msgraphbrowser, msgraphsetup
    try:
        msgraphbrowser.check_local(request)
        return msgraphsetup.prepare()
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except RuntimeError as exc:
        raise HTTPException(409, str(exc))


class GraphSetupOpenReq(BaseModel):
    step: str
    client_id: str = ""


@app.post("/api/mail/graph/setup/open")
def api_graph_setup_open(request: Request, req: GraphSetupOpenReq):
    from . import msgraphsetup
    try:
        return msgraphsetup.open_step(request, req.step, req.client_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except RuntimeError as exc:
        raise HTTPException(502, str(exc))


@app.post("/api/mail/graph/setup")
def api_graph_setup(req: GraphSetupReq):
    from . import msgraphsetup
    try:
        jid = jobs.launch(msgraphsetup.prompt(), cwd=str(ROOT), model=req.model,
                          subject="Set up Microsoft mail and calendar", kind_label="Microsoft setup",
                          about="Recover or configure a Microsoft registration through validated native tools; browser sign-in and consent remain with the owner.")
    except ValueError as exc:
        raise HTTPException(429, str(exc))
    return {"job_id": jid}


@app.post("/api/mail/graph/browser/start")
def api_graph_browser_start(request: Request):
    from . import msgraphbrowser
    try:
        cookie, body = msgraphbrowser.start(request)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    response = JSONResponse(body, headers={"Cache-Control": "no-store"})
    response.set_cookie(msgraphbrowser.cookie_name(request), cookie,
                        max_age=msgraphbrowser.TTL, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https", path="/api/mail/graph/browser")
    return response


@app.post("/api/mail/graph/browser/system")
def api_graph_browser_system(request: Request):
    from . import msgraphbrowser
    try:
        cookie, body = msgraphbrowser.open_system(request)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except RuntimeError as exc:
        raise HTTPException(502, str(exc))
    response = JSONResponse(body, headers={"Cache-Control": "no-store"})
    response.set_cookie(msgraphbrowser.cookie_name(request), cookie,
                        max_age=msgraphbrowser.TTL, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https", path="/api/mail/graph/browser")
    return response


@app.get("/api/mail/graph/browser/launch")
def api_graph_browser_launch():
    return FileResponse(ROOT / "static" / "microsoft-launch.html", media_type="text/html",
                        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
                                 "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"})


class GraphLaunchReq(BaseModel):
    ticket: str


@app.post("/api/mail/graph/browser/launch")
def api_graph_browser_claim(request: Request, req: GraphLaunchReq):
    from . import msgraphbrowser
    try:
        cookie, body = msgraphbrowser.claim_launch(request, req.ticket)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    response = JSONResponse(body, headers={"Cache-Control": "no-store"})
    response.set_cookie(msgraphbrowser.cookie_name(request), cookie,
                        max_age=msgraphbrowser.TTL, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https", path="/api/mail/graph/browser")
    return response


@app.get("/api/mail/graph/browser/status")
def api_graph_browser_status(request: Request):
    from . import msgraphbrowser
    return JSONResponse(msgraphbrowser.status(request.cookies.get(msgraphbrowser.cookie_name(request))),
                        headers={"Cache-Control": "no-store"})


@app.get("/api/mail/graph/browser/callback")
def api_graph_browser_callback():
    return FileResponse(ROOT / "static" / "microsoft-callback.html", media_type="text/html",
                        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
                                 "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"})


class GraphBrowserCompleteReq(BaseModel):
    state: str
    code: str = ""
    error: str = ""
    error_description: str = ""


@app.post("/api/mail/graph/browser/complete")
def api_graph_browser_complete(request: Request, req: GraphBrowserCompleteReq):
    from . import msgraphbrowser
    try:
        result = msgraphbrowser.complete(request, req.state, req.code, req.error, req.error_description)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


class ImapAddReq(BaseModel):
    email: str
    host: str
    password: str


@app.post("/api/mail/imap/add")
def api_mail_imap_add(req: ImapAddReq):
    """Connect a Gmail/IMAP mailbox through the configured account store."""
    try:
        return mail.add_imap_account(req.email, req.host, req.password)
    except (ValueError, RuntimeError) as e:
        raise HTTPException(400, str(e))


class ImapProbeReq(BaseModel):
    email: str
    host: str = ""
    password: str


@app.get("/api/mail/accounts")
def api_mail_accounts():
    """Every configured mailbox with its classified health — the Config
    mail card."""
    return mail.accounts_view(mail_watcher.health, mail_watcher.poll)


@app.get("/api/mail/imap/host")
def api_mail_imap_host(email: str = ""):
    return {"host": mail.default_host(email)}


@app.post("/api/mail/imap/test")
def api_mail_imap_test(req: ImapProbeReq):
    """One real login, nothing written — so the form can say what is wrong
    with a password BEFORE it is saved."""
    return mail.probe_imap(req.email, req.host, req.password)


class ImapReconnectReq(BaseModel):
    email: str
    password: str
    host: str = ""
    verify: bool = True


@app.post("/api/mail/imap/reconnect")
def api_mail_imap_reconnect(req: ImapReconnectReq):
    try:
        r = mail.reconnect_imap(req.email, req.password, req.host, req.verify)
    except ValueError as e:
        raise HTTPException(400, str(e))
    # The very next answer the card gets is a real poll, not last cycle's
    # failure — a reconnect that still reads red for a minute reads as broken.
    try:
        r["health"] = mail_watcher.check_account(req.email)
    except Exception as e:  # noqa: BLE001 — the reconnect itself landed
        r["health_error"] = str(e)[:200]
    return r


class MailRemoveReq(BaseModel):
    email: str
    type: str | None = None


@app.post("/api/mail/account/remove")
def api_mail_account_remove(req: MailRemoveReq):
    r = mail.remove_account(req.email, req.type)
    for a in ([req.email] if r["removed"] else []):
        mail_watcher.status.pop(a, None)
        for k in list(mail_watcher.health):
            if k == a or k == "graph:" + a:
                if req.type is None or (k.startswith("graph:")) == (req.type == "graph"):
                    mail_watcher.health.pop(k, None)
    return r


class MailRecheckReq(BaseModel):
    email: str


@app.post("/api/mail/recheck")
def api_mail_recheck(req: MailRecheckReq):
    """Poll one mailbox now and return its fresh health."""
    try:
        return mail_watcher.check_account(req.email)
    except ValueError as e:
        raise HTTPException(404, str(e))


class DraftReq(BaseModel):
    to: str
    subject: str = ""
    body: str
    account: str | None = None
    in_reply_to: str | None = None
    references: str | None = None


@app.post("/api/mail/draft")
def api_mail_draft(req: DraftReq):
    try:
        return mail.create_draft(req.account, req.to, req.subject, req.body,
                                 req.in_reply_to, req.references)
    except Exception as e:  # noqa: BLE001 — surface IMAP/Graph errors
        raise HTTPException(502, str(e)[:500])


@app.get("/api/mail/message")
def api_mail_message(account: str, rowid: str = "", mid: str = "", graph_id: str = ""):
    """The full email behind a feed card — body, recipients, threading
    ids — so clicking one reads like opening the mail, not the caption."""
    try:
        if graph_id:
            return mailread.get_message(account, rowid or None, mid or None, graph_id=graph_id)
        return mailread.get_message(account, rowid or None, mid or None)
    except ValueError as e:
        raise HTTPException(404, str(e))
    except Exception as e:  # noqa: BLE001 — surface IMAP/Graph errors
        raise HTTPException(502, str(e)[:500])


class MailReplyReq(BaseModel):
    account: str
    text: str
    to: str | None = None
    subject: str | None = None
    message_id: str | None = None
    references: str | None = None
    graph_id: str | None = None


@app.post("/api/mail/reply")
def api_mail_reply(req: MailReplyReq):
    """Send a real threaded email reply. Gmail goes out over SMTP now;
    M365 sends via Graph once Mail.Send is consented, and until then the
    reply lands as an Outlook draft with the response saying so."""
    try:
        return mailread.send_reply(
            req.account, req.text, to=req.to, subject=req.subject,
            message_id=req.message_id, references=req.references,
            graph_id=req.graph_id)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:  # noqa: BLE001 — surface send failures
        raise HTTPException(502, str(e)[:500])


# ---------- whatsapp: linked-device connect + poll ----------

@app.get("/api/whatsapp/status")
def api_whatsapp_status():
    return {"linked": whatsapp.linked(),
            "installed": whatsapp.installed(),
            "instance": instance.metadata(),
            "watcher": whatsapp_watcher.status,
            "pairing": whatsapp.pairing_status(),
            "sidecar": whatsapp.sidecar_status()}


@app.get("/api/whatsapp/qr")
def api_whatsapp_qr():
    return whatsapp.qr()


@app.post("/api/whatsapp/pair")
def api_whatsapp_pair():
    """Prepare the connector and pairing QR without blocking the request."""
    return {"pairing": whatsapp.start_pairing()}


@app.post("/api/whatsapp/poll")
def api_whatsapp_poll():
    """One explicit ingest pass. On live the watcher does this on its own;
    this route serves the settings card's check-now and branch
    instances (reads the local sidecar only — no world action)."""
    try:
        return whatsapp.ingest(watcher)
    except RuntimeError as e:
        raise HTTPException(502, str(e)[:300])


# ---------- unknown-sender triage ----------

@app.get("/api/triage")
def api_triage():
    return {"candidates": triage.candidates()}


@app.get("/api/triage/lookup")
def api_triage_lookup(handle: str):
    return {"verdict": triage.verdict_for(handle)}


class DismissReq(BaseModel):
    handle: str


@app.post("/api/triage/dismiss")
def api_triage_dismiss(req: DismissReq):
    return triage.dismiss(req.handle)


class SkipReq(BaseModel):
    person_id: str | None = None
    all_no: bool = False       # every candidate whose verdict says "no"


@app.post("/api/triage/skip")
def api_triage_skip(req: SkipReq):
    """Skip a placeholder record: tiered out, handles dismissed, no phone
    card; a later name undoes it (server/triage.py)."""
    if req.all_no:
        return triage.skip_no_verdicts()
    if not req.person_id:
        raise HTTPException(400, "person_id or all_no required")
    try:
        return triage.skip_person(req.person_id)
    except KeyError:
        raise HTTPException(404, "unknown person")


class ResolveReq(BaseModel):
    handle: str
    person_id: str | None = None
    memory: str | None = None


@app.post("/api/triage/resolve")
def api_triage_resolve(req: ResolveReq):
    """AI-assisted name resolution for an unknown handle — read-only: it
    gathers evidence and proposes a name, but writes nothing. The Add flow
    still owns the people.json write."""
    try:
        return resolver.resolve(req.handle, req.person_id, req.memory or "")
    except Exception as e:  # noqa: BLE001 — model call/parse is best-effort
        raise HTTPException(502, f"couldn't resolve: {str(e)[:200]}")


class AddPersonReq(BaseModel):
    name: str
    handles: list[str] = []
    class_hint: str | None = None
    note: str | None = None
    person_id: str | None = None  # set = rename an existing placeholder entry
    fact: str | None = None       # durable provenance (e.g. referral origin)


@app.post("/api/crm/add")
def api_crm_add(req: AddPersonReq):
    try:
        person = triage.add_person(req.name, req.handles, req.class_hint,
                                   req.note, req.person_id)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if req.fact:
        # source:"vira" fact — survives profile re-synthesis. Best-effort:
        # the person is already added, so a fact-write hiccup never fails it.
        try:
            crm.add_fact(person["id"], req.fact)
        except Exception:  # noqa: BLE001
            pass
    return {"added": True, "person": person}


# ---------- onboarding (Setup window: importers, dossiers, the Brain) ----


class DataPreviewReq(BaseModel):
    request: dict


class DataConnectReq(DataPreviewReq):
    revision: str


@app.get("/api/data/connections")
def api_data_connections():
    try:
        return dataconnections.status()
    except (OSError, ValueError) as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/data/connections/preview")
def api_data_connection_preview(req: DataPreviewReq):
    try:
        with admission.cpu("data.connections.preview"):
            return dataconnections.preview(req.request)
    except (OSError, ValueError) as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/data/connections")
def api_data_connection_set(req: DataConnectReq):
    try:
        with admission.cpu("data.connections.connect"):
            return dataconnections.connect(req.request, req.revision)
    except (OSError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class OnboardCsvReq(BaseModel):
    csv: str


class OnboardDossiersReq(BaseModel):
    limit: int = 25


class OnboardVaultReq(BaseModel):
    path: str
    init: bool = False


class VaultSourceReq(BaseModel):
    connect_only: bool | None = None
    path: str
    name: str | None = ""
    id: str | None = None
    read_enabled: bool | None = None
    write_enabled: bool | None = None
    model_exposure: bool | None = None
    purpose: str | None = None
    contexts: list[str] | None = None
    capture_dir: str | None = None
    write_scope: str | None = None
    write_dirs: list[str] | None = None
    protected_dirs: list[str] | None = None
    model_exclude_dirs: list[str] | None = None
    exclude_dirs: list[str] | None = None
    dirs: list[str] | None = None
    allow_publish: bool | None = None
    default_destination: bool | None = None


class VaultDefaultReq(BaseModel):
    source_id: str = ""


class OnboardAiReq(BaseModel):
    provider: str                      # anthropic | openai
    api_key: str | None = None         # pasted key -> Keychain, never config
    model: str | None = None


class OnboardLoginReq(BaseModel):
    provider: str
    code: str | None = None            # the pasted OAuth code (code route)


@app.get("/api/onboard")
def api_onboard():
    return onboard.status()


@app.get("/api/onboard/steps")
def api_onboard_steps():
    """The guided-setup state machine, derived fresh from the world."""
    return onboard.steps()


class DemoResetReq(BaseModel):
    update: bool = True


@app.post("/api/demo/reset")
def api_demo_reset(req: DemoResetReq | None = None):
    """Put a SANDBOX instance back to a brand-new user, on the latest code.

    A first run happens once per install, which makes the one screen a
    stranger sees hardest to look at twice — reviewing it meant going back to
    a shell and re-running a script. This is that, as a button on the badge.

    Two things a stranger's first boot has that a re-walk did not: the CURRENT
    code, and no leftovers. Both are handled here, in that order, because they
    fail differently.

    The PULL happens in-process, so a refusal is reported in the browser —
    `update.pull()` already refuses a dirty tree and raises DepsError when the
    code moved but its dependencies did not. That one is fatal: restarting
    onto new code with old deps is exactly what update.apply() refuses to do,
    so the reset stops with the checkout updated and the server untouched. An
    ordinary refusal (no network, no remote) is reported as a note and the
    reset carries on — a walk-through blocked by an offline laptop would be a
    worse failure than a slightly stale one.

    The WIPE is queued for the relaunch loop rather than done here. data/ holds
    open sqlite handles belonging to this process; deleting it underneath them
    and then serving from the wreckage is not a virgin install, it is a broken
    one. So the loop does it in the gap between two runs (see the SUPERVISOR
    note in scripts/sandbox.sh), and this endpoint exits into it.

    Without a loop there is nothing to exit into, so the reset degrades to the
    old shallow behaviour — the ui-state keys — and SAYS SO rather than
    implying it did more.

    Refused anywhere but a sandbox. The live instance and a branch test
    instance both carry real arrangements and a real connected account, and
    an endpoint that wipes onboarding must not be reachable there at all.
    """
    if not settings.sandboxed():
        raise HTTPException(status_code=403,
                            detail="reset is a sandbox-only control")
    want_update = True if req is None else req.update
    loop = settings.sandbox_loop()

    updated = None
    if want_update:
        try:
            updated = update.pull()
        except update.DepsError as e:
            raise HTTPException(status_code=500, detail=str(e))
        except (ValueError, OSError) as e:                     # noqa: BLE001
            updated = {"updated": False, "note": f"update skipped: {e}"}

    # Onboarding state that does NOT live in data/: a pasted key went to the
    # secrets ladder, which on a Mac is the machine Keychain (namespaced by
    # VIRA_KEYCHAIN_PREFIX, so only this sandbox's keys are reachable). A key
    # surviving the wipe would leave the app connected while its config said
    # nothing — the exact half-reset this is fixing.
    # (`secrets.delete` is best-effort and returns nothing, so what was
    # actually there is read first — the response says which keys it cleared.)
    cleared = []
    svc = settings.keychain_service("vira-model-key")
    for pid in list(getattr(models, "PROVIDERS", {})):
        try:
            if secrets.get(svc, pid):
                cleared.append(pid)
            secrets.delete(svc, pid)
        except Exception:                                      # noqa: BLE001
            pass
    # Demo sign-ins live in memory, so a fresh user has to un-connect too —
    # otherwise the welcome takes its already-set-up path and the four
    # provider tiles never render.
    dropped = []
    try:
        dropped = sorted(models._demo_connected)
        models._demo_connected.clear()
    except Exception:                                          # noqa: BLE001
        pass

    forgot = uistate.forget(["vira-firstrun-done", "vira-layouts",
                             "vira-layout", "vira-setup-opened"])
    if not loop:
        return {"ok": True, "restarting": False, "forgot": forgot,
                "disconnected": dropped, "keys_cleared": cleared,
                "update": updated,
                "note": ("no relaunch loop is supervising this sandbox, so "
                         "data/ was left in place — restart it with "
                         "scripts/sandbox.sh replay for a full reset")}
    Path(loop).write_text("wipe\n", encoding="utf-8")
    threading.Timer(0.8, lambda: os._exit(0)).start()   # let the response flush
    return {"ok": True, "restarting": True, "forgot": forgot,
            "disconnected": dropped, "keys_cleared": cleared,
            "update": updated}


@app.post("/api/onboard/ai")
def api_onboard_ai(req: OnboardAiReq):
    """Select the model provider, and optionally store an API key for it.

    The key goes to the Keychain, never to data/config.json — config is
    plaintext, and a stranger setting Vira up from the browser has no shell
    profile to put an env var in."""
    try:
        return onboard.set_provider(req.provider, req.api_key, req.model)
    except (ValueError, RuntimeError) as e:
        raise HTTPException(400, str(e))


@app.post("/api/onboard/apple")
def api_onboard_apple():
    try:
        return onboard.import_apple()
    except (RuntimeError, ValueError) as e:
        raise HTTPException(400, str(e))


@app.post("/api/onboard/csv")
def api_onboard_csv(req: OnboardCsvReq):
    try:
        return onboard.import_google_csv(req.csv)
    except (RuntimeError, ValueError) as e:
        raise HTTPException(400, str(e))


@app.post("/api/onboard/dossiers")
def api_onboard_dossiers(req: OnboardDossiersReq):
    try:
        return onboard.start_dossiers(max(1, min(req.limit, 100)))
    except RuntimeError as e:
        raise HTTPException(400, str(e))


@app.post("/api/onboard/vault")
def api_onboard_vault(req: OnboardVaultReq):
    try:
        return onboard.vault_setup(req.path, req.init)
    except (RuntimeError, ValueError) as e:
        raise HTTPException(400, str(e))


@app.get("/api/vault/sources")
def api_vault_sources():
    state = onboard.status()["vault"]
    return {"policy_version": state["policy_version"], "sources": state["sources"],
            "default_destination": state.get("default_destination", "")}


@app.post("/api/vault/sources")
def api_vault_source_set(req: VaultSourceReq):
    try:
        changes = req.model_dump(exclude_none=True,
                                 exclude={"path", "name", "id"})
        return onboard.vault_source_set(req.path, req.name or "", req.id, **changes)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/vault/default-destination")
def api_vault_default_set(req: VaultDefaultReq):
    try:
        return onboard.vault_default_set(req.source_id)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/vault/sources/{source_id}")
def api_vault_source_remove(source_id: str):
    try:
        return onboard.vault_source_remove(source_id)
    except KeyError:
        raise HTTPException(404, "unknown vault source")


@app.post("/api/onboard/fda-assist")
def api_onboard_fda_assist():
    try:
        return onboard.fda_assist()
    except RuntimeError as e:      # OS operation: refuse, don't pop windows
        raise HTTPException(403, str(e))
    except ValueError as e:        # off-Mac: the grant does not exist
        raise HTTPException(400, str(e))


class PickFolderReq(BaseModel):
    prompt: str = "Choose a folder"
    # "folder" or "file" (the Forge's Browse this Mac offers both)
    kind: str = "folder"
    # Whether the BROWSER is on this machine. The client decides (a hostname
    # that is not localhost is the phone over Tailscale), because the server
    # cannot tell a same-machine request from a tailnet one by address alone
    # — and popping a panel on the wrong desk is the failure this avoids.
    local: bool = True


@app.post("/api/pick-folder")
def api_pick_folder(req: PickFolderReq):
    # Never raises — an unavailable picker is a normal answer the UI renders
    # beside the text field it falls back to.
    return pickfolder.pick(req.prompt, local=req.local, kind=req.kind)


class FolderCreateReq(BaseModel):
    parent: str
    name: str
    root: str = ""


@app.get("/api/folders")
def api_folders(path: str = "", root: str = "", show_hidden: bool = False):
    try:
        return folders.browse(path, root, show_hidden)
    except folders.FolderError as e:
        raise HTTPException(e.status_code, str(e))


@app.post("/api/folders")
def api_folder_create(req: FolderCreateReq):
    try:
        return folders.create(req.parent, req.name, req.root)
    except folders.FolderError as e:
        raise HTTPException(e.status_code, str(e))


# ---------- the driven sign-in (no terminal) ----------

@app.post("/api/onboard/login")
def api_onboard_login(req: OnboardLoginReq):
    try:
        return models.login_start(req.provider)
    except RuntimeError as e:      # provider login unavailable
        raise HTTPException(403, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/onboard/login/code")
def api_onboard_login_code(req: OnboardLoginReq):
    try:
        return models.login_code(req.provider, req.code or "")
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/onboard/login/cancel")
def api_onboard_login_cancel(req: OnboardLoginReq):
    return models.login_cancel(req.provider)


@app.get("/api/onboard/login/{pid}")
def api_onboard_login_status(pid: str):
    return models.login_status(pid)


# ---------- the reply channel (the self-thread read as a command line) ----


@app.get("/api/inbound")
def api_inbound():
    """What the owner has texted Vira and what each message did.

    The observability half: a channel that acts on a text must be able to
    show what it acted on, or a mis-routed reply is invisible.
    """
    st = inbound._state()
    return {"enabled": inbound.enabled(),
            "held": st.get("held"),
            "session": st.get("session"),
            "recent": inbound.recent()}


# ---------- notifications (iMessage push on high-value inbound) ----------

@app.get("/api/notify")
def api_notify():
    return {"config": notify.config(), "recent": notify.recent()}


class NotifyCfgReq(BaseModel):
    enabled: bool | None = None
    handle: str | None = None


@app.post("/api/notify/config")
def api_notify_config(req: NotifyCfgReq):
    return notify.save_config(req.model_dump(exclude_none=True))


class NotifyTestReq(BaseModel):
    handle: str | None = None


@app.post("/api/notify/test")
def api_notify_test(req: NotifyTestReq):
    try:
        return notify.send_test(req.handle)
    except Exception as e:  # noqa: BLE001 — surface Messages errors to the UI
        raise HTTPException(502, str(e)[:400])


# ---------- claude cockpit ----------

@app.get("/api/actions")
def api_actions():
    return {"actions": actions.scan_library()}


class RunReq(BaseModel):
    vault_destination: str | None = None
    vault_context: str | None = None
    prompt: str
    cwd: str | None = None
    permission_mode: str | None = None
    model: str | None = None
    # Finalize this run's output as a plan: save the markdown to the vault
    # and render the HTML dossier. It says nothing about permissions — see
    # plans.SHAPE and read_only below.
    publish_plan: bool = False
    # Deny every write. Independent of publish_plan since 2026-08-04: the
    # Queue's Plan button asks for BOTH and says so here, rather than
    # inheriting a permission rung from what it does with the output.
    read_only: bool = False
    idea_id: str | None = None
    # The permission ladder, safest first (session.MODES), named to match
    # Claude Code's own --permission-mode values: "manual" (every risky call
    # gated) | "acceptEdits" (edits land, commands gated) |
    # "bypassPermissions" (everything runs; only the read-only and
    # branch-first denials still fire). Retired spellings still resolve via
    # session.norm_mode. Absent -> derived from permission_mode, else the
    # config default (session_default_mode, "bypassPermissions" out of the
    # box). Every rung is steerable — the mode decides what the gate stops,
    # never whether the owner can talk to the session.
    mode: str | None = None
    # Which engine drives the session (a server/models.py provider id);
    # absent, the verified model catalog names it, else the configured
    # session-capable go-to. See server/agentbackend.py.
    provider: str | None = None
    # The three-part name's inputs (server/joblog.py): what the work is
    # about and its long-form explanation, stated by the surface that
    # composed the prompt - the idea sheet knows the idea; the prompt's
    # first line is a preamble.
    subject: str | None = None
    about: str | None = None
    kind_label: str | None = None


@app.post("/api/actions/run")
def api_run(req: RunReq):
    try:
        jid = jobs.launch(req.prompt, req.cwd, req.permission_mode, req.model,
                          req.publish_plan, req.idea_id, req.mode,
                          read_only=req.read_only, provider=req.provider,
                          subject=req.subject, about=req.about,
                          kind_label=req.kind_label,
                          vault_destination=req.vault_destination,
                          vault_context=req.vault_context)
    except models.ProviderDisabled as e:
        # A subclass of ValueError, so it must be caught FIRST: the branch
        # below is the live-session cap, and "too many sessions" is the
        # wrong story for "you switched that provider off".
        raise HTTPException(400, str(e))
    except ValueError as e:
        raise HTTPException(429, str(e))
    return {"job_id": jid}


def _ensure_names(rows, records=None):
    """Attach `title` (canonical editable name) and `command` (first-command
    line) to job rows for the client. The live list/single snapshots don't
    all carry idea_id/meta, so names come from the fuller ledger record;
    history rows already ARE ledger records. Idea text is resolved once."""
    recs = records
    if recs is None:
        recs = {r["id"]: r for r in joblog.list_records()}
    # branch -> rows oldest first, built ONCE: a Land / Resume row is
    # named for the job that started the work on its branch, and a
    # per-row ledger read would be N reads of a large file.
    by_branch = joblog.by_branch_index(recs.values())
    idea_map = None
    for row in rows:
        rec = recs.get(row.get("id")) or row
        it = None
        if rec.get("idea_id"):
            if idea_map is None:
                idea_map = {x["id"]: x["text"] for x in ideas.list_items()}
            it = idea_map.get(rec["idea_id"])
        d = joblog.describe(rec, it, by_branch)
        # A continuation row whose branch has no originating job left in
        # the ledger reads the sweep's own name for the branch (its commit
        # subject) rather than the Land prompt's preamble.
        if (joblog.is_continuation(rec) and not rec.get("subject")
                and not rec.get("title_edited")):
            hint = orphanwork.subject_hint(
                rec.get("branch") or (rec.get("meta") or {}).get("branch"))
            if hint and hint != d["subject"]:
                d["subject"] = hint
                d["title"] = joblog.compose_name(
                    d["pr"], hint, d["kind_label"])
        row["title"] = d["title"]
        row["command"] = rec.get("command") or joblog.command(rec, it)
        # The name's parts and the long form, for the surfaces that show
        # more than the one line: the PR link, the kind, what this is.
        row["kind_label"] = d["kind_label"]
        row["subject"] = d["subject"]
        row["pr"] = d["pr"]
        row["about"] = d["about"]
        row["outcome"] = d["outcome"]
        row["branch"] = rec.get("branch") or row.get("branch") or ""
    return rows


@app.get("/api/jobs")
def api_jobs():
    return {"jobs": _ensure_names(jobs.recent())}


@app.get("/api/sessions/pending")
def api_sessions_pending():
    """Every decision a live session is blocked on, oldest first — the feed
    behind the app-wide decision cards. Titles come from the same ledger
    naming as every other job surface, so the card names the session the
    way the Live tab and the terminal bar do."""
    rows = jobs.pending_all()
    named = _ensure_names([{"id": r["job_id"]} for r in rows])
    for row, name in zip(rows, named):
        row["title"] = name["title"]
        row["command"] = name["command"]
    return {"pending": rows}


@app.get("/api/attention")
def api_attention():
    """Read current work and pending decisions; actions use the owning feature."""
    return attention.compose(jobs)


@app.get("/api/jobs/history")
def api_jobs_history(limit: int = 100):
    """The durable ledger (data/jobs-log.json), newest-first — every job
    ever launched, with outcome, session id, and transcript path. Feeds the
    Jobs window's History tab."""
    rows = joblog.recent(limit)
    return {"jobs": _ensure_names(rows, {r["id"]: r for r in rows})}


class TitleReq(BaseModel):
    title: str


@app.put("/api/jobs/{jid}/title")
def api_job_set_title(jid: str, req: TitleReq):
    """Rename a job. The title is the job's one canonical name — the
    terminal title bar, the Jobs list, the change log, and the retro all
    read it. An empty string clears the edit back to the derived default."""
    rec = joblog.set_title(jid, req.title)
    if not rec:
        raise HTTPException(404, "unknown job")
    return _ensure_names([{"id": jid}], {jid: rec})[0]


def _job_from_disk(jid):
    """Snapshot for a job no longer in the live registry: the ledger record
    plus the job dir's transcript, shaped like a live snapshot so the same
    terminal renders it (read-only)."""
    r = joblog.get_record(jid)
    if not r:
        return None

    def _epoch(iso):
        if not iso:
            return None
        try:
            return datetime.fromisoformat(iso).timestamp()
        except ValueError:
            return None

    jdir = jobfiles.job_dir(jid)
    output = jobfiles.tail_output(jdir, session.OUTPUT_CAP)
    return {
        "id": r["id"], "prompt": r["prompt"], "cwd": r["cwd"],
        "status": r["status"], "output": output or (r.get("result") or ""),
        "started": _epoch(r.get("started")),
        "finished": _epoch(r.get("finished")),
        "permission_mode": r.get("permission_mode"),
        # A replayed job must still name the engine that answered it — the
        # live snapshot carries `provider`, so the ledger replay has to as
        # well or the terminal banner can regrade a finished session the
        # moment it leaves the live registry. Rows
        # written before the ledger persisted it fall back to the model's
        # own provider, the same heuristic the launch used to pick it.
        "provider": (r.get("provider")
                     or agentbackend.provider_of_model(r.get("model"))
                     or "anthropic"),
        # Same reasoning as `provider` above, for the same reason the
        # ledger records it: a replayed job must name the generation that
        # actually answered, not the alias that was asked for.
        "model": r.get("model"), "model_used": r.get("model_used", ""),
        "publish_plan": r.get("publish_plan"),
        "idea_id": r.get("idea_id"), "session_id": r.get("session_id", ""),
        "mode": r.get("mode"), "awaiting": None, "live": False,
        # Same reasoning as `provider` again: the compose bar asks whether
        # this conversation can still be continued, and once a session
        # leaves the live registry the ledger is the only thing it can ask.
        "finished_by_owner": bool(r.get("finished_by_owner")),
        "resumable": session.resumable(r),
        "pending": [], "transcript": r.get("transcript", ""),
    }


@app.get("/api/jobs/{jid}")
def api_job(jid: str):
    j = jobs.get(jid) or _job_from_disk(jid)
    if not j:
        raise HTTPException(404, "unknown job")
    return _ensure_names([j])[0]


# ---------- live sessions (steering + permission gating) ----------
# Controls are file-based now: each call appends a command line to the
# job's control.jsonl and the detached runner tails it. Same registry as
# /api/jobs — the id is interchangeable.

class SayReq(BaseModel):
    text: str


@app.post("/api/session/{sid}/say")
async def api_session_say(sid: str, req: SayReq):
    try:
        res = session.sessions.say(sid, req.text)
    except KeyError:
        raise HTTPException(404, "unknown session")
    except ValueError as e:
        raise HTTPException(409, str(e))
    # `job` is a NEW id when the session had ended and this continued it, so
    # the terminal can follow the conversation rather than keep polling a run
    # that will never speak again.
    return {"queued": True, **(res or {})}


class PermissionReq(BaseModel):
    req_id: str
    allow: bool
    scope: str = "once"          # "once" | "session"
    reason: str | None = None    # optional deny reason, fed back to the agent


@app.post("/api/session/{sid}/permission")
async def api_session_permission(sid: str, req: PermissionReq):
    try:
        session.sessions.permission(sid, req.req_id, req.allow,
                                    req.scope, req.reason)
    except KeyError as e:
        raise HTTPException(404, f"unknown session or request: {e}")
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"resolved": True}


class AnswerReq(BaseModel):
    req_id: str
    answer: str          # the option the owner clicked, or free text


@app.post("/api/session/{sid}/answer")
async def api_session_answer(sid: str, req: AnswerReq):
    """Answer a decision card the session is blocked on."""
    try:
        session.sessions.answer(sid, req.req_id, req.answer)
    except KeyError as e:
        raise HTTPException(404, f"unknown session or question: {e}")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"answered": True}


@app.post("/api/session/{sid}/interrupt")
def api_session_interrupt(sid: str):
    try:
        session.sessions.interrupt(sid)
    except KeyError:
        raise HTTPException(404, "unknown session")
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"interrupted": True}


@app.post("/api/session/{sid}/close")
def api_session_close(sid: str):
    try:
        session.sessions.close(sid)
    except KeyError:
        raise HTTPException(404, "unknown session")
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"closed": True}


# ---------- the agentic OS: vault / circuits / routines / radar / judge ----


# The Forge product API. Circuits and routines below remain compatibility
# routes and execution authorities; /api/flows is the cohesive editor-facing
# view over both stores.

@app.get("/api/flows")
def api_flows():
    return {"flows": flows.list_flows(), "defaults": flows.defaults(),
            "environments": flows.list_environments()}


class EnvironmentReq(BaseModel):
    id: str | None = None
    name: str
    items: list[dict]


@app.get("/api/flows/environments")
def api_flow_environments():
    return {"environments": flows.list_environments()}


@app.post("/api/flows/environments")
def api_flow_environment_save(req: EnvironmentReq):
    try:
        return flows.save_environment(req.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/flows/environments/{eid}")
def api_flow_environment_delete(eid: str):
    try:
        flows.delete_environment(eid)
    except KeyError:
        raise HTTPException(404, "unknown environment")
    return {"deleted": eid}


@app.get("/api/flows/kit")
def api_flows_kit():
    return {"items": flows.kit_catalog()}


def _at_the_keyboard(request: Request) -> bool:
    """True for a request from this Mac itself (loopback), the one place a
    file the owner picked in the Mac's panel may be shown or revealed."""
    host = (request.client.host if request.client else "") or ""
    return host in ("127.0.0.1", "::1", "localhost")


@app.get("/api/flows/kit/preview")
def api_flows_kit_preview(request: Request, ref: str = "", kind: str = "", cwd: str = ""):
    try:
        return flows.kit_preview(ref, kind, cwd=cwd or None, local=_at_the_keyboard(request))
    except ValueError as e:
        raise HTTPException(403, str(e))


@app.get("/api/flows/kit/file")
def api_flows_kit_file(request: Request, ref: str = "", kind: str = "", cwd: str = ""):
    """The file behind a source card, as text, for Vira's viewer."""
    try:
        shown = flows.kit_preview(ref, kind, cwd=cwd or None, local=_at_the_keyboard(request))
    except ValueError as e:
        raise HTTPException(403, str(e))
    if not shown.get("exists"):
        raise HTTPException(404, f"not on this Mac: {shown.get('path')}")
    if shown.get("format") == "mcp":
        text = json.dumps(shown["server"], indent=2)
    elif shown.get("format") == "app":
        text = "\n".join(f"{k}: {shown.get(k)}" for k in ("path", "name", "version", "bundle_id") if shown.get(k))
    elif shown.get("format") == "folder" and shown.get("entries") is not None:
        text = "\n".join([shown["path"], f"{shown.get('count', 0)} items, newest first", ""]
                         + [f"{e['modified']}  {e['name']}{'/' if e['folder'] else ''}" for e in shown["entries"]])
    elif shown.get("format") == "folder":
        listing = shown.get("listing") or {}
        lines = [f"{shown['path']}", ""]
        for key in ("skills", "commands", "agents", "hooks"):
            if listing.get(key):
                lines.append(f"{key}: {', '.join(listing[key])}")
        lines += ["", "files:"] + [f"  {f}" for f in shown.get("files") or []]
        text = "\n".join(lines) + ("\n\n" + shown["text"] if shown.get("text") else "")
    elif shown.get("format") == "binary":
        raise HTTPException(415, "not a text file")
    else:
        text = shown.get("text") or ""
    return Response(text, media_type="text/plain; charset=utf-8",
                    headers={"X-Content-Type-Options": "nosniff"})


class KitRevealReq(BaseModel):
    ref: str = ""
    kind: str = ""
    cwd: str = ""


@app.post("/api/flows/kit/reveal")
def api_flows_kit_reveal(request: Request, req: KitRevealReq):
    """Show the file behind a source card in Finder. Only from this Mac."""
    import subprocess
    if not _at_the_keyboard(request):
        raise HTTPException(403, "Finder opens only from this Mac")
    try:
        target = flows.resolve_ref(req.ref, req.kind, req.cwd or None)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if not target.exists():
        raise HTTPException(404, "not on this Mac")
    args = ["open", str(target)] if target.is_dir() else ["open", "-R", str(target)]
    try:
        subprocess.run(args, check=True, timeout=10)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as e:
        raise HTTPException(500, f"could not open: {e}")
    return {"ok": True, "path": str(target)}


@app.get("/api/flows/kit/source")
def api_flows_kit_source(ref: str):
    try:
        return flows.kit_source(ref)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except FileNotFoundError:
        raise HTTPException(404, "Kit source not found")


@app.get("/api/flows/native/{routine_id}/source")
def api_flows_native_source(routine_id: str):
    try:
        return flows.native_source(routine_id)
    except KeyError:
        raise HTTPException(404, "native Flow source not found")


@app.get("/api/flows/{flow_id}")
def api_flow(flow_id: str):
    flow = flows.get_flow(flow_id)
    if not flow:
        raise HTTPException(404, "unknown flow")
    return flow


class FlowReq(BaseModel):
    id: str | None = None
    name: str
    description: str | None = ""
    kind: str | None = "flow"
    nodes: list[dict]
    edges: list[dict]
    contexts: list[dict] | None = None


@app.post("/api/flows")
def api_flow_create(req: FlowReq):
    try:
        return flows.save_flow(req.model_dump(), save_as=True)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.put("/api/flows/{flow_id}")
def api_flow_update(flow_id: str, req: FlowReq):
    payload = req.model_dump()
    payload["id"] = flow_id
    try:
        return flows.save_flow(payload)
    except KeyError:
        raise HTTPException(404, "unknown flow")
    except ValueError as e:
        raise HTTPException(400, str(e))


class FlowRunReq(BaseModel):
    vault_destination: str | None = None
    vault_context: str | None = None
    input: str = ""
    cwd: str | None = None
    notify: bool = False
    output: str | None = ""
    # "This run on Codex": every agent part that names no provider of its own
    # runs on this one. Judges are exempt (circuits.start_run says why).
    provider: str | None = None
    # Set when the Flow was loaded from a Queue idea, so the run closes that
    # idea out the way a Plan/Implement dispatch does.
    idea_id: str | None = None
    # A Schedule card's routine id: run only that Schedule's chain.
    trigger: str | None = None


@app.post("/api/flows/{flow_id}/run")
def api_flow_run(flow_id: str, req: FlowRunReq):
    try:
        return flows.run_flow(flow_id, req.input, cwd=req.cwd,
                              notify=req.notify, output=req.output or "",
                              provider=req.provider,
                              idea_id=req.idea_id,
                              vault_destination=req.vault_destination,
                              vault_context=req.vault_context,
                              trigger=req.trigger)
    except KeyError:
        raise HTTPException(404, "unknown flow")
    except ValueError as e:
        raise HTTPException(400, str(e))


class IdeaFlowReq(BaseModel):
    template: str = flows.DEFAULT_IDEA_TEMPLATE


@app.post("/api/ideas/{idea_id}/flow")
def api_idea_flow(idea_id: str, req: IdeaFlowReq):
    """Load a Queue idea into the Forge as its own editable Flow."""
    try:
        return flows.flow_for_idea(idea_id, req.template)
    except KeyError:
        raise HTTPException(404, "unknown idea")
    except ValueError as e:
        raise HTTPException(400, str(e))


class FlowApprovalReq(BaseModel):
    approved: bool
    note: str | None = ""


@app.post("/api/flows/{flow_id}/archive")
def api_flow_archive(flow_id: str):
    try:
        return flows.archive_flow(flow_id)
    except KeyError:
        raise HTTPException(404, "unknown flow")


@app.post("/api/flows/{flow_id}/restore")
def api_flow_restore(flow_id: str):
    try:
        return flows.restore_flow(flow_id)
    except KeyError:
        raise HTTPException(404, "unknown flow")


# ---------- A code card's code: what it does, the code, changes by instruction ----

@app.get("/api/forge/code")
def api_forge_code(request: Request, path: str = "", command: str = "", cwd: str = ""):
    """The file a card runs or points at, the description it opens with,
    and its recent changes (server/cardcode.py). A Program card sends its
    command and folder; a source card sends its path. Over the network only
    what a source preview may show (cardcode.NotShown, 403)."""
    try:
        return cardcode.view(path=path, command=command, cwd=cwd, local=_at_the_keyboard(request))
    except cardcode.NotShown as e:
        raise HTTPException(403, str(e))
    except cardcode.CodeError as e:
        raise HTTPException(400, str(e))


class CodeChangeReq(BaseModel):
    path: str
    instruction: str
    flow_id: str = ""
    card_id: str = ""
    card: str = ""
    flow: str = ""


@app.post("/api/forge/code/change")
def api_forge_code_change(request: Request, req: CodeChangeReq):
    """Back the file up and start the session that changes it as typed."""
    try:
        return cardcode.change(req.path, req.instruction, flow_id=req.flow_id,
                               card_id=req.card_id, card=req.card, flow=req.flow,
                               local=_at_the_keyboard(request))
    except cardcode.NotShown as e:
        raise HTTPException(403, str(e))
    except cardcode.CodeError as e:
        raise HTTPException(400, str(e))


@app.get("/api/forge/code/change/{cid}")
def api_forge_code_change_status(request: Request, cid: str):
    try:
        return cardcode.change_status(cid, local=_at_the_keyboard(request))
    except cardcode.NotShown as e:
        raise HTTPException(403, str(e))
    except cardcode.CodeError as e:
        raise HTTPException(404, str(e))


@app.post("/api/forge/code/change/{cid}/undo")
def api_forge_code_change_undo(request: Request, cid: str):
    try:
        return cardcode.undo(cid, local=_at_the_keyboard(request))
    except cardcode.NotShown as e:
        raise HTTPException(403, str(e))
    except cardcode.CodeError as e:
        raise HTTPException(400, str(e))


# ---------- The Forge's one list: everything that runs on this Mac ---------

@app.get("/api/forge/everything")
def api_forge_everything():
    """Every Flow, routine, launchd job, Claude task file and working
    session, as one list (server/runlist.py)."""
    return runlist.everything()


def _forge_err(e):
    if isinstance(e, (KeyError, FileNotFoundError)):
        return HTTPException(404, f"not found: {e}")
    return HTTPException(400, str(e))


@app.get("/api/forge/programs/{run_key}/runs")
def api_forge_program_runs(run_key: str, offset: int = 0, limit: int = 50):
    """A Program card's runs, newest first (its run key is its history)."""
    if not circuits.RUN_KEY.fullmatch(run_key):
        raise HTTPException(400, "not a run key")
    return routinerun.runs(run_key, offset=offset, limit=limit)


@app.get("/api/forge/programs/{run_key}/runs/{run_id}/log")
def api_forge_program_log(run_key: str, run_id: str):
    rec = routinerun.get(run_id)
    if not rec or rec.get("routine_id") != run_key:
        raise HTTPException(404, "unknown run")
    try:
        return {"run": rec, "files": routinerun.log_files(run_id)}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/forge/launchd")
def api_forge_launchd(path: str, archived: bool = False):
    try:
        return launchdjobs.detail(path, archived=archived)
    except (ValueError, KeyError, FileNotFoundError) as e:
        raise _forge_err(e)


class LaunchdSaveReq(BaseModel):
    path: str
    xml: str | None = None
    fields: dict | None = None


@app.put("/api/forge/launchd")
def api_forge_launchd_save(req: LaunchdSaveReq):
    try:
        return launchdjobs.save(req.path, xml=req.xml, fields=req.fields)
    except (ValueError, KeyError, FileNotFoundError) as e:
        raise _forge_err(e)


class LaunchdActReq(BaseModel):
    path: str


@app.post("/api/forge/launchd/{action}")
def api_forge_launchd_act(action: str, req: LaunchdActReq):
    acts = {"pause": lambda p: launchdjobs.set_paused(p, True),
            "resume": lambda p: launchdjobs.set_paused(p, False),
            "run": launchdjobs.run_now, "archive": launchdjobs.archive,
            "restore": launchdjobs.restore, "adopt": adopt.adopt_launchd}
    if action not in acts:
        raise HTTPException(404, "unknown action")
    try:
        return acts[action](req.path)
    except (ValueError, KeyError, FileNotFoundError) as e:
        raise _forge_err(e)


@app.get("/api/forge/tasks/{name}")
def api_forge_task(name: str, archived: bool = False):
    try:
        return claudetasks.read(name, archived=archived)
    except (ValueError, KeyError, FileNotFoundError) as e:
        raise _forge_err(e)


class TaskSaveReq(BaseModel):
    text: str
    archived: bool = False


@app.put("/api/forge/tasks/{name}")
def api_forge_task_save(name: str, req: TaskSaveReq):
    try:
        return claudetasks.save(name, req.text, archived=req.archived)
    except (ValueError, KeyError, FileNotFoundError) as e:
        raise _forge_err(e)


class TaskActReq(BaseModel):
    daily_at: str | None = None
    weekday: str | None = None      # with daily_at: once a week, on that day
    every_hours: float | None = None
    cwd: str | None = None


@app.post("/api/forge/tasks/{name}/{action}")
def api_forge_task_act(name: str, action: str, req: TaskActReq):
    try:
        if action == "archive":
            return claudetasks.archive(name)
        if action == "restore":
            return claudetasks.restore(name)
        if action == "adopt":
            return adopt.adopt_task(name, daily_at=req.daily_at,
                                    every_hours=req.every_hours, cwd=req.cwd or "",
                                    weekday=req.weekday)
    except (ValueError, KeyError, FileNotFoundError) as e:
        raise _forge_err(e)
    raise HTTPException(404, "unknown action")


class AdoptLoopsReq(BaseModel):
    dry_run: bool = True


@app.post("/api/forge/adopt/loops")
def api_forge_adopt_loops(req: AdoptLoopsReq):
    """Turn every command routine into Program cards (server/adopt.py).
    dry_run (the default) says what would change and changes nothing."""
    try:
        return {"results": adopt.adopt_all_command_routines(dry_run=req.dry_run)}
    except (ValueError, KeyError) as e:
        raise _forge_err(e)


@app.post("/api/flows/runs/{run_id}/approval/{stage_id}")
def api_flow_approval(run_id: str, stage_id: str, req: FlowApprovalReq):
    try:
        return _run_with_result(circuits.decide_approval(
            run_id, stage_id, req.approved, req.note or ""))
    except KeyError:
        raise HTTPException(404, "unknown run or approval")
    except ValueError as e:
        raise HTTPException(409, str(e))

@app.get("/api/vault/status")
def api_vault_status():
    return vault.status()


@app.get("/api/vault/search")
def api_vault_search(q: str, limit: int = 10):
    return {"hits": vault.search(q, limit=max(1, min(limit, 30)))}


@app.get("/api/vault/note")
def api_vault_note(path: str):
    try:
        from . import vaultwrite
        text = vault.note_text(path)
        return {"path": path, "text": text, "sha256": vaultwrite.digest(text)}
    except ValueError as e:
        raise HTTPException(400, str(e))
    except OSError:
        raise HTTPException(404, "note not found")


class VaultCaptureReq(BaseModel):
    title: str
    text: str
    destination: str | None = None
    context: str | None = None


class VaultUpdateReq(BaseModel):
    path: str
    text: str
    expected_hash: str
    destination: str | None = None


@app.get("/api/vault/destinations")
def api_vault_destinations():
    from . import vaultwrite
    return {"destinations": vaultwrite.destinations(),
            "default_destination": settings.get("vault_default_destination") or ""}


@app.post("/api/vault/capture")
def api_vault_capture(req: VaultCaptureReq):
    from . import vaultwrite
    try:
        return vaultwrite.capture(req.title, req.text, req.destination, req.context)
    except (ValueError, OSError) as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/vault/update")
def api_vault_update(req: VaultUpdateReq):
    from . import vaultwrite
    try:
        return vaultwrite.update(req.path, req.text, req.expected_hash, req.destination)
    except (ValueError, OSError) as exc:
        raise HTTPException(409, str(exc))


@app.get("/api/vault/resolve")
def api_vault_resolve(ref: str, from_path: str | None = None):
    """Resolve one [[wikilink]] the way Obsidian does — by exact stem."""
    hit = vault.resolve_ref(ref, from_path=from_path)
    if hit is None:
        raise HTTPException(404, "no note named " + ref)
    return hit


@app.get("/api/vault/stems")
def api_vault_stems():
    """Every note name, so a rendered page can mark its dead links without
    one request per link — an index page carries thousands."""
    return {"stems": vault.known_stems()}


# ------------------------------------------------------------- definitions

@app.get("/api/define")
def api_define(term: str, destination: str = "", context: str = ""):
    with admission.cpu("define"):
        try:
            return define.lookup(term, destination=destination, context=context)
        except define.DefineError as e:
            raise HTTPException(400, str(e))


class DefineReq(BaseModel):
    term: str
    destination: str = ""
    context: str = ""
    source_id: str = ""
    # The passage the term was selected in. A caller that KNOWS the source -
    # the note on screen, an article a lookup came from - hands it in and it
    # always survives retrieval, instead of competing with the whole vault
    # for a slot (see define._context).
    text: str = ""
    path: str = ""
    label: str = ""


@app.post("/api/define")
def api_define_post(req: DefineReq):
    src = None
    if (req.text or "").strip():
        src = {"text": req.text, "path": req.path, "label": req.label,
               "source_id": req.source_id}
    with admission.cpu("define"):
        try:
            return define.lookup(req.term, source=src, destination=req.destination,
                                 context=req.context)
        except define.DefineError as e:
            raise HTTPException(400, str(e))


@app.get("/api/define/status")
def api_define_status():
    return define.status()


class SourceReq(BaseModel):
    term: str
    destination: str = ""
    context: str = ""


@app.post("/api/define/source")
def api_define_source(req: SourceReq):
    """Rung 4: the only rung allowed to write citations, because it is the
    only one that actually goes and reads them."""
    term = define.clean_term(req.term)
    if not term:
        raise HTTPException(400, "that selection is not a term")
    try:
        spec = define._destination(req.destination, req.context, "definition", for_model=True)
        jid = jobs.launch(define.source_prompt(term, spec["id"]), cwd=str(ROOT),
                          meta={"define_term": term, "vault_destination": spec["id"]},
                          vault_destination=spec["id"], vault_context=req.context,
                          subject=term,
                          about=(f"Source a definition of '{term}': browse "
                                 "for it, cite only what could be fetched, "
                                 "and bank the card as a vault page."))
    except define.DefineError as e:
        raise HTTPException(400, str(e))
    except ValueError as e:
        raise HTTPException(429, str(e))
    return {"job_id": jid}


class AskReq(BaseModel):
    question: str


@app.post("/api/vault/ask")
def api_vault_ask(req: AskReq):
    q = (req.question or "").strip()
    if not q:
        raise HTTPException(400, "empty question")
    try:
        return vault.ask(q)
    except Exception as e:  # noqa: BLE001 — surface backend failures
        raise HTTPException(502, str(e)[:400])


@app.get("/api/vault/person/{pid}")
def api_vault_person(pid: str):
    detail = crm.get_person(pid)
    if not detail:
        raise HTTPException(404, "unknown person")
    return {"notes": vault.person_notes(detail["person"]["name"])}


@app.get("/api/circuits")
def api_circuits():
    return {"circuits": circuits.list_circuits()}


class CircuitReq(BaseModel):
    id: str | None = None
    name: str
    description: str | None = ""
    stages: list[dict]


@app.post("/api/circuits")
def api_circuits_save(req: CircuitReq):
    try:
        return circuits.save_circuit(req.dict())
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/circuits/{cid}")
def api_circuits_delete(cid: str):
    try:
        circuits.delete_circuit(cid)
    except KeyError:
        raise HTTPException(404, "unknown circuit")
    return {"deleted": cid}


class CircuitStagesReq(BaseModel):
    # stage id -> the tray's editable fields (model / extra / mode /
    # read_only / min_grade / max_retries); see circuits.apply_overrides.
    stages: dict[str, dict]


@app.post("/api/circuits/{cid}/stages")
def api_circuit_stages(cid: str, req: CircuitStagesReq):
    """Bake the Run tray's stage edits into the definition — "save as
    default", so the next run starts where this one was tuned to."""
    try:
        return circuits.update_stages(cid, req.stages)
    except KeyError:
        raise HTTPException(404, "unknown circuit")
    except ValueError as e:
        raise HTTPException(400, str(e))


class CircuitRunReq(BaseModel):
    vault_destination: str | None = None
    vault_context: str | None = None
    input: str
    cwd: str | None = None
    notify: bool = False
    stages: dict[str, dict] | None = None      # per-run stage tray edits
    provider: str | None = None                # run-level provider (FlowRunReq)


@app.post("/api/circuits/{cid}/run")
def api_circuits_run(cid: str, req: CircuitRunReq):
    try:
        return circuits.start_run(cid, req.input, cwd=req.cwd,
                                  notify=req.notify, overrides=req.stages,
                                  provider=req.provider,
                                  vault_destination=req.vault_destination,
                                  vault_context=req.vault_context)
    except KeyError:
        raise HTTPException(404, "unknown circuit")
    except ValueError as e:
        raise HTTPException(400, str(e))


def _run_with_result(run):
    """Attach the surfaced final result (last stage's report + built path)
    so the run row can show the outcome without opening a stage terminal."""
    run = dict(run)
    run["result"] = circuits.run_result(run)
    return run


@app.get("/api/circuits/runs")
def api_circuit_runs(limit: int = 40):
    return {"runs": [_run_with_result(r) for r in circuits.list_runs(limit)]}


@app.get("/api/circuits/runs/{rid}")
def api_circuit_run(rid: str):
    run = circuits.get_run(rid)
    if not run:
        raise HTTPException(404, "unknown run")
    return _run_with_result(run)


@app.post("/api/circuits/runs/{rid}/cancel")
def api_circuit_run_cancel(rid: str):
    try:
        return circuits.cancel_run(rid)
    except KeyError:
        raise HTTPException(404, "unknown run")
    except ValueError as e:
        raise HTTPException(409, str(e))


class RevealReq(BaseModel):
    path: str


@app.post("/api/reveal")
def api_reveal(req: RevealReq):
    """Open a circuit's built path in Finder on this Mac. Restricted to
    paths that are an actual circuit-run working directory, so the endpoint
    can only surface folders Vira itself worked in."""
    import subprocess
    raw = (req.path or "").strip()
    if not raw:
        raise HTTPException(400, "no path")
    known = {r.get("cwd") for r in circuits.list_runs(200) if r.get("cwd")}
    target = Path(raw).expanduser()
    if raw not in known and str(target) not in known:
        raise HTTPException(403, "not a known circuit working directory")
    if not target.exists():
        raise HTTPException(404, "path no longer exists")
    args = ["open", str(target)] if target.is_dir() \
        else ["open", "-R", str(target)]
    try:
        subprocess.run(args, check=True, timeout=10)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired,
            OSError) as e:
        raise HTTPException(500, f"could not open: {e}")
    return {"ok": True, "path": str(target)}


@app.get("/api/routines")
def api_routines():
    return {"routines": routines.list_routines()}


class RoutineReq(BaseModel):
    name: str | None = None
    kind: str | None = None
    prompt: str | None = None
    circuit_id: str | None = None
    model: str | None = None
    mode: str | None = None
    cwd: str | None = None
    description: str | None = None
    every_hours: float | None = None
    daily_at: str | None = None
    weekday: str | None = None      # with daily_at: once a week; "" clears it
    enabled: bool | None = None
    notify: bool | None = None
    # kind "command" only (routines._command_fields validates them)
    command: list[str] | str | None = None
    env: dict[str, str] | None = None
    output_log: str | None = None
    watch_logs: list[str] | None = None
    # kind "circuit": the cards this Schedule is wired to
    targets: list[str] | None = None


@app.post("/api/routines")
def api_routines_add(req: RoutineReq):
    try:
        return routines.save_routine(req.dict())
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.put("/api/routines/{rid}")
def api_routines_update(rid: str, req: RoutineReq):
    try:
        return routines.save_routine(req.dict(exclude_unset=True), rid=rid)
    except KeyError:
        raise HTTPException(404, "unknown routine")
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/routines/{rid}")
def api_routines_delete(rid: str):
    try:
        routines.delete_routine(rid)
    except KeyError:
        raise HTTPException(404, "unknown routine")
    return {"deleted": rid}


@app.post("/api/routines/{rid}/archive")
def api_routines_archive(rid: str):
    try:
        return routines.archive_routine(rid)
    except KeyError:
        raise HTTPException(404, "unknown routine")


@app.post("/api/routines/{rid}/restore")
def api_routines_restore(rid: str):
    try:
        return routines.restore_routine(rid)
    except KeyError:
        raise HTTPException(404, "unknown routine")


@app.post("/api/routines/{rid}/run")
def api_routines_run(rid: str):
    r = routines.get_routine(rid)
    if not r:
        raise HTTPException(404, "unknown routine")
    try:
        return routines.dispatch(r)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/routines/background")
def api_routines_background():
    """Every launchd job on this Mac (server/launchdjobs.py inventory)."""
    return launchdjobs.inventory()


@app.get("/api/routines/{rid}/runs")
def api_routine_runs(rid: str, offset: int = 0, limit: int = 50):
    if not routines.get_routine(rid):
        raise HTTPException(404, "unknown routine")
    return routinerun.runs(rid, offset=offset, limit=limit)


@app.get("/api/routines/{rid}/runs/{run_id}/log")
def api_routine_run_log(rid: str, run_id: str):
    rec = routinerun.get(run_id)
    if not rec or rec.get("routine_id") != rid:
        raise HTTPException(404, "unknown run")
    try:
        return {"run": rec, "files": routinerun.log_files(run_id)}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/routines/{rid}/hood")
def api_routine_hood(rid: str):
    r = routines.get_routine(rid)
    if not r:
        raise HTTPException(404, "unknown routine")
    return routinesrc.hood(r)


class HoodEditReq(BaseModel):
    part: str
    text: str


@app.post("/api/routines/{rid}/hood")
def api_routine_hood_edit(rid: str, req: HoodEditReq):
    r = routines.get_routine(rid)
    if not r:
        raise HTTPException(404, "unknown routine")
    try:
        return routinesrc.apply_part(r, req.part, req.text)
    except routinesrc.EditError as e:
        raise HTTPException(400, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


class HoodRevertReq(BaseModel):
    module: str
    to: str = "backup"        # backup | shipped


@app.post("/api/routines/{rid}/hood/revert")
def api_routine_hood_revert(rid: str, req: HoodRevertReq):
    if not routines.get_routine(rid):
        raise HTTPException(404, "unknown routine")
    try:
        if req.to == "shipped":
            return routinesrc.restore_shipped(req.module)
        return routinesrc.revert(req.module)
    except routinesrc.EditError as e:
        raise HTTPException(400, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


class RestartReq(BaseModel):
    mode: str = "when_idle"
    operation: str = "restart"


@app.get("/api/restart")
def api_restart_status():
    return restart.coordinator.status()


@app.post("/api/restart")
def api_restart(req: RestartReq):
    try:
        return restart.coordinator.request(req.mode, req.operation)
    except ValueError as exc:
        raise HTTPException(409, str(exc))


@app.post("/api/restart/cancel")
def api_restart_cancel():
    try:
        return restart.coordinator.cancel()
    except ValueError as exc:
        raise HTTPException(409, str(exc))


@app.get("/api/radar")
def api_radar():
    return radar.compose()


@app.post("/api/radar/groupings/refresh")
def api_radar_refresh():
    import threading as _t
    _t.Thread(target=radar.refresh_groupings, daemon=True,
              name="vira-groupings-refresh").start()
    return {"refreshing": True}


class DismissGroupingReq(BaseModel):
    key: str
    restore: bool = False


@app.post("/api/radar/dismiss")
def api_radar_dismiss(req: DismissGroupingReq):
    radar.dismiss(req.key, restore=req.restore)
    return {"ok": True}


@app.post("/api/reconnect/refresh")
def api_reconnect_refresh():
    import threading as _t
    _t.Thread(target=reconnect.refresh, daemon=True,
              name="vira-pivot-scout").start()
    return {"refreshing": True}


@app.post("/api/reconnect/dismiss")
def api_reconnect_dismiss(req: DismissGroupingReq):
    reconnect.dismiss(req.key, restore=req.restore)
    return {"ok": True}


# ---------- orphan-work sweeper (unlanded worktrees/branches, Work > Live) ----------

class OrphanKeyReq(BaseModel):
    key: str


class OrphanResumeReq(OrphanKeyReq):
    prompt: str | None = None
    model: str | None = None
    provider: str | None = None
    mode: str | None = None
    read_only: bool = False


class OrphanDiscardReq(BaseModel):
    key: str
    force: bool = False


def _orphan_item(key):
    return next((it for it in orphanwork.compose()["items"] if it["key"] == key),
               None)


@app.get("/api/orphanwork")
def api_orphanwork():
    return orphanwork.compose()


@app.post("/api/orphanwork/refresh")
def api_orphanwork_refresh():
    orphanwork.refresh()
    return orphanwork.compose()


@app.post("/api/orphanwork/dismiss")
def api_orphanwork_dismiss(req: DismissGroupingReq):
    orphanwork.dismiss(req.key, restore=req.restore)
    return {"ok": True}


@app.post("/api/orphanwork/resume")
def api_orphanwork_resume(req: OrphanResumeReq):
    """Resume the selected workstream in its worktree."""
    it = _orphan_item(req.key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    try:
        jid = orphanwork.resume(it, prompt=req.prompt, model=req.model,
                                provider=req.provider, mode=req.mode,
                                read_only=req.read_only)
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"job_id": jid}


@app.get("/api/orphanwork/context")
def api_orphanwork_context(key: str):
    """Everything known about one unlanded item, unsummarized."""
    it = _orphan_item(key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    return orphanwork.context(it)


@app.get("/api/orphanwork/visual")
def api_orphanwork_visual(key: str, path: str):
    """One real raster artifact made by an unlanded branch."""
    it = _orphan_item(key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    p = orphanwork.visual_path(it, path)
    if not p:
        raise HTTPException(404, "no such review visual")
    return FileResponse(p, media_type=orphanwork.visual_mime(p),
                        headers={"Cache-Control": "no-store",
                                 "X-Content-Type-Options": "nosniff"})


@app.get("/api/orphanwork/failures")
def api_orphanwork_failures(key: str):
    """Why this branch's sessions stopped — deterministic, no model call."""
    it = _orphan_item(key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    branch = it.get("branch") or ""
    fails = sessiondiag.failures_for_branch(branch)
    return {"branch": branch,
            "repeated": sessiondiag.repeated_kind(fails),
            "failures": [{k: v for k, v in f.items()
                          if k not in ("output_tail", "runner_tail")}
                         for f in fails]}


@app.get("/api/orphanwork/resume-prompt")
def api_orphanwork_resume_prompt(key: str):
    """Orphanwork resume prompt."""
    it = _orphan_item(key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    return {"prompt": orphanwork.resume_prompt(it),
            "cwd": it.get("worktree") or str(ROOT)}


@app.post("/api/orphanwork/merge")
def api_orphanwork_merge(req: OrphanKeyReq):
    """Merge through scripts/branch.sh and its preflight checks."""
    it = _orphan_item(req.key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    if it.get("kind") == "unpushed":
        raise HTTPException(409, "main has nothing to merge — it needs a push")
    try:
        orphanwork.require_action_branch(it["branch"])
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    slug = it["branch"].split("/", 1)[-1]
    ok, detail = orphanwork.merge(slug)
    if not ok:
        raise HTTPException(409, detail)
    return {"started": True}


@app.post("/api/orphanwork/discard")
def api_orphanwork_discard(req: OrphanDiscardReq):
    it = _orphan_item(req.key)
    if it is None:
        raise HTTPException(404, "no such orphan-work item")
    if it.get("kind") == "unpushed":
        raise HTTPException(409, "main can't be discarded")
    try:
        orphanwork.require_action_branch(it["branch"])
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    slug = it["branch"].split("/", 1)[-1]
    ok, detail = orphanwork.discard(slug, force=req.force)
    if not ok:
        raise HTTPException(409, detail)
    return {"started": True}


# ---------- World (the temporal graph over every local source) ----------

@app.get("/api/lands")
def api_lands(q: str = "", kind: str = "all", page: int = 0,
              near: str = "", overview: bool = False):
    if kind not in ("all", *lands.KINDS) or len(q) > 160 or len(near) > 4096:
        raise HTTPException(400, "Invalid World search")
    result = lands.explore(q, kind, page, near, overview)
    return JSONResponse(landroutes.landgraph.locate(result, q),
                        headers={"Cache-Control": "private, no-store"})


@app.get("/api/world")
def api_world(at: str | None = None, axis: str = "valid",
              kinds: str = ""):
    try:
        with admission.cpu("world.graph"):
            return Response(content=worldgraph.encoded(
                at=at, axis=axis,
                kinds=[part for part in kinds.split(",") if part.strip()]),
                media_type="application/json")
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.get("/api/world/display")
def api_world_display(request: Request, ticket: str = "", refresh: bool = False):
    result = worldgraph.display.poll(ticket, refresh=refresh)
    headers = {"Cache-Control": "no-store", "Vary": "Accept-Encoding"}
    if isinstance(result, dict):
        return JSONResponse(result, headers=headers)
    if "gzip" in request.headers.get("accept-encoding", ""):
        headers["Content-Encoding"] = "gzip"
    else:
        result = gzip.decompress(result)
    return Response(content=result, media_type="application/json", headers=headers)


@app.get("/api/world/node/{node_id}")
def api_world_node(node_id: str):
    detail = worldgraph.node_detail(node_id)
    if not detail:
        raise HTTPException(404, "not in the World graph")
    return detail


@app.post("/api/world/refresh")
def api_world_refresh():
    """Refresh both derived inputs without making World a third store."""
    atlas.refresh()
    threading.Thread(target=vault.scan_once, daemon=True,
                     name="vira-world-vault-refresh").start()
    return {"refreshing": True}


# Subsets: a slice of the World saved by recipe and laid out on its own
# (server/worldsubsets.py). The galaxy picks the members with its own filter
# code; the server fits the layout and finds the clusters.

class WorldSubsetReq(BaseModel):
    name: str | None = None
    recipe: dict | None = None
    stats: dict | None = None


class WorldSubsetLayoutReq(BaseModel):
    ids: list[str]


@app.get("/api/world/subsets")
def api_world_subsets():
    return {"subsets": worldsubsets.list_all()}


@app.post("/api/world/subsets")
def api_world_subset_create(req: WorldSubsetReq):
    try:
        row = worldsubsets.create(req.name, req.recipe, req.stats)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"subset": row, "subsets": worldsubsets.list_all()}


@app.post("/api/world/subsets/layout")
def api_world_subset_layout(req: WorldSubsetLayoutReq):
    # A fresh projection and a label-propagation pass: seconds of pure
    # Python/numpy at the largest subset, so it shares the CPU gate.
    with admission.cpu("world.subset"):
        return worldsubsets.layout(req.ids)


@app.put("/api/world/subsets/{subset_id}")
def api_world_subset_update(subset_id: str, req: WorldSubsetReq):
    try:
        row = worldsubsets.update(subset_id, name=req.name,
                                  recipe=req.recipe, stats=req.stats)
    except KeyError:
        raise HTTPException(404, "unknown subset")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"subset": row, "subsets": worldsubsets.list_all()}


@app.delete("/api/world/subsets/{subset_id}")
def api_world_subset_delete(subset_id: str):
    try:
        return {"subsets": worldsubsets.delete(subset_id)}
    except KeyError:
        raise HTTPException(404, "unknown subset")


# ---------- the Showroom (every draft branch as a card) ----------

class ShowroomBranchReq(BaseModel):
    branch: str


def _showroom_call(fn, *args):
    """Map permission, unknown-branch and state errors to HTTP responses."""
    try:
        return fn(*args)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except KeyError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(409, str(e))


@app.get("/api/showroom")
def api_showroom():
    return showroom.compose()


@app.post("/api/showroom/refresh")
def api_showroom_refresh():
    showroom.refresh()
    return showroom.compose()


@app.get("/api/showroom/context")
def api_showroom_context(branch: str):
    """The full read behind one card."""
    return _showroom_call(showroom.context, branch)


@app.post("/api/showroom/serve")
def api_showroom_serve(req: ShowroomBranchReq):
    return _showroom_call(showroom.serve, req.branch)


@app.post("/api/showroom/stop")
def api_showroom_stop(req: ShowroomBranchReq):
    return _showroom_call(showroom.stop, req.branch)


@app.post("/api/showroom/cleanup")
def api_showroom_cleanup(req: ShowroomBranchReq):
    return _showroom_call(showroom.cleanup, req.branch)


# ---------- contact atlas (legacy API + materialized CRM projection) -----

@app.get("/api/atlas")
def api_atlas(vault: bool = False):
    """The cached materialized graph — never rebuilt per request.
    `?vault=1` merges the wiki overlay (people beyond the CRM)."""
    return atlas.compose(vault=vault)


class AtlasRefreshReq(BaseModel):
    narrate: bool = False


@app.post("/api/atlas/refresh")
def api_atlas_refresh(req: AtlasRefreshReq | None = None):
    atlas.refresh(narrate=bool(req and req.narrate))
    return {"refreshing": True}


class CircleRefreshReq(BaseModel):
    force: bool = False


class CircleLabelReq(BaseModel):
    label: str


@app.get("/api/atlas/circles")
def api_atlas_circles():
    """Every circle the store knows — name, why, size, read state."""
    return {"circles": circles.list_all(), "status": circles.status()}


@app.post("/api/atlas/circles/refresh")
def api_atlas_circles_refresh(req: CircleRefreshReq | None = None):
    """Run a sync pass now (in a thread — a pass may spend model calls)."""
    circles.sync_async(force=bool(req and req.force))
    return {"refreshing": True}


@app.get("/api/atlas/circles/{sid}")
def api_atlas_circle(sid: str):
    out = circles.circle(sid)
    if not out:
        raise HTTPException(404, "unknown circle")
    return out


@app.post("/api/atlas/circles/{sid}/reread")
def api_atlas_circle_reread(sid: str):
    """Read this one circle again, whatever its evidence says."""
    if not circles.circle(sid):
        raise HTTPException(404, "unknown circle")
    circles.sync_async(force=True, limit=1, sids=[sid])
    return {"refreshing": True}


@app.post("/api/atlas/circles/{sid}/rename")
def api_atlas_circle_rename(sid: str, req: CircleLabelReq):
    try:
        c = circles.rename(sid, req.label)
    except ValueError as e:
        raise HTTPException(404, str(e))
    # the client patches clusters + lenses in place, the group-edit shape
    out = atlas._overlay_payload()
    out["circle"] = c
    return out


@app.get("/api/atlas/node/{pid}")
def api_atlas_node(pid: str, vault: bool = False):
    detail = atlas.node_detail(pid, vault=vault)
    if not detail:
        raise HTTPException(404, "not in the atlas")
    return detail


class GroupLabelReq(BaseModel):
    label: str


class GroupAssignReq(BaseModel):
    pid: str
    group: str = ""          # gid or derived cid; "" = ungroup


@app.post("/api/atlas/groups")
def api_atlas_group_create(req: GroupLabelReq):
    try:
        return atlas.group_create(req.label)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/atlas/groups/{gid}/rename")
def api_atlas_group_rename(gid: str, req: GroupLabelReq):
    try:
        return atlas.group_rename(gid, req.label)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/atlas/groups/{gid}/dissolve")
def api_atlas_group_dissolve(gid: str):
    try:
        return atlas.group_dissolve(gid)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/atlas/groups/assign")
def api_atlas_group_assign(req: GroupAssignReq):
    try:
        return atlas.group_assign(req.pid, req.group)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/person/{pid}/atlas-groups")
def api_person_atlas_groups(pid: str):
    """The person page's Groups row — current group + the movable set."""
    return atlas.person_groups(pid)


@app.get("/api/atlas/face/{pid}")
def api_atlas_face(pid: str):
    """Best face for a node: AddressBook contact photo, else the
    best-scoring media-index crop (cached). 404 = letter-tile fallback."""
    p = photos.photo_path(pid)
    if not p:
        p = atlas.face_crop(pid)
    if not p:
        raise HTTPException(404, "no face on file")
    return FileResponse(p, media_type="image/jpeg",
                        headers={"cache-control": "max-age=86400"})


class JudgeReq(BaseModel):
    model: str | None = None


@app.post("/api/judge/{jid}")
def api_judge(jid: str, req: JudgeReq | None = None):
    try:
        judge_jid = judge.launch_judge(
            jid, model=(req.model if req else None))
    except KeyError:
        raise HTTPException(404, "unknown job")
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"judge_job_id": judge_jid}


class IdeaApproveReq(BaseModel):
    # Refused, never ignored (the branch.sh serve-flags rule). This route
    # started the plan-build-judge Flow on `build: true` until 2026-09-10;
    # that path graded the wrong tree (the judge diffed the live checkout,
    # not the build's worktree) and could mint a second branch on a retry.
    # The Queue's button now approves here and dispatches ONE ordinary
    # Implement session through /api/actions/run, with the idea's saved
    # plan in the prompt (dispatchIdeaRun in app.js). A caller still asking
    # for a build is told where it lives rather than silently approved
    # without one.
    build: bool = False


@app.post("/api/ideas/{idea_id}/approve")
def api_idea_approve(idea_id: str, req: IdeaApproveReq | None = None):
    """Approve a Vira-proposed idea: proposed -> open. Nothing on this route
    starts a Flow, launches a session or merges anything - Approve & build
    is approve-then-dispatch on the client, the same Implement session the
    Implement button makes, placed on its own branch by session.launch."""
    if req is not None and req.build:
        raise HTTPException(400, "this route only approves; build by "
                            "dispatching an Implement session through "
                            "/api/actions/run (the Queue's button does)")
    try:
        item = ideas.update(idea_id, status="open")
    except KeyError:
        raise HTTPException(404, "unknown idea")
    return {"idea": item}


@app.post("/api/ideas/{idea_id}/defer")
def api_idea_defer(idea_id: str):
    """Defer a Vira-proposed idea: proposed -> deferred. Not now, but kept
    — it leaves the queue for Record > Deferred & Dropped, and the muse
    keeps seeing it so tomorrow's proposals do not repeat it."""
    try:
        from datetime import date as _date
        return ideas.stamp_note(idea_id,
                                f"deferred by the owner "
                                f"{_date.today().isoformat()}",
                                status="deferred")
    except KeyError:
        raise HTTPException(404, "unknown idea")


@app.post("/api/ideas/{idea_id}/decline")
def api_idea_decline(idea_id: str):
    try:
        from datetime import date as _date
        return ideas.stamp_note(idea_id,
                                f"declined by the owner "
                                f"{_date.today().isoformat()}",
                                status="dropped")
    except KeyError:
        raise HTTPException(404, "unknown idea")


# ---------- updates (pull + restart when the remote is ahead) ----------

@app.get("/api/update")
def api_update(fetch: bool = False):
    return update.status(fetch=fetch)


@app.post("/api/update/apply")
def api_update_apply():
    try:
        return restart.coordinator.request("when_idle", "update")
    except ValueError as e:
        raise HTTPException(409, str(e))


@app.get("/api/instance")
def api_instance():
    """Lightweight runtime identity, also used to coordinate account workers.
    `work` is what runs inside this process right now (runtimework), so
    Fleet can show it beside the sessions."""
    return dict(instance.metadata(), work=runtimework.snapshot())


# ---------- config ----------

@app.get("/api/config")
def api_config():
    cfg = suggest.config()
    cfg["api_key_present"] = bool(__import__("os").environ.get(cfg["api_key_env"]))
    cfg["owner_name"] = settings.raw().get("owner_name", "")
    cfg["graph_email"] = settings.raw().get("graph_email", "")
    cfg["fixture_mode"] = settings.fixture_mode()
    cfg["instance"] = instance.metadata()
    cfg["sandbox"] = settings.sandboxed()
    # Demo mode stubs the calls that reach the real OS, so what is on screen
    # is partly simulated. That MUST be visible in the badge — an unlabelled
    # simulation is worse than no simulation.
    cfg["demo"] = settings.demo()
    # Deterministic AI-backend health, for the header banner. Compact: the
    # client shows a bar only when state == "red".
    cfg["ai_health"] = aihealth.summary()
    return cfg


# ---------- AI-backend health (the deterministic self-check) ----------

@app.get("/api/health/ai")
def api_health_ai():
    """Latest deterministic health probe + recent state transitions. No model
    call — safe to poll cheaply from the client."""
    return {"latest": aihealth.last_state(), "history": aihealth.history()}


@app.get("/api/health/loop")
def api_health_loop():
    """Event-loop responsiveness: current lag, every stall recorded since
    boot with the thread stacks caught mid-stall, the CPU admission gate's
    counters, and the background tagger's state.

    This endpoint is the answer to a specific hole. On 2026-07-27 the
    server went dark for stretches of 15 to 90 seconds and left NOTHING
    behind — uvicorn's access log carries no timestamps, so the gap in it
    was unreadable, and diagnosing it took a live reproduction days later.
    A stall now names itself, in the log and here."""
    return {**loopwatch.watcher.snapshot(),
            "idea_indexer": idea_indexer.state()}


@app.post("/api/health/ai/recheck")
def api_health_recheck():
    """Force a probe now (Settings button). Alerts the owner if it finds red."""
    res = aihealth.probe(write=True)
    aihealth.maybe_alert(res)
    return res


# ---------- source health (the "looks broken since X" sentinel) ----------

@app.get("/api/health/sources")
def api_health_sources():
    """Every watched source, its baseline and verdict, read from the store.
    No probe and no model call: safe to poll."""
    return sourcehealth.status()


@app.post("/api/health/sources/check")
def api_health_sources_check():
    """Probe every source now. Files a fix-it item for a fresh breakage.
    Not under admission.cpu: the M365 probe is a network call, and the rest
    is a few COUNT queries."""
    return sourcehealth.check()


class ConfigReq(BaseModel):
    ai_backend: str | None = None
    cli_model: str | None = None
    api_model: str | None = None
    openai_cli_model: str | None = None
    openai_api_model: str | None = None
    google_api_model: str | None = None
    xai_cli_model: str | None = None
    xai_api_model: str | None = None
    # The curated picker roster (Cursor-style); [] restores "everything".
    model_roster: list[str] | None = None
    # Providers switched OFF (models.disabled_providers). Ids only; an id
    # the registry does not know is refused rather than stored inert.
    providers_disabled: list[str] | None = None


# ---------- settings: the one table, the one writer ----------
# GET hands the Config window every key with its group, label, help, type,
# default and current value (server/settingschema.py). POST writes any set
# of keys through settings.save, which validates every value first and
# writes under the shared file lock. The older per-feature endpoints
# (/api/assistant/config, /api/notify/config, /api/config) stay as thin
# wrappers over the same writer.

@app.get("/api/settings")
def api_settings():
    return settingschema.payload(settings.raw())


@app.post("/api/settings")
def api_settings_set(req: dict):
    try:
        settings.save(req)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    rows = settingschema.describe(settings.raw())
    return {"saved": sorted(req), "values": {r["key"]: r["value"] for r in rows}}


@app.get("/api/workers")
def api_workers():
    return workers.status(getattr(receipts_sweeper, "status", ""))


@app.post("/api/config")
def api_config_set(req: ConfigReq):
    if req.providers_disabled is not None:
        bad = [p for p in req.providers_disabled if p not in models.PROVIDERS]
        if bad:
            raise HTTPException(
                400, f"unknown provider id(s): {', '.join(bad)} - known: "
                     f"{', '.join(models.PROVIDERS)}")
        req.providers_disabled = sorted(set(req.providers_disabled))
    out = suggest.save_config({k: v for k, v in req.model_dump().items()
                               if v is not None})
    if req.providers_disabled is not None:
        # The picker payload caches for 30s; a flipped switch must reach
        # the next picker paint, not the one after.
        models.options(refresh=True)
    return out


class ModuleModelReq(BaseModel):
    provider: str
    backend: str
    model: str


@app.get("/api/module-models")
def api_module_models():
    return modulemodels.snapshot()


@app.put("/api/module-models/{module_id}")
def api_module_model_set(module_id: str, req: ModuleModelReq):
    try:
        return modulemodels.save(module_id, req.model_dump())
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.delete("/api/module-models/{module_id}")
def api_module_model_reset(module_id: str):
    try:
        return modulemodels.save(module_id, None)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/models")
def api_models(refresh: bool = False):
    """The model catalog every picker in the app is built from — per
    provider, per backend, live from the API key where one exists. Cached
    server-side (the probe shells out), so polling it is cheap."""
    return models.options(refresh=refresh)


# ---------- TC-IL morning picker (subs-visuals: status / files / apply) ----
# Replaces the old bare "/subs-picker" static mount: the router serves only
# the PENDING batch, injects the Submit-to-Vira toolbar into picker.html at
# serve time, and dispatches the headless /subs-visuals-apply job on submit.

subs_visuals.configure(jobs)
app.include_router(subs_visuals.router)

# ---------- Design Studio (bundled in static/design/) -----------------------
# /design/ = the specimen book; /design/studio.html = the IDE frame. The
# save endpoint (designstudio.router) rewrites the app's style.css, commits,
# and pushes. A configured design_foundation_root that holds a studio is
# served instead of the bundled copy. Always mounted, and the mount picks
# its folder per request (designstudio.serve_root), so a checkout that
# appears after startup is served without a restart.

app.include_router(designstudio.router)
app.mount("/design", designstudio.CheckoutFiles(), name="design")

# ---------- Skins (genre-compiled jumping-off points the studio can wear) --
# GET /api/skins lists them; POST /api/skins/{id}/apply records the look in
# data/active-skin.json. skins.assets serves /style.css and /skin-active.css
# with that look laid over the tracked files, which stay as committed; it
# must be included before the static mount below. The picker sits at the top
# of the Design Studio module.
app.include_router(skins.router)
app.include_router(skins.assets)

# ---------- Genre Studio (build a skin from reference images) --------------
# The instrument behind the picker: references -> aspects -> gain -> knobs ->
# manifest -> skin, with every stage exposed. Engine in genrestudio.py.
app.include_router(genreroutes.router)
app.include_router(scanroutes.router)
app.include_router(fractallink.router)

# ---------- Image Atlas (the vault's images as a 3D galaxy) ----------------
# chaska adapter: serves the bundled viewer + the vault-sidecar export under
# /imageatlas/, answers query embeddings through localmodels' shared SigLIP.
# Dormant (honest 404/503s) when chaska is absent or no vault is configured.
app.include_router(landroutes.router)
app.include_router(imageatlasroutes.router)
app.include_router(resumeviewroutes.router)

# ---------- Session walkthroughs (the build films, served in place) --------
# <lab_root>/walkthroughs/ at /walkthroughs/ — the /design precedent. Served
# rather than copied because readinglist's contract is the soft pointer and
# 103MB of film would otherwise have two homes that drift. Dormant without a
# lab_root, which is every install but the owner's.
_wt_root = walkthroughs.root()
if _wt_root:
    app.mount("/walkthroughs", StaticFiles(directory=_wt_root, html=True),
              name="walkthroughs")

# The page carries each script's and stylesheet's version in its address, so
# a browser keeps what has not changed (server/webcache.py).
app.mount("/", webcache.AppFiles(
    directory=ROOT / "static", html=True,
    served={"/style.css": skins.served_style, "/skin-active.css": skins.served_glass},
), name="static")
