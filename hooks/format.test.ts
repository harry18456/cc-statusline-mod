import { expect, test } from 'claude-code/testing'

import type { Snapshot } from '../types'
import {
  EMPTY,
  bar,
  chooseStatusLine,
  countdown,
  denominator,
  dirLabel,
  duration,
  gauge,
  hitRate,
  isWorktree,
  limitLabel,
  modelName,
  namesCommand,
  pace,
  parseTokens,
  percent,
  readSettings,
  report,
  sizeLabel,
  sortLimits,
  statusText,
  terminalLines,
} from './format.ts'

const NOW = Date.parse('2026-12-11T16:00:00.000Z')

/** A session 14 minutes in, 62,358 tokens of context, 5h and 7d buckets, a dirty main branch. */
const SNAP: Snapshot = {
  ...EMPTY,
  model: 'claude-opus-5-5',
  effort: 'high',
  tokens: 62_358,
  window: 1_000_000,
  costUsd: 1.234,
  cacheHit: 39,
  limits: [
    { kind: 'seven_day', percentUsed: 83, resetsAt: '2026-12-12T04:00:00.000Z' },
    { kind: 'five_hour', percentUsed: 20, resetsAt: '2026-12-11T18:30:00.000Z' },
  ],
  branch: 'main',
  isDirty: true,
  root: 'D:\\work\\app',
  cwd: 'D:\\work\\app\\src',
  startedAt: NOW - 14 * 60_000 - 5_000,
  now: NOW,
}

const DEFAULTS = readSettings({})

function plain(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, '')
}

test('settings: defaults, overrides, and values outside the choices', async () => {
  expect(DEFAULTS.terminalMode).toBe('auto')
  expect(DEFAULTS.contextWindow).toBe('400k')
  expect(DEFAULTS.besidePrompt).toBe(true)
  expect(Object.values(DEFAULTS.sections).every(Boolean)).toBe(true)

  const set = readSettings({ terminal_mode: 'both', context_window: 'model', show_cost: false, show_dir: 'false', beside_prompt: false })
  expect(set.terminalMode).toBe('both')
  expect(set.contextWindow).toBe('model')
  expect(set.sections.cost).toBe(false)
  expect(set.sections.dir).toBe(false)
  expect(set.sections.git).toBe(true)
  expect(set.besidePrompt).toBe(false)

  const odd = readSettings({ terminal_mode: 'sideways', context_window: 123, show_model: 'maybe' })
  expect(odd.terminalMode).toBe('auto')
  expect(odd.contextWindow).toBe('400k')
  expect(odd.sections.model).toBe(true)
})

test('token counts read with k and m suffixes', async () => {
  expect(parseTokens('400000')).toBe(400_000)
  expect(parseTokens('400k')).toBe(400_000)
  expect(parseTokens(' 1M ')).toBe(1_000_000)
  expect(parseTokens('1.5m')).toBe(1_500_000)
  expect(parseTokens('0')).toBeNull()
  expect(parseTokens('lots')).toBeNull()
  expect(parseTokens('')).toBeNull()
  expect(parseTokens(undefined)).toBeNull()
})

test('the denominator: the variable, then the setting, capped at the model window', async () => {
  expect(denominator('400k', 1_000_000, undefined)).toEqual({ tokens: 400_000, source: 'setting' })
  expect(denominator('400k', 200_000, undefined)).toEqual({ tokens: 200_000, source: 'setting' })
  expect(denominator('200k', 1_000_000, undefined)).toEqual({ tokens: 200_000, source: 'setting' })
  expect(denominator('model', 1_000_000, undefined)).toEqual({ tokens: 1_000_000, source: 'model' })
  expect(denominator('400k', 1_000_000, '300000')).toEqual({ tokens: 300_000, source: 'env' })
  expect(denominator('model', 1_000_000, '300k')).toEqual({ tokens: 300_000, source: 'env' })
  expect(denominator('400k', 1_000_000, 'junk')).toEqual({ tokens: 400_000, source: 'setting' })
  expect(denominator('400k', null, undefined)).toEqual({ tokens: 400_000, source: 'setting' })
  expect(denominator('model', null, undefined)).toBeNull()
})

test('percent rounds as Claude Code does and stays within 0..100', async () => {
  // 62,358 / 400k = 15.6 %: Claude Code's own status line showed 16 %.
  expect(percent(62_358, { tokens: 400_000, source: 'setting' })).toBe(16)
  // 65,275 / 1M = 6.53 %: the engine's used_percentage was 7.
  expect(percent(65_275, { tokens: 1_000_000, source: 'model' })).toBe(7)
  expect(percent(500_000, { tokens: 400_000, source: 'setting' })).toBe(100)
  expect(percent(null, { tokens: 400_000, source: 'setting' })).toBeNull()
  expect(percent(10, null)).toBeNull()
})

test('sizes, bars and the cache hit rate', async () => {
  expect(sizeLabel(400_000)).toBe('400k')
  expect(sizeLabel(200_000)).toBe('200k')
  expect(sizeLabel(1_000_000)).toBe('1M')
  expect(sizeLabel(1_500_000)).toBe('1.5M')
  expect(bar(16)).toBe('█░░░░░░░░░')
  expect(bar(99)).toBe('█████████░')
  expect(bar(0)).toBe('░░░░░░░░░░')
  expect(bar(100)).toBe('██████████')
  expect(bar(50, 5)).toBe('██░░░')
  // The round-2 turn: 2 uncached + 37,966 written + 24,390 read = 39 % read from the cache.
  expect(hitRate({ input_tokens: 2, cache_creation_input_tokens: 37_966, cache_read_input_tokens: 24_390 })).toBe(39)
  expect(hitRate({ input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 })).toBeNull()
})

test('durations and countdowns', async () => {
  expect(duration(999)).toBeNull()
  expect(duration(1_000)).toBe('1s')
  expect(duration(59_999)).toBe('59s')
  expect(duration(60_000)).toBe('1m')
  expect(duration(3_600_000)).toBe('1h0m')
  expect(duration(5_000_000)).toBe('1h23m')
  expect(countdown('2026-12-11T18:30:00.000Z', NOW)).toBe('2h 30m')
  expect(countdown('2026-12-14T19:00:00.000Z', NOW)).toBe('3d 3h')
  expect(countdown('2026-12-11T16:05:30.000Z', NOW)).toBe('5m')
  expect(countdown('2026-12-11T15:00:00.000Z', NOW)).toBe('now')
  expect(countdown(undefined, NOW)).toBeNull()
  expect(countdown('soon', NOW)).toBeNull()
})

test('the 7-day pace compares use with an even pace, day by day', async () => {
  const reset = (hoursLeft: number) => new Date(NOW + hoursLeft * 3_600_000).toISOString()
  // 12 h left: day 7 of 7 expects 100 %.
  expect(pace({ kind: 'seven_day', percentUsed: 83, resetsAt: reset(12) }, NOW)).toEqual({ dir: 'under', points: 17 })
  // 5.5 days left: day 2 expects 28.57 %.
  expect(pace({ kind: 'seven_day', percentUsed: 40, resetsAt: reset(132) }, NOW)).toEqual({ dir: 'over', points: 11 })
  // Under one point of deviation still shows as 1.
  expect(pace({ kind: 'seven_day', percentUsed: 28.5, resetsAt: reset(132) }, NOW)).toEqual({ dir: 'under', points: 1 })
  expect(pace({ kind: 'five_hour', percentUsed: 50, resetsAt: reset(2) }, NOW)).toBeNull()
  expect(pace({ kind: 'seven_day', percentUsed: 50 }, NOW)).toBeNull()
  expect(pace({ kind: 'seven_day', percentUsed: 50, resetsAt: reset(-1) }, NOW)).toBeNull()
  expect(pace({ kind: 'seven_day', percentUsed: 50, resetsAt: reset(24 * 8) }, NOW)).toBeNull()
})

test('limit labels and their order', async () => {
  expect(limitLabel('five_hour')).toBe('5h')
  expect(limitLabel('seven_day')).toBe('7d')
  expect(limitLabel('seven_day_opus')).toBe('7d opus')
  expect(limitLabel('monthly_extra')).toBe('monthly extra')
  const kinds = sortLimits([{ kind: 'seven_day_opus', percentUsed: 1 }, { kind: 'seven_day', percentUsed: 1 }, { kind: 'five_hour', percentUsed: 1 }]).map(l => l.kind)
  expect(kinds).toEqual(['five_hour', 'seven_day', 'seven_day_opus'])
})

test('model ids become short names; other names stay as given', async () => {
  expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelName('claude-opus-5-5[1m]')).toBe('Opus 5.5')
  expect(modelName('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
  expect(modelName('claude-opus-4-20250514')).toBe('Opus 4')
  expect(modelName('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5')
  expect(modelName('us.anthropic.claude-haiku-5-5-v1:0')).toBe('Haiku 5.5')
  expect(modelName('Opus 5.5')).toBe('Opus 5.5')
  expect(modelName('my-model[1m]')).toBe('my-model')
  expect(modelName('')).toBeNull()
  expect(modelName(null)).toBeNull()
})

test('folders: the project name, then the path below it, whatever the drive letter case', async () => {
  expect(dirLabel('D:\\work\\app', 'd:\\work\\app\\src\\ui')).toBe('app/src/ui')
  expect(dirLabel('D:\\work\\app', 'D:\\work\\app')).toBe('app')
  expect(dirLabel('D:\\work\\app', 'D:\\other\\place')).toBe('place')
  expect(dirLabel('/home/me/app', '/home/me/app/lib')).toBe('app/lib')
  // A filesystem or drive root has no folder name: the whole path shows.
  expect(dirLabel('/', '/')).toBe('/')
  expect(dirLabel('/', '/tmp')).toBe('/tmp')
  expect(dirLabel('D:\\', 'D:\\work')).toBe('D:/work')
  expect(dirLabel('/home/me/app', '/home/me/application')).toBe('application')
  expect(dirLabel(null, '/tmp/x')).toBe('x')
  expect(dirLabel(null, null)).toBeNull()
  expect(isWorktree('D:\\work\\app-wt', 'D:\\work\\app')).toBe('app-wt')
  expect(isWorktree('D:\\work\\app', 'd:/work/app')).toBeNull()
  expect(isWorktree('/x/app', null)).toBeNull()
})

test('the terminal rows, colored, in the order the statusline command uses', async () => {
  const rows = terminalLines(SNAP, DEFAULTS, undefined)
  expect(rows.length).toBe(2)
  expect(rows[0]).toContain('\u001b[')
  expect(plain(rows[0] ?? '')).toBe('◆ Opus 5.5 ⚙ high │ █░░░░░░░░░ 16% 400k │ $1.23 ⚡39% │ 14m │ 5h:20% (2h 30m) 7d:83% ▼17% (12h 0m)')
  expect(plain(rows[1] ?? '')).toBe('⎇ main* │ app/src')
})

test('a section turned off leaves its row, or the whole row, out', async () => {
  const set = readSettings({ show_cost: false, show_limits: false, show_git: false, show_dir: false })
  const rows = terminalLines(SNAP, set, undefined).map(plain)
  expect(rows).toEqual(['◆ Opus 5.5 ⚙ high │ █░░░░░░░░░ 16% 400k │ 14m'])
  const none = readSettings({ show_model: false, show_context: false, show_cost: false, show_time: false, show_limits: false, show_git: false, show_dir: false })
  expect(terminalLines(SNAP, none, undefined)).toEqual([])
  expect(statusText(SNAP, none, undefined, 'full')).toBe('')
})

test('before the first reply: no context, no effort, no cache rate', async () => {
  const fresh: Snapshot = { ...EMPTY, model: 'claude-opus-5-5', costUsd: 0, root: '/w/app', cwd: '/w/app', startedAt: NOW, now: NOW }
  expect(terminalLines(fresh, DEFAULTS, undefined).map(plain)).toEqual(['◆ Opus 5.5 │ $0.00', 'app'])
  // The desktop app's short line leaves a zero cost out.
  expect(statusText(fresh, DEFAULTS, undefined, 'compact')).toBe('Opus 5.5 · app')
})

test('one-line status: short for the desktop app, fuller for VS Code', async () => {
  expect(statusText(SNAP, DEFAULTS, undefined, 'compact')).toBe('Opus 5.5 high · ctx 16% · $1.23 · 5h 20% 7d 83% ▼17% · ⎇ main* · 14m · app/src')
  expect(statusText(SNAP, DEFAULTS, undefined, 'full')).toBe(
    '◆ Opus 5.5 ⚙ high · █░░░░░░░░░ 16% 400k · $1.23 ⚡39% · 5h:20% (2h 30m) 7d:83% ▼17% (12h 0m) · ⎇ main* · 14m · app/src',
  )
  // The most useful part fits in the 40 characters the desktop app keeps when crowded.
  expect(statusText(SNAP, DEFAULTS, undefined, 'compact').slice(0, 40)).toContain('ctx 16%')
})

test('the context window setting and the variable change the percent', async () => {
  expect(statusText(SNAP, readSettings({ context_window: 'model' }), undefined, 'compact')).toContain('ctx 6%')
  expect(statusText(SNAP, readSettings({ context_window: '200k' }), undefined, 'compact')).toContain('ctx 31%')
  expect(statusText(SNAP, DEFAULTS, '100000', 'compact')).toContain('ctx 62%')
  const full = { ...SNAP, tokens: 380_000 }
  expect(plain(terminalLines(full, DEFAULTS, undefined)[0] ?? '')).toContain('95% ⚠ 400k')
})

test('the desktop gauge', async () => {
  expect(gauge(SNAP, DEFAULTS, undefined)).toEqual({ text: '░░░░░ 16%', color: '#22c55e' })
  expect(gauge({ ...SNAP, tokens: 300_000 }, DEFAULTS, undefined)).toEqual({ text: '███░░ 75%', color: '#eab308' })
  expect(gauge({ ...SNAP, tokens: null }, DEFAULTS, undefined)).toBeNull()
})

test('the terminal: which rows each mode keeps', async () => {
  const mine = 'MOD'
  // auto: the command's output when the settings name a command, else the mod's rows.
  expect(chooseStatusLine('auto', 'CMD', true, false, mine)).toEqual({ kind: 'pass' })
  expect(chooseStatusLine('auto', null, true, false, mine)).toEqual({ kind: 'pass' })
  expect(chooseStatusLine('auto', null, false, false, mine)).toEqual({ kind: 'text', text: 'MOD' })
  // Not known whether a command is set: output seen, or a managed command, counts as one.
  expect(chooseStatusLine('auto', 'CMD', null, false, mine)).toEqual({ kind: 'pass' })
  expect(chooseStatusLine('auto', null, null, true, mine)).toEqual({ kind: 'pass' })
  expect(chooseStatusLine('auto', null, null, false, mine)).toEqual({ kind: 'text', text: 'MOD' })
  expect(chooseStatusLine('mod', 'CMD', true, false, mine)).toEqual({ kind: 'text', text: 'MOD' })
  expect(chooseStatusLine('command', null, false, false, mine)).toEqual({ kind: 'pass' })
  expect(chooseStatusLine('both', 'CMD\n', true, false, mine)).toEqual({ kind: 'text', text: 'CMD\nMOD' })
  expect(chooseStatusLine('both', null, true, false, mine)).toEqual({ kind: 'text', text: 'MOD' })
  expect(chooseStatusLine('both', 'CMD', true, false, '')).toEqual({ kind: 'text', text: 'CMD' })
  expect(chooseStatusLine('mod', 'CMD', true, false, '')).toEqual({ kind: 'text', text: null })
})

test('a statusLine setting names a command only with a command string', async () => {
  expect(namesCommand({ type: 'command', command: 'statusline.exe' })).toBe(true)
  expect(namesCommand({ type: 'command', command: '  ' })).toBe(false)
  expect(namesCommand({ type: 'command' })).toBe(false)
  expect(namesCommand(undefined)).toBe(false)
  expect(namesCommand('statusline.exe')).toBe(false)
})

test('/statusline-mod explains the denominator and the settings', async () => {
  const text = report(SNAP, readSettings({ show_dir: false }), undefined, true)
  expect(text).toContain('Context: 62,358 tokens, measured against 400k, from the context_window setting (400k); the model\'s window is 1M.')
  expect(text).toContain('Terminal: auto (statusLine command: set).')
  expect(text).toContain('Hidden sections: dir.')
  expect(report(SNAP, DEFAULTS, '300000', null)).toContain('measured against 300k, from CLAUDE_CODE_AUTO_COMPACT_WINDOW')
  expect(report(EMPTY, DEFAULTS, undefined, null)).toContain('Context: no response yet')
})
