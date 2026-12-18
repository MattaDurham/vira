"""Galaxy's detached builder and its restartable, instance-local read model.

The worker owns the expensive filesystem, Python and vector work. Only the
worker writes SQLite. Parsed notes commit in batches. The display, inspector
and subset data switch together in one transaction after a successful build.
"""
from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from contextlib import closing

from . import instance, jobfiles, jsonstore, settings, worldlayout
from .filelock import locked

BATCH = 250
FRESH_SECONDS = 300


def _scope():
    # Never serve a snapshot from a different set of connected sources,
    # including a revoked read policy or a change to the directory filters.
    config = {k: v for k, v in settings.raw().items()
              if k.startswith("vault_") or k in ("crm_root", "owner_name")}
    raw = json.dumps([1, settings.fixture_mode(), config], sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest()


def _json(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


class BuildCache:
    """Reuse a parsed note only after the current walk revalidates it."""

    def __init__(self, db):
        self.db = db
        db.execute("CREATE TABLE IF NOT EXISTS pages "
                   "(path TEXT PRIMARY KEY, stamp TEXT, body TEXT)")
        db.execute("CREATE TEMP TABLE seen(path TEXT PRIMARY KEY)")
        self.pending = 0
        # Capture the folded, normalized vectors during placement. Loading
        # every vector again after a concurrent index update is both expensive
        # and inconsistent with the layout being published.
        self.vectors = {}

    def read(self, key, parse):
        path, stamp = _json(key[:2]), _json(key[2:])
        self.db.execute("INSERT OR IGNORE INTO seen VALUES (?)", (path,))
        row = self.db.execute("SELECT body FROM pages WHERE path=? AND stamp=?",
                              (path, stamp)).fetchone()
        if row:
            note = json.loads(row[0])
        else:
            note = parse()
            if note:
                self.db.execute("INSERT OR REPLACE INTO pages VALUES (?,?,?)",
                                (path, stamp, _json(note)))
        self.pending += 1
        if self.pending >= BATCH:
            self.db.commit()
            self.pending = 0
        return note

    def finish(self):
        self.db.execute("DELETE FROM pages WHERE path NOT IN (SELECT path FROM seen)")
        self.db.commit()


def _publish(db, scope, graph, payload, vectors):
    ego = {edge["b"]: edge for edge in graph["ego_edges"]}
    with db:
        db.execute("CREATE TABLE IF NOT EXISTS snapshot "
                   "(scope TEXT, generated TEXT, ready REAL, display BLOB)")
        db.execute("CREATE TABLE IF NOT EXISTS nodes "
                   "(id TEXT PRIMARY KEY, body TEXT, ego TEXT, vector BLOB)")
        db.execute("CREATE TABLE IF NOT EXISTS edges (a TEXT, b TEXT, body TEXT)")
        db.execute("DELETE FROM snapshot")
        db.execute("DELETE FROM nodes")
        db.execute("DELETE FROM edges")
        db.execute("DROP INDEX IF EXISTS edge_a")
        db.execute("DROP INDEX IF EXISTS edge_b")
        db.executemany("INSERT INTO nodes VALUES (?,?,?,?)", (
            (n["id"], _json(n), _json(ego.get(n["id"])),
             vectors[n["id"]].astype("<f4").tobytes() if n["id"] in vectors else None)
            for n in graph["nodes"]))
        db.executemany("INSERT INTO edges VALUES (?,?,?)", (
            (e["a"], e["b"], _json(e)) for e in graph["edges"]))
        db.execute("CREATE INDEX edge_a ON edges(a)")
        db.execute("CREATE INDEX edge_b ON edges(b)")
        db.execute("INSERT INTO snapshot VALUES (?,?,?,?)",
                   (scope, graph["generated"], time.time(), payload))


def _slice(db, generated, ids, center):
    # Indexed lookups even for one click in a graph with millions of ties.
    # A temporary table avoids SQLite's variable limit for large subsets.
    wanted = set(ids)
    if center is not None:
        edges = [json.loads(r[0]) for r in db.execute(
            "SELECT body FROM edges WHERE a=? OR b=?", (center, center))]
        wanted.add(center)
        for edge in edges:
            wanted.update((edge["a"], edge["b"]))
    db.execute("CREATE TEMP TABLE wanted(id TEXT PRIMARY KEY)")
    db.executemany("INSERT INTO wanted VALUES (?)", ((i,) for i in wanted))
    if center is None:
        edges = [json.loads(r[0]) for r in db.execute(
            "SELECT body FROM edges WHERE a IN wanted AND b IN wanted")]
    nodes, ego, vectors = [], [], {}
    for nid, body, tie, vector in db.execute(
            "SELECT id, body, ego, vector FROM nodes WHERE id IN wanted"):
        nodes.append(json.loads(body))
        if tie != "null":
            ego.append(json.loads(tie))
        if vector and worldlayout.np is not None:
            vectors[nid] = worldlayout.np.frombuffer(vector, dtype="<f4")
    return {"generated": generated, "nodes": nodes, "edges": edges,
            "ego_edges": ego, "vectors": vectors}


class DisplayBuild:
    def __init__(self, root=None):
        root = root or settings.ROOT / "data"
        self.path = root / "world-cache.sqlite3"
        self.state = root / "world-build.json"
        self.lease = root / "world-build.lock"
        self.lock = threading.Lock()
        self.child = None

    def _snapshot(self, scope, *, ids=None, center=None):
        if not self.path.exists():
            return None
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
            db.execute("BEGIN")
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name='snapshot'").fetchone():
                return None
            row = db.execute("SELECT generated, ready FROM snapshot WHERE scope=?",
                             (scope,)).fetchone()
            if not row:
                return None
            if ids is not None:
                return _slice(db, row[0], ids, center)
            return row[1], db.execute("SELECT display FROM snapshot").fetchone()[0]

    def lookup(self, ids, center=None):
        return self._snapshot(_scope(), ids=ids, center=center)

    def _launch(self, ticket):
        env = instance.child_env()
        for key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS",
                    "VECLIB_MAXIMUM_THREADS", "MKL_NUM_THREADS"):
            env[key] = "1"
        detach = ({"creationflags": subprocess.DETACHED_PROCESS |
                   subprocess.CREATE_NEW_PROCESS_GROUP} if settings.IS_WIN
                  else {"start_new_session": True})
        self.child = subprocess.Popen(
            [sys.executable, "-m", "server.worldbuild", ticket],
            cwd=settings.ROOT, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **detach)

    def _active(self, state):
        if state.get("status") != "building":
            return False
        lease = instance.Lease(self.lease)
        if not lease.acquire():
            return True
        lease.close()
        # During interpreter startup the process may not yet own the lock.
        return (time.time() - state.get("launch", 0) < 60
                and jobfiles.pid_alive(state.get("pid")))

    def _start(self, scope):
        ticket = uuid.uuid4().hex
        state = {"status": "building", "ticket": ticket, "scope": scope,
                 "launch": time.time(), "message": "Starting Galaxy"}
        jsonstore.write_atomic(self.state, state)
        try:
            self._launch(ticket)
            if self.child is not None:
                state["pid"] = self.child.pid
                jsonstore.write_atomic(self.state, state)
        except OSError as exc:
            state.update(status="error", message=str(exc))
            jsonstore.write_atomic(self.state, state)
        return state

    def resume(self):
        """Rejoin a detached build after restart, or resume its checkpoints."""
        if jsonstore.read(self.state, {}).get("status") != "building":
            return
        try:
            with self.lock, locked(self.state):
                state = jsonstore.read(self.state, {})
                if state.get("status") == "building" and not self._active(state):
                    self._start(_scope())
        except OSError:
            logging.exception("Unable to resume Galaxy at startup")

    def poll(self, ticket="", refresh=False):
        scope = _scope()
        with self.lock, locked(self.state):
            state = jsonstore.read(self.state, {})
            if self.child is not None and self.child.poll() is not None:
                self.child = None
                if state.get("status") == "building":
                    state.update(status="error", message="Galaxy stopped. Retry to resume.")
                    jsonstore.write_atomic(self.state, state)
            active = self._active(state)
            if ticket and state.get("status") == "error" and state.get("scope") == scope:
                return {"status": "error", "message": state["message"]}
            if not refresh and not (ticket and active):
                snapshot = self._snapshot(scope)
                if snapshot:
                    ready, payload = snapshot
                    if not ticket and not active and time.time() - ready > FRESH_SECONDS:
                        self._start(scope)
                    return payload
            if not active:
                state = self._start(scope)
            return {k: state[k] for k in ("ticket", "status", "message")}

    def run(self, ticket):
        from . import worldgraph

        lease = instance.Lease(self.lease)
        # Serialize the handoff with status probes: a poll briefly acquiring
        # the lease must never make a newly launched worker give up.
        with locked(self.state):
            state = jsonstore.read(self.state, {})
            if state.get("ticket") != ticket or not lease.acquire():
                return
        try:
            scope = state["scope"]

            def report(message, status="building"):
                with locked(self.state):
                    state.update(status=status, message=message)
                    state.pop("launch", None)
                    jsonstore.write_atomic(self.state, state)

            try:
                report("Reading contacts")
                if scope != _scope():
                    raise ValueError("Sources changed. Retry to refresh Galaxy.")
                with closing(sqlite3.connect(self.path)) as db:
                    db.execute("PRAGMA journal_mode=WAL")
                    cache = BuildCache(db)
                    graph = worldgraph.compose(progress=report, checkpoint=cache)
                    report(f"Preparing {len(graph['edges']):,} connections")
                    payload = worldgraph._display_bytes(graph)
                    report("Saving Galaxy and subset layouts")
                    if scope != _scope():
                        raise ValueError("Sources changed. Retry to refresh Galaxy.")
                    _publish(db, scope, graph, payload, cache.vectors)
                report("Ready", "ready")
            except Exception as exc:
                report(str(exc) or type(exc).__name__, "error")
        finally:
            lease.close()


if __name__ == "__main__":
    DisplayBuild().run(sys.argv[1])
