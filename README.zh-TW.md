# statusline-mod

把 [claude-code-statusline](https://github.com/harry18456/claude-code-statusline) 的兩列做成 Claude Code mod。Claude Code 只在終端執行 `statusLine` 指令。這個 mod 在終端、Desktop app 和 VS Code 都畫出同樣的兩列。

這個 mod 源自 claude-code-statusline，一個用 Go 寫的 `statusLine` 指令。兩列的內容、顏色和符號都來自那個指令。mod 用 Claude Code 提供給 mod 的資料重新組出兩列，測試會拿它和指令的真實輸出比對。

[English](README.md)

## 使用前後

| 介面 | 沒有 mod | 有 mod |
| --- | --- | --- |
| 終端 | 你的 `statusLine` 指令的兩列；沒有指令就什麼都沒有 | 指令的兩列下面，再加 mod 的兩列；沒有指令時只有 mod 的兩列 |
| Desktop app（Code 分頁） | 提示列上方什麼都沒有 | 提示列上方兩列 |
| VS Code（Claude Code 面板） | 輸入框上方什麼都沒有 | 輸入框上方兩列，上面有 VS Code 自己加的標題「From the statusline-mod plugin」 |

每個介面各有一個開關：`show_in_terminal`、`show_in_desktop`、`show_in_vscode`。關掉 `show_in_terminal`，終端就只剩你的指令的兩列。在 Desktop app 和 VS Code 點 session 名稱或 Remote Control id，就會複製它，並跳出提示說明有沒有複製成功。

終端，沒有 mod：指令的兩列。這張是從下一張圖的上半部裁下來的：mod 不會改動指令的兩列。

![終端沒有 mod](docs/terminal-before.png)

終端，有 mod 也有指令，同一個 session：上面是指令的兩列，下面是 mod 的兩列。數值相同，時間差 1 秒。

![終端有 mod 也有指令](docs/terminal-both.png)

終端，有 mod，沒有 `statusLine` 指令：

![終端只有 mod](docs/terminal.png)

Desktop app，沒有 mod 與有 mod：

![Desktop app 沒有 mod](docs/desktop-before.png)
![Desktop app 有 mod](docs/desktop-after.png)

VS Code，沒有 mod 與有 mod：

![VS Code 沒有 mod](docs/vscode-before.png)
![VS Code 有 mod](docs/vscode-after.png)

每張圖都是同一個資料夾的 session，送出同一句一個字的提示。各張圖的數值不同：各介面送出的系統提示不同，而「只有 mod」那張的回覆用了另一個模型。

這些圖都有 effort 區段（`⚙ max T`）。現在它預設不顯示，見[已知差異](#已知差異)。

## 數值與指令一致

用兩種方式和指令比對：

1. **測試**：`tools/parity-fixtures.py` 拿 7 份 payload 執行真正的指令。測試逐段比對 mod 的兩列和指令的輸出，文字和顏色都比。指令會畫 effort 區段，所以測試會把它打開。
2. **實測**：Claude Code 2.1.346 的終端 session，每一步都把指令的兩列和 `/statusline-mod` 並排比：

| 步驟 | 結果 |
| --- | --- |
| session 開始 | 相同 |
| 新建檔案和編輯 | 行數相同：`a`、`b`、`c` 結尾有換行是 `+3`；`x`、`y` 結尾沒換行是 `+2`；一次編輯 `+2/-1` |
| `/compact` | 相同：`0%`、沒有 `⚡`、費用含摘要那次請求 |
| `/clear` | 相同：`$0.00`、沒有行數。session 名稱在下一則提示後才改，兩邊一樣 |
| 離開，等 3 分鐘再 resume | 行數、費用、時間都相同：兩邊都從離開時的時間（`1m28s`）接著算，關閉的 3 分鐘不算。第一次回覆之前，指令的 % 改用模型的完整視窗計算（`6%`，不是 `16%`），顯示存檔中最後一次回覆的快取命中，也不顯示方案用量；mod 顯示 `16%`、沒有 `⚡`、有方案用量 |
| resume 後第一次回覆 | 相同 |
| resume 較舊的 session（不是最近那個） | 相同：`$0.37`、`+3/-0`，時間從那個 session 自己結束時的值接著算 |
| 先 `/clear`，再在 session 裡 `/resume` | 相同：每段對話都從自己的時間接著算（`0m49s`，然後 `0m37s`） |
| `/branch` | 相同：`$0.00`、最近一次請求的 `⚡`、沒有行數；時間重新計算 |
| `/rc`（Remote Control） | 相同：session 名稱後面加上 `· bridge:` 和 id。指令要等下一則訊息才顯示；`/statusline-mod` 馬上顯示 |

Desktop app 和 VS Code 不執行指令。所以在這兩個介面，mod 的時間是和 Claude Code 在 session 結束時保存的時間比對，也就是 resume 後指令會顯示的時間。Claude Code 版本是 app 內建的 2.1.345：

| 步驟 | 結果 |
| --- | --- |
| Desktop app：封存 session，17 分鐘後取消封存 | 時間從結束時接著算：mod 保存 `3m21s`，Claude Code 是 `3m20s`。那 17 分鐘不算 |
| Desktop app：分叉執行中的 session | 分叉從這個 session 上次結束時開始算，和 Claude Code 的數字一樣：`6m58s` 對 `6m56s` |
| VS Code：關掉視窗，2 分鐘後再開同一個資料夾 | VS Code 會立刻 resume 這段對話。時間從關窗時的 `1m6s` 接著算，和 Claude Code 一樣。那 2 分鐘不算 |
| session 名稱 | app 在第一次回覆後幾秒才幫 session 取名。mod 每 10 秒重讀一次 session 清單，所以名稱會在 10 秒內出現 |
| VS Code：`/remote-control` | `· bridge:` id 在 1 分鐘內出現 |

### 已知差異

- **fast 模式（`F`）**：永遠不顯示。mod 讀不到。
- **effort（`⚙ max T`）預設不顯示**：mod 沒辦法好好追蹤它。alt+P 選 max，或選回設定裡已存的等級，都要等你送出下一則訊息才會更新（見[切換時的更新](#切換時的更新)）。`T` 跟著 thinking 設定走，但 Opus 5.5、Sonnet 5.5、Haiku 5.5 的 thinking 關不掉。還是想顯示的話，打 `/config statusline-mod.show_effort=true`。
- **時間**：預設情況下，mod 的時間和指令一樣，每則訊息才更新。兩邊各自在不同時間點讀時鐘，所以可能差 1 秒。打開 `update_every_second` 後，mod 的時間每秒更新：閒置 60 秒的量測中，每個 session 多用約 1% 的單核 CPU。
- **在 Desktop app 打開 Remote Control session**：終端下 `/rc` 後，在 Desktop app 打開這個 session，看得到對話，但沒有兩列。app 用另一種畫面顯示這種 session。
- **剛 resume**：%、`⚡`、方案用量如上，到第一次回覆為止。
- **每次關閉**：mod 比 Claude Code 晚一點點保存時間，所以每關一次會多算 0.5 到 2 秒。resume 很多次之後，mod 的時間可能快幾秒。
- **沒有保存時間的 session**：mod 從 0.2.0 起才把時間跟著對話保存。更早的 session 被 resume 後，時間從 resume 那一刻算起；指令則從那個 session 結束時的時間接著算。
- **detached HEAD**：固定 7 碼。很大的 repo 裡，git 可能印出更多碼。
- **字型**：Desktop app 用等寬字型，VS Code 用它自己的字型。長條的空格（`░`，灰色 `#3c3c3c`）在 app 的深色背景上很淡，和深色終端一樣。

## 兩列顯示什麼

第 1 列：模型、effort、context、費用、時間、方案用量。第 2 列：git、行數、資料夾、agent、session。以下是指令的真實輸出：

```
◆ Opus 5.5 ⚙ max T │ ████████░░ 80% 1M │ $3.24 ⚡99% │ 4m43s │ 7d:85% ▼15% (5h 2m)
⎇ main* │ +2/-2 │ demo-repo │ ⇄ demo-session · bridge:session_01DEMO
```

| 區段 | 範例 | 內容 |
| --- | --- | --- |
| `model` | `◆ Opus 5.5` | 主迴圈的模型；`[1m]` 模型後面加 `(1M context)` |
| `effort` | `⚙ max T` | effort；thinking 開著時加 `T`。預設不顯示 |
| `bar` | `████████░░ 80%` | context 用量：70 % 以下綠色、到 89 % 黃色、90 % 起紅色加 `⚠` |
| `size` | `1M` | 模型的視窗 |
| `cost` | `$3.24` | session 的估計費用 |
| `cache` | `⚡99%` | 最近一次請求的快取命中率 |
| `duration` | `4m43s` | session 已執行多久，不含關閉的時間；`/clear` 會重新計算 |
| `rate` | `5h:12% (2h 5m) 7d:30% ▲16% (6d 23h)` | 方案用量、7 天進度（`▲` 超前、`▼` 落後、`≈` 持平）、距離重置的時間 |
| `branch` | `⎇ main*` | 分支；追蹤中的檔案有改動時加 `*` |
| `lines` | `+2/-2` | 這個 session 的編輯新增和刪除的行數 |
| `dir` | `demo-repo/src` | 專案資料夾，加上底下的路徑 |
| `agent` | `⚙ reviewer`、`⚙ worktree:feat-x` | `--agent` 名稱，以及 Claude Code 的 worktree |
| `session` | `⇄ demo-session` | session 在 Claude Code session 清單裡的名稱 |
| `bridge` | `· bridge:session_01DEMO` | Remote Control 的 id，下 `/rc` 之後才有 |

## 切換時的更新

你在 session 裡切換的東西，兩列都會跟著更新（effort 要打開 `show_effort` 才會顯示）：

| 你切換的東西 | 方式 | 兩列什麼時候更新 |
| --- | --- | --- |
| 模型 | alt+P、`/model`、`/config` | 馬上，effort 用你的設定給新模型的值 |
| effort | `/effort <等級>` | 馬上。設定有 `maxEffortLevel` 時不超過它，和 Claude Code 一樣 |
| effort | alt+P 選單裡只按 ← 或 → | low 到 xhigh：Claude Code 存好設定後約 0.3 秒。Desktop app 和 VS Code 另外在下一次 10 秒讀取時也會更新。max：送出下一則訊息時（見下方） |
| thinking（`T`） | `/config` | 馬上 |
| session 名稱 | `/rename` | 馬上 |
| Remote Control | `/rc` | Desktop app 和 VS Code：連線完成後 10 秒內。終端：下一則訊息後，和指令一樣；`/statusline-mod` 馬上顯示 |
| 資料夾 | `/cd` | 馬上，分支也一起更新 |
| 資料夾 | Bash 裡的 `cd` | 馬上，連同分支 |

下一次回覆為準：從那時起，兩列顯示請求實際用的模型和 effort。只有一種變化要等下一次回覆才顯示：換到不支援目前 effort 的模型。Claude Code 會降低這次請求的 effort，回覆後兩列才顯示降低後的值。

alt+P 有兩種選法，要等你送出下一則訊息才會顯示：選 max，或選回設定裡已存的等級（例如從 max 選回 xhigh）。Claude Code 只把 max 用在這個 session，不存進設定。選回已存的等級，設定也不會變。這兩種選法，mod 都收不到事件，也沒有 API 能讀 session 目前的 effort。改用 `/effort <等級>`，兩種都會馬上顯示。

`/effort auto` 會馬上顯示你的設定指定的等級。設定沒有指定等級時，兩列不顯示 effort，等下一次回覆告訴 mod 模型的預設值。

## 缺少東西時

| mod 需要 | 缺少時 |
| --- | --- |
| git，以及 git 工作目錄 | 不顯示分支區段 |
| Claude Code 的 session 清單（`<config>/sessions/*.json`） | 不顯示 `⇄` 區段 |
| Remote Control | 不顯示 `bridge:` id |
| 方案用量（訂閱制帳號） | 不顯示用量區段 |
| 第一次回覆 | `0%`，effort 用你的設定值（設定沒有指定就不顯示） |
| `statusLine` 指令 | 終端只顯示 mod 的兩列 |
| 終端放得下指令的兩列加上 mod 的兩列 | 只顯示指令的兩列。mod 不會截掉指令的列 |
| 至少一個要顯示的區段 | 什麼都不畫 |

`/statusline-mod` 會說明套用了哪幾項。

## 設定

| 欄位 | 值 | 預設 |
| --- | --- | --- |
| `show_in_terminal` | `true`：兩列畫在提示列下方，接在你的 `statusLine` 指令的兩列後面。`false`：只顯示指令的兩列 | `true` |
| `show_in_desktop` | `true`：兩列畫在 Desktop app Code 分頁的提示列上方 | `true` |
| `show_in_vscode` | `true`：兩列畫在 VS Code Claude Code 面板的輸入框上方 | `true` |
| `update_every_second` | `false`：時間每則訊息才更新，和指令一樣。`true`：時間每秒更新，每個 session 多用約 1% 的單核 CPU | `false` |
| `show_<區段>` | `true` 或 `false`，上表每個區段一個。名稱和指令的 `--hide` 相同 | `true`；`show_effort` 是 `false` |
| `context_window` | % 的分母：`400k`、`200k`，或 `model`（模型的完整視窗） | `400k` |

`show_<區段>` 開關會在每個介面隱藏 mod 那兩列裡的區段。你的 `statusLine` 指令的兩列，由指令自己的 `--hide` 控制。`show_effort` 預設關閉，原因見[已知差異](#已知差異)。

在哪裡改：

- **終端**：`/config` 會在 mod 底下列出這些欄位。也可以直接打 `/config statusline-mod.show_cost=false`。
- **Desktop app**：打 `/config statusline-mod.show_cost=false`，選內建的 `/config`。
- **VS Code**：沒有設定入口。設定存在 `~/.claude/settings.json`，所以 VS Code 會跟著你在終端或 Desktop app 的設定。

mod 也會讀 Claude Code 裡會改變數值的設定，讀法和 Claude Code 相同：

| 數值 | 讀取來源（第一個有設定的優先） |
| --- | --- |
| 第一次回覆之前的 effort | `CLAUDE_CODE_EFFORT_LEVEL`，再來是該模型的 `modelSettings`，再來是 `effortLevel`；不超過 `maxEffortLevel`。變數是 `auto` 或 `unset` 時不指定等級。第一次回覆之後：請求實際用的 effort |
| thinking（`T`） | 預設開；`alwaysThinkingEnabled` 為 `false` 或 `MAX_THINKING_TOKENS` 為 `0` 時關 |
| % 的分母 | `CLAUDE_CODE_AUTO_COMPACT_WINDOW`，再來是 `autoCompactWindow`，再來是 `context_window`；不會超過模型的視窗 |
| session 清單的資料夾 | `CLAUDE_CONFIG_DIR`，再來是 `~/.claude` |

### 為什麼是 400k

Claude Code 的狀態列和 `/context` 用自動壓縮視窗計算 context，不是用模型的完整視窗。1M token 的模型，`/context` 會顯示 `Auto-compact window: auto (400k tokens)`。mod 拿得到模型的視窗（1M），拿不到 400k，所以用 `context_window` 計算，預設 400k。有設定 `CLAUDE_CODE_AUTO_COMPACT_WINDOW` 或 `autoCompactWindow` 時，以它們為準。

## 指令

`/statusline-mod` 會印出兩列，以及每個數值的來源。它不呼叫模型，輸出也不會進入模型的請求：實測時問模型有沒有看到，模型回答沒有。

## 讀取與保存的資料

- 讀取 Claude Code 提供給 mod 的資料：用量量測；每次請求的模型、effort、token 用量；模型切換；Edit 和 Write 的結果（算行數用）；資料夾的 git 狀態；session 清單檔案；5 個設定鍵（`alwaysThinkingEnabled`、`autoCompactWindow`、`effortLevel`、`maxEffortLevel`、`modelSettings`）；6 個環境變數（`CLAUDE_CODE_AUTO_COMPACT_WINDOW`、`CLAUDE_CODE_EFFORT_LEVEL`、`CLAUDE_CONFIG_DIR`、`HOME`、`MAX_THINKING_TOKENS`、`USERPROFILE`）。不連網路，不呼叫模型。
- git 在開始時、每個回合結束時、`/cd` 或 Bash 的 `cd` 之後讀，回合進行中最多每 5 秒讀一次。你切換模型、effort 或設定時，mod 在 Claude Code 存好設定後約 0.3 秒重讀設定；連續多次變更只讀一次。設定在 Claude Code 的記憶體裡，所以不讀檔案。送出請求時不讀設定，用上一次讀到的值。
- Desktop app 或 VS Code 在畫兩列時，每 10 秒讀一次 session 清單和設定：app 在第一次回覆後才幫 session 取名，Remote Control 連線後才有 id。session 清單只重讀有變動的檔案。終端沒有這個計時器，和指令一樣在事件發生時才讀。所有介面都關掉，或在 `claude -p` 底下，事件發生後也不讀；`/statusline-mod` 照樣會讀。
- 兩列的數值存在 session 的狀態裡。行數和 session 已經跑的時間在對話結束時跟著對話保存（`lasts: "transcript"`）：離開、`/clear`、換到另一段對話都算。Claude Code 也在同一時間保存自己的數字，所以 resume 或分叉時，兩邊從同一個點接著算。這個值由 Claude Code 寫進對話紀錄檔。

## 安裝

```
/plugin marketplace add harry18456/cc
/plugin install statusline-mod@harry18456
```

被問到範圍時選一個（user：所有 session）。在終端以 user 範圍安裝的 mod，Desktop app 和 VS Code 的 session 也會載入。

Desktop app 不能用 `/plugin`：點提示框旁的 **+**，再點 **Plugins**、**Add marketplace**，輸入 `harry18456/cc`，再點 **Add plugin**。

也可以直接從資料夾載入：

```
claude --plugin-dir <這個 repo 的路徑>
```

## 開發

```
claude plugin test .           # 92 個測試，不連網路
claude plugin validate .
```

`tools/parity-fixtures.py` 用真正的指令產生 `hooks/parity.fixtures.ts`：`python -I tools/parity-fixtures.py <statusline 指令> <空的暫存資料夾>`。暫存資料夾在 git repo 裡面時它會拒絕執行；它用自己的 home、config 和暫存資料夾執行指令。

`tsc` 需要 Claude Code 載入 mod 時寫進 `.claude-plugin/types/` 的型別（git 會忽略這個資料夾）：先執行一次 `claude --plugin-dir .` 再離開，然後跑 `tsc --noEmit -p .`。

測試環境（Windows）：Windows Terminal 用 Claude Code 2.1.346；Desktop app 的 Code 分頁和 VS Code 擴充套件用 2.1.345。

## 授權

MIT
