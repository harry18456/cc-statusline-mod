// Pure formatting: no `$`, no engine calls. register.tsx feeds a Snapshot and the
// settings in; format.test.ts covers every function here.

import type { Limit, Snapshot } from '../types'

export const SECTIONS = ['model', 'context', 'cost', 'time', 'limits', 'git', 'dir'] as const
export type Section = (typeof SECTIONS)[number]

export const TERMINAL_MODES = ['auto', 'mod', 'command', 'both'] as const
export type TerminalMode = (typeof TERMINAL_MODES)[number]

export const CONTEXT_WINDOWS = ['400k', '200k', 'model'] as const
export type ContextWindow = (typeof CONTEXT_WINDOWS)[number]

export type Settings = {
  terminalMode: TerminalMode
  contextWindow: ContextWindow
  sections: Readonly<Record<Section, boolean>>
  besidePrompt: boolean
}

/** How a status string is written: `terminal` (ANSI colors), `full` (VS Code), `compact` (desktop app). */
export type Style = 'terminal' | 'full' | 'compact'

export const EMPTY: Snapshot = {
  model: null,
  effort: null,
  tokens: null,
  window: null,
  costUsd: null,
  cacheHit: null,
  limits: [],
  branch: null,
  isDirty: false,
  worktree: null,
  root: null,
  cwd: null,
  startedAt: null,
  now: null,
}

// ---------------------------------------------------------------- settings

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
  const sections = {} as Record<Section, boolean>
  for (const section of SECTIONS) sections[section] = flag(options[`show_${section}`], true)
  return {
    terminalMode: pick(options.terminal_mode, TERMINAL_MODES, 'auto'),
    contextWindow: pick(options.context_window, CONTEXT_WINDOWS, '400k'),
    sections,
    besidePrompt: flag(options.beside_prompt, true),
  }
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

export type Denominator = { tokens: number; source: 'env' | 'setting' | 'model' }

/**
 * The window the context percentage is measured against. The
 * `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable wins, then the `context_window`
 * setting; either is capped at the model's window. `model` takes the model's
 * window as the engine reports it.
 */
export function denominator(setting: ContextWindow, modelWindow: number | null, envValue: string | undefined): Denominator | null {
  const model = modelWindow !== null && modelWindow > 0 ? modelWindow : null
  const env = parseTokens(envValue)
  const fixed = env ?? (setting === '400k' ? 400_000 : setting === '200k' ? 200_000 : null)
  if (fixed === null) return model === null ? null : { tokens: model, source: 'model' }
  return { tokens: model === null ? fixed : Math.min(fixed, model), source: env === null ? 'setting' : 'env' }
}

/** Whole percent, rounded as Claude Code rounds its own, held to 0..100. */
export function percent(tokens: number | null, denom: Denominator | null): number | null {
  if (tokens === null || denom === null) return null
  return Math.max(0, Math.min(100, Math.round((tokens / denom.tokens) * 100)))
}

export function sizeLabel(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  return `${Math.round(tokens / 1_000)}k`
}

/** Whole cells only, as the statusline command fills them (16 % is one cell of ten). */
export function bar(pct: number, cells = 10): string {
  const full = Math.max(0, Math.min(cells, Math.floor((pct * cells) / 100)))
  return '█'.repeat(full) + '░'.repeat(cells - full)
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

export function duration(ms: number): string | null {
  if (!(ms >= 1_000)) return null
  const s = Math.floor(ms / 1_000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h${m % 60}m`
}

export function countdown(resetsAt: string | undefined, now: number): string | null {
  if (resetsAt === undefined) return null
  const at = Date.parse(resetsAt)
  if (Number.isNaN(at)) return null
  const left = at - now
  if (left <= 0) return 'now'
  const mins = Math.floor(left / 60_000)
  const d = Math.floor(mins / 1_440)
  const h = Math.floor((mins % 1_440) / 60)
  const m = mins % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

const DAY = 86_400_000

export type Pace = { dir: 'over' | 'under' | 'even'; points: number }

/**
 * How far the 7-day bucket runs ahead of an even pace: day 1 expects 100/7 %,
 * day 2 twice that, ..., each day starting at the reset's clock time.
 */
export function pace(limit: Limit, now: number): Pace | null {
  if (limit.kind !== 'seven_day' || limit.resetsAt === undefined) return null
  const at = Date.parse(limit.resetsAt)
  if (Number.isNaN(at)) return null
  const left = at - now
  if (left <= 0 || left > 7 * DAY) return null
  const expected = Math.ceil((7 * DAY - left) / DAY) * (100 / 7)
  const deviation = limit.percentUsed - expected
  if (deviation === 0) return { dir: 'even', points: 0 }
  return { dir: deviation > 0 ? 'over' : 'under', points: Math.max(1, Math.round(Math.abs(deviation))) }
}

export function limitLabel(kind: string): string {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return '7d'
  return kind.replace(/^seven_day_/, '7d ').replace(/^five_hour_/, '5h ').replace(/_/g, ' ')
}

const LIMIT_ORDER = ['five_hour', 'seven_day']

export function sortLimits(limits: readonly Limit[]): Limit[] {
  const rank = (kind: string) => {
    const i = LIMIT_ORDER.indexOf(kind)
    return i === -1 ? LIMIT_ORDER.length : i
  }
  return [...limits].sort((a, b) => rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind))
}

// ---------------------------------------------------------------- names and paths

const FAMILY = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2})(?!\d))?/i
const OLD_FAMILY = /claude-(\d+)(?:-(\d)(?!\d))?-(opus|sonnet|haiku)/i

function title(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

/** `claude-opus-5-5` -> `Opus 5.5`; a name that is not a model id comes back as given. */
export function modelName(id: string | null): string | null {
  if (id === null || id.trim() === '') return null
  const raw = id.trim()
  const m = FAMILY.exec(raw)
  if (m !== null) return `${title(m[1] ?? '')} ${m[2] ?? ''}${m[3] === undefined ? '' : `.${m[3]}`}`
  const old = OLD_FAMILY.exec(raw)
  if (old !== null) return `${title(old[3] ?? '')} ${old[1] ?? ''}${old[2] === undefined ? '' : `.${old[2]}`}`
  return raw.replace(/\[[^\]]*\]$/, '')
}

function slashes(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

function baseName(path: string): string {
  const p = slashes(path)
  return p.slice(p.lastIndexOf('/') + 1) || p || '/'
}

/** Windows paths compare without case (`d:` and `D:` name one drive). */
function samePath(a: string, b: string): boolean {
  const x = slashes(a)
  const y = slashes(b)
  return /^[a-z]:/i.test(x) ? x.toLowerCase() === y.toLowerCase() : x === y
}

export function isWorktree(root: string, mainRoot: string | null): string | null {
  return mainRoot !== null && !samePath(root, mainRoot) ? baseName(root) : null
}

/** The project folder's name, then the path below it: `my-app/src/ui`. */
export function dirLabel(root: string | null, cwd: string | null): string | null {
  const here = cwd ?? root
  if (here === null) return null
  if (root === null) return baseName(here)
  const r = slashes(root)
  const c = slashes(here)
  // A filesystem or drive root has no folder name: show the whole path.
  if (r === '' || /^[a-z]:$/i.test(r)) return c === '' ? '/' : c
  if (samePath(r, c)) return baseName(r)
  const isWin = /^[a-z]:/i.test(c)
  const inside = isWin ? c.toLowerCase().startsWith(`${r.toLowerCase()}/`) : c.startsWith(`${r}/`)
  return inside ? `${baseName(r)}/${c.slice(r.length + 1)}` : baseName(c)
}

// ---------------------------------------------------------------- segments

/** A run of text with an optional SGR color code (`33`, `1;31`); only the terminal draws colors. */
export type Part = { text: string; sgr?: string }

const SGR = {
  brand: '38;5;141',
  bold: '1',
  gray: '90',
  green: '32',
  yellow: '33',
  red: '31',
  cyan: '36',
  blue: '34',
  magenta: '35',
} as const

const EFFORT_SGR: Readonly<Record<string, string>> = { low: SGR.gray, medium: SGR.cyan, high: SGR.yellow, xhigh: SGR.red, max: '1;31' }

export type Level = 'ok' | 'warn' | 'high'

/** Context colors: green under 70 %, yellow to 89 %, red from 90 %. */
export function level(pct: number): Level {
  return pct >= 90 ? 'high' : pct >= 70 ? 'warn' : 'ok'
}

const LEVEL_SGR: Readonly<Record<Level, string>> = { ok: SGR.green, warn: SGR.yellow, high: SGR.red }
export const LEVEL_HEX: Readonly<Record<Level, string>> = { ok: '#22c55e', warn: '#eab308', high: '#ef4444' }

/** Each shown section's parts, written for one style; a hidden or unknown section is absent. */
export function segments(s: Snapshot, set: Settings, envWindow: string | undefined, style: Style): Partial<Record<Section, Part[]>> {
  const out: Partial<Record<Section, Part[]>> = {}
  const rich = style !== 'compact'
  const now = s.now ?? 0
  const on = set.sections

  const name = modelName(s.model)
  if (on.model && name !== null) {
    const parts: Part[] = []
    if (rich) parts.push({ text: '◆ ', sgr: SGR.brand })
    parts.push(style === 'terminal' ? { text: name, sgr: SGR.bold } : { text: name })
    if (s.effort !== null && s.effort !== '') {
      parts.push({ text: rich ? ` ⚙ ${s.effort}` : ` ${s.effort}`, sgr: EFFORT_SGR[s.effort] ?? SGR.gray })
    }
    out.model = parts
  }

  const denom = denominator(set.contextWindow, s.window, envWindow)
  const pct = percent(s.tokens, denom)
  if (on.context && pct !== null && denom !== null) {
    const sgr = LEVEL_SGR[level(pct)]
    out.context = rich
      ? [
          { text: bar(pct), sgr },
          { text: ` ${pct}%`, sgr },
          ...(pct >= 90 ? [{ text: ' ⚠', sgr: SGR.red }] : []),
          { text: ` ${sizeLabel(denom.tokens)}`, sgr: SGR.gray },
        ]
      : [{ text: `ctx ${pct}%` }]
  }

  if (on.cost && s.costUsd !== null) {
    const isZero = s.costUsd < 0.005
    const parts: Part[] = []
    if (rich || !isZero) {
      parts.push({ text: `$${s.costUsd.toFixed(2)}`, sgr: isZero ? SGR.gray : s.costUsd >= 10 ? SGR.red : SGR.yellow })
    }
    if (rich && s.cacheHit !== null) {
      const sgr = s.cacheHit >= 80 ? SGR.gray : s.cacheHit >= 50 ? SGR.yellow : SGR.red
      parts.push({ text: ` ⚡${s.cacheHit}%`, sgr })
    }
    if (parts.length > 0) out.cost = parts
  }

  if (on.time && s.startedAt !== null) {
    const t = duration(now - s.startedAt)
    if (t !== null) out.time = [{ text: t, sgr: SGR.gray }]
  }

  if (on.limits && s.limits.length > 0) {
    const parts: Part[] = []
    for (const limit of sortLimits(s.limits)) {
      const used = Math.round(limit.percentUsed)
      if (parts.length > 0) parts.push({ text: ' ' })
      const label = rich ? `${limitLabel(limit.kind)}:${used}%` : `${limitLabel(limit.kind)} ${used}%`
      parts.push(used >= 80 ? { text: label, sgr: SGR.red } : { text: label })
      const p = pace(limit, now)
      if (p !== null) {
        parts.push(
          p.dir === 'even'
            ? { text: ' ≈', sgr: SGR.gray }
            : { text: ` ${p.dir === 'over' ? '▲' : '▼'}${p.points}%`, sgr: p.dir === 'over' ? SGR.red : SGR.gray },
        )
      }
      const left = rich ? countdown(limit.resetsAt, now) : null
      if (left !== null) parts.push({ text: ` (${left})`, sgr: SGR.gray })
    }
    out.limits = parts
  }

  if (on.git && s.branch !== null) {
    const parts: Part[] = [{ text: `⎇ ${s.branch}`, sgr: SGR.cyan }]
    if (s.isDirty) parts.push({ text: '*', sgr: SGR.yellow })
    if (rich && s.worktree !== null) parts.push({ text: ` ⚙ worktree:${s.worktree}`, sgr: SGR.magenta })
    out.git = parts
  }

  const dir = on.dir ? dirLabel(s.root, s.cwd) : null
  if (dir !== null) out.dir = [{ text: dir, sgr: SGR.blue }]

  return out
}

// ---------------------------------------------------------------- lines

const ESC = '\u001b'
const LINE_1: readonly Section[] = ['model', 'context', 'cost', 'time', 'limits']
const LINE_2: readonly Section[] = ['git', 'dir']
/** The one-string order: what matters most first, since the desktop app keeps about 40 characters when crowded. */
const ONE_LINE: readonly Section[] = ['model', 'context', 'cost', 'limits', 'git', 'time', 'dir']

function paint(part: Part): string {
  return part.sgr === undefined ? part.text : `${ESC}[${part.sgr}m${part.text}${ESC}[0m`
}

/** The terminal's rows: two at most, colored with SGR codes. */
export function terminalLines(s: Snapshot, set: Settings, envWindow: string | undefined): string[] {
  const seg = segments(s, set, envWindow, 'terminal')
  const line = (order: readonly Section[]) =>
    order
      .flatMap(section => {
        const parts = seg[section]
        return parts === undefined ? [] : [parts.map(paint).join('')]
      })
      .join(`${ESC}[${SGR.gray}m │ ${ESC}[0m`)
  return [line(LINE_1), line(LINE_2)].filter(row => row !== '')
}

/** One plain string for `$.ui.status` (the desktop app and VS Code draw no colors there, and no line breaks). */
export function statusText(s: Snapshot, set: Settings, envWindow: string | undefined, style: 'full' | 'compact'): string {
  const seg = segments(s, set, envWindow, style)
  return ONE_LINE.flatMap(section => {
    const parts = seg[section]
    return parts === undefined ? [] : [parts.map(p => p.text).join('')]
  }).join(' · ')
}

/** The desktop app's gauge beside the prompt: a 5-cell bar and the percent. */
export function gauge(s: Snapshot, set: Settings, envWindow: string | undefined): { text: string; color: string } | null {
  const pct = percent(s.tokens, denominator(set.contextWindow, s.window, envWindow))
  return pct === null ? null : { text: `${bar(pct, 5)} ${pct}%`, color: LEVEL_HEX[level(pct)] }
}

// ---------------------------------------------------------------- the terminal's status line

export type Choice = { kind: 'pass' } | { kind: 'text'; text: string | null }

/**
 * What the terminal's StatusLine site shows. `pass` keeps the engine's own
 * drawing of the statusLine command's output; `text` replaces what it draws
 * (null: nothing).
 *
 * `hasCommand` is whether the settings name a statusLine command (null when
 * unknown: then output already seen, or a managed command, counts as one).
 */
export function chooseStatusLine(
  mode: TerminalMode,
  commandText: string | null,
  hasCommand: boolean | null,
  isManaged: boolean,
  mine: string,
): Choice {
  const own = mine === '' ? null : mine
  const command = hasCommand ?? (commandText !== null || isManaged)
  if (mode === 'command') return { kind: 'pass' }
  if (mode === 'auto') return command ? { kind: 'pass' } : { kind: 'text', text: own }
  if (mode === 'mod' || commandText === null) return { kind: 'text', text: own }
  const theirs = commandText.replace(/\n+$/, '')
  return { kind: 'text', text: own === null ? theirs : `${theirs}\n${own}` }
}

/** True when a settings value for `statusLine` names a command. */
export function namesCommand(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const command = (value as { command?: unknown }).command
  return typeof command === 'string' && command.trim() !== ''
}

// ---------------------------------------------------------------- /statusline-mod

export function report(s: Snapshot, set: Settings, envWindow: string | undefined, hasCommand: boolean | null): string {
  const lines: string[] = []
  const full = statusText(s, set, envWindow, 'full')
  lines.push(full === '' ? '(every section is turned off, or nothing is known yet)' : full)

  const denom = denominator(set.contextWindow, s.window, envWindow)
  const from =
    denom === null
      ? 'not known yet'
      : `${sizeLabel(denom.tokens)}, from ${
          denom.source === 'env' ? 'CLAUDE_CODE_AUTO_COMPACT_WINDOW' : denom.source === 'setting' ? `the context_window setting (${set.contextWindow})` : "the model's window"
        }`
  const model = s.window === null ? '' : `; the model's window is ${sizeLabel(s.window)}`
  const tokens = s.tokens === null ? 'no response yet' : `${String(s.tokens).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} tokens`
  lines.push(`Context: ${tokens}, measured against ${from}${model}.`)

  const command = hasCommand === null ? 'unknown' : hasCommand ? 'set' : 'not set'
  lines.push(`Terminal: ${set.terminalMode} (statusLine command: ${command}).`)

  const off = SECTIONS.filter(section => !set.sections[section])
  lines.push(`Hidden sections: ${off.length === 0 ? 'none' : off.join(', ')}.`)
  lines.push('Settings: /config in a terminal session; in the desktop app, /config statusline-mod.<field>=<value>.')
  return lines.join('\n')
}
