"""Use real IPC and child lifetimes, with synthetic images and no model downloads."""
import io
import os
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

from server import imageatlas, localmodels, settings, visionworker as worker


# Only the two model forward calls are replaced. Record every process that
# handles a request, including after an idle exit or a competing cold start.
_CHILD = """
import os, time
from pathlib import Path
from server import localmodels, visionworker
def record():
    localmodels._siglip['model'] = True
    with (Path.home() / 'calls').open('a', encoding='utf-8') as f:
        print(os.getpid(), file=f)
def text(q):
    record()
    if q == 'fail':
        raise RuntimeError('private input')
    if q == 'slow':
        time.sleep(0.35)
    return [1., 0.] if q == 'red' else [0., 1.]
def images(batch):
    record()
    return [[1., 0.] if im.getpixel((0, 0))[0] else [0., 1.] for im in batch]
localmodels._text_local = text
localmodels._images_local = images
visionworker.main(idle=0.7)
"""


@unittest.skipIf(settings.IS_WIN, "Unix sockets and descriptor passing")
class SharedVisionTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        for patch in (mock.patch.dict(os.environ, {"HOME": temp.name}),
                      mock.patch.object(settings, "IS_MAC", True),
                      mock.patch.object(worker, "_command", return_value=[sys.executable, "-c", _CHILD])):
            patch.start()
            self.addCleanup(patch.stop)
        self.address = worker._address()
        self.addCleanup(self.wait_for_idle)

    def wait_for_idle(self):
        end = time.monotonic() + 5
        while self.address.exists() and time.monotonic() < end:
            time.sleep(0.03)
        self.assertFalse(self.address.exists())

    def calls(self):
        return (self.home / "calls").read_text(encoding="utf-8").splitlines()

    def test_simultaneous_start_and_idle_reload(self):
        self.assertIsNone(localmodels.query_scene_embedding("red"))
        self.assertFalse(self.address.exists())
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(localmodels.siglip_embed_text, ["red"] * 6))
        np.testing.assert_equal(results, [[1, 0]] * 6)
        first = set(self.calls())
        self.assertEqual(len(first), 1)
        self.assertTrue(localmodels.scene_ready())
        np.testing.assert_equal(localmodels.query_scene_embedding("blue"), [0, 1])
        self.wait_for_idle()
        self.assertIsNone(localmodels.query_scene_embedding("red"))
        self.assertFalse(self.address.exists())
        np.testing.assert_equal(localmodels.siglip_embed_text("red"), [1, 0])
        self.assertNotIn(self.calls()[-1], first)

    def test_image_and_text_search_share_worker_and_keep_order(self):
        red = self.home / "red.png"
        Image.new("RGB", (2, 2), "red").save(red)
        blue = io.BytesIO()
        Image.new("RGB", (2, 2), "blue").save(blue, "PNG")
        adapter = imageatlas._ViraEmbedder()
        result = adapter.embed_images([blue, red, io.BytesIO(b"bad"), red, red, red])
        self.assertIsNone(result[2])
        self.assertEqual(len(result), 6)
        np.testing.assert_equal(result[0], [0, 1])
        np.testing.assert_equal(result[5], [1, 0])
        self.assertEqual(result[0].dtype, np.float32)
        scores = np.stack(result[:2]) @ adapter.embed_text("red")
        self.assertEqual(scores.argmax(), 1)
        self.assertEqual(len(self.calls()), 3)
        self.assertEqual(len(set(self.calls())), 1)

    def test_worker_error_and_expired_deadline_do_not_poison_search(self):
        with self.assertRaisesRegex(RuntimeError, "Vision request failed"):
            localmodels.siglip_embed_text("fail")
        self.assertIsNone(localmodels.query_scene_embedding("red", deadline=time.monotonic() - 1))
        self.assertIsNone(localmodels.query_scene_embedding("slow", deadline=time.monotonic() + 0.1))
        np.testing.assert_equal(localmodels.siglip_embed_text("blue"), [0, 1])
        self.assertEqual(len(set(self.calls())), 1)

    def test_stale_endpoint_recovered(self):
        import socket
        with socket.socket(socket.AF_UNIX) as stale:
            stale.bind(str(self.address))
        np.testing.assert_equal(localmodels.siglip_embed_text("red"), [1, 0])

    def test_worker_does_not_retain_model_for_status_polls(self):
        localmodels.siglip_embed_text("red")
        end = time.monotonic() + 3
        while time.monotonic() < end and localmodels.scene_ready():
            time.sleep(0.05)
        self.assertFalse(self.address.exists())

    def test_invalid_socket_path_preserved(self):
        self.address.write_bytes(b"not a socket")
        try:
            with self.assertRaises(OSError):
                localmodels.siglip_embed_text("blue")
            self.assertEqual(self.address.read_bytes(), b"not a socket")
        finally:
            self.address.unlink(missing_ok=True)

    def test_insecure_directory_refused(self):
        self.address.parent.chmod(0o755)
        with self.assertRaises(PermissionError):
            localmodels.siglip_embed_text("red")


class AtlasBuildTest(unittest.TestCase):
    def test_background_build_uses_shared_embedder_and_pauses_on_outage(self):
        with mock.patch.object(imageatlas, "_ChaskaAtlas") as factory:
            engine = factory.return_value
            engine.scan.return_value = {"items": 2}
            engine.embed_pending.return_value = {"backend": "down"}
            self.assertEqual(imageatlas._build_atlas("synthetic", None), 1)
            self.assertIsInstance(factory.call_args.kwargs["embedder"], imageatlas._ViraEmbedder)
            engine.build.assert_not_called()
