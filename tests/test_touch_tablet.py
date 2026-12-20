"""The page's iPad check, and the iPad-only desk behaviour that hangs off it."""

import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TouchTabletCheck(unittest.TestCase):
    def run_script(self, name):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not installed")
        done = subprocess.run([node, "tests/" + name], cwd=ROOT,
                              capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_only_an_ipad_passes(self):
        self.run_script("touch_tablet_ui.js")

    def test_the_desk_under_a_finger(self):
        self.run_script("touch_desk_ui.js")


if __name__ == "__main__":
    unittest.main()
