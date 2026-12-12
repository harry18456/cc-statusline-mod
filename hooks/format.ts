// Pure formatting: no `$`, no engine calls. It ports the renderer of the
// claude-code-statusline command (internal/renderer/renderer.go, with its
// default symbols and true color), so the mod and the command draw the same
// two rows from the same facts. register.tsx feeds a Snapshot and the settings
// in; format.test.ts covers every function here.

import type { Kept, Limit, Snapshot } from '../types'

// ---------------------------------------------------------------- settings

/** The sections, named and ordered as the statusline command's `--hide` names them. */
export const SECTIONS = [
  'model',
  'effort',
  'bar',
  'size',
  'cost',
  'cache',
  'duration',
  'rate',
  'branch',
  'lines',
  'dir',
  'agent',
  'session',
  'bridge',
] as const
export type Section = (typeof SECTIONS)[number]

/**
 * Sections off until the person turns them on. The effort: a mod cannot follow it well. alt+P's max and
 * a pick of the level the settings hold send no event, and `T` reads the thinking setting, not a model
 * that always thinks.
 */
export const OFF_BY_DEFAULT: ReadonlySet<Section> = new Set<Section>(['effort'])

export const CONTEXT_WINDOWS = ['400k', '200k', 'model'] as const
export type ContextWindow = (typeof CONTEXT_WINDOWS)[number]

/** Where the rows can be drawn, each with its own switch (`show_in_<surface>`). */
export const SURFACES = ['terminal', 'desktop', 'vscode'] as const
export type DrawSurface = (typeof SURFACES)[number]

export type Settings = {
  contextWindow: ContextWindow
  shown: Readonly<Record<Section, boolean>>
  /** Where the rows are drawn. */
  drawnOn: Readonly<Record<DrawSurface, boolean>>
  /** `update_every_second`: the time counts seconds. Off, it moves with each message, as the command's does. */
  isLive: boolean
}

export const EMPTY: Snapshot = {
  model: null,
  effort: null,
  thinking: true,
  tokens: null,
  window: null,
  costUsd: null,
  cacheHit: null,
  limits: [],
  branch: null,
  isDirty: false,
  linesAdded: 0,
  linesRemoved: 0,
  cwd: null,
  projectDir: null,
  dirRoot: null,
  worktree: null,
  agent: null,
  peerName: null,
  bridgeId: null,
  startedAt: null,
  now: null,
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function flag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

/** Reads the `userConfig` values; anything missing or unknown falls back to the default. */
export function readSettings(options: Readonly<Record<string, unknown>>): Settings {
  const shown = {} as Record<Section, boolean>
  for (const section of SECTIONS) shown[section] = flag(options[`show_${section}`], !OFF_BY_DEFAULT.has(section))
  const drawnOn = {} as Record<DrawSurface, boolean>
  for (const surface of SURFACES) drawnOn[surface] = flag(options[`show_in_${surface}`], true)
  return {
    contextWindow: pick(options.context_window, CONTEXT_WINDOWS, '400k'),
    shown,
    drawnOn,
    isLive: flag(options.update_every_second, false),
  }
}

/** Whether the settings draw the rows on `surface`; a surface with no switch (a phone) draws none. */
export function isDrawnOn(set: Settings, surface: string): boolean {
  return (SURFACES as readonly string[]).includes(surface) && set.drawnOn[surface as DrawSurface]
}

// ---------------------------------------------------------------- numbers

/** Reads a token count such as `400000`, `400k` or `1m`; anything else is null. */
export function parseTokens(text: string | undefined): number | null {
  if (text === undefined) return null
  const m = /^\s*(\d+(?:\.\d+)?)\s*([km]?)\s*$/i.exec(text)
  if (m === null) return null
  const suffix = (m[2] ?? '').toLowerCase()
  const unit = suffix === 'k' ? 1_000 : suffix === 'm' ? 1_000_000 : 1
  const tokens = Math.round(Number(m[1] ?? '0') * unit)
  return tokens > 0 ? tokens : null
}

/** The auto-compact window as Claude Code's own configuration gives it, when it names a size. */
export type Windows = {
  /** `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. */
  env?: string
  /** The `autoCompactWindow` setting (`/config`); `auto` names no size. */
  settings?: string
}

export type Denominator = { tokens: number; source: 'env' | 'settings' | 'setting' | 'model' }

/**
 * The window the context percentage is measured against, as Claude Code's own
 * status line measures it: the auto-compact window. The
 * `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable wins, then the `autoCompactWindow`
 * setting, then this mod's `context_window` setting (a mod cannot read the
 * window `auto` picks); each is capped at the model's window. `model` takes the
 * model's window as the engine reports it.
 */
export function denominator(setting: ContextWindow, modelWindow: number | null, windows: Windows): Denominator | null {
  const model = modelWindow !== null && modelWindow > 0 ? modelWindow : null
  const env = parseTokens(windows.env)
  const configured = parseTokens(windows.settings)
  const fixed = env ?? configured ?? (setting === '400k' ? 400_000 : setting === '200k' ? 200_000 : null)
  if (fixed === null) return model === null ? null : { tokens: model, source: 'model' }
  const source = env !== null ? 'env' : configured !== null ? 'settings' : 'setting'
  return { tokens: model === null ? fixed : Math.min(fixed, model), source }
}

/** Whole percent, rounded as Claude Code rounds its own, held to 0..100. */
export function percent(tokens: number, denom: Denominator | null): number | null {
  if (denom === null) return null
  return Math.max(0, Math.min(100, Math.round((tokens / denom.tokens) * 100)))
}

export type Usage = {
  input_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

/** cache_read / (input + cache_creation + cache_read), as a whole percent. */
export function hitRate(usage: Usage): number | null {
  const total = usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens
  return total > 0 ? Math.round((usage.cache_read_input_tokens / total) * 100) : null
}

/** Thinking is on unless the settings switch it off or `MAX_THINKING_TOKENS` is 0. */
export function thinkingOn(alwaysThinkingEnabled: unknown, maxThinkingTokens: string | undefined): boolean {
  return alwaysThinkingEnabled !== false && maxThinkingTokens?.trim() !== '0'
}

// ---------------------------------------------------------------- settings

/** The five effort levels, lowest first. */
const LEVEL_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'] as const
/** A level `/effort <level>` and the settings take. */
export const LEVELS = /^(low|medium|high|xhigh|max)$/
/** `/effort auto` and `unset`, and the same values of CLAUDE_CODE_EFFORT_LEVEL: no level, so the model's default. */
export const DEFAULT_LEVELS = /^(auto|unset)$/

/** The settings keys and the variables that change what the rows show, as last read. */
export type Sources = {
  autoCompactWindow: unknown
  alwaysThinkingEnabled: unknown
  modelSettings: unknown
  effortLevel: unknown
  maxEffortLevel: unknown
  /** CLAUDE_CODE_EFFORT_LEVEL */
  effortVar: string | undefined
  /** CLAUDE_CODE_AUTO_COMPACT_WINDOW */
  windowVar: string | undefined
  /** MAX_THINKING_TOKENS */
  thinkingVar: string | undefined
}

export const NO_SOURCES: Sources = {
  autoCompactWindow: undefined,
  alwaysThinkingEnabled: undefined,
  modelSettings: undefined,
  effortLevel: undefined,
  maxEffortLevel: undefined,
  effortVar: undefined,
  windowVar: undefined,
  thinkingVar: undefined,
}

/** The auto-compact window as the variable and the settings name it. */
export function windowsOf(src: Sources): Windows {
  const setting = src.autoCompactWindow
  return { env: src.windowVar, settings: typeof setting === 'number' ? String(setting) : typeof setting === 'string' ? setting : undefined }
}

export function thinkingOf(src: Sources): boolean {
  return thinkingOn(src.alwaysThinkingEnabled, src.thinkingVar)
}

/** A level held under `maxEffortLevel`, as Claude Code holds what it sends. A level or a cap it does not know passes as it is. */
export function capEffort(level: string | null, cap: unknown): string | null {
  if (level === null || typeof cap !== 'string') return level
  const at = (LEVEL_ORDER as readonly string[]).indexOf(level)
  const top = (LEVEL_ORDER as readonly string[]).indexOf(cap.trim().toLowerCase())
  return at < 0 || top < 0 || at <= top ? level : (LEVEL_ORDER[top] ?? level)
}

/** The level CLAUDE_CODE_EFFORT_LEVEL names, which Claude Code puts over /effort; null for none, `auto` or `unset`. */
export function effortVarLevel(src: Sources): string | null {
  const value = src.effortVar?.trim().toLowerCase()
  return value !== undefined && LEVELS.test(value) ? value : null
}

/**
 * The effort the settings name, under `maxEffortLevel`: CLAUDE_CODE_EFFORT_LEVEL, else the model's own
 * setting (under the first of its names that has one), else `effortLevel`. Null where they name none:
 * the variable at `auto` or `unset`, or no setting, so the model's default runs.
 */
export function settingsEffortOf(src: Sources, names: readonly (string | null)[]): string | null {
  const fromVar = src.effortVar?.trim().toLowerCase()
  if (fromVar !== undefined && fromVar !== '') return LEVELS.test(fromVar) ? capEffort(fromVar, src.maxEffortLevel) : null
  const table = src.modelSettings
  if (typeof table === 'object' && table !== null) {
    const byName = table as Record<string, unknown>
    for (const name of names) {
      if (name === null) continue
      const own = byName[name] ?? byName[name.replace(/\[1m\]$/i, '')]
      const level = typeof own === 'object' && own !== null ? (own as { effortLevel?: unknown }).effortLevel : undefined
      if (typeof level === 'string') return capEffort(level, src.maxEffortLevel)
    }
  }
  return typeof src.effortLevel === 'string' ? capEffort(src.effortLevel, src.maxEffortLevel) : null
}

/**
 * Lines a file edit's result added and removed, as Claude Code counts them: from
 * the patch, or for a file Write created (an empty patch) the lines of its
 * content, where a closing line break ends the last line and starts none.
 * Null for a result with no patch.
 */
export function patchLines(result: unknown): { added: number; removed: number } | null {
  if (typeof result !== 'object' || result === null) return null
  const r = result as { structuredPatch?: unknown; type?: unknown; content?: unknown }
  const patch = r.structuredPatch
  if (!Array.isArray(patch)) return null
  if (patch.length === 0 && r.type === 'create' && typeof r.content === 'string') {
    // As Claude Code counts a new file (tested live on 2.1.346): a closing newline ends the last line and starts none.
    const parts = r.content.split(/\r?\n/)
    if (parts[parts.length - 1] === '') parts.pop()
    return { added: parts.length, removed: 0 }
  }
  let added = 0
  let removed = 0
  for (const hunk of patch) {
    const lines = typeof hunk === 'object' && hunk !== null ? (hunk as { lines?: unknown }).lines : undefined
    if (!Array.isArray(lines)) continue
    for (const line of lines) {
      if (typeof line !== 'string') continue
      if (line.startsWith('+')) added += 1
      else if (line.startsWith('-')) removed += 1
    }
  }
  return { added, removed }
}

/** The engine's figures as `$.session.usage()` gives them, what each refresh reads again. */
export type UsageNow = {
  startedAt?: number
  context?: { tokens?: number; window?: number }
  cost?: { usd: number }
  rateLimits?: readonly Limit[]
}

/** The engine's rate limits as the snapshot keeps them. */
export function toLimits(list: readonly Limit[]): Limit[] {
  return list.map(l => (l.resetsAt === undefined ? { kind: l.kind, percentUsed: l.percentUsed } : { kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt }))
}

/**
 * Within this long of the engine's start, the start is this process's own (a
 * launch or a /clear). Further back, the conversation was resumed: the engine
 * then names its first launch, the time it was closed included (read live on
 * 2.1.346).
 */
export const FRESH_MS = 60_000

/** The engine's start when it is this process's own, else null. */
export function freshStart(usage: UsageNow | null, now: number): number | null {
  const at = usage?.startedAt
  return at !== undefined && now - at <= FRESH_MS ? at : null
}

/**
 * The snapshot with the engine's figures read again. The cost is the engine's
 * ledger; the window and the limits stay when the engine has none yet, as the
 * statusLine payload keeps them; the tokens come from the requests, so they
 * fill only a gap. The time is set once: here only a fresh start fills it (a
 * /clear's), as a process start decides a resumed one.
 */
export function withUsage(s: Snapshot, usage: UsageNow | null, now: number): Snapshot {
  if (usage === null) return s
  const limits = usage.rateLimits !== undefined && usage.rateLimits.length > 0 ? toLimits(usage.rateLimits) : s.limits
  return {
    ...s,
    startedAt: s.startedAt ?? freshStart(usage, now),
    window: usage.context?.window ?? s.window,
    tokens: s.tokens ?? usage.context?.tokens ?? null,
    costUsd: usage.cost?.usd ?? s.costUsd,
    limits,
  }
}

/**
 * What a conversation kept, or null for none or for a value that is not three
 * whole counts: the transcript holds it, and whoever can edit the file can
 * change it.
 */
export function keptValue(value: unknown): Kept | null {
  if (typeof value !== 'object' || value === null) return null
  const { added, removed, elapsedMs } = value as { added?: unknown; removed?: unknown; elapsedMs?: unknown }
  const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  return isCount(added) && isCount(removed) && isCount(elapsedMs) ? { added, removed, elapsedMs } : null
}

/** The time and the lines a conversation starts from; `isStartGuess` where the time starts now for want of a kept value. */
export type Start = { startedAt: number; linesAdded: number; linesRemoved: number; isStartGuess: boolean }

/**
 * Whether Claude Code brought a resumed session's own counts back: it does so
 * from the `cost-state` rows it writes to the transcript when the session ends
 * (read live on 2.1.346), and then its cost is above 0 before any request.
 */
function isRestored(usage: UsageNow | null): boolean {
  return (usage?.cost?.usd ?? 0) > 0
}

/**
 * Where the time and the lines start when a conversation starts or comes back,
 * as Claude Code's own counts start. Where it brought them back, the time goes
 * on from the duration the conversation kept, as `total_duration_ms` does, so
 * the time the session was closed does not count; otherwise both start over.
 */
export function resumeFrom(usage: UsageNow | null, kept: Kept | null, now: number): Start {
  if (kept !== null && isRestored(usage)) return { startedAt: now - kept.elapsedMs, linesAdded: kept.added, linesRemoved: kept.removed, isStartGuess: false }
  const fresh = freshStart(usage, now)
  // Nothing kept and no fresh start: a kept value may still come back, and replaces this start then.
  return { startedAt: fresh ?? now, linesAdded: 0, linesRemoved: 0, isStartGuess: kept === null && fresh === null }
}

/**
 * The snapshot when the engine brings a kept value back after the start was
 * decided without it (a hook held past two seconds, or a resume inside the
 * process): only a start that was a guess takes it.
 */
export function afterLateKept(s: Snapshot, usage: UsageNow | null, kept: Kept, now: number): Snapshot {
  if (s.startedAt === null || s.isStartGuess !== true) return s
  return { ...s, ...resumeFrom(usage, kept, now) }
}

/** What the report says about where the time counts from, after a process start or a resume. */
export function resumeNote(usage: UsageNow | null, kept: Kept | null, now: number): string {
  if (kept !== null && isRestored(usage)) return `went on from the ${duration(kept.elapsedMs)} the conversation kept, as Claude Code goes on from its saved duration`
  if (kept !== null) return "started over at the resume, as Claude Code's own counts did (its cost was 0)"
  if (freshStart(usage, now) !== null) return 'counted from the session start'
  return 'counted from when the mod started on this conversation, as it kept no duration (a session from before 0.2.0, or the mod turned on mid-session)'
}

/** How `session.load` binds a conversation: `{ id }` resumes, `{ messages: [] }` (or neither) clears, `{ messages }` branches, both rewind. */
export type LoadKind = 'clear' | 'resume' | 'branch' | 'rewind'

export function loadKind(load: { id?: string; messages?: readonly unknown[] }): LoadKind {
  if (load.id !== undefined) return load.messages === undefined ? 'resume' : 'rewind'
  return load.messages === undefined || load.messages.length === 0 ? 'clear' : 'branch'
}

/**
 * The snapshot after `session.load` bound another conversation, `before` the
 * one it left (the new one's may start empty). A /clear starts the time, the
 * lines and the last request over. A resume starts where `resumeFrom` says. A
 * /branch starts the time and the lines over and keeps the last request, as
 * Claude Code's own counts do (read live on 2.1.346). A rewind keeps the time
 * and the lines. Every load reads the engine's figures again.
 */
export function afterLoad(s: Snapshot, kind: LoadKind, usage: UsageNow | null, now: number, kept: Kept | null, before: Snapshot): Snapshot {
  const fresh = freshStart(usage, now) ?? now
  const start: Partial<Snapshot> =
    kind === 'clear'
      ? { startedAt: fresh, linesAdded: 0, linesRemoved: 0, cacheHit: null, isStartGuess: false }
      : kind === 'resume'
        ? { ...resumeFrom(usage, kept, now), cacheHit: null }
        : kind === 'branch'
          ? { startedAt: fresh, linesAdded: 0, linesRemoved: 0, cacheHit: s.cacheHit ?? before.cacheHit, isStartGuess: false }
          : s.startedAt === null
            ? { startedAt: before.startedAt, linesAdded: before.linesAdded, linesRemoved: before.linesRemoved, cacheHit: before.cacheHit, isStartGuess: false }
            : { isStartGuess: false }
  const isNew = kind === 'clear' || kind === 'resume'
  return {
    ...s,
    ...start,
    tokens: usage?.context?.tokens ?? (isNew ? null : (s.tokens ?? before.tokens)),
    window: usage?.context?.window ?? s.window ?? before.window,
    costUsd: usage?.cost?.usd ?? s.costUsd,
  }
}

/**
 * The snapshot after the main loop's compaction, as the statusLine payload has
 * it until the next request (tested live on 2.1.346): no request tokens (0%),
 * no cache hit, and the cost with the summary's request in it.
 */
export function afterCompact(s: Snapshot, usage: UsageNow | null): Snapshot {
  return { ...s, tokens: 0, cacheHit: null, costUsd: usage?.cost?.usd ?? s.costUsd }
}

// ---------------------------------------------------------------- runs

/** What a click on a run copies in the desktop app and VS Code: the session's name, or its Remote Control id. */
export type CopyTarget = 'session' | 'bridge'

/**
 * A run of text and its SGR parameters (`36`, `1;31`, `38;2;r;g;b`); none is
 * the default color. `copy` is the text a click copies, and `target` what it is.
 */
export type Run = { text: string; sgr?: string; copy?: string; target?: CopyTarget }
export type Rows = [Run[], Run[]]

const CYAN = '36'
const BLUE = '34'
const GRAY = '90'
const YELLOW = '33'
const GREEN = '32'
const RED = '31'
const BOLD_RED = '1;31'

function rgb(r: number, g: number, b: number): string {
  return `38;2;${r};${g};${b}`
}

/** Anthropic's brand purple, the diamond before the model. */
const PURPLE = rgb(114, 102, 234)
/** Ten cells from green through yellow to red, as the command colors its bar in true color. */
const GRADIENT: readonly (readonly [number, number, number])[] = [
  [46, 204, 113],
  [116, 195, 89],
  [186, 186, 64],
  [241, 196, 15],
  [239, 161, 24],
  [236, 126, 34],
  [233, 101, 44],
  [231, 76, 60],
  [211, 66, 50],
  [192, 57, 43],
]
const EMPTY_CELL = rgb(60, 60, 60)
const SEPARATOR = ' │ '

const EFFORT_SGR: ReadonlyMap<string, string> = new Map([
  ['low', GRAY],
  ['medium', CYAN],
  ['high', YELLOW],
  ['xhigh', RED],
  ['max', BOLD_RED],
])

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** Ten cells, a whole cell per 10 % (16 % fills one). */
export function bar(pct: number): Run[] {
  const filled = clamp(Math.floor(pct / 10), 0, 10)
  return GRADIENT.map(([r, g, b], i) => (i < filled ? { text: '█', sgr: rgb(r, g, b) } : { text: '░', sgr: EMPTY_CELL }))
}

export function pctSgr(pct: number): string {
  return pct >= 90 ? RED : pct >= 70 ? YELLOW : GREEN
}

/**
 * Two decimals as Go's `%.2f` writes them: like `toFixed(2)`, except that an
 * exact tie (0.125, 0.625, ...) goes to the even digit, where `toFixed` rounds up.
 */
export function fixed2(x: number): string {
  const eighths = x * 8
  if (!Number.isInteger(eighths) || Math.abs(eighths) % 2 !== 1) return x.toFixed(2)
  const low = Math.floor(x * 100)
  const cents = low % 2 === 0 ? low : low + 1
  return (cents / 100).toFixed(2)
}

export function costSgr(usd: number): string {
  return usd >= 10 ? RED : usd > 0 ? YELLOW : GRAY
}

export function cacheSgr(pct: number): string {
  return pct >= 80 ? GRAY : pct >= 50 ? YELLOW : RED
}

/** `⚙ max T`: the effort in its color, then `T` while thinking is on and `F` in fast mode; none for an unknown effort. */
export function executionMode(effort: string | null, thinking: boolean, fast: boolean): Run[] {
  const level = (effort ?? '').trim()
  const sgr = EFFORT_SGR.get(level)
  if (sgr === undefined) return []
  const runs: Run[] = [{ text: `⚙ ${level}`, sgr }]
  const suffix = `${thinking ? 'T' : ''}${fast ? 'F' : ''}`
  if (suffix !== '') runs.push({ text: ' ' }, { text: suffix, sgr: GRAY })
  return runs
}

/** `4m43s`, minutes and seconds as the command writes them (no hours); empty under a second. */
export function duration(ms: number): string {
  if (!(ms > 0)) return ''
  const totalSec = Math.floor(ms / 1_000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins === 0 && secs === 0) return ''
  return `${mins}m${secs}s`
}

/** ` 1M` (red past 200k tokens) or ` 200k` after the percent; none for a smaller window. */
export function sizeLabel(window: number | null, exceeds200k: boolean): Run[] {
  if (window === null) return []
  if (window >= 1_000_000) return [{ text: ' ' }, { text: '1M', sgr: exceeds200k ? RED : GRAY }]
  if (window >= 200_000) return [{ text: ' ' }, { text: '200k', sgr: GRAY }]
  return []
}

export function parseTime(text: string | undefined): number | null {
  if (text === undefined) return null
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : at
}

/** `(5h 2m)`, `(2d 3h)`, `(12m)` or `(now)`; empty without a reset time. */
export function countdown(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return ''
  const left = resetsAt - now
  if (left <= 0) return '(now)'
  const totalMin = Math.floor(left / 60_000)
  const hours = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  if (hours >= 24) return `(${Math.floor(hours / 24)}d ${hours % 24}h)`
  if (hours > 0) return `(${hours}h ${mins}m)`
  return `(${mins}m)`
}

const WEEK_S = 604_800
const DAY_S = 86_400

/**
 * The 7-day pace: day N of the week expects N/7 of the limit used. ▲ is ahead
 * of that pace, ▼ behind, ≈ exactly on it; any gap shows as at least 1 %.
 */
export function paceArrow(used: number, resetsAt: number | null, now: number): Run[] {
  if (resetsAt === null) return []
  const remaining = Math.floor(resetsAt / 1_000) - Math.floor(now / 1_000)
  if (remaining <= 0) return []
  const days = Math.min(Math.ceil((WEEK_S - remaining) / DAY_S), 7)
  const deviation = used - days * (100 / 7)
  let magnitude = clamp(Math.round(Math.min(Math.abs(deviation), 100)), 0, 100)
  if (magnitude === 0 && deviation !== 0) magnitude = 1
  if (deviation > 0) return [{ text: `▲${magnitude}%`, sgr: RED }]
  if (deviation < 0) return [{ text: `▼${magnitude}%`, sgr: GRAY }]
  return [{ text: '≈', sgr: GRAY }]
}

/** `7d:85% ▼15% (5h 2m)`: the use (red from 80 %), the pace for 7d alone, then the time to the reset. */
export function rate(label: '5h' | '7d', limit: Limit | undefined, now: number): Run[] {
  if (limit === undefined) return []
  const pct = clamp(Math.round(clamp(limit.percentUsed, 0, 100)), 0, 100)
  const runs: Run[] = [{ text: `${label}:${pct}%`, sgr: pct >= 80 ? RED : GRAY }]
  const resetsAt = parseTime(limit.resetsAt)
  if (label === '7d') {
    const arrow = paceArrow(limit.percentUsed, resetsAt, now)
    if (arrow.length > 0) runs.push({ text: ' ' }, ...arrow)
  }
  const left = countdown(resetsAt, now)
  if (left !== '') runs.push({ text: ` ${left}` })
  return runs
}

// ---------------------------------------------------------------- names and paths

const FAMILY = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2})(?!\d))?/i
const OLD_FAMILY = /claude-(\d+)(?:-(\d)(?!\d))?-(opus|sonnet|haiku)/i

function title(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

const ONE_MILLION = /\[1m\]$/i

/**
 * `claude-opus-5-5` -> `Opus 5.5`, and `claude-opus-4-8[1m]` -> `Opus 4.8 (1M context)`,
 * as Claude Code names them; a name that is not a model id comes back as given.
 */
export function modelName(id: string | null): string | null {
  if (id === null || id.trim() === '') return null
  const raw = id.trim()
  const suffix = ONE_MILLION.test(raw) ? ' (1M context)' : ''
  const m = FAMILY.exec(raw)
  if (m !== null) return `${title(m[1] ?? '')} ${m[2] ?? ''}${m[3] === undefined ? '' : `.${m[3]}`}${suffix}`
  const old = OLD_FAMILY.exec(raw)
  if (old !== null) return `${title(old[3] ?? '')} ${old[1] ?? ''}${old[2] === undefined ? '' : `.${old[2]}`}${suffix}`
  return `${raw.replace(/\[[^\]]*\]$/, '')}${suffix}`
}

/**
 * The model the rows name: the one `/model` shows when it is a model id, else the
 * one the request used; `[1m]` is kept when either chose the 1M window.
 */
export function pickModel(configured: string | null, requested: string | null): string | null {
  const c = configured === null || configured.trim() === '' ? null : configured.trim()
  const r = requested === null || requested.trim() === '' ? null : requested.trim()
  const base = c !== null && /^claude-/i.test(c) ? c : (r ?? c)
  if (base === null) return null
  const wantsMillion = ONE_MILLION.test(c ?? '') || ONE_MILLION.test(r ?? '')
  return wantsMillion && !ONE_MILLION.test(base) ? `${base}[1m]` : base
}

/** A network share's root (`//server/share`) at the start of a path with `/`, or null. */
function shareRoot(p: string): string | null {
  return /^\/\/[^/]+\/[^/]+/.exec(p)?.[0] ?? null
}

/** Forward slashes, no doubled or trailing one (a root keeps its own, a network path its leading two). */
function slashes(path: string): string {
  const forward = path.replace(/\\/g, '/')
  const isNetwork = /^\/\/[^/]/.test(forward)
  const p = `${isNetwork ? '/' : ''}${forward.replace(/\/{2,}/g, '/')}`
  if (p === '/' || /^[a-z]:\/$/i.test(p)) return p
  return p.replace(/\/$/, '')
}

function isWindowsPath(path: string): boolean {
  return /^[a-z]:/i.test(path) || path.includes('\\') || /^\/\/[^/]/.test(path)
}

function samePath(a: string, b: string): boolean {
  const x = slashes(a)
  const y = slashes(b)
  return isWindowsPath(a) || isWindowsPath(b) ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** The last part of a path, as Go's filepath.Base gives it. */
export function baseName(path: string): string {
  const p = slashes(path)
  if (p === '') return '.'
  // A network share's root has no name of its own: Go's filepath.Base gives `\`.
  if (shareRoot(p) === p) return '\\'
  const volume = /^[a-z]:/i.test(p) ? 2 : 0
  const rest = p.slice(volume)
  if (rest === '/') return isWindowsPath(path) ? '\\' : '/'
  if (rest === '') return '.'
  return rest.slice(rest.lastIndexOf('/') + 1)
}

/** `child` relative to `root` with `/`: `''` for the same folder, null when it is not inside. */
export function relativeInside(root: string, child: string): string | null {
  if (samePath(root, child)) return ''
  const r = slashes(root)
  const c = slashes(child)
  const prefix = r.endsWith('/') ? r : `${r}/`
  const inside = isWindowsPath(root) || isWindowsPath(child) ? c.toLowerCase().startsWith(prefix.toLowerCase()) : c.startsWith(prefix)
  return inside ? c.slice(prefix.length) : null
}

/** The folder and each folder above it, nearest first: where the folder section looks for `.git`. */
export function foldersUp(path: string): string[] {
  const out: string[] = []
  let p = slashes(path)
  // On a network share the walk stops at the share, as Go's filepath.Dir does.
  const share = shareRoot(p)
  for (;;) {
    out.push(p)
    if (share !== null && p.length <= share.length) return out
    const cut = p.lastIndexOf('/')
    if (cut < 0) return out
    const parent = cut === 0 ? '/' : /^[a-z]:$/i.test(p.slice(0, cut)) ? `${p.slice(0, cut)}/` : p.slice(0, cut)
    if (parent === p) return out
    p = parent
  }
}

/**
 * The folder section: the root's name, then the path below it (`app/src/ui`);
 * the folder's own name when no root holds it; `.` with no folder.
 */
export function directoryDisplay(cwd: string | null, root: string | null): string {
  if (cwd === null || cwd === '' || cwd === '.') return '.'
  if (root === null) return baseName(cwd)
  const rel = relativeInside(root, cwd)
  if (rel === '') return baseName(root)
  if (rel === null) return baseName(cwd)
  return `${baseName(root)}/${rel}`
}

/** The name of a worktree Claude Code made (`<repo>/.claude/worktrees/<name>`); null elsewhere. */
export function claudeWorktree(path: string | null): string | null {
  if (path === null) return null
  const m = /\/\.claude\/worktrees\/([^/]+)/.exec(slashes(path))
  return m === null ? null : (m[1] ?? null)
}

/** A session name as the command prints it: control and format characters go, ends trimmed. */
export function cleanName(name: unknown): string {
  if (typeof name !== 'string') return ''
  return name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '').trim()
}

/** A Remote Control id the command accepts: letters, digits, `_` and `-`, 128 at most. */
export function validBridgeId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id)
}

/** One entry of Claude Code's session list, as the command keeps it. */
export type Registered = { name: string; bridge: string | null; updatedAt: number }

/** One entry of Claude Code's session list (`<config>/sessions/<pid>.json`) for this session; null for another or a bad one. */
export function parseEntry(text: string, id: string): Registered | null {
  let entry: unknown
  try {
    entry = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof entry !== 'object' || entry === null) return null
  const e = entry as { sessionId?: unknown; name?: unknown; updatedAt?: unknown; bridgeSessionId?: unknown }
  if (e.sessionId !== id) return null
  const name = cleanName(e.name)
  if (name === '') return null
  return { name, bridge: validBridgeId(e.bridgeSessionId) ? e.bridgeSessionId : null, updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : 0 }
}

// ---------------------------------------------------------------- the two rows

function joined(parts: readonly Run[][], separator: string): Run[] {
  const out: Run[] = []
  parts.forEach((part, i) => {
    if (i > 0) out.push({ text: separator })
    out.push(...part)
  })
  return out
}

/** The two rows, section by section as the command builds them; a hidden section is left out. */
export function rows(s: Snapshot, set: Settings, windows: Windows): Rows {
  const on = set.shown
  const now = s.now ?? 0

  const line1: Run[][] = []
  const name = modelName(s.model)
  let head: Run[] = on.model && name !== null ? [{ text: '◆', sgr: PURPLE }, { text: ' ' }, { text: name, sgr: CYAN }] : []
  const mode = executionMode(s.effort, s.thinking, false)
  if (on.effort && mode.length > 0) head = head.length > 0 ? [...head, { text: ' ' }, ...mode] : mode
  if (head.length > 0) line1.push(head)

  const pct = percent(s.tokens ?? 0, denominator(set.contextWindow, s.window, windows))
  let context: Run[] = []
  if (on.bar && pct !== null) {
    context = [...bar(pct), { text: ' ' }, { text: `${pct}%`, sgr: pctSgr(pct) }]
    if (pct >= 90) context.push({ text: ' ⚠', sgr: RED })
  }
  const label = sizeLabel(s.window, (s.tokens ?? 0) > 200_000)
  if (on.size && label.length > 0) context = context.length > 0 ? [...context, ...label] : label.slice(1)
  if (context.length > 0) line1.push(context)

  const money: Run[][] = []
  const usd = s.costUsd ?? 0
  if (on.cost) money.push([{ text: `$${fixed2(usd)}`, sgr: costSgr(usd) }])
  if (on.cache && s.cacheHit !== null) money.push([{ text: `⚡${s.cacheHit}%`, sgr: cacheSgr(s.cacheHit) }])
  if (money.length > 0) line1.push(joined(money, ' '))

  const took = s.startedAt === null ? '' : duration(now - s.startedAt)
  if (on.duration && took !== '') line1.push([{ text: took, sgr: GRAY }])

  const limits = [
    rate('5h', s.limits.find(l => l.kind === 'five_hour'), now),
    rate('7d', s.limits.find(l => l.kind === 'seven_day'), now),
  ].filter(part => part.length > 0)
  if (on.rate && limits.length > 0) line1.push(joined(limits, ' '))

  const line2: Run[][] = []
  if (on.branch && s.branch !== null && s.branch !== '') line2.push([{ text: `⎇ ${s.branch}${s.isDirty ? '*' : ''}`, sgr: GRAY }])
  if (on.lines && (s.linesAdded > 0 || s.linesRemoved > 0)) {
    line2.push([{ text: `+${s.linesAdded}`, sgr: GREEN }, { text: '/' }, { text: `-${s.linesRemoved}`, sgr: RED }])
  }
  if (on.dir) line2.push([{ text: directoryDisplay(s.cwd, s.dirRoot), sgr: BLUE }])
  if (on.agent) {
    if (s.worktree !== null) line2.push([{ text: `⚙ worktree:${s.worktree}`, sgr: YELLOW }])
    else if (s.agent !== null && s.agent !== '') line2.push([{ text: `⚙ ${s.agent}`, sgr: YELLOW }])
  }
  if (on.session && s.peerName !== null && s.peerName !== '') {
    const session: Run[] = [{ text: `⇄ ${s.peerName}`, sgr: GRAY, copy: s.peerName, target: 'session' }]
    if (on.bridge && s.bridgeId !== null) {
      session.push({ text: ' · ', sgr: GRAY }, { text: `bridge:${s.bridgeId}`, sgr: GRAY, copy: s.bridgeId, target: 'bridge' })
    }
    line2.push(session)
  }

  return [joined(line1, SEPARATOR), joined(line2, SEPARATOR)]
}

/**
 * Adjacent runs of one color joined, empty runs dropped: the bar's empty cells
 * become one run. A run a click copies stays apart from its neighbors.
 */
export function merge(runs: readonly Run[]): Run[] {
  const out: Run[] = []
  for (const run of runs) {
    if (run.text === '') continue
    const last = out[out.length - 1]
    const isJoined = last !== undefined && last.sgr === run.sgr && last.copy === undefined && run.copy === undefined
    if (isJoined) out[out.length - 1] = { ...last, text: last.text + run.text }
    else out.push(run)
  }
  return out
}

export function plain(runs: readonly Run[]): string {
  return runs.map(run => run.text).join('')
}

/**
 * Control characters, the line and paragraph separators, and the marks that reorder text from right to
 * left: a folder, a branch or a session name may hold them, and a row shows none.
 */
const UNSAFE = /[\p{Cc}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/** A run's text with nothing that could break the row or reorder what it shows. */
export function safeText(text: string): string {
  return text.replace(UNSAFE, '')
}

/** A row as the command writes it to the terminal: each color's run between its SGR code and a reset. */
export function ansi(runs: readonly Run[]): string {
  return merge(runs.map(({ text, sgr }) => ({ text: safeText(text), sgr })))
    .map(run => (run.sgr === undefined ? run.text : `\u001b[${run.sgr}m${run.text}\u001b[0m`))
    .join('')
}

/**
 * The terminal's status line: the statusLine command's rows, then the mod's
 * under them. Null leaves the command's output as it is: the mod has no rows,
 * or both do not fit in `maxRows` (the command's rows are never cut).
 */
export function statusText(command: string | null, mine: readonly string[], maxRows: number): string | null {
  if (mine.length === 0) return null
  const theirs = (command ?? '').replace(/[\r\n]+$/, '')
  if (theirs === '') return maxRows > 0 ? mine.slice(0, maxRows).join('\n') : null
  const lines = theirs.split(/\r?\n/)
  return lines.length + mine.length <= maxRows ? [...lines, ...mine].join('\n') : null
}

export type GuiStyle = { color?: string; weight?: 'bold'; dimColor?: boolean }

const GUI_COLORS: ReadonlyMap<string, GuiStyle> = new Map([
  [CYAN, { color: 'cyan' }],
  [BLUE, { color: 'blue' }],
  [GRAY, { dimColor: true }],
  [YELLOW, { color: 'yellow' }],
  [GREEN, { color: 'green' }],
  [RED, { color: 'red' }],
  // SGR 1 is a true bold: `weight`, as `bold` draws a lighter one in the desktop app.
  [BOLD_RED, { color: 'red', weight: 'bold' }],
])

/** How the desktop app and VS Code paint a run: the terminal colors by name, gray as dim, true color as hex. */
export function guiStyle(sgr: string | undefined): GuiStyle {
  if (sgr === undefined) return {}
  const named = GUI_COLORS.get(sgr)
  if (named !== undefined) return named
  const m = /^38;2;(\d+);(\d+);(\d+)$/.exec(sgr)
  if (m === null) return {}
  const hex = [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('')
  return { color: `#${hex}` }
}

// ---------------------------------------------------------------- /statusline-mod

/** What the report says about the values that depend on something outside the session. */
export type Notes = {
  git: string
  session: string
  effort: string
  thinking: string
  time: string
}

/** `62358` -> `62,358`. */
function thousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

const SURFACE_NAMES: Readonly<Record<DrawSurface, string>> = {
  terminal: 'the terminal',
  desktop: 'the desktop app',
  vscode: 'VS Code',
}

export function report(s: Snapshot, set: Settings, windows: Windows, notes: Notes): string {
  const [one, two] = rows(s, set, windows)
  const lines: string[] = []
  lines.push('The two rows (in a terminal under your statusLine command\'s rows, in the apps above the prompt):')
  lines.push(`  ${plain(one) || '(nothing in row 1)'}`)
  lines.push(`  ${plain(two) || '(nothing in row 2)'}`)
  lines.push('')
  const where = SURFACES.filter(surface => set.drawnOn[surface]).map(surface => SURFACE_NAMES[surface])
  lines.push(
    where.length === 0
      ? 'Drawn in: nowhere, as show_in_terminal, show_in_desktop and show_in_vscode are off.'
      : `Drawn in: ${where.join(', ')}.`,
  )
  lines.push(
    set.isLive
      ? 'The time moves every second (update_every_second is on).'
      : "The time moves with each message, as the command's does (update_every_second is off).",
  )

  const denom = denominator(set.contextWindow, s.window, windows)
  const named: Record<Denominator['source'], string> = {
    env: 'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
    settings: 'the autoCompactWindow setting',
    setting: `this mod's context_window setting (${set.contextWindow}), as autoCompactWindow is auto`,
    model: "the model's window",
  }
  const from = denom === null ? 'not known yet' : `${thousands(denom.tokens)} tokens, from ${named[denom.source]}`
  const tokens = s.tokens === null ? 'no reply yet' : `${thousands(s.tokens)} tokens`
  const window = s.window === null ? 'not known yet' : thousands(s.window)
  lines.push(`Context: ${tokens}, measured against ${from}; the model's window is ${window}.`)
  lines.push(`Effort: ${notes.effort}. Thinking (T): ${notes.thinking}. Fast mode (F): never shown, a mod cannot read it.`)
  lines.push(`Git: ${notes.git}.`)
  lines.push(`Session name: ${notes.session}.`)
  lines.push(`Time: ${notes.time}.`)
  lines.push(`Lines: +${s.linesAdded}/-${s.linesRemoved}, counted from Edit and Write results.`)

  const off = SECTIONS.filter(section => !set.shown[section])
  lines.push(`Hidden sections: ${off.length === 0 ? 'none' : off.join(', ')}.`)
  lines.push(
    'Settings: /config in a terminal, or /config statusline-mod.<option>=<value> in the desktop app: ' +
      'show_<section>, show_in_terminal, show_in_desktop, show_in_vscode, update_every_second, context_window.',
  )
  return lines.join('\n')
}
