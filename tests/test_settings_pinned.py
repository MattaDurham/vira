"""settings.pinned(): one read of the config for one listing, and no longer."""
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from server import settings


class PinnedTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "config.json"
        self.write(owner="first")
        patch = mock.patch.object(settings, "CONFIG_PATH", self.path)
        patch.start()
        self.addCleanup(patch.stop)

    def write(self, **cfg):
        self.path.write_text(json.dumps(cfg), encoding="utf-8")

    def test_one_answer_inside_and_a_fresh_one_after(self):
        with settings.pinned():
            self.write(owner="second")
            self.assertEqual(settings.raw()["owner"], "first")
            with settings.pinned():
                self.assertEqual(settings.raw()["owner"], "first")
            self.assertEqual(settings.raw()["owner"], "first", "the inner block does not end the outer")
        self.assertEqual(settings.raw()["owner"], "second")

    def test_a_caller_cannot_change_what_the_next_one_reads(self):
        with settings.pinned():
            settings.raw()["owner"] = "scribbled"
            self.assertEqual(settings.raw()["owner"], "first")

    def test_it_ends_when_the_block_raises(self):
        with self.assertRaises(RuntimeError):
            with settings.pinned():
                raise RuntimeError
        self.write(owner="second")
        self.assertEqual(settings.raw()["owner"], "second")

    def test_another_request_is_not_affected(self):
        seen = []
        with settings.pinned():
            self.write(owner="second")
            other = threading.Thread(target=lambda: seen.append(settings.raw()["owner"]))
            other.start()
            other.join(10)
        self.assertEqual(seen, ["second"])


if __name__ == "__main__":
    unittest.main()
