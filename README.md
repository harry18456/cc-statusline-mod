# statusline-mod

The two rows of [claude-code-statusline](https://github.com/harry18456/claude-code-statusline), as a Claude Code mod. Claude Code runs a `statusLine` command only in the terminal. This mod draws the same two rows in the terminal, in the desktop app and in VS Code.

The mod comes from claude-code-statusline, a `statusLine` command written in Go. The rows, the colors and the symbols are the command's. The mod builds them again from what Claude Code hands mods, and its tests compare them with the command's real output.

[繁體中文](README.zh-TW.md)

## Before and after

| Surface | Without the mod | With the mod |
| --- | --- | --- |
| Terminal | Your `statusLine` command's rows, or nothing with no command | The mod's two rows under the command's rows, or alone with no command |
| Desktop app (Code tab) | Nothing above the prompt | The two rows above the prompt |
| VS Code (Claude Code panel) | Nothing above the input | The two rows above the input, under VS Code's caption "From the statusline-mod plugin" |

Each surface has its own switch: `show_in_terminal`, `show_in_desktop` and `show_in_vscode`. With `show_in_terminal` off, the terminal shows your command's rows alone. In the desktop app and VS Code, a click on the session name or on the Remote Control id copies it, and a toast says whether the copy worked.

Terminal, without the mod: the command's rows. This is the top of the next picture: the mod leaves the command's rows as they are.

![Terminal without the mod](docs/terminal-before.png)

Terminal, with the mod and the command, in one session: the command's rows, then the mod's. The values are the same; the time is one second apart.

![Terminal with the mod and the command](docs/terminal-both.png)

Terminal, with the mod and no `statusLine` command:

![Terminal with the mod alone](docs/terminal.png)

Desktop app, without and with the mod:

![Desktop app without the mod](docs/desktop-before.png)
![Desktop app with the mod](docs/desktop-after.png)

VS Code, without and with the mod:

![VS Code without the mod](docs/vscode-before.png)
![VS Code with the mod](docs/vscode-after.png)

Each picture is a session in the same folder, after the same one-word prompt. The values differ from picture to picture: each app sends its own system prompt, and the reply in the picture of the mod alone used another model.

The pictures show the effort section (`⚙ max T`). It is off by default now: see [Known differences](#known-differences).

## Same values as the command

The rows were checked against the command in two ways:

1. **Tests.** `tools/parity-fixtures.py` runs the real command on 7 payloads. The tests compare the mod's rows with that output: the text and the color of every run. They turn the effort section on, as the command draws it.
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
- **The effort (`⚙ max T`) is off by default**: the mod cannot follow it well. alt+P's max, and a pick of the level the settings already hold, show only when you send the next message (see [When you switch something](#when-you-switch-something)). `T` follows the thinking setting, but Opus 5.5, Sonnet 5.5 and Haiku 5.5 do not turn thinking off. To show it anyway: `/config statusline-mod.show_effort=true`.
- **Time**: by default the mod's time moves with each message, as the command's does. The two read the clock at their own moments, so they can be a second apart. With `update_every_second` on, the mod's time moves every second: in a 60-second idle check, that cost about 1 % of one CPU core per session.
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
| `effort` | `⚙ max T` | The effort, and `T` while thinking is on. Off by default |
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

## When you switch something

The rows follow what you switch during a session (the effort shows only with `show_effort` on):

| You switch | With | The rows show it |
| --- | --- | --- |
| The model | alt+P, `/model`, `/config` | At once, with the effort your settings give the new model |
| The effort | `/effort <level>` | At once, held under `maxEffortLevel` when your settings set one, as Claude Code holds it |
| The effort | alt+P, with ← or → alone | low to xhigh: about 0.3 seconds after Claude Code saves the settings. In the desktop app and VS Code, also at the next 10-second read. max: when you send the next message (see below) |
| Thinking (`T`) | `/config` | At once |
| The session name | `/rename` | At once |
| Remote Control | `/rc` | In the desktop app and VS Code, within 10 seconds after it connects. In the terminal, after the next message, as the command shows it; `/statusline-mod` shows it at once |
| The folder | `/cd` | At once, with its branch |
| The folder | `cd` in Bash | At once, with its branch |

The next reply wins: from then on, the rows show the model and the effort that the request used. One change shows only after the next reply: a switch to a model that does not take the current effort. Claude Code lowers the effort for the request, and the rows show the lower effort after the reply.

Two alt+P picks show only when you send the next message: max, and a level that your settings already hold (back to xhigh after max, for example). Claude Code keeps max for this session only and saves nothing. A level that the settings already hold changes nothing in them. A mod gets no event for either pick, and no call reads the session's effort. `/effort <level>` shows either at once.

`/effort auto` shows the level your settings name, at once. When your settings name no level, the rows show no effort until the next reply names the model's default.

## When something is missing

| The mod needs | When it is missing |
| --- | --- |
| git, and a git working copy | No branch section |
| Claude Code's session list (`<config>/sessions/*.json`) | No `⇄` section |
| Remote Control | No `bridge:` id |
| Plan limits (a subscription) | No limits section |
| A first reply | `0%`, and the effort your settings name (none when they name none) |
| A `statusLine` command | In the terminal, the mod's rows alone |
| Room in the terminal for the command's rows and the mod's | The command's rows alone. The mod never cuts the command's rows |
| A section to show | Nothing |

`/statusline-mod` says which of these applied.

## Settings

| Field | Values | Default |
| --- | --- | --- |
| `show_in_terminal` | `true`: the two rows under the prompt, after your `statusLine` command's rows. `false`: the command's rows alone | `true` |
| `show_in_desktop` | `true`: the two rows above the prompt in the desktop app's Code tab | `true` |
| `show_in_vscode` | `true`: the two rows above the input in VS Code's Claude Code panel | `true` |
| `update_every_second` | `false`: the time moves with each message, as the command's does. `true`: the time moves every second, for about 1 % of one CPU core per session | `false` |
| `show_<section>` | `true` or `false`, one for each section above. The names are those of the command's `--hide` | `true`; `show_effort`: `false` |
| `context_window` | What the % is measured against: `400k`, `200k`, or `model` (the model's whole window) | `400k` |

The `show_<section>` switches hide sections in the mod's rows on every surface. Your `statusLine` command's rows follow the command's own `--hide`. `show_effort` is off by default: see [Known differences](#known-differences).

Where to change them:

- **Terminal**: `/config` lists them under the mod. You can also type `/config statusline-mod.show_cost=false`.
- **Desktop app**: type `/config statusline-mod.show_cost=false`, and pick the built-in `/config`.
- **VS Code**: no entry. The values live in `~/.claude/settings.json`, so VS Code follows what you set in the terminal or the desktop app.

The mod also reads the Claude Code settings that change the values, the way Claude Code reads them:

| Value | Read from (the first one set wins) |
| --- | --- |
| Effort, until the first reply | `CLAUDE_CODE_EFFORT_LEVEL`, then `modelSettings` for the model, then `effortLevel`, held under `maxEffortLevel`. A variable of `auto` or `unset` names none. After the first reply: the effort the request used |
| Thinking (`T`) | On, unless `alwaysThinkingEnabled` is `false` or `MAX_THINKING_TOKENS` is `0` |
| What the % is measured against | `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, then `autoCompactWindow`, then `context_window`; never more than the model's window |
| The session list folder | `CLAUDE_CONFIG_DIR`, then `~/.claude` |

### Why 400k

Claude Code's status line and `/context` measure the context against the auto-compact window, not the model's whole window. For a 1M-token model, `/context` shows `Auto-compact window: auto (400k tokens)`. A mod is told the model's window (1M) but not the 400k, so the mod measures against `context_window`, 400k by default. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` or `autoCompactWindow` wins when set.

## Command

`/statusline-mod` prints the two rows and where each value came from. It does not call the model, and its text stays out of the model's requests: in a test, the model answered that none of it had reached it.

## What it reads and keeps

- It reads what Claude Code hands mods: the usage measurements; each request's model, effort and token use; the model switches; the results of Edit and Write, for the line counts; the folder's git status; the session list files; 5 settings keys (`alwaysThinkingEnabled`, `autoCompactWindow`, `effortLevel`, `maxEffortLevel`, `modelSettings`); and 6 environment variables (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CONFIG_DIR`, `HOME`, `MAX_THINKING_TOKENS`, `USERPROFILE`). It calls no network and no model.
- It reads git at the start, at each turn's end, after `/cd` or a `cd` in Bash, and at most every 5 seconds during a turn. It reads the settings again when you switch the model, the effort or a setting, about 0.3 seconds after Claude Code saves them: one read for a burst of changes. Claude Code holds the settings in memory, so this reads no file. A request reads no settings: it uses the last read.
- While the desktop app or VS Code draws the rows, it reads the session list and the settings every 10 seconds: the app names a session after its first reply, and Remote Control adds its id once it connects. Of the session list files, it reads again only the files that changed. A terminal runs no such clock: it reads at the events, as the command does. With every surface switched off, or under `claude -p`, the mod reads nothing after the events; `/statusline-mod` still reads.
- It keeps the rows' values in the session's state. It also keeps the line counts and the session's duration with the conversation (`lasts: "transcript"`) when the conversation ends: an exit, a `/clear`, or a move to another conversation. Claude Code saves its own counts at the same moments, so a resume or a fork brings both back from the same point. Claude Code writes the mod's value to the transcript file.

## Install

```
/plugin marketplace add harry18456/cc
/plugin install statusline-mod@harry18456
```

Pick a scope when asked (user: every session). A mod installed from a terminal at the user scope loads in the desktop app's and VS Code's sessions too.

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `harry18456/cc`, then **Add plugin**.

Or load it from a folder:

```
claude --plugin-dir <path to this repo>
```

## Development

```
claude plugin test .           # 92 tests, no network
claude plugin validate .
```

`tools/parity-fixtures.py` writes `hooks/parity.fixtures.ts` from the real command: `python -I tools/parity-fixtures.py <statusline command> <empty scratch folder>`. It refuses a scratch folder inside a git repository, and runs the command with its own home, config and temp folders.

`tsc` needs the types Claude Code writes into `.claude-plugin/types/` when it loads the mod (git ignores them): run `claude --plugin-dir .` once and exit, then `tsc --noEmit -p .`.

Tested on Windows: Claude Code 2.1.346 in Windows Terminal, and 2.1.345 in the desktop app's Code tab and the VS Code extension.

## License

MIT
