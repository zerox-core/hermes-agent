import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import workspace_digest as digest


class DigestTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        self.repo = self.root / "fixture"
        self.repo.mkdir()
        self.db = self.root / "state_5.sqlite"

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=fixture",
                        "-c", "user.email=fixture@example.invalid", *args],
                       capture_output=True, check=True)

    def test_counts_only_metadata(self):
        self.git("init", "-b", "main")
        self.assertIsNone(digest.report(self.repo, 24)["git"]["last"])
        path = self.repo / "unpublished.txt"
        path.write_text("PRIVATE")
        self.git("add", ".")
        self.git("commit", "-m", "private subject")
        path.write_text("PRIVATE modified")
        (self.repo / "staged").write_text("new")
        self.git("add", "staged")
        result = digest.report(self.repo, 24)
        self.assertEqual(result["git"]["modified"], 1)
        self.assertEqual(result["git"]["staged"], 1)
        self.assertEqual(result["git"]["recent"], 1)
        self.assertNotIn("private", json.dumps(result).lower())

    def test_codex_exact_path_and_period(self):
        now = int(time.time())
        con = sqlite3.connect(self.db)
        con.execute("create table threads(cwd text, archived integer, updated_at integer)")
        con.executemany("insert into threads values (?,?,?)", [
            (str(self.repo), 0, now), (str(self.repo), 1, now),
            (str(self.repo), 0, now - 90000), (str(self.repo / "other"), 0, now),
            (str(self.root / "other" / "fixture"), 0, now)])
        con.commit()
        con.close()
        self.assertEqual(digest.report(self.repo, 24, self.db)["codex"]["sessions"], 1)
        self.assertEqual(digest.report(self.repo, 168, self.db)["codex"]["sessions"], 2)

    def test_does_not_open_index_by_default(self):
        with patch.object(digest.sqlite3, "connect", side_effect=AssertionError):
            self.assertIsNone(digest.report(self.repo, 24)["codex"])
        self.assertIsNone(digest.report(self.repo, 24, self.db)["codex"])
        self.assertFalse(self.db.exists())

    def test_external_storage_skipped(self):
        (self.repo / ".git").write_text("gitdir: ../other")
        with patch.object(digest, "git", side_effect=AssertionError):
            self.assertIsNone(digest.report(self.repo, 24)["git"])


if __name__ == "__main__":
    unittest.main()
