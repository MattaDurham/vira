"""The Inflow scan.

Every case is rooted at ONE tmp vault. This module reads the vault's wiki
directory, so it is pinned inside the fixture —
`test_an_empty_fixture_root_reads_nothing` is the guard: a
source added later that reaches the real machine instead of the fixture
fails it on sight.
"""
import hashlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from server import ingestfeed


def note(fm, body=""):
    return "---\n" + fm.strip() + "\n---\n" + body


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.wiki = self.root / "wiki"
        self.wiki.mkdir(parents=True)
        (self.root / "raw").mkdir()
        patches = [
            mock.patch.object(ingestfeed, "vault_root", lambda: self.root),
            mock.patch.object(ingestfeed, "THUMB_DIR", self.root / "thumbs"),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        ingestfeed._cache.update(key=None, cards=None, counts=None,
                                root=None, at=0.0)
        self.addCleanup(lambda: ingestfeed._cache.update(
            key=None, cards=None, counts=None, root=None, at=0.0))

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, name, fm, body=""):
        p = self.wiki / (name + ".md")
        p.write_text(note(fm, body), encoding="utf-8")
        return p

    def asset(self, rel, data=b"\xff\xd8\xffimagebytes"):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return p

    def cards(self):
        return ingestfeed.scan(force=True)[0]

    def only(self):
        c = self.cards()
        self.assertEqual(len(c), 1, "expected exactly one card")
        return c[0]


class Isolation(Base):
    def test_an_empty_fixture_root_reads_nothing(self):
        cards, counts = ingestfeed.scan(force=True)
        self.assertEqual(cards, [])
        self.assertEqual(counts, {})

    def test_a_missing_vault_is_dormant_not_an_error(self):
        with mock.patch.object(ingestfeed, "vault_root", lambda: None):
            self.assertEqual(ingestfeed.scan(force=True), ([], {}))
            self.assertEqual(ingestfeed.feed()["items"], [])

    def test_a_note_that_is_not_a_source_summary_is_skipped(self):
        self.write("concept", "title: A concept\ntype: concept\ntags: [youtube]")
        self.assertEqual(self.cards(), [])


class Bucketing(Base):
    def test_the_raw_pointer_decides(self):
        self.write("a", 'title: A\ntype: source-summary\n'
                        'source: "[[raw/youtube-subs/a-xyz.md]]"')
        self.assertEqual(self.only()["source"], "youtube")

    def test_a_tag_answers_when_there_is_no_pointer(self):
        self.write("a", "title: A\ntype: source-summary\ntags: [voice-memo, cre]")
        self.assertEqual(self.only()["source"], "voice-memo")

    def test_the_url_host_is_the_last_rung(self):
        self.write("a", "title: A\ntype: source-summary\n"
                        "source_url: https://x.com/someone/status/1")
        self.assertEqual(self.only()["source"], "x")

    def test_the_pointer_outranks_a_tag_naming_another_source(self):
        # Real shape: an Instagram capture whose subject is a YouTube video
        # carries a `youtube` topic tag. The pointer is the fact.
        self.write("a", 'title: A\ntype: source-summary\n'
                        'source: "[[raw/instagram/ig-1.md]]"\n'
                        'tags: [youtube, explainer]\n'
                        'source_url: https://www.youtube.com/watch?v=z')
        self.assertEqual(self.only()["source"], "instagram")

    def test_a_chrome_reading_list_page_has_its_own_group(self):
        # Its tags are any Web Clipper save's and its host can be anything
        # (here YouTube's): only the raw pointer says where it came from.
        self.write("a", 'title: A\ntype: source-summary\n'
                        'source: "[[raw/chrome-reading-list/2026-11-28-a-1234abcd.md]]"\n'
                        'tags: [clippings, web-clip]\n'
                        'source_url: https://www.youtube.com/watch?v=z')
        self.assertEqual(self.only()["source"], "chrome-reading")

    def test_an_unknown_source_buckets_as_other(self):
        self.write("a", 'title: A\ntype: source-summary\n'
                        'source: "[[raw/chatgpt/c-1.md]]"')
        self.assertEqual(self.only()["source"], "other")

    def test_tags_parse_in_the_block_shape_too(self):
        self.write("a", "title: A\ntype: source-summary\ntags:\n"
                        "  - plaud-transcript\n  - meeting")
        c = self.only()
        self.assertEqual(c["source"], "plaud")
        self.assertEqual(c["topics"], ["meeting"])


class CardFields(Base):
    def setUp(self):
        super().setUp()
        self.asset("wiki/assets/a/chart.jpg")
        self.asset("wiki/assets/a/second.png")
        self.write(
            "radiant",
            'title: "Radiant — microreactors as a product"\n'
            'type: source-summary\n'
            'source_type: video-summary\n'
            'source: "[[raw/youtube-subs/a16z-9V.md]]"\n'
            'source_url: https://www.youtube.com/watch?v=9V\n'
            'created: 2026-08-05\n'
            'tags: [youtube, a16z, nuclear-power, cat/ai]',
            "# Radiant\n\n"
            "> Transcription caveat: names may be garbled.\n\n"
            "One of three a16z mini-documentaries published the same day, "
            "see [[wiki/american-dynamism|american-dynamism]].\n\n"
            "## Visuals\n\n"
            "- ![[wiki/assets/a/chart.jpg]] **1:29 — Archival core sections.**"
            " Mid-century drawing of the lattice."
            " [→ video](https://www.youtube.com/watch?v=9V&t=89s)\n"
            "- ![[wiki/assets/a/second.png]] **Reactor vessel cutaway.**"
            " A dimensioned section.\n")

    def test_the_headline_fields(self):
        c = self.only()
        self.assertEqual(c["title"], "Radiant — microreactors as a product")
        self.assertEqual(c["source"], "youtube")
        self.assertEqual(c["kind"], "video-summary")
        self.assertEqual(c["date"], "2026-08-05")
        self.assertEqual(c["url"], "https://www.youtube.com/watch?v=9V")
        self.assertEqual(c["raws"], ["raw/youtube-subs/a16z-9V.md"])
        self.assertEqual(c["path"], "wiki/radiant.md")

    def test_the_blurb_is_the_first_real_paragraph_with_links_flattened(self):
        c = self.only()
        self.assertTrue(c["blurb"].startswith("One of three a16z"))
        self.assertIn("american-dynamism", c["blurb"])
        self.assertNotIn("[[", c["blurb"])
        self.assertNotIn("Transcription caveat", c["blurb"])

    def test_a_quoted_title_comes_back_without_its_escapes(self):
        # 163 titles in the real vault are quotes inside a quoted scalar.
        # Stripping only the outer pair renders the backslashes on the card.
        self.write("q", 'title: "\\"Please stay\\" — a saved clip"\n'
                        'type: source-summary\ntags: [notes-app]')
        c = [x for x in self.cards() if x["path"].endswith("q.md")][0]
        self.assertEqual(c["title"], '"Please stay" — a saved clip')

    def test_platform_and_category_tags_are_not_topics(self):
        self.assertEqual(self.only()["topics"], ["a16z", "nuclear-power"])

    def test_visuals_carry_the_timestamp_label_prose_and_deep_link(self):
        imgs = self.only()["images"]
        self.assertEqual(len(imgs), 2)
        self.assertEqual(imgs[0]["at"], "1:29")
        self.assertEqual(imgs[0]["label"], "Archival core sections")
        self.assertEqual(imgs[0]["caption"], "Mid-century drawing of the lattice.")
        self.assertIn("t=89s", imgs[0]["link"])
        self.assertEqual(imgs[1]["at"], "")
        self.assertEqual(imgs[1]["label"], "Reactor vessel cutaway")
        self.assertEqual(imgs[1]["link"], "")

    def test_the_id_is_a_short_stable_hash(self):
        # 102 of this vault's note names are longer than 64 characters, so
        # the id is a digest of the path rather than the stem.
        c = self.only()
        self.assertLessEqual(len(c["id"]), 64)
        self.assertEqual(
            c["id"],
            "if" + hashlib.sha1(b"wiki/radiant.md").hexdigest()[:14])

    def test_a_very_long_note_name_still_keys_correctly(self):
        name = "a-" + ("very-long-" * 12) + "name"
        self.assertGreater(len(name), 64)
        self.write(name, "title: Long\ntype: source-summary\ntags: [notes-app]")
        card = [c for c in self.cards() if c["path"].endswith(name + ".md")][0]
        self.assertEqual(len(card["id"]), 16)


class Visuals(Base):
    def test_an_embed_outside_the_visuals_list_still_counts(self):
        self.asset("wiki/assets/b/inline.png")
        self.write("b", "title: B\ntype: source-summary\ntags: [notes-app]",
                   "Some prose.\n\n![[wiki/assets/b/inline.png]]\n")
        self.assertEqual(self.only()["image_count"], 1)

    def test_an_embed_whose_file_is_gone_is_not_offered(self):
        self.write("b", "title: B\ntype: source-summary\ntags: [notes-app]",
                   "![[wiki/assets/b/missing.png]]\n")
        self.assertEqual(self.only()["images"], [])

    def test_a_non_image_embed_is_not_an_image(self):
        self.asset("wiki/assets/b/deck.pdf", b"%PDF-")
        self.write("b", "title: B\ntype: source-summary\ntags: [notes-app]",
                   "![[wiki/assets/b/deck.pdf]]\n")
        self.assertEqual(self.only()["images"], [])

    def test_the_same_image_twice_is_one_image(self):
        self.asset("wiki/assets/b/one.jpg")
        self.write("b", "title: B\ntype: source-summary\ntags: [notes-app]",
                   "## Visuals\n\n- ![[wiki/assets/b/one.jpg]] **X.**\n\n"
                   "Later: ![[wiki/assets/b/one.jpg]]\n")
        self.assertEqual(self.only()["image_count"], 1)

    def test_a_visual_row_is_never_mistaken_for_the_blurb(self):
        self.asset("wiki/assets/b/one.jpg")
        self.write("b", "title: B\ntype: source-summary\ntags: [notes-app]",
                   "## Visuals\n\n- ![[wiki/assets/b/one.jpg]] **A label.** "
                   "Prose long enough to clear the blurb floor easily.\n")
        self.assertEqual(self.only()["blurb"], "")


class Pointers(Base):
    def test_raws_named_only_in_the_prose_are_found(self):
        # The merged voice-memo summary names its five recordings in the
        # body and carries no `source:` pointer at all.
        self.write("coffee", "title: Coffee\ntype: source-summary\n"
                             "tags: [voice-memo, cre]",
                   "Captured across [[raw/voice-memos/vm-1.md]] and "
                   "[[raw/voice-memos/vm-2.md]] on the morning.\n")
        c = self.only()
        self.assertEqual(c["source"], "voice-memo")
        self.assertEqual(c["raws"],
                         ["raw/voice-memos/vm-1.md", "raw/voice-memos/vm-2.md"])


class Feed(Base):
    def setUp(self):
        super().setUp()
        self.write("y", "title: Y\ntype: source-summary\ntags: [youtube]")
        self.write("n", "title: N\ntype: source-summary\ntags: [notes-app]")
        self.write("i1", "title: I1\ntype: source-summary\ntags: [instagram]")
        self.write("i2", "title: I2\ntype: source-summary\ntags: [instagram]")

    def test_the_default_shelf_is_the_five_named_routines(self):
        f = ingestfeed.feed(force=True)
        self.assertEqual({i["source"] for i in f["items"]}, {"youtube", "notes"})
        self.assertEqual(f["shown"], 2)
        self.assertEqual(f["total"], 4)

    def test_a_source_that_is_off_still_reports_its_count(self):
        f = ingestfeed.feed(force=True)
        chip = [c for c in f["sources"] if c["id"] == "instagram"][0]
        self.assertFalse(chip["on"])
        self.assertEqual(chip["count"], 2)

    def test_asking_for_a_source_includes_it(self):
        f = ingestfeed.feed(sources=["instagram"], force=True)
        self.assertEqual(f["shown"], 2)
        self.assertEqual({i["source"] for i in f["items"]}, {"instagram"})

    def test_other_captures_get_a_chip_of_their_own(self):
        self.write("o", 'title: O\ntype: source-summary\n'
                        'source: "[[raw/chatgpt/c.md]]"')
        f = ingestfeed.feed(force=True)
        chip = [c for c in f["sources"] if c["id"] == "other"][0]
        self.assertEqual(chip["count"], 1)
        self.assertFalse(chip["on"])

    def test_newest_first(self):
        self.write("old", "title: Old\ntype: source-summary\n"
                          "tags: [youtube]\ncreated: 2026-01-01")
        self.write("new", "title: New\ntype: source-summary\n"
                          "tags: [youtube]\ncreated: 2026-08-01")
        dates = [i["date"] for i in ingestfeed.feed(force=True)["items"]]
        self.assertEqual(dates, sorted(dates, reverse=True))

    def test_the_reader_gets_one_picture_path_and_the_true_count(self):
        for n in (1, 2, 3):
            self.asset(f"wiki/assets/b/{n}.png")
        self.write("b", "title: B\ntype: source-summary\ntags: [notes-app]",
                   "\n".join(f"![[wiki/assets/b/{n}.png]]" for n in (1, 2, 3)))
        everything = [s["id"] for s in ingestfeed.SOURCES] + ["other"]
        ingestfeed.scan(force=True)
        full = ingestfeed.feed(sources=everything)
        cover = ingestfeed.feed(sources=everything, cover_only=True)
        pick = lambda feed: next(c for c in feed["items"] if c["path"].endswith("b.md"))  # noqa: E731
        self.assertEqual(pick(cover)["images"], [{"path": pick(full)["images"][0]["path"]}])
        self.assertEqual(pick(cover)["image_count"], 3)
        self.assertEqual(cover["images"], full["images"])
        self.assertEqual(len(pick(ingestfeed.feed(sources=everything))["images"]), 3,
                         "the cached card keeps its whole list")

    def test_no_read_state_rides_the_feed(self):
        # Read marks were removed (owner's call, 2026-11-04): nothing on a
        # card or in the totals says whether it was read.
        f = ingestfeed.feed(force=True)
        self.assertNotIn("done", f)
        self.assertTrue(all("done" not in i for i in f["items"]))
        cards, _ = ingestfeed.scan()
        self.assertTrue(all("done" not in c for c in cards))


class Caching(Base):
    def test_a_new_note_invalidates_the_cache(self):
        self.write("a", "title: A\ntype: source-summary\ntags: [youtube]")
        self.assertEqual(len(ingestfeed.scan(force=True)[0]), 1)
        self.write("b", "title: B\ntype: source-summary\ntags: [youtube]")
        ingestfeed._cache["at"] = 0.0         # step past the short TTL
        self.assertEqual(len(ingestfeed.scan()[0]), 2)


class Assets(Base):
    def test_a_real_file_resolves(self):
        p = self.asset("wiki/assets/a/chart.jpg")
        # .resolve() on both sides: macOS tmp is a symlink (/var ->
        # /private/var) and asset_path resolves for containment.
        self.assertEqual(ingestfeed.asset_path("wiki/assets/a/chart.jpg"),
                         p.resolve())

    def test_a_path_that_escapes_the_vault_is_refused(self):
        outside = self.root.parent / "secret.jpg"
        outside.write_bytes(b"x")
        self.addCleanup(outside.unlink)
        self.assertIsNone(ingestfeed.asset_path("../secret.jpg"))
        self.assertIsNone(ingestfeed.asset_path("wiki/../../secret.jpg"))

    def test_a_note_is_not_an_asset(self):
        self.write("a", "title: A\ntype: source-summary")
        self.assertIsNone(ingestfeed.asset_path("wiki/a.md"))

    def test_a_missing_file_is_none(self):
        self.assertIsNone(ingestfeed.asset_path("wiki/assets/nope.jpg"))

    def test_no_vault_means_no_asset(self):
        with mock.patch.object(ingestfeed, "vault_root", lambda: None):
            self.assertIsNone(ingestfeed.asset_path("wiki/assets/a.jpg"))

    def test_a_thumb_falls_back_to_the_original_when_there_is_no_sips(self):
        p = self.asset("wiki/assets/a/chart.jpg")
        with mock.patch.object(ingestfeed.shutil, "which", lambda n: None):
            self.assertEqual(ingestfeed.thumb_path("wiki/assets/a/chart.jpg"),
                             p.resolve())

    def test_a_thumb_of_a_non_image_is_none(self):
        self.asset("wiki/assets/a/deck.pdf", b"%PDF-")
        self.assertIsNone(ingestfeed.thumb_path("wiki/assets/a/deck.pdf"))


class Table(unittest.TestCase):
    def test_every_source_row_is_complete(self):
        for s in ingestfeed.SOURCES:
            for key in ("id", "label", "on", "glyph", "paths", "tags", "hosts"):
                self.assertIn(key, s, s.get("id"))

    def test_the_six_named_routines_are_the_default(self):
        self.assertEqual(
            set(ingestfeed.DEFAULT_ON),
            {"youtube", "x", "voice-memo", "plaud", "notes", "chrome-reading"})


class Pending(Base):
    """A saved capture with no summary yet is listed, from the raw file
    itself, until its summary arrives (84 Chrome reading list pages sat
    unlisted for twelve days while the nightly summary run failed)."""

    PAGE = ("title: \"A saved page\"\n"
            "source: \"https://example.com/a-page\"\n"
            "created: 2026-11-28\n"
            "description: \"What the page says.\"")

    def raw(self, rel, fm=None, body="words " * 440):
        p = self.root / "raw" / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(note(fm or self.PAGE, body), encoding="utf-8")
        return p

    def pending(self, **kw):
        return [c for c in ingestfeed.scan(force=True, **kw)[0]
                if c.get("pending")]

    def test_a_saved_page_with_no_summary_is_listed_from_the_raw_file(self):
        self.raw("chrome-reading-list/2026-11-28-a-page.md")
        (c,) = self.pending()
        self.assertEqual(
            (c["source"], c["path"], c["title"], c["date"], c["url"]),
            ("chrome-reading", "raw/chrome-reading-list/2026-11-28-a-page.md",
             "A saved page", "2026-11-28", "https://example.com/a-page"))
        self.assertEqual(c["blurb"], "What the page says.")
        self.assertEqual(c["minutes"], 2)
        self.assertEqual(c["raws"], [c["path"]])

    def test_it_is_the_summary_once_the_summary_arrives(self):
        self.raw("chrome-reading-list/2026-11-28-a-page.md")
        self.write("a-page", "title: Summary\ntype: source-summary\n"
                   "source: \"[[raw/chrome-reading-list/2026-11-28-a-page.md]]\"")
        cards = ingestfeed.scan(force=True)[0]
        self.assertEqual([(c["title"], bool(c.get("pending"))) for c in cards],
                         [("Summary", False)])

    def test_a_pointer_however_it_is_spelled_covers_the_capture(self):
        self.raw("x-bookmarks/x-one/capture.md")
        self.raw("x-bookmarks/x-two/capture.md")
        self.raw("youtube-subs/Chan-ABC.md")
        self.write("s", "title: S\ntype: source-summary", "\n".join((
            "[[raw/x-bookmarks/x-one]]",                  # the folder
            "[[raw/x-bookmarks/x-two/frames/1.jpg|a still]]",  # inside it
            "[[raw/youtube-subs/chan-abc#Notes]]")))      # no .md, other case
        self.assertEqual(self.pending(), [])

    def test_every_pointer_of_a_merged_summary_counts_not_the_first_eight(self):
        for n in range(10):
            self.raw(f"voice-memos/memo-{n}.md")
        self.write("merged", "title: M\ntype: source-summary", "\n".join(
            f"[[raw/voice-memos/memo-{n}.md]]" for n in range(10)))
        self.assertEqual(self.pending(), [])
        card = next(c for c in ingestfeed.scan()[0] if c["title"] == "M")
        self.assertEqual(len(card["raws"]), 8, "the card still shows eight")

    def test_a_capture_folder_one_level_down_is_found(self):
        self.raw("notes-app/captures/instagram-XYZ/capture.md",
                 fm="type: capture\ncaptured: \"2026-10-23\"\n"
                    "source_url: \"https://example.com/p/XYZ\"\n"
                    "title: \"A fetched post\"")
        (c,) = self.pending()
        self.assertEqual((c["source"], c["title"], c["date"], c["url"]),
                         ("notes", "A fetched post", "2026-10-23",
                          "https://example.com/p/XYZ"))

    def test_other_files_in_a_capture_folder_are_not_captures(self):
        self.raw("youtube-subs/vid-1/capture.md")
        self.raw("youtube-subs/vid-1/transcript.md")
        self.raw("youtube-subs/no-capture-yet/transcript.md")
        (self.root / "raw" / "youtube-subs" / ".gitkeep").write_text(
            "", encoding="utf-8")
        self.assertEqual([c["path"] for c in self.pending()],
                         ["raw/youtube-subs/vid-1/capture.md"])

    def test_a_folder_no_routine_saves_into_is_not_listed(self):
        self.raw("reading-room/A talk.md")
        self.raw("some-course/lesson.md")
        self.assertEqual(self.pending(), [])

    def test_a_file_with_no_frontmatter_takes_its_heading_and_file_day(self):
        p = self.root / "raw" / "voice-memos" / "memo-2026.md"
        p.parent.mkdir(parents=True)
        p.write_text("# Thoughts on the drive\n\nwords\n", encoding="utf-8")
        stamp = 1_800_000_000                       # 2027-01-15 UTC
        import os
        import time
        os.utime(p, (stamp, stamp))
        (c,) = self.pending()
        self.assertEqual(c["title"], "Thoughts on the drive")
        self.assertEqual(c["date"],
                         time.strftime("%Y-%m-%d", time.localtime(stamp)))
        self.assertEqual(c["url"], "")

    def test_a_capture_saved_later_shows_without_a_forced_scan(self):
        import os
        top = self.root / "raw" / "chrome-reading-list"
        top.mkdir(parents=True)
        self.assertEqual(self.pending(), [])
        self.raw("chrome-reading-list/later.md")
        st = top.stat()
        os.utime(top, ns=(st.st_atime_ns, st.st_mtime_ns + 10**9))
        ingestfeed._cache["at"] = 0.0         # step past the short TTL
        self.assertEqual(
            [c["path"] for c in ingestfeed.scan()[0] if c.get("pending")],
            ["raw/chrome-reading-list/later.md"])

    def test_a_capture_file_written_into_a_waiting_folder_is_picked_up(self):
        import os
        folder = self.root / "raw" / "x-bookmarks" / "x-slow"
        folder.mkdir(parents=True)
        self.assertEqual(self.pending(), [])
        self.raw("x-bookmarks/x-slow/capture.md")
        st = folder.stat()
        os.utime(folder, ns=(st.st_atime_ns, st.st_mtime_ns + 10**9))
        ingestfeed._cache["at"] = 0.0
        self.assertEqual(
            [c["path"] for c in ingestfeed.scan()[0] if c.get("pending")],
            ["raw/x-bookmarks/x-slow/capture.md"])

    def test_the_feed_and_status_say_how_many_are_waiting(self):
        self.raw("chrome-reading-list/a.md")
        self.raw("instagram/b.md")                 # a source that is off
        self.write("y", "title: Y\ntype: source-summary\ntags: [youtube]")
        f = ingestfeed.feed(force=True)
        self.assertEqual((f["shown"], f["pending"]), (2, 1))
        chips = {c["id"]: c["count"] for c in f["sources"]}
        self.assertEqual((chips["chrome-reading"], chips["instagram"]), (1, 1))
        st = ingestfeed.status()
        self.assertEqual((st["summaries"], st["pending"]), (1, 2))


if __name__ == "__main__":
    unittest.main()


class Origins(Base):
    """Where the content is from, apart from which routine fetched it."""

    def origin(self, fm):
        self.write("n", "type: source-summary\n" + fm)
        return self.only()["origin"]

    def test_an_instagram_link_saved_through_notes_is_from_instagram(self):
        self.write("reel", 'type: source-summary\ntitle: Reel\n'
                   'source: "[[raw/notes-app/reel]]"\n'
                   'source_url: https://www.instagram.com/reel/abc/')
        c = self.only()
        self.assertEqual(c["source"], "notes")
        self.assertEqual(c["origin"], "instagram")

    def test_a_note_of_the_owners_own_is_a_note(self):
        self.assertEqual(self.origin('source: "[[raw/notes-app/idea]]"'),
                         "note")

    def test_a_page_saved_through_notes_is_a_web_page(self):
        self.assertEqual(self.origin('source: "[[raw/notes-app/link]]"\n'
                                     'source_url: https://example.org/a'),
                         "web")

    def test_a_recording_has_no_address_and_is_a_recording(self):
        self.assertEqual(self.origin("tags: [plaud-transcript]"), "recording")
        self.write("memo", "type: source-summary\ntags: [voice-memo]")
        self.assertEqual({c["origin"] for c in self.cards()}, {"recording"})

    def test_a_chrome_reading_list_page_is_a_web_page(self):
        self.assertEqual(self.origin(
            'source: "[[raw/chrome-reading-list/p/capture]]"\n'
            'source_url: https://example.org/post'), "web")

    def test_a_file_added_by_hand_with_no_address_is_a_document(self):
        self.assertEqual(self.origin("title: A scanned PDF"), "document")

    def test_a_host_that_only_ends_in_the_same_letters_is_not_x(self):
        # xerox.com ends in "x.com"; a substring test filed it under X.
        self.write("n", "type: source-summary\n"
                   "source_url: https://www.xerox.com/printers")
        c = self.only()
        self.assertEqual(c["source"], "other")
        self.assertEqual(c["origin"], "web")

    def test_a_subdomain_counts_as_its_site(self):
        self.assertEqual(self.origin("source_url: https://m.youtube.com/w"),
                         "youtube")

    def test_the_feed_counts_what_is_shown_by_origin(self):
        self.write("a", 'type: source-summary\nsource: "[[raw/notes-app/a]]"\n'
                   'source_url: https://instagram.com/p/1')
        self.write("b", 'type: source-summary\nsource: "[[raw/notes-app/b]]"')
        self.write("c", "type: source-summary\ntags: [instagram]\n"
                   "source_url: https://instagram.com/p/2")
        feed = ingestfeed.feed(force=True)
        got = {o["id"]: o["count"] for o in feed["origins"]}
        # The Instagram routine is off by default, so only the one saved
        # through Notes is shown and counted.
        self.assertEqual(got["instagram"], 1)
        self.assertEqual(got["note"], 1)
        self.assertEqual([o["id"] for o in feed["origins"]],
                         [o["id"] for o in ingestfeed.ORIGINS])

    def test_every_origin_row_is_complete(self):
        for o in ingestfeed.ORIGINS:
            self.assertEqual({"id", "label", "hosts", "sources"}, set(o))


class Stubs(Base):
    """A placeholder summary is left out unless asked for, and counted."""

    def setUp(self):
        super().setUp()
        self.write("real", "type: source-summary\ntitle: Real\n"
                   "tags: [youtube]")
        self.write("empty", "type: source-summary\ntitle: New Note\n"
                   "source_type: stub\ntags: [notes-app]")
        self.write("tagged", "type: source-summary\ntitle: Second copy\n"
                   "source_type: article\ntags: [x-bookmark, stub]")

    def test_a_stub_is_marked_by_its_type_or_its_tag(self):
        got = {c["title"]: c["stub"] for c in self.cards()}
        self.assertEqual(got, {"Real": False, "New Note": True,
                               "Second copy": True})

    def test_the_feed_leaves_stubs_out_when_told_to_and_counts_them(self):
        feed = ingestfeed.feed(force=True, stubs=False)
        self.assertEqual([c["title"] for c in feed["items"]], ["Real"])
        self.assertEqual(feed["stubs"], 2)
        self.assertEqual(feed["shown"], 1)

    def test_the_feed_shows_stubs_by_default_for_older_callers(self):
        feed = ingestfeed.feed(force=True)
        self.assertEqual(len(feed["items"]), 3)
        self.assertEqual(feed["stubs"], 2)

    def test_a_stub_of_a_source_that_is_off_is_not_counted(self):
        self.write("ig", "type: source-summary\nsource_type: stub\n"
                   "tags: [instagram]")
        self.assertEqual(ingestfeed.feed(force=True, stubs=False)["stubs"], 2)

    def test_a_capture_waiting_for_its_summary_is_not_a_stub(self):
        d = self.root / "raw" / "chrome-reading-list" / "page"
        d.mkdir(parents=True)
        (d / "capture.md").write_text(note("title: Waiting"),
                                      encoding="utf-8")
        waiting = [c for c in self.cards() if c.get("pending")]
        self.assertEqual([c["stub"] for c in waiting], [False])


class RunningTime(Base):
    def seconds(self, duration):
        self.write("v", "type: source-summary\ntags: [youtube]\n"
                   "duration: " + duration)
        return self.only()["seconds"]

    def test_minutes_and_seconds(self):
        self.assertEqual(self.seconds('"3:57"'), 237)

    def test_hours_minutes_and_seconds(self):
        self.assertEqual(self.seconds('"2:47:17"'), 10037)

    def test_a_leading_zero(self):
        self.assertEqual(self.seconds('"01:16"'), 76)

    def test_anything_else_is_no_running_time(self):
        self.assertEqual(self.seconds("about an hour"), 0)

    def test_no_duration_at_all(self):
        self.write("v", "type: source-summary\ntags: [youtube]")
        self.assertEqual(self.only()["seconds"], 0)
