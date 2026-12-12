import { expect, test } from 'claude-code/testing'

import type { Snapshot } from '../types'
import {
  EMPTY,
  NO_SOURCES,
  capEffort,
  effortVarLevel,
  safeText,
  settingsEffortOf,
  thinkingOf,
  windowsOf,
  afterCompact,
  ansi,
  afterLateKept,
  afterLoad,
  bar,
  baseName,
  claudeWorktree,
  cleanName,
  countdown,
  denominator,
  directoryDisplay,
  duration,
  executionMode,
  fixed2,
  foldersUp,
  guiStyle,
  hitRate,
  merge,
  keptValue,
  loadKind,
  modelName,
  paceArrow,
  parseTokens,
  patchLines,
  percent,
  pickModel,
  plain,
  rate,
  readSettings,
  relativeInside,
  report,
  resumeFrom,
  resumeNote,
  rows,
  sizeLabel,
  statusText,
  thinkingOn,
  validBridgeId,
  withUsage,
} from './format'

const NOW = Date.parse('2026-12-11T16:00:00.000Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR

const SNAP: Snapshot = {
  ...EMPTY,
  model: 'claude-opus-5-5',
  effort: 'max',
  tokens: 62_358,
  window: 1_000_000,
  costUsd: 1.234,
  cacheHit: 39,
  limits: [{ kind: 'seven_day', percentUsed: 83, resetsAt: new Date(NOW + 12 * HOUR).toISOString() }],
  branch: 'main',
  isDirty: true,
  cwd: 'D:\\work\\app\\src',
  projectDir: 'D:\\work\\app',
  dirRoot: 'D:\\work\\app',
  startedAt: NOW - 14 * 60_000,
  now: NOW,
}

test('settings: every section but the effort shows by default; false or "false" hides one; an unknown window falls back to 400k', () => {
  const d = readSettings({})
  expect(Object.entries(d.shown).filter(([, on]) => !on).map(([section]) => section)).toEqual(['effort'])
  expect(Object.keys(d.shown)).toHaveLength(14)
  expect(readSettings({ show_effort: true }).shown.effort).toBe(true)
  expect(readSettings({ show_effort: 'true' }).shown.effort).toBe(true)
  expect(readSettings({ show_effort: 'junk' }).shown.effort).toBe(false)
  expect(d.contextWindow).toBe('400k')
  const s = readSettings({ show_cost: false, show_bridge: 'false', show_model: 'junk', context_window: '200k' })
  expect(s.shown.cost).toBe(false)
  expect(s.shown.bridge).toBe(false)
  expect(s.shown.model).toBe(true)
  expect(s.contextWindow).toBe('200k')
  expect(readSettings({ context_window: '1m' }).contextWindow).toBe('400k')
})

test('context window: the variable, then autoCompactWindow, then the setting; each capped at the model window', () => {
  expect(denominator('400k', 1_000_000, {})).toEqual({ tokens: 400_000, source: 'setting' })
  expect(denominator('400k', 200_000, {})).toEqual({ tokens: 200_000, source: 'setting' })
  expect(denominator('model', 1_000_000, {})).toEqual({ tokens: 1_000_000, source: 'model' })
  expect(denominator('model', null, {})).toBe(null)
  expect(denominator('400k', null, {})).toEqual({ tokens: 400_000, source: 'setting' })
  expect(denominator('400k', 1_000_000, { settings: '300000' })).toEqual({ tokens: 300_000, source: 'settings' })
  expect(denominator('400k', 1_000_000, { settings: 'auto' })).toEqual({ tokens: 400_000, source: 'setting' })
  expect(denominator('400k', 1_000_000, { env: '250k', settings: '300000' })).toEqual({ tokens: 250_000, source: 'env' })
  expect(denominator('200k', 1_000_000, { env: '2m' })).toEqual({ tokens: 1_000_000, source: 'env' })
  expect(parseTokens('1.5m')).toBe(1_500_000)
  expect(parseTokens('0')).toBe(null)
  expect(parseTokens('junk')).toBe(null)
  expect(parseTokens(undefined)).toBe(null)
})

test('numbers: the percent rounds and stays in 0..100; the hit rate; thinking; two decimals as Go writes them', () => {
  expect(percent(62_358, { tokens: 400_000, source: 'setting' })).toBe(16)
  expect(percent(500_000, { tokens: 400_000, source: 'setting' })).toBe(100)
  expect(percent(1, null)).toBe(null)
  expect(hitRate({ input_tokens: 10, cache_creation_input_tokens: 30, cache_read_input_tokens: 60 })).toBe(60)
  expect(hitRate({ input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 })).toBe(null)
  expect(thinkingOn(undefined, undefined)).toBe(true)
  expect(thinkingOn(false, undefined)).toBe(false)
  expect(thinkingOn(true, ' 0 ')).toBe(false)
  expect(thinkingOn(true, '8000')).toBe(true)
  expect(fixed2(0.125)).toBe('0.12')
  expect(fixed2(0.625)).toBe('0.62')
  expect(fixed2(0.375)).toBe('0.38')
  expect(fixed2(1.234)).toBe('1.23')
  expect(fixed2(12.5)).toBe('12.50')
  expect(fixed2(0)).toBe('0.00')
})

test('lines: counted from the patch of an edit, or every line of a file Write created; a result without one counts nothing', () => {
  // Claude Code's own counts, read live from the statusLine payload: 'a\nb\nc\n' is 3 lines, 'x\ny' is 2.
  expect(patchLines({ type: 'create', filePath: 'n.txt', content: 'a\nb\nc\n', structuredPatch: [] })).toEqual({ added: 3, removed: 0 })
  expect(patchLines({ type: 'create', filePath: 'n.txt', content: 'x\ny', structuredPatch: [] })).toEqual({ added: 2, removed: 0 })
  expect(patchLines({ type: 'create', filePath: 'n.txt', content: '\n', structuredPatch: [] })).toEqual({ added: 1, removed: 0 })
  expect(patchLines({ type: 'create', filePath: 'n.txt', content: 'a\r\nb', structuredPatch: [] })).toEqual({ added: 2, removed: 0 })
  expect(patchLines({ type: 'create', filePath: 'n.txt', content: '', structuredPatch: [] })).toEqual({ added: 0, removed: 0 })
  expect(patchLines({ type: 'update', filePath: 'n.txt', content: 'same', structuredPatch: [] })).toEqual({ added: 0, removed: 0 })
  const edit = { structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [' a', '-b', '+B', '+c'] }] }
  expect(patchLines(edit)).toEqual({ added: 2, removed: 1 })
  expect(patchLines({ structuredPatch: [] })).toEqual({ added: 0, removed: 0 })
  expect(patchLines({ stdout: 'x' })).toBe(null)
  expect(patchLines(null)).toBe(null)
  expect(patchLines({ structuredPatch: [{ lines: [42, '+ok'] }] })).toEqual({ added: 1, removed: 0 })
})

test('runs: the bar, the effort, the window size and the duration', () => {
  expect(plain(bar(16))).toBe('█░░░░░░░░░')
  expect(plain(bar(100))).toBe('██████████')
  expect(plain(bar(-5))).toBe('░░░░░░░░░░')
  expect(bar(16)[0]?.sgr).toBe('38;2;46;204;113')
  expect(plain(executionMode('max', true, false))).toBe('⚙ max T')
  expect(plain(executionMode('high', false, true))).toBe('⚙ high F')
  expect(executionMode('auto', true, false)).toEqual([])
  expect(executionMode('constructor', true, false)).toEqual([])
  expect(executionMode(null, true, false)).toEqual([])
  expect(plain(sizeLabel(1_000_000, false))).toBe(' 1M')
  expect(sizeLabel(1_000_000, true)[1]?.sgr).toBe('31')
  expect(plain(sizeLabel(200_000, true))).toBe(' 200k')
  expect(sizeLabel(128_000, false)).toEqual([])
  expect(sizeLabel(null, false)).toEqual([])
  expect(duration(283_000)).toBe('4m43s')
  expect(duration(3_600_000)).toBe('60m0s')
  expect(duration(999)).toBe('')
  expect(duration(0)).toBe('')
  expect(duration(Number.NaN)).toBe('')
})

test('limits: the countdown, the 7-day pace, and the use in red from 80 %', () => {
  expect(countdown(NOW + 5 * HOUR + 2 * 60_000 + 30_000, NOW)).toBe('(5h 2m)')
  expect(countdown(NOW + 2 * DAY + 3 * HOUR, NOW)).toBe('(2d 3h)')
  expect(countdown(NOW + 59_000, NOW)).toBe('(0m)')
  expect(countdown(NOW - 1, NOW)).toBe('(now)')
  expect(countdown(null, NOW)).toBe('')
  // Six days and 23 hours left: day 1 expects 14.3 %, so 30 % runs 16 points ahead.
  expect(plain(paceArrow(30, NOW + 6 * DAY + 23 * HOUR, NOW))).toBe('▲16%')
  expect(plain(paceArrow(85, NOW + 5 * HOUR, NOW))).toBe('▼15%')
  expect(plain(paceArrow(100, NOW + HOUR, NOW))).toBe('≈')
  expect(plain(paceArrow(99.9, NOW + HOUR, NOW))).toBe('▼1%')
  expect(paceArrow(50, NOW - 1_000, NOW)).toEqual([])
  expect(plain(rate('7d', { kind: 'seven_day', percentUsed: 85, resetsAt: new Date(NOW + 5 * HOUR + 150_000).toISOString() }, NOW))).toBe('7d:85% ▼15% (5h 2m)')
  expect(plain(rate('5h', { kind: 'five_hour', percentUsed: 12.4 }, NOW))).toBe('5h:12%')
  expect(rate('5h', { kind: 'five_hour', percentUsed: 80 }, NOW)[0]?.sgr).toBe('31')
  expect(rate('5h', undefined, NOW)).toEqual([])
})

test('paths: names, the folder section, and the folders searched for .git', () => {
  expect(baseName('D:\\work\\app\\')).toBe('app')
  expect(baseName('/home/me/app')).toBe('app')
  expect(baseName('D:\\')).toBe('\\')
  expect(baseName('/')).toBe('/')
  expect(relativeInside('D:\\work\\app', 'd:/work/app/src/ui')).toBe('src/ui')
  expect(relativeInside('D:\\work\\app', 'D:\\work\\app')).toBe('')
  expect(relativeInside('D:\\work\\app', 'D:\\work\\apple')).toBe(null)
  expect(relativeInside('/home/me', '/home/Me/x')).toBe(null)
  expect(foldersUp('D:\\work\\app')).toEqual(['D:/work/app', 'D:/work', 'D:/'])
  expect(foldersUp('/home/me')).toEqual(['/home/me', '/home', '/'])
  // A network share: the walk stops at the share, as Go's filepath.Dir does.
  expect(foldersUp('\\\\srv\\share\\repo\\src')).toEqual(['//srv/share/repo/src', '//srv/share/repo', '//srv/share'])
  expect(baseName('\\\\srv\\share\\repo')).toBe('repo')
  expect(baseName('\\\\srv\\share\\')).toBe('\\')
  expect(relativeInside('\\\\srv\\share\\repo', '//srv/share/repo/src')).toBe('src')
  expect(directoryDisplay('\\\\srv\\share\\repo\\src', '\\\\srv\\share\\repo')).toBe('repo/src')
  expect(directoryDisplay('D:\\work\\app\\src', 'D:\\work\\app')).toBe('app/src')
  expect(directoryDisplay('D:\\work\\app', 'D:\\work\\app')).toBe('app')
  expect(directoryDisplay('D:\\other\\x', 'D:\\work\\app')).toBe('x')
  expect(directoryDisplay('D:\\work\\app\\src', null)).toBe('src')
  expect(directoryDisplay(null, null)).toBe('.')
  expect(claudeWorktree('D:\\repo\\.claude\\worktrees\\feat-x')).toBe('feat-x')
  expect(claudeWorktree('D:\\repo\\.claude\\worktrees\\feat-x\\src')).toBe('feat-x')
  expect(claudeWorktree('D:\\repo-feat')).toBe(null)
  expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelName('claude-sonnet-5-5[1m]')).toBe('Sonnet 5.5 (1M context)')
  expect(modelName('claude-opus-4-8[1m]')).toBe('Opus 4.8 (1M context)')
  expect(pickModel('claude-opus-4-8[1m]', 'claude-opus-4-8')).toBe('claude-opus-4-8[1m]')
  expect(pickModel('opus[1m]', 'claude-opus-4-8')).toBe('claude-opus-4-8[1m]')
  expect(pickModel('default', 'claude-sonnet-5-5')).toBe('claude-sonnet-5-5')
  expect(pickModel('claude-opus-5-5', null)).toBe('claude-opus-5-5')
  expect(pickModel(null, null)).toBe(null)
  expect(modelName('claude-3-5-haiku-20241022')).toBe('Haiku 3.5')
  expect(modelName('my-gateway-model')).toBe('my-gateway-model')
})

test('the session name and its Remote Control id are cleaned as the command cleans them', () => {
  expect(cleanName('  edge\tname\u200b ')).toBe('edgename')
  expect(cleanName('圖片附件')).toBe('圖片附件')
  expect(cleanName(42)).toBe('')
  expect(validBridgeId('session_01DemoBridgeId')).toBe(true)
  expect(validBridgeId('bad id!')).toBe(false)
  expect(validBridgeId('x'.repeat(129))).toBe(false)
  expect(validBridgeId(undefined)).toBe(false)
})

test('rows: before the first reply the bar reads 0 %, and cost reads $0.00; the effort shows only when turned on', () => {
  const snap = { ...EMPTY, model: 'claude-opus-5-5', effort: 'xhigh', window: 1_000_000, cwd: 'D:\\work\\app', now: NOW, startedAt: NOW }
  const [one, two] = rows(snap, readSettings({}), {})
  expect(plain(one)).toBe('◆ Opus 5.5 │ ░░░░░░░░░░ 0% 1M │ $0.00')
  expect(plain(two)).toBe('app')
  const [on] = rows(snap, readSettings({ show_effort: true }), {})
  expect(plain(on)).toBe('◆ Opus 5.5 ⚙ xhigh T │ ░░░░░░░░░░ 0% 1M │ $0.00')
})

test('rows: every section hidden leaves two empty rows', () => {
  const off: Record<string, unknown> = {}
  for (const key of Object.keys(readSettings({}).shown)) off[`show_${key}`] = false
  const [one, two] = rows(SNAP, readSettings(off), {})
  expect(one).toEqual([])
  expect(two).toEqual([])
})

test('the colors the desktop app and VS Code draw', () => {
  expect(guiStyle('36')).toEqual({ color: 'cyan' })
  expect(guiStyle('90')).toEqual({ dimColor: true })
  expect(guiStyle('1;31')).toEqual({ color: 'red', weight: 'bold' })
  expect(guiStyle('38;2;114;102;234')).toEqual({ color: '#7266ea' })
  expect(guiStyle(undefined)).toEqual({})
  expect(guiStyle('7')).toEqual({})
})

test('/statusline-mod: the rows, then where the values come from', () => {
  const text = report(SNAP, readSettings({ show_bridge: false, show_effort: true }), { settings: 'auto' }, { git: 'main', session: 'demo', effort: 'max, from the latest reply', thinking: 'on', time: 'counted from the session start' })
  expect(text).toContain('◆ Opus 5.5 ⚙ max T │ █░░░░░░░░░ 16% 1M │ $1.23 ⚡39% │ 14m0s │ 7d:83%')
  expect(text).toContain('⎇ main* │ app/src')
  expect(text).toContain("62,358 tokens, measured against 400,000 tokens, from this mod's context_window setting (400k), as autoCompactWindow is auto")
  expect(text).toContain('Fast mode (F): never shown')
  expect(text).toContain('Time: counted from the session start.')
  expect(text).toContain('Hidden sections: bridge.')
})

test('load kinds: { id } resumes, { messages: [] } or neither clears, { messages } branches, both rewind', () => {
  expect(loadKind({ id: 'a' })).toBe('resume')
  expect(loadKind({ messages: [] })).toBe('clear')
  expect(loadKind({})).toBe('clear')
  expect(loadKind({ messages: [{ role: 'user' }] })).toBe('branch')
  expect(loadKind({ id: 'a', messages: [{ role: 'user' }] })).toBe('rewind')
})

test('after a load: /clear starts over; a resume goes on where Claude Code restores; /branch starts the counts over and keeps the last request; a rewind keeps the counts', () => {
  const s: Snapshot = { ...SNAP, linesAdded: 7, linesRemoved: 2, cacheHit: 60, startedAt: NOW - 300_000 }
  // The engine's start 5 seconds ago is the /clear's own: the time counts from it, not from now.
  const cleared = afterLoad(s, 'clear', { startedAt: NOW - 5_000, context: { window: 1_000_000 } }, NOW, null, s)
  expect([cleared.startedAt, cleared.linesAdded, cleared.linesRemoved, cleared.cacheHit, cleared.tokens]).toEqual([NOW - 5_000, 0, 0, null, null])
  // Resumed a day later: the engine names the first launch; the time goes on from the kept duration.
  const usage = { startedAt: NOW - DAY, context: { tokens: 90_000, window: 200_000 }, cost: { usd: 2.5 } }
  const resumed = afterLoad(s, 'resume', usage, NOW, { added: 3, removed: 1, elapsedMs: 120_000 }, s)
  expect([resumed.startedAt, resumed.linesAdded, resumed.linesRemoved, resumed.cacheHit, resumed.tokens, resumed.window, resumed.costUsd]).toEqual([
    NOW - 120_000,
    3,
    1,
    null,
    90_000,
    200_000,
    2.5,
  ])
  // /branch, as Claude Code counts it: the time from the branch, no lines, a cost of 0; the context and the cache hit stay.
  const branchUsage = { startedAt: NOW - 1_000, context: { window: 1_000_000 }, cost: { usd: 0 } }
  for (const from of [s, { ...EMPTY }]) {
    const branched = afterLoad(from, 'branch', branchUsage, NOW, null, s)
    expect([branched.startedAt, branched.linesAdded, branched.linesRemoved, branched.cacheHit, branched.tokens, branched.costUsd]).toEqual([NOW - 1_000, 0, 0, 60, 62_358, 0])
  }
  // A rewind keeps the time and the lines, also where the conversation starts from an empty snapshot.
  for (const from of [s, { ...EMPTY }]) {
    const same = afterLoad(from, 'rewind', null, NOW, null, s)
    expect([same.startedAt, same.linesAdded, same.linesRemoved, same.cacheHit]).toEqual([NOW - 300_000, 7, 2, 60])
  }
})

test('a kept value that comes back late replaces only a start that was a guess', () => {
  const kept = { added: 4, removed: 1, elapsedMs: 90_000 }
  const usage = { startedAt: NOW - DAY, cost: { usd: 0.3 } }
  const guess: Snapshot = { ...SNAP, startedAt: NOW - 2_000, linesAdded: 0, linesRemoved: 0, isStartGuess: true }
  expect(afterLateKept(guess, usage, kept, NOW)).toMatchObject({ startedAt: NOW - 90_000, linesAdded: 4, linesRemoved: 1, isStartGuess: false })
  // A start the kept value or a fresh start decided, or one not decided yet, stays.
  const known: Snapshot = { ...SNAP, startedAt: NOW - 2_000 }
  expect(afterLateKept(known, usage, kept, NOW)).toBe(known)
  const unset: Snapshot = { ...SNAP, startedAt: null, isStartGuess: true }
  expect(afterLateKept(unset, usage, kept, NOW)).toBe(unset)
})

test('a resume takes the kept counts and duration only where Claude Code restored its own (a cost above 0); else they start over', () => {
  const kept = { added: 3, removed: 1, elapsedMs: 120_000 }
  const old = NOW - DAY
  expect(resumeFrom({ startedAt: old, cost: { usd: 0.3 } }, kept, NOW)).toEqual({ startedAt: NOW - 120_000, linesAdded: 3, linesRemoved: 1, isStartGuess: false })
  expect(resumeNote({ startedAt: old, cost: { usd: 0.3 } }, kept, NOW)).toContain('went on from the 2m0s the conversation kept')
  // Claude Code brought nothing back (a cost of 0): its counts start over, and so do these.
  expect(resumeFrom({ startedAt: old, cost: { usd: 0 } }, kept, NOW)).toEqual({ startedAt: NOW, linesAdded: 0, linesRemoved: 0, isStartGuess: false })
  expect(resumeNote({ startedAt: old, cost: { usd: 0 } }, kept, NOW)).toContain('started over at the resume')
  // Nothing kept: a fresh start counts from the engine's start; a resumed one from now, a guess a late kept value replaces.
  expect(resumeFrom({ startedAt: NOW - 2_000 }, null, NOW)).toEqual({ startedAt: NOW - 2_000, linesAdded: 0, linesRemoved: 0, isStartGuess: false })
  expect(resumeNote({ startedAt: NOW - 2_000 }, null, NOW)).toBe('counted from the session start')
  expect(resumeFrom({ startedAt: old, cost: { usd: 0.3 } }, null, NOW)).toEqual({ startedAt: NOW, linesAdded: 0, linesRemoved: 0, isStartGuess: true })
  expect(resumeNote({ startedAt: old, cost: { usd: 0.3 } }, null, NOW)).toContain('kept no duration')
  expect(resumeFrom(null, kept, NOW)).toEqual({ startedAt: NOW, linesAdded: 0, linesRemoved: 0, isStartGuess: false })
})

test('after a compaction: no request tokens and no cache hit until the next request; the cost read again', () => {
  const s: Snapshot = { ...SNAP, tokens: 63_393, cacheHit: 99, costUsd: 0.37 }
  const after = afterCompact(s, { cost: { usd: 0.43 } })
  expect([after.tokens, after.cacheHit, after.costUsd]).toEqual([0, null, 0.43])
  expect(afterCompact(s, null).costUsd).toBe(0.37)
})

test('the engine figures read again: the cost always; the window and limits stay when the engine has none; tokens fill a gap; the time only from a fresh start', () => {
  const s: Snapshot = { ...SNAP, startedAt: NOW - 60_000, window: 1_000_000, tokens: 50_000, costUsd: 0.4, limits: [{ kind: 'seven_day', percentUsed: 86 }] }
  const again = withUsage(s, { startedAt: NOW - 5_000, context: { window: 200_000, tokens: 9 }, cost: { usd: 0.5 }, rateLimits: [] }, NOW)
  expect([again.startedAt, again.window, again.tokens, again.costUsd, again.limits]).toEqual([NOW - 60_000, 200_000, 50_000, 0.5, [{ kind: 'seven_day', percentUsed: 86 }]])
  // After /clear the snapshot is empty: the engine counts from the clear and names the window and the limits.
  const limits = [{ kind: 'seven_day', percentUsed: 86 }]
  const cleared = withUsage({ ...EMPTY }, { startedAt: NOW - 5_000, context: { window: 1_000_000 }, cost: { usd: 0 }, rateLimits: limits }, NOW)
  expect([cleared.startedAt, cleared.window, cleared.tokens, cleared.costUsd, cleared.limits]).toEqual([NOW - 5_000, 1_000_000, null, 0, limits])
  // A resumed process: the engine names the first launch, and the start decides the time.
  expect(withUsage({ ...EMPTY }, { startedAt: NOW - DAY }, NOW).startedAt).toBeNull()
  expect(withUsage({ ...EMPTY }, null, NOW).startedAt).toBeNull()
})

test('a kept value: three whole counts or nothing', () => {
  expect(keptValue({ added: 2, removed: 0, elapsedMs: 5_000 })).toEqual({ added: 2, removed: 0, elapsedMs: 5_000 })
  const bad = [
    undefined,
    null,
    'x',
    { added: 2, removed: 0 },
    { added: -1, removed: 0, elapsedMs: 0 },
    { added: 1.5, removed: 0, elapsedMs: 0 },
    { added: '2', removed: 0, elapsedMs: 0 },
    { added: 1, removed: 0, elapsedMs: -5 },
  ]
  for (const value of bad) expect(keptValue(value)).toBeNull()
})

test('settings: the rows are drawn on every surface by default; the time moves with each message unless update_every_second', () => {
  const d = readSettings({})
  expect(d.drawnOn).toEqual({ terminal: true, desktop: true, vscode: true })
  expect(d.isLive).toBe(false)
  const s = readSettings({ show_in_terminal: false, show_in_vscode: 'false', update_every_second: true })
  expect(s.drawnOn).toEqual({ terminal: false, desktop: true, vscode: false })
  expect(s.isLive).toBe(true)
})

test('the terminal text: each run in its SGR color with a reset, as the command writes it; control characters dropped', () => {
  expect(ansi([{ text: '◆', sgr: '38;2;114;102;234' }, { text: ' ' }, { text: 'Opus 5.5', sgr: '36' }])).toBe('\u001b[38;2;114;102;234m◆\u001b[0m \u001b[36mOpus 5.5\u001b[0m')
  // A run to copy joins its neighbors of one color: the terminal has no button.
  expect(ansi([{ text: '⇄ demo', sgr: '90', copy: 'demo' }, { text: ' · ', sgr: '90' }])).toBe('\u001b[90m⇄ demo · \u001b[0m')
  // A folder name can hold escape sequences on some systems: none reaches the terminal.
  expect(ansi([{ text: 'a\u001b]8;;http://x\u0007b', sgr: '34' }])).toBe('\u001b[34ma]8;;http://xb\u001b[0m')
  expect(ansi([])).toBe('')
})

test('text from a file loses the characters that reorder or hide what follows it', () => {
  expect(safeText('a\u202eb\u2066c\u200fd\u061ce\u2028f\u0007g')).toBe('abcdefg')
  expect(ansi([{ text: 'x\u202ey', sgr: '34' }])).toBe('\u001b[34mxy\u001b[0m')
})

test('effort from the settings: the variable, then the model setting, then effortLevel; held under maxEffortLevel', () => {
  const src = { ...NO_SOURCES, effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-5': { effortLevel: 'max' }, sonnet: { effortLevel: 'low' } } }
  expect(settingsEffortOf(src, ['claude-opus-5-5'])).toBe('max')
  // A model chosen with [1m] takes the setting of its name without it.
  expect(settingsEffortOf(src, ['claude-opus-5-5[1m]'])).toBe('max')
  expect(settingsEffortOf(src, [null, 'sonnet'])).toBe('low')
  expect(settingsEffortOf(src, ['claude-haiku-5-5'])).toBe('xhigh')
  expect(settingsEffortOf({ ...src, maxEffortLevel: 'high' }, ['claude-opus-5-5'])).toBe('high')
  // The variable stands over the settings; auto, unset and an unknown value name no level.
  expect(settingsEffortOf({ ...src, effortVar: ' MEDIUM ' }, ['claude-opus-5-5'])).toBe('medium')
  expect(settingsEffortOf({ ...src, effortVar: 'max', maxEffortLevel: 'high' }, ['claude-opus-5-5'])).toBe('high')
  expect(settingsEffortOf({ ...src, effortVar: 'auto' }, ['claude-opus-5-5'])).toBe(null)
  expect(settingsEffortOf({ ...src, effortVar: 'unset' }, ['claude-opus-5-5'])).toBe(null)
  expect(settingsEffortOf({ ...src, effortVar: 'turbo' }, ['claude-opus-5-5'])).toBe(null)
  expect(settingsEffortOf({ ...src, effortVar: '' }, ['claude-opus-5-5'])).toBe('max')
  expect(settingsEffortOf(NO_SOURCES, ['claude-opus-5-5'])).toBe(null)
  expect(effortVarLevel({ ...NO_SOURCES, effortVar: 'High' })).toBe('high')
  expect(effortVarLevel({ ...NO_SOURCES, effortVar: 'auto' })).toBe(null)
})

test('maxEffortLevel: a level above it drops to it; a level or a cap it does not know passes', () => {
  expect(capEffort('max', 'high')).toBe('high')
  expect(capEffort('low', 'high')).toBe('low')
  expect(capEffort('high', 'high')).toBe('high')
  expect(capEffort('max', ' XHIGH ')).toBe('xhigh')
  expect(capEffort('turbo', 'high')).toBe('turbo')
  expect(capEffort('max', 'huge')).toBe('max')
  expect(capEffort('max', undefined)).toBe('max')
  expect(capEffort(null, 'high')).toBe(null)
})

test('the window and thinking from the sources', () => {
  expect(windowsOf({ ...NO_SOURCES, autoCompactWindow: 200000, windowVar: '300000' })).toEqual({ env: '300000', settings: '200000' })
  expect(windowsOf({ ...NO_SOURCES, autoCompactWindow: { size: 1 } })).toEqual({ env: undefined, settings: undefined })
  expect(thinkingOf(NO_SOURCES)).toBe(true)
  expect(thinkingOf({ ...NO_SOURCES, alwaysThinkingEnabled: false })).toBe(false)
  expect(thinkingOf({ ...NO_SOURCES, thinkingVar: ' 0 ' })).toBe(false)
})

test('the terminal status line: the command keeps its rows, the mod adds its own under them; too few rows leave the command whole', () => {
  const mine = ['M1', 'M2']
  expect(statusText('C1\nC2\n', mine, 5)).toBe('C1\nC2\nM1\nM2')
  expect(statusText('C1\r\nC2', mine, 5)).toBe('C1\nC2\nM1\nM2')
  expect(statusText(null, mine, 5)).toBe('M1\nM2')
  expect(statusText('', mine, 5)).toBe('M1\nM2')
  // Four rows do not fit in three: the command's two stay as they are, the mod's are left out.
  expect(statusText('C1\nC2', mine, 3)).toBeNull()
  // With no command, the mod's rows are cut at what fits.
  expect(statusText(null, mine, 1)).toBe('M1')
  expect(statusText(null, mine, 0)).toBeNull()
  // No rows of the mod: the command's output goes on unchanged.
  expect(statusText('C1', [], 5)).toBeNull()
})

test('the session name and the Remote Control id are marked to copy; nothing else is', () => {
  const [one, two] = rows({ ...SNAP, peerName: 'demo', bridgeId: 'session_01DEMO' }, readSettings({}), {})
  expect(one.some(run => run.copy !== undefined)).toBe(false)
  expect(two.filter(run => run.copy !== undefined).map(run => [run.text, run.copy])).toEqual([
    ['⇄ demo', 'demo'],
    ['bridge:session_01DEMO', 'session_01DEMO'],
  ])
  expect(plain(two)).toContain('⇄ demo · bridge:session_01DEMO')
  // merge keeps a run to copy apart from its neighbors of the same color.
  expect(merge(two).filter(run => run.copy !== undefined)).toHaveLength(2)
})

test('/statusline-mod: where the rows are drawn and how the time moves', () => {
  const notes = { git: 'main', session: 'demo', effort: 'max', thinking: 'on', time: 'counted from the session start' }
  const off = report(SNAP, readSettings({ show_in_terminal: false }), {}, notes)
  expect(off).toContain('Drawn in: the desktop app, VS Code.')
  expect(off).toContain('The time moves with each message')
  expect(report(SNAP, readSettings({ update_every_second: true }), {}, notes)).toContain('The time moves every second')
  expect(report(SNAP, readSettings({ show_in_terminal: false, show_in_desktop: false, show_in_vscode: false }), {}, notes)).toContain('Drawn in: nowhere')
})
