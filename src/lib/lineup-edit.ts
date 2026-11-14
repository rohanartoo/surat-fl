import { SQUAD_RULES } from "@/types"
import type { Position } from "@/types"

/**
 * Swap rules for editing a lineup on the pitch — the same rules Team Selection
 * applies (SquadManager's eligiblePartnerIds), as pure functions so they can be
 * unit-tested. Used by the admin lineup-correction editor, which keeps its edits
 * local as a draft until saved rather than writing every swap to the server.
 *
 * `bench` is ordered by sub priority: array position 0 is the first sub.
 */
export interface EditableLineup {
  starting: number[]
  bench: number[]
}

/**
 * Who `selectedId` could legally swap with.
 *  - bench ↔ bench is always allowed: it only reorders sub priority, so the XI
 *    (and its formation) is untouched.
 *  - XI ↔ bench is allowed when the formation stays within SQUAD_RULES
 *    min_starting / max_starting. Same position is always fine; across positions
 *    the leaving position must stay at or above its minimum and the entering one
 *    at or below its maximum.
 *  - While the XI has fewer than 11 players there is no complete formation to
 *    protect yet, so any bench player may be swapped in.
 * Two starters never swap: their order on the pitch isn't a lineup decision.
 */
export function eligibleSwapPartners(
  lineup: EditableLineup,
  positionOf: (playerId: number) => Position,
  selectedId: number,
): Set<number> {
  const selectedStarts = lineup.starting.includes(selectedId)
  const selectedBenched = lineup.bench.includes(selectedId)
  if (!selectedStarts && !selectedBenched) return new Set()

  const candidates = selectedStarts ? lineup.bench : lineup.starting
  const benchReorder = selectedBenched ? lineup.bench.filter(id => id !== selectedId) : []

  if (lineup.starting.length < SQUAD_RULES.starting) {
    return new Set([...candidates, ...benchReorder])
  }

  const counts: Record<Position, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 }
  for (const id of lineup.starting) counts[positionOf(id)]++

  const eligible = new Set<number>(benchReorder)
  for (const candidate of candidates) {
    // Whichever of the two is currently starting is the one leaving the XI.
    const outPos = selectedStarts ? positionOf(selectedId) : positionOf(candidate)
    const inPos = selectedStarts ? positionOf(candidate) : positionOf(selectedId)
    if (outPos === inPos) { eligible.add(candidate); continue }
    if (
      counts[outPos] - 1 >= SQUAD_RULES.min_starting[outPos] &&
      counts[inPos] + 1 <= SQUAD_RULES.max_starting[inPos]
    ) {
      eligible.add(candidate)
    }
  }
  return eligible
}

/**
 * Swaps two players in place (by array index), so every other card keeps its
 * place and the pitch doesn't jump. Two starters, or an unknown id, return the
 * lineup unchanged. Callers check eligibleSwapPartners first.
 */
export function swapPlayers(lineup: EditableLineup, a: number, b: number): EditableLineup {
  const starting = [...lineup.starting]
  const bench = [...lineup.bench]
  const aStart = starting.indexOf(a), aBench = bench.indexOf(a)
  const bStart = starting.indexOf(b), bBench = bench.indexOf(b)

  if (aStart >= 0 && bBench >= 0) { starting[aStart] = b; bench[bBench] = a }
  else if (aBench >= 0 && bStart >= 0) { bench[aBench] = b; starting[bStart] = a }
  else if (aBench >= 0 && bBench >= 0) { bench[aBench] = b; bench[bBench] = a }
  else return lineup

  return { starting, bench }
}

/** Moves a bench player into an empty Starting XI slot (only while the XI is short). */
export function moveToStarting(lineup: EditableLineup, playerId: number): EditableLineup {
  if (!lineup.bench.includes(playerId) || lineup.starting.length >= SQUAD_RULES.starting) return lineup
  return {
    starting: [...lineup.starting, playerId],
    bench: lineup.bench.filter(id => id !== playerId),
  }
}
