import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent.parent))

import files


class FilesTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "new folder" / "a.json"

    def test_writes_the_same_bytes_everywhere(self):
        files.write_json(self.path, {"a": "\u2265"})
        self.assertEqual(self.path.read_bytes(), '{\n  "a": "\u2265"\n}\n'.encode("utf-8"))
        self.assertEqual([p.name for p in self.path.parent.iterdir()], ["a.json"])

    def test_a_crash_leaves_the_old_file(self):
        files.write_text(self.path, "old")
        for broken in ("os.fsync", "pathlib.Path.replace"):
            with mock.patch(broken, side_effect=OSError), self.assertRaises(OSError):
                files.write_text(self.path, "new")
            self.assertEqual(self.path.read_text(), "old")


if __name__ == "__main__":
    unittest.main()
