import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const START = Date.parse('2026-12-11T16:00:00.000Z')

const STATUS_PROPS = { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 160 }

function plain(text: string | undefined): string {
  return (text ?? '').replace(/\u001b\[[0-9;]*m/g, '')
}

/**
 * The engine beneath the mod: a session in D:\work\app\src on main with one
 * change, the given surfaces, and `statusLine` set or not. Returns what the mod
 * sent to `$.ui.status`, the clock, and the working copy, which a test may change.
 */
function engine(
  on: On,
  opts: { surfaces: readonly string[]; statusLine?: unknown; env?: Record<string, string>; failStatus?: boolean },
) {
  const sent: (string | undefined)[] = []
  const git = { branch: 'main', root: 'D:\\work\\app', mainRoot: null as string | null }
  const clock = mock.clock(on, { now: START })
  mock.env(on, opts.env ?? {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('command.register', () => ({ value: { command: 'statusline-mod' } }) as never)
  on('settings.read', () => ({ value: opts.statusLine === undefined ? {} : { statusLine: opts.statusLine } }) as never)
  on('session.model', () => ({ value: 'claude-opus-5-5' }) as never)
  on('session.root', () => ({ value: 'D:\\work\\app' }) as never)
  on('session.cwd', () => ({ value: 'D:\\work\\app\\src' }) as never)
  on('session.surfaces', () => ({ value: opts.surfaces }) as never)
  on('vcs.detect', () => ({ vcs: 'git', root: git.root, mainRoot: git.mainRoot, revision: 'abc', branch: git.branch, defaultBranch: 'main', remote: null }))
  on('vcs.status', () => ({ changes: [{ path: 'a.ts', state: 'modified' as const }], unpublished: 0 }))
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
  // Stands for the engine's own drawing of the status line, so the test can read the text it was handed.
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    // A Text child may hold no escape sequence; the engine itself draws the SGR codes in `text`.
    return <Text>{plain(e.props.text ?? '')}</Text>
  })
  on('ui.status', (_, e) => {
    if (opts.failStatus === true) throw new Error('status refused')
    sent.push(e.text)
    return { value: undefined } as never
  })
  return { sent, clock, git }
}

const MEASURE = {
  context: { tokens: 62_358, window: 1_000_000, percent: 6 },
  rateLimits: [{ kind: 'seven_day', percentUsed: 83, resetsAt: '2026-12-12T04:00:00.000Z', source: 'api' }],
  cost: { usd: 1.234 },
  changed: ['context', 'rateLimits', 'cost'],
} as never

const STEP = { turnId: 't1', index: 0, model: 'claude-sonnet-5-5', effort: 'low', messageCount: 1 }

const TURN = { answer: 'OK', durationMs: 1_000, isAborted: false, turnId: 't1', reason: 'answer' }

/** Starts the session, measures it once, and waits for the git refresh the start leaves running. */
async function startSession($: Engine, eng: ReturnType<typeof engine>, surface: 'terminal' | 'desktop' | 'vscode') {
  await $.session.start({ cwd: 'D:\\work\\app\\src', surface, isInteractive: true } as never)
  await $.session.measure(MEASURE)
  await eng.clock.settle()
}

/** Runs one model request through the mod and the stand-in beneath it. */
async function step($: Engine, e: object) {
  const stream = $.turn.step(e as never)
  // Read to the end: the last `next()` carries what beneath returned.
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
  return read.value
}

async function statusRows($: Engine, text: string | null) {
  const ui = await $.ui.mount({ plugin: 'statusline-mod', surface: 'terminal', component: 'StatusLine', props: { ...STATUS_PROPS, text } } as never)
  const node = await ui.find({ type: 'Text' } as never)
  await ui.unmount()
  return plain((node as { text?: string } | undefined)?.text)
}

const last = (sent: (string | undefined)[]) => sent[sent.length - 1] ?? ''

test('terminal, no statusLine command: the mod draws its two rows', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')

  const rows = await statusRows($, null)
  expect(rows).toContain('◆ Opus 5.5 │ █░░░░░░░░░ 16% 400k │ $1.23')
  expect(rows).toContain('7d:83%')
  expect(rows).toContain('⎇ main* │ app/src')
  // A terminal-only session gets no one-line status: the rows already say it.
  expect(eng.sent.filter(t => t !== undefined)).toEqual([])
})

test('terminal, a statusLine command set: auto keeps its output', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'], statusLine: { type: 'command', command: 'statusline.exe' } })
  await startSession($, eng, 'terminal')
  expect(await statusRows($, 'FROM THE COMMAND')).toBe('FROM THE COMMAND')
})

test('terminal mode both: the command first, then the mod', { options: { terminal_mode: 'both' } }, async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'], statusLine: { type: 'command', command: 'statusline.exe' } })
  await startSession($, eng, 'terminal')
  const rows = await statusRows($, 'FROM THE COMMAND')
  expect(rows.startsWith('FROM THE COMMAND\n◆ Opus 5.5')).toBe(true)
})

test('terminal mode mod: the mod replaces the command', { options: { terminal_mode: 'mod', show_limits: false } }, async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'], statusLine: { type: 'command', command: 'statusline.exe' } })
  await startSession($, eng, 'terminal')
  const rows = await statusRows($, 'FROM THE COMMAND')
  expect(rows).not.toContain('FROM THE COMMAND')
  expect(rows).not.toContain('7d')
  expect(rows).toContain('16% 400k')
})

test('VS Code: the full one-line status', async ($, on) => {
  const eng = engine(on, { surfaces: ['vscode'] })
  await startSession($, eng, 'vscode')
  expect(last(eng.sent)).toContain('◆ Opus 5.5 · █░░░░░░░░░ 16% 400k · $1.23 · 7d:83%')
  expect(last(eng.sent)).toContain('⎇ main* · ')
  expect(last(eng.sent).endsWith('app/src')).toBe(true)
})

test('desktop app: the short status first, and the gauge beside the prompt', async ($, on) => {
  const eng = engine(on, { surfaces: ['desktop'] })
  await startSession($, eng, 'desktop')
  expect(last(eng.sent).startsWith('Opus 5.5 · ctx 16% · $1.23 · 7d 83%')).toBe(true)

  const beside = { maxColumns: 33, floatRows: 0, floatColumns: 0, isWorking: false, view: {} }
  const ui = await $.ui.mount({ plugin: 'statusline-mod', surface: 'desktop', component: 'BesidePrompt', props: beside } as never)
  expect(((await ui.find({ type: 'Text' } as never)) as { text?: string } | undefined)?.text).toBe('░░░░░ 16%')
  await ui.unmount()

  // With the right-hand panel open the app gives one column: the mod leaves the spot to the engine.
  const narrow = await $.ui.mount({ plugin: 'statusline-mod', surface: 'desktop', component: 'BesidePrompt', props: { ...beside, maxColumns: 1 } } as never)
  expect(((await narrow.find({ type: 'Text' } as never)) as { text?: string } | undefined)?.text).not.toBe('░░░░░ 16%')
  await narrow.unmount()
})

test('CLAUDE_CODE_AUTO_COMPACT_WINDOW sets the denominator', async ($, on) => {
  const eng = engine(on, { surfaces: ['desktop'], env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' } })
  await startSession($, eng, 'desktop')
  expect(last(eng.sent)).toContain('ctx 31%')
})

test('the session time moves on while nothing else happens', async ($, on) => {
  const eng = engine(on, { surfaces: ['desktop'] })
  await startSession($, eng, 'desktop')
  expect(last(eng.sent)).not.toContain('2m')
  await eng.clock.advance(125_000)
  expect(last(eng.sent)).toContain(' · 2m · ')
})

test('a main step sets the model, the effort and the cache hit rate; a subagent step does not', async ($, on) => {
  const eng = engine(on, { surfaces: ['vscode'] })
  await startSession($, eng, 'vscode')

  expect((await step($, STEP)).answer).toBe('OK')
  expect(last(eng.sent)).toContain('◆ Sonnet 5.5 ⚙ low · ')
  expect(last(eng.sent)).toContain('$1.23 ⚡60%')

  await step($, { ...STEP, index: 1, model: 'claude-haiku-5-5', effort: 'max', agentId: 'agent-1' })
  expect(last(eng.sent)).toContain('◆ Sonnet 5.5 ⚙ low · ')

  // A request without effort: the line shows none, not the last one.
  const { effort: _effort, ...noEffort } = STEP
  await step($, { ...noEffort, index: 2 })
  expect(last(eng.sent)).toContain('◆ Sonnet 5.5 · ')
})

test('the end of a main turn reads the branch again; a linked worktree shows its name', async ($, on) => {
  const eng = engine(on, { surfaces: ['vscode'] })
  await startSession($, eng, 'vscode')
  expect(last(eng.sent)).toContain('⎇ main* · ')

  eng.git.branch = 'feature'
  eng.git.mainRoot = 'D:\\work\\main'
  await $.turn.complete({ ...TURN, agentId: 'agent-1' } as never)
  await eng.clock.settle()
  expect(last(eng.sent)).toContain('⎇ main* · ')

  await $.turn.complete(TURN as never)
  await eng.clock.settle()
  expect(last(eng.sent)).toContain('⎇ feature* ⚙ worktree:app · ')
})

test('no surface known yet: nothing is sent', async ($, on) => {
  const eng = engine(on, { surfaces: [] })
  await startSession($, eng, 'desktop')
  expect(eng.sent).toEqual([])
})

test('a failing status call fails nothing else', async ($, on) => {
  const eng = engine(on, { surfaces: ['desktop'], failStatus: true })
  await startSession($, eng, 'desktop')
  expect((await step($, STEP)).answer).toBe('OK')
  // The snapshot still moved on: the terminal rows read it.
  expect(await statusRows($, null)).toContain('◆ Sonnet 5.5 ⚙ low │ ')
})

test('/statusline-mod reports the line and the denominator', async ($, on) => {
  const eng = engine(on, { surfaces: ['terminal'] })
  await startSession($, eng, 'terminal')
  const r = (await $.command.run({ command: 'statusline-mod', args: '' } as never)) as { text?: string }
  expect(r.text).toContain('measured against 400k, from the context_window setting (400k); the model\'s window is 1M.')
  expect(r.text).toContain('Terminal: auto (statusLine command: not set).')
})
