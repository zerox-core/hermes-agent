from datetime import UTC, datetime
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

    def fixture(self, event="task_complete", text="已整理草稿。", cwd=None, age=5):
        now = int(time.time())
        events = self.root / "sessions"
        events.mkdir(exist_ok=True)
        log = events / "rollout-2026-session1.jsonl"
        def record(kind, payload):
            stamp = datetime.fromtimestamp(now - age, UTC).isoformat()
            return json.dumps({"type": kind, "timestamp": stamp, "payload": payload}) + "\n"
        log.write_text(
            record("session_meta", {"id": "session1", "cwd": str(cwd or self.repo)}) +
            record("event_msg", {"type": "task_complete", "last_agent_message": "OLD_RESULT"}) +
            record("event_msg", {"type": "user_message", "message": "PRIVATE_REQUEST"}) +
            record("event_msg", {"type": event, "last_agent_message": text}),
            encoding="utf8")
        con = sqlite3.connect(self.db)
        con.execute("create table threads(id text, cwd text, archived integer, updated_at integer, rollout_path text)")
        con.execute("insert into threads values(?,?,0,?,?)", ("session1", str(self.repo), now, str(log)))
        con.commit()
        con.close()
        return log

    def test_metadata_only_never_reads_session_file(self):
        self.fixture()
        with patch.object(digest, "task_report", side_effect=AssertionError):
            self.assertEqual(digest.report(self.repo, 24, self.db)["codex"]["sessions"], 1)

    def test_reads_only_current_report(self):
        self.fixture(text="**完成**。请确认发布。\npassword: PRIVATE\nhttps://example.invalid")
        data = digest.report(self.repo, 24, self.db, True)["codex"]
        self.assertEqual(data["reports"][0]["text"], "完成。请确认发布。")
        self.assertEqual(data["unavailable"], 0)

    def test_new_turn_supersedes_old_answer(self):
        self.fixture("task_started")
        row = digest.report(self.repo, 24, self.db, True)["codex"]["reports"][0]
        self.assertEqual((row["state"], row["text"]), ("open", ""))

    @unittest.skipUnless(sys.platform == "win32", "Windows long paths")
    def test_windows_index_prefix(self):
        log = self.fixture()
        result = digest.task_report(self.repo, self.root, "session1", "\\\\?\\" + str(log), 0, int(time.time()))
        self.assertEqual(result["state"], "report")

    def test_interruption(self):
        self.fixture("turn_aborted")
        row = digest.report(self.repo, 24, self.db, True)["codex"]["reports"][0]
        self.assertEqual((row["state"], row["text"]), ("interrupted", ""))

    def test_torn_record_does_not_resurface_answer(self):
        log = self.fixture()
        with log.open("ab") as stream:
            stream.write(b'{"type":"event_msg","payload":')
        self.assertEqual(digest.report(self.repo, 24, self.db, True)["codex"]["unavailable"], 1)

    def test_wrong_project_ignored(self):
        self.fixture(cwd=self.root)
        self.assertEqual(digest.report(self.repo, 24, self.db, True)["codex"]["unavailable"], 1)

    def test_session_path_outside_sessions_is_rejected(self):
        log = self.fixture()
        outside = self.root / log.name
        log.rename(outside)
        with self.assertRaises(ValueError):
            digest.task_report(self.repo, self.root, "session1", str(outside), 0, int(time.time()))

    def test_today_excludes_yesterday_even_if_updated(self):
        with patch.object(digest.time, "time", return_value=datetime(2026, 12, 13, 1).timestamp()):
            self.fixture(age=7200)
            self.assertEqual(digest.report(self.repo, 0, self.db, True)["codex"]["reports"], [])
            self.assertEqual(len(digest.report(self.repo, 24, self.db, True)["codex"]["reports"]), 1)

    def test_external_storage_skipped(self):
        (self.repo / ".git").write_text("gitdir: ../other")
        with patch.object(digest, "git", side_effect=AssertionError):
            self.assertIsNone(digest.report(self.repo, 24)["git"])


if __name__ == "__main__":
    unittest.main()
