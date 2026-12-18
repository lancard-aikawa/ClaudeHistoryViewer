import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from claudehistory import scratch  # noqa: E402

SID = "11111111-2222-3333-4444-555555555555"
DAY = 86400


def touch_tree(folder: Path, age_sec: float) -> None:
    """folder とその中のすべての更新時刻を age_sec 秒前にする"""
    t = time.time() - age_sec
    for dirpath, dirs, names in os.walk(folder):
        for n in dirs + names:
            os.utime(os.path.join(dirpath, n), (t, t))
    os.utime(folder, (t, t))


def make(folder: Path, age_days: float, name: str = "a.png") -> Path:
    (folder / "scratchpad").mkdir(parents=True)
    (folder / "scratchpad" / name).write_bytes(b"x" * 100)
    touch_tree(folder, age_days * DAY)
    return folder


class ScratchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "claude"
        self.projects = Path(self.tmp.name) / "projects"
        self.projects.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def test_removes_only_old_scratch_folders(self):
        old_s = make(self.root / "s" / "123456789012", 5)
        new_s = make(self.root / "s" / "999999999999", 1)
        old_u = make(self.root / "0123456789abcdef" / SID, 5)
        # Claude Code 自身が使うもの・形の違うものには触れない
        other = make(self.root / "bash-edit-diff" / "x", 30)
        odd = make(self.root / "s" / "not-digits", 30)

        r = scratch.clean(self.root, 3, self.projects)
        self.assertEqual(r["removed"], 2)
        self.assertEqual(r["freed"], 200)
        self.assertFalse(old_s.exists())
        self.assertFalse(old_u.exists())
        self.assertFalse(old_u.parent.exists())  # 空になった <16 進> も消える
        for kept in (new_s, other, odd):
            self.assertTrue(kept.exists(), kept)

    def test_newest_file_inside_counts(self):
        f = make(self.root / "s" / "123456789012", 5)
        # 中の 1 つだけが新しい（scratchpad に足したばかり）
        (f / "scratchpad" / "new.txt").write_text("n", encoding="utf-8")
        os.utime(f, (time.time() - 5 * DAY,) * 2)
        os.utime(f / "scratchpad", (time.time() - 5 * DAY,) * 2)
        self.assertEqual(scratch.clean(self.root, 3, self.projects)["removed"], 0)
        self.assertTrue(f.exists())

    def test_keeps_folder_of_session_still_written(self):
        f = make(self.root / "0123456789abcdef" / SID, 5)
        jsonl = self.projects / "C--work-demo" / f"{SID}.jsonl"
        jsonl.parent.mkdir()
        jsonl.write_text("{}\n", encoding="utf-8")  # いま書かれている
        self.assertEqual(scratch.clean(self.root, 3, self.projects)["removed"], 0)
        self.assertTrue(f.exists())

    def test_zero_days_disables(self):
        make(self.root / "s" / "123456789012", 50)
        scratch.run_once({"scratch_keep_days": 0, "scratch_dir": str(self.root)}, self.projects)
        self.assertTrue((self.root / "s" / "123456789012").exists())
        self.assertEqual(scratch.STATUS["summary"], "消さない設定です")


if __name__ == "__main__":
    unittest.main()
