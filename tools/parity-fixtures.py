"""Writes hooks/parity.fixtures.ts from the claude-code-statusline command's own output.

Each case is one status line payload for the command, the session list entry it
reads, and the Snapshot the mod holds for the same session. The script runs the
command on the payload, splits its two rows into runs of text and SGR codes, and
writes them as the expected rows of hooks/parity.test.ts.

Usage: python -I tools/parity-fixtures.py <path to the statusline command> <scratch folder>

The scratch folder must be new, empty, or one this script made before, and must
not be inside a git repository. The script writes there and to the repository's
hooks/parity.fixtures.ts only: the command's git cache goes to the scratch
folder too. Before it writes the fixtures, it checks that they hold no local
path and no user name.
"""

import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import NoReturn

HERE = Path(__file__).resolve().parent.parent
OUT = HERE / "hooks" / "parity.fixtures.ts"
MARKER = ".parity-fixtures-scratch"
SGR = re.compile(r"\x1b\[([0-9;]*)m")
# The mod's snapshots use this fixed time, so the fixtures change only when the
# command's output does. The command runs on the real clock, with the same offsets.
BASE_S = int(datetime(2026, 12, 11, 16, 0, tzinfo=timezone.utc).timestamp())
TIMEOUT_S = 15
# Every reset time has 30 seconds to spare, so a run must end well inside that.
MAX_RUN_S = 25


def fail(message: str) -> NoReturn:
    sys.exit(f"parity-fixtures: {message}; nothing written")


def make_writable(func, path, _exc) -> None:
    os.chmod(path, stat.S_IWRITE)
    func(path)


def scratch_folder(path: str) -> Path:
    """The scratch folder, cleared of an earlier run. Refuses one inside a git repository or holding other files."""
    scratch = Path(path).resolve()
    for folder in (scratch, *scratch.parents):
        if (folder / ".git").exists():
            fail(f"{folder} is a git repository; the command would read it, so pick a scratch folder outside every repository")
    if scratch.exists() and any(scratch.iterdir()) and not (scratch / MARKER).exists():
        fail(f"{scratch} holds files this script did not make; give a new or empty folder")
    scratch.mkdir(parents=True, exist_ok=True)
    (scratch / MARKER).write_text("made by tools/parity-fixtures.py\n", encoding="utf-8")
    for name in ("work", "cfg", "home", "tmp", "gitconfig"):
        target = scratch / name
        if target.is_dir():
            shutil.rmtree(target, onexc=make_writable)
        elif target.exists():
            target.unlink()
    return scratch


def command_env(scratch: Path) -> dict:
    """The environment for git and the command: no git setting of the user's, no folder outside the scratch folder."""
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.pop("NO_COLOR", None)
    tmp = str(scratch / "tmp")
    env.update(
        {
            "COLORTERM": "truecolor",
            "CLAUDE_CONFIG_DIR": str(scratch / "cfg"),
            "USERPROFILE": str(scratch / "home"),
            "HOME": str(scratch / "home"),
            "TMP": tmp,
            "TEMP": tmp,
            "TMPDIR": tmp,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": str(scratch / "gitconfig"),
            "GIT_CEILING_DIRECTORIES": str(scratch / "work"),
        }
    )
    return env


def git(cwd: Path, env: dict, *args: str) -> None:
    subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, env=env, stdin=subprocess.DEVNULL, timeout=TIMEOUT_S)


def prepare(scratch: Path, env: dict) -> dict:
    """A git repo on main with one changed tracked file and one untracked file, and a folder outside git."""
    repo = scratch / "work" / "demo-repo"
    plain = scratch / "work" / "plain-folder"
    for folder in (repo / "src", plain, scratch / "cfg" / "sessions", scratch / "home", scratch / "tmp"):
        folder.mkdir(parents=True)
    (scratch / "gitconfig").write_text("", encoding="utf-8")
    git(repo, env, "init", "-q", "-b", "main")
    git(repo, env, "config", "user.name", "fixture")
    git(repo, env, "config", "user.email", "fixture@example.com")
    (repo / "notes.txt").write_text("one\ntwo\n", encoding="utf-8")
    git(repo, env, "add", "notes.txt")
    git(repo, env, "commit", "-q", "-m", "init")
    (repo / "notes.txt").write_text("one\n2\n", encoding="utf-8")
    (repo / "extra.txt").write_text("untracked\n", encoding="utf-8")
    return {"repo": repo, "plain": plain, "cfg": scratch / "cfg"}


FOREGROUND = re.compile(r"3[0-7]|9[0-7]")


def apply_sgr(state: dict, params: str, name: str) -> None:
    """Applies one SGR sequence to the bold and foreground state. A code the mod never draws fails the run."""
    codes = params.split(";") if params else ["0"]
    i = 0
    while i < len(codes):
        code = codes[i]
        if code in ("", "0"):
            state.update(bold=False, fg="")
        elif code == "1":
            state["bold"] = True
        elif code == "22":
            state["bold"] = False
        elif code == "39":
            state["fg"] = ""
        elif FOREGROUND.fullmatch(code):
            state["fg"] = code
        elif code == "38" and codes[i + 1 : i + 2] == ["2"] and len(codes) >= i + 5:
            state["fg"] = ";".join(codes[i : i + 5])
            i += 4
        elif code == "38" and codes[i + 1 : i + 2] == ["5"] and len(codes) >= i + 3:
            state["fg"] = ";".join(codes[i : i + 3])
            i += 2
        else:
            fail(f"{name}: SGR code {code!r} is not one the parity test compares")
        i += 1


def runs(row: str, name: str) -> list:
    """The row as [text, sgr] runs, sgr written as the mod writes it ('1;31', '36', '38;2;r;g;b'; '' is the default color)."""
    out: list = []
    state = {"bold": False, "fg": ""}
    pos = 0
    for m in SGR.finditer(row):
        if m.start() > pos:
            add(out, row[pos : m.start()], sgr_of(state))
        apply_sgr(state, m.group(1), name)
        pos = m.end()
    if pos < len(row):
        add(out, row[pos:], sgr_of(state))
    return out


def sgr_of(state: dict) -> str:
    return ";".join(part for part in ("1" if state["bold"] else "", state["fg"]) if part)


def add(out: list, text: str, sgr: str) -> None:
    if out and out[-1][1] == sgr:
        out[-1][0] += text
    else:
        out.append([text, sgr])


def iso(seconds: int) -> str:
    return datetime.fromtimestamp(seconds, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def cases(p: dict, now_s: int) -> list:
    """Each case: the payload on the real clock, the snapshot on BASE_S, the same offsets in both."""
    repo, plain = str(p["repo"]), str(p["plain"])
    week_a = 5 * 3600 + 2 * 60 + 30
    five_b = 2 * 3600 + 5 * 60 + 30
    seven_b = 6 * 86_400 + 23 * 3600 + 30
    five_e = -60
    seven_e = 3600 + 30
    return [
        {
            "name": "a session at 80 % of a 1M window, on a changed branch, with Remote Control",
            "args": [],
            "sessionId": "fx-a",
            "registry": {"sessionId": "fx-a", "name": "demo-session", "bridgeSessionId": "session_01DEMO", "updatedAt": 2},
            "payload": {
                "session_id": "fx-a",
                "model": {"id": "claude-opus-5-5", "display_name": "Opus 5.5"},
                "effort": {"level": "max"},
                "thinking": {"enabled": True},
                "fast_mode": False,
                "context_window": {
                    "used_percentage": 80,
                    "context_window_size": 1_000_000,
                    "current_usage": {"input_tokens": 10, "output_tokens": 500, "cache_creation_input_tokens": 2_000, "cache_read_input_tokens": 318_000},
                },
                "exceeds_200k_tokens": True,
                "cost": {"total_cost_usd": 3.24, "total_duration_ms": 283_000, "total_lines_added": 2, "total_lines_removed": 2},
                "workspace": {"current_dir": repo, "project_dir": repo},
                "rate_limits": {"seven_day": {"used_percentage": 85, "resets_at": now_s + week_a}},
            },
            "snapshot": {
                "model": "claude-opus-5-5", "effort": "max", "tokens": 320_000, "window": 1_000_000,
                "costUsd": 3.24, "limits": [{"kind": "seven_day", "percentUsed": 85, "resetsAt": iso(BASE_S + week_a)}],
                "branch": "main", "isDirty": True, "linesAdded": 2, "linesRemoved": 2,
                "cwd": "D:\\work\\demo-repo", "projectDir": "D:\\work\\demo-repo", "dirRoot": "D:\\work\\demo-repo",
                "durationMs": 283_000,
            },
            "hidden": [],
        },
        {
            "name": "a 200k window past 90 %, both limits, an agent, outside git",
            "args": [],
            "sessionId": "fx-b",
            "registry": None,
            "payload": {
                "session_id": "fx-b",
                "model": {"id": "claude-sonnet-5-5", "display_name": "Sonnet 5.5"},
                "effort": {"level": "high"},
                "thinking": {"enabled": False},
                "context_window": {
                    "used_percentage": 93,
                    "context_window_size": 200_000,
                    "current_usage": {"input_tokens": 5_000, "output_tokens": 100, "cache_creation_input_tokens": 1_000, "cache_read_input_tokens": 5_000},
                },
                "exceeds_200k_tokens": False,
                "cost": {"total_cost_usd": 12.5, "total_duration_ms": 3_599_000, "total_lines_added": 0, "total_lines_removed": 0},
                "workspace": {"current_dir": plain, "project_dir": plain},
                "agent": {"name": "reviewer"},
                "rate_limits": {
                    "five_hour": {"used_percentage": 12, "resets_at": now_s + five_b},
                    "seven_day": {"used_percentage": 30, "resets_at": now_s + seven_b},
                },
            },
            "snapshot": {
                "model": "claude-sonnet-5-5", "effort": "high", "tokens": 186_000, "window": 200_000,
                "costUsd": 12.5,
                "limits": [
                    {"kind": "seven_day", "percentUsed": 30, "resetsAt": iso(BASE_S + seven_b)},
                    {"kind": "five_hour", "percentUsed": 12, "resetsAt": iso(BASE_S + five_b)},
                ],
                "branch": None, "isDirty": False, "cwd": "D:\\work\\plain-folder", "projectDir": "D:\\work\\plain-folder",
                "dirRoot": None, "agent": "reviewer", "durationMs": 3_599_000,
            },
            "hidden": [],
        },
        {
            "name": "a fresh session in a subfolder of a Claude Code worktree",
            "args": [],
            "sessionId": "fx-c",
            "registry": {"sessionId": "fx-c", "name": "quiet-session", "updatedAt": 1},
            "payload": {
                "session_id": "fx-c",
                "model": {"id": "claude-haiku-5-5", "display_name": "Haiku 5.5"},
                "effort": {"level": "low"},
                "thinking": {"enabled": True},
                "context_window": {"used_percentage": 0, "context_window_size": 200_000},
                "cost": {"total_cost_usd": 0, "total_duration_ms": 0},
                "workspace": {"current_dir": str(Path(repo) / "src"), "project_dir": repo},
                "worktree": {"name": "feat-x", "branch": "feat-x", "path": repo},
            },
            "snapshot": {
                "model": "claude-haiku-5-5", "effort": "low", "tokens": 0, "window": 200_000, "costUsd": 0,
                "branch": "main", "isDirty": True, "cwd": "D:\\work\\demo-repo\\src", "projectDir": "D:\\work\\demo-repo",
                "dirRoot": "D:\\work\\demo-repo", "worktree": "feat-x", "durationMs": 0,
            },
            "hidden": [],
        },
        {
            "name": "the first case with cost, cache, effort, lines and bridge hidden",
            "args": ["--hide", "cost,cache,effort,lines,bridge"],
            "same_as": 0,
            "hidden": ["cost", "cache", "effort", "lines", "bridge"],
        },
        {
            "name": "the first case with the model and the bar hidden",
            "args": ["--hide", "model,bar"],
            "same_as": 0,
            "hidden": ["model", "bar"],
        },
        {
            "name": "edges: a full window, an exact cost tie, a passed reset, an even pace, a name to clean, a bad bridge id",
            "args": [],
            "sessionId": "fx-e",
            "registry": {"sessionId": "fx-e", "name": "  edge\tname\u200b ", "bridgeSessionId": "bad id!", "updatedAt": 3},
            "payload": {
                "session_id": "fx-e",
                "model": {"id": "claude-fable-5-2", "display_name": "Fable 5.2"},
                "effort": {"level": "xhigh"},
                "thinking": {"enabled": True},
                "context_window": {
                    "used_percentage": 100,
                    "context_window_size": 1_000_000,
                    "current_usage": {"input_tokens": 400_000, "output_tokens": 1, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0},
                },
                "exceeds_200k_tokens": True,
                "cost": {"total_cost_usd": 0.125, "total_duration_ms": 61_000},
                "workspace": {"current_dir": plain, "project_dir": plain},
                "rate_limits": {
                    "five_hour": {"used_percentage": 99.6, "resets_at": now_s + five_e},
                    "seven_day": {"used_percentage": 100, "resets_at": now_s + seven_e},
                },
            },
            "snapshot": {
                "model": "claude-fable-5-2", "effort": "xhigh", "tokens": 400_000, "window": 1_000_000,
                "costUsd": 0.125,
                "limits": [
                    {"kind": "five_hour", "percentUsed": 99.6, "resetsAt": iso(BASE_S + five_e)},
                    {"kind": "seven_day", "percentUsed": 100, "resetsAt": iso(BASE_S + seven_e)},
                ],
                "cwd": "D:\\work\\plain-folder", "projectDir": "D:\\work\\plain-folder", "dirRoot": None,
                "durationMs": 61_000,
            },
            "hidden": [],
        },
        {
            "name": "a model chosen with [1m], named as Claude Code names it",
            "args": [],
            "sessionId": "fx-g",
            "registry": None,
            "payload": {
                "session_id": "fx-g",
                "model": {"id": "claude-opus-4-8[1m]", "display_name": "Opus 4.8 (1M context)"},
                "effort": {"level": "medium"},
                "thinking": {"enabled": True},
                "context_window": {
                    "used_percentage": 12,
                    "context_window_size": 1_000_000,
                    "current_usage": {"input_tokens": 2_000, "output_tokens": 50, "cache_creation_input_tokens": 6_000, "cache_read_input_tokens": 40_000},
                },
                "cost": {"total_cost_usd": 0.5, "total_duration_ms": 9_000},
                "workspace": {"current_dir": plain, "project_dir": plain},
            },
            "snapshot": {
                "model": "claude-opus-4-8[1m]", "effort": "medium", "tokens": 48_000, "window": 1_000_000, "costUsd": 0.5,
                "cwd": "D:\\work\\plain-folder", "projectDir": "D:\\work\\plain-folder", "dirRoot": None, "durationMs": 9_000,
            },
            "hidden": [],
        },
    ]


def two_rows(name: str, done: subprocess.CompletedProcess) -> list:
    """The command's two rows as runs, or a failure: a bad exit, anything on stderr, a row missing or an escape left over."""
    if done.returncode != 0:
        fail(f"{name}: the command exited with {done.returncode}")
    if done.stderr.strip():
        fail(f"{name}: the command wrote to stderr: {done.stderr.strip()[:200]}")
    lines = done.stdout.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    if len(lines) != 2 or not all(lines):
        fail(f"{name}: expected two rows, got {len(lines)}")
    rows = [runs(line, name) for line in lines]
    if any("\x1b" in text for row in rows for text, _ in row):
        fail(f"{name}: an escape sequence other than a color is left in a row")
    return rows


def escape(char: str) -> str:
    n = ord(char)
    if n <= 0xFFFF:
        return f"\\u{n:04x}"
    n -= 0x10000
    return f"\\u{0xD800 + (n >> 10):04x}\\u{0xDC00 + (n & 0x3FF):04x}"


def literal(value) -> str:
    """JSON for the TypeScript file, with invisible characters written as escapes."""
    text = json.dumps(value, ensure_ascii=False)
    return "".join(escape(c) if unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp") else c for c in text)


def private_parts(scratch: Path) -> list:
    """Text the fixtures must not hold: the scratch and home folders, in every spelling, and the user name."""
    parts = ["AppData"]
    for folder in (str(scratch), str(Path.home())):
        parts += [folder, folder.replace("\\", "/"), folder.replace("\\", "\\\\")]
    user = os.environ.get("USERNAME") or os.environ.get("USER") or ""
    if len(user) >= 3:
        parts.append(user)
    return parts


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    command = sys.argv[1]
    scratch = scratch_folder(sys.argv[2])
    env = command_env(scratch)
    p = prepare(scratch, env)
    try:
        version_run = subprocess.run([command, "--version"], capture_output=True, text=True, encoding="utf-8", env=env, stdin=subprocess.DEVNULL, timeout=TIMEOUT_S)
        version = version_run.stdout.strip() if version_run.returncode == 0 else ""
    except subprocess.TimeoutExpired:
        version = ""

    now_s = int(time.time())
    all_cases = cases(p, now_s)
    for i, case in enumerate(all_cases):
        if "same_as" in case:
            base = all_cases[case["same_as"]]
            case.update({k: base[k] for k in ("sessionId", "registry", "payload", "snapshot")})
        elif case["registry"] is not None:
            (p["cfg"] / "sessions" / f"{i}.json").write_text(json.dumps(case["registry"]), encoding="utf-8")

    out = []
    for case in all_cases:
        try:
            done = subprocess.run(
                [command, *case["args"]],
                input=json.dumps(case["payload"]),
                capture_output=True,
                text=True,
                encoding="utf-8",
                env=env,
                cwd=str(scratch),
                timeout=TIMEOUT_S,
            )
        except subprocess.TimeoutExpired:
            fail(f"{case['name']}: the command took over {TIMEOUT_S} s")
        if time.time() - now_s > MAX_RUN_S:
            fail("the run took too long: the countdowns would no longer match")
        snap = dict(case["snapshot"])
        took = snap.pop("durationMs")
        payload = case["payload"]
        # What the command reads from the payload, the test's to derive: thinking as the payload has it,
        # the cache hit from the request usage through the mod's own hitRate.
        snap.update({"startedAt": (BASE_S * 1000) - took, "now": BASE_S * 1000, "thinking": bool(payload.get("thinking", {}).get("enabled", False))})
        out.append(
            {
                "name": case["name"],
                "hidden": case["hidden"],
                "sessionId": case["sessionId"],
                "registry": case["registry"],
                "usage": payload["context_window"].get("current_usage"),
                "snapshot": snap,
                "expected": two_rows(case["name"], done),
            }
        )

    text = (
        "// Generated by tools/parity-fixtures.py from the output of the claude-code-statusline\n"
        f"// command ({version or 'unknown version'}). Do not edit by hand: run the script again.\n\n"
        "import type { Snapshot } from '../types'\n\n"
        "export type ParityCase = {\n"
        "  name: string\n"
        "  hidden: string[]\n"
        "  sessionId: string\n"
        "  /** The session list entry the command read, or null when the list held none. */\n"
        "  registry: Record<string, unknown> | null\n"
        "  /** The request usage the command read its cache hit from, or null when the payload had none. */\n"
        "  usage: { input_tokens: number; output_tokens?: number; cache_creation_input_tokens: number; cache_read_input_tokens: number } | null\n"
        "  snapshot: Partial<Snapshot>\n"
        "  /** The command's two rows, as [text, sgr] runs ('' is the default color). */\n"
        "  expected: [string, string][][]\n"
        "}\n\n"
        "export const CASES: ParityCase[] = [\n" + ",\n".join("  " + literal(c) for c in out) + ",\n]\n"
    )
    lowered = text.lower()
    if any(part.lower() in lowered for part in private_parts(scratch)):
        fail("the fixtures would hold a local path or the user name")
    OUT.write_text(text, encoding="utf-8", newline="\n")
    for c in out:
        print(c["name"])
        for row in c["expected"]:
            print("    " + "".join(t for t, _ in row))
    print(f"wrote {OUT.relative_to(HERE)}")


if __name__ == "__main__":
    main()
