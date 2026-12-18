"""A small disposable vault, Atlas and shared-media index for World > Lands."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest import mock

from server import landgraph, landroutes, lands, localmodels, media, mediaindex, retrieval, vault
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
        self.assertEqual(sum(i["station"] == "bench" for i in items), 8)
        jobs = {i["station"]: i for i in items}
        self.assertEqual(jobs["desk"]["title"], "Carpentry pricing")
        self.assertEqual(jobs["tools"]["title"], "Miter saw use (a contractor)")
        self.assertEqual(jobs["bend"]["title"], "Kerf bending")
        demo = next(i for i in items if i["title"] == "Shop class")
        self.assertTrue(demo["images"][0]["matched"])
        self.assertEqual(demo["images"][0]["at"], "00:46")
        self.assertGreaterEqual(lands.explore("carpentry")["total"], len(items))
        for i in range(lands.PAGE):
            self.note(f"wiki/more{i}.md", f"Tenon joint {i}", "Woodworking demo.")
        first, more = [lands.explore("carpentry", near="workshop", page=p) for p in (0, 1)]
        self.assertEqual(len(first["items"]), 36)
        self.assertIn("desk", {i["station"] for i in first["items"]})
        self.assertTrue(more["items"])
        self.assertEqual(len({i["key"] for i in first["items"] + more["items"]}), first["total"])
        with mock.patch.object(vault, "source_specs", return_value=[]):
            self.assertFalse(any(i["kind"] == "note" for i in
                                 lands.explore("carpentry", near="workshop")["items"]))

    def city_files(self):
        for module, name, path in [(landgraph,"DB","city.sqlite"),(landroutes,"PROJECTS","studios.sqlite")]:
            patch = mock.patch.object(module, name, self.root.parent / path)
            patch.start()
            self.addCleanup(patch.stop)

    def test_city_separates_jobs_in_one_clip(self):
        self.city_files()
        self.note("wiki/two.md", "A day in the studio", f"""Pricing a new job and collecting a deposit.
- ![[{self.a}]] **00:30 - Exterior** A tree.
- ![[{self.b}]] **01:00 - Kerf bending** Bent plywood and a concealed hinge. [Watch](https://example.org/?t=60)
""", "tags: [workshop-design]")
        landgraph.sync()
        places = {}
        for place in ("office", "lumber", "workshop", "architecture", "furniture"):
            result = landgraph.discover(place=place)
            places[place] = next(i for i in result["items"] if i["title"]=="A day in the studio")
        self.assertEqual(places["office"]["lane"], "text")
        self.assertIn("Pricing", places["office"]["match"])
        self.assertFalse(any(i["matched"] for i in places["office"]["images"]))
        for place in ("lumber", "workshop", "architecture", "furniture"):
            image = places[place]["images"][0]
            self.assertTrue(image["matched"], place)
            self.assertEqual(image["at"], "01:00")
            self.assertEqual(image["path"], self.b)
        identified = landgraph.locate({"items":[dict(key=places["office"]["key"])]},"pricing")
        self.assertIn(identified["items"][0]["address"],{"office","exchange"})
        ref = landgraph.discover(place="office", query="pricing", key=places["workshop"]["key"])
        self.assertEqual([i["key"] for i in ref["items"]], [places["office"]["key"]])
        self.assertFalse(any(i["matched"] for i in ref["items"][0]["images"]))
        self.assertFalse(landgraph.discover(place="office",query="kerf",key=places["office"]["key"])["items"])
        self.assertEqual(landgraph.sync()["changed"], 0)
        self.assertEqual(landgraph.discover(label="workshop-design")["total"],1)
        with mock.patch.object(vault,"source_specs",return_value=[]):
            self.assertFalse(landgraph.discover(place="office")["items"])
            self.assertFalse(landgraph.discover(label="workshop-design")["items"])
        with closing(sqlite3.connect(vault.DB_PATH)) as con:
            con.execute("DELETE FROM notes WHERE path='wiki/two.md'")
            con.commit()
        self.assertEqual(landgraph.sync()["removed"], 1)
        self.assertEqual([r["key"] for r in landgraph.discover(place="office")["items"]],["n:wiki/joints.md"])

    def test_city_graph_spans_sources_and_preserves_match_channel(self):
        self.city_files()
        self.note("wiki/drawer.md", "Walnut drawer", "A concealed hinge in plywood.")
        with closing(sqlite3.connect(mediaindex.DB)) as con:
            con.execute("UPDATE content SET caption='A concealed hinge',transcript='Pricing job estimates'")
            con.commit()
        landgraph.sync()
        a, = landgraph.discover(place="office",kind="photo")["items"]
        self.assertEqual(a["lane"],"speech")
        self.assertNotIn("hinge",a["match"])
        ref = landroutes.Selection(key=a["key"],term=a["reason"],place="office",
                                   annotation="My own words",text_only=True)
        restored = landroutes._reference(ref)
        self.assertTrue(restored["textOnly"])
        self.assertIn("Pricing",restored["match"])
        self.assertNotIn("My own words",restored["match"])
        b, = landgraph.discover(query="How could I fit concealed hinges?",related=a["key"])["items"]
        self.assertEqual(b["title"], "Walnut drawer")
        self.assertEqual(landgraph.discover(place="archives",kind="photo")["items"][0]["key"],a["key"])
        with closing(sqlite3.connect(mediaindex.DB)) as con:
            con.execute("UPDATE content SET transcript=''")
            con.commit()
        self.assertEqual(landgraph.sync()["changed"],1)
        self.assertFalse(landgraph.discover(place="office",kind="photo")["items"])

    def test_collections_stay_at_their_address(self):
        self.city_files()
        for i in range(3):
            self.note(f"wiki/star{i}.md","Observatory","Lenses.","tags: [astronomy]")
        landgraph.sync()
        overview = landgraph.overview()
        slot = next(k for k,v in overview["storefronts"].items() if v=="astronomy")
        for i in range(5):
            self.note(f"wiki/tide{i}.md","Water","Waves.","tags: [oceanography]")
        landgraph.sync()
        self.assertEqual(landgraph.overview()["storefronts"][slot],"astronomy")
        self.assertEqual(landgraph.discover(label="oceanography")["total"],5)
        self.assertNotIn("astronomy",landgraph._addresses([],[(0,"astronomy")]).values())
        topics = [{"label":label} for label in
                  ("web-clip","instagram_reel","botany","category/botany","lighting-design","metal sculpture")]
        self.assertEqual(landgraph._addresses(topics,[(2,"web-clip")]),{0:"botany",1:"metal sculpture"})
        with mock.patch.object(vault,"source_specs",return_value=[]):
            self.assertFalse(landgraph.overview().get("storefronts"))

    def test_specific_evidence_beats_a_long_generic_list(self):
        self.city_files()
        self.note("wiki/roundup.md", "Crafts", "Cabinet, kerf, bent plywood.")
        self.note("wiki/bend.md", "Making a curve", f"- ![[{self.a}]] **00:08 - Form** Bent plywood.")
        self.note("wiki/rates.md", "Estimates", "Pricing work for a new client")
        landgraph.sync()
        hits = landgraph.discover(query="How can I make a curved plywood cabinet?")
        self.assertEqual(hits["items"][0]["title"],"Making a curve")
        self.assertTrue(hits["items"][0]["images"][0]["matched"])
        self.assertIn("Estimates",[i["title"] for i in landgraph.discover(query="business tips")["items"]])

    def test_project_backup_includes_committed_wal_pages(self):
        from server import backup
        data = self.root.parent
        dest = data / "snapshots"
        with mock.patch.object(backup,"DATA",data), mock.patch.object(backup,"DEST",dest), \
                mock.patch.object(backup,"DIRS",()), \
                closing(sqlite3.connect(data/"land-projects.sqlite")) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("CREATE TABLE studios(name)")
            db.execute("INSERT INTO studios VALUES('Study')")
            db.commit()
            db.execute("INSERT INTO studios VALUES('Draft')")
            backup.snapshot()
            saved, = dest.glob("land-projects-*.sqlite")
            with closing(sqlite3.connect(saved)) as snapshot:
                self.assertEqual(snapshot.execute("SELECT * FROM studios").fetchall(),[("Study",)])

    def test_studio_retains_exact_frame_and_detects_concurrent_edits(self):
        from fastapi import HTTPException
        import json
        self.city_files()
        ref = landroutes.Selection(key="n:wiki/joints.md",frame=self.b,annotation="Check spacing")
        board = landroutes.Project(name="Study", selections=[ref], members=[
            landroutes.Member(name="Top",center=(0,850,0),dimensions=(800,27,450))])
        result = json.loads(landroutes.save("new",board).body)
        self.assertEqual(result["version"],1)
        self.assertEqual(json.loads(landroutes.reference(ref).body)["images"][0]["path"],self.b)
        self.assertEqual(json.loads(landroutes.project(result["id"]).body)["members"][0]["name"],"Top")
        with self.assertRaises(HTTPException) as stale:
            landroutes.save(result["id"],board)
        self.assertEqual(stale.exception.status_code,409)
        with mock.patch.object(vault,"source_specs",return_value=[]):
            with self.assertRaises(HTTPException) as missing:
                landroutes.reference(ref)
            self.assertEqual(missing.exception.status_code,404)
        ref.frame="../elsewhere.jpg"
        with self.assertRaises(HTTPException):
            landroutes.save("new",board)

    @unittest.skipIf(retrieval.np is None,"optional vector support")
    def test_picture_is_only_a_query(self):
        import io
        import base64
        from PIL import Image
        image=io.BytesIO()
        Image.new("RGB",(32,16),"white").save(image,format="PNG")
        vector=retrieval.np.array([1.,0.],dtype="float32")
        with closing(sqlite3.connect(mediaindex.DB)) as db:
            db.execute("INSERT INTO vec_scene VALUES(1,?)",(retrieval.pack_vec(vector),))
            db.commit()
        with mock.patch.object(localmodels,"siglip_embed_images",return_value=[vector]):
            result = landroutes.picture(landroutes.Photo(
                image="data:image/png;base64,"+base64.b64encode(image.getvalue()).decode()))
        import json
        self.assertTrue(json.loads(result.body)["items"][0]["visualMatch"])
        with closing(sqlite3.connect(mediaindex.DB)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM items").fetchone()[0],1)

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
