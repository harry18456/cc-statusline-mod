# statusline-mod

讓 Claude Code 的每個介面都有同一條狀態列。這是一個 mod（hooks 模組），能畫在 `statusLine` 指令畫不到的地方：

- **終端**：提示列下方兩列彩色字，可以單獨顯示，也可以接在你自己的 `statusLine` 指令下面。
- **Desktop app**：提示列下方一行狀態，旁邊再加一個小的 context 量表。
- **VS Code**：同一行狀態，完整顯示在輸入框上方。

每一段都有自己的開關，在 `/config` 設定。

[English](README.md)

## 長什麼樣子

終端（`terminal_mode: mod`）：

![終端](docs/terminal.png)

終端保留你原本的 statusline 指令（`terminal_mode: both`；前兩列是指令的輸出）：

![終端，both](docs/terminal-both.png)

Desktop app（狀態列擠的時候只剩約 40 字元，所以最重要的放前面；量表在同一列的最右邊，`█░░░░ 23%`）：

![Desktop app](docs/desktop.png)

VS Code：

![VS Code](docs/vscode.png)

## 每一段顯示什麼

| 段 | 終端與 VS Code | Desktop app |
| --- | --- | --- |
| model | `◆ Opus 5.5 ⚙ high`（effort 在第一次回覆後出現） | `Opus 5.5 high` |
| context | `█░░░░░░░░░ 16% 400k`；70 % 以下綠、89 % 以下黃、90 % 起紅並加 `⚠` | `ctx 16%`，提示列旁另有量表 `░░░░░ 16%` |
| cost | `$1.23 ⚡39%`：這個 session 的估計費用，以及最近一次請求的 cache 命中率 | `$1.23`（$0.00 時不顯示） |
| limits | `5h:20% (2h 30m) 7d:83% ▼17% (12h 0m)`：用量、7 天配速、距離重置的時間 | `5h 20% 7d 83% ▼17%` |
| git | `⎇ main*`（`*`：有未 commit 的變更）；在 linked worktree 裡加 `⚙ worktree:<名稱>` | `⎇ main*` |
| time | `14m`：session 已經跑了多久 | `14m` |
| dir | `my-app/src`：專案資料夾，接著是底下的路徑 | 相同 |

7 天配速拿用量和平均速度比：7 天的第 1 天預期 14.3 %，第 2 天 28.6 %，依此類推；每一天從重置的時刻起算。`▲` 表示超前（紅色），`▼` 表示落後。

## 安裝

在終端 session 的提示列輸入：

```
/plugin install statusline-mod --marketplace harry18456/cc-statusline-mod
```

回答 `y` 加入 marketplace，選範圍（user：每個 session 都載入），再設定或保留下面的設定值。在 shell 裡：`claude plugin install statusline-mod --marketplace harry18456/cc-statusline-mod`。

Desktop app 不能執行 `/plugin`：點輸入框旁的 **+**，選 **Plugins**、**Add marketplace**，填 `harry18456/cc-statusline-mod`，再按 **Add plugin**。在終端以 user 範圍安裝的 mod，Desktop app 和 VS Code 的 session 也會載入。

試用時也可以直接從資料夾載入：

```
claude --plugin-dir <這個 repo 的路徑>
```

## 設定

| 欄位 | 值 | 預設 |
| --- | --- | --- |
| `terminal_mode` | `auto`：設定裡有 `statusLine` 指令就保留它的輸出，沒有就畫這個 mod 的兩列。`mod`：用這個 mod 的兩列取代。`command`：只保留指令的輸出。`both`：先指令的輸出，再接這個 mod 的兩列 | `auto` |
| `context_window` | context 百分比的分母：`400k`、`200k` 或 `model`（模型的完整視窗）。不會超過模型的視窗 | `400k` |
| `show_model`、`show_context`、`show_cost`、`show_time`、`show_limits`、`show_git`、`show_dir` | `true` / `false`，每段一個 | `true` |
| `beside_prompt` | Desktop app：提示列旁的量表 | `true` |

在哪裡改：

- **終端**：`/config` 會在 mod 底下列出這些欄位；也可以直接輸入 `/config statusline-mod.show_cost=false`。
- **Desktop app**：輸入 `/config statusline-mod.show_cost=false`（選標「內建」的 `/config`）。
- **VS Code**：面板沒有列出欄位。請在終端或 Desktop app 改；值存在 `~/.claude/settings.json`，VS Code 的 session 會跟著變。

值改變時 mod 會帶新值重新載入，session 的計時不會歸零。

### 為什麼是 400k

Claude Code 自己的 statusline 和 `/context` 都拿 auto-compact 視窗當分母，不是模型的完整視窗。在 Claude Code 2.1.345、1M token 的模型上，測試帳號的 `/context` 顯示 `Auto-compact window: auto (400k tokens)`，但 mod 的 API 回報的視窗是 1M。mod 讀不到 400k，所以這個 mod 改用 `context_window` 設定當分母（預設 400k，不超過模型的視窗）。有設定 `CLAUDE_CODE_AUTO_COMPACT_WINDOW` 環境變數時，以它的值為準。`/statusline-mod` 會說明目前用哪個分母。

## 指令

`/statusline-mod` 印出完整的一行、context 的 token 數、分母和它的來源、終端模式，以及關掉的段。它不會呼叫模型。

## 會做與不會做的事

- 它讀 Claude Code 交給 mod 的資料：session 的用量量測、每一步模型呼叫的 model、effort 和 token 用量、工作目錄的分支和變更，以及一個環境變數（`CLAUDE_CODE_AUTO_COMPACT_WINDOW`）。它讀一個設定鍵 `statusLine`，用來判斷你有沒有設定指令。它不連網路，也不呼叫模型。
- 它在 session 的狀態裡存一個值（畫狀態列用的資料），所以重新載入後計時不歸零。它不跨 session 存任何東西。
- mod 拿不到的資料它也無法顯示：新增或刪除的行數、thinking 與 fast 模式旗標、session 的名稱。這些由 `statusLine` 指令顯示；用 `terminal_mode: both` 可以兩者並存。
- Desktop app 在右側面板打開時會隱藏量表；狀態列擠的時候只剩約 40 字元。

## 開發

```
claude plugin test .           # 32 個測試，不連網路
claude plugin validate .
```

`tsc` 需要 Claude Code 載入 mod 時寫進 `.claude-plugin/types/` 的型別（git 會忽略）：先執行一次 `claude --plugin-dir .` 再離開，然後 `tsc --noEmit -p .`。

測試環境：Windows 上的 Claude Code 2.1.345，包括終端（Windows Terminal）、Desktop app 的 Code 分頁和 VS Code 擴充套件。

## 授權

MIT
