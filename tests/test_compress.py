"""Which answers are compressed, through the real middleware and a client."""
import gzip
import tempfile
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.testclient import TestClient

from server import compress

WORDS = ("The same words again and again. " * 4000).encode("utf-8")


class CompressTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.file = Path(temp.name) / "app.js"
        self.file.write_bytes(WORDS)
        self.app = FastAPI()
        self.app.add_middleware(compress.Middleware)

        @self.app.get("/body")
        def body(kind: str = "application/json", size: int = len(WORDS)):
            return Response(WORDS[:size], media_type=kind)

        @self.app.get("/file")
        def file():
            return FileResponse(self.file, media_type="text/javascript")

        @self.app.get("/already")
        def already():
            return Response(gzip.compress(WORDS), media_type="application/json",
                            headers={"Content-Encoding": "gzip"})

        @self.app.get("/stream")
        def stream():
            return StreamingResponse(iter(["data: " + "x" * 5000 + "\n\n"] * 3),
                                     media_type="text/event-stream")

    def get(self, path, client="100.64.0.7", **headers):
        with TestClient(self.app, client=(client, 5000)) as http:
            return http.get(path, headers={"accept-encoding": "gzip", **headers})

    def test_text_shrinks_and_reads_back_the_same(self):
        for path in ("/body", "/body?kind=text/css", "/file"):
            with self.subTest(path):
                got = self.get(path)
                self.assertEqual(got.headers.get("content-encoding"), "gzip")
                self.assertIn("accept-encoding", got.headers["vary"].lower())
                self.assertEqual(got.content, WORDS)
        self.assertLess(int(self.get("/body").headers["content-length"]), len(WORDS) // 5)

    def test_everything_else_is_left_as_it_was(self):
        for kind in ("model/gltf-binary", "application/pdf", "application/octet-stream",
                     "image/jpeg", "video/mp4", "application/x-sqlite3"):
            with self.subTest(kind):
                got = self.get("/body?kind=" + kind)
                self.assertNotIn("content-encoding", got.headers)
                self.assertEqual(int(got.headers["content-length"]), len(WORDS))
        self.assertNotIn("content-encoding", self.get("/body?size=500").headers)

    def test_an_event_stream_is_never_held_in_a_compressor(self):
        got = self.get("/stream")
        self.assertNotIn("content-encoding", got.headers)
        self.assertTrue(got.text.startswith("data: x"))

    def test_an_answer_already_compressed_is_not_compressed_twice(self):
        self.assertEqual(self.get("/already").content, WORDS)

    def test_a_partial_file_keeps_its_range(self):
        got = self.get("/file", range="bytes=0-9")
        self.assertEqual((got.status_code, got.content), (206, WORDS[:10]))
        self.assertNotIn("content-encoding", got.headers)

    def test_a_client_that_cannot_read_gzip_gets_plain_bytes(self):
        got = self.get("/body", **{"accept-encoding": "identity"})
        self.assertNotIn("content-encoding", got.headers)
        self.assertEqual(got.content, WORDS)

    def test_this_mac_is_skipped_but_a_proxied_tablet_is_not(self):
        for host in ("127.0.0.1", "::1"):
            self.assertNotIn("content-encoding", self.get("/body", client=host).headers)
        got = self.get("/body", client="127.0.0.1", **{"x-forwarded-for": "100.64.0.7"})
        self.assertEqual(got.headers["content-encoding"], "gzip")

    def test_the_app_has_it_innermost(self):
        from server import main
        self.assertIs(main.app.user_middleware[-1].cls, compress.Middleware)

    def test_json_errors_do_not_break_it(self):
        @self.app.get("/refused")
        def refused():
            return JSONResponse({"detail": "no " * 2000}, status_code=409)
        got = self.get("/refused")
        self.assertEqual((got.status_code, got.headers["content-encoding"]), (409, "gzip"))


if __name__ == "__main__":
    unittest.main()
