import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from shutil import copytree, ignore_patterns
from zipfile import ZipFile


class WindowsPackageTest(unittest.TestCase):
    def test_checkout_line_endings_and_trial_contents(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "试听 资料"
            copytree(Path(__file__).resolve().parents[1], root,
                     ignore=ignore_patterns(".git", "*.zip", "__pycache__"))
            subtitles = root / "media/starter-hardware.vtt"
            original = subtitles.read_bytes().replace(b"\r\n", b"\n")
            archive = Path(tmp) / "trial.zip"
            command = [sys.executable, "-X", "utf8=0", str(root / "build-release.py"), str(archive)]

            for newline in (b"\r\n", b"\n"):
                with self.subTest(newline=newline):
                    subtitles.write_bytes(original.replace(b"\n", newline))
                    result = subprocess.run(command, capture_output=True)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    with ZipFile(archive) as package:
                        names = package.namelist()
                        self.assertIn("manifest.json", names)
                        self.assertIn("先读我.txt", names)
                        self.assertIn("MEDIA-ATTRIBUTION.md", names)
                        self.assertIn("IELTS-ATTRIBUTION.txt", names)
                        self.assertIn("PRIVACY.html", names)
                        self.assertFalse(any(n.endswith(".test.mjs") or n.startswith("test-fixtures/")
                                             for n in names))
                        self.assertEqual(package.read("media/starter-hardware.vtt"), original)

            last_good = archive.read_bytes()
            subtitles.write_bytes(original + b"damaged")
            result = subprocess.run(command, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"media/starter-hardware.vtt", result.stderr)
            self.assertEqual(archive.read_bytes(), last_good)
