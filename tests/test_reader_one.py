"""One Reader window, three sections: Saved, Dossiers, Work log.

The owner's call (2026-12-20, from the Reader audit of 2026-11-30). It
replaces the one mixed list of 2026-11-06, in which the log of sessions was
2,472 of 4,463 rows and buried the rest. These pin the pieces that make it
three sections in one window:

- a capture from /api/ingestfeed becomes a row every view can read (where it
  is from and how it was saved are two facts, it opens as a vault note, its
  first picture is its thumb);
- the base every section, count and filter reads is documents + captures;
- the header switches section and no longer starts a reading room;
- List is the default view, its column headings order it, and the picture
  views are offered where a section has pictures.

What decides a row's section, filters and order is static/reader-sections.js,
tested by its behaviour in tests/test_reader_sections.py.
"""

from pathlib import Path
import json
import re
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "static"
APP = (STATIC / "app.js").read_text(encoding="utf-8")
HTML = (STATIC / "index.html").read_text(encoding="utf-8")


def _function(name):
    """The source of one top-level `function name(...) {...}` in app.js."""
    start = APP.index("function " + name + "(")
    depth = 0
    # The body opens after the parameter list, which may hold `= {}` itself.
    for i in range(APP.index(") {", start) + 2, len(APP)):
        if APP[i] == "{":
            depth += 1
        elif APP[i] == "}":
            depth -= 1
            if depth == 0:
                return APP[start:i + 1]
    raise AssertionError("unbalanced " + name)


class ThreeSections(unittest.TestCase):

    def test_the_base_is_documents_and_captures(self):
        self.assertIn("(readerDocs || []).concat(readerInflow || [])",
                      _function("rdocBase"))

    def test_the_header_switches_between_the_three_sections(self):
        head = _function("renderReaderHead")
        self.assertIn("RDR.SECTIONS.forEach", head)
        self.assertIn("rdrSetSection(s.id)", head)
        # Each section is counted from the same base the list reads.
        self.assertIn("RDR.sectionOf(it) === s.id", head)

    def test_the_header_no_longer_starts_a_reading_room(self):
        # Reading rooms are left out for now (the owner's fifth decision).
        head = _function("renderReaderHead")
        self.assertNotIn("New room", head)
        self.assertNotIn("openNewRoom", head)
        self.assertNotIn("Everything to read", APP)

    def test_the_sections_code_loads_before_app_js(self):
        scripts = re.findall(r'<script src="/([^"]+)"', HTML)
        self.assertLess(scripts.index("reader-sections.js"),
                        scripts.index("app.js"))
        self.assertIn('<link rel="stylesheet" href="/reader-sections.css">',
                      HTML)
        # Explore registers before Shelves, so the switch reads
        # List / Explore / Shelves.
        self.assertLess(scripts.index("reader-explore.js"),
                        scripts.index("reader-shelves.js"))

    def test_list_is_the_default_view_in_every_section(self):
        view = _function("rdrView")
        self.assertIn('rdrViews[section] || "list"', view)
        self.assertNotIn('["grid", "Grid"]', APP)
        self.assertNotIn("renderRdocGrid", APP)

    def test_a_column_heading_orders_the_list(self):
        head = _function("rdrHead")
        self.assertIn("RDR.nextSort(section, rdrSortOf(section), c.id)", head)
        self.assertIn('lsSet("vira-reader-sort", rdrSort)', head)
        self.assertIn("aria-sort", head)

    def test_filters_are_a_row_of_chips_not_one_picker(self):
        bar = _function("rdocBar")
        self.assertIn("rdrChip(", bar)
        self.assertIn("RDR.facets(", bar)
        for gone in ("readerShowPicker", "rdocTagPicker", "Show: usual mix"):
            self.assertNotIn(gone, APP)

    def test_a_picture_view_gets_only_rows_with_a_picture(self):
        render = _function("renderReaderDocs")
        self.assertIn("RDR.splitPictures(rows)", render)
        self.assertIn("pics.withPic.forEach", render)
        self.assertIn("in the List", render)

    def test_the_search_box_also_asks_for_matches_in_the_text(self):
        ask = _function("rdrAskText")
        self.assertIn('"/api/reading/search?q="', ask)
        render = _function("renderReaderDocs")
        self.assertIn("RDR.textFinds(", render)
        self.assertIn('"Found in the text ("', render)

    def test_the_work_log_is_drawn_as_weeks_of_days(self):
        self.assertIn("RDR.worklogTree(rows, f.eachRun)",
                      _function("rdrRenderLog"))

    def test_a_dossier_row_offers_its_versions_artifact_and_session(self):
        menu = _function("rdrDossierMenu")
        for part in ("it.artifact", "it.versions", "it.written_by"):
            self.assertIn(part, menu)


HARNESS = r"""
const src = require("node:fs").readFileSync(0, "utf8");
const MONTHS = ["January","February","March","April","May","June","July",
  "August","September","October","November","December"];
const READER_CAPTURE_KINDS = { youtube: "YouTube", x: "X post", notes: "Notes capture",
  other: "other capture" };
const READER_KIND = Object.assign({}, READER_CAPTURE_KINDS);
const RDOC_UNTAGGED = " untagged";
let rdocGroup = "month";
const rdocTagsOf = (it, ax) => ((it.tags || {})[ax] || []);
eval(src);
const row = readerCaptureRow({
  id: "if1", path: "wiki/a.md", title: "A talk", source: "youtube",
  origin: "youtube", date: "2026-11-05", url: "https://youtu.be/x",
  blurb: "b", topics: ["ai", "cad"], seconds: 237, minutes: 3,
  subjects: ["Design"], images: [{ path: "wiki/assets/a/p 1.jpg" }],
});
const reel = readerCaptureRow({ id: "if5", path: "wiki/r.md", title: "Reel",
  source: "notes", origin: "instagram", date: "2026-11-06", topics: [],
  images: [], stub: true });
const odd = readerCaptureRow({ id: "if2", path: "wiki/b.md", title: "B",
  source: "mystery", date: "", topics: [], images: [] });
const waiting = readerCaptureRow({ id: "if3", path: "raw/x/c.md", title: "C",
  source: "x", date: "2026-11-28", blurb: "What it says.", topics: [],
  images: [], pending: true });
const bare = readerCaptureRow({ id: "if4", path: "raw/x/d.md", title: "D",
  source: "x", date: "2026-11-28", topics: [], images: [], pending: true });
process.stdout.write(JSON.stringify({
  row, reel, odd, waiting, bare,
  bucket: rdocBucket(row), undated: rdocBucket(odd),
  label: rdocGroupLabel("2026-11"),
}));
"""


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class CaptureRows(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        src = "\n".join(_function(n) for n in
                        ("readerCaptureRow", "rdocBucket", "readerKindPlural",
                         "rdocGroupLabel"))
        src = "const READER_KIND_PLURAL = {};\n" + src
        r = subprocess.run([shutil.which("node"), "-e", HARNESS], input=src,
                           capture_output=True, text=True, encoding="utf-8",
                           timeout=60)
        if r.returncode:
            raise AssertionError(r.stderr)
        cls.out = json.loads(r.stdout)

    def test_a_capture_reads_as_a_document_row(self):
        row = self.out["row"]
        self.assertEqual(row["kind"], "youtube")
        self.assertEqual(row["locator_kind"], "vault")
        self.assertEqual(row["locator"], "wiki/a.md")
        self.assertEqual(row["created"], "2026-11-05")
        self.assertEqual(row["tags"]["theme"], ["ai", "cad"])
        self.assertEqual(row["thumb"],
                         "/api/vault/thumb?path=wiki%2Fassets%2Fa%2Fp%201.jpg")
        self.assertTrue(row["capture"])

    def test_where_it_is_from_and_how_it_was_saved_are_two_facts(self):
        reel = self.out["reel"]
        self.assertEqual((reel["origin"], reel["via"]), ("instagram", "notes"))
        self.assertTrue(reel["stub"])
        self.assertFalse(self.out["row"]["stub"])

    def test_length_and_subjects_ride_the_row(self):
        row = self.out["row"]
        self.assertEqual((row["seconds"], row["minutes"]), (237, 3))
        self.assertEqual(row["subjects"], ["Design"])
        self.assertEqual(self.out["odd"]["subjects"], [])
        self.assertEqual(self.out["odd"]["seconds"], 0)

    def test_an_unknown_source_is_other_and_has_no_thumb(self):
        self.assertEqual(self.out["odd"]["kind"], "other")
        self.assertEqual(self.out["odd"]["thumb"], "")

    def test_a_capture_with_no_summary_yet_says_so_and_opens_the_saved_file(self):
        w = self.out["waiting"]
        self.assertTrue(w["pending"])
        self.assertEqual(w["blurb"], "Summary pending. What it says.")
        self.assertEqual((w["locator_kind"], w["locator"], w["missing"]),
                         ("vault", "raw/x/c.md", False))
        self.assertEqual(self.out["bare"]["blurb"], "Summary pending")
        self.assertFalse(self.out["row"]["pending"])
        self.assertEqual(self.out["row"]["blurb"], "b")

    def test_the_picture_views_bucket_by_month(self):
        self.assertEqual(self.out["bucket"], "2026-11")
        self.assertEqual(self.out["undated"], " untagged")
        self.assertEqual(self.out["label"], "November 2026")


LOADING = r"""
const src = require("node:fs").readFileSync(0, "utf8");
const READER_CAPTURE_KINDS = { youtube: "YouTube" };
const READER_DEFAULT_SOURCES = ["youtube"];
const rdrExtra = new Set();
let readerInflow = [], readerSources = [], readerOrigins = [];
let readerInflowKey = null, readerInflowFailed = false;
let answer = null;                 // what the feed says next; null = it fails
const api = async () => {
  if (!answer) throw new Error("vault unreadable");
  return answer;
};
eval(src);
const one = { items: [{ id: "a", path: "wiki/a.md", title: "A",
  source: "youtube", topics: [], images: [] }], sources: [], origins: [] };
(async () => {
  const out = { before: readerSavedState() };
  await loadReaderInflow();
  out.failedFirst = [readerSavedState(), readerInflow.length];
  answer = one;
  out.retried = await loadReaderInflow();   // a failed read is asked again
  out.loaded = [readerSavedState(), readerInflow.length];
  out.sameAgain = await loadReaderInflow();
  answer = { items: [], sources: [], origins: [] };
  await loadReaderInflow(true);
  out.trulyEmpty = [readerSavedState(), readerInflow.length];
  answer = null;
  await loadReaderInflow(true);
  out.failedLater = [readerSavedState(), readerInflow.length];
  process.stdout.write(JSON.stringify(out));
})();
"""


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class SavedWhileItLoads(unittest.TestCase):
    """Saved arrives after the documents (a cold read of the vault took
    about ten seconds on the live app, 2026-12-21). Until it answers the
    section is loading, not empty."""

    @classmethod
    def setUpClass(cls):
        src = "\n".join(_function(n) for n in
                        ("readerCaptureRow", "readerWantSources",
                         "loadReaderInflow", "readerSavedState"))
        # _function starts at the word `function`, past the `async` before it.
        src = src.replace("function loadReaderInflow(",
                          "async function loadReaderInflow(")
        r = subprocess.run([shutil.which("node"), "-e", LOADING], input=src,
                           capture_output=True, text=True, encoding="utf-8",
                           timeout=60)
        if r.returncode:
            raise AssertionError(r.stderr)
        cls.out = json.loads(r.stdout)

    def test_saved_is_loading_until_the_first_read_answers(self):
        self.assertEqual(self.out["before"], "loading")

    def test_a_read_that_fails_says_so_and_is_asked_again(self):
        self.assertEqual(self.out["failedFirst"], ["failed", 0])
        self.assertTrue(self.out["retried"])
        self.assertEqual(self.out["failedLater"], ["failed", 0])

    def test_a_read_that_answers_is_ready_even_with_nothing_saved(self):
        self.assertEqual(self.out["loaded"], ["ready", 1])
        self.assertFalse(self.out["sameAgain"])
        self.assertEqual(self.out["trulyEmpty"], ["ready", 0])

    def test_the_list_and_the_section_count_read_that_state(self):
        self.assertIn("RDR.emptyText(section, readerSavedState())",
                      _function("renderReaderDocs"))
        self.assertNotIn("Nothing saved yet", APP)
        head = _function("renderReaderHead")
        self.assertIn('s.id === "saved" && readerSavedState() !== "ready"',
                      head)


if __name__ == "__main__":
    unittest.main()
