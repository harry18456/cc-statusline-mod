# statusline-mod

One status line for every Claude Code surface. It is a mod (a hooks module), so it draws where a `statusLine` command cannot:

- **Terminal**: two colored rows under the prompt, alone or under your own `statusLine` command.
- **Desktop app**: a one-line status under the prompt, and a small context gauge beside it.
- **VS Code**: the same one-line status, in full, above the prompt.

Each section has its own switch in `/config`.

[繁體中文](README.zh-TW.md)

## What it looks like

Terminal (`terminal_mode: mod`):

![Terminal](docs/terminal.png)

Terminal with your own statusline command kept (`terminal_mode: both`; the first two rows are the command's):

![Terminal, both](docs/terminal-both.png)

Desktop app (the app cuts a crowded status to about 40 characters, so the most useful part comes first; the gauge sits at the right end of the same row, `█░░░░ 23%`):

![Desktop app](docs/desktop.png)

VS Code:

![VS Code](docs/vscode.png)

## What each section shows

| Section | Terminal and VS Code | Desktop app |
| --- | --- | --- |
| model | `◆ Opus 5.5 ⚙ high` (effort after the first reply) | `Opus 5.5 high` |
| context | `█░░░░░░░░░ 16% 400k`; green under 70 %, yellow to 89 %, red from 90 % with `⚠` | `ctx 16%`, and the gauge `░░░░░ 16%` beside the prompt |
| cost | `$1.23 ⚡39%`: the session's estimated cost, and the cache hit rate of the latest request | `$1.23` (hidden while $0.00) |
| limits | `5h:20% (2h 30m) 7d:83% ▼17% (12h 0m)`: use, 7-day pace, time to reset | `5h 20% 7d 83% ▼17%` |
| git | `⎇ main*` (`*`: uncommitted changes), `⚙ worktree:<name>` in a linked worktree | `⎇ main*` |
| time | `14m`: how long the session has run | `14m` |
| dir | `my-app/src`: the project folder, then the path below it | the same |

The 7-day pace compares use with an even pace: day 1 of 7 expects 14.3 %, day 2 28.6 %, and so on, each day starting at the reset's clock time. `▲` means ahead of it (red), `▼` behind it.

## Install

At the prompt of a terminal session:

```
/plugin install statusline-mod --marketplace harry18456/cc-statusline-mod
```

Answer `y` to add the marketplace, pick a scope (user: every session), then set or keep the settings below. From a shell: `claude plugin install statusline-mod --marketplace harry18456/cc-statusline-mod`.

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `harry18456/cc-statusline-mod`, then **Add plugin**. A mod installed from a terminal at the user scope loads in the desktop app's and VS Code's sessions too.

Or load it from a folder while trying it:

```
claude --plugin-dir <path to this repo>
```

## Settings

| Field | Values | Default |
| --- | --- | --- |
| `terminal_mode` | `auto`: keep your `statusLine` command's output when your settings name one, else draw this mod's rows. `mod`: this mod's rows in its place. `command`: the command's output only. `both`: the command's output, then this mod's rows | `auto` |
| `context_window` | What the context percent is measured against: `400k`, `200k`, or `model` (the model's whole window). Capped at the model's window | `400k` |
| `show_model`, `show_context`, `show_cost`, `show_time`, `show_limits`, `show_git`, `show_dir` | `true` / `false`, one per section | `true` |
| `beside_prompt` | Desktop app: the gauge beside the prompt | `true` |

Where to change them:

- **Terminal**: `/config` lists the fields under the mod; or type `/config statusline-mod.show_cost=false`.
- **Desktop app**: type `/config statusline-mod.show_cost=false` (pick the built-in `/config`).
- **VS Code**: its panel lists no fields. Change them in a terminal or the desktop app: the values live in `~/.claude/settings.json`, so VS Code sessions follow.

A change reloads the mod with the new values; the session time keeps counting.

### Why 400k

Claude Code's own status line and `/context` measure context against the auto-compact window, not the model's whole window. On Claude Code 2.1.345, for a 1M-token model, `/context` showed `Auto-compact window: auto (400k tokens)` on the account this was tested with, while a mod's API reported the window as 1M. A mod cannot read the 400k, so this mod measures against the `context_window` setting instead (400k by default, capped at the model's window). When the `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable is set, its value wins. `/statusline-mod` says which denominator is in use.

## Command

`/statusline-mod` prints the full line, the context tokens and the denominator with its source, the terminal mode, and the hidden sections. It does not call the model.

## What it does and does not do

- It reads what Claude Code hands mods: the session's usage measurements, each model step's model, effort and token usage, the working copy's branch and changes, and one environment variable (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`). It reads one settings key, `statusLine`, to know whether you have a command. It calls no network and no model.
- It keeps one value in the session's state (what the line is drawn from), so a reload keeps the session time. It saves nothing across sessions.
- It cannot show what a mod is not given: lines added or removed, the thinking and fast-mode flags, or the session's name. A `statusLine` command shows those; `terminal_mode: both` keeps it.
- The desktop app hides the gauge while its right-hand panel is open, and cuts a crowded status to about 40 characters.

## Development

```
claude plugin test .           # 32 tests, no network
claude plugin validate .
```

`tsc` needs the types Claude Code writes into `.claude-plugin/types/` when it loads the mod (git ignores them): run `claude --plugin-dir .` once and exit, then `tsc --noEmit -p .`.

Tested with Claude Code 2.1.345 on Windows: the terminal (Windows Terminal), the desktop app's Code tab and the VS Code extension.

## License

MIT
