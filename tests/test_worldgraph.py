"""Temporal World graph: native composition over CRM + Markdown sources."""
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from server import worldgraph


def _atlas_graph():
    return {
        "status": "ok",
        "generated": "2026-09-02T12:00:00+00:00",
        "owner": {"name": "Owner Example", "pid": "owner"},
        "nodes": [{"id": "p_alice", "name": "Alice Example", "tier": "A",
                   "company": "Acme", "title": "Engineer", "degree": 1,
                   "cluster": "c1", "face": None, "act": 20}],
        "edges": [], "ego_edges": [{"a": "ego", "b": "p_alice",
                                      "weight": 1, "signals": []}],
    }


class WorldGraphTests(unittest.TestCase):
    def setUp(self):
        worldgraph._page_cache.clear()
        worldgraph._graph_cache.update(key=None, result=None)
        worldgraph._json_cache.update(graph=None, payload=None)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        (self.root / "wiki").mkdir()
        (self.root / "Projects").mkdir()
        (self.root / "wiki" / "alice.md").write_text(
            """---
type: person
title: Alice Example
first_met: 2021-04
recorded_at: 2024-01-03
tags: [knowledge graph]
---
Works with [[Acme Lab]].
""", encoding="utf-8")
        (self.root / "wiki" / "acme-lab.md").write_text(
            """---
type: organization
title: Acme Lab
valid_from: 2020
recorded_at: 2024-02-10
tags: [knowledge graph]
---
Employs [[Alice]].
""", encoding="utf-8")
        (self.root / "Projects" / "world-map.md").write_text(
            """---
type: project
title: World Map
valid_from: 2025-03-01
recorded_at: 2025-03-02
tags:
  - knowledge graph
---
Built with [[Acme Lab]].
""", encoding="utf-8")
        self.spec = {"id": "primary", "name": "Test vault",
                     "root": self.root, "dirs": ["wiki", "Projects"],
                     "primary": True}
        self.patches = [
            mock.patch.object(worldgraph.worldlayout, "source_fingerprint",
                              return_value=()),
            mock.patch.object(worldgraph.atlas, "compose",
                              side_effect=lambda vault=False: _atlas_graph()),
            mock.patch.object(worldgraph.crm, "_load", return_value={
                "by_id": {"p_alice": {"id": "p_alice"}},
                "master": {}, "profiles": {}}),
            mock.patch.object(worldgraph.vault, "source_specs",
                              return_value=[self.spec]),
            mock.patch.object(
                worldgraph.worldlayout, "positions",
                side_effect=lambda nodes, edges, page_to_node: (
                    {node["id"]: [float(i), 0.0, 0.0]
                     for i, node in enumerate(nodes)},
                    {"basis": "test", "dimensions": 3,
                     "vector_nodes": len(nodes),
                     "neighbor_nodes": 0,
                     "semantic_nodes": len(nodes), "fallback_nodes": 0,
                     "placed_nodes": len(nodes),
                     "total_nodes": len(nodes), "coverage": 1.0,
                     "semantic_coverage": 1.0})),
            mock.patch.object(worldgraph.settings, "raw",
                              return_value={"owner_name": "Owner Example"}),
        ]
        for patch in self.patches:
            patch.start()
            self.addCleanup(patch.stop)

    def test_composes_typed_nodes_and_folds_person_identity(self):
        graph = worldgraph.compose()
        self.assertEqual(graph["schema"], "vira.world.v1")
        by_name = {node["name"]: node for node in graph["nodes"]}
        self.assertEqual(by_name["Alice Example"]["id"], "p_alice")
        self.assertEqual(by_name["Alice Example"]["kind"], "person")
        self.assertEqual(by_name["Alice Example"]["note_ref"],
                         "wiki/alice.md")
        self.assertEqual(by_name["Acme Lab"]["kind"], "organization")
        self.assertEqual(by_name["World Map"]["kind"], "project")
        self.assertEqual({row["id"] for row in graph["kinds"]},
                         {"person", "organization", "project", "topic"})
        self.assertEqual(graph["timeline"]["valid"]["min"],
                         "2020-01-01T00:00:00+00:00")
        self.assertEqual(graph["timeline"]["recorded"]["min"],
                         "2024-01-03T00:00:00+00:00")
        self.assertEqual(graph["layout"]["basis"], "test")
        self.assertTrue(all(len(node["position"]) == 3
                            for node in graph["nodes"]))

    def test_wikilinks_and_tags_keep_receipts(self):
        graph = worldgraph.compose()
        wiki = [edge for edge in graph["edges"]
                if edge["relation"] == "wikilink"]
        # The two notes that point at each other are one visual relation with
        # two receipts, not two perfectly overlapping lines.
        self.assertEqual(len(wiki), 2)
        self.assertIn(2, [len(edge["receipts"]) for edge in wiki])
        self.assertTrue(all(edge["receipts"][0]["ref"].endswith(".md")
                            for edge in wiki))
        self.assertTrue(all(edge["receipts"][0]["line"] > 1
                            for edge in wiki))
        tagged = [edge for edge in graph["edges"]
                  if edge["relation"] == "tagged"]
        self.assertEqual(len(tagged), 3)
        topic = next(node for node in graph["nodes"]
                     if node["kind"] == "topic" and
                     node["name"] == "knowledge graph")
        # A derived shared tag becomes known at the second supporting note,
        # not at the latest note that happened to reuse it.
        self.assertEqual(topic["recorded_at"],
                         "2024-02-10T00:00:00+00:00")
        self.assertEqual(topic["valid_from"],
                         "2021-04-01T00:00:00+00:00")
        self.assertEqual(topic["time_source"]["valid_from"], "tagged_notes")

    def test_valid_time_replay_and_kind_filter(self):
        graph = worldgraph.compose(at="2022-01-01", axis="valid")
        names = {node["name"] for node in graph["nodes"]}
        self.assertIn("Alice Example", names)
        self.assertIn("Acme Lab", names)
        self.assertNotIn("World Map", names)
        people = worldgraph.compose(kinds=["person"])
        self.assertEqual([node["name"] for node in people["nodes"]],
                         ["Alice Example"])
        self.assertEqual(people["edges"], [])

    def test_world_includes_people_outside_the_legacy_atlas_slice(self):
        cache = {
            "people": [{"id": "p_alice", "name": "Alice Example"},
                       {"id": "p_bob", "name": "Bob Example",
                        "activity": {"imsg_n": 2}}],
            "by_id": {"p_alice": {"id": "p_alice"},
                      "p_bob": {"id": "p_bob"}},
            "master": {}, "profiles": {},
        }
        with mock.patch.object(worldgraph.crm, "_load", return_value=cache):
            graph = worldgraph.compose()
        people = {node["name"] for node in graph["nodes"]
                  if node["kind"] == "person"}
        self.assertEqual(people, {"Alice Example", "Bob Example"})

    def test_recorded_time_is_independent_from_valid_time(self):
        graph = worldgraph.compose(at="2023-12-31", axis="recorded")
        names = {node["name"] for node in graph["nodes"]}
        # Unknown CRM record time remains visible; every vault assertion was
        # recorded later and therefore has not entered the system yet.
        self.assertEqual(names, {"Alice Example"})
        self.assertEqual(graph["replay"],
                         {"at": "2023-12-31", "axis": "recorded"})

    def test_node_detail_names_the_other_endpoint(self):
        graph = worldgraph.compose()
        acme = next(node for node in graph["nodes"]
                    if node["name"] == "Acme Lab")
        detail = worldgraph.node_detail(acme["id"])
        linked = {edge["name"] for edge in detail["edges"]}
        self.assertIn("Alice Example", linked)
        self.assertIn("World Map", linked)

    def test_node_detail_loads_only_the_selected_notes_full_markdown(self):
        graph = worldgraph.compose()
        acme = next(node for node in graph["nodes"]
                    if node["name"] == "Acme Lab")
        with mock.patch.object(worldgraph.vault, "note_text",
                               return_value="# Acme\n\nFull article.") as read:
            detail = worldgraph.node_detail(acme["id"])
        read.assert_called_once_with("wiki/acme-lab.md")
        self.assertEqual(detail["content_path"], "wiki/acme-lab.md")
        self.assertEqual(detail["content"], "# Acme\n\nFull article.")

    def test_invalid_replay_axis_and_date_fail_closed(self):
        with self.assertRaisesRegex(ValueError, "axis"):
            worldgraph.compose(axis="transaction")
        with self.assertRaisesRegex(ValueError, "invalid at date"):
            worldgraph.compose(at="some day")

    def test_world_does_not_stop_at_the_old_four_hundred_note_boundary(self):
        for index in range(405):
            (self.root / "wiki" / f"bulk-{index:03}.md").write_text(
                f"# Bulk {index}\n", encoding="utf-8")
        graph = worldgraph.compose()
        self.assertGreaterEqual(graph["scope"]["shown_notes"], 408)
        self.assertEqual(graph["scope"]["shown_notes"],
                         graph["scope"]["total_notes"])
        self.assertFalse(graph["scope"]["truncated"])

    def test_prune_exclusions_before_reading_and_skip_disabled_sources(self):
        self.spec.update(dirs=[".", "wiki/Skip"], exclude_dirs=["skip"])
        for folder in ["wiki/Skip", "Projects/Global", "wiki/.hidden"]:
            path = self.root / folder
            path.mkdir()
            (path / "omitted.md").write_text("[[Acme Lab]]", encoding="utf-8")
        with mock.patch.object(worldgraph.settings, "get",
                               side_effect=lambda key: ["global"] if
                               key == "vault_exclude_dirs" else ""), \
                mock.patch.object(worldgraph, "_read_note",
                                  wraps=worldgraph._read_note) as read:
            graph = worldgraph.compose()
            self.assertEqual(graph["scope"]["total_notes"], 3)
            self.assertEqual(read.call_count, 3)
            self.spec["read_enabled"] = False
            self.assertEqual(worldgraph.compose()["scope"]["shown_notes"], 0)
            self.assertEqual(read.call_count, 3)

    def test_editing_an_older_note_only_reparses_that_note(self):
        path = self.root / "wiki" / "acme-lab.md"
        os.utime(path, (1000000000, 1000000000))
        first = worldgraph.compose()
        path.write_text("---\ntitle: Updated Lab\n---\n", encoding="utf-8")
        os.utime(path, (1000000100, 1000000100))
        with mock.patch.object(worldgraph, "_read_note",
                               wraps=worldgraph._read_note) as read:
            second = worldgraph.compose()
            self.assertEqual(read.call_count, 1)
        self.assertIn("Updated Lab", {n["name"] for n in second["nodes"]})
        self.assertIn("Acme Lab", {n["name"] for n in first["nodes"]})

    def test_display_shares_a_slow_scan_and_feeds_the_subset_route(self):
        from fastapi.testclient import TestClient
        from server import main
        client = TestClient(main.app)
        display = worldgraph.DisplayBuild()
        release = threading.Event()
        original = worldgraph._vault_pages

        def delayed(progress):
            if not release.wait(10):
                raise TimeoutError("test scan was never released")
            return original(progress)

        with mock.patch.object(worldgraph, "display", display), \
                mock.patch.object(worldgraph, "_vault_pages",
                                  side_effect=delayed) as scan, \
                mock.patch.object(worldgraph.worldlayout, "subset_vectors",
                                  return_value={}):
            url = "/api/world/display"
            try:
                start = client.get(url).json()
                self.assertEqual(start["status"], "building")
                self.assertEqual(client.get(url).json()["ticket"], start["ticket"])
            finally:
                release.set()
            follow = url + "?ticket=" + start["ticket"]
            self.wait_for_build(display)
            response = client.get(follow, headers={"Accept-Encoding": "gzip"})
            self.assertEqual(response.headers.get("content-encoding"), "gzip")
            view = response.json()
            plain = client.get(follow, headers={"Accept-Encoding": "identity"})
            self.assertEqual(view, plain.json())
            graph = worldgraph.current()
            self.assertEqual([n["id"] for n in view["nodes"]],
                             [n["id"] for n in graph["nodes"]])
            self.assertEqual([(e["a"], e["b"]) for e in view["edges"]],
                             [(e["a"], e["b"]) for e in graph["edges"]])
            self.assertNotIn("receipts", view["edges"][0])
            self.assertTrue(graph["edges"][0]["receipts"])
            ids = [n["id"] for n in view["nodes"] if n["kind"] != "topic"]
            subset = client.post("/api/world/subsets/layout", json={"ids": ids}).json()
            self.assertEqual(set(subset["positions"]), set(ids))
            self.assertEqual(subset["links"], 2)
            self.assertEqual(scan.call_count, 1)

    def wait_for_build(self, display):
        deadline = time.monotonic() + 10
        while display.running and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertFalse(display.running)

    def test_failed_build_can_be_retried(self):
        display = worldgraph.DisplayBuild()
        with mock.patch.object(worldgraph, "_vault_pages",
                               side_effect=OSError("read failed")):
            ticket = display.poll("")["ticket"]
            self.wait_for_build(display)
            self.assertEqual(display.poll(ticket),
                             {"status": "error", "message": "read failed"})
        retry = display.poll("")["ticket"]
        self.wait_for_build(display)
        self.assertIsInstance(display.poll(retry), bytes)

    def test_full_response_bytes_are_reused_for_the_same_graph(self):
        first = worldgraph.encoded()
        second = worldgraph.encoded()
        self.assertIs(first, second)

    def test_legacy_notes_participate_in_both_time_axes(self):
        (self.root / "wiki" / "legacy-undated.md").write_text(
            "# Legacy note\n", encoding="utf-8")
        graph = worldgraph.compose()
        note = next(node for node in graph["nodes"]
                    if node["name"] == "legacy undated")
        self.assertIsNotNone(note["valid_from"])
        self.assertIsNotNone(note["recorded_at"])
        self.assertIn(note["time_source"]["valid_from"],
                      {"file_birthtime", "file_ctime"})
        self.assertIn(note["time_source"]["recorded_at"],
                      {"file_birthtime", "file_ctime"})
        self.assertGreaterEqual(graph["timeline"]["valid"]["dated_nodes"], 4)
        self.assertGreaterEqual(
            graph["timeline"]["recorded"]["dated_nodes"], 4)

    def test_created_date_is_content_time_not_learned_time(self):
        (self.root / "wiki" / "dated-content.md").write_text(
            "---\ncreated: 2019-05-04\n---\nA dated note.\n",
            encoding="utf-8")
        graph = worldgraph.compose()
        note = next(node for node in graph["nodes"]
                    if node["name"] == "dated content")
        self.assertEqual(note["valid_from"],
                         "2019-05-04T00:00:00+00:00")
        self.assertEqual(note["time_source"]["valid_from"], "created")
        self.assertNotEqual(note["recorded_at"], note["valid_from"])
        self.assertIn(note["time_source"]["recorded_at"],
                      {"file_birthtime", "file_ctime"})


if __name__ == "__main__":
    unittest.main()
