import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Kept, Snapshot } from '../types'
import {
  EMPTY,
  afterCompact,
  afterLateKept,
  afterLoad,
  claudeWorktree,
  foldersUp,
  guiStyle,
  hitRate,
  keptValue,
  loadKind,
  merge,
  parseEntry,
  patchLines,
  pickModel,
  readSettings,
  relativeInside,
  report,
  resumeFrom,
  resumeNote,
  rows,
  thinkingOn,
  toLimits,
  withUsage,
} from './format'
import type { Notes, Registered, Run, Settings, UsageNow, Windows } from './format'

const COMMAND = 'statusline-mod'
/** The duration counts seconds, as the command's `4m43s` does. */
const TICK_MS = 1_000
/** During a turn, git and the session list are read at most this often: the command caches git for 5 seconds. */
const REFRESH_GAP_MS = 5_000
/** While the desktop app or VS Code is attached, the clock reads the session list this often: the app names a session after its first reply, and a person can rename it. */
const NAME_GAP_MS = 10_000
/** Where the rows are drawn: a terminal keeps the person's own statusLine command. */
const DRAWN_ON: ReadonlySet<string> = new Set(['desktop', 'vscode'])

// Change the shape tag when a field of Snapshot changes its meaning or type: a
// reload then starts from EMPTY instead of reading what the older code stored.
// An added optional field needs none: an older value reads it as absent. (The
// validator reads the plugin name and key only as literals written here.)
const snapshot = atom({ plugin: 'statusline-mod', key: 'snapshot' } as const, EMPTY, { shape: 'snapshot-2' })
/** The line counts and the duration, kept with the conversation: a resume brings them back, /clear starts without them. */
const KEPT = { plugin: 'statusline-mod', key: 'kept' } as const

// Module variables start over on each reload; the snapshot in `$.state` does not.
let settings: Settings = readSettings({})
/** The snapshot as last written, with the newest time; `isSynced` once a write in this load set it. */
let current: Snapshot = EMPTY
let isSynced = false
let windows: Windows = {}
let configDirs: string[] = []
let tick: Timer | undefined
/** The read of settings, git and the session list in progress, and whether a caller asked for one more after it. */
let refreshing: Promise<void> | null = null
let isAgainAsked = false
let lastRefresh = Number.NEGATIVE_INFINITY
let lastNameRead = Number.NEGATIVE_INFINITY
let isNameReading = false
/** The model the main loop's latest request used, and whether a reply has named the effort yet. */
let requestedModel: string | null = null
let hasReplied = false
/** The effort of the main loop's latest reply: a /clear's empty snapshot takes it again. */
let lastEffort: string | null = null
/** The agent the session runs as (`--agent`), read at the start. */
let agentType: string | null = null
/** The kept value the engine brought back for this conversation (a resume or a fork), or null; a load forgets it. */
let restored: Kept | null = null
const notes: Notes = { git: 'not read yet', session: 'not read yet', effort: 'not known yet', thinking: 'on', time: 'not started yet' }

async function attempt<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work()
  } catch {
    return fallback
  }
}

/** What the conversation kept, or null when it kept nothing. */
async function readKept($: EngineInterface): Promise<Kept | null> {
  const held = await attempt(() => $.state.get(KEPT), null)
  return keptValue(held?.value)
}

/**
 * The snapshot with its time and lines started, when it has no time yet: a
 * process start, or a conversation a /clear or a resume bound (its snapshot
 * starts empty). Any read of everything starts it, so a missed event leaves no
 * time out.
 */
function startIfNew(s: Snapshot, usage: UsageNow | null, kept: Kept | null, now: number): Snapshot {
  if (s.startedAt !== null) return s
  notes.time = resumeNote(usage, kept, now)
  return { ...s, ...resumeFrom(usage, kept, now) }
}

/**
 * Keeps the line counts and the duration with the conversation, as Claude Code
 * keeps its own for a resume: only as the conversation ends, when it writes
 * them too. A fork of a running session copies what both wrote last, and a
 * crash leaves both at the last end. Never throws.
 */
async function keep($: EngineInterface, s: Snapshot) {
  if (s.startedAt === null) return
  const startedAt = s.startedAt
  const now = await attempt<number | null>(() => $.clock.now(), null)
  if (now === null) return
  const kept: Kept = { added: s.linesAdded, removed: s.linesRemoved, elapsedMs: Math.max(0, Math.round(now - startedAt)) }
  await attempt(() => $.state.set(KEPT, kept, { lasts: 'transcript' }), null)
}

/** The rows as they would be drawn: a new time that changes none of them needs no write. */
function drawnKey(s: Snapshot): string {
  return JSON.stringify(rows(s, settings, windows))
}

function sameValues(a: Snapshot, b: Snapshot): boolean {
  return JSON.stringify({ ...a, now: 0 }) === JSON.stringify({ ...b, now: 0 })
}

/**
 * Applies `edit` to the snapshot. It writes, and so redraws, only when a value
 * or the drawn rows change; a newer time alone is kept here until then.
 * Resolves the snapshot it left, or null when it failed. Never throws: a
 * status line must not fail a turn.
 */
async function change($: EngineInterface, edit: (s: Snapshot, now: number) => Snapshot): Promise<Snapshot | null> {
  try {
    const now = await $.clock.now()
    if (isSynced) {
      const next = { ...edit(current, now), now: Math.max(current.now ?? 0, now) }
      if (sameValues(next, current) && drawnKey(next) === drawnKey(current)) {
        current = next
        return next
      }
    }
    // What this write landed: a hook's write that overlaps it runs its edit again on top of it.
    const written = await update($, snapshot, s => {
      // The timer, measure and step hooks overlap: a late write keeps the newer time.
      current = { ...edit(s, now), now: Math.max(s.now ?? 0, now) }
      return current
    })
    isSynced = true
    return written
  } catch {
    // The rows keep what they showed; the next change writes again rather than trust `current`.
    isSynced = false
    return null
  }
}

function joinPath(folder: string, name: string): string {
  return folder.endsWith('/') || folder.endsWith('\\') ? `${folder}${name}` : `${folder}/${name}`
}

/**
 * The folder the folder section counts from, found as the command finds it: the
 * project folder when the session runs below it, else the nearest folder up
 * from where it runs that holds `.git`, else none.
 */
async function findDirRoot($: EngineInterface, cwd: string, projectDir: string | null): Promise<string | null> {
  if (projectDir !== null) {
    const below = relativeInside(projectDir, cwd)
    if (below !== null && below !== '') return projectDir
  }
  for (const folder of foldersUp(cwd)) {
    if (await attempt(() => $.fs.exists(joinPath(folder, '.git')), false)) return folder
  }
  return null
}

/** Reads where the session runs (it follows /cd and worktree moves), the folder root, and git's branch and changes. Never throws. */
async function refreshGit($: EngineInterface) {
  const cwd = await attempt<string | null>(() => $.session.cwd(), current.cwd)
  const projectDir = await attempt<string | null>(() => $.session.root(), current.projectDir)
  if (cwd === null) return
  const dirRoot = settings.shown.dir ? await findDirRoot($, cwd, projectDir) : current.dirRoot
  let found: Partial<Snapshot> = {}
  if (!settings.shown.branch) {
    notes.git = 'not read, as the branch section is hidden'
  } else {
    try {
      const copy = await $.vcs.detect({ path: cwd })
      if (copy === null) {
        found = { branch: null, isDirty: false }
        notes.git = 'no git working copy here, so no branch'
      } else {
        const status = await $.vcs.status({ path: cwd })
        // A detached HEAD shows the short commit id, as `git rev-parse --short HEAD` gives it in most repositories.
        const branch = copy.branch ?? (copy.revision === null ? null : copy.revision.slice(0, 7))
        // Like `git diff --quiet` and `git diff --cached --quiet`: untracked files do not count.
        const isDirty = status.unknown === undefined && status.changes.some(c => c.state !== 'untracked')
        found = { branch, isDirty }
        notes.git =
          status.unknown === undefined
            ? `${branch ?? 'no branch'}${isDirty ? ', with changes to tracked files' : ''}`
            : `${branch ?? 'no branch'}; changes unknown (${status.unknown})`
      }
    } catch {
      // git could not run this time: the branch keeps what it showed.
      notes.git = 'git could not be run, so the branch keeps its last value'
    }
  }
  await change($, s => ({ ...s, cwd, projectDir, dirRoot, worktree: claudeWorktree(projectDir ?? cwd), ...found }))
}

/** Reads the session's name and Remote Control id from the session list, as the command does. Never throws. */
async function refreshSession($: EngineInterface) {
  if (!settings.shown.session) {
    // The command reads no file when the section is hidden, and so shows no Remote Control id either.
    notes.session = 'not read, as the session section is hidden'
    await change($, s => ({ ...s, peerName: null, bridgeId: null }))
    return
  }
  // Read each time: /clear, /resume and /branch move the session to another id.
  const id = await attempt<string | null>(() => $.session.id(), null)
  if (id === null) {
    notes.session = 'no session id to look up'
    return
  }
  let best: Registered | null = null
  let hasList = false
  for (const dir of configDirs) {
    const folder = joinPath(dir, 'sessions')
    const entries = await attempt(() => $.fs.list(folder), null)
    if (entries === null) continue
    hasList = true
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.size > 65_536) continue
      const text = await attempt(() => $.fs.read(joinPath(folder, entry.name)), null)
      const found = text === null ? null : parseEntry(text, id)
      if (found !== null && (best === null || found.updatedAt > best.updatedAt)) best = found
    }
    if (best !== null) break
  }
  // The session moved on during the read (a /clear or a /resume): the read that move starts names it.
  const after = await attempt<string | null>(() => $.session.id(), null)
  if (after !== id) return
  notes.session =
    best !== null
      ? `${best.name}${best.bridge === null ? '' : ', Remote Control connected'}`
      : hasList
        ? 'not in the session list yet'
        : 'the session list could not be read'
  const name = best?.name ?? null
  const bridge = best?.bridge ?? null
  await change($, s => ({ ...s, peerName: name, bridgeId: bridge }))
}

/** The auto-compact window as the settings name it now (`/config` can change it during a session). */
async function readWindows($: EngineInterface): Promise<Windows> {
  const env = await attempt(() => $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW'), undefined)
  const setting = await attempt(() => $.settings.read({ key: 'autoCompactWindow' }), undefined)
  const settings = typeof setting === 'number' ? String(setting) : typeof setting === 'string' ? setting : undefined
  return { env, settings }
}

/** Thinking as the settings set it now (`/config` can switch it during a session). */
async function readThinking($: EngineInterface): Promise<boolean> {
  const setting = await attempt(() => $.settings.read({ key: 'alwaysThinkingEnabled' }), undefined)
  const budget = await attempt(() => $.env.get('MAX_THINKING_TOKENS'), undefined)
  const thinking = thinkingOn(setting, budget)
  notes.thinking = thinking ? 'on' : 'off (alwaysThinkingEnabled is false, or MAX_THINKING_TOKENS is 0)'
  return thinking
}

/** The effort before the first reply: CLAUDE_CODE_EFFORT_LEVEL, else the model's own setting, else `effortLevel`. */
async function settingsEffort($: EngineInterface, model: string | null): Promise<string | null> {
  const fromEnv = (await attempt(() => $.env.get('CLAUDE_CODE_EFFORT_LEVEL'), undefined))?.trim().toLowerCase()
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  const perModel = await attempt(() => $.settings.read({ key: 'modelSettings' }), undefined)
  if (model !== null && typeof perModel === 'object' && perModel !== null) {
    const table = perModel as Record<string, unknown>
    const own = table[model] ?? table[model.replace(/\[1m\]$/i, '')]
    const level = typeof own === 'object' && own !== null ? (own as { effortLevel?: unknown }).effortLevel : undefined
    if (typeof level === 'string') return level
  }
  const level = await attempt(() => $.settings.read({ key: 'effortLevel' }), undefined)
  return typeof level === 'string' ? level : null
}

/** One read of everything outside the session's own events. Never throws. */
async function readAll($: EngineInterface) {
  windows = await readWindows($)
  const thinking = await readThinking($)
  const configured = await attempt<string | null>(() => $.session.model(), null)
  const effort = hasReplied ? lastEffort : await settingsEffort($, configured)
  if (!hasReplied && effort !== null) notes.effort = `${effort}, from the settings until the first reply`
  // A /clear goes on without session.start, from an empty snapshot: the engine's figures and what the hooks saw fill it again.
  const usage = await attempt(() => $.session.usage(), null)
  const kept = await readKept($)
  await change($, (s, now) => ({
    ...withUsage(startIfNew(s, usage, restored ?? kept, now), usage, now),
    thinking,
    agent: agentType,
    model: pickModel(configured, requestedModel) ?? s.model,
    effort: hasReplied ? lastEffort : (effort ?? s.effort),
  }))
  await Promise.all([refreshGit($), refreshSession($), syncTimer($)])
}

/**
 * Reads the settings, git and the session list again, one read at a time. A call
 * during a read asks for one more after it; with `force` false, a call within
 * REFRESH_GAP_MS of the last read does nothing. Never throws.
 */
async function refresh($: EngineInterface, force = true): Promise<void> {
  if (refreshing !== null) {
    if (force) isAgainAsked = true
    return refreshing
  }
  if (!force) {
    const now = await attempt(() => $.clock.now(), Number.POSITIVE_INFINITY)
    if (now - lastRefresh < REFRESH_GAP_MS) return
    // Another call may have started a read while the clock answered.
    if (refreshing !== null) return refreshing
  }
  refreshing = (async () => {
    try {
      do {
        isAgainAsked = false
        lastRefresh = await attempt(() => $.clock.now(), lastRefresh)
        try {
          await readAll($)
        } catch {
          // The rows keep what they showed.
        }
      } while (isAgainAsked)
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/** Runs the clock while the desktop app or VS Code is attached; a terminal alone needs none. */
async function syncTimer($: EngineInterface) {
  // A failed read changes nothing: the clock keeps running, or stays off.
  const surfaces = await attempt<readonly string[] | null>(() => $.session.surfaces(), null)
  if (surfaces === null) return
  const isDrawn = surfaces.some(surface => DRAWN_ON.has(surface))
  if (!isDrawn) {
    tick?.cancel()
    tick = undefined
    return
  }
  if (tick !== undefined) return
  try {
    // Each tick moves the time on; it writes only when a drawn row changes.
    tick = $.clock.every(TICK_MS, () => void onTick($))
  } catch {
    // No timer: the rows still move on with each event.
  }
}

/** Moves the time on, and reads the session list again every NAME_GAP_MS, apart from any other read. Never throws. */
async function onTick($: EngineInterface) {
  await change($, s => s)
  if (refreshing !== null || isNameReading) return
  const now = await attempt<number | null>(() => $.clock.now(), null)
  if (now === null || now - lastNameRead < NAME_GAP_MS) return
  lastNameRead = now
  isNameReading = true
  try {
    await refreshSession($)
  } catch {
    // The rows keep the name they showed.
  } finally {
    isNameReading = false
  }
}

/** The folders the command looks for the session list in: `CLAUDE_CONFIG_DIR`, then `~/.claude`. */
async function findConfigDirs($: EngineInterface): Promise<string[]> {
  const info = await attempt(() => $.session.info(), null)
  const isWindows = info?.platform === 'windows'
  const profile = await attempt(() => $.env.get('USERPROFILE'), undefined)
  const homeVar = await attempt(() => $.env.get('HOME'), undefined)
  // Go's os.UserHomeDir, which the command uses: USERPROFILE on Windows, HOME elsewhere.
  const home = isWindows ? (profile ?? homeVar) : (homeVar ?? profile)
  const dirs: string[] = []
  const add = (dir: string | undefined) => {
    const d = dir?.trim()
    if (d === undefined || d === '') return
    if (!dirs.some(known => known.replace(/\\/g, '/').toLowerCase() === d.replace(/\\/g, '/').toLowerCase())) dirs.push(d)
  }
  add(await attempt(() => $.env.get('CLAUDE_CONFIG_DIR'), undefined))
  if (home !== undefined) add(joinPath(home, '.claude'))
  return dirs
}

async function start($: EngineInterface, cwd: string) {
  try {
    await $.command.register({ name: COMMAND, description: 'Show the two status rows and where their values come from' })
  } catch {
    // Refused or already there: the hooks still run.
  }
  configDirs = await findConfigDirs($)
  const info = await attempt(() => $.session.info(), null)
  agentType = info?.agentType ?? null
  const usage = await attempt(() => $.session.usage(), null)
  // A resumed conversation's kept value comes back ahead of session.start, unless hooks held it past two seconds.
  const kept = await readKept($)
  await change($, (s, now) => {
    // A reload finds the time set and keeps it, and the effort and model the rows showed: the module's copies start over.
    if (s.startedAt !== null && !hasReplied && s.model !== null) {
      hasReplied = true
      lastEffort = s.effort
      requestedModel = s.model
      notes.effort = s.effort === null ? 'none on the latest reply' : `${s.effort}, from the latest reply`
      notes.time = 'kept from before the mod reloaded'
    }
    // A process start sets the time here.
    return {
      ...withUsage(startIfNew(s, usage, restored ?? kept, now), usage, now),
      agent: agentType,
      cwd: s.cwd ?? cwd,
    }
  })
  // Git can take seconds in a large repository: the session does not wait for it.
  void refresh($)
  await syncTimer($)
}

export const register: Register = (on, options) => {
  settings = readSettings(options)

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await start($, e.cwd)
    return started
  })

  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    await syncTimer($)
    void refresh($)
    return attached
  })

  on('session.detach', async ($, e, next) => {
    const detached = await next(e)
    await syncTimer($)
    return detached
  })

  // /clear, /resume, /branch and a rewind bind another conversation, whoever asks for it.
  on('session.load', async ($, e, next) => {
    const kind = loadKind(e)
    const before = current
    const restoredBefore = restored
    // The kept value of the conversation bound next comes back after session.end: before this hook reads it, or after.
    restored = null
    const loaded = await next(e)
    if (loaded.skip !== undefined) {
      // Refused: the conversation stays as it was.
      restored = restoredBefore
      return loaded
    }
    // The conversation may start from an empty snapshot: the next write reads it, not the copy here.
    isSynced = false
    const usage = await attempt(() => $.session.usage(), null)
    const kept = kind === 'resume' ? await readKept($) : null
    // The edit reads `restored` as it runs: a value that came back meanwhile wins, also where this write runs again.
    await change($, (s, now) => {
      const value = restored ?? kept
      if (kind === 'clear') notes.time = 'counted from the /clear'
      if (kind === 'branch') notes.time = "counted from the /branch, as Claude Code's own counts start over"
      if (kind === 'resume') notes.time = resumeNote(usage, value, now)
      return afterLoad(s, kind, usage, now, value, before)
    })
    void refresh($)
    return loaded
  }).catch(($, e, next) => next(e))

  // A kept value the engine brings back: ahead of session.start at a process start, after session.end on a
  // resume inside the process, or later where hooks held it past two seconds. A start that was a guess takes it.
  on('state.set', { plugin: 'statusline-mod', key: 'kept' }, async ($, e, next) => {
    const set = await next(e)
    if (next.origin.plugin === 'engine') {
      const kept = keptValue(e.value)
      restored = kept
      if (kept !== null) {
        const usage = await attempt(() => $.session.usage(), null)
        await change($, (s, now) => {
          const taken = afterLateKept(s, usage, kept, now)
          if (taken !== s) notes.time = resumeNote(usage, kept, now)
          return taken
        })
      }
    }
    return set
  }).catch(($, e, next) => next(e))

  // The duration as the conversation ends (an exit, a /clear, a resume inside the process), as Claude Code
  // writes its own counts then. The next conversation's kept value comes back after session.end.
  on('session.end', async ($, e, next) => {
    if (e.reason !== 'unload') await keep($, current)
    return next(e)
  })

  // A compaction of the main loop: no request to read until the next one, and the summary's cost in the ledger.
  // A precompute installs nothing, and a skip leaves the conversation as it was.
  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && compacted.skip === undefined) {
      const usage = await attempt(() => $.session.usage(), null)
      await change($, s => afterCompact(s, usage))
    }
    return compacted
  }).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    const measured = await next(e)
    await change($, s => ({
      ...s,
      tokens: e.context.tokens ?? null,
      window: e.context.window,
      costUsd: e.cost === undefined ? s.costUsd : e.cost.usd,
      // A measure without limits keeps the last ones, as the statusLine payload kept them across a /clear.
      limits: e.rateLimits.length > 0 ? toLimits(e.rateLimits) : s.limits,
    }))
    return measured
  })

  // turn.step streams: the hook is an async generator that passes the chunks on.
  on('turn.step', async function* ($, e, next) {
    // A subagent runs a model of its own: the rows show the main loop's.
    const isMain = e.agentId === undefined
    if (isMain) {
      // No effort on this request (a model without it, or none set): the rows show none.
      const effort = e.effort === undefined ? null : String(e.effort)
      hasReplied = true
      lastEffort = effort
      requestedModel = e.model
      notes.effort = effort === null ? 'none on the latest reply' : `${effort}, from the latest reply`
      const configured = await attempt<string | null>(() => $.session.model(), null)
      // From the first reply on, a kept value the engine brings back is a rewind's, not this start's.
      await change($, s => ({ ...s, model: pickModel(configured, e.model), effort, isStartGuess: false }))
    }
    const stepped = yield* next(e)
    if (isMain) {
      if (stepped.usage !== null) {
        const hit = hitRate(stepped.usage)
        if (hit !== null) await change($, s => ({ ...s, cacheHit: hit }))
      }
      // A turn's edits change git: read it again, at most once in REFRESH_GAP_MS.
      void refresh($, false)
    }
    return stepped
  })

  // The lines the session's file edits added and removed, as Claude Code counts them.
  // The hook only reads the result: when it fails, the call goes on as it ran.
  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined) {
      const result: unknown = ran.result
      const isStaged = typeof result === 'object' && result !== null && (result as { staged?: unknown }).staged === true
      const counted = isStaged ? null : patchLines(result)
      if (counted !== null && (counted.added > 0 || counted.removed > 0)) {
        await change($, s => ({ ...s, linesAdded: s.linesAdded + counted.added, linesRemoved: s.linesRemoved + counted.removed }))
      }
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)
    // A subagent's turn reads its own folder; the main loop's end reads the session's.
    if (e.agentId === undefined) void refresh($)
    return completed
  })

  on('command.run', { command: COMMAND }, async $ => {
    await refresh($)
    await change($, s => s)
    return { text: report(current, settings, windows, notes), isTextDisplayOnly: true as const }
  }).catch(() => ({ text: 'statusline-mod: the report failed. Run /statusline-mod again.', isTextDisplayOnly: true as const }))

  // The desktop app and VS Code: the two rows, above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!DRAWN_ON.has(e.surface) || e.props.hasSurvey) return next(e)
    const drawn = rows(await read($, snapshot), settings, windows).filter(row => row.length > 0)
    if (drawn.length === 0) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const runs = (row: Run[]) =>
      merge(row).map((run, i) => (
        <Text key={String(i)} {...guiStyle(run.sgr)}>
          {run.text}
        </Text>
      ))
    return (
      <Box flexDirection="column">
        {drawn.map((row, i) => (
          <Text key={`row${i}`} mono>
            {runs(row)}
          </Text>
        ))}
      </Box>
    )
  })
}
