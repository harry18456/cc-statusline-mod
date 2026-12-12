import { expect, test } from 'claude-code/testing'

import { EMPTY, hitRate, merge, parseEntry, readSettings, rows } from './format'
import type { Run } from './format'
import { CASES } from './parity.fixtures'

/** Runs as [text, sgr] pairs, adjacent runs of one color merged, as the fixtures hold the command's rows (a run to copy is text like any other). */
function merged(runs: readonly Run[]): [string, string][] {
  return merge(runs.map(({ text, sgr }) => ({ text, sgr }))).map(run => [run.text, run.sgr ?? ''])
}

for (const c of CASES) {
  test(`draws what the statusline command draws: ${c.name}`, () => {
    // The command draws the effort; the mod's is off by default, so the comparison turns it on.
    const options: Record<string, unknown> = { show_effort: true }
    for (const section of c.hidden) options[`show_${section}`] = false
    // The name and the Remote Control id come from the same session list entry the command read.
    const found = c.registry === null ? null : parseEntry(JSON.stringify(c.registry), c.sessionId)
    const snap = {
      ...EMPTY,
      ...c.snapshot,
      peerName: found?.name ?? null,
      bridgeId: found?.bridge ?? null,
      cacheHit: c.usage === null ? null : hitRate(c.usage),
    }
    const [one, two] = rows(snap, readSettings(options), {})
    expect(merged(one)).toEqual(c.expected[0])
    expect(merged(two)).toEqual(c.expected[1])
  })
}
