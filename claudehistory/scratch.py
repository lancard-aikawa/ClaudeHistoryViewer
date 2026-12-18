"""Claude Code の scratchpad の掃除

Claude Code はセッションごとに一時フォルダ（%TEMP%\\claude の下）を作り、途中の画像やスクリプトを置く。
これは自分では消されず、2026-12-17 の時点で 9 月のものまで 132 MB 残っていた。
中のどれも keep_days 日書かれていないものを消す。

消すのは次の形のフォルダだけ。ほかのもの（bash-edit-diff・bundled-skills など Claude Code 自身が使うもの）には触れない。

- <root>/s/<数字>/                      scratchpad だけを持つ
- <root>/<16 桁の 16 進>/<セッション ID>/   scratchpad・images・tasks（裏のコマンドの出力）を持つ。
                                         セッションの JSONL が keep_days 日以内に書かれていれば、使っている途中とみなして残す
"""
import os
import re
import shutil
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path

from .trash import _long

_DIGITS = re.compile(r"^\d+$")
_HEX16 = re.compile(r"^[0-9a-f]{16}$")
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

INTERVAL_SEC = 60 * 60

# 設定画面に出す、最後の掃除の結果
STATUS: dict = {"root": None, "last_run": None, "summary": "", "removed": 0, "freed": 0, "kept": 0, "errors": []}
_wake = threading.Event()


def default_root() -> Path:
    return Path(tempfile.gettempdir()) / "claude"


def _units(root: Path) -> list:
    """[(フォルダ, セッション ID または None)]"""
    out = []
    try:
        children = list(os.scandir(root))
    except OSError:
        return out
    for c in children:
        if not c.is_dir(follow_symlinks=False):
            continue
        if c.name == "s":
            try:
                out += [(Path(d.path), None) for d in os.scandir(c.path)
                        if _DIGITS.match(d.name) and d.is_dir(follow_symlinks=False)]
            except OSError:
                pass
        elif _HEX16.match(c.name):
            try:
                out += [(Path(d.path), d.name) for d in os.scandir(c.path)
                        if _UUID.match(d.name) and d.is_dir(follow_symlinks=False)]
            except OSError:
                pass
    return out


def _newest_and_size(folder: Path) -> tuple[float, int]:
    """中のファイルとフォルダの更新時刻のうち一番新しいもの、と合計の大きさ"""
    lp = _long(folder)
    newest = os.stat(lp).st_mtime
    size = 0
    for dirpath, dirs, names in os.walk(lp):
        for is_file, group in ((False, dirs), (True, names)):
            for n in group:
                try:
                    st = os.stat(os.path.join(dirpath, n), follow_symlinks=False)
                except OSError:
                    continue
                newest = max(newest, st.st_mtime)
                if is_file:
                    size += st.st_size
    return newest, size


def _session_recent(projects_dir: Path, session_id: str, since: float) -> bool:
    try:
        for d in os.scandir(projects_dir):
            p = os.path.join(d.path, session_id + ".jsonl")
            if os.path.isfile(p) and os.path.getmtime(p) >= since:
                return True
    except OSError:
        pass
    return False


def clean(root: Path, keep_days: int, projects_dir: Path | None = None, now: float | None = None) -> dict:
    """keep_days 日より前から書かれていない scratchpad を消す。{"removed", "freed", "kept", "errors"}"""
    now = time.time() if now is None else now
    since = now - keep_days * 86400
    removed = freed = kept = 0
    errors = []
    for folder, sid in _units(root):
        try:
            newest, size = _newest_and_size(folder)
        except OSError:
            continue
        if newest >= since or (sid and projects_dir and _session_recent(projects_dir, sid, since)):
            kept += 1
            continue
        shutil.rmtree(_long(folder), ignore_errors=True)
        if os.path.exists(_long(folder)):
            # 開いているファイルがあった（消せた分だけ数える）
            try:
                size -= _newest_and_size(folder)[1]
            except OSError:
                pass
            errors.append(f"{folder}: 消せないファイルがありました")
        else:
            removed += 1
        freed += max(0, size)
    # 中身が無くなった <16 進> のフォルダも消す（rmdir は空のときだけ消える）
    try:
        for c in os.scandir(root):
            if _HEX16.match(c.name) and c.is_dir(follow_symlinks=False):
                try:
                    os.rmdir(c.path)
                except OSError:
                    pass
    except OSError:
        pass
    return {"removed": removed, "freed": freed, "kept": kept, "errors": errors}


def _fmt_size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n} B"


def run_once(cfg: dict, projects_dir: Path) -> None:
    root = Path(cfg["scratch_dir"]).expanduser() if cfg.get("scratch_dir") else default_root()
    STATUS["root"] = str(root)
    days = cfg.get("scratch_keep_days", 0)
    if days <= 0:
        STATUS["summary"] = "消さない設定です"
    elif not root.is_dir():
        STATUS["summary"] = "フォルダがありません"
    else:
        r = clean(root, days, projects_dir)
        STATUS.update(r)
        STATUS["summary"] = (f"{r['removed']} 個を消して {_fmt_size(r['freed'])} 空けました"
                             if r["removed"] else "消すものはありませんでした") + f"（残り {r['kept']} 個）"
    STATUS["last_run"] = datetime.now().astimezone().isoformat(timespec="seconds")


def wake() -> None:
    """設定を変えたときに、次の回を待たずに掃除する"""
    _wake.set()


def start_thread(cfg: dict, projects_dir: Path) -> None:
    """起動直後と 1 時間ごとに掃除するデーモンスレッド。cfg は設定画面で変えると書き換わるので、毎回読む"""
    def _loop():
        while True:
            try:
                run_once(cfg, projects_dir)
            except Exception as e:  # スレッドが止まると黙って掃除が途切れるので、記録して続ける
                STATUS["summary"] = f"失敗しました: {e}"
                STATUS["last_run"] = datetime.now().astimezone().isoformat(timespec="seconds")
            _wake.wait(INTERVAL_SEC)
            _wake.clear()

    threading.Thread(target=_loop, daemon=True, name="scratch-clean").start()
