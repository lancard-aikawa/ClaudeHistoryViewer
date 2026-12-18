import json
import os
import sys
import tempfile
import time
import unittest
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from claudehistory.reader import ClaudeDataReader  # noqa: E402
from claudehistory.suggest import REPEAT_MIN, suggest  # noqa: E402

PROJ = "C--work-demo"


def user(text, entrypoint="claude-vscode"):
    return {"type": "user", "uuid": str(uuid.uuid4()), "entrypoint": entrypoint, "cwd": "C:\\work\\demo",
            "timestamp": "2026-01-01T00:00:00Z", "message": {"role": "user", "content": text}}


def assistant(text, tool_file=None):
    content = [{"type": "text", "text": text}]
    if tool_file:
        content.append({"type": "tool_use", "name": "Edit", "input": {"file_path": tool_file}})
    return {"type": "assistant", "uuid": str(uuid.uuid4()), "timestamp": "2026-01-01T00:00:01Z",
            "message": {"role": "assistant", "content": content}}


class SuggestTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.claude = Path(self.tmp.name) / ".claude"
        self.dir = self.claude / "projects" / PROJ
        self.dir.mkdir(parents=True)
        self.reader = ClaudeDataReader(self.claude)

    def tearDown(self):
        self.tmp.cleanup()

    def session(self, lines, age_sec=3600) -> str:
        sid = str(uuid.uuid4())
        p = self.dir / f"{sid}.jsonl"
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            for o in lines:
                f.write(json.dumps(o, ensure_ascii=False) + "\n")
        t = time.time() - age_sec
        os.utime(p, (t, t))
        return sid

    def reasons(self, meta=None) -> dict:
        return {r["session_id"]: r["reasons"] for r in suggest(self.reader, meta or {})}

    def test_reasons(self):
        auto = self.session([user("Review this change", "sdk-py"), assistant("ok")])
        repeats = [self.session([user("[プロジェクト] sample [直前の作] なし [今回の Moment] 時刻: 2026-05-30 " + str(i)), assistant("歌")])
                   for i in range(REPEAT_MIN)]
        empty = self.session([user("<command-name>/clear</command-name>")])
        short = self.session([user("ollama と llama.cpp の違いは"), assistant("答え")])
        worked = self.session([user("直して"), assistant("直した", "C:\\work\\demo\\a.py")])
        talk = self.session([user("相談"), assistant("答え"), user("続き"), assistant("答え")])
        # 同じ書き出しでも、人が続きをやり取りしたものはくり返しにしない
        human = self.session([user("[プロジェクト] sample [直前の作] なし [今回の Moment] 時刻: 2026-05-30 x"), assistant("a"),
                              user("ここを直して"), assistant("b")])
        r = self.reasons()
        self.assertEqual(r[auto], ["auto"])
        for sid in repeats:
            self.assertEqual(r[sid], ["repeat"])
        self.assertEqual(r[empty], ["empty"])
        self.assertEqual(r[short], ["short"])
        for sid in (worked, talk, human):
            self.assertNotIn(sid, r)

    def test_keeps_marked_and_active(self):
        starred = self.session([user("q", "sdk-py")])
        memo_msg = self.session([user("q", "sdk-py")])
        active = self.session([user("q", "sdk-py")], age_sec=10)
        meta = {"sessions": {f"{PROJ}/{starred}": {"starred": True}},
                "messages": {"u": {"memo": "大事", "project_id": PROJ, "session_id": memo_msg}}}
        self.assertEqual(self.reasons(meta), {})
        self.assertNotIn(active, self.reasons())


if __name__ == "__main__":
    unittest.main()
