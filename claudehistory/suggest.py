"""捨ててよさそうなセッションの候補

2026-12-17 の実データ（607 セッション）で数えて決めた理由。強いものから順に並べる。

- auto:   他のツールが Claude Code を SDK から動かした回（entrypoint が sdk-py / sdk-cli）。307 件あり、
          結果は呼んだ側のツールが受け取っているので、会話として読み返すことはまず無い
- repeat: 人の発言が 1 つだけで、同じ書き出しのそういうセッションが REPEAT_MIN 件以上ある
          （決まった文面を流し込んで何度も走らせた回。entrypoint が claude-vscode でも中身は自動のものがあった）。
          発言が 2 つ以上なら人が続きをやり取りしているので外す（LockWatch の報告書のパスを貼って直した回などが入った）
- empty:  人の発言が無いか、/clear などのコマンドだけ
- short:  1 往復だけで、ファイルに一度も触れていない

作業フォルダが無くなったものは理由にしない。実データの 20 件はリポジトリの名前を変えたあとの本物の作業だった。

スター・メモ・タグを付けたセッション（そういうメッセージを含むものも）と、5 分以内に書かれたセッション（使っている途中かもしれない）は出さない。
"""
import json
import re
import time
from pathlib import Path

from .reader import _strip_user_noise
from .trash import ACTIVE_SEC

REPEAT_MIN = 5
REPEAT_PREFIX = 40

REASONS = {
    "auto": "自動実行",
    "repeat": "同じ依頼のくり返し",
    "empty": "発言なし",
    "short": "1 往復だけ",
}
ORDER = list(REASONS)

_COMMAND_ONLY = re.compile(r"^/\S+$")
_SPACES = re.compile(r"\s+")


def _read_origin(path: Path) -> str:
    """セッションを始めたもの（entrypoint: claude-vscode / cli / sdk-py など）。先頭から探し、見つかれば読むのをやめる"""
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for i, line in enumerate(f):
                if i >= 200:
                    break
                if '"entrypoint"' not in line:
                    continue
                try:
                    obj = json.loads(line)
                except ValueError:
                    continue
                if isinstance(obj, dict) and obj.get("entrypoint"):
                    return str(obj["entrypoint"])
    except OSError:
        pass
    return ""


def _human_texts(entries: list) -> list:
    return [_strip_user_noise(e[3]) for e in entries if e[0] == "user"]


def _kept_by_meta(m: dict) -> bool:
    return bool(m.get("starred") or (m.get("memo") or "").strip() or m.get("tags"))


def suggest(reader, all_meta: dict, now: float | None = None) -> list:
    now = time.time() if now is None else now
    sess_meta = all_meta.get("sessions", {})
    # スターやメモを付けたメッセージがあるセッションも残す
    kept_by_msg = {f"{m.get('project_id')}/{m.get('session_id')}" for m in all_meta.get("messages", {}).values()
                   if isinstance(m, dict) and _kept_by_meta(m)}
    dir_map = reader._dir_map()
    rows = []
    for dirs in dir_map.values():
        pid = dirs[0][1].name
        for sid, (f, archived) in reader._session_files(pid, dir_map).items():
            key = f"{pid}/{sid}"
            if _kept_by_meta(sess_meta.get(key, {})) or key in kept_by_msg:
                continue
            try:
                st = f.stat()
            except OSError:
                continue
            if not archived and now - st.st_mtime < ACTIVE_SEC:
                continue
            entries = reader._index.entries(f)
            texts = [t for t in _human_texts(entries) if t]
            rows.append({
                "project_id": pid, "session_id": sid, "path": f, "archived": archived, "size": st.st_size,
                "origin": reader._cache.get("origin", f, _read_origin) or "",
                "texts": texts,
                "touched": any(e[4] for e in entries),
            })

    def prefix(t: str) -> str:
        return _SPACES.sub(" ", t).strip()[:REPEAT_PREFIX]

    # 発言が 1 つだけのセッションの、書き出しごとの数
    counts: dict = {}
    for r in rows:
        if len(r["texts"]) == 1:
            k = prefix(r["texts"][0])
            counts[k] = counts.get(k, 0) + 1

    out = []
    for r in rows:
        reasons = []
        repeat = counts.get(prefix(r["texts"][0]), 0) if len(r["texts"]) == 1 else 0
        if r["origin"].startswith("sdk"):
            reasons.append("auto")
        if repeat >= REPEAT_MIN:
            reasons.append("repeat")
        if not r["texts"] or all(_COMMAND_ONLY.match(t) for t in r["texts"]):
            reasons.append("empty")
        if len(r["texts"]) == 1 and not r["touched"] and not reasons:
            reasons.append("short")
        if not reasons:
            continue
        title, timestamp, count = reader._session_meta(r["path"])
        first = _SPACES.sub(" ", r["texts"][0]).strip() if r["texts"] else ""
        out.append({
            "project_id": r["project_id"], "session_id": r["session_id"], "title": title,
            "timestamp": timestamp, "message_count": count, "size": r["size"], "archived": r["archived"],
            "first": first[:120], "reasons": reasons, "repeat_count": repeat,
        })
    out.sort(key=lambda x: (ORDER.index(x["reasons"][0]), -x["size"]))
    reader.save_cache()
    return out
