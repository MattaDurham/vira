"""Reader subjects: one short owner list, at most two subjects per item.

What these cases hold:

  - the list is the owner's: a saved list replaces the default, and an answer
    that is not on the list is dropped, never stored;
  - an item is pending until the pass has read it as it is now with the list
    as it is now, and "none of these" is an answer, not a gap;
  - annotate() shows a stored subject only while it is still on the list;
  - a model failure is reported and leaves the items pending;
  - nothing is written anywhere but the store path and the settings file,
    both of which every case here points at a temp folder.
"""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import readersubjects as rs
from server import settings, settingschema
from tests import datadir_guard as guard


def item(iid, title, **more):
    return dict({"id": iid, "title": title, "kind": "video"}, **more)


def answer(obj):
    """A stubbed model call that always replies with this object."""
    return mock.patch.object(rs.suggest, "complete",
                             return_value=json.dumps(obj))


class Case(unittest.TestCase):
    """Store and settings both in a temp folder, and no real model."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.store = self.dir / "store" / "reader-subjects.json"
        self.config = self.dir / "config" / "config.json"
        patches = [
            mock.patch.object(rs, "STORE", self.store),
            mock.patch.object(settings, "CONFIG_PATH", self.config),
            # Any case that forgets to stub the model fails here, not on
            # the network.
            mock.patch.object(rs.suggest, "complete",
                              side_effect=AssertionError("model not stubbed")),
        ]
        # The settings writer refuses a key that is not in its table. The
        # row is added to the table by the change that connects this module
        # to the app; until then these cases supply it themselves.
        if rs.SETTING not in settingschema.BY_KEY:
            patches.append(mock.patch.dict(settingschema.BY_KEY, {
                rs.SETTING: settingschema.S(rs.SETTING, "brain", "list", [],
                                            "Reader subjects")}))
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def save_raw(self, value):
        """Put a value in the settings file as a hand edit would."""
        self.config.parent.mkdir(parents=True, exist_ok=True)
        self.config.write_text(json.dumps({rs.SETTING: value}),
                               encoding="utf-8")


class TheList(Case):
    def test_the_default_list_when_nothing_is_saved(self):
        self.assertEqual(rs.subjects(), list(rs.DEFAULT_SUBJECTS))

    def test_a_saved_list_replaces_the_default(self):
        self.save_raw(["Gardening", "Boats"])
        self.assertEqual(rs.subjects(), ["Gardening", "Boats"])

    def test_the_saved_list_is_cleaned(self):
        self.save_raw(["  Gardening ", "gardening", "", "   ", 7, None,
                       "Small   boats", "GARDENING"])
        self.assertEqual(rs.subjects(), ["Gardening", "Small boats"])

    def test_the_saved_list_is_capped(self):
        self.save_raw([f"Subject {n}" for n in range(rs.MAX_SUBJECTS + 9)])
        got = rs.subjects()
        self.assertEqual(len(got), rs.MAX_SUBJECTS)
        self.assertEqual(got[0], "Subject 0")

    def test_a_value_that_is_not_a_usable_list_means_the_default(self):
        for bad in ([], ["", "  "], "Gardening", {"a": 1}, 5, None, [3, 4]):
            self.save_raw(bad)
            self.assertEqual(rs.subjects(), list(rs.DEFAULT_SUBJECTS), bad)

    def test_the_caller_gets_a_copy_of_the_default(self):
        rs.subjects().append("Extra")
        self.assertEqual(rs.subjects(), list(rs.DEFAULT_SUBJECTS))


class SetSubjects(Case):
    def test_round_trip(self):
        got = rs.set_subjects([" Gardening", "Boats", "boats", ""])
        self.assertEqual(got, ["Gardening", "Boats"])
        self.assertEqual(rs.subjects(), ["Gardening", "Boats"])
        on_disk = json.loads(self.config.read_text(encoding="utf-8"))
        self.assertEqual(on_disk[rs.SETTING], ["Gardening", "Boats"])

    def test_an_empty_list_goes_back_to_the_default(self):
        rs.set_subjects(["Gardening"])
        self.assertEqual(rs.set_subjects([]), list(rs.DEFAULT_SUBJECTS))
        self.assertEqual(rs.subjects(), list(rs.DEFAULT_SUBJECTS))

    def test_the_cap_applies_on_save(self):
        got = rs.set_subjects([f"Subject {n}" for n in range(60)])
        self.assertEqual(len(got), rs.MAX_SUBJECTS)

    def test_other_settings_are_kept(self):
        self.config.parent.mkdir(parents=True, exist_ok=True)
        self.config.write_text(json.dumps({"owner_name": "Someone"}),
                               encoding="utf-8")
        rs.set_subjects(["Gardening"])
        on_disk = json.loads(self.config.read_text(encoding="utf-8"))
        self.assertEqual(on_disk["owner_name"], "Someone")

    def test_something_that_is_not_a_list_is_refused(self):
        for bad in ("Gardening", None, {"a": 1}, 3):
            with self.assertRaises(ValueError):
                rs.set_subjects(bad)
        self.assertFalse(self.config.exists())


class Annotate(Case):
    def test_nothing_stored_gives_every_item_an_empty_list(self):
        items = [item("a", "One"), item("b", "Two"), {"title": "no id"}]
        got = rs.annotate(items)
        self.assertIs(got, items)
        self.assertEqual([it["subjects"] for it in items], [[], [], []])
        self.assertFalse(self.store.exists())

    def test_a_damaged_store_reads_as_empty(self):
        self.store.parent.mkdir(parents=True)
        for body in ("not json", "[1, 2]", '{"entries": [1]}'):
            self.store.write_text(body, encoding="utf-8")
            self.assertEqual(rs.annotate([item("a", "One")])[0]["subjects"],
                             [])

    def test_ten_thousand_items_cost_one_store_read(self):
        items = [item(f"i{n}", f"Title {n}") for n in range(10_000)]
        with answer({"1": [1]}):
            rs.refresh(items[:1])
        with mock.patch.object(rs.jsonstore, "read",
                               wraps=rs.jsonstore.read) as read, \
             mock.patch.object(rs.settings, "raw",
                               wraps=rs.settings.raw) as raw, \
             mock.patch.object(rs.ideatags, "_hash") as hashed:
            rs.annotate(items)
        self.assertEqual(read.call_count, 1)
        self.assertEqual(raw.call_count, 1)
        hashed.assert_not_called()
        self.assertEqual(items[0]["subjects"], [rs.DEFAULT_SUBJECTS[0]])
        self.assertEqual(items[-1]["subjects"], [])


class Refresh(Case):
    def setUp(self):
        super().setUp()
        rs.set_subjects(["Gardening", "Boats", "Cooking"])

    def subjects_of(self, *items):
        return [it["subjects"] for it in rs.annotate(list(items))]

    def test_the_model_tags_items_by_number_or_by_name(self):
        a, b = item("a", "Roses in clay soil"), item("b", "Hull repair")
        with answer({"1": [1], "2": ["boats", "3"]}):
            out = rs.refresh([a, b])
        self.assertEqual(out, {"tagged": 2, "pending": 0, "batches": 1,
                               "error": ""})
        self.assertEqual(self.subjects_of(a, b),
                         [["Gardening"], ["Boats", "Cooking"]])

    def test_at_most_per_item_subjects_are_kept(self):
        a = item("a", "Everything at once")
        with answer({"1": [3, 1, 2, 1]}):
            rs.refresh([a])
        got = self.subjects_of(a)[0]
        self.assertEqual(got, ["Cooking", "Gardening"])
        self.assertEqual(len(got), rs.PER_ITEM)
        # The cap is applied to what is stored, not only to what is shown.
        stored = json.loads(self.store.read_text(encoding="utf-8"))
        self.assertEqual(stored["entries"]["a"]["subjects"],
                         ["Cooking", "Gardening"])

    def test_a_stored_entry_with_too_many_subjects_shows_per_item(self):
        self.store.parent.mkdir(parents=True)
        self.store.write_text(json.dumps({"entries": {"a": {
            "subjects": ["Boats", "boats", "Cooking", "Gardening"]}}}),
            encoding="utf-8")
        self.assertEqual(self.subjects_of(item("a", "One")),
                         [["Boats", "Cooking"]])

    def test_names_that_are_not_on_the_list_are_dropped(self):
        a, b = item("a", "One"), item("b", "Two")
        with answer({"1": ["Astronomy", "Gardening", 99, 0, -1, True],
                     "2": ["Astronomy"]}):
            out = rs.refresh([a, b])
        self.assertEqual(self.subjects_of(a, b), [["Gardening"], []])
        self.assertEqual(out["pending"], 0)
        stored = json.loads(self.store.read_text(encoding="utf-8"))
        self.assertNotIn("Astronomy", json.dumps(stored))

    def test_none_is_an_answer_and_the_item_is_not_asked_about_again(self):
        items = [item("a", "One"), item("b", "Two"), item("c", "Three")]
        with answer({"1": [], "2": "none", "3": None}):
            out = rs.refresh(items)
        self.assertEqual((out["tagged"], out["pending"]), (3, 0))
        self.assertEqual(self.subjects_of(*items), [[], [], []])
        st = rs.status(items)
        self.assertEqual((st["tagged"], st["pending"]), (3, 0))
        # The stub from setUp raises if the model is called again.
        self.assertEqual(rs.refresh(items, batches=5)["batches"], 0)

    def test_a_model_failure_is_reported_and_leaves_items_pending(self):
        items = [item("a", "One"), item("b", "Two")]
        with mock.patch.object(rs.suggest, "complete",
                               side_effect=RuntimeError("backend down")):
            out = rs.refresh(items, batches=3)
        self.assertEqual(out, {"tagged": 0, "pending": 2, "batches": 1,
                               "error": "backend down"})
        self.assertFalse(self.store.exists())

    def test_a_reply_that_cannot_be_read_is_reported_too(self):
        items = [item("a", "One")]
        for reply in ("I could not decide.", "[1, 2]", '{"1": {"x": 1}}',
                      '{"7": [1]}', ""):
            with mock.patch.object(rs.suggest, "complete",
                                   return_value=reply):
                out = rs.refresh(items)
            self.assertTrue(out["error"], reply)
            self.assertEqual((out["tagged"], out["pending"]), (0, 1), reply)

    def test_a_reply_wrapped_in_prose_or_a_fence_is_read(self):
        a = item("a", "One")
        with mock.patch.object(rs.suggest, "complete",
                               return_value='Sure.\n```json\n{"1": [2]}\n```'):
            rs.refresh([a])
        self.assertEqual(self.subjects_of(a), [["Boats"]])

    def test_items_the_reply_leaves_out_stay_pending(self):
        items = [item("a", "One"), item("b", "Two"), item("c", "Three")]
        with answer({"2": [1]}) as model:
            out = rs.refresh(items, batches=4)
        # Asked once, not once per batch: the two skipped items wait for
        # the next refresh.
        self.assertEqual(model.call_count, 1)
        self.assertEqual((out["tagged"], out["pending"], out["error"]),
                         (1, 2, ""))
        self.assertEqual(self.subjects_of(*items), [[], ["Gardening"], []])

    def test_editing_the_list_makes_items_pending_again(self):
        a, b = item("a", "One"), item("b", "Two")
        with answer({"1": ["Gardening", "Boats"], "2": ["Boats"]}):
            rs.refresh([a, b])
        self.assertEqual(rs.status([a, b])["pending"], 0)

        rs.set_subjects(["Gardening", "Cooking", "Travel"])   # Boats removed
        self.assertEqual(rs.status([a, b])["pending"], 2)
        # Before any pass: the subject still on the list shows, the removed
        # one is gone from every item.
        self.assertEqual(self.subjects_of(a, b), [["Gardening"], []])

        with answer({"1": [1], "2": ["Travel"]}):
            out = rs.refresh([a, b])
        self.assertEqual((out["tagged"], out["pending"]), (2, 0))
        self.assertEqual(self.subjects_of(a, b), [["Gardening"], ["Travel"]])

    def test_reordering_or_recapitalising_the_list_asks_for_no_pass(self):
        a = item("a", "One")
        with answer({"1": ["Boats"]}):
            rs.refresh([a])
        rs.set_subjects(["COOKING", "boats", "Gardening"])
        self.assertEqual(rs.status([a])["pending"], 0)
        self.assertEqual(self.subjects_of(a), [["boats"]])

    def test_changing_what_is_read_makes_an_item_pending(self):
        a = item("a", "One", blurb="About roses.", topics=["roses"])
        with answer({"1": [1]}):
            rs.refresh([a])
        same = item("a", "One", summary="About   roses.", topics=["roses"])
        self.assertEqual(rs.status([same])["pending"], 0)
        for changed in (item("a", "Renamed", blurb="About roses.",
                             topics=["roses"]),
                        item("a", "One", blurb="About hulls.",
                             topics=["roses"]),
                        item("a", "One", blurb="About roses.",
                             topics=["hulls"]),
                        item("a", "One", kind="page", blurb="About roses.",
                             topics=["roses"])):
            self.assertEqual(rs.status([changed])["pending"], 1, changed)
        # Until the pass reads it again, the old answer still shows.
        self.assertEqual(self.subjects_of(item("a", "Renamed")),
                         [["Gardening"]])

    def test_each_call_takes_one_batch_newest_first(self):
        items = [item(f"i{n}", f"Title {n}") for n in range(5)]
        with mock.patch.object(rs, "BATCH", 2), \
             answer({"1": [1], "2": [2]}) as model:
            out = rs.refresh(items)
        self.assertEqual(model.call_count, 1)
        self.assertEqual((out["tagged"], out["pending"], out["batches"]),
                         (2, 3, 1))
        self.assertEqual(self.subjects_of(*items),
                         [["Gardening"], ["Boats"], [], [], []])

    def test_the_number_of_batches_has_a_ceiling(self):
        items = [item(f"i{n}", f"Title {n}")
                 for n in range(rs.MAX_BATCHES + 7)]
        with mock.patch.object(rs, "BATCH", 1), \
             answer({"1": [1]}) as model:
            out = rs.refresh(items, batches=9999)
        self.assertEqual(model.call_count, rs.MAX_BATCHES)
        self.assertEqual((out["batches"], out["tagged"], out["pending"]),
                         (rs.MAX_BATCHES, rs.MAX_BATCHES, 7))

    def test_no_batches_means_no_model_call(self):
        items = [item("a", "One")]
        for n in (0, -3, None):
            out = rs.refresh(items, batches=n)
            self.assertEqual(out, {"tagged": 0, "pending": 1, "batches": 0,
                                   "error": ""})

    def test_a_small_model_window_makes_a_smaller_batch(self):
        from server import modelbudget
        items = [item(f"i{n}", f"Title {n}") for n in range(6)]
        with mock.patch.object(modelbudget, "split",
                               return_value=(rs._ITEM_CHARS * 3, 400)), \
             answer({"1": [1], "2": [1], "3": [1], "4": [1]}) as model:
            out = rs.refresh(items)
        self.assertEqual(model.call_count, 1)
        self.assertEqual(out["tagged"], 3)

    def test_entries_for_items_not_passed_are_kept(self):
        a, b = item("a", "One"), item("b", "Two")
        with answer({"1": [1], "2": [2]}):
            rs.refresh([a, b])
        with answer({"1": [3]}):
            rs.refresh([item("c", "Three")])
        rs.status([b])
        rs.annotate([b])
        self.assertEqual(self.subjects_of(a, b), [["Gardening"], ["Boats"]])

    def test_items_without_a_usable_id_are_left_alone(self):
        items = [{"title": "no id"}, {"id": 5, "title": "number id"},
                 "not a dict", item("a", "One"), item("a", "One again")]
        with answer({"1": [1]}) as model:
            out = rs.refresh(items)
        self.assertEqual(model.call_count, 1)
        self.assertEqual((out["tagged"], out["pending"]), (1, 0))
        self.assertEqual(rs.status(items)["tagged"], 1)


class Status(Case):
    def test_counts_and_the_list(self):
        items = [item("a", "One"), item("b", "Two"), item("c", "Three")]
        with mock.patch.object(rs, "BATCH", 2), answer({"1": [1], "2": []}):
            rs.refresh(items)
        self.assertEqual(rs.status(items),
                         {"subjects": list(rs.DEFAULT_SUBJECTS),
                          "tagged": 2, "pending": 1})

    def test_nothing_stored(self):
        st = rs.status([item("a", "One")])
        self.assertEqual((st["tagged"], st["pending"]), (0, 1))
        self.assertFalse(self.store.exists())


class Prompt(Case):
    def test_the_prompt_carries_the_list_and_what_is_read(self):
        rs.set_subjects(["Gardening", "Boats"])
        seen = []

        def reply(prompt):
            seen.append(prompt)
            return '{"1": [1]}'

        it = item("a", "Roses in clay soil", kind="post",
                  blurb="How to plant. " * 80,
                  topics=[f"topic-{n}" for n in range(30)])
        with mock.patch.object(rs.suggest, "complete", side_effect=reply):
            rs.refresh([it])
        p = seen[0]
        self.assertIn("1. Gardening\n2. Boats", p)
        self.assertIn("[post] Roses in clay soil", p)
        self.assertIn("fixed list", p)
        self.assertIn("topic-0", p)
        self.assertNotIn(f"topic-{rs._TOPICS}", p)
        self.assertLess(len(rs.item_text(it)), rs._ITEM_CHARS)
        self.assertLess(p.count("How to plant."), 30)

    def test_summary_stands_in_for_a_missing_blurb(self):
        self.assertIn("about: A short note.",
                      rs.item_text(item("a", "One", summary="A short note.")))
        self.assertNotIn("about:", rs.item_text(item("a", "One")))


class WhereItWrites(Case):
    def test_the_store_lives_in_data(self):
        """STORE is patched in every case here, so the real path is read
        from the source."""
        src = Path(rs.__file__).read_text(encoding="utf-8")
        self.assertIn('STORE = ROOT / "data" / "reader-subjects.json"', src)

    def test_every_write_goes_to_the_patched_paths(self):
        before = len(guard.violations)
        written = []
        real = rs.jsonstore.write_atomic

        def record(path, obj, **kw):
            written.append(Path(path))
            return real(path, obj, **kw)

        items = [item("a", "One"), item("b", "Two")]
        with mock.patch.object(rs.jsonstore, "write_atomic",
                               side_effect=record):
            rs.set_subjects(["Gardening", "Boats"])
            with answer({"1": [1], "2": []}):
                rs.refresh(items)
            rs.annotate(items)
            rs.status(items)
            with mock.patch.object(rs.suggest, "complete",
                                   side_effect=RuntimeError("down")):
                rs.refresh([item("c", "Three")])
        self.assertEqual(set(written), {self.config, self.store})
        self.assertEqual(guard.violations[before:], [])
        made = sorted(p.relative_to(self.dir).as_posix()
                      for p in self.dir.rglob("*") if p.is_file())
        self.assertEqual(made, ["config/config.json",
                                "config/config.json.lock",
                                "store/reader-subjects.json",
                                "store/reader-subjects.json.lock"])


if __name__ == "__main__":
    unittest.main()
