"""Exercise multiple live fish against their real exported skeleton and tissue."""
from pathlib import Path
import shutil
import subprocess
import unittest


class AquariumInstancesTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for the fish instance harness")
    def test_live_koi_keep_rigs_tissue_and_history_independent(self):
        root = Path(__file__).resolve().parents[1]
        run = subprocess.run(
            [shutil.which("node"), str(root / "tests" / "aquarium_fish_instances.mjs")],
            cwd=root, capture_output=True, text=True, encoding="utf-8", timeout=60,
        )
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for the fish instance harness")
    def test_xray_shares_the_swimmers_joints_and_fin_surfaces(self):
        root = Path(__file__).resolve().parents[1]
        run = subprocess.run(
            [shutil.which("node"), str(root / "tests" / "aquarium_osteology.mjs")],
            cwd=root, capture_output=True, text=True, encoding="utf-8", timeout=60,
        )
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for the skeleton harness")
    def test_midnight_jaw_hinges_and_vertebra_spacing(self):
        root = Path(__file__).resolve().parents[1]
        run = subprocess.run(
            [shutil.which("node"), str(root / "tests" / "aquarium_specimens.mjs")],
            cwd=root, capture_output=True, text=True, encoding="utf-8", timeout=60,
        )
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for the mobile aquarium harness")
    def test_mobile_aquarium_load_and_rotations(self):
        root = Path(__file__).resolve().parents[1]
        run = subprocess.run(
            [shutil.which("node"), str(root / "tests" / "aquarium_mobile.mjs")],
            cwd=root, capture_output=True, text=True, encoding="utf-8", timeout=60,
        )
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
