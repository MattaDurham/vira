"""Chrome reading list capture: receive, hold back, retry by day, save into
the vault create-only, and the extension's routes (loopback plus token)."""
import shutil
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from server import chromereading, chromereadingroutes, settings
from tests.vault_fixture import isolate

LONG = " ".join(["word"] * 400)
REAL_STORE = chromereading.STORE_DIR


def page(**kw):
    base = {"url": "https://example.com/post?utm_source=news#top",
            "final_url": "https://example.com/post", "title": "A Long Read",
            "author": "Ada Example", "site": "Example", "published": "2026-03-04T10:00:00Z",
            "description": "What it says.", "markdown": "# A Long Read\n\n" + LONG}
    base.update(kw)
    return base


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.vault = self.tmp / "vault"
        (self.vault / "raw").mkdir(parents=True)
        self.values = isolate(self, self.vault)
        self.values.update(vault_default_destination="primary")
        self.keys = {}
        for p in (
            mock.patch.object(chromereading, "STORE_DIR", self.tmp / "store"),
            mock.patch.object(chromereading.keystore, "get",
                              lambda svc, acct=None, max_age=0: self.keys.get((svc, acct), "")),
            mock.patch.object(chromereading.keystore, "set",
                              lambda svc, acct, val: self.keys.__setitem__((svc, acct), val) or "test"),
            # No vault note exists for the author, so the link stays a stem
            # (fullingest's own rule); the lookup itself is fullingest's test.
            mock.patch("server.fullingest._author_link", lambda a, s=None: f"[[{a}]]"),
            mock.patch("server.fullingest.author_link", lambda a, s=None: f"[[{a}]]"),
        ):
            p.start()
            self.addCleanup(p.stop)
        real_before = sorted(REAL_STORE.rglob("*")) if REAL_STORE.exists() else []
        self.addCleanup(lambda: self.assertEqual(
            real_before, sorted(REAL_STORE.rglob("*")) if REAL_STORE.exists() else [],
            "the real data/chrome-reading store changed"))

    def raws(self):
        return sorted((self.vault / "raw" / "chrome-reading-list").glob("*.md"))


class ReceiveTests(Base):
    def test_same_page_twice_is_one_page(self):
        first = chromereading.receive(page())
        again = chromereading.receive(page(url="https://EXAMPLE.com/post?utm_medium=x"))
        self.assertEqual(first["status"], "received")
        self.assertEqual(again, {"id": first["id"], "status": "received", "duplicate": True})
        self.assertEqual(chromereading.status()["counts"]["received"], 1)

    def test_short_page_is_held_back_and_not_saved(self):
        out = chromereading.receive(page(markdown="Subscribe to keep reading."))
        self.assertEqual(out["status"], "thin")
        self.assertEqual(chromereading.file_pending()["filed"], [])
        self.assertEqual(self.raws(), [])
        self.assertEqual(chromereading.status()["held_thin"][0]["title"], "A Long Read")

    def test_zero_minimum_saves_everything(self):
        self.values["chrome_reading_min_words"] = 0
        self.assertEqual(chromereading.receive(page(markdown="Short."))["status"], "received")

    def test_body_over_the_cap_is_cut_and_flagged(self):
        with mock.patch.object(chromereading, "MAX_BODY_CHARS", 1000):
            chromereading.receive(page())
            chromereading.file_pending()
        text = self.raws()[0].read_text(encoding="utf-8")
        self.assertIn("capture_quality: truncated", text)
        self.assertLess(len(text), 1000 + 800)

    def test_only_web_pages(self):
        with self.assertRaises(ValueError):
            chromereading.receive(page(url="file:///etc/passwd"))


class RetryTests(Base):
    def at(self, when):
        return mock.patch.object(chromereading, "_now", lambda: when)

    def test_gives_up_after_three_different_days_not_three_tries(self):
        day = datetime.now(timezone.utc).replace(hour=12, minute=0, second=0, microsecond=0)
        with self.at(day):
            for _ in range(4):
                out = chromereading.receive(page(error="timed out"))
        self.assertEqual(out["status"], "failed")
        with self.at(day + timedelta(days=1)):
            self.assertEqual(chromereading.receive(page(error="timed out"))["status"], "failed")
        with self.at(day + timedelta(days=2)):
            self.assertEqual(chromereading.receive(page(error="timed out"))["status"], "given_up")
        # Given up is final and listed, never silently dropped.
        self.assertEqual(chromereading.receive(page())["status"], "given_up")
        self.assertEqual(chromereading.status()["given_up"][0]["error"], "timed out")

    def test_a_failed_page_that_later_reads_is_received(self):
        chromereading.receive(page(error="timed out"))
        self.assertEqual(chromereading.receive(page())["status"], "received")


class FileTests(Base):
    def test_saves_web_clipper_shape_once(self):
        cid = chromereading.receive(page())["id"]
        result = chromereading.file_pending()
        self.assertEqual(len(result["filed"]), 1)
        [raw] = self.raws()
        self.assertTrue(raw.name.endswith(f"-a-long-read-{cid[:8]}.md"))
        text = raw.read_text(encoding="utf-8")
        for line in ('title: "A Long Read"', 'source: "https://example.com/post"',
                     '  - "[[Ada Example]]"', "published: 2026-03-04",
                     'description: "What it says."', '  - "clippings"',
                     'chrome_reading_url: "https://example.com/post"', "capture_quality: full"):
            self.assertIn(line + "\n", text)
        self.assertTrue(text.startswith("---\n"))
        self.assertIn("\n---\n\n# A Long Read", text)
        # A second run writes nothing, and the extension now hears "filed".
        self.assertEqual(chromereading.file_pending()["filed"], [])
        self.assertEqual(len(self.raws()), 1)
        url = "https://example.com/post?utm_source=news"
        self.assertEqual(chromereading.check([url])["statuses"][url], "filed")

    def test_same_fields_as_the_reading_room_raw(self):
        from server import fullingest
        item = {"id": "x", "title": "T", "url": "https://example.com/t"}
        room = fullingest.raw_note(item, "r", "", "", "", "body", "Text")
        ours = chromereading.raw_note({"id": "x", "url": "https://example.com/t", "title": "T"},
                                      "body", ["clippings"])
        keys = lambda t: {ln.split(":", 1)[0] for ln in t.split("---")[1].splitlines()
                          if ln and not ln.startswith(" ")}
        self.assertLessEqual({"title", "source", "author", "published", "created", "description"},
                             keys(room) & keys(ours))

    def test_refused_vault_is_a_named_status_and_keeps_the_page(self):
        chromereading.receive(page())
        self.values["vault_primary"] = {"write_dirs": ["wiki"]}
        result = chromereading.file_pending()
        self.assertEqual(result["filed"], [])
        self.assertIn("outside this vault's writable folders", result["errors"][0]["error"])
        self.assertEqual(chromereading.status()["counts"]["received"], 1)

    def test_no_vault_chosen_is_a_named_status(self):
        chromereading.receive(page())
        with mock.patch.object(chromereading.vaultwrite, "resolve_destination",
                               side_effect=chromereading.vaultwrite.VaultRoutingRequired("x")):
            result = chromereading.file_pending()
        self.assertIn("choose a vault", result["problem"])
        self.assertEqual(result["waiting"], 1)
        self.assertIn("choose a vault", chromereading.summary_line(result))

    def test_note_already_there_is_recorded_not_written_twice(self):
        chromereading.receive(page())
        real = chromereading.vaultwrite.write_note
        with mock.patch.object(chromereading.vaultwrite, "write_note",
                               side_effect=FileExistsError("exists")):
            result = chromereading.file_pending()
        self.assertEqual(len(result["filed"]), 1)
        self.assertIs(chromereading.vaultwrite.write_note, real)

    def test_prune_deletes_old_text_but_keeps_the_entry(self):
        cid = chromereading.receive(page())["id"]
        chromereading.file_pending()
        body = chromereading._bodies_dir() / f"{cid}.md"
        self.assertTrue(body.exists())
        self.assertEqual(chromereading.prune()["removed"], 0)
        later = datetime.now(timezone.utc) + timedelta(days=15)
        self.assertEqual(chromereading.prune(now=later)["removed"], 1)
        self.assertFalse(body.exists())
        # Still known, so the page is never saved a second time.
        self.assertEqual(chromereading.receive(page())["status"], "filed")


class RouteTests(Base):
    def setUp(self):
        super().setUp()
        app = FastAPI()
        app.include_router(chromereadingroutes.router)
        self.client = TestClient(app)
        self.token = chromereading.make_token()["token"]

    def local(self):
        return mock.patch.object(chromereadingroutes, "_loopback", lambda r: True)

    def test_refused_from_another_machine_even_with_the_token(self):
        r = self.client.post("/api/chrome-reading/clip", json=page(),
                             headers={"x-vira-token": self.token})
        self.assertEqual(r.status_code, 403)

    def test_refused_without_the_right_token(self):
        with self.local():
            self.assertEqual(self.client.post("/api/chrome-reading/check", json={"urls": []}).status_code, 401)
            r = self.client.post("/api/chrome-reading/check", json={"urls": []},
                                 headers={"x-vira-token": "wrong"})
            self.assertEqual(r.status_code, 401)

    def test_a_new_token_retires_the_old_one(self):
        old = self.token
        chromereading.make_token()
        with self.local():
            r = self.client.post("/api/chrome-reading/check", json={"urls": []},
                                 headers={"x-vira-token": old})
        self.assertEqual(r.status_code, 401)

    def test_clip_then_check_then_file(self):
        h = {"x-vira-token": self.token}
        with self.local():
            r = self.client.post("/api/chrome-reading/clip", json=page(), headers=h)
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(r.json()["status"], "received")
            r = self.client.post("/api/chrome-reading/check", json={"urls": [page()["url"]]}, headers=h)
            body = r.json()
            self.assertEqual(body["statuses"][page()["url"]], "received")
            self.assertEqual(body["after_filed"], "mark_read")
            self.assertEqual(self.client.post("/api/chrome-reading/file").json()["line"],
                             "done: 1 saved, 0 failed, 0 waiting")
        st = self.client.get("/api/chrome-reading/status").json()
        self.assertTrue(st["paired"])
        self.assertEqual(st["counts"]["filed"], 1)
        self.assertTrue(st["last_check_in"])

    def test_bad_url_is_400(self):
        with self.local():
            r = self.client.post("/api/chrome-reading/clip", json=page(url="javascript:alert(1)"),
                                 headers={"x-vira-token": self.token})
        self.assertEqual(r.status_code, 400)


class ExtensionTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node is needed for the extension's pass test")
    def test_extension_pass(self):
        result = subprocess.run(
            [shutil.which("node"), str(Path(__file__).with_name("chrome_reading_ext.js"))],
            capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class PairTests(Base):
    def setUp(self):
        super().setUp()
        app = FastAPI()
        app.include_router(chromereadingroutes.router)
        self.client = TestClient(app)
        self.ext = chromereading.unpacked_extension_id(chromereading.EXTENSION_DIR)

    def local(self):
        return mock.patch.object(chromereadingroutes, "_loopback", lambda r: True)

    def test_unpacked_id_is_chromes(self):
        # A known pair: Chrome's documented rule (SHA-256 of the path, first
        # 32 hex digits, 0-f written as a-p), checked by hand once.
        self.assertEqual(chromereading.unpacked_extension_id("/a/b"),
                         "".join(chr(97 + int(c, 16)) for c in
                                 __import__("hashlib").sha256(b"/a/b").hexdigest()[:32]))
        self.assertRegex(self.ext, r"^[a-p]{32}$")

    def test_this_installs_extension_gets_a_working_token(self):
        with self.local():
            r = self.client.post("/api/chrome-reading/pair",
                                 headers={"origin": f"chrome-extension://{self.ext}"})
            self.assertEqual(r.status_code, 200, r.text)
            token = r.json()["token"]
            again = self.client.post("/api/chrome-reading/pair",
                                     headers={"origin": f"chrome-extension://{self.ext}"}).json()["token"]
            self.assertEqual(token, again)      # asking twice does not rotate it
            ok = self.client.post("/api/chrome-reading/check", json={"urls": []},
                                  headers={"x-vira-token": token})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(chromereading.status()["paired_by"]["extension_id"], self.ext)

    def test_a_web_page_cannot_pair(self):
        with self.local():
            for origin in (None, "https://evil.example.com", "http://localhost:8377",
                           "chrome-extension://" + "x" * 32):
                h = {"origin": origin} if origin else {}
                self.assertEqual(self.client.post("/api/chrome-reading/pair", headers=h).status_code, 403)
        self.assertFalse(chromereading.paired())

    def test_not_from_another_machine(self):
        r = self.client.post("/api/chrome-reading/pair",
                             headers={"origin": f"chrome-extension://{self.ext}"})
        self.assertEqual(r.status_code, 403)
        self.assertFalse(chromereading.paired())

    def test_another_extension_is_refused_listed_then_allowed(self):
        other = "b" * 32
        with self.local():
            r = self.client.post("/api/chrome-reading/pair",
                                 headers={"origin": f"chrome-extension://{other}"})
            self.assertEqual(r.status_code, 403)
            self.assertEqual(chromereading.status()["asked_by"]["extension_id"], other)
            with mock.patch.object(settings, "save", side_effect=lambda u: self.values.update(u)):
                self.assertEqual(self.client.post("/api/chrome-reading/allow",
                                                  json={"extension_id": other}).status_code, 200)
            r = self.client.post("/api/chrome-reading/pair",
                                 headers={"origin": f"chrome-extension://{other}"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(chromereading.status()["asked_by"], {})

    def test_allow_takes_only_an_extension_id(self):
        r = self.client.post("/api/chrome-reading/allow", json={"extension_id": "not an id"})
        self.assertEqual(r.status_code, 422)


class SettingsTests(unittest.TestCase):
    def test_every_key_read_has_a_default(self):
        for key in ("chrome_reading_destination", "chrome_reading_subdir",
                    "chrome_reading_after_filed", "chrome_reading_min_words",
                    "chrome_reading_tags", "chrome_reading_interval_min",
                    "chrome_reading_per_pass", "chrome_reading_keep_days",
                    "chrome_reading_extension_ids"):
            self.assertIn(key, settings.DEFAULTS)


if __name__ == "__main__":
    unittest.main()
