"""The avatar copy of a contact photo: used when it matches, never stale."""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import photos


class SmallPhotoTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = Path(temp.name) / "photo-cache"
        self.cache.mkdir()
        self.full = self.cache / "p_test.jpg"
        self.full.write_bytes(b"full photo")
        self.small = self.cache / "small" / "p_test.jpg"
        for patch in (mock.patch.object(photos, "CACHE", self.cache),
                      mock.patch.object(photos, "_index", {"p_test": self.full}),
                      mock.patch.object(photos.settings, "fixture_mode", return_value=False),
                      mock.patch.object(photos.settings, "IS_MAC", True),
                      mock.patch.object(photos.shutil, "which", return_value="/usr/bin/sips"),
                      mock.patch.object(photos.subprocess, "run", side_effect=self.sips)):
            patch.start()
            self.addCleanup(patch.stop)
        self.side, self.fails = 600, False

    def sips(self, argv, **_kw):
        if "-g" in argv:
            return subprocess.CompletedProcess(argv, 0, f"  pixelWidth: {self.side}\n  pixelHeight: {self.side - 50}\n", "")
        if not self.fails:
            Path(argv[-1]).write_bytes(b"small photo")
        return subprocess.CompletedProcess(argv, 1 if self.fails else 0, "", "")

    def test_only_a_request_for_a_small_one_gets_it(self):
        self.assertEqual(photos.photo_path("p_test", small=True), self.full, "nothing built yet")
        photos._write_small(self.full)
        self.assertEqual(photos.photo_path("p_test", small=True), self.small)
        self.assertEqual(photos.photo_path("p_test"), self.full, "World still gets the full photo")
        self.assertIsNone(photos.photo_path("p_nobody", small=True))

    def test_a_new_contact_photo_is_never_hidden_by_the_old_copy(self):
        photos._write_small(self.full)
        stat = self.small.stat()
        os.utime(self.full, (stat.st_atime, stat.st_mtime + 60))
        self.assertEqual(photos.photo_path("p_test", small=True), self.full)

    def test_the_version_moves_when_the_avatar_copy_is_ready(self):
        # or a browser that asked early keeps the full photo for a year
        before = photos.version("p_test")
        photos._write_small(self.full)
        os.utime(self.small, ns=(self.small.stat().st_atime_ns, self.full.stat().st_mtime_ns + 10**9))
        ready = photos.version("p_test")
        self.assertNotEqual(before, ready)
        self.assertEqual(ready, photos.version("p_test"))
        stat = self.small.stat()
        os.utime(self.full, (stat.st_atime, stat.st_mtime + 60))
        self.assertNotIn(photos.version("p_test"), (before, ready), "a new photo is a new version")

    def test_a_failed_or_needless_resize_leaves_the_full_photo(self):
        self.fails = True
        photos._write_small(self.full)
        self.assertEqual(photos.photo_path("p_test", small=True), self.full)
        self.fails, self.side = False, 200
        photos._write_small(self.full)
        self.assertEqual(photos.photo_path("p_test", small=True), self.full)
        self.assertFalse(self.small.exists())


if __name__ == "__main__":
    unittest.main()
