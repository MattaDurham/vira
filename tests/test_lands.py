"""A small disposable vault, Atlas and shared-media index for World > Lands."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest import mock

from server import lands, localmodels, media, mediaindex, retrieval, vault
from tests import vault_fixture


class Lands(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        self.root = base / "books"
        (self.root / "wiki/assets").mkdir(parents=True)
        self.config = vault_fixture.isolate(self, self.root)
        for key, value in [("_DATA", base), ("DB", base / "media.sqlite")]:
            p = mock.patch.object(mediaindex, key, value)
            p.start()
            self.addCleanup(p.stop)
        with closing(sqlite3.connect(vault.DB_PATH)) as db:
            db.executescript("""
              CREATE TABLE notes(path TEXT PRIMARY KEY, title TEXT, mtime REAL);
              CREATE TABLE chunks(id INTEGER PRIMARY KEY, path TEXT, text TEXT);
              CREATE VIRTUAL TABLE chunks_fts USING fts5(text);
              CREATE TABLE vecs(chunk_id INTEGER, vec BLOB);
            """)
        with closing(sqlite3.connect(mediaindex.DB)) as db:
            db.executescript(mediaindex.SCHEMA)
            db.execute("INSERT INTO items(seq,id,kind,name) VALUES(1,42,'photo','plan')")
            db.execute("INSERT INTO content(seq,ocr) VALUES(1,'Oak tenon layout')")
            mediaindex.refresh_fts(db, 1)
            db.commit()
        self.a = "wiki/assets/first.jpg"
        self.b = "wiki/assets/last.jpg"
        for name in (self.a, self.b):
            (self.root / name).touch()
        self.note("wiki/joints.md", "Shop class", f"""Business advice on setting prices.
- ![[{self.a}]] **00:12 - Plane** Shaping the leg.
- ![[{self.b}]] **00:46 - Dowel holes** An oak tenon. [watch](https://example.org/watch?t=46)
""", "tags: [furniture-making]\nsource_url: https://example.org/watch")

    def note(self, path, title, body, fm=""):
        (self.root / path).write_text("---\n" + fm + "\n---\n" + body, encoding="utf-8")
        with closing(sqlite3.connect(vault.DB_PATH)) as db:
            db.execute("INSERT INTO notes VALUES(?,?,1)", (path, title))
            row = db.execute("INSERT INTO chunks(path,text) VALUES(?,?)", (path, body))
            db.execute("INSERT INTO chunks_fts(rowid,text) VALUES(?,?)", (row.lastrowid, body))
            db.commit()

    def test_topic_and_frame_are_separate(self):
        d = lands.explore("dowel holes")
        self.assertEqual(d["warnings"], [])
        item, = d["items"]
        first, second = item["images"]
        self.assertEqual(first["at"], "00:46")
        self.assertTrue(first["matched"])
        self.assertFalse(second["matched"])
        self.assertTrue(first["link"].endswith("?t=46"))
        advice, = lands.explore("business advice")["items"]
        self.assertIn("setting prices", advice["match"])
        self.assertEqual(advice["url"], "https://example.org/watch")
        self.assertFalse(any(f["matched"] for f in advice["images"]))

    def test_header_tags_and_media_ocr(self):
        with mock.patch.object(localmodels, "query_embedding", side_effect=AssertionError):
            self.assertEqual(lands.explore("furniture making")["total"], 1)
            self.assertEqual(lands.explore("carpentry")["total"], 2)
            self.assertEqual(lands.explore("tenon", kind="photo")["items"][0]["id"], "42")
            self.assertEqual(lands.explore(overview=True)["counts"]["carpentry"], 2)
            self.assertFalse(lands.explore("!?")["items"])

    def test_workshop_balances_jobs_and_keeps_the_original_evidence(self):
        for i in range(8):
            self.note(f"wiki/bench{i}.md", f"Half-lap joint {i}", "Woodworking demo.")
        self.note("wiki/cuts.md", "Miter saw use (a contractor)", "Woodworking.")
        self.note("wiki/cost.md", "Carpentry pricing", "Quoting for carpentry.")
        self.note("wiki/bend.md", "Kerf bending", "Kerf bending for a curved wall.")
        data = lands.explore("carpentry", near="workshop")
        items = data["items"]
        self.assertEqual(data["size"], len(items))
        self.assertEqual(sum(i["station"] == "bench" for i in items), 4)
        jobs = {i["station"]: i for i in items}
        self.assertEqual(jobs["desk"]["title"], "Carpentry pricing")
        self.assertEqual(jobs["tools"]["title"], "Miter saw use (a contractor)")
        self.assertEqual(jobs["bend"]["title"], "Kerf bending")
        demo = next(i for i in items if i["title"] == "Shop class")
        self.assertTrue(demo["images"][0]["matched"])
        self.assertEqual(demo["images"][0]["at"], "00:46")
        self.assertGreater(lands.explore("carpentry")["total"], len(items))
        with mock.patch.object(vault, "source_specs", return_value=[]):
            self.assertFalse(any(i["kind"] == "note" for i in
                                 lands.explore("carpentry", near="workshop")["items"]))

    def test_page_and_read_scope(self):
        for i in range(lands.PAGE + 1):
            self.note(f"wiki/part-{i}.md", "Assembly", "clamp")
        self.note("private.md", "Hidden", "clamp")
        page = lands.explore("clamp", page=99)
        self.assertEqual((page["page"], page["total"], len(page["items"])), (1, lands.PAGE+1, 1))
        self.config["vault_primary"]["read_enabled"] = False
        self.assertEqual(lands.explore("clamp")["total"], 0)
        self.assertEqual(lands.explore("tenon")["total"], 1)

    def test_broken_links_and_unsafe_url(self):
        self.note("wiki/bad.md", "Test", "hazel\n- ![[../../missing.jpg]]", "url: javascript:void(0)")
        item, = lands.explore("hazel")["items"]
        self.assertEqual((item["url"], item["images"]), ("", []))
        self.assertEqual(lands.explore(near="i:../outside.jpg")["items"], [])

    @unittest.skipIf(retrieval.np is None, "optional vector support")
    def test_related_text_and_local_meaning(self):
        vec = retrieval.np.array([1., 0.], dtype="float32")
        blob = retrieval.pack_vec(vec)
        with closing(sqlite3.connect(mediaindex.DB)) as db:
            db.execute("INSERT INTO vec_text VALUES(1,0,?)", (blob,))
            db.commit()
        with closing(sqlite3.connect(vault.DB_PATH)) as db:
            db.execute("INSERT INTO vecs VALUES(1,?)", (blob,))
            db.commit()
        with mock.patch.object(localmodels, "query_embedding", return_value=vec):
            self.assertEqual(lands.explore("pricing", near="meaning")["total"], 2)
        result, = lands.explore(near="m:1")["items"]
        self.assertEqual(result["path"], "wiki/joints.md")
        self.assertEqual(lands.explore(near=result["key"])["items"][0]["id"], "42")

    @unittest.skipIf(retrieval.np is None, "optional vector support")
    def test_best_image_per_clip_and_visual_neighbours(self):
        np = retrieval.np
        vec = np.array([1., 0.], dtype="float32")
        (self.root / ".chaska").mkdir()
        with closing(sqlite3.connect(self.root / ".chaska/atlas.sqlite")) as db:
            db.executescript("""
              CREATE TABLE items(path TEXT, wiki TEXT, ok INTEGER);
              CREATE TABLE vecs(path TEXT, model TEXT, v BLOB);
            """)
            for path, v in [(self.a, np.array([.6,.8])), (self.b, vec)]:
                db.execute("INSERT INTO items VALUES(?,'wiki/joints.md',1)", (path,))
                db.execute("INSERT INTO vecs VALUES(?,'siglip2',?)", (path, retrieval.pack_vec(v)))
            db.commit()
        with closing(sqlite3.connect(mediaindex.DB)) as db:
            db.execute("INSERT INTO vec_scene VALUES(1,?)", (retrieval.pack_vec(vec),))
            db.commit()
        with mock.patch.object(localmodels, "siglip_embed_text", return_value=vec):
            data = lands.explore("oak", near="visual", kind="note")
            self.assertEqual(data["scanned"], 2)
            item, = data["items"]
            self.assertTrue(item["visualMatch"])
            self.assertEqual(item["images"][0]["path"], self.b)
        neighbour, = lands.explore(near="i:" + self.b)["items"]
        self.assertEqual(neighbour["key"], "m:1")

    @unittest.skipIf(retrieval.np is None, "optional vector support")
    def test_archive_fallback_and_no_premature_purge(self):
        archive = self.root / self.a
        with mock.patch.object(media.mediaarchive, "file_for", return_value=None):
            self.assertEqual(mediaindex.backfill_scene(log=lambda _: None), 0)
        with mock.patch.object(media.mediaarchive, "file_for", return_value=archive), \
                mock.patch.object(localmodels, "siglip_embed_images",
                                  return_value=[retrieval.np.array([1., 0.])]) as embed:
            self.assertEqual(mediaindex.backfill_scene(log=lambda _: None), 1)
            embed.assert_called_once_with([str(archive)])
