"""The iPad's light desk, and that a Mac never gets any of it."""

import shutil
import subprocess
import unittest
from pathlib import Path

from tests.child_timeout import child_timeout

ROOT = Path(__file__).resolve().parents[1]


class IpadDesk(unittest.TestCase):
    def test_the_light_desk(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not installed")
        done = subprocess.run([node, "tests/ipad_desk_ui.js"], cwd=ROOT,
                              capture_output=True, text=True, encoding="utf-8",
                              timeout=child_timeout(30))
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
