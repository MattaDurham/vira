"""The page's iPad check, which every iPad-only style and script depends on."""

import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TouchTabletCheck(unittest.TestCase):
    def test_only_an_ipad_passes(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not installed")
        done = subprocess.run([node, "tests/touch_tablet_ui.js"], cwd=ROOT,
                              capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)


if __name__ == "__main__":
    unittest.main()
