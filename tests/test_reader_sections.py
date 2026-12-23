"""The Reader's sections, filters, sorting and Work log shape
(static/reader-sections.js), run for real in node so a change is caught by
its effect and not its spelling."""

from pathlib import Path
import json
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "static" / "reader-sections.js"

HARNESS = r"""
const R = require(process.argv[1]);
const out = {};
const ctx = { q: "", today: "2026-12-20" };
const F = (patch) => Object.assign(R.blankFilters(), patch || {});
const ids = (rows) => rows.map((r) => r.id);

// ---- rows ----
const cap = (id, more) => Object.assign({ id, capture: true, title: id,
  created: "2026-12-01", origin: "youtube", via: "youtube", minutes: 3,
  seconds: 0, subjects: [], tags: {}, locator: "wiki/" + id + ".md" }, more);
const doc = (id, more) => Object.assign({ id, kind: "dossier",
  section: "dossiers", title: id, created: "2026-11-01",
  locator: "/docs/dossiers/" + id + "/" }, more);
const ses = (id, day, time, project, run, more) => Object.assign({ id,
  kind: "retro", section: "worklog", title: day + " " + time + " " + project,
  locator: "@sessions/" + id + ".md",
  log: { level: "session", day, time, project, run, repeated: false,
    headline: "h " + id, shipped: 1 } }, more);
const roll = (id, level, day, project) => ({ id, kind: "retro",
  section: "worklog", title: id, locator: "@sessions/" + id + ".md",
  log: { level, day, time: "", project: project || "", run: "",
    repeated: false, headline: "roll " + id, shipped: 0 } });

// ---- sections ----
out.sections = [
  R.sectionOf(cap("c")), R.sectionOf(doc("d")),
  R.sectionOf({ kind: "plan", section: "dossiers" }),
  R.sectionOf({ kind: "retro", section: "worklog" }),
  R.sectionOf({ kind: "brief" }), R.sectionOf({ kind: "retro" }),
  R.sectionOf({ kind: "walkthrough" }),
];
out.sectionIds = R.SECTIONS.map((s) => s.id);
out.listFirst = R.SECTIONS.map((s) => s.views[0]);
out.worklogViews = R.SECTIONS.find((s) => s.id === "worklog").views;

// ---- labels ----
out.source = [
  R.sourceLabel({ origin: "instagram", via: "notes" }),
  R.sourceLabel({ origin: "youtube", via: "youtube" }),
  R.sourceLabel({ origin: "web", via: "chrome-reading" }),
  R.sourceLabel({ origin: "document", via: "other" }),
  R.sourceLabel({}),
];
out.length = [
  R.lengthLabel({ seconds: 3900, minutes: 4 }),
  R.lengthLabel({ seconds: 880 }),
  R.lengthLabel({ seconds: 20 }),
  R.lengthLabel({ minutes: 3 }),
  R.lengthLabel({ pending: true, minutes: 9 }),
  R.lengthLabel({}),
];
out.bands = [R.lengthBand({ minutes: 3 }), R.lengthBand({ minutes: 5 }),
  R.lengthBand({ minutes: 20 }), R.lengthBand({ seconds: 1260, minutes: 2 }),
  R.lengthBand({})];

// ---- when ----
const W = (day, f) => R.whenMatches(day, F(f), "2026-12-20");
out.when = {
  none: W("2020-01-01", {}),
  today: [W("2026-12-20", { when: "today" }), W("2026-12-19", { when: "today" })],
  week: [W("2026-12-14", { when: "7d" }), W("2026-12-13", { when: "7d" })],
  month: [W("2026-11-21", { when: "30d" }), W("2026-11-20", { when: "30d" })],
  year: [W("2026-01-01", { when: "year" }), W("2025-12-31", { when: "year" })],
  range: [W("2026-03-05", { when: "range", from: "2026-03-01", to: "2026-03-31" }),
    W("2026-04-01", { when: "range", from: "2026-03-01", to: "2026-03-31" }),
    W("2026-04-01", { when: "range", from: "2026-03-01" }),
    W("2026-02-01", { when: "range", to: "2026-03-31" })],
  undated: W("", { when: "7d" }),
  future: W("2026-12-25", { when: "7d" }),
};
out.whenLabel = [R.whenLabel(F()), R.whenLabel(F({ when: "30d" })),
  R.whenLabel(F({ when: "range", from: "2026-03-01", to: "2026-03-31" })),
  R.whenLabel(F({ when: "range", from: "2026-03-01" }))];

// ---- search ----
const hay = cap("s1", { title: "Cap-rates in 2026", blurb: "A talk about yields",
  tags: { theme: ["real-estate"] }, subjects: ["Business"] });
out.search = [
  R.matchesSearch(hay, "cap rates"), R.matchesSearch(hay, "yields talk"),
  R.matchesSearch(hay, '"about yields"'), R.matchesSearch(hay, '"yields about"'),
  R.matchesSearch(hay, "real estate"), R.matchesSearch(hay, "business"),
  R.matchesSearch(hay, "youtube subscription"), R.matchesSearch(hay, "plumbing"),
  R.matchesSearch(hay, "   "),
  R.matchesSearch(ses("x", "2026-12-20", "0900", "shop", "Fix the parser"), "parser shop"),
  R.matchesSearch(doc("d", { summary: "Why the porch leaks" }), "porch"),
];

// ---- filters over Saved ----
const saved = [
  cap("yt", { origin: "youtube", created: "2026-12-19", seconds: 3900, subjects: ["Design"] }),
  cap("ig", { origin: "instagram", via: "notes", created: "2026-12-10", minutes: 2 }),
  cap("web", { origin: "web", via: "chrome-reading", created: "2026-10-01", minutes: 12, subjects: ["Design", "Business"] }),
  cap("stub", { origin: "note", via: "notes", created: "2026-12-18", stub: true, minutes: 1 }),
  doc("dossier"),
];
const S = (f, q) => ids(R.filterRows(saved, "saved", F(f), { q: q || "", today: "2026-12-20" }));
out.saved = {
  plain: S(), stubs: S({ stubs: true }),
  origin: S({ origins: ["instagram", "web"] }),
  week: S({ when: "7d" }),
  long: S({ length: "long" }), short: S({ length: "short" }),
  subject: S({ subjects: ["Business"] }),
  none: S({ subjects: [""] }),
  both: S({ origins: ["web"], when: "7d" }),
  query: S({}, "instagram notes"),
};
const fs = R.facets(saved, "saved", F({ origins: ["youtube"] }), ctx);
out.savedFacets = { origins: fs.origins, subjects: fs.subjects,
  length: fs.length, stubs: fs.stubs };
out.savedFacetsWeek = R.facets(saved, "saved", F({ when: "7d" }), ctx).origins;

// ---- filters over Dossiers ----
const dossiers = [
  doc("a", { project: "shop", updated: "2026-12-19T10:00:00-05:00", subjects: ["Design"] }),
  doc("b", { project: "", created: "2026-12-01" }),
  doc("copy", { converted: true, project: "shop" }),
  doc("plan", { kind: "plan", project: "shop", created: "2026-06-01" }),
];
const D = (f) => ids(R.filterRows(dossiers, "dossiers", F(f), ctx));
out.dossiers = { plain: D(), converted: D({ converted: true }),
  project: D({ projects: ["shop"] }), noProject: D({ projects: [""] }),
  plans: D({ kinds: ["plan"] }), week: D({ when: "7d" }) };
out.dossierFacets = R.facets(dossiers, "dossiers", F(), ctx);
out.any = [R.anyFilter("saved", F()), R.anyFilter("saved", F({ stubs: true })),
  R.anyFilter("dossiers", F({ origins: ["x"] })),
  R.anyFilter("worklog", F({ eachRun: true })),
  R.anyFilter("worklog", F({ when: "today" }))];

// ---- order ----
out.nextSort = [
  R.nextSort("saved", { col: "saved", dir: "desc" }, "name"),
  R.nextSort("saved", { col: "name", dir: "asc" }, "name"),
  R.nextSort("saved", { col: "name", dir: "desc" }, "length"),
  R.nextSort("saved", { col: "saved", dir: "desc" }, "nope"),
];
const O = (col, dir) => ids(R.sortRows(saved.slice(0, 4), "saved", { col, dir }));
out.order = { nameAsc: O("name", "asc"), nameDesc: O("name", "desc"),
  savedDesc: O("saved", "desc"), savedAsc: O("saved", "asc"),
  lengthDesc: O("length", "desc"), sourceAsc: O("source", "asc") };
const gaps = [doc("n1", { project: "" }), doc("n2", { project: "beta" }),
  doc("n3", { project: "Alpha" }), doc("n4", { project: "" })];
out.emptyLast = { asc: ids(R.sortRows(gaps, "dossiers", { col: "project", dir: "asc" })),
  desc: ids(R.sortRows(gaps, "dossiers", { col: "project", dir: "desc" })) };
out.updatedDefault = ids(R.sortRows(dossiers, "dossiers", R.DEFAULT_SORT.dossiers));
out.sortLeavesInput = ids(saved.slice(0, 4));

// ---- work log ----
out.week = [R.weekLabel("2026-12-19"), R.weekLabel("2026-12-05"),
  R.weekEnd("2026-12-19", 6), R.weekEnd("2026-12-20", 6), R.weekEnd("2026-12-14", 6),
  R.dayLabel("2026-12-19")];
out.runTitle = [R.runTitle("Mail check- Read the mail"),
  R.runTitle("Plain title"), R.runTitle("")];
const rep = { repeated: true };
const log = [
  roll("wk", "week", "2026-12-19"),
  roll("cross19", "cross", "2026-12-19"),
  roll("day19shop", "day", "2026-12-19", "shop"),
  roll("day19cal", "day", "2026-12-19", "calendar"),
  ses("s1", "2026-12-19", "0634", "calendar", "Calendar- Read mail"),
  ses("s2", "2026-12-19", "0636", "calendar", "Calendar- Update"),
  ses("s3", "2026-12-19", "1830", "calendar", "Calendar- Read mail"),
  ses("s4", "2026-12-19", "1500", "shop", "Fix the parser"),
  ses("s5", "2026-12-18", "0634", "calendar", "Calendar- Read mail"),
  ses("s6", "2026-12-20", "0700", "shop", "New week work"),
  { id: "brief", kind: "brief", section: "worklog", title: "2026-12-18 brief",
    log: { level: "brief", day: "2026-12-18", time: "", project: "", run: "" } },
];
["s1", "s3", "s5"].forEach((id) => { log.find((r) => r.id === id).log.repeated = true; });
const tree = R.worklogTree(log, false);
out.tree = tree.map((w) => ({ end: w.end, label: w.label,
  rollup: w.rollup && w.rollup.id, sessions: w.sessions,
  days: w.days.map((d) => ({ day: d.day, sessions: d.sessions,
    rollups: ids(d.rollups),
    entries: d.entries.map((e) => (e.runs ? { fold: ids(e.runs), time: e.log.time,
      label: R.foldLabel(e), shipped: e.log.shipped, title: e.title } : e.id)) })) }));
out.treeEach = R.worklogTree(log, true)[1].days[0].entries.map((e) => e.id);
out.inputUntouched = log.every((r) => !r.runs);
out.names = [R.logName(log[0]), R.logName(log[1]), R.logName(log[2]),
  R.logName(log[4]), R.logName(log[10]),
  R.logName(ses("z", "2026-12-19", "0900", "shop", "")),
  R.logName(tree[1].days[0].entries.find((e) => e.runs))];
const L = (f) => ids(R.filterRows(log, "worklog", F(f), ctx));
out.logProject = L({ projects: ["shop"] });

// ---- pictures ----
const pics = R.splitPictures([{ id: "p1", thumb: "/t" }, { id: "p2" },
  { id: "p3", film: { thumb: "/f" } }, { id: "p4", thumb: "" }]);
out.pictures = { withPic: ids(pics.withPic), without: ids(pics.without) };

// ---- found in the text ----
const base = saved.concat(dossiers, log);
const shown = R.filterRows(base, "saved", F(), ctx).filter((r) => r.id === "yt");
const finds = R.textFinds(base, [
  { locator: "wiki/yt.md", snippet: "already shown" },
  { locator: "wiki/web.md", snippet: "the word in context" },
  { locator: "wiki/stub.md", snippet: "a placeholder" },
  { locator: "/docs/dossiers/a/", snippet: "in a dossier" },
  { locator: "@sessions/s4.md", snippet: "in a retro" },
  { locator: "@sessions/s2.md", snippet: "in another" },
  { locator: "wiki/not-listed.md", snippet: "no row" },
  { locator: "wiki/web.md", snippet: "a second hit on one row" },
], "saved", F(), ctx, shown);
out.finds = { found: finds.found.map((r) => [r.id, r.snippet]),
  elsewhere: finds.elsewhere };
out.findsKeepRows = !("snippet" in base.find((r) => r.id === "web"));

// ---- an empty section ----
out.empty = {
  loading: R.emptyText("saved", "loading"),
  failed: R.emptyText("saved", "failed"),
  ready: R.emptyText("saved", "ready"),
  dossiers: R.emptyText("dossiers", "loading"),
  worklog: R.emptyText("worklog", "failed"),
};
console.log(JSON.stringify(out));
"""


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class ReaderSections(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        r = subprocess.run([shutil.which("node"), "-e", HARNESS, str(JS)],
                           capture_output=True, text=True, encoding="utf-8",
                           timeout=60)
        if r.returncode:
            raise AssertionError(r.stderr)
        cls.out = json.loads(r.stdout)

    # ---- sections ----

    def test_a_row_belongs_to_one_of_three_sections(self):
        self.assertEqual(self.out["sections"],
                         ["saved", "dossiers", "dossiers", "worklog",
                          "worklog", "worklog", "dossiers"])
        self.assertEqual(self.out["sectionIds"],
                         ["saved", "dossiers", "worklog"])

    def test_list_is_first_everywhere_and_the_log_has_no_picture_views(self):
        self.assertEqual(self.out["listFirst"], ["list", "list", "list"])
        self.assertEqual(self.out["worklogViews"], ["list"])

    # ---- labels ----

    def test_a_source_says_where_it_is_from_then_how_it_was_saved(self):
        self.assertEqual(self.out["source"], [
            "Instagram, saved through Notes", "YouTube, subscription",
            "Web page, Chrome reading list", "Document, added by hand", ""])

    def test_length_is_the_running_time_when_known_else_the_reading_time(self):
        self.assertEqual(self.out["length"], [
            "1 h 05 video", "15 min video", "under 1 min video",
            "3 min read", "Summary pending", ""])

    def test_length_bands(self):
        # A 21-minute video with a 2-minute summary is long: the running
        # time decides.
        self.assertEqual(self.out["bands"],
                         ["short", "medium", "medium", "long", ""])

    # ---- when ----

    def test_no_when_passes_everything(self):
        self.assertTrue(self.out["when"]["none"])

    def test_today_seven_days_thirty_days_and_this_year(self):
        w = self.out["when"]
        self.assertEqual(w["today"], [True, False])
        self.assertEqual(w["week"], [True, False])
        self.assertEqual(w["month"], [True, False])
        self.assertEqual(w["year"], [True, False])

    def test_a_range_may_be_open_at_either_end(self):
        self.assertEqual(self.out["when"]["range"], [True, False, True, True])

    def test_an_undated_or_future_row_is_not_in_the_last_seven_days(self):
        self.assertFalse(self.out["when"]["undated"])
        self.assertFalse(self.out["when"]["future"])

    def test_the_when_chip_says_what_is_chosen(self):
        self.assertEqual(self.out["whenLabel"], [
            "Any time", "Last 30 days", "2026-03-01 to 2026-03-31",
            "Since 2026-03-01"])

    # ---- search ----

    def test_search_folds_punctuation_ands_terms_and_keeps_phrases(self):
        self.assertEqual(self.out["search"], [
            True, True, True, False,     # cap-rates; two terms; phrase; wrong order
            True, True, True, False,     # a topic; a subject; the source; absent
            True,                        # blank matches everything
            True, True])                 # a session's title and project; a summary

    # ---- Saved ----

    def test_placeholders_are_left_out_until_asked_for(self):
        self.assertEqual(self.out["saved"]["plain"], ["yt", "ig", "web"])
        self.assertEqual(self.out["saved"]["stubs"],
                         ["yt", "ig", "web", "stub"])

    def test_saved_filters(self):
        s = self.out["saved"]
        self.assertEqual(s["origin"], ["ig", "web"])
        self.assertEqual(s["week"], ["yt"])
        self.assertEqual(s["long"], ["yt"])
        self.assertEqual(s["short"], ["ig"])
        self.assertEqual(s["subject"], ["web"])
        self.assertEqual(s["none"], ["ig"])
        self.assertEqual(s["both"], [])
        self.assertEqual(s["query"], ["ig"])

    def test_a_chip_counts_what_choosing_it_would_show(self):
        f = self.out["savedFacets"]
        # Origins are counted with the origin filter left out, so the other
        # chips keep their numbers while one is on.
        self.assertEqual(f["origins"], {"youtube": 1, "instagram": 1, "web": 1})
        # Every other facet is counted inside the chosen origin.
        self.assertEqual(f["subjects"], {"Design": 1})
        self.assertEqual(f["length"], {"long": 1})
        self.assertEqual(f["stubs"], {})
        self.assertEqual(self.out["savedFacetsWeek"], {"youtube": 1})

    # ---- Dossiers ----

    def test_converted_copies_are_left_out_until_asked_for(self):
        d = self.out["dossiers"]
        self.assertEqual(d["plain"], ["a", "b", "plan"])
        self.assertEqual(d["converted"], ["a", "b", "copy", "plan"])

    def test_dossier_filters(self):
        d = self.out["dossiers"]
        self.assertEqual(d["project"], ["a", "plan"])
        self.assertEqual(d["noProject"], ["b"])
        self.assertEqual(d["plans"], ["plan"])
        # A dossier is dated by its last change: rebuilt yesterday counts.
        self.assertEqual(d["week"], ["a"])

    def test_dossier_chip_counts(self):
        f = self.out["dossierFacets"]
        self.assertEqual(f["kinds"], {"dossier": 2, "plan": 1})
        self.assertEqual(f["projects"], {"shop": 2, "": 1})
        self.assertEqual(f["converted"], {"converted": 1})

    def test_clear_shows_only_when_a_filter_of_this_section_is_set(self):
        self.assertEqual(self.out["any"], [False, True, False, True, True])

    # ---- order ----

    def test_a_click_on_a_heading_starts_natural_then_reverses(self):
        self.assertEqual(self.out["nextSort"], [
            {"col": "name", "dir": "asc"},
            {"col": "name", "dir": "desc"},
            {"col": "length", "dir": "desc"},
            {"col": "saved", "dir": "desc"}])

    def test_each_column_orders_the_rows(self):
        o = self.out["order"]
        self.assertEqual(o["nameAsc"], ["ig", "stub", "web", "yt"])
        self.assertEqual(o["nameDesc"], ["yt", "web", "stub", "ig"])
        self.assertEqual(o["savedDesc"], ["yt", "stub", "ig", "web"])
        self.assertEqual(o["savedAsc"], ["web", "ig", "stub", "yt"])
        self.assertEqual(o["lengthDesc"], ["yt", "web", "ig", "stub"])
        self.assertEqual(o["sourceAsc"], ["ig", "web", "stub", "yt"])

    def test_a_row_with_no_value_goes_last_either_way(self):
        self.assertEqual(self.out["emptyLast"]["asc"], ["n3", "n2", "n1", "n4"])
        self.assertEqual(self.out["emptyLast"]["desc"], ["n2", "n3", "n1", "n4"])

    def test_dossiers_open_on_the_most_recently_changed(self):
        self.assertEqual(self.out["updatedDefault"], ["a", "b", "copy", "plan"])

    def test_sorting_returns_a_copy(self):
        self.assertEqual(self.out["sortLeavesInput"],
                         ["yt", "ig", "web", "stub"])

    # ---- work log ----

    def test_a_week_is_named_for_its_seven_days(self):
        self.assertEqual(self.out["week"], [
            "Week of 13 to 19 Dec", "Week of 29 Nov to 5 Dec",
            "2026-12-19", "2026-12-26", "2026-12-19", "Sat 19 Dec 2026"])

    def test_a_folder_name_reads_as_the_title_it_stands_for(self):
        self.assertEqual(self.out["runTitle"], [
            "Mail check: Read the mail", "Plain title", ""])

    def test_the_log_is_weeks_of_days_newest_first(self):
        tree = self.out["tree"]
        self.assertEqual([w["end"] for w in tree], ["2026-12-26", "2026-12-19"])
        # The current week has no rollup yet and still shows.
        self.assertEqual((tree[0]["rollup"], tree[0]["sessions"]), (None, 1))
        self.assertEqual((tree[1]["rollup"], tree[1]["sessions"]), ("wk", 5))
        self.assertEqual([d["day"] for d in tree[1]["days"]],
                         ["2026-12-19", "2026-12-18"])

    def test_a_days_rollups_lead_all_projects_first(self):
        day = self.out["tree"][1]["days"][0]
        self.assertEqual(day["rollups"], ["cross19", "day19cal", "day19shop"])
        self.assertEqual(day["sessions"], 4)

    def test_a_days_runs_of_one_routine_fold_into_one_row(self):
        day = self.out["tree"][1]["days"][0]
        # Latest first; the two "Read mail" runs are one row placed at its
        # latest run (18:30), opening to both, newest first.
        self.assertEqual(day["entries"], [
            {"fold": ["s3", "s1"], "time": "1830",
             "label": "Calendar: Read mail, 2 runs", "shipped": 2,
             "title": "2026-12-19 1830 calendar"},
            "s4", "s2"])

    def test_one_run_of_a_routine_is_a_plain_row_and_a_brief_is_in_its_day(self):
        # Nothing to fold: the single run opens its own retro.
        day = self.out["tree"][1]["days"][1]
        self.assertEqual(day["entries"], ["s5", "brief"])

    def test_each_run_can_be_shown_on_its_own_row(self):
        self.assertEqual(self.out["treeEach"], ["s3", "s4", "s2", "s1"])
        self.assertTrue(self.out["inputUntouched"])

    def test_what_a_log_row_is_called(self):
        self.assertEqual(self.out["names"], [
            "Week of 13 to 19 Dec", "All projects", "Day rollup: shop",
            "Calendar: Read mail", "Morning brief",
            "2026-12-19 0900 shop", "Calendar: Read mail"])

    def test_a_project_filter_keeps_that_projects_rows(self):
        self.assertEqual(self.out["logProject"], ["day19shop", "s4", "s6"])

    # ---- pictures ----

    def test_rows_split_by_whether_they_have_a_picture(self):
        self.assertEqual(self.out["pictures"],
                         {"withPic": ["p1", "p3"], "without": ["p2", "p4"]})

    # ---- found in the text ----

    def test_text_hits_add_rows_of_this_section_not_already_shown(self):
        # "yt" is already shown; "stub" is a placeholder the filters leave
        # out; a hit with no row is dropped; one row is added once.
        self.assertEqual(self.out["finds"]["found"],
                         [["web", "the word in context"]])
        self.assertTrue(self.out["findsKeepRows"])

    def test_hits_in_the_other_sections_are_counted(self):
        self.assertEqual(self.out["finds"]["elsewhere"],
                         {"dossiers": 1, "worklog": 2})

    # ---- an empty section ----

    def test_saved_does_not_say_nothing_was_saved_before_it_has_loaded(self):
        e = self.out["empty"]
        self.assertIn("Loading", e["loading"])
        self.assertNotIn("Nothing saved", e["loading"])
        self.assertIn("could not be read", e["failed"])
        self.assertNotIn("Nothing saved", e["failed"])
        self.assertTrue(e["ready"].startswith("Nothing saved yet"))

    def test_the_other_sections_do_not_wait_on_saved(self):
        e = self.out["empty"]
        self.assertTrue(e["dossiers"].startswith("No dossiers or plans yet"))
        self.assertTrue(e["worklog"].startswith("No retros yet"))


if __name__ == "__main__":
    unittest.main()
