import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const START = Date.parse('2026-12-11T16:00:00.000Z')
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 140 }
const HOME = 'C:\\Users\\demo'
const LIST = 'c:/users/demo/.claude/sessions'

type Copy = { vcs: string; root: string; mainRoot: string | null; revision: string | null; branch: string | null; defaultBranch: string | null; remote: string | null }

/** What the engine beneath the mod holds; a test changes it between events. */
type World = {
  surfaces: string[]
  settings: Record<string, unknown>
  env: Record<string, string>
  /** Files by lower-case path with `/`: the session list and `.git` folders. */
  files: Record<string, string>
  cwd: string
  root: string
  copy: Copy | null
  changes: { path: string; state: string }[]
  vcsFails: boolean
  agentType?: string
  sessionId: string
  model: string
  startedAt: number
  /** The engine's cost ledger; above 0 at the start where Claude Code restored a resumed session's counts. */
  costUsd?: number
}

const key = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

const ENTRY = { sessionId: 'sess-1', name: 'demo', bridgeSessionId: 'session_01DEMO', updatedAt: 5 }

function engine(on: On, given: Partial<World> = {}) {
  const world: World = {
    surfaces: ['desktop'],
    settings: {},
    env: { USERPROFILE: HOME },
    files: { [`${LIST}/1.json`]: JSON.stringify(ENTRY), 'd:/work/app/.git': '' },
    cwd: 'D:\\work\\app\\src',
    root: 'D:\\work\\app',
    copy: { vcs: 'git', root: 'D:\\work\\app', mainRoot: null, revision: '0123456789abcdef', branch: 'main', defaultBranch: 'main', remote: null },
    changes: [{ path: 'a.ts', state: 'modified' }],
    vcsFails: false,
    sessionId: 'sess-1',
    model: 'claude-opus-5-5',
    startedAt: START,
    ...given,
  }
  /** How often the mod asked git for the changes and listed the session folder. */
  const calls = { status: 0, list: 0 }
  const clock = mock.clock(on, { now: START })
  mock.env(on, world.env)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('command.register', () => ({ value: { command: 'statusline-mod' } }) as never)
  // A read of one key is the read of the whole object: the engine picks the key from it.
  on('settings.read', () => ({ value: world.settings }) as never)
  on('session.model', () => ({ value: world.model }) as never)
  on('session.id', () => ({ value: world.sessionId }) as never)
  on('session.info', () => ({ value: { transcriptPath: 'x.jsonl', platform: 'windows', ...(world.agentType === undefined ? {} : { agentType: world.agentType }) } }) as never)
  on('session.usage', () => {
    const cost = world.costUsd === undefined ? {} : { cost: { usd: world.costUsd } }
    return { value: { startedAt: world.startedAt, context: { window: 1_000_000 }, rateLimits: [], ...cost } } as never
  })
  // A test raises this event itself, with its whole input; the stand-in gives the event's own result.
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }) as never)
  on('session.root', () => ({ value: world.root }) as never)
  on('session.cwd', () => ({ value: world.cwd }) as never)
  on('session.surfaces', () => ({ value: world.surfaces }) as never)
  on('fs.exists', (_, e) => ({ value: key(e.path) in world.files }) as never)
  on('fs.list', (_, e) => {
    calls.list += 1
    const dir = key(e.path)
    const names = Object.keys(world.files).filter(path => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/'))
    if (names.length === 0) throw new Error('ENOENT')
    return { value: names.map(path => ({ name: path.slice(dir.length + 1), kind: 'file', size: (world.files[path] ?? '').length, mtimeMs: 0 })) } as never
  })
  on('fs.read', (_, e) => {
    const text = world.files[key(e.path)]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('vcs.detect', () => {
    if (world.vcsFails) throw new Error('git is not installed')
    return world.copy
  })
  on('vcs.status', () => {
    calls.status += 1
    return { changes: world.changes, unpublished: 0 } as never
  })
  // One model request: no chunks, a hit rate of 60 / (10 + 30 + 60) = 60 %.
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'OK',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 30, cache_read_input_tokens: 60 },
    } as never
  })
  on('turn.complete', () => ({ text: 'OK' }))
  return { clock, world, calls }
}

const MEASURE = {
  context: { tokens: 62_358, window: 1_000_000, percent: 6 },
  rateLimits: [{ kind: 'seven_day', percentUsed: 83, resetsAt: '2026-12-12T04:00:00.000Z', source: 'api' }],
  cost: { usd: 1.234 },
  changed: ['context', 'rateLimits', 'cost'],
} as never

const STEP = { turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'max', messageCount: 1 }
const TURN = { answer: 'OK', durationMs: 1_000, isAborted: false, turnId: 't1', reason: 'answer' }

async function startSession($: Engine, eng: ReturnType<typeof engine>, surface = 'desktop') {
  await $.session.start({ cwd: eng.world.cwd, surface, isInteractive: true } as never)
  await $.session.measure(MEASURE)
  await eng.clock.settle()
}

/** Runs one model request through the mod and the stand-in beneath it. */
async function step($: Engine, e: object) {
  const stream = $.turn.step(e as never)
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
  return read.value
}

function textOf(node: unknown): string {
  if (typeof node === 'string') return node
  if (typeof node !== 'object' || node === null) return ''
  const n = node as { text?: unknown; children?: unknown }
  if (Array.isArray(n.children) && n.children.length > 0) return n.children.map(textOf).join('')
  return typeof n.text === 'string' ? n.text : ''
}

/** Every Text's props in the tree, outermost first. */
function textProps(node: unknown, out: Record<string, unknown>[]) {
  if (typeof node !== 'object' || node === null) return
  const n = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown }
  if (n.type === 'Text') out.push(n.props ?? {})
  if (Array.isArray(n.children)) for (const child of n.children) textProps(child, out)
}

/** The rows the band draws on `surface`, as plain text, and every Text's props; none when the mod leaves the band alone. */
async function band($: Engine, surface: 'terminal' | 'desktop' | 'vscode', props: object = {}) {
  const ui = await $.ui.mount({ plugin: 'statusline-mod', surface, component: 'AbovePrompt', props: { ...BAND, ...props } } as never)
  const tree = (await ui.drawn().catch(() => null)) as { type?: unknown; children?: unknown } | null
  await ui.unmount()
  const rows: string[] = []
  const colors: Record<string, unknown>[] = []
  if (tree?.type === 'Box' && Array.isArray(tree.children)) {
    for (const row of tree.children) {
      rows.push(textOf(row))
      textProps(row, colors)
    }
  }
  return { rows, colors }
}

test('the desktop app: the two rows above the prompt, as the statusline command draws them', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await step($, STEP)

  const { rows, colors } = await band($, 'desktop')
  // No time section: under one second the command leaves it out.
  expect(rows[0]).toBe('◆ Opus 5.5 ⚙ max T │ █░░░░░░░░░ 16% 1M │ $1.23 ⚡60% │ 7d:83% ▼17% (12h 0m)')
  expect(rows[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')
  expect(colors).toContainEqual({ color: 'cyan' })
  // SGR 1 is a true bold: the max effort is drawn with `weight: 'bold'`.
  expect(colors.some(p => p.color === 'red' && p.weight === 'bold')).toBe(true)
  expect(colors).toContainEqual({ dimColor: true })
  expect(colors).toContainEqual({ mono: true })
})

test('VS Code draws the same rows; a terminal keeps the band, and a survey keeps it too', async ($, on) => {
  const eng = engine(on, { surfaces: ['vscode', 'terminal'] })
  await startSession($, eng, 'vscode')

  expect((await band($, 'vscode')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')
  expect((await band($, 'terminal')).rows).toEqual([])
  expect((await band($, 'desktop', { hasSurvey: true })).rows).toEqual([])
})

test('the time counts seconds while the desktop app is attached', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await eng.clock.advance(65_000)
  await eng.clock.settle()

  expect((await band($, 'desktop')).rows[0]).toContain('│ 1m5s │')
})

test('effort: the settings until the first reply, then the reply; a subagent changes nothing', async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-5': { effortLevel: 'medium' } } } })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ medium T │')

  await step($, { ...STEP, effort: 'high' })
  await step($, { ...STEP, model: 'claude-haiku-5-5', effort: 'low', agentId: 'a1' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')
})

test('settings Claude Code reads: thinking off drops the T, autoCompactWindow moves the percent', async ($, on) => {
  const eng = engine(on, { settings: { alwaysThinkingEnabled: false, autoCompactWindow: 200_000 } })
  await startSession($, eng)
  await step($, STEP)

  // 62,358 of 200k is 31 %.
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max │ ███░░░░░░░ 31% 1M │')
})

test('a CLAUDE_CODE_AUTO_COMPACT_WINDOW variable wins over the settings', async ($, on) => {
  const eng = engine(on, { env: { USERPROFILE: HOME, CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, settings: { autoCompactWindow: 200_000 } })
  await startSession($, eng)

  expect((await band($, 'desktop')).rows[0]).toContain('██████░░░░ 62% 1M')
})

test('git: untracked files alone leave no *; a detached HEAD shows the short commit id', async ($, on) => {
  const eng = engine(on, { changes: [{ path: 'new.txt', state: 'untracked' }] })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main │ app/src │ ⇄ demo · bridge:session_01DEMO')

  eng.world.copy = { ...(eng.world.copy as Copy), branch: null }
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toContain('⎇ 0123456 │')
})

test('git missing or failing: no branch outside a repository, the last branch kept when git fails', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  eng.world.vcsFails = true
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toContain('⎇ main* │')

  eng.world.vcsFails = false
  eng.world.copy = null
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toBe('app/src │ ⇄ demo · bridge:session_01DEMO')
})

test('the folder section looks up for .git when the project folder is where the session runs', async ($, on) => {
  const eng = engine(on, { root: 'D:\\work\\app\\src' })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[1]).toContain('│ app/src │')

  eng.world.files = { [`${LIST}/1.json`]: JSON.stringify(ENTRY) }
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toContain('│ src │')
})

test('the session list: the newest entry of this session wins, others are ignored, no list shows no name', async ($, on) => {
  const eng = engine(on, {
    files: {
      [`${LIST}/1.json`]: JSON.stringify({ ...ENTRY, name: 'older', updatedAt: 1 }),
      [`${LIST}/2.json`]: JSON.stringify({ ...ENTRY, name: 'newer', bridgeSessionId: undefined, updatedAt: 9 }),
      [`${LIST}/3.json`]: JSON.stringify({ sessionId: 'someone-else', name: 'not mine', updatedAt: 99 }),
      [`${LIST}/4.json`]: '{ not json',
      'd:/work/app/.git': '',
    },
  })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ newer')

  eng.world.files = { 'd:/work/app/.git': '' }
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src')
})

test('CLAUDE_CONFIG_DIR is read before ~/.claude, as the command reads it', async ($, on) => {
  const eng = engine(on, {
    env: { USERPROFILE: HOME, CLAUDE_CONFIG_DIR: 'E:\\cfg' },
    files: { 'e:/cfg/sessions/7.json': JSON.stringify({ ...ENTRY, name: 'from-config-dir' }), [`${LIST}/1.json`]: JSON.stringify(ENTRY), 'd:/work/app/.git': '' },
  })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[1]).toContain('⇄ from-config-dir · bridge:session_01DEMO')
})

test('an agent the session runs as, and a worktree Claude Code made', async ($, on) => {
  const eng = engine(on, { agentType: 'reviewer' })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[1]).toContain('│ app/src │ ⚙ reviewer │')

  eng.world.root = 'D:\\work\\app\\.claude\\worktrees\\feat-x'
  eng.world.cwd = 'D:\\work\\app\\.claude\\worktrees\\feat-x'
  eng.world.files = { ...eng.world.files, 'd:/work/app/.claude/worktrees/feat-x/.git': '' }
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toContain('│ feat-x │ ⚙ worktree:feat-x │')
})

test('lines: Edit and Write results add up; a refused or held edit counts nothing', async ($, on) => {
  const eng = engine(on)
  const patch = (lines: string[]) => ({ structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }] })
  let answer: object = { result: patch(['-a', '+b', '+c']) }
  on('tool.call', { tool: 'Edit' }, () => answer as never)
  on('tool.call', { tool: 'Write' }, () => ({ result: { type: 'create', filePath: 'D:\\work\\app\\b.ts', content: 'x\ny', structuredPatch: [], originalFile: null } }) as never)
  await startSession($, eng)

  await $.tool.call({ tool: 'Edit', file_path: 'D:\\work\\app\\a.ts', old_string: 'a', new_string: 'b\nc' } as never)
  await $.tool.call({ tool: 'Write', file_path: 'D:\\work\\app\\b.ts', content: 'x\ny' } as never)
  answer = { deny: 'no' }
  await $.tool.call({ tool: 'Edit', file_path: 'D:\\work\\app\\a.ts', old_string: 'b', new_string: 'z' } as never)
  answer = { result: { ...patch(['-q', '+r']), staged: true } }
  await $.tool.call({ tool: 'Edit', file_path: 'D:\\work\\app\\a.ts', old_string: 'q', new_string: 'r' } as never)

  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ +4/-1 │ app/src │ ⇄ demo · bridge:session_01DEMO')
})

test('hidden sections leave the rows', { options: { show_cost: false, show_cache: false, show_bridge: false, show_branch: false } }, async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await step($, STEP)

  const { rows } = await band($, 'desktop')
  expect(rows[0]).toBe('◆ Opus 5.5 ⚙ max T │ █░░░░░░░░░ 16% 1M │ 7d:83% ▼17% (12h 0m)')
  expect(rows[1]).toBe('app/src │ ⇄ demo')
})

test('/statusline-mod: the rows and where each value comes from', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')
  await step($, STEP)

  const out = (await $.command.run({ command: 'statusline-mod', args: '' } as never)) as { text?: string }
  expect(out.text).toContain('◆ Opus 5.5 ⚙ max T │ █░░░░░░░░░ 16% 1M │ $1.23 ⚡60%')
  expect(out.text).toContain('Effort: max, from the latest reply.')
  expect(out.text).toContain('Git: main, with changes to tracked files.')
  expect(out.text).toContain('Session name: demo, Remote Control connected.')
})

test('git: read at the start and at each turn end, at most once in 5 seconds while a turn runs, never on the clock alone', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  expect(eng.calls.status).toBe(1)

  // A minute with the desktop app attached and nothing happening: the clock reads no git.
  await eng.clock.advance(60_000)
  await eng.clock.settle()
  expect(eng.calls.status).toBe(1)

  // Three requests within 5 seconds: one read.
  for (const index of [0, 1, 2]) {
    await step($, { ...STEP, index })
    await eng.clock.settle()
  }
  expect(eng.calls.status).toBe(2)

  // The turn's end reads again, whatever the time.
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect(eng.calls.status).toBe(3)
})

test('the session name follows the session id: a turn end reads it again (a /clear, /resume or /branch changes it)', async ($, on) => {
  const eng = engine(on, {
    files: {
      [`${LIST}/1.json`]: JSON.stringify(ENTRY),
      [`${LIST}/2.json`]: JSON.stringify({ sessionId: 'sess-2', name: 'after-clear', updatedAt: 9 }),
      'd:/work/app/.git': '',
    },
  })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')

  eng.world.sessionId = 'sess-2'
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ after-clear')
})

test('the session name: the clock reads the list again every 10 seconds while the desktop app is attached, for a title named after the reply', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')

  // The app names the session a moment after the turn ends.
  eng.world.files[`${LIST}/1.json`] = JSON.stringify({ ...ENTRY, name: 'Fix the login page', updatedAt: 6 })
  await eng.clock.advance(10_000)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ Fix the login page · bridge:session_01DEMO')
})

test('a terminal alone reads no session list on the clock: it draws no rows', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng)
  const listed = eng.calls.list
  await eng.clock.advance(60_000)
  await eng.clock.settle()
  expect(eng.calls.list).toBe(listed)
})

test('thinking follows the settings during the session; CLAUDE_CODE_EFFORT_LEVEL names the effort before the first reply', async ($, on) => {
  const eng = engine(on, { env: { USERPROFILE: HOME, CLAUDE_CODE_EFFORT_LEVEL: 'low' }, settings: { effortLevel: 'xhigh' } })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')

  eng.world.settings = { effortLevel: 'xhigh', alwaysThinkingEnabled: false }
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low │')
})

test('a model chosen with [1m] is named as Claude Code names it', async ($, on) => {
  const eng = engine(on, { model: 'claude-opus-4-8[1m]' })
  await startSession($, eng)
  await step($, { ...STEP, model: 'claude-opus-4-8' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 4.8 (1M context) ⚙ max T │')
})

test('a hidden session section reads no file, as the command reads none', { options: { show_session: false } }, async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect(eng.calls.list).toBe(0)
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src')
})

test('a compaction of the main loop shows no request until the next one: 0% and no cache hit', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await step($, STEP)
  expect((await band($, 'desktop')).rows[0]).toContain('⚡60%')

  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] } as never)
  await eng.clock.settle()
  const row = (await band($, 'desktop')).rows[0]
  expect(row).not.toContain('⚡')
  expect(row).toContain(' 0% ')
})

test('a precompute changes nothing: only a compaction that ran shows 0%', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await step($, STEP)

  await $.session.compact({ trigger: 'precompute', messages: [{ role: 'user', text: 'hi', toolUses: [] }] } as never)
  await eng.clock.settle()
  const row = (await band($, 'desktop')).rows[0]
  expect(row).toContain('⚡60%')
  expect(row).toContain(' 16% ')
})

/** What a resumed conversation kept: the engine brings it back ahead of session.start. */
function keptBefore(on: On, value: object) {
  // A $ call's stand-in answers { value }: here the read, its own value and version.
  on('state.get', { plugin: 'statusline-mod', key: 'kept' }, () => ({ value: { value, version: 1 } }) as never)
}

test('a resumed process goes on from the kept duration and lines, not from the first launch a day ago', async ($, on) => {
  // Claude Code restored the counts of the project's last session: its cost is above 0 before any request.
  const eng = engine(on, { startedAt: START - 86_400_000, costUsd: 0.31 })
  keptBefore(on, { added: 5, removed: 2, elapsedMs: 120_000 })
  await startSession($, eng)

  const { rows } = await band($, 'desktop')
  expect(rows[0]).toContain(' 2m0s ')
  expect(rows[1]).toContain(' +5/-2 ')
})

test('a resumed session Claude Code did not restore (a cost of 0) starts its time and lines over', async ($, on) => {
  const eng = engine(on, { startedAt: START - 86_400_000, costUsd: 0 })
  keptBefore(on, { added: 5, removed: 2, elapsedMs: 120_000 })
  await startSession($, eng)
  await eng.clock.advance(3_000)
  await eng.clock.settle()

  const { rows } = await band($, 'desktop')
  expect(rows[0]).toContain(' 0m3s ')
  expect(rows[1]).not.toContain('+5')
})

test('the conversation keeps the lines and the duration only as it ends, when Claude Code saves its own counts', async ($, on) => {
  const eng = engine(on)
  const kept: unknown[] = []
  on('state.set', { plugin: 'statusline-mod', key: 'kept' }, (_, e, next) => {
    kept.push(e.value)
    return next(e)
  })
  on('session.end', () => ({ sessionId: 'sess-1' }) as never)
  on('tool.call', { tool: 'Edit' }, () => ({ result: { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] }] } }) as never)
  await startSession($, eng)
  await eng.clock.advance(4_000)
  await $.tool.call({ tool: 'Edit', file_path: 'D:\\work\\app\\a.ts', old_string: 'a', new_string: 'b\nc' } as never)
  await eng.clock.advance(6_000)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  // An edit and a turn end keep nothing: a fork of the running session copies Claude Code's counts of the last end.
  expect(kept).toHaveLength(0)

  await $.session.end({ reason: 'clear' } as never)
  expect(kept.at(-1)).toEqual({ added: 2, removed: 1, elapsedMs: 10_000 })
})

/**
 * The engine beneath session.load and session.end. A test can only refuse a
 * load: a stand-in that names a conversation is skipped, as it is not the
 * `{ id }` the engine answered. A load that binds one is tested in afterLoad
 * (format.test.ts) and live.
 */
function loads(on: On) {
  on('session.load', () => ({ skip: 'refused' }) as never)
  on('session.end', () => ({ sessionId: 'sess-1' }) as never)
}

const EDIT = { tool: 'Edit', file_path: 'D:\\work\\app\\a.ts', old_string: 'a', new_string: 'b\nc' }
const PATCH = { result: { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] }] } }

test('a refused load changes nothing: the time and the lines go on', async ($, on) => {
  const eng = engine(on)
  loads(on)
  on('tool.call', { tool: 'Edit' }, () => PATCH as never)
  await startSession($, eng)
  await $.tool.call(EDIT as never)
  await eng.clock.advance(30_000)
  await eng.clock.settle()

  eng.world.startedAt = START + 30_000
  eng.world.costUsd = 0
  await $.session.load({ messages: [] } as never)
  await eng.clock.settle()
  const { rows } = await band($, 'desktop')
  expect(rows[0]).toContain(' 0m30s ')
  expect(rows[1]).toContain(' +2/-1 ')
})

test('the conversation keeps its duration when it ends, not at an unload', async ($, on) => {
  const eng = engine(on)
  loads(on)
  const kept: unknown[] = []
  on('state.set', { plugin: 'statusline-mod', key: 'kept' }, (_, e, next) => {
    kept.push(e.value)
    return next(e)
  })
  await startSession($, eng)
  await eng.clock.advance(7_000)
  await $.session.end({ reason: 'prompt_input_exit' } as never)
  expect(kept.at(-1)).toEqual({ added: 0, removed: 0, elapsedMs: 7_000 })

  const count = kept.length
  await eng.clock.advance(1_000)
  await $.session.end({ reason: 'unload' } as never)
  expect(kept).toHaveLength(count)
})
