# statusline-mod

Claude Code runs a `statusLine` command only in the terminal. This mod draws the two rows of the claude-code-statusline command above the prompt in the desktop app and in VS Code. In the terminal it draws nothing, so your `statusLine` command keeps its place.

[繁體中文](README.zh-TW.md)

## Before and after

| Surface | Without the mod | With the mod |
| --- | --- | --- |
| Terminal | Your `statusLine` command's two rows | The same. The mod draws nothing here; `/statusline-mod` prints the rows it draws elsewhere |
| Desktop app (Code tab) | Nothing above the prompt | The two rows above the prompt |
| VS Code (Claude Code panel) | Nothing above the input | The two rows above the input, under VS Code's caption "From the statusline-mod plugin" |

Terminal, with or without the mod. Top: `/statusline-mod`. Bottom: the command's rows.

![Terminal](docs/terminal.png)

Desktop app, without and with the mod:

![Desktop app without the mod](docs/desktop-before.png)
![Desktop app with the mod](docs/desktop-after.png)

VS Code, without and with the mod:

![VS Code without the mod](docs/vscode-before.png)
![VS Code with the mod](docs/vscode-after.png)

Each picture is a new session in the same folder, after the same one-word prompt. The numbers differ from picture to picture because each app sends its own system prompt.

## Same values as the command

The rows were checked against the command in two ways:

1. **Tests.** `tools/parity-fixtures.py` runs the real command on 7 payloads. The tests compare the mod's rows with that output: the text and the color of every run.
2. **Live.** Terminal sessions on Claude Code 2.1.346, the command's rows next to `/statusline-mod` after each step:

| Step | Result |
| --- | --- |
| Session start | Same |
| New files and an edit | Same lines: `+3` for `a`, `b`, `c` with a final newline; `+2` for `x`, `y` without one; `+2/-1` for an edit |
| `/compact` | Same: `0%`, no `⚡`, and the cost with the summary's request in it |
| `/clear` | Same: `$0.00` and no lines. The session name changes after the next prompt, the same in both |
| Exit, wait 3 minutes, then resume | Same lines, cost and time: both go on from the time at the exit (`1m28s`), and the 3 minutes the session was closed do not count. Until the first reply, the command measures the % against the model's whole window (`6%` instead of `16%`), shows the cache hit of the saved reply, and shows no plan use; the mod shows `16%`, no `⚡`, and the plan use |
| The first reply after the resume | Same |
| Resume an older session, not the latest one | Same: `$0.37`, `+3/-0`, and the time from that session's own end |
| `/resume` inside the session, after a `/clear` | Same: each conversation goes on from its own time (`0m49s`, then `0m37s`) |
| `/branch` | Same: `$0.00`, the `⚡` of the latest request, and no lines; the time starts over |
| `/rc` (Remote Control) | Same: `· bridge:` and the id after the session name. The command shows it after the next message; `/statusline-mod` shows it at once |

In the desktop app and VS Code no command runs. There, the mod's time was compared with the duration Claude Code saves when a session ends: the time the command shows after a resume. Claude Code 2.1.345, as the apps bundle it:

| Step | Result |
| --- | --- |
| Desktop app: archive a session, unarchive it 17 minutes later | The time goes on from the end: `3m21s` kept, against Claude Code's `3m20s`. The 17 minutes do not count |
| Desktop app: fork a running session | The fork starts from the session's last end, as Claude Code's counts do: `6m58s` against `6m56s` |
| VS Code: close the window, open the folder again 2 minutes later | VS Code resumes the conversation at once. The time goes on from the `1m6s` at the close, as Claude Code's does. The 2 minutes do not count |
| The session name | The app names a session a few seconds after its first reply. The mod reads the session list again every 10 seconds, so the name shows within 10 seconds |
| VS Code: `/remote-control` | The `· bridge:` id shows within a minute |

### Known differences

- **Fast mode (`F`)**: never shown. A mod cannot read it.
- **Time**: Claude Code runs the command again only when the conversation changes, so the command's time stands still between messages. The mod's time moves every second. In a 60-second idle check, a session that drew the rows used about 1 % of one CPU core more than a terminal session.
- **Remote Control in the desktop app**: a terminal session that you open in the desktop app after `/rc` shows its conversation, but no rows. The app draws such a session in its own view.
- **Right after a resume**: the %, the `⚡` and the plan use, as above, until the first reply.
- **Each close**: the mod keeps its time a moment after Claude Code saves its own, so each close adds 0.5 to 2 seconds. After many resumes, the mod's time can be a few seconds ahead.
- **A session with no kept time**: the mod keeps the time with the conversation from 0.2.0 on. After a resume, a session from before that counts its time from the resume; the command goes on from the time at the session's end.
- **Detached HEAD**: 7 characters. In a large repository, git can print more.
- **Fonts**: the desktop app draws the rows in a monospace font, VS Code in its own font. The empty bar cells (`░`, gray `#3c3c3c`) are faint on the apps' dark background, as in a dark terminal.

## What the rows show

Row 1: model, effort, context, cost, time, plan limits. Row 2: git, lines, folder, agent, session. Real output of the command:

```
◆ Opus 5.5 ⚙ max T │ ████████░░ 80% 1M │ $3.24 ⚡99% │ 4m43s │ 7d:85% ▼15% (5h 2m)
⎇ main* │ +2/-2 │ demo-repo │ ⇄ demo-session · bridge:session_01DEMO
```

| Section | Example | What it is |
| --- | --- | --- |
| `model` | `◆ Opus 5.5` | The main loop's model; `(1M context)` after a `[1m]` model |
| `effort` | `⚙ max T` | The effort, and `T` while thinking is on |
| `bar` | `████████░░ 80%` | Context used: green under 70 %, yellow to 89 %, red from 90 % with `⚠` |
| `size` | `1M` | The model's window |
| `cost` | `$3.24` | The session's estimated cost |
| `cache` | `⚡99%` | The cache hit rate of the latest request |
| `duration` | `4m43s` | How long the session has run, without the time it was closed; `/clear` starts it over |
| `rate` | `5h:12% (2h 5m) 7d:30% ▲16% (6d 23h)` | Plan use, the 7-day pace (`▲` ahead, `▼` behind, `≈` even), and the time to reset |
| `branch` | `⎇ main*` | The branch; `*` for changes to tracked files |
| `lines` | `+2/-2` | Lines the session's edits added and removed |
| `dir` | `demo-repo/src` | The project folder, then the path below it |
| `agent` | `⚙ reviewer`, `⚙ worktree:feat-x` | The `--agent` name, and a Claude Code worktree |
| `session` | `⇄ demo-session` | The session's name in Claude Code's session list |
| `bridge` | `· bridge:session_01DEMO` | The Remote Control id, after `/rc` |

## When something is missing

| The mod needs | When it is missing |
| --- | --- |
| git, and a git working copy | No branch section |
| Claude Code's session list (`<config>/sessions/*.json`) | No `⇄` section |
| Remote Control | No `bridge:` id |
| Plan limits (a subscription) | No limits section |
| A first reply | `0%`, and the effort from your settings |
| A section to show | Nothing above the prompt |

`/statusline-mod` says which of these applied.

## Settings

| Field | Values | Default |
| --- | --- | --- |
| `show_<section>` | `true` or `false`, one for each section above. The names are those of the command's `--hide` | `true` |
| `context_window` | What the % is measured against: `400k`, `200k`, or `model` (the model's whole window) | `400k` |

Where to change them:

- **Terminal**: `/config` lists them under the mod. You can also type `/config statusline-mod.show_cost=false`.
- **Desktop app**: type `/config statusline-mod.show_cost=false`, and pick the built-in `/config`.
- **VS Code**: no entry. The values live in `~/.claude/settings.json`, so VS Code follows what you set in the terminal or the desktop app.

The terminal's rows belong to the command: hide sections there with its `--hide`.

The mod also reads the Claude Code settings that change the values, the way Claude Code reads them:

| Value | Read from (the first one set wins) |
| --- | --- |
| Effort, until the first reply | `CLAUDE_CODE_EFFORT_LEVEL`, then `modelSettings` for the model, then `effortLevel`. After the first reply: the effort the request used |
| Thinking (`T`) | On, unless `alwaysThinkingEnabled` is `false` or `MAX_THINKING_TOKENS` is `0` |
| What the % is measured against | `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, then `autoCompactWindow`, then `context_window`; never more than the model's window |
| The session list folder | `CLAUDE_CONFIG_DIR`, then `~/.claude` |

### Why 400k

Claude Code's status line and `/context` measure the context against the auto-compact window, not the model's whole window. For a 1M-token model, `/context` shows `Auto-compact window: auto (400k tokens)`. A mod is told the model's window (1M) but not the 400k, so the mod measures against `context_window`, 400k by default. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` or `autoCompactWindow` wins when set.

## Command

`/statusline-mod` prints the two rows and where each value came from. It does not call the model, and its text stays out of the model's requests: in a test, the model answered that none of it had reached it.

## What it reads and keeps

- It reads what Claude Code hands mods: the usage measurements; each request's model, effort and token use; the results of Edit and Write, for the line counts; the folder's git status; the session list files; 4 settings keys; and 6 environment variables (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CONFIG_DIR`, `HOME`, `MAX_THINKING_TOKENS`, `USERPROFILE`). It calls no network and no model.
- It reads git at the start and at each turn's end, and at most every 5 seconds during a turn. While the desktop app or VS Code is attached, it reads the session list every 10 seconds, for the name the app gives the session.
- It keeps the rows' values in the session's state. It also keeps the line counts and the session's duration with the conversation (`lasts: "transcript"`) when the conversation ends: an exit, a `/clear`, or a move to another conversation. Claude Code saves its own counts at the same moments, so a resume or a fork brings both back from the same point. Claude Code writes the mod's value to the transcript file.

## Install

At the prompt of a terminal session:

```
/plugin install statusline-mod --marketplace harry18456/cc-statusline-mod
```

Answer `y` to add the marketplace, then pick a scope (user: every session). From a shell: `claude plugin install statusline-mod --marketplace harry18456/cc-statusline-mod`.

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `harry18456/cc-statusline-mod`, then **Add plugin**. A mod installed from a terminal at the user scope loads in the desktop app's and VS Code's sessions too.

Or load it from a folder while trying it:

```
claude --plugin-dir <path to this repo>
```

## Development

```
claude plugin test .           # 55 tests, no network
claude plugin validate .
```

`tools/parity-fixtures.py` writes `hooks/parity.fixtures.ts` from the real command: `python -I tools/parity-fixtures.py <statusline command> <empty scratch folder>`. It refuses a scratch folder inside a git repository, and runs the command with its own home, config and temp folders.

`tsc` needs the types Claude Code writes into `.claude-plugin/types/` when it loads the mod (git ignores them): run `claude --plugin-dir .` once and exit, then `tsc --noEmit -p .`.

Tested on Windows: Claude Code 2.1.346 in Windows Terminal, and 2.1.345 in the desktop app's Code tab and the VS Code extension.

## License

MIT
