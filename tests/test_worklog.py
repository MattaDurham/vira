"""The Reader's Work log: what each retro is, and which session wrote a
dossier. Every case is rooted at one tmp Sessions vault."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import readinglist, sessionvault, settings, worklog

RETRO = """---
tags: [session, retrospective, auto]
project: {project}
date: {day}
session_id: {sid}
---

# {project} - {day}

{headline}

## Goal

Do the thing.

## Shipped

{shipped}

## Open

- one thing left
"""


class Describe(unittest.TestCase):
    """Level, day, project and run come from the address alone."""

    def test_a_week_rollup(self):
        self.assertEqual(
            worklog.describe("@sessions/weeks/2026-12-19 week.md"),
            {"level": "week", "day": "2026-12-19", "time": "",
             "project": "", "run": ""})

    def test_a_cross_project_rollup(self):
        got = worklog.describe(
            "@sessions/2026/2026-12/2026-12-19/2026-12-19 cross-project.md")
        self.assertEqual((got["level"], got["day"]), ("cross", "2026-12-19"))

    def test_a_day_rollup_names_its_project(self):
        got = worklog.describe(
            "@sessions/2026/2026-12/2026-12-19/2026-12-19 day Home folder.md")
        self.assertEqual((got["level"], got["project"]),
                         ("day", "Home folder"))

    def test_a_session_retro_takes_its_title_from_its_folder(self):
        got = worklog.describe(
            "@sessions/2026/2026-12/2026-12-20/"
            "2026-12-20 0634 calendar - Calendar- Read mail/"
            "2026-12-20 0634 calendar.md")
        self.assertEqual(got, {"level": "session", "day": "2026-12-20",
                               "time": "0634", "project": "calendar",
                               "run": "Calendar- Read mail"})

    def test_the_folder_is_named_for_the_start_and_the_retro_for_its_writing(self):
        # A session that began at 18:34 on the 17th and was written up the
        # next day still takes its title from its folder.
        got = worklog.describe(
            "@sessions/2026/2026-11/2026-11-17/"
            "2026-11-17 1834 shop - Reorganize the shop/"
            "2026-11-18 1248 shop.md")
        self.assertEqual((got["day"], got["time"], got["run"]),
                         ("2026-11-18", "1248", "Reorganize the shop"))

    def test_a_project_name_with_a_dash_in_it(self):
        got = worklog.describe(
            "@sessions/2026/2026-11/2026-11-05/"
            "2026-11-05 1024 Design-Build - Launch page/"
            "2026-11-05 1024 Design-Build.md")
        self.assertEqual((got["project"], got["run"]),
                         ("Design-Build", "Launch page"))

    def test_a_retro_filed_flat_has_no_run_title(self):
        got = worklog.describe("Sessions/2026-12-19 2111 notes.md")
        self.assertEqual((got["level"], got["project"], got["run"]),
                         ("session", "notes", ""))

    def test_a_second_retro_of_one_session_drops_its_short_id(self):
        got = worklog.describe("Sessions/2026-12-19 2111 notes \u2014 2d99e3.md")
        self.assertEqual(got["project"], "notes")

    def test_a_name_that_is_not_a_retro(self):
        self.assertIsNone(worklog.describe("Sessions/README.md"))
        self.assertIsNone(worklog.describe(""))


class ReadFacts(unittest.TestCase):
    def facts(self, headline="Checked the mail", shipped="- Read two days"):
        return worklog.read_facts(RETRO.format(
            project="calendar", day="2026-12-20", sid="abc-123",
            headline=headline, shipped=shipped))

    def test_the_headline_is_the_first_prose_line_under_the_title(self):
        self.assertEqual(self.facts()["headline"], "Checked the mail")

    def test_frontmatter_gives_the_project_and_the_session(self):
        f = self.facts()
        self.assertEqual((f["project"], f["session_id"]),
                         ("calendar", "abc-123"))

    def test_shipped_counts_the_items_listed(self):
        self.assertEqual(self.facts(shipped="- a\n- b\n- c")["shipped"], 3)

    def test_none_under_shipped_is_nothing_shipped(self):
        self.assertEqual(self.facts(shipped="_none_")["shipped"], 0)
        self.assertEqual(self.facts(shipped="- _none_")["shipped"], 0)

    def test_items_under_a_later_heading_are_not_shipped(self):
        # "## Open" lists one thing; it must not be counted.
        self.assertEqual(self.facts(shipped="- a")["shipped"], 1)

    def test_a_retro_that_opens_on_a_list_has_no_headline(self):
        text = "# t\n\n- straight into a list\n"
        self.assertEqual(worklog.read_facts(text)["headline"], "")

    def test_a_file_with_no_frontmatter(self):
        f = worklog.read_facts("# t\n\nJust prose.\n")
        self.assertEqual((f["headline"], f["project"], f["shipped"]),
                         ("Just prose.", "", 0))


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.sessions = root / "sessions-vault"
        self.sessions.mkdir()
        self.n = 0
        for p in (mock.patch.object(readinglist, "STORE", root / "rl.json"),
                  mock.patch.object(readinglist, "ROOT", root),
                  mock.patch.object(readinglist, "DOCS_DIR", root / "docs"),
                  mock.patch.object(settings, "get", side_effect=lambda k: ""),
                  mock.patch.dict(sessionvault._override,
                                  {"root": str(self.sessions)}),
                  mock.patch.dict(worklog._files, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def session(self, day, time, project, run, *, headline="Did it",
                shipped="- one thing", sid="", body_extra=""):
        """A session retro in its folder, as a Reader row."""
        folder = self.sessions / day[:4] / day[:7] / day \
            / f"{day} {time} {project} - {run}"
        folder.mkdir(parents=True, exist_ok=True)
        f = folder / f"{day} {time} {project}.md"
        f.write_text(RETRO.format(project=project, day=day, sid=sid,
                                  headline=headline, shipped=shipped)
                     + body_extra, encoding="utf-8")
        return self.row(f, f.stem, "retro")

    def rollup(self, name):
        day = name[:10]
        d = self.sessions / "weeks" if name.endswith("week") \
            else self.sessions / day[:4] / day[:7] / day
        d.mkdir(parents=True, exist_ok=True)
        f = d / (name + ".md")
        f.write_text("# r\n\nThe rollup line\n", encoding="utf-8")
        return self.row(f, name, "retro")

    def row(self, f, title, kind):
        self.n += 1
        rel = f.relative_to(self.sessions).as_posix()
        return {"id": f"rl_{self.n}", "title": title, "kind": kind,
                "locator": "@sessions/" + rel, "locator_kind": "vault",
                "created": title[:10], "missing": False}

    def dossier(self, title, slug, created, **more):
        self.n += 1
        return {"id": f"rl_{self.n}", "title": title, "kind": "dossier",
                "locator": f"/docs/dossiers/{slug}/", "locator_kind": "url",
                "created": created, "missing": False, **more}


class Annotate(Base):
    def test_a_session_row_gets_its_facts(self):
        r = self.session("2026-12-20", "0634", "calendar", "Read mail",
                         headline="Checked the mail", shipped="- a\n- b")
        log = worklog.annotate([r])[0]["log"]
        self.assertEqual(log, {"level": "session", "day": "2026-12-20",
                               "time": "0634", "project": "calendar",
                               "run": "Read mail", "repeated": False,
                               "headline": "Checked the mail", "shipped": 2})

    def test_rollups_get_a_level_and_a_headline(self):
        rows = worklog.annotate([self.rollup("2026-12-19 week"),
                                 self.rollup("2026-12-19 cross-project"),
                                 self.rollup("2026-12-19 day calendar")])
        self.assertEqual([r["log"]["level"] for r in rows],
                         ["week", "cross", "day"])
        self.assertEqual({r["log"]["headline"] for r in rows},
                         {"The rollup line"})

    def test_a_title_seen_three_times_is_a_repeated_run(self):
        rows = [self.session(f"2026-12-{d}", "0634", "calendar", "Read mail")
                for d in ("18", "19", "20")]
        rows.append(self.session("2026-12-20", "0900", "calendar",
                                 "Fix the parser"))
        worklog.annotate(rows)
        self.assertEqual([r["log"]["repeated"] for r in rows],
                         [True, True, True, False])

    def test_two_runs_are_not_yet_a_routine(self):
        rows = [self.session(f"2026-12-{d}", "0634", "calendar", "Read mail")
                for d in ("19", "20")]
        worklog.annotate(rows)
        self.assertEqual([r["log"]["repeated"] for r in rows], [False, False])

    def test_a_brief_is_filed_under_its_day(self):
        r = {"id": "rl_b", "title": "2026-08-01 brief", "kind": "brief",
             "locator": "Briefs/2026-08-01 brief.md", "locator_kind": "vault",
             "created": "2026-08-01T00:00:00", "missing": False}
        log = worklog.annotate([r])[0]["log"]
        self.assertEqual((log["level"], log["day"]), ("brief", "2026-08-01"))

    def test_a_retro_whose_file_is_gone_keeps_what_its_address_says(self):
        r = self.session("2026-12-20", "0634", "calendar", "Read mail")
        r["missing"] = True
        log = worklog.annotate([r])[0]["log"]
        self.assertEqual((log["project"], log["headline"]), ("calendar", ""))

    def test_other_kinds_get_no_log(self):
        d = self.dossier("Deck Plan", "deck-plan", "2026-12-20")
        self.assertNotIn("log", worklog.annotate([d])[0])

    def test_a_changed_file_is_read_again(self):
        r = self.session("2026-12-20", "0634", "calendar", "Read mail",
                         headline="First account")
        self.assertEqual(worklog.annotate([dict(r)])[0]["log"]["headline"],
                         "First account")
        self.session("2026-12-20", "0634", "calendar", "Read mail",
                     headline="A second, longer account")
        self.assertEqual(worklog.annotate([dict(r)])[0]["log"]["headline"],
                         "A second, longer account")

    def test_an_unchanged_file_is_not_opened_twice(self):
        r = self.session("2026-12-20", "0634", "calendar", "Read mail")
        worklog.annotate([dict(r)])
        with mock.patch.object(worklog, "read_facts") as read:
            worklog.annotate([dict(r)])
        read.assert_not_called()


class WrittenBy(Base):
    def test_a_recorded_session_links_both_ways(self):
        r = self.session("2026-12-20", "1017", "shop", "Audit the reader",
                         sid="sess-a", headline="Wrote the audit")
        d = self.dossier("Reader Audit", "reader-audit", "2026-12-01",
                         sessions=["sess-a"])
        worklog.annotate([r, d])
        self.assertEqual(d["written_by"], [{
            "id": r["id"], "title": r["title"], "day": "2026-12-20",
            "headline": "Wrote the audit", "locator": r["locator"],
            "inferred": False}])
        self.assertEqual(r["wrote"], [{"id": d["id"], "title": "Reader Audit",
                                       "inferred": False}])

    def test_the_dossier_takes_the_sessions_project_when_it_has_none(self):
        r = self.session("2026-12-20", "1017", "shop", "Audit", sid="sess-a")
        d = self.dossier("Reader Audit", "reader-audit", "2026-12-20",
                         sessions=["sess-a"])
        kept = self.dossier("Other", "other", "2026-12-20",
                            sessions=["sess-a"], project="Named")
        worklog.annotate([r, d, kept])
        self.assertEqual((d["project"], kept["project"]), ("shop", "Named"))

    def test_with_no_session_recorded_a_same_day_retro_naming_it_is_linked(self):
        r = self.session("2026-12-20", "1017", "shop", "Audit",
                         body_extra="Saved to /docs/dossiers/reader-audit/.")
        d = self.dossier("Audit", "reader-audit", "2026-12-20")
        worklog.annotate([r, d])
        self.assertEqual([(w["id"], w["inferred"]) for w in d["written_by"]],
                         [(r["id"], True)])
        self.assertTrue(r["wrote"][0]["inferred"])

    def test_a_long_title_in_the_text_is_enough(self):
        r = self.session("2026-12-20", "1017", "shop", "Audit",
                         body_extra="Published Where The Lumber Goes today.")
        d = self.dossier("Where The Lumber Goes", "wtlg-2", "2026-12-20")
        worklog.annotate([r, d])
        self.assertEqual(len(d["written_by"]), 1)

    def test_a_short_title_is_not_matched_as_a_phrase(self):
        r = self.session("2026-12-20", "1017", "shop", "Audit",
                         body_extra="Ran the audit again.")
        d = self.dossier("Audit", "audit-of-things", "2026-12-20")
        worklog.annotate([r, d])
        self.assertNotIn("written_by", d)

    def test_a_retro_from_another_day_is_not_guessed(self):
        r = self.session("2026-12-19", "1017", "shop", "Audit",
                         body_extra="Saved to /docs/dossiers/reader-audit/.")
        d = self.dossier("Reader Audit", "reader-audit", "2026-12-20")
        worklog.annotate([r, d])
        self.assertNotIn("written_by", d)

    def test_the_day_it_was_rebuilt_counts_too(self):
        r = self.session("2026-12-22", "1017", "shop", "Rebuild",
                         body_extra="Rebuilt dossiers/reader-audit.")
        d = self.dossier("Reader Audit", "reader-audit", "2026-12-20",
                         updated="2026-12-22T10:00:00-05:00")
        worklog.annotate([r, d])
        self.assertEqual(len(d["written_by"]), 1)

    def test_a_recorded_session_stops_the_guessing(self):
        named = self.session("2026-12-20", "0900", "shop", "Write it",
                             sid="sess-a")
        other = self.session("2026-12-20", "1017", "shop", "Mention it",
                             body_extra="See /docs/dossiers/reader-audit/.")
        d = self.dossier("Reader Audit", "reader-audit", "2026-12-20",
                         sessions=["sess-a"])
        worklog.annotate([named, other, d])
        self.assertEqual([w["id"] for w in d["written_by"]], [named["id"]])
        self.assertNotIn("wrote", other)

    def test_a_repeated_run_is_never_guessed_as_the_writer(self):
        rows = [self.session(f"2026-12-{day}", "0634", "shop", "Nightly",
                             body_extra="Touched dossiers/reader-audit.")
                for day in ("18", "19", "20")]
        d = self.dossier("Reader Audit", "reader-audit", "2026-12-20")
        worklog.annotate(rows + [d])
        self.assertNotIn("written_by", d)


if __name__ == "__main__":
    unittest.main()
