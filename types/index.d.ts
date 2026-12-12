// The values this mod keeps in `$.state` (the session's state, kept across reloads).

/** One rate limit bucket as `session.measure` reports it (`five_hour`, `seven_day`, ...). */
export type Limit = {
  kind: string
  percentUsed: number
  resetsAt?: string
}

/** What the two rows are drawn from. `null` means "not known yet". */
export type Snapshot = {
  /** The main loop's model id (`claude-opus-5-5`), or the name `$.session.model()` gives. */
  model: string | null
  /** The main loop's reasoning effort (`low` ... `max`), as text. */
  effort: string | null
  /** Whether thinking is on for the session (the `T` after the effort). */
  thinking: boolean
  /** The tokens the context holds now; null until the first response. */
  tokens: number | null
  /** The model's context window, as the engine reports it. */
  window: number | null
  /** This session's estimated cost in USD. */
  costUsd: number | null
  /** The prompt cache hit rate of the latest main-loop request, 0 to 100. */
  cacheHit: number | null
  limits: Limit[]
  /** The branch, or the short commit id on a detached HEAD; null outside a git working copy. */
  branch: string | null
  /** Staged or unstaged changes to tracked files (untracked files do not count). */
  isDirty: boolean
  /** Lines the session's file edits added and removed. */
  linesAdded: number
  linesRemoved: number
  cwd: string | null
  /** The session's project folder: where it started, or where /cd moved it. */
  projectDir: string | null
  /** The folder the folder section counts from; null when none was found. */
  dirRoot: string | null
  /** The name of the worktree Claude Code made for this session (`--worktree`). */
  worktree: string | null
  /** The agent the session runs as (`--agent`). */
  agent: string | null
  /** The session's name in Claude Code's session list, and its Remote Control id. */
  peerName: string | null
  bridgeId: string | null
  /** When this session started, in ms (engine clock). */
  startedAt: number | null
  /**
   * Whether `startedAt` is the mod's own start, set for want of a kept value: a
   * kept value the engine brings back later replaces it, until the first reply.
   * Absent in a value older code stored, which reads as false.
   */
  isStartGuess?: boolean
  /** The engine clock at the latest change; durations and countdowns use it. */
  now: number | null
}

/**
 * What the conversation keeps (`lasts: 'transcript'`), so a resume goes on from
 * it: the lines its file edits added and removed, and how long it had run.
 */
export type Kept = {
  added: number
  removed: number
  /** The session's duration when it was kept, in ms, as the statusLine payload's `total_duration_ms` counts it. */
  elapsedMs: number
}

declare module 'claude-code' {
  interface PluginState {
    'statusline-mod': { snapshot: Shaped<Snapshot>; kept: Kept }
  }
}
