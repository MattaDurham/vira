"""A browser may keep a file only when the answer is the version it asked for."""
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from server import groupchat, photos, skins, webcache

ROOT = Path(__file__).resolve().parents[1]
PAGE = b"""<link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/worn.css">\r
<link rel="stylesheet" href="/plain.css">
<a href="/plain.css">a link</a>
<script src="/app.js"></script>
<script src="/missing.js"></script>
"""


class FileAddressTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name, body in (("index.html", PAGE), ("app.js", b"first()"), ("plain.css", b"a{}"),
                           ("empty.css", b""), ("worn.css", b"on disk")):
            (self.root / name).write_bytes(body)
        self.worn = "worn{}"
        app = FastAPI()
        app.mount("/", webcache.AppFiles(directory=self.root, html=True,
                                         served={"/worn.css": lambda: self.worn}))
        self.client = TestClient(app)

    def address(self, name):
        return re.search(r'"(/' + re.escape(name) + r'[^"]*)"', self.client.get("/").text)[1]

    def assertKept(self, response):
        self.assertEqual(response.headers["cache-control"], "public, max-age=31536000, immutable")

    def assertChecked(self, response):
        self.assertNotIn("immutable", response.headers.get("cache-control", ""))
        self.assertNotIn("max-age", response.headers.get("cache-control", ""))

    def test_the_page_names_each_version_and_is_itself_checked(self):
        for path in ("/", "/index.html"):
            page = self.client.get(path)
            self.assertEqual(page.status_code, 200)
            self.assertEqual(page.headers["cache-control"], "no-cache")
            self.assertTrue(page.headers["content-type"].startswith("text/html"))
            v = {n: webcache.version(b) for n, b in
                 (("app", b"first()"), ("plain", b"a{}"), ("worn", b"worn{}"))}
            self.assertEqual(page.content, PAGE
                             .replace(b'src="/app.js"', f'src="/app.js?v={v["app"]}"'.encode())
                             .replace(b'sheet" href="/plain.css"', f'sheet" href="/plain.css?v={v["plain"]}"'.encode())
                             .replace(b'href="/worn.css"', f'href="/worn.css?v={v["worn"]}"'.encode()),
                             "only those addresses change: not the icon, the link or a missing file")
        again = self.client.get("/", headers={"If-None-Match": page.headers["etag"]})
        self.assertEqual((again.status_code, again.headers["cache-control"]), (304, "no-cache"))

    def test_the_version_asked_for_is_kept(self):
        url = self.address("app.js")
        first = self.client.get(url)
        self.assertEqual(first.content, b"first()")
        self.assertTrue(first.headers["content-type"].startswith("text/javascript"))
        self.assertKept(first)
        again = self.client.get(url, headers={"If-None-Match": first.headers["etag"]})
        self.assertEqual(again.status_code, 304)
        self.assertKept(again)
        self.assertKept(self.client.head(url))

    def test_a_file_that_changed_after_the_page_was_sent_is_not_kept(self):
        url = self.address("app.js")
        first = self.client.get(url)
        (self.root / "app.js").write_bytes(b"second()")
        late = self.client.get(url, headers={"If-None-Match": first.headers["etag"]})
        self.assertEqual((late.status_code, late.content), (200, b"second()"))
        self.assertChecked(late)
        self.assertNotEqual(self.address("app.js"), url)

    def test_the_same_size_and_time_is_still_a_new_version(self):
        file, url = self.root / "app.js", self.address("app.js")
        was = file.stat()
        file.write_bytes(b"other()")
        os.utime(file, ns=(was.st_atime_ns, was.st_mtime_ns))
        self.assertEqual((file.stat().st_size, file.stat().st_mtime_ns), (was.st_size, was.st_mtime_ns))
        self.assertNotEqual(self.address("app.js"), url)
        self.assertChecked(self.client.get(url))
        self.assertEqual(self.client.get(self.address("app.js")).content, b"other()")

    def test_any_other_address_is_answered_as_before(self):
        for url in ("/app.js", "/app.js?v=90", "/app.js?v=0123456789", "/plain.css", "/app.js?v="):
            answer = self.client.get(url)
            self.assertEqual(answer.status_code, 200, url)
            self.assertChecked(answer)
        icon = webcache.version(b"<svg/>")
        (self.root / "favicon.svg").write_bytes(b"<svg/>")
        self.assertChecked(self.client.get("/favicon.svg?v=" + icon))
        self.assertKept(self.client.get("/empty.css?v=" + webcache.version(b"")))
        for url in ("/missing.js?v=0123456789", "/../webcache.py?v=0123456789", "/%2e%2e/x.js?v=0123456789"):
            self.assertEqual(self.client.get(url).status_code, 404, url)
        self.assertEqual(self.client.post("/").status_code, 405)

    def test_what_a_route_serves_decides_its_version(self):
        before = self.address("worn.css")
        self.worn = "new skin{}"
        self.assertNotEqual(self.address("worn.css"), before)


class RealAppTests(unittest.TestCase):
    """The join: the app's own page, its stylesheets' routes and its files."""

    def setUp(self):
        from server import main
        self.client = TestClient(main.app)
        self.skin = [{}, None]
        patch = mock.patch.object(skins, "overlay", side_effect=lambda: tuple(self.skin))
        patch.start()
        self.addCleanup(patch.stop)

    def addresses(self):
        html = self.client.get("/").text
        return re.findall(r'(?:<link rel="stylesheet" href|<script src)="([^"]+)"', html)

    def test_every_script_and_stylesheet_is_named_and_kept(self):
        found = self.addresses()
        source = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        self.assertEqual([a.split("?")[0] for a in found],
                         re.findall(r'(?:<link rel="stylesheet" href|<script src)="([^"]+)"', source))
        self.assertGreater(len(found), 30)
        for url in found:
            answer = self.client.get(url)
            self.assertEqual(answer.headers["cache-control"],
                             "public, max-age=31536000, immutable", url)
            self.assertEqual(webcache.version(answer.content), url.split("?v=")[1], url)
        self.assertEqual(self.client.get("/app.js").headers["cache-control"], "no-cache")
        self.assertEqual(self.client.get("/").headers["cache-control"], "no-cache")

    def test_a_new_skin_is_a_new_address(self):
        before = self.addresses()[:3]
        self.skin[:] = [{"--bg": "#010203"}, "body::after{}"]
        after = self.addresses()[:3]
        self.assertNotEqual(before[0], after[0])
        self.assertEqual(before[1], after[1], "a file the skin does not touch keeps its address")
        self.assertNotEqual(before[2], after[2])
        self.assertIn("--bg: #010203;", self.client.get(after[0]).text)
        self.assertIn("immutable", self.client.get(after[0]).headers["cache-control"])
        stale = self.client.get(before[0])
        self.assertIn("--bg: #010203;", stale.text, "an old address gets the current look")
        self.assertEqual(stale.headers["cache-control"], "no-cache")


class PhotoAddressTests(unittest.TestCase):
    def setUp(self):
        from server import main
        self.main, self.client = main, TestClient(main.app)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = Path(temp.name)
        self.full = self.cache / "p_test.jpg"
        self.full.write_bytes(b"first face")
        for patch in (mock.patch.object(photos, "CACHE", self.cache),
                      mock.patch.object(photos, "_index", {}),
                      mock.patch.object(photos.settings, "fixture_mode", return_value=False)):
            patch.start()
            self.addCleanup(patch.stop)

    def change(self, body):
        was = self.full.stat().st_mtime_ns
        self.full.write_bytes(body)
        os.utime(self.full, ns=(was + 10**9, was + 10**9))

    def test_a_photo_is_kept_until_it_changes(self):
        version = photos.version("p_test")
        url = f"/api/photo/p_test?s=256&v={version}"
        first = self.client.get(url)
        self.assertEqual((first.status_code, first.content), (200, b"first face"))
        self.assertEqual(first.headers["cache-control"], "private, max-age=31536000, immutable")
        self.change(b"second face")
        self.assertNotEqual(photos.version("p_test"), version)
        late = self.client.get(url)
        self.assertEqual((late.content, late.headers["cache-control"]), (b"second face", "no-cache"))

    def test_without_its_version_a_photo_is_checked_and_costs_no_body(self):
        first = self.client.get("/api/photo/p_test?s=256")
        self.assertEqual(first.headers["cache-control"], "no-cache")
        again = self.client.get("/api/photo/p_test?s=256", headers={"If-None-Match": first.headers["etag"]})
        self.assertEqual((again.status_code, again.content), (304, b""))
        self.assertEqual(self.client.get("/api/photo/p_nobody?v=").status_code, 404)
        self.assertEqual(photos.version("p_nobody"), "")

    def test_a_photo_replaced_during_the_read_is_not_kept(self):
        url = f"/api/photo/p_test?v={photos.version('p_test')}"
        find = photos.photo_path

        def swap(pid, small=False, calls=[]):
            calls.append(1)
            if len(calls) == 2:            # the route has checked v, not read yet
                self.change(b"second face")
            return find(pid, small)
        with mock.patch.object(photos, "photo_path", swap):
            answer = self.client.get(url)
        self.assertEqual((answer.content, answer.headers["cache-control"]), (b"second face", "no-cache"))

    def test_lists_carry_the_version_as_it_is_now(self):
        version = photos.version("p_test")
        item = {"rowid": 1, "person_id": "p_test", "has_photo": False, "photo_v": "old"}
        other = {"rowid": 2, "person_id": None, "photo_v": "old"}
        crm = self.main.crm
        with mock.patch.object(crm, "search_people", return_value=[{"id": "p_test"}, {"id": "p_nobody"}]), \
             mock.patch.object(self.main.watcher, "snapshot", return_value=[item, other]), \
             mock.patch.object(self.main.feedstate, "annotate"), \
             mock.patch.object(groupchat.crm, "_load", return_value={"profiles": {}, "master": {}}):
            people = self.client.get("/api/people").json()["people"]
            feed = self.client.get("/api/feed").json()["items"]
            member, = groupchat._member_dossiers([{"person_id": "p_test"}])
        self.assertEqual([(p["has_photo"], p["photo_v"]) for p in people], [(True, version), (False, "")])
        self.assertEqual([(i["has_photo"], i["photo_v"]) for i in feed], [(True, version), (False, "")])
        self.assertEqual((member["has_photo"], member["photo_v"]), (True, version))


class StartupReadsTests(unittest.TestCase):
    def test_one_read_serves_every_window_that_opens_at_once(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not installed")
        done = subprocess.run([node, "tests/startup_reads_ui.js"], cwd=ROOT, capture_output=True,
                              text=True, encoding="utf-8", timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)


if __name__ == "__main__":
    unittest.main()
