import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Kept, Snapshot } from '../types'
import {
  DEFAULT_LEVELS,
  EMPTY,
  LEVELS,
  NO_SOURCES,
  afterCompact,
  ansi,
  afterLateKept,
  afterLoad,
  capEffort,
  claudeWorktree,
  effortVarLevel,
  foldersUp,
  guiStyle,
  hitRate,
  isDrawnOn,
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
  safeText,
  settingsEffortOf,
  statusText,
  thinkingOf,
  toLimits,
  windowsOf,
  withUsage,
} from './format'
import type { CopyTarget, Notes, Registered, Run, Settings, Sources, UsageNow, Windows } from './format'

const COMMAND = 'statusline-mod'
/** With update_every_second, the duration counts seconds. */
const TICK_MS = 1_000
/** During a turn, git and the session list are read at most this often: the command caches git for 5 seconds. */
const REFRESH_GAP_MS = 5_000
/**
 * While the desktop app or VS Code draws the rows, the clock reads the session list and the settings this
 * often: the app names a session after its first reply, and /rc adds the Remote Control id once it connects.
 * A terminal reads them on the events, as the command does.
 */
const NAME_GAP_MS = 10_000
/** After the settings change, the read waits this long, for the change to land: a burst of changes makes one read. */
const SETTLE_MS = 300
/** What a toast calls each run a click copies. */
const COPY_NAMES: Readonly<Record<CopyTarget, string>> = { session: 'the session name', bridge: 'the Remote Control id' }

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
/** The read of the session list in progress; a call during it asks for one more, clock-only if every caller was. */
let sessionReading: Promise<void> | null = null
let isSessionAgain = false
let isSessionAgainClockOnly = true
/** The session list files as last read, by path: a file whose time and size stay the same is not read again. */
let listCache = new Map<string, { mtimeMs: number; size: number; text: string }>()
/** The model the main loop's latest request used (or a switch chose since), and whether a reply has named the effort yet. */
let requestedModel: string | null = null
let hasReplied = false
/** The effort of the main loop's latest reply, or of a change to the settings since: a /clear's empty snapshot takes it again. */
let lastEffort: string | null = null
/** The level a person chose with /effort since the latest reply, or null. */
let effortChoice: string | null = null
/** settingsEffortOf when the rows last took an effort (a reply, a choice, a change); undefined before the first. */
let settingsSeen: string | null | undefined = undefined
/** The settings keys and variables as last read: a request reads them here, with no read of its own. */
let sources: Sources = NO_SOURCES
/** A read after a change to the settings is waiting for the change to land: the changes meanwhile join it. */
let isReadScheduled = false
/**
 * Raised by each event that sets the model or the effort (a reply, a switch, /effort): a read that began
 * before one leaves that value as the event set it.
 */
let modelGen = 0
let effortGen = 0
/** Set once start() has taken what the snapshot held: no read writes before, as a reload's snapshot is the reply's. */
let isStarted = false
/** Whether an attached surface draws the rows, and whether one of them is an app; with none (`claude -p`), the events read nothing. */
let isShownAnywhere = false
let isAppDrawn = false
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
 * or the drawn rows change; a newer time alone is kept here until then. A
 * change the clock alone asks for (`isClockOnly`) leaves the time where the
 * last event left it, unless update_every_second is on: the command's time
 * moves with each message, and a redraw ends a selection in the desktop app.
 * Resolves the snapshot it left, or null when it failed. Never throws: a
 * status line must not fail a turn.
 */
async function change(
  $: EngineInterface,
  edit: (s: Snapshot, now: number) => Snapshot,
  isClockOnly = false,
): Promise<Snapshot | null> {
  try {
    const now = await $.clock.now()
    const stamp = (s: Snapshot) => (isClockOnly && !settings.isLive && s.now !== null ? s.now : Math.max(s.now ?? 0, now))
    if (isSynced) {
      const next = { ...edit(current, now), now: stamp(current) }
      if (sameValues(next, current) && drawnKey(next) === drawnKey(current)) {
        current = next
        return next
      }
    }
    // What this write landed: a hook's write that overlaps it runs its edit again on top of it.
    const written = await update($, snapshot, s => {
      // The timer, measure and step hooks overlap: a late write keeps the newer time.
      current = { ...edit(s, now), now: stamp(s) }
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

/**
 * Reads the session's name and Remote Control id from the session list, as the
 * command does, one read at a time: a call during a read asks for one more
 * after it. `isClockOnly`: the clock asked, so the time stays. Never throws.
 */
async function refreshSession($: EngineInterface, isClockOnly = false): Promise<void> {
  if (sessionReading !== null) {
    isSessionAgain = true
    isSessionAgainClockOnly &&= isClockOnly
    return sessionReading
  }
  sessionReading = (async () => {
    let clockOnly = isClockOnly
    try {
      do {
        isSessionAgain = false
        isSessionAgainClockOnly = true
        await readSessionList($, clockOnly)
        clockOnly = isSessionAgainClockOnly
      } while (isSessionAgain)
    } finally {
      sessionReading = null
    }
  })()
  return sessionReading
}

/** The text of one session list file: read again only when its time or size changed since the last read. */
async function listedText($: EngineInterface, path: string, entry: { mtimeMs: number; size: number }, seen: typeof listCache) {
  const known = listCache.get(path)
  // A time of 0 tells nothing: such a file is read each time.
  if (known !== undefined && entry.mtimeMs > 0 && known.mtimeMs === entry.mtimeMs && known.size === entry.size) {
    seen.set(path, known)
    return known.text
  }
  const text = await attempt<string | null>(() => $.fs.read(path), null)
  if (text !== null) seen.set(path, { mtimeMs: entry.mtimeMs, size: entry.size, text })
  return text
}

async function readSessionList($: EngineInterface, isClockOnly: boolean) {
  if (!settings.shown.session) {
    // The command reads no file when the section is hidden, and so shows no Remote Control id either.
    notes.session = 'not read, as the session section is hidden'
    await change($, s => ({ ...s, peerName: null, bridgeId: null }), isClockOnly)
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
  const seen: typeof listCache = new Map()
  for (const dir of configDirs) {
    const folder = joinPath(dir, 'sessions')
    const entries = await attempt(() => $.fs.list(folder), null)
    if (entries === null) continue
    hasList = true
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.size > 65_536) continue
      const text = await listedText($, joinPath(folder, entry.name), entry, seen)
      const found = text === null ? null : parseEntry(text, id)
      if (found !== null && (best === null || found.updatedAt > best.updatedAt)) best = found
    }
    if (best !== null) break
  }
  // The cache holds what this read listed: a file gone from the list drops out.
  listCache = seen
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
  await change($, s => ({ ...s, peerName: name, bridgeId: bridge }), isClockOnly)
}

/**
 * Reads the settings keys and the variables that change the rows: the window, thinking and the effort.
 * Claude Code holds the settings in memory, so this reads no file. A read that fails keeps the last
 * value. Never throws.
 */
async function readSources($: EngineInterface): Promise<Sources> {
  const last = sources
  return {
    autoCompactWindow: await attempt(() => $.settings.read({ key: 'autoCompactWindow' }), last.autoCompactWindow),
    alwaysThinkingEnabled: await attempt(() => $.settings.read({ key: 'alwaysThinkingEnabled' }), last.alwaysThinkingEnabled),
    modelSettings: await attempt(() => $.settings.read({ key: 'modelSettings' }), last.modelSettings),
    effortLevel: await attempt(() => $.settings.read({ key: 'effortLevel' }), last.effortLevel),
    maxEffortLevel: await attempt(() => $.settings.read({ key: 'maxEffortLevel' }), last.maxEffortLevel),
    effortVar: await attempt(() => $.env.get('CLAUDE_CODE_EFFORT_LEVEL'), last.effortVar),
    windowVar: await attempt(() => $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW'), last.windowVar),
    thinkingVar: await attempt(() => $.env.get('MAX_THINKING_TOKENS'), last.thinkingVar),
  }
}

/** Thinking as the sources set it, with its note. */
function thinkingNow(): boolean {
  const thinking = thinkingOf(sources)
  notes.thinking = thinking ? 'on' : 'off (alwaysThinkingEnabled is false, or MAX_THINKING_TOKENS is 0)'
  return thinking
}

/** What /model shows (an id, or an alias such as `opus`), and the model's names: the id the rows name, then that. */
async function modelNames($: EngineInterface): Promise<{ configured: string | null; names: (string | null)[] }> {
  const configured = await attempt<string | null>(() => $.session.model(), null)
  return { configured, names: [pickModel(configured, requestedModel), configured] }
}

/**
 * The effort the rows show, from the sources as last read: before the first reply the settings', after
 * it the latest reply's. A change to the settings since (alt+P's picker, /effort, /config, an edit, a
 * switch to a model with an effort of its own) or an /effort choice shows until the next reply; a
 * setting taken away shows none, as the model's default runs and a mod learns it from the next reply.
 */
function currentEffort(names: readonly (string | null)[]): string | null {
  const fromSettings = settingsEffortOf(sources, names)
  if (settingsSeen !== undefined && fromSettings !== settingsSeen) {
    settingsSeen = fromSettings
    effortChoice = null
    lastEffort = fromSettings
    notes.effort =
      fromSettings === null
        ? "none: the settings name no level now, so the model's default runs until a reply names it"
        : `${fromSettings}, from the settings after a change`
    return fromSettings
  }
  if (effortChoice !== null) return effortChoice
  if (hasReplied) return lastEffort
  notes.effort = fromSettings === null ? 'none until the first reply: the settings name no level' : `${fromSettings}, from the settings until the first reply`
  return fromSettings
}

/**
 * Shows what the sources set: the window, thinking and the effort. `gen`: effortGen when the read began; an
 * event that set the effort since (a reply, /effort) leaves it as the event set it. `isClockOnly`: no
 * message asked, so the time stays.
 */
async function applySwitches($: EngineInterface, isClockOnly: boolean, gen: number) {
  windows = windowsOf(sources)
  const thinking = thinkingNow()
  const { names } = await modelNames($)
  const effort = gen === effortGen ? currentEffort(names) : undefined
  await change($, s => ({ ...s, thinking, effort: effort !== undefined && gen === effortGen ? effort : s.effort }), isClockOnly)
}

/**
 * Reads what a person can switch with no request: the effort, thinking and the compaction window, from
 * the settings and the environment. No file, no git, no session list. Never throws.
 */
async function readSwitches($: EngineInterface, isClockOnly = false) {
  if (!isStarted) return
  try {
    const gen = effortGen
    sources = await readSources($)
    await applySwitches($, isClockOnly, gen)
  } catch {
    // The rows keep what they showed.
  }
}

/**
 * After a change to the settings (the engine merged them again, a file changed): one read once the change
 * has landed, SETTLE_MS later, for the changes of the burst together. Never throws.
 */
function scheduleRead($: EngineInterface) {
  if (isReadScheduled || !isStarted) return
  isReadScheduled = true
  void (async () => {
    await attempt(() => $.clock.sleep(SETTLE_MS), undefined)
    // A change from here on asks for a read of its own.
    isReadScheduled = false
    await readSwitches($, true)
  })()
}

/**
 * /effort <level>: the rows show the level now, held under maxEffortLevel, until the next reply or a change
 * to the settings. /effort auto: the settings' level, or none until the next reply names the model's
 * default. A level CLAUDE_CODE_EFFORT_LEVEL names stands over both. Never throws.
 */
async function chooseEffort($: EngineInterface, args: string) {
  if (!isStarted) return
  try {
    const asked = args.trim().toLowerCase()
    const before = effortGen
    sources = await readSources($)
    const isLevel = LEVELS.test(asked)
    if (effortVarLevel(sources) !== null || !(isLevel || DEFAULT_LEVELS.test(asked))) {
      // The variable over it, or no level (the picker): the settings name what follows.
      await applySwitches($, false, before)
      return
    }
    const { names } = await modelNames($)
    effortGen += 1
    const gen = effortGen
    const fromSettings = settingsEffortOf(sources, names)
    // A change to the settings counts from here: a choice Claude Code also saves shows the same level.
    settingsSeen = fromSettings
    let shown: string | null
    if (isLevel) {
      shown = capEffort(asked, sources.maxEffortLevel)
      effortChoice = shown
      notes.effort = shown === asked ? `${asked}, chosen with /effort` : `${shown}: /effort ${asked}, held under maxEffortLevel`
    } else {
      shown = fromSettings
      effortChoice = null
      lastEffort = fromSettings
      notes.effort =
        fromSettings === null
          ? `none: /effort ${asked} runs the model's default, which the next reply names`
          : `${fromSettings}, from the settings after /effort ${asked}`
    }
    await change($, s => (gen === effortGen ? { ...s, effort: shown } : s))
  } catch {
    // The rows keep what they showed.
  }
}

/**
 * A model switch on the rows: the new model, and the effort the settings give it. A reply, another switch or
 * an /effort that came meanwhile wins. Never throws.
 */
async function showSwitch($: EngineInterface, gen: number) {
  try {
    const effortAt = effortGen
    sources = await readSources($)
    windows = windowsOf(sources)
    const thinking = thinkingNow()
    const { configured, names } = await modelNames($)
    const effort = effortAt === effortGen ? currentEffort(names) : undefined
    await change($, s => ({
      ...s,
      thinking,
      model: gen === modelGen ? (pickModel(configured, requestedModel) ?? s.model) : s.model,
      effort: effort !== undefined && effortAt === effortGen ? effort : s.effort,
    }))
  } catch {
    // The rows keep what they showed until the next reply.
  }
}

/** One read of everything outside the session's own events. An event that set the model or the effort meanwhile wins. Never throws. */
async function readAll($: EngineInterface) {
  const gens = { model: modelGen, effort: effortGen }
  sources = await readSources($)
  windows = windowsOf(sources)
  const thinking = thinkingNow()
  const { configured, names } = await modelNames($)
  const effort = gens.effort === effortGen ? currentEffort(names) : undefined
  // A /clear goes on without session.start, from an empty snapshot: the engine's figures and what the hooks saw fill it again.
  const usage = await attempt(() => $.session.usage(), null)
  const kept = await readKept($)
  await change($, (s, now) => ({
    ...withUsage(startIfNew(s, usage, restored ?? kept, now), usage, now),
    thinking,
    agent: agentType,
    model: gens.model === modelGen ? (pickModel(configured, requestedModel) ?? s.model) : s.model,
    effort: effort !== undefined && gens.effort === effortGen ? effort : s.effort,
  }))
  await Promise.all([refreshGit($), refreshSession($), syncTimer($)])
}

/** A read an event asks for: none while no attached surface draws the rows (`claude -p`, or every surface switched off). */
function autoRefresh($: EngineInterface, force = true) {
  if (isShownAnywhere) void refresh($, force)
}

/**
 * Reads the settings, git and the session list again, one read at a time. A call
 * during a read asks for one more after it; with `force` false, a call within
 * REFRESH_GAP_MS of the last read does nothing. Never throws.
 */
async function refresh($: EngineInterface, force = true): Promise<void> {
  if (!isStarted) return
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

/**
 * Notes which attached surfaces draw the rows, and runs the clock where one needs it: an app, for the name it
 * gives the session; any surface, with update_every_second. A terminal alone reads on the events, as the
 * command does, and with nothing drawn (`-p`, or every switch off) the clock stops.
 */
async function syncTimer($: EngineInterface) {
  // A failed read changes nothing: the clock keeps running, or stays off.
  const surfaces = await attempt<readonly string[] | null>(() => $.session.surfaces(), null)
  if (surfaces === null) return
  isShownAnywhere = surfaces.some(surface => isDrawnOn(settings, surface))
  isAppDrawn = surfaces.some(surface => surface !== 'terminal' && isDrawnOn(settings, surface))
  if (!isAppDrawn && !(settings.isLive && isShownAnywhere)) {
    tick?.cancel()
    tick = undefined
    return
  }
  if (tick !== undefined) return
  try {
    // update_every_second: each second moves the time on. Else each tick reads the session list and the settings.
    // Either way a tick writes only when a drawn row changes.
    tick = $.clock.every(settings.isLive ? TICK_MS : NAME_GAP_MS, () => void onTick($))
  } catch {
    // No timer: the rows still move on with each event.
  }
}

/**
 * With update_every_second, moves the time on. While an app draws the rows, reads the settings and the
 * session list again every NAME_GAP_MS, apart from any other read. Never throws.
 */
async function onTick($: EngineInterface) {
  if (settings.isLive) await change($, s => s)
  if (!isAppDrawn || refreshing !== null) return
  const now = await attempt<number | null>(() => $.clock.now(), null)
  // Without update_every_second, each tick is NAME_GAP_MS apart.
  if (now === null || (settings.isLive && now - lastNameRead < NAME_GAP_MS)) return
  lastNameRead = now
  // The app's own picker can change the effort with no event the mod hears: the settings name it.
  await readSwitches($, true)
  await refreshSession($, true)
}

/** Copies a run's text on the surface the click came from, and says in a toast how it went. Never throws. */
async function copyRun($: EngineInterface, text: string, target: CopyTarget, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']) {
  const name = COPY_NAMES[target]
  const copied = await attempt(() => $.ui.copy({ text, surface }), null)
  const said =
    copied === null ? `Could not copy ${name}` : copied.isCopied ? `Copied ${name}: ${text}` : `Could not copy ${name} (${copied.reason})`
  try {
    $.ui.toast(said)
  } catch {
    // No toast: the copy still happened, or did not.
  }
}

/** The runs of a row in order: a group of runs drawn as one Text, or a run a click copies. */
function pieces(runs: readonly Run[]): (Run[] | Run)[] {
  const out: (Run[] | Run)[] = []
  for (const run of runs) {
    const last = out[out.length - 1]
    if (run.copy !== undefined) out.push(run)
    else if (Array.isArray(last)) last.push(run)
    else out.push([run])
  }
  return out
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
  sources = await readSources($)
  windows = windowsOf(sources)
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
  // From here the reads write: a reload's snapshot has given the module its reply's effort and model.
  isStarted = true
  // After a reload, a change to the settings counts from here.
  if (hasReplied) settingsSeen = settingsEffortOf(sources, (await modelNames($)).names)
  await syncTimer($)
  // Git can take seconds in a large repository: the session does not wait for it.
  autoRefresh($)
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
    autoRefresh($)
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
    autoRefresh($)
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
      effortChoice = null
      requestedModel = e.model
      modelGen += 1
      effortGen += 1
      const gens = { model: modelGen, effort: effortGen }
      notes.effort = effort === null ? 'none on the latest reply' : `${effort}, from the latest reply`
      const { configured, names } = await modelNames($)
      // A change to the settings counts from this reply. The sources as last read: the request waits for no read.
      settingsSeen = settingsEffortOf(sources, names)
      // From the first reply on, a kept value the engine brings back is a rewind's, not this start's.
      await change($, s => ({
        ...s,
        model: gens.model === modelGen ? pickModel(configured, e.model) : s.model,
        effort: gens.effort === effortGen ? effort : s.effort,
        isStartGuess: false,
      }))
    }
    const stepped = yield* next(e)
    if (isMain) {
      if (stepped.usage !== null) {
        const hit = hitRate(stepped.usage)
        if (hit !== null) await change($, s => ({ ...s, cacheHit: hit }))
      }
      // A turn's edits change git: read it again, at most once in REFRESH_GAP_MS.
      autoRefresh($, false)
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
    if (e.agentId === undefined) autoRefresh($)
    return completed
  })

  // A model switch of the main loop: alt+P's picker, /model, the /config Model row, fast mode's promotion. The
  // rows name the new model now, as the command's do, and its effort from the settings: no file, no git. The
  // switch goes on without waiting for the rows.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const switched = await next(e)
    if (e.agent_id === undefined && isStarted) {
      requestedModel = e.to_model
      modelGen += 1
      void showSwitch($, modelGen)
    }
    return switched
  }).catch(($, e, next) => next(e))

  // A /config row of Claude Code's own (thinking, the effort, autoCompactWindow): read the settings now. The
  // mod's own rows reload the module.
  on('config.set', async ($, e, next) => {
    const set = await next(e)
    if (set.deny === undefined && e.provider.plugin === 'engine') void readSwitches($)
    return set
  }).catch(($, e, next) => next(e))

  // The engine merges the settings again once they change (alt+P's picker saving an effort, /config, an edit):
  // one read after the change lands, with the time left as it is. A plugin's read, this mod's too, asks for none.
  on('settings.read', async ($, e, next) => {
    const read = await next(e)
    if (next.origin.plugin === 'engine') scheduleRead($)
    return read
  }).catch(($, e, next) => next(e))

  // A settings file changed during the session: an edit, or another session's /config. The hook runs before the
  // change applies: the read waits for it. A skill's change is no setting.
  on('classic.ConfigChange', async ($, e, next) => {
    const changed = await next(e)
    if (e.source !== 'skills') scheduleRead($)
    return changed
  }).catch(($, e, next) => next(e))

  // /effort <level> shows at once; /rename and /rc read the session list, /cd the folder and git, with no wait for
  // the clock. The command goes on without waiting for the rows.
  // Built-in commands that change what the rows show with no request: the effort, the name, the Remote Control id, the folder.
  on('command.run', { command: ['effort', 'rename', 'remote-control', 'cd'] }, async ($, e, next) => {
    const ran = await next(e)
    if (e.command === 'effort') void chooseEffort($, e.args)
    else if (e.command === 'cd') autoRefresh($)
    else if (isShownAnywhere) void refreshSession($)
    return ran
  }).catch(($, e, next) => next(e))

  // The session's folder moved (a Bash cd the session keeps, a worktree): the folder and git, now.
  on('classic.CwdChanged', async ($, e, next) => {
    const moved = await next(e)
    if (e.agent_id === undefined) autoRefresh($)
    return moved
  }).catch(($, e, next) => next(e))

  on('command.run', { command: COMMAND }, async $ => {
    await refresh($)
    await change($, s => s)
    return { text: report(current, settings, windows, notes), isTextDisplayOnly: true as const }
  }).catch(() => ({ text: 'statusline-mod: the report failed. Run /statusline-mod again.', isTextDisplayOnly: true as const }))

  // A terminal: the two rows under the prompt, after the statusLine command's own rows.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    if (!settings.drawnOn.terminal) return next(e)
    const mine = rows(await read($, snapshot), settings, windows)
      .map(ansi)
      .filter(row => row !== '')
    const text = statusText(e.props.text, mine, e.props.maxRows)
    return text === null ? next(e) : next({ ...e, props: { ...e.props, text } })
  }).catch(($, e, next) => next(e))

  // The desktop app and VS Code: the two rows, above the prompt. A click on the session's name or its
  // Remote Control id copies it: VS Code lets no one select the band, nor the desktop app while it redraws.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface === 'terminal' || !isDrawnOn(settings, e.surface) || e.props.hasSurvey) return next(e)
    const drawn = rows(await read($, snapshot), settings, windows).filter(row => row.length > 0)
    if (drawn.length === 0) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const runText = (run: Run, key: string) => (
      <Text key={key} {...guiStyle(run.sgr)}>
        {safeText(run.text)}
      </Text>
    )
    const row = (runs: Run[], i: number) => {
      const parts = pieces(merge(runs))
      const only = parts[0]
      if (parts.length === 1 && Array.isArray(only)) {
        return (
          <Text key={`row${i}`} mono>
            {only.map((run, j) => runText(run, String(j)))}
          </Text>
        )
      }
      return (
        <Box key={`row${i}`} mono flexDirection="row" flexWrap="wrap">
          {parts.map((part, j) => {
            if (Array.isArray(part)) return <Text key={`part${j}`}>{part.map((run, k) => runText(run, String(k)))}</Text>
            const { copy, target } = part
            if (copy === undefined || target === undefined) return runText(part, `part${j}`)
            // A card with no chrome: the desktop app draws its Box, VS Code its label; both the run's own text.
            return (
              <Button
                key={`copy-${target}`}
                plain
                dimColor={guiStyle(part.sgr).dimColor}
                label={safeText(part.text)}
                onPress={press => copyRun($, copy, target, press.surface)}
              >
                <Box>{runText(part, 'text')}</Box>
              </Button>
            )
          })}
        </Box>
      )
    }
    return <Box flexDirection="column">{drawn.map(row)}</Box>
  }).catch(($, e, next) => next(e))
}
