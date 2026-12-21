"""Search inside the documents the Reader lists.

What is pinned here, because each is something the screen relies on:
  1. A hit carries the Reader's own address for the document: a vault path,
     an `@sessions/` path, or a `/docs/...` address.
  2. Matching is the title filter's matching: folded, every term present,
     a quoted phrase kept whole, a part of a word enough.
  3. Code and style in a page are never matched; a page's data blocks are.
  4. A file added, changed or removed is seen by the next search.
  5. A vault or folder that is not there gives no hits and no error.
"""
import json
import threading
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from server import ingestfeed, readersearch, readinglist, sessionvault, settings

SESSION_FOLDER = "2026/2026-11/2026-11-24/2026-11-24 0937 proj - Set up"


def note(frontmatter, body):
    return "---\n" + frontmatter.strip() + "\n---\n" + body


def page(body, head=""):
    return ("<!DOCTYPE html><html><head><title>A page</title>" + head
            + "</head><body>" + body + "</body></html>")


class Base(unittest.TestCase):
    """Every place the search reads is rooted in one temporary folder, and
    the files are checked on every search (no wait between checks)."""

    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.vault = root / "vault"
        self.sessions = root / "sessions-vault"
        self.docs = root / "static" / "docs"
        self.explainer = root / "static" / "explainer"
        for d in (self.vault / "wiki", self.sessions, self.docs, self.explainer):
            d.mkdir(parents=True)
        self.settings = {"vault_root": str(self.vault)}
        for p in (mock.patch.object(settings, "get", side_effect=self._setting),
                  mock.patch.dict(sessionvault._override,
                                  {"root": str(self.sessions)}),
                  mock.patch.object(readinglist, "DOCS_DIR", self.docs),
                  mock.patch.object(readinglist, "EXPLAINER_DIR", self.explainer),
                  mock.patch.object(readersearch, "REFRESH_S", 0),
                  mock.patch.object(readersearch, "SLOW_REFRESH_S", 0)):
            p.start()
            self.addCleanup(p.stop)
        self._forget()
        self.addCleanup(self._forget)

    def _setting(self, key, *_default):
        return self.settings.get(key, "")

    @staticmethod
    def _forget():
        readersearch.reset()
        ingestfeed._cache.update(key=None, cards=None, counts=None,
                                 root=None, at=0.0)

    def write(self, rel, text, base=None):
        p = (base or self.vault) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        return p

    def dossier(self, slug, html_text):
        return self.write(f"dossiers/{slug}/index.html", html_text, base=self.docs)

    def locators(self, q, **kw):
        return [h["locator"] for h in readersearch.search(q, **kw)["hits"]]


class AddressTests(Base):
    def test_a_word_only_in_a_note_body_is_found_at_its_vault_path(self):
        self.write("wiki/coffee-notes.md",
                   note("title: Morning notes", "We compared two heron sightings.\n"))
        out = readersearch.search("heron")
        self.assertEqual(out["hits"][0]["locator"], "wiki/coffee-notes.md")
        self.assertEqual(out["hits"][0]["locator_kind"], "vault")

    def test_the_answer_has_the_agreed_shape(self):
        self.write("wiki/a.md", "A heron stood there.\n")
        out = readersearch.search("heron")
        self.assertEqual(set(out), {"q", "hits", "more", "took_ms"})
        self.assertEqual(out["q"], "heron")
        self.assertIs(out["more"], False)
        self.assertIsInstance(out["took_ms"], int)
        self.assertEqual(set(out["hits"][0]),
                         {"locator", "locator_kind", "snippet"})

    def test_frontmatter_is_not_text(self):
        self.write("wiki/a.md", note("tags: [osprey]", "Nothing about birds.\n"))
        self.assertEqual(self.locators("osprey"), [])

    def test_briefs_sessions_and_plans_notes_are_covered(self):
        self.write("Briefs/2026-08-01.md", "The heron brief.\n")
        self.write("Sessions/2026-08-02 retro.md", "A heron retro.\n")
        self.write("plans/2026-09-01-thing.md", "# Plan\nCount each heron.\n")
        self.assertEqual(self.locators("heron"),
                         ["plans/2026-09-01-thing.md",
                          "Sessions/2026-08-02 retro.md",
                          "Briefs/2026-08-01.md"])

    def test_a_folder_the_reader_does_not_list_is_not_searched(self):
        self.write("raw/transcripts/long.md", "A heron transcript.\n")
        self.write("wiki/deeper/nested.md", "A nested heron.\n")
        self.assertEqual(self.locators("heron"), [])

    def test_a_sessions_vault_retro_is_found_at_its_sessions_address(self):
        folder = self.sessions / SESSION_FOLDER
        self.write("2026-11-24 0937 proj.md", "# proj\nFixed the kestrel bug.\n",
                   base=folder)
        self.write("weeks/2026-11-21 week.md", "One kestrel week.\n",
                   base=self.sessions)
        out = readersearch.search("kestrel")
        self.assertEqual(
            [h["locator"] for h in out["hits"]],
            [f"@sessions/{SESSION_FOLDER}/2026-11-24 0937 proj.md",
             "@sessions/weeks/2026-11-21 week.md"])
        self.assertEqual({h["locator_kind"] for h in out["hits"]}, {"vault"})

    def test_conversation_pages_and_skipped_folders_are_not_retros(self):
        folder = self.sessions / SESSION_FOLDER
        self.write(sessionvault.CONVERSATION, "kestrel talk\n", base=folder)
        self.write("README.md", "kestrel readme\n", base=self.sessions)
        for skipped in sessionvault._SKIP_DIRS:
            self.write(f"{skipped}/copy.md", "kestrel copy\n", base=folder)
        self.assertEqual(self.locators("kestrel"), [])

    def test_the_sessions_walk_lists_what_retro_files_lists(self):
        folder = self.sessions / SESSION_FOLDER
        self.write("2026-11-24 0937 proj.md", "a kestrel\n", base=folder)
        self.write(sessionvault.CONVERSATION, "a kestrel\n", base=folder)
        self.write("work/notes.md", "a kestrel\n", base=folder)
        self.write("2026/2026-11/2026-11-24/2026-11-24 day rollup.md",
                   "a kestrel\n", base=self.sessions)
        self.write("weeks/2026-11-21 week.md", "a kestrel\n", base=self.sessions)
        want = sorted(readinglist.SESSIONS_PREFIX
                      + f.relative_to(self.sessions).as_posix()
                      for f in sessionvault.retro_files())
        self.assertEqual(sorted(self.locators("kestrel")), want)
        self.assertEqual(len(want), 3)

    def test_a_dossier_is_found_at_its_docs_address(self):
        self.dossier("garden-plan", page("<h1>Beds</h1><p>Plant the quince here.</p>"))
        out = readersearch.search("quince")
        self.assertEqual(out["hits"][0]["locator"], "/docs/dossiers/garden-plan/")
        self.assertEqual(out["hits"][0]["locator_kind"], "url")

    def test_an_explainer_page_is_found_at_its_address(self):
        self.write("atlas/index.html", page("<p>The quince map.</p>"),
                   base=self.explainer)
        self.write("index.html", page("<p>Top page quince.</p>"),
                   base=self.explainer)
        self.assertEqual(self.locators("quince"), ["/explainer/atlas/"])

    def test_the_registry_address_is_used_for_a_page_it_holds(self):
        self.dossier("compare", page("<p>Quince against medlar.</p>"))
        self.write("devlog/2026-10-01.html", page("<p>Quince log.</p>"),
                   base=self.docs)
        self.write("registry.json", json.dumps({"items": [
            {"locator": "/docs/dossiers/compare/index.html", "kind": "dossier",
             "title": "Compare", "created": "2026-10-02"},
            {"locator": "/docs/devlog/2026-10-01.html", "kind": "dossier",
             "title": "Log", "created": "2026-10-01"},
            {"locator": "/docs/../outside.html", "kind": "dossier"},
        ]}), base=self.docs)
        self.assertEqual(self.locators("quince"),
                         ["/docs/dossiers/compare/index.html",
                          "/docs/devlog/2026-10-01.html"])

    def test_a_capture_waiting_for_its_summary_is_found_once_the_feed_is_loaded(self):
        self.write("raw/chrome-reading-list/saved-page/capture.md",
                   note("title: Saved page", "An article about the plover.\n"))
        # Not before: the search never starts the feed's scan itself.
        self.assertEqual(self.locators("plover"), [])
        ingestfeed.scan()
        self.assertEqual(self.locators("plover"),
                         ["raw/chrome-reading-list/saved-page/capture.md"])


class PageTextTests(Base):
    def test_code_and_style_are_not_matched(self):
        self.dossier("p", page(
            "<p>Visible quince.</p><script>var walrus = 'narwhal';</script>"
            "<SCRIPT type=\"module\">import {dugong} from './x.js'</SCRIPT>"
            "<!-- a manatee note -->",
            head="<style>.beluga { color: red }</style>"))
        self.assertEqual(self.locators("quince"), ["/docs/dossiers/p/"])
        for hidden in ("walrus", "narwhal", "dugong", "beluga", "manatee"):
            self.assertEqual(self.locators(hidden), [], hidden)

    def test_tag_names_and_attributes_are_not_matched(self):
        self.dossier("p", page('<section class="orchard" data-kind="pear">'
                               "<p>Quince &amp; medlar&nbsp;jam</p></section>"))
        self.assertEqual(self.locators("section"), [])
        self.assertEqual(self.locators("orchard"), [])
        self.assertEqual(self.locators('"quince medlar jam"'), ["/docs/dossiers/p/"])

    def test_a_data_block_is_text_but_its_keys_are_not(self):
        data = {"sections": [{"heading": "Soil", "detail": "Add <b>loam</b> in spring"}],
                "picture": "A" * 400}
        self.dossier("p", page(
            "<p>Short page.</p>"
            f'<script type="application/json" id="data">{json.dumps(data)}</script>'))
        self.assertEqual(self.locators("loam spring"), ["/docs/dossiers/p/"])
        self.assertEqual(self.locators("heading"), [])
        self.assertEqual(self.locators("aaaaaaaa"), [])
        snippet = readersearch.search("loam")["hits"][0]["snippet"]
        self.assertIn("Add loam in spring", snippet)

    def test_a_broken_data_block_costs_only_itself(self):
        self.dossier("p", page('<p>Quince stays.</p>'
                               '<script type="application/json">{not json</script>'))
        self.assertEqual(self.locators("quince"), ["/docs/dossiers/p/"])

    def test_a_long_page_is_kept_up_to_the_cap(self):
        self.dossier("p", page("<p>" + "early quince " + "filler " * 200 + "late medlar</p>"))
        with mock.patch.object(readersearch, "HTML_TEXT_CAP", 300):
            self.assertEqual(self.locators("quince"), ["/docs/dossiers/p/"])
            self.assertEqual(self.locators("medlar"), [])


class MatchingTests(Base):
    def test_every_term_must_be_present(self):
        self.write("wiki/both.md", "A heron.\n\n" + "filler\n" * 50 + "An egret.\n")
        self.write("wiki/one.md", "Only a heron.\n")
        self.assertEqual(self.locators("heron egret"), ["wiki/both.md"])
        self.assertEqual(self.locators("egret heron"), ["wiki/both.md"])

    def test_a_quoted_phrase_is_one_term(self):
        self.write("wiki/phrase.md", "Yields follow cap rates closely.\n")
        self.write("wiki/apart.md", "Rates have a cap this year.\n")
        self.assertEqual(sorted(self.locators("cap rates")),
                         ["wiki/apart.md", "wiki/phrase.md"])
        self.assertEqual(self.locators('"cap rates"'), ["wiki/phrase.md"])
        self.assertEqual(self.locators('"cap rates" yields'), ["wiki/phrase.md"])

    def test_punctuation_and_case_fold_away_on_both_sides(self):
        self.write("wiki/spaced.md", "Notes on cap rates.\n")
        self.write("wiki/hyphen.md", "The Cap-Rates table.\n")
        both = ["wiki/hyphen.md", "wiki/spaced.md"]
        self.assertEqual(sorted(self.locators("cap-rates")), both)
        self.assertEqual(sorted(self.locators('"Cap Rates."')), both)
        self.assertEqual(sorted(self.locators("CAP_RATES")), both)

    def test_a_part_of_a_word_is_enough(self):
        self.write("wiki/a.md", "For the reader.\n")
        self.assertEqual(self.locators("read"), ["wiki/a.md"])

    def test_fold_matches_the_screen(self):
        self.assertEqual(readersearch.fold("  Visual   Network. "), "visual network")
        self.assertEqual(readersearch.fold("mobile-layout/V2"), "mobile layout v2")
        self.assertEqual(readersearch.terms('Cap-Rates "two words" a'),
                         ["cap rates", "two words"])

    def test_a_query_with_no_term_of_two_characters_finds_nothing(self):
        self.write("wiki/a.md", "a b c heron\n")
        for q in ("", " ", "a", "a b", '"-"', None):
            out = readersearch.search(q)
            self.assertEqual(out["hits"], [], q)
            self.assertFalse(out["more"])
        self.assertEqual(self.locators("a heron"), ["wiki/a.md"])

    def test_text_that_is_not_valid_utf8_is_still_searched(self):
        p = self.vault / "wiki" / "bytes.md"
        p.write_bytes(b"caf\xe9 heron \xff\xfe\n")
        out = readersearch.search("heron")
        self.assertEqual(out["hits"][0]["locator"], "wiki/bytes.md")
        self.assertIn("heron", out["hits"][0]["snippet"])


class SnippetTests(Base):
    def test_a_note_snippet_has_the_word_and_no_markup(self):
        body = ("# Field notes\n\n" + "Plain filler sentence here. " * 30 + "\n\n"
                "## Sightings\n\n"
                "- We saw **two** [grey heron](https://example.com/h) birds near "
                "[[marsh-map|the marsh]] and `noted` it ![[photo.png]]\n\n"
                + "More filler follows after. " * 30 + "\n")
        self.write("wiki/a.md", note("title: Field notes", body))
        snippet = readersearch.search("heron")["hits"][0]["snippet"]
        self.assertIn("two grey heron birds near the marsh and noted it", snippet)
        for mark in ("**", "[", "]", "(", "`", "#", "<", "example.com", "\n", "  "):
            self.assertNotIn(mark, snippet)
        self.assertTrue(snippet.startswith("\u2026") and snippet.endswith("\u2026"))
        self.assertLessEqual(len(snippet), readersearch.SNIPPET_CHARS + 2)
        self.assertGreater(len(snippet), 100)

    def test_a_short_note_is_shown_whole_without_an_ellipsis(self):
        self.write("wiki/a.md", "A single heron.\n")
        self.assertEqual(readersearch.search("heron")["hits"][0]["snippet"],
                         "A single heron.")

    def test_a_page_snippet_has_the_word_and_no_markup(self):
        self.dossier("p", page("<p>" + "Lead text. " * 40 + "</p><p>The <em>ripe</em> "
                               "quince &amp; the medlar.</p><p>" + "Tail text. " * 40 + "</p>"))
        snippet = readersearch.search("quince")["hits"][0]["snippet"]
        self.assertIn("The ripe quince & the medlar.", snippet)
        for mark in ("<", ">", "&amp;", "\n", "  "):
            self.assertNotIn(mark, snippet)
        self.assertLessEqual(len(snippet), readersearch.SNIPPET_CHARS + 2)

    def test_the_snippet_is_around_the_first_term_found_in_the_text(self):
        self.write("wiki/a.md", "Start. " * 60 + "An egret came first. "
                   + "Middle. " * 60 + "Then a heron.\n")
        snippet = readersearch.search("heron egret")["hits"][0]["snippet"]
        self.assertIn("egret", snippet)

    def test_a_phrase_is_found_across_markup(self):
        self.write("wiki/a.md", "Watch the **cap**-_rates_ move.\n")
        snippet = readersearch.search('"cap rates"')["hits"][0]["snippet"]
        self.assertIn("cap", snippet)
        self.assertNotIn("*", snippet)

    def test_words_inside_a_link_address_are_shown_without_markup(self):
        self.write("wiki/a.md", "See [the page](https://example.com/wagtail-guide).\n")
        snippet = readersearch.search("wagtail")["hits"][0]["snippet"]
        self.assertIn("wagtail", snippet)
        for mark in ("[", "]", "(", ")"):
            self.assertNotIn(mark, snippet)


class LimitAndOrderTests(Base):
    def test_limit_caps_the_hits_and_more_says_so(self):
        for i in range(5):
            self.write(f"wiki/n{i}.md", "A heron.\n")
        out = readersearch.search("heron", limit=2)
        self.assertEqual(len(out["hits"]), 2)
        self.assertTrue(out["more"])
        out = readersearch.search("heron", limit=5)
        self.assertEqual(len(out["hits"]), 5)
        self.assertFalse(out["more"])

    def test_limit_has_a_ceiling_and_a_floor(self):
        for i in range(5):
            self.write(f"wiki/n{i}.md", "A heron.\n")
        self.assertEqual(readersearch.MAX_LIMIT, 200)
        with mock.patch.object(readersearch, "MAX_LIMIT", 3):
            out = readersearch.search("heron", limit=5000)
        self.assertEqual(len(out["hits"]), 3)
        self.assertTrue(out["more"])
        self.assertEqual(len(readersearch.search("heron", limit=0)["hits"]), 1)
        self.assertEqual(len(readersearch.search("heron", limit="many")["hits"]), 5)

    def test_newest_first_then_the_undated_by_address(self):
        self.write("Briefs/2026-08-01.md", "heron\n")
        self.write("Briefs/2026-09-15.md", "heron\n")
        self.write("wiki/zebra-notes.md", "heron\n")
        self.write("wiki/apple-notes.md", "heron\n")
        self.write("wiki/dated-inside.md", note("created: 2026-09-01", "heron\n"))
        self.write("2026-10-02 0900 proj.md", "heron\n",
                   base=self.sessions / "2026/2026-10/2026-10-02/2026-10-02 0900 proj - x")
        self.assertEqual(self.locators("heron"), [
            "@sessions/2026/2026-10/2026-10-02/2026-10-02 0900 proj - x/2026-10-02 0900 proj.md",
            "Briefs/2026-09-15.md",
            "wiki/dated-inside.md",
            "Briefs/2026-08-01.md",
            "wiki/apple-notes.md",
            "wiki/zebra-notes.md",
        ])


class RefreshTests(Base):
    def test_a_file_added_after_the_first_search_is_found_by_the_next(self):
        self.write("wiki/old.md", "A heron.\n")
        self.assertEqual(self.locators("heron"), ["wiki/old.md"])
        self.write("wiki/new.md", "Another heron.\n")
        self.write("later.md", "A late heron.\n", base=self.sessions / "weeks")
        self.dossier("late", page("<p>A page heron.</p>"))
        self.assertEqual(sorted(self.locators("heron")),
                         ["/docs/dossiers/late/", "@sessions/weeks/later.md",
                          "wiki/new.md", "wiki/old.md"])

    def test_a_changed_file_is_read_again_and_a_removed_one_is_gone(self):
        a = self.write("wiki/a.md", "A heron.\n")
        b = self.write("wiki/b.md", "A heron too.\n")
        self.assertEqual(len(self.locators("heron")), 2)
        a.write_text("Now it is an egret, not the other bird.\n", encoding="utf-8")
        b.unlink()
        self.assertEqual(self.locators("heron"), [])
        self.assertEqual(self.locators("egret"), ["wiki/a.md"])

    def test_an_unchanged_file_is_not_read_again(self):
        self.write("wiki/a.md", "A heron.\n")
        self.write("wiki/b.md", "A heron.\n")
        with mock.patch.object(readersearch, "_load", wraps=readersearch._load) as load:
            self.locators("heron")
            self.locators("heron")
            self.write("wiki/c.md", "A heron.\n")
            self.assertEqual(len(self.locators("heron")), 3)
        self.assertEqual(load.call_count, 3)

    def test_a_burst_of_searches_checks_the_files_once(self):
        self.write("wiki/a.md", "A heron.\n")
        with mock.patch.object(readersearch, "REFRESH_S", 3600):
            self.assertEqual(self.locators("heron"), ["wiki/a.md"])
            self.write("wiki/b.md", "A heron.\n")
            self.assertEqual(self.locators("heron"), ["wiki/a.md"])
        self.assertEqual(len(self.locators("heron")), 2)

    def test_a_different_vault_replaces_what_was_held(self):
        self.write("wiki/a.md", "A heron.\n")
        self.assertEqual(self.locators("heron"), ["wiki/a.md"])
        other = Path(self.tmp.name) / "other-vault"
        self.write("wiki/z.md", "A heron elsewhere.\n", base=other)
        with mock.patch.object(readersearch, "REFRESH_S", 3600):
            self.settings["vault_root"] = str(other)
            self.assertEqual(self.locators("heron"), ["wiki/z.md"])

    def test_two_searches_at_once_read_each_file_once(self):
        for i in range(6):
            self.write(f"wiki/n{i}.md", "A heron.\n")
        real = readersearch._load
        calls = []

        def slow(entry):
            calls.append(entry[0])
            time.sleep(0.01)
            return real(entry)

        results = []
        with mock.patch.object(readersearch, "_load", side_effect=slow):
            threads = [threading.Thread(
                target=lambda: results.append(len(self.locators("heron"))))
                for _ in range(2)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        self.assertEqual(results, [6, 6])
        self.assertEqual(sorted(calls), sorted(set(calls)))
        self.assertEqual(len(calls), 6)

    def test_many_new_files_are_read_on_threads_with_the_same_result(self):
        for i in range(12):
            self.write(f"wiki/n{i:02d}.md", f"Heron number {i}.\n")
        with mock.patch.object(readersearch, "LOAD_THREADS_FROM", 4):
            self.assertEqual(self.locators("heron"),
                             [f"wiki/n{i:02d}.md" for i in range(12)])


class MissingPlacesTests(Base):
    def test_nothing_configured_finds_nothing_and_does_not_raise(self):
        self.settings.clear()
        gone = Path(self.tmp.name) / "not-there"
        with mock.patch.dict(sessionvault._override, {"root": None}), \
                mock.patch.object(readinglist, "DOCS_DIR", gone / "docs"), \
                mock.patch.object(readinglist, "EXPLAINER_DIR", gone / "explainer"):
            out = readersearch.search("heron")
        self.assertEqual(out["hits"], [])
        self.assertFalse(out["more"])

    def test_a_vault_folder_that_is_gone_contributes_nothing(self):
        self.dossier("p", page("<p>A heron page.</p>"))
        self.settings["vault_root"] = str(Path(self.tmp.name) / "not-there")
        with mock.patch.dict(sessionvault._override,
                             {"root": str(Path(self.tmp.name) / "nor-this")}):
            self.assertEqual(self.locators("heron"), ["/docs/dossiers/p/"])

    def test_a_settings_error_contributes_nothing(self):
        self.dossier("p", page("<p>A heron page.</p>"))
        with mock.patch.object(settings, "get", side_effect=OSError("no config")):
            self.assertEqual(self.locators("heron"), ["/docs/dossiers/p/"])

    def test_a_folder_named_like_a_note_is_skipped(self):
        (self.vault / "wiki" / "folder.md").mkdir()
        self.write("wiki/real.md", "A heron.\n")
        self.assertEqual(self.locators("heron"), ["wiki/real.md"])

    def test_a_file_removed_between_listing_and_snippet_gives_an_empty_snippet(self):
        p = self.write("wiki/a.md", "A heron.\n")
        self.locators("heron")
        with mock.patch.object(readersearch, "REFRESH_S", 3600):
            p.unlink()
            out = readersearch.search("heron")
        self.assertEqual(out["hits"], [{"locator": "wiki/a.md",
                                        "locator_kind": "vault", "snippet": ""}])


if __name__ == "__main__":
    unittest.main()
