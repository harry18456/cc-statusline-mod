import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

// The effort section is off by default (the mod cannot follow every effort change); these tests turn it on.
const EFFORT_ON = { options: { show_effort: true } }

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
  /** The app answers a copy with no clipboard. */
  copyRefused?: boolean
  /** A read of the settings fails. */
  settingsFail?: boolean
  /** While set, a read of the usage waits for it: a read of everything stays under way. */
  usageGate?: Promise<void>
  /** What the hooks beneath answer a model switch. */
  switchAnswer?: object
}

const key = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** A file's time as the list gives it: it changes with the text, as a write changes it. */
function stamp(text: string): number {
  let h = 7
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 1_000_000_007
  return h + 1
}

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
  /** How often the mod asked git for the changes, listed and read the session folder, and read a settings key. */
  const calls = { status: 0, list: 0, read: 0, settings: 0 }
  const clock = mock.clock(on, { now: START })
  mock.env(on, world.env)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('command.register', () => ({ value: { command: 'statusline-mod' } }) as never)
  // A read of one key is the read of the whole object: the engine picks the key from it.
  on('settings.read', () => {
    calls.settings += 1
    if (world.settingsFail === true) throw new Error('the settings could not be read')
    return { value: world.settings } as never
  })
  on('session.model', () => ({ value: world.model }) as never)
  on('session.id', () => ({ value: world.sessionId }) as never)
  on('session.info', () => ({ value: { transcriptPath: 'x.jsonl', platform: 'windows', ...(world.agentType === undefined ? {} : { agentType: world.agentType }) } }) as never)
  on('session.usage', async () => {
    if (world.usageGate !== undefined) await world.usageGate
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
    return {
      value: names.map(path => {
        const text = world.files[path] ?? ''
        return { name: path.slice(dir.length + 1), kind: 'file', size: text.length, mtimeMs: stamp(text) }
      }),
    } as never
  })
  on('fs.read', (_, e) => {
    calls.read += 1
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
  // The classic events the mod hears: no settings hook runs beneath, so each answers with nothing.
  on('classic.PostModelSwitch', () => (world.switchAnswer ?? {}) as never)
  on('classic.ConfigChange', () => ({}) as never)
  on('classic.CwdChanged', () => ({}) as never)
  /** What the engine below the mod was handed: the status line's text, the copies and the toasts. */
  const status: (string | null)[] = []
  const copies: { text: string; surface?: string }[] = []
  const toasts: string[] = []
  // Stands for the engine's own drawing of the status line: it keeps the text it was handed.
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    status.push(e.props.text)
    const { Text } = $.ui.resolve(e)
    return <Text>{plainText(e.props.text)}</Text>
  })
  on('ui.copy', (_, e) => {
    copies.push({ text: e.text, surface: e.surface })
    return { value: world.copyRefused === true ? { isCopied: false, reason: 'no-clipboard' } : { isCopied: true } } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  return { clock, world, calls, status, copies, toasts }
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

const STATUS = { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 160 }

/** A status line text without its SGR codes. */
function plainText(text: string | null): string {
  return (text ?? '').replace(/\u001b\[[0-9;]*m/g, '')
}

/** The text the terminal's status line hands the engine below the mod, as it draws once; null where it has none. */
async function statusLine($: Engine, eng: ReturnType<typeof engine>, text: string | null, props: object = {}) {
  const ui = await $.ui.mount({ plugin: 'statusline-mod', surface: 'terminal', component: 'StatusLine', props: { ...STATUS, text, ...props } } as never)
  await ui.drawn().catch(() => null)
  await ui.unmount()
  return eng.status[eng.status.length - 1] ?? null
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

test('the desktop app: the two rows above the prompt, as the statusline command draws them', EFFORT_ON, async ($, on) => {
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

test('by default the rows show no effort and no T, on every surface; /effort changes nothing they show', async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh' } })
  on('command.run', { command: 'effort' }, () => ({ text: 'Set effort level' }) as never)
  await startSession($, eng)
  await step($, STEP)
  await $.command.run({ command: 'effort', args: 'low' } as never)
  await eng.clock.settle()

  const first = '◆ Opus 5.5 │ █░░░░░░░░░ 16% 1M │ $1.23 ⚡60% │ 7d:83% ▼17% (12h 0m)'
  expect((await band($, 'desktop')).rows[0]).toBe(first)
  expect((await band($, 'vscode')).rows[0]).toBe(first)
  expect(plainText(await statusLine($, eng, null)).split('\n')[0]).toBe(first)
})

test('VS Code draws the same rows; a terminal draws under the prompt, not in the band, and a survey keeps the band', async ($, on) => {
  const eng = engine(on, { surfaces: ['vscode', 'terminal'] })
  await startSession($, eng, 'vscode')

  expect((await band($, 'vscode')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')
  expect((await band($, 'terminal')).rows).toEqual([])
  expect((await band($, 'desktop', { hasSurvey: true })).rows).toEqual([])
})

test('update_every_second: the time counts seconds while the desktop app is attached', { options: { update_every_second: true } }, async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await eng.clock.advance(65_000)
  await eng.clock.settle()

  expect((await band($, 'desktop')).rows[0]).toContain('│ 1m5s │')
})

test('effort: the settings until the first reply, then the reply; a subagent changes nothing', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-5': { effortLevel: 'medium' } } } })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ medium T │')

  await step($, { ...STEP, effort: 'high' })
  await step($, { ...STEP, model: 'claude-haiku-5-5', effort: 'low', agentId: 'a1' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')
})

test('settings Claude Code reads: thinking off drops the T, autoCompactWindow moves the percent', EFFORT_ON, async ($, on) => {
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

test('an agent the session runs as, and a worktree Claude Code made', EFFORT_ON, async ($, on) => {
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

test('hidden sections leave the rows', { options: { show_effort: true, show_cost: false, show_cache: false, show_bridge: false, show_branch: false } }, async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await step($, STEP)

  const { rows } = await band($, 'desktop')
  expect(rows[0]).toBe('◆ Opus 5.5 ⚙ max T │ █░░░░░░░░░ 16% 1M │ 7d:83% ▼17% (12h 0m)')
  expect(rows[1]).toBe('app/src │ ⇄ demo')
})

test('/statusline-mod: the rows and where each value comes from', EFFORT_ON, async ($, on) => {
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

test('thinking follows the settings during the session; CLAUDE_CODE_EFFORT_LEVEL names the effort before the first reply', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { env: { USERPROFILE: HOME, CLAUDE_CODE_EFFORT_LEVEL: 'low' }, settings: { effortLevel: 'xhigh' } })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')

  eng.world.settings = { effortLevel: 'xhigh', alwaysThinkingEnabled: false }
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low │')
})

test('a model chosen with [1m] is named as Claude Code names it', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { model: 'claude-opus-4-8[1m]' })
  await startSession($, eng)
  await step($, { ...STEP, model: 'claude-opus-4-8' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 4.8 (1M context) ⚙ max T │')
})

/** What a model switch carries besides the models: the picker's, with nothing to re-cache. */
const SWITCH = { source: 'picker', context_tokens: 0, prompt_cache_warm: true, cache_ttl: '5m', estimated_cache_write_usd: 0, pricing: 'catalog' }

test("a model switch (alt+P's picker, /model) shows at once, with the new model's own effort, in the band and the terminal", EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh', modelSettings: { 'claude-sonnet-5-5': { effortLevel: 'medium' } } } })
  await startSession($, eng)
  await step($, { ...STEP, effort: 'xhigh' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ xhigh T │')

  // The picker saves an alias: /model shows `sonnet`, and the switch names the id.
  eng.world.model = 'sonnet'
  await $.classic.PostModelSwitch({ ...SWITCH, from_model: 'claude-opus-5-5', to_model: 'claude-sonnet-5-5', requested_model: 'sonnet' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Sonnet 5.5 ⚙ medium T │')
  expect(plainText(await statusLine($, eng, null))).toContain('◆ Sonnet 5.5 ⚙ medium T │')

  // The next reply names the effort it carried.
  await step($, { ...STEP, model: 'claude-sonnet-5-5', effort: 'high' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Sonnet 5.5 ⚙ high T │')
})

test("an effort changed in the settings after a reply (alt+P's picker) shows at the clock's next read, which runs no git", EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh' } })
  await startSession($, eng)
  await step($, { ...STEP, effort: 'xhigh' })
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  const gitReads = eng.calls.status

  eng.world.settings = { effortLevel: 'high' }
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')
  expect(eng.calls.status).toBe(gitReads)

  // With the settings left as they are, the next reply names the effort it carried.
  await step($, { ...STEP, effort: 'max' })
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max T │')
})

test('/effort <level> shows at once and stays until the next reply', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh' } })
  on('command.run', { command: 'effort' }, () => ({ text: 'Set effort level' }) as never)
  await startSession($, eng)
  await step($, { ...STEP, effort: 'xhigh' })

  await $.command.run({ command: 'effort', args: ' Low ' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')
  // The clock's read finds the settings as they were: the choice stays.
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')

  await step($, { ...STEP, effort: 'high' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')
})

test('/effort under CLAUDE_CODE_EFFORT_LEVEL shows the variable, which Claude Code puts over the command', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { env: { USERPROFILE: HOME, CLAUDE_CODE_EFFORT_LEVEL: 'medium' } })
  on('command.run', { command: 'effort' }, () => ({ text: '' }) as never)
  await startSession($, eng)

  await $.command.run({ command: 'effort', args: 'max' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ medium T │')
})

test("a /config change of Claude Code's own rows reads the settings at once: thinking off drops the T", EFFORT_ON, async ($, on) => {
  const eng = engine(on)
  on('config.set', (_, e) => ({ value: e.value }) as never)
  await startSession($, eng)
  await step($, STEP)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max T │')

  eng.world.settings = { alwaysThinkingEnabled: false }
  const row = { key: 'alwaysThinkingEnabled', value: false, previous: true, origin: { kind: 'composer' } }
  // Another plugin's row changes nothing the rows show.
  await $.config.set({ ...row, provider: { plugin: 'other', tier: 'user' } } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max T │')

  await $.config.set({ ...row, provider: { plugin: 'engine', tier: 'core' } } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max │')
})

test('a burst of settings changes (an edit) makes one read, once the change has landed; a skill changes no setting', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh' } })
  await startSession($, eng)
  await step($, { ...STEP, effort: 'xhigh' })
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  const reads = eng.calls.settings

  eng.world.settings = { effortLevel: 'low' }
  await $.classic.ConfigChange({ source: 'user_settings' } as never)
  await $.classic.ConfigChange({ source: 'local_settings' } as never)
  await eng.clock.settle()
  // The hook runs before the change applies: the read waits for it.
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ xhigh T │')
  expect(eng.calls.settings).toBe(reads)

  await eng.clock.advance(300)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')
  // One read of the five keys for the two changes.
  expect(eng.calls.settings - reads).toBe(5)

  await $.classic.ConfigChange({ source: 'skills' } as never)
  await eng.clock.advance(300)
  expect(eng.calls.settings - reads).toBe(5)
})

test('/rename reads the session list at once, with no wait for the clock', async ($, on) => {
  const eng = engine(on)
  on('command.run', { command: 'rename' }, () => ({ text: '' }) as never)
  await startSession($, eng)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()

  eng.world.files[`${LIST}/1.json`] = JSON.stringify({ ...ENTRY, name: 'login fix', updatedAt: 6 })
  await $.command.run({ command: 'rename', args: 'login fix' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ login fix · bridge:session_01DEMO')
})

/** Makes the next reads of the usage wait: a read of everything that has begun stays under way until `release`. */
function holdUsage(eng: ReturnType<typeof engine>) {
  let release = () => {}
  eng.world.usageGate = new Promise<void>(resolve => (release = resolve))
  return () => {
    eng.world.usageGate = undefined
    release()
  }
}

test("a model switch while a turn end's read is under way: the read does not undo it", EFFORT_ON, async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await step($, { ...STEP, effort: 'xhigh' })
  await eng.clock.settle()
  const release = holdUsage(eng)
  // The read has the model already, and waits for the usage.
  await $.turn.complete(TURN as never)
  await eng.clock.settle()

  // /model with a full id: /model then shows that id.
  eng.world.model = 'claude-sonnet-5-5'
  await $.classic.PostModelSwitch({ ...SWITCH, source: 'command', from_model: 'claude-opus-5-5', to_model: 'claude-sonnet-5-5', requested_model: 'claude-sonnet-5-5' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Sonnet 5.5 ⚙ xhigh T │')

  release()
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Sonnet 5.5 ⚙ xhigh T │')
  await eng.clock.advance(30_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Sonnet 5.5 ⚙ xhigh T │')
})

test("/effort right after a turn end, while the turn end's read is under way: the read does not undo it", EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh' } })
  on('command.run', { command: 'effort' }, () => ({ text: '' }) as never)
  await startSession($, eng)
  await step($, { ...STEP, effort: 'xhigh' })
  await eng.clock.settle()
  const release = holdUsage(eng)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()

  await $.command.run({ command: 'effort', args: 'low' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')

  release()
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ low T │')
})

test('/effort auto drops an earlier /effort level: no effort until the next reply names the default', EFFORT_ON, async ($, on) => {
  const eng = engine(on)
  on('command.run', { command: 'effort' }, () => ({ text: '' }) as never)
  await startSession($, eng)
  await step($, { ...STEP, effort: 'high' })

  await $.command.run({ command: 'effort', args: 'max' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max T │')

  await $.command.run({ command: 'effort', args: 'auto' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 │')
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 │')

  await step($, { ...STEP, effort: 'high' })
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')
})

test("/effort auto with a level in the settings shows that level; a setting taken away shows none", EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'medium' } })
  on('command.run', { command: 'effort' }, () => ({ text: '' }) as never)
  await startSession($, eng)
  await step($, { ...STEP, effort: 'medium' })

  await $.command.run({ command: 'effort', args: 'max' } as never)
  await eng.clock.settle()
  await $.command.run({ command: 'effort', args: 'auto' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ medium T │')

  // The level taken out of the settings: the model's default runs, which a mod learns from the next reply.
  eng.world.settings = {}
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 │')
})

test('maxEffortLevel holds the settings level and an /effort choice under it; a variable of auto names no level', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'max', maxEffortLevel: 'high' } })
  on('command.run', { command: 'effort' }, () => ({ text: '' }) as never)
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')

  await step($, { ...STEP, effort: 'high' })
  await $.command.run({ command: 'effort', args: 'xhigh' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ high T │')
})

test('a CLAUDE_CODE_EFFORT_LEVEL of auto names no level, over the settings', async ($, on) => {
  const eng = engine(on, { env: { USERPROFILE: HOME, CLAUDE_CODE_EFFORT_LEVEL: 'auto' }, settings: { effortLevel: 'xhigh' } })
  await startSession($, eng)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 │')
})

test("a subagent's model switch changes nothing the rows show", EFFORT_ON, async ($, on) => {
  // /model shows an alias: the rows name the model the main loop's request used.
  const eng = engine(on, { model: 'opus' })
  await startSession($, eng)
  await step($, STEP)

  await $.classic.PostModelSwitch({ ...SWITCH, from_model: 'claude-opus-5-5', to_model: 'claude-haiku-5-5', requested_model: 'haiku', agent_id: 'a1' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max T │')
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ max T │')
})

test('the switch hooks pass the answer beneath through; a refused /config row reads nothing; a failing read fails no event', async ($, on) => {
  const eng = engine(on, { switchAnswer: { additionalContext: ['ctx'] } })
  on('config.set', () => ({ deny: 'locked' }) as never)
  on('command.run', { command: 'effort' }, () => ({ text: 'Set effort level' }) as never)
  await startSession($, eng)
  await step($, STEP)
  await eng.clock.settle()

  const switched = await $.classic.PostModelSwitch({ ...SWITCH, from_model: 'claude-opus-5-5', to_model: 'claude-opus-5-5', requested_model: null } as never)
  expect(switched).toEqual({ additionalContext: ['ctx'] })
  await eng.clock.settle()
  const reads = eng.calls.settings
  const row = { key: 'alwaysThinkingEnabled', value: false, previous: true, origin: { kind: 'composer' }, provider: { plugin: 'engine', tier: 'core' } }
  expect(await $.config.set(row as never)).toEqual({ deny: 'locked' })
  await eng.clock.settle()
  expect(eng.calls.settings).toBe(reads)
  expect(await $.classic.ConfigChange({ source: 'user_settings' } as never)).toEqual({})

  eng.world.settingsFail = true
  expect(await $.command.run({ command: 'effort', args: 'low' } as never)).toEqual({ text: 'Set effort level' })
  expect(await $.classic.PostModelSwitch({ ...SWITCH, from_model: 'claude-opus-5-5', to_model: 'claude-opus-5-5', requested_model: null } as never)).toEqual({ additionalContext: ['ctx'] })
  await eng.clock.advance(10_000)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5')
})

test('a request reads no settings: the step uses what the last read found', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { settings: { effortLevel: 'xhigh' } })
  await startSession($, eng)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  const reads = eng.calls.settings

  // Within 5 seconds of the turn end's read, the step's own read of git waits for the next turn end.
  await step($, { ...STEP, effort: 'xhigh' })
  await eng.clock.settle()
  expect(eng.calls.settings).toBe(reads)
  expect((await band($, 'desktop')).rows[0]).toContain('◆ Opus 5.5 ⚙ xhigh T │')
})

test('the clock reads again only the session list files that changed', async ($, on) => {
  const other = JSON.stringify({ ...ENTRY, sessionId: 'sess-2', name: 'other', bridgeSessionId: undefined })
  const eng = engine(on, { files: { [`${LIST}/1.json`]: JSON.stringify(ENTRY), [`${LIST}/2.json`]: other, 'd:/work/app/.git': '' } })
  await startSession($, eng)
  await eng.clock.settle()
  const reads = eng.calls.read

  await eng.clock.advance(10_000)
  expect(eng.calls.read).toBe(reads)

  eng.world.files[`${LIST}/1.json`] = JSON.stringify({ ...ENTRY, name: 'renamed', updatedAt: 6 })
  await eng.clock.advance(10_000)
  expect(eng.calls.read).toBe(reads + 1)
  expect((await band($, 'desktop')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ renamed · bridge:session_01DEMO')
})

test("the session's folder moves (a Bash cd it keeps): the folder and git again, at once; a subagent's move changes nothing", async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  // Within the 5 seconds a turn's edits wait between two reads of git: a move reads at once all the same.

  eng.world.cwd = 'D:\\work\\app\\lib'
  await $.classic.CwdChanged({ old_cwd: 'D:\\work\\app\\src', new_cwd: 'D:\\work\\app\\lib', agent_id: 'a1' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toContain('⎇ main* │ app/src')

  await $.classic.CwdChanged({ old_cwd: 'D:\\work\\app\\src', new_cwd: 'D:\\work\\app\\lib' } as never)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[1]).toContain('⎇ main* │ app/lib')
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
  // The time moves with the next message, as the command's does.
  await $.session.measure(MEASURE)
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
  // The time moves with the next message, as the command's does.
  await $.session.measure(MEASURE)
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

test('a terminal: the two rows under the statusLine command\'s rows, colored as the command colors them', EFFORT_ON, async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')
  await step($, STEP)

  const text = await statusLine($, eng, 'CMD 1\nCMD 2\n')
  expect(plainText(text).split('\n')).toEqual([
    'CMD 1',
    'CMD 2',
    '◆ Opus 5.5 ⚙ max T │ █░░░░░░░░░ 16% 1M │ $1.23 ⚡60% │ 7d:83% ▼17% (12h 0m)',
    '⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO',
  ])
  expect(text).toContain('\u001b[38;2;114;102;234m◆\u001b[0m \u001b[36mOpus 5.5\u001b[0m')
})

test('a terminal with no statusLine command draws the two rows alone; too few rows leave a command whole', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')

  const alone = plainText(await statusLine($, eng, null)).split('\n')
  expect(alone).toHaveLength(2)
  expect(alone[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')
  // Four rows do not fit in three: the command's two stay as they are, and the mod's are left out.
  expect(await statusLine($, eng, 'CMD 1\nCMD 2', { maxRows: 3 })).toBe('CMD 1\nCMD 2')
})

test('show_in_terminal off: the terminal draws the command\'s output as it is', { options: { show_in_terminal: false } }, async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')

  expect(await statusLine($, eng, 'CMD 1\nCMD 2')).toBe('CMD 1\nCMD 2')
  expect(await statusLine($, eng, null)).toBeNull()
})

test('show_in_terminal off: a terminal alone reads no session list on the clock', { options: { show_in_terminal: false } }, async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')
  const listed = eng.calls.list
  await eng.clock.advance(60_000)
  await eng.clock.settle()
  expect(eng.calls.list).toBe(listed)
})

test('a terminal alone runs no clock: it reads the session list and the settings on the events, as the command does', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')
  const listed = eng.calls.list
  const reads = eng.calls.settings
  await eng.clock.advance(30_000)
  await eng.clock.settle()
  expect(eng.calls.list).toBe(listed)
  expect(eng.calls.settings).toBe(reads)

  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect(eng.calls.list > listed).toBe(true)
})

test('nothing is read after the events while no surface draws the rows (claude -p); /statusline-mod still reads', async ($, on) => {
  const eng = engine(on, { surfaces: [] })
  await startSession($, eng, 'terminal')
  const before = { ...eng.calls }
  await step($, STEP)
  await $.turn.complete(TURN as never)
  await $.classic.CwdChanged({ old_cwd: 'D:\\work\\app\\src', new_cwd: 'D:\\work\\app\\lib' } as never)
  await eng.clock.advance(30_000)
  await eng.clock.settle()
  expect(eng.calls).toEqual(before)

  await $.command.run({ command: 'statusline-mod', args: '' } as never)
  expect(eng.calls.status > before.status).toBe(true)
})

test('show_in_desktop off: no rows in the desktop app, while VS Code draws them', { options: { show_in_desktop: false } }, async ($, on) => {
  const eng = engine(on, { surfaces: ['desktop', 'vscode'] })
  await startSession($, eng)

  expect((await band($, 'desktop')).rows).toEqual([])
  expect((await band($, 'vscode')).rows[1]).toBe('⎇ main* │ app/src │ ⇄ demo · bridge:session_01DEMO')
})

test('show_in_desktop off: a desktop app alone runs no clock', { options: { show_in_desktop: false } }, async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  const listed = eng.calls.list
  await eng.clock.advance(60_000)
  await eng.clock.settle()
  expect(eng.calls.list).toBe(listed)
})

test('the desktop app and VS Code: a click on the session name or the Remote Control id copies it', async ($, on) => {
  const eng = engine(on, { surfaces: ['desktop', 'vscode'] })
  await startSession($, eng)

  for (const surface of ['desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ plugin: 'statusline-mod', surface, component: 'AbovePrompt', props: BAND } as never)
    await ui.drawn()
    await ui.press({ key: 'copy-session' })
    await ui.press({ key: 'copy-bridge' })
    await ui.unmount()
  }
  expect(eng.copies).toEqual([
    { text: 'demo', surface: 'desktop' },
    { text: 'session_01DEMO', surface: 'desktop' },
    { text: 'demo', surface: 'vscode' },
    { text: 'session_01DEMO', surface: 'vscode' },
  ])
  expect(eng.toasts[0]).toBe('Copied the session name: demo')
  expect(eng.toasts[1]).toBe('Copied the Remote Control id: session_01DEMO')
})

test('a copy the app refuses says so', async ($, on) => {
  const eng = engine(on, { copyRefused: true })
  await startSession($, eng)

  const ui = await $.ui.mount({ plugin: 'statusline-mod', surface: 'desktop', component: 'AbovePrompt', props: BAND } as never)
  await ui.drawn()
  await ui.press({ key: 'copy-session' })
  await ui.unmount()
  expect(eng.toasts).toEqual(['Could not copy the session name (no-clipboard)'])
})

test('the time moves with each message, as the command\'s does: the clock alone moves nothing', async ($, on) => {
  const eng = engine(on)
  await startSession($, eng)
  await eng.clock.advance(65_000)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).not.toContain('1m5s')

  await $.session.measure(MEASURE)
  await eng.clock.settle()
  expect((await band($, 'desktop')).rows[0]).toContain('│ 1m5s │')
})
