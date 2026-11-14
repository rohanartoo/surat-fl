/**
 * The lineup that actually scored, as opposed to the one the team picked.
 *
 * The recorded lineup keeps every player in the slot the team chose; auto-subs
 * only set flags (`counted`, `was_subbed_in`). For display it is clearer to
 * apply them: a bench player who came on sits in the Starting XI, and the
 * starter they replaced moves to the bench.
 */
export interface ResultOutcome {
  counted: boolean
  was_subbed_in: boolean
  subbed_out_player_id: number | null
}

export interface ResultLineup {
  xi: number[]
  /** Subbed-out starters first, then unused bench players in priority order. */
  bench: number[]
  /** replacement player id → the starter they came on for */
  cameOnFor: Map<number, number>
}

export function buildResultLineup(
  starting: number[],
  bench: number[],
  outcomes: ReadonlyMap<number, ResultOutcome>,
): ResultLineup {
  const cameOnFor = new Map<number, number>()
  const subbedOut: number[] = []
  const xi: number[] = []

  for (const id of starting) {
    // No outcome (shouldn't happen) is treated as "played", never silently dropped.
    if (outcomes.get(id)?.counted === false) subbedOut.push(id)
    else xi.push(id)
  }

  const unused: number[] = []
  for (const id of bench) {
    const o = outcomes.get(id)
    if (o?.was_subbed_in) {
      xi.push(id)
      if (o.subbed_out_player_id !== null) cameOnFor.set(id, o.subbed_out_player_id)
    } else {
      unused.push(id)
    }
  }

  return { xi, bench: [...subbedOut, ...unused], cameOnFor }
}
