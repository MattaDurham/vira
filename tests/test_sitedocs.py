"""The documents-merge: site plans + ops dossiers become Vira-served docs.

The behaviours worth pinning, each a decision:
  1. migrate() carries the site's own metadata (plans.json titles/dates) and
     provenance (the inverted _provenance index) — a migrated document keeps
     its history, it does not restart it.
  2. Producer registration mirrors backfill's freshness rule: first-sight
     entries older than FRESH_DAYS are filed as already read, never queued —
     58 historical plans must not flood the queue.
  3. registry_rows() folds the hook manifest, so a plan the repointed
     plan-mode hook wrote five minutes ago is sweepable before any sitedocs
     command has run.
  4. Everything is idempotent: re-running migrate/sweep duplicates nothing
     and never resurrects a read entry.
"""
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from server import readinglist, sitedocs


def _days_ago(n):
    return (datetime.now() - timedelta(days=n)).strftime("%Y-%m-%d")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.site = root / "site"
        self.docs = root / "docs"
        self.vault_plans = root / "vault" / "plans"
        self.store = root / "reading-list.json"
        for p in (mock.patch.object(sitedocs, "DOCS_DIR", self.docs),
                  # readinglist holds its OWN pointer at the docs dir and hands
                  # it to registry_rows() explicitly, so the sweep cannot fall
                  # back to the checkout. The two move together or not at all.
                  mock.patch.object(readinglist, "DOCS_DIR", self.docs),
                  mock.patch.object(readinglist, "STORE", self.store)):
            p.start()
            self.addCleanup(p.stop)

    def build_site(self, *, old_days=30, fresh_days=2):
        """A synthetic site tree: two plans (one stale, one fresh), a src md,
        a dossier dir, and a provenance index."""
        plans = self.site / "lab" / "plans"
        plans.mkdir(parents=True)
        self.old_plan = f"{_days_ago(old_days)}-1200-widget-rework.html"
        self.new_plan = f"{_days_ago(fresh_days)}-0900-fresh-idea.html"
        (plans / self.old_plan).write_text(
            "<html><head><title>Widget Rework</title></head><body>old</body></html>",
            encoding="utf-8")
        (plans / self.new_plan).write_text(
            "<html><head><title>Fresh Idea</title></head><body>new</body></html>",
            encoding="utf-8")
        (plans / "plans.json").write_text(json.dumps([
            {"filename": self.old_plan, "title": "Widget Rework",
             "summary": "Rework the widget.", "date": _days_ago(old_days)},
            {"filename": self.new_plan, "title": "Fresh Idea",
             "summary": "A fresh idea.", "date": _days_ago(fresh_days)},
        ]), encoding="utf-8")
        src = plans / "src"
        src.mkdir()
        (src / (self.old_plan[:-5] + ".md")).write_text(
            "# Widget Rework\n\nbody\n", encoding="utf-8")
        d = self.site / "lab" / "vira-audit"
        d.mkdir(parents=True)
        (d / "index.html").write_text(
            "<html><head><title>Module Audit</title></head><body>a</body></html>",
            encoding="utf-8")
        (d / "extra.css").write_text("body{}", encoding="utf-8")
        prov = self.site / "lab" / "_provenance"
        prov.mkdir(parents=True)
        (prov / "index.json").write_text(json.dumps({
            "(Claude Code session — commit abc1234)": {
                "count": 1, "role": "process",
                "pages": [f"/lab/plans/{self.old_plan}"]},
            "audit sweep": {
                "count": 1, "role": "process",
                "pages": ["/lab/vira-audit/index.html"]},
        }), encoding="utf-8")

    def migrate(self):
        return sitedocs.migrate(site=self.site, docs_dir=self.docs,
                                vault_plans=self.vault_plans)


class MigrateTests(Base):
    def test_copies_plans_and_dossiers_with_metadata(self):
        self.build_site()
        out = self.migrate()
        self.assertEqual(out["copied"]["plans"], 2)
        self.assertTrue((self.docs / "plans" / self.old_plan).is_file())
        self.assertTrue((self.docs / "vira-audit" / "index.html").is_file())
        self.assertTrue((self.docs / "vira-audit" / "extra.css").is_file())
        reg = json.loads((self.docs / "registry.json").read_text(encoding="utf-8"))
        titles = {e["title"] for e in reg["items"]}
        self.assertIn("Widget Rework", titles)
        self.assertIn("Module Audit", titles)

    def test_provenance_inverted_and_alias_recorded(self):
        self.build_site()
        self.migrate()
        prov = json.loads((self.docs / "provenance.json").read_text(encoding="utf-8"))
        entry = prov[f"/docs/plans/{self.old_plan}"]
        self.assertEqual(entry["site_url"],
                         f"https://thedurham.nyc/lab/plans/{self.old_plan}")
        self.assertIn("(Claude Code session — commit abc1234)", entry["sources"])
        self.assertIn("audit sweep", prov["/docs/vira-audit/"]["sources"])

    def test_old_and_fresh_documents_are_registered_alike(self):
        self.build_site()
        out = self.migrate()
        self.assertEqual(out, {**out, "registered": 3, "errors": 0})
        self.assertNotIn("filed_read", out)
        # The 30-day-old plan is listed exactly like the fresh one: no
        # read state is ever written for it.
        old = readinglist.find_by_locator(f"/docs/plans/{self.old_plan}", "url")
        self.assertNotIn("completed", old)
        titles = {r["locator"] for r in readinglist.library()}
        self.assertIn(f"/docs/plans/{self.old_plan}", titles)

    def test_rerun_is_idempotent(self):
        self.build_site()
        self.migrate()
        out = self.migrate()
        self.assertEqual(out["registered"], 0)
        self.assertEqual(out["new_in_registry"], 0)

    def test_vault_md_copied(self):
        self.build_site()
        self.migrate()
        self.assertTrue(
            (self.vault_plans / (self.old_plan[:-5] + ".md")).is_file())


    def test_missing_site_reports_error(self):
        # site=None means "use the configured site_root" — which EXISTS on
        # the owner's machine (and on any worktree whose data/ was cloned by
        # branch.sh serve), so the config fallback must be pinned shut or
        # this test asserts against whatever the host happens to have.
        with mock.patch.object(sitedocs, "site_root", return_value=None):
            out = sitedocs.migrate(site=None, docs_dir=self.docs)
        self.assertIn("error", out)

    def test_orphan_html_migrates_with_stem_title(self):
        self.build_site()
        (self.site / "lab" / "plans" / "2026-01-05-0800-orphan.html").write_text(
            "<html><body>o</body></html>", encoding="utf-8")
        self.migrate()
        row = readinglist.find_by_locator("/docs/plans/2026-01-05-0800-orphan.html",
                                          "url")
        self.assertIsNotNone(row)
        self.assertIn("orphan", row["title"])


class SweepTests(Base):
    def test_manifest_plans_fold_into_rows_and_sweep(self):
        self.build_site()
        self.migrate()
        plans = self.docs / "plans"
        fn = f"{_days_ago(0)}-1400-hook-born.html"
        (plans / fn).write_text("<html><body>h</body></html>", encoding="utf-8")
        (plans / "manifest.json").write_text(json.dumps([
            {"filename": fn, "title": "Hook Born",
             "summary": "s", "date": _days_ago(0)},
        ]), encoding="utf-8")
        rows = sitedocs.registry_rows(self.docs)
        self.assertIn("Hook Born", {r["title"] for r in rows})
        with mock.patch.object(sitedocs, "DOCS_DIR", self.docs):
            out = sitedocs.sweep()
        self.assertEqual(out["registered"], 1)
        row = readinglist.find_by_locator(f"/docs/plans/{fn}", "url")
        self.assertNotIn("completed", row)

    def test_manifest_entry_without_file_is_ignored(self):
        (self.docs / "plans").mkdir(parents=True)
        (self.docs / "plans" / "manifest.json").write_text(json.dumps([
            {"filename": "ghost.html", "title": "Ghost", "date": "2026-01-01"},
        ]), encoding="utf-8")
        self.assertEqual(sitedocs.registry_rows(self.docs), [])


class AddDossierTests(Base):
    def test_add_dossier_copies_registers_and_indexes(self):
        source = Path(self.tmp.name) / "atlas"
        source.mkdir()
        (source / "index.html").write_text(
            "<title>AI terminology atlas</title>", encoding="utf-8")
        (source / "signals.html").write_text("signals", encoding="utf-8")
        out = sitedocs.add_dossier("AI terminology atlas", source,
                                   created="2026-08-01")
        self.assertEqual(out["locator"],
                         "/docs/dossiers/ai-terminology-atlas/")
        self.assertTrue((self.docs / "dossiers" / "ai-terminology-atlas" /
                         "signals.html").is_file())
        reg = json.loads((self.docs / "registry.json").read_text(encoding="utf-8"))
        self.assertEqual(reg["items"][-1]["kind"], "dossier")
        self.assertEqual(reg["items"][-1]["provenance"],
                         ["local interactive dossier import"])
        self.assertNotIn(str(source), json.dumps(reg))
        self.assertIn("AI terminology atlas",
                      (self.docs / "index.html").read_text(encoding="utf-8"))


class IndexTests(Base):
    def test_index_written_and_escaped(self):
        self.build_site()
        (self.site / "lab" / "plans" / "plans.json").write_text(json.dumps([
            {"filename": self.old_plan, "title": "Widget <Rework> & Co",
             "summary": "s", "date": _days_ago(30)},
        ]), encoding="utf-8")
        self.migrate()
        page = (self.docs / "index.html").read_text(encoding="utf-8")
        self.assertIn("Widget &lt;Rework&gt; &amp; Co", page)
        self.assertIn("color-scheme", page)          # standalone-document rule
        self.assertIn("::-webkit-scrollbar", page)


class BackfillIntegrationTests(Base):
    def test_backfill_sweeps_sitedocs_rows(self):
        self.build_site()
        # Populate registry WITHOUT registering (simulate a machine where
        # migrate ran but the reading list was wiped/rebuilt).
        with mock.patch.object(sitedocs, "_register_direct",
                               return_value={"registered": 0, "errors": 0}):
            self.migrate()
        self.assertIsNone(
            readinglist.find_by_locator(f"/docs/plans/{self.new_plan}", "url"))
        for name in ("_explainer_dossiers", "_plans", "_vault_documents"):
            p = mock.patch.object(readinglist, name, return_value=[])
            p.start()
            self.addCleanup(p.stop)
        out = readinglist.backfill()
        self.assertGreaterEqual(out["added"], 3)
        row = readinglist.find_by_locator(f"/docs/plans/{self.new_plan}", "url")
        self.assertIsNotNone(row)
        old = readinglist.find_by_locator(f"/docs/plans/{self.old_plan}", "url")
        self.assertIsNotNone(old)
        # Old and fresh alike: neither is ever filed away as read.
        self.assertNotIn("completed", row)
        self.assertNotIn("completed", old)


if __name__ == "__main__":
    unittest.main()


class RebuiltDossier(Base):
    """A dossier that is rebuilt says so: `updated` moves, the first-save
    date does not, and the record remembers who wrote it."""

    def page(self, name, body="first"):
        src = Path(self.tmp.name) / name
        src.mkdir(exist_ok=True)
        (src / "index.html").write_text(
            f"<html><head><title>T</title></head><body>{body}</body></html>",
            encoding="utf-8")
        return src

    def add(self, **kw):
        return sitedocs.add_dossier("Deck Plan", self.page("src"),
                                    summary="One sentence.",
                                    created="2026-01-05", **kw)

    def entry(self, locator):
        return next(i for i in sitedocs._read_registry(self.docs)["items"]
                    if i["locator"] == locator)

    def test_a_new_dossier_starts_with_an_updated_time(self):
        out = self.add()
        e = self.entry(out["locator"])
        self.assertEqual(e["created"], "2026-01-05")
        self.assertRegex(e["updated"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")
        self.assertNotIn("sessions", e)
        self.assertNotIn("artifact", e)

    def test_a_rebuild_moves_updated_and_keeps_the_first_date(self):
        out = self.add()
        with mock.patch.object(sitedocs, "_now_iso",
                               return_value="2026-02-01T09:00:00-05:00"):
            got = sitedocs.refresh_dossier(out["slug"],
                                           self.page("again", "second"))
        e = self.entry(out["locator"])
        self.assertEqual(e["updated"], "2026-02-01T09:00:00-05:00")
        self.assertEqual(got["updated"], e["updated"])
        self.assertEqual(e["created"], "2026-01-05")
        self.assertEqual(e["summary"], "One sentence.")
        page = self.docs / "dossiers" / out["slug"] / "index.html"
        self.assertIn("second", page.read_text(encoding="utf-8"))

    def test_a_rebuild_with_no_folder_changes_only_the_record(self):
        out = self.add()
        page = self.docs / "dossiers" / out["slug"] / "index.html"
        before = page.read_text(encoding="utf-8")
        with mock.patch.object(sitedocs, "_now_iso",
                               return_value="2026-03-01T10:00:00-05:00"):
            sitedocs.refresh_dossier(out["slug"])
        self.assertEqual(page.read_text(encoding="utf-8"), before)
        self.assertEqual(self.entry(out["locator"])["updated"],
                         "2026-03-01T10:00:00-05:00")

    def test_every_session_that_wrote_it_is_kept_once_newest_last(self):
        out = self.add(session="sess-a")
        sitedocs.refresh_dossier(out["slug"], session="sess-b")
        sitedocs.refresh_dossier(out["slug"], session="sess-a")
        self.assertEqual(self.entry(out["locator"])["sessions"],
                         ["sess-b", "sess-a"])

    def test_a_session_id_with_a_path_in_it_is_not_recorded(self):
        out = self.add(session="../../etc")
        self.assertNotIn("sessions", self.entry(out["locator"]))

    def test_the_artifact_address_is_kept_only_when_it_is_https(self):
        out = self.add(artifact="https://example.org/artifact/abc")
        self.assertEqual(self.entry(out["locator"])["artifact"],
                         "https://example.org/artifact/abc")
        sitedocs.refresh_dossier(out["slug"], artifact="javascript:alert(1)")
        self.assertEqual(self.entry(out["locator"])["artifact"],
                         "https://example.org/artifact/abc")

    def test_a_new_summary_replaces_the_old_and_blank_keeps_it(self):
        out = self.add()
        sitedocs.refresh_dossier(out["slug"], summary="   ")
        self.assertEqual(self.entry(out["locator"])["summary"],
                         "One sentence.")
        sitedocs.refresh_dossier(out["slug"], summary="A better sentence.")
        self.assertEqual(self.entry(out["locator"])["summary"],
                         "A better sentence.")

    def test_a_dossier_that_was_never_saved_is_refused(self):
        with self.assertRaises(ValueError):
            sitedocs.refresh_dossier("no-such-dossier")
        with self.assertRaises(ValueError):
            sitedocs.refresh_dossier("../outside")

    def test_a_rebuilt_folder_with_a_symlink_is_refused(self):
        out = self.add()
        src = self.page("linked")
        try:
            (src / "link.html").symlink_to(src / "index.html")
        except (OSError, NotImplementedError):
            self.skipTest("this system cannot make symlinks here")
        with self.assertRaises(ValueError):
            sitedocs.refresh_dossier(out["slug"], src)

    def test_details_gives_the_reader_what_the_record_knows(self):
        out = self.add(session="sess-a",
                       artifact="https://example.org/artifact/abc")
        d = sitedocs.details(self.docs)[out["locator"]]
        self.assertEqual(d["summary"], "One sentence.")
        self.assertEqual(d["sessions"], ["sess-a"])
        self.assertEqual(d["artifact"], "https://example.org/artifact/abc")
        self.assertTrue(d["updated"])

    def test_a_dossier_saved_before_updated_existed_takes_its_file_time(self):
        out = self.add()
        reg = sitedocs._read_registry(self.docs)
        for it in reg["items"]:
            it.pop("updated", None)
        sitedocs._write_registry(self.docs, reg)
        page = self.docs / "dossiers" / out["slug"] / "index.html"
        os.utime(page, (1767268800, 1767268800))      # 2026-01-01 12:00 UTC
        got = sitedocs.details(self.docs)[out["locator"]]["updated"]
        self.assertEqual(datetime.fromisoformat(got).timestamp(), 1767268800)

    def test_details_of_an_empty_record_is_empty(self):
        self.assertEqual(sitedocs.details(self.docs), {})
