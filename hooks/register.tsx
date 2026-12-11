import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Snapshot } from '../types'
import {
  EMPTY,
  chooseStatusLine,
  gauge,
  hitRate,
  isWorktree,
  namesCommand,
  readSettings,
  report,
  statusText,
  terminalLines,
} from './format.ts'
import type { Settings } from './format.ts'

const COMMAND = 'statusline-mod'
/** How often the duration and the countdowns move on while nothing else changes. */
const TICK_MS = 20_000

// Change the shape tag when Snapshot's fields change: a reload then starts from
// EMPTY instead of reading what the older code stored. (The validator reads the
// plugin name and key only as literals written here.)
const snapshot = atom({ plugin: 'statusline-mod', key: 'snapshot' } as const, EMPTY, { shape: 'snapshot-1' })

// Module variables start over on each reload; the snapshot in `$.state` does not.
let settings: Settings = readSettings({})
let current: Snapshot = EMPTY
let envWindow: string | undefined
let hasCommand: boolean | null = null
let sent: { text: string | undefined } | null = null
let tick: Timer | undefined
/** Counts git refreshes, so a slow one that ends after a newer one is dropped. */
let gitRuns = 0

async function attempt<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work()
  } catch {
    return fallback
  }
}

/**
 * Sends the one-line status to the desktop app and VS Code. A session drawn in a
 * terminal alone gets none, and nothing goes out while the surfaces are unknown.
 * Never throws: a status line must not fail a turn.
 */
async function publish($: EngineInterface) {
  const surfaces = await attempt(() => $.session.surfaces(), [] as readonly string[])
  if (surfaces.length === 0) return
  const others = surfaces.filter(surface => surface !== 'terminal')
  const text = others.length === 0 ? '' : statusText(current, settings, envWindow, others.includes('vscode') ? 'full' : 'compact')
  const next = text === '' ? undefined : text
  if (sent !== null && sent.text === next) return
  const before = sent
  sent = { text: next }
  try {
    await $.ui.status(next)
  } catch {
    sent = before
  }
}

/** Applies `edit` to the snapshot, then sends the status. Never throws. */
async function change($: EngineInterface, edit: (s: Snapshot, now: number) => Snapshot) {
  try {
    const now = await $.clock.now()
    await update($, snapshot, s => {
      // The timer, measure and step hooks overlap: a late write keeps the newer time.
      current = { ...edit(s, now), now: Math.max(s.now ?? 0, now) }
      return current
    })
  } catch {
    return
  }
  await publish($)
}

/** Reads the branch and changes where the session runs now (it follows /cd and worktree moves). Never throws. */
async function refreshGit($: EngineInterface) {
  const run = ++gitRuns
  const cwd = await attempt<string | null>(() => $.session.cwd(), current.cwd)
  const root = await attempt<string | null>(() => $.session.root(), current.root)
  if (cwd === null) return
  let found: Partial<Snapshot>
  try {
    const copy = await $.vcs.detect({ path: cwd })
    if (copy === null) {
      found = { root, branch: null, isDirty: false, worktree: null }
    } else {
      const status = await $.vcs.status({ path: cwd })
      found = {
        root: copy.root,
        branch: copy.branch,
        isDirty: status.unknown === undefined && status.changes.length > 0,
        worktree: isWorktree(copy.root, copy.mainRoot),
      }
    }
  } catch {
    // Version control failed this time: the section keeps what it showed.
    found = {}
  }
  if (run !== gitRuns) return
  await change($, s => ({ ...s, cwd, ...found }))
}

async function start($: EngineInterface, cwd: string) {
  try {
    await $.command.register({ name: COMMAND, description: 'Show the status line and where its numbers come from' })
  } catch {
    // Refused or already there: the hooks still run.
  }
  envWindow = await attempt(() => $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW'), undefined)
  hasCommand = await attempt(async () => namesCommand(await $.settings.read({ key: 'statusLine' })), null)
  const model = await attempt<string | null>(() => $.session.model(), null)
  const root = await attempt<string | null>(() => $.session.root(), cwd)
  await change($, (s, now) => ({ ...s, model: s.model ?? model, cwd, root, startedAt: s.startedAt ?? now }))
  void refreshGit($)
  tick?.cancel()
  tick = undefined
  try {
    tick = $.clock.every(TICK_MS, () => {
      void change($, s => s)
    })
  } catch {
    // No timer: the line still moves on with each event.
  }
}

export const register: Register = (on, options) => {
  settings = readSettings(options)

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await start($, e.cwd)
    return started
  })

  on('session.measure', async ($, e, next) => {
    const measured = await next(e)
    await change($, s => ({
      ...s,
      tokens: e.context.tokens ?? null,
      window: e.context.window,
      costUsd: e.cost === undefined ? s.costUsd : e.cost.usd,
      limits: e.rateLimits.map(l =>
        l.resetsAt === undefined ? { kind: l.kind, percentUsed: l.percentUsed } : { kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt },
      ),
    }))
    return measured
  })

  // turn.step streams: the hook is an async generator that passes the chunks on.
  on('turn.step', async function* ($, e, next) {
    // A subagent runs a model of its own: the line shows the main loop's.
    const isMain = e.agentId === undefined
    if (isMain) {
      // No effort on this request (a model without it, or none set): the line shows none.
      await change($, s => ({ ...s, model: e.model, effort: e.effort === undefined ? null : String(e.effort) }))
    }
    const stepped = yield* next(e)
    if (isMain && stepped.usage !== null) {
      const hit = hitRate(stepped.usage)
      if (hit !== null) await change($, s => ({ ...s, cacheHit: hit }))
    }
    return stepped
  })

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)
    // A subagent's turn reads its own folder; the main loop's end reads the session's.
    if (e.agentId === undefined) void refreshGit($)
    return completed
  })

  on('command.run', { command: COMMAND }, async () => ({
    text: report(current, settings, envWindow, hasCommand),
    isTextDisplayOnly: true as const,
  }))

  // The terminal: the rows under the prompt.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const s = await read($, snapshot)
    const mine = terminalLines(s, settings, envWindow).join('\n')
    const choice = chooseStatusLine(settings.terminalMode, e.props.text, hasCommand, e.props.isManaged, mine)
    if (choice.kind === 'pass') return next(e)
    if (choice.text === null) {
      const { Box } = $.ui.resolve(e)
      return <Box />
    }
    return next({ ...e, props: { ...e.props, text: choice.text } })
  })

  // The desktop app: a small gauge at the right end of the prompt's bottom row.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    if (e.surface !== 'desktop' || !settings.besidePrompt || !settings.sections.context) return next(e)
    const g = gauge(await read($, snapshot), settings, envWindow)
    if (g === null || e.props.maxColumns < g.text.length) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text color={g.color}>{g.text}</Text>
  })
}
