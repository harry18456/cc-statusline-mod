// The values this mod keeps in `$.state` (the session's state, kept across reloads).

/** One rate limit bucket as `session.measure` reports it (`five_hour`, `seven_day`, ...). */
export type Limit = {
  kind: string
  percentUsed: number
  resetsAt?: string
}

/** What the status line is drawn from. `null` means "not known yet". */
export type Snapshot = {
  /** The main loop's model id (`claude-opus-5-5`), or the name `$.session.model()` gives. */
  model: string | null
  /** The main loop's reasoning effort (`low` ... `max`), as text. */
  effort: string | null
  /** The tokens the context holds now; null until the first response. */
  tokens: number | null
  /** The model's context window, as the engine reports it. */
  window: number | null
  /** This session's estimated cost in USD. */
  costUsd: number | null
  /** The prompt cache hit rate of the latest main-loop request, 0 to 100. */
  cacheHit: number | null
  limits: Limit[]
  branch: string | null
  isDirty: boolean
  /** The folder name of a linked git worktree; null in the main working copy. */
  worktree: string | null
  /** The project root: the working copy's root, else the session's root. */
  root: string | null
  cwd: string | null
  /** When this session first started, in ms (engine clock). */
  startedAt: number | null
  /** The engine clock at the latest change; durations and countdowns use it. */
  now: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'statusline-mod': { snapshot: Shaped<Snapshot> }
  }
}
