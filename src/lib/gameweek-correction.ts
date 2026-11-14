import { validateFormation } from "@/lib/auction-engine"
import { applyAutoSubs, determineEffectiveCaptain, type RosterEntry } from "@/lib/scoring"
import type { FplLiveStats } from "@/lib/fpl"
import type { GameweekStatBreakdown, Position } from "@/types"

/**
 * Re-scores one team's lineup for a gameweek that has already been finalized,
 * using the SAME auto-sub and captain rules as the live sync (applyAutoSubs /
 * determineEffectiveCaptain in src/lib/scoring.ts). It needs no FPL call: every
 * player's minutes and points are already on their recorded gameweek_points
 * row (stat_breakdown), so the result is exactly what the sync would have
 * produced had the team submitted this lineup before the deadline.
 *
 * Pure — the API route loads the rows, calls this, and (unless it's a dry run)
 * hands the result to rpc_correct_gameweek_lineup, which writes it atomically.
 */

/** A player's recorded gameweek_points row, plus what's needed to validate and explain. */
export interface RecordedRow {
  player_id: number
  web_name: string
  position: Position
  stat_breakdown: GameweekStatBreakdown | null
  points: number
  counted: boolean
}

export interface Lineup {
  /** The 11 starters. */
  starting: number[]
  /** Everyone else, in sub priority order (first = first sub). */
  bench: number[]
  /** Designated captain — must be a starter. */
  captain_id: number
  /** Designated vice-captain — a starter other than the captain, or null for none. */
  vice_captain_id: number | null
}

/** The columns rpc_correct_gameweek_lineup rewrites for each player. */
export interface CorrectedRow {
  player_id: number
  slot_type: "starting" | "bench"
  bench_order: number | null
  counted: boolean
  was_subbed_in: boolean
  subbed_out_player_id: number | null
  is_captain: boolean
  points: number
}

export type CorrectionResult =
  | { ok: false; error: string }
  | {
      ok: true
      rows: CorrectedRow[]
      /** Sum of counted player points as currently recorded (penalty rows excluded). */
      currentTotal: number
      newTotal: number
      /** Plain-language consequences of the lineup, e.g. subs that fire. */
      notes: string[]
    }

const fail = (error: string): CorrectionResult => ({ ok: false, error })

export function buildCorrection(recorded: RecordedRow[], lineup: Lineup): CorrectionResult {
  const byId = new Map(recorded.map(r => [r.player_id, r]))
  const name = (id: number) => byId.get(id)?.web_name ?? `#${id}`

  // The correction can only rearrange the squad that was recorded for the week:
  // every player needs stat_breakdown from FPL, which only the recorded rows have.
  const chosen = [...lineup.starting, ...lineup.bench]
  if (new Set(chosen).size !== chosen.length) return fail("A player appears more than once in the lineup.")
  const unknown = chosen.filter(id => !byId.has(id))
  if (unknown.length > 0) return fail("The lineup includes a player who wasn't in this team's squad that gameweek.")
  if (chosen.length !== recorded.length) {
    return fail(`The lineup must place all ${recorded.length} players recorded for this gameweek (placed ${chosen.length}).`)
  }

  const formationError = validateFormation(lineup.starting.map(id => ({ position: byId.get(id)!.position })))
  if (formationError) return fail(formationError)

  if (!lineup.starting.includes(lineup.captain_id)) return fail("The captain must be in the Starting XI.")
  if (lineup.vice_captain_id !== null) {
    if (!lineup.starting.includes(lineup.vice_captain_id)) return fail("The vice-captain must be in the Starting XI.")
    if (lineup.vice_captain_id === lineup.captain_id) return fail("The captain and vice-captain must be different players.")
  }

  const toEntry = (id: number, slot_type: "starting" | "bench", bench_order: number | null): RosterEntry => ({
    id: String(id),
    player_id: id,
    slot_type,
    bench_order,
    position: byId.get(id)!.position,
    // Only used to pick a donor when REPAIRING an illegal XI, which can't happen
    // here — the formation was validated above.
    base_price: 0,
    is_captain: id === lineup.captain_id,
    is_vice_captain: id === lineup.vice_captain_id,
  })

  const starting = lineup.starting.map(id => toEntry(id, "starting", null))
  const bench = lineup.bench.map((id, i) => toEntry(id, "bench", i + 1))
  const entries = [...starting, ...bench]

  // The sync scores from FPL's live response; the same numbers are stored on each row.
  const liveStats: Record<number, FplLiveStats> = {}
  for (const r of recorded) {
    if (r.stat_breakdown) liveStats[r.player_id] = r.stat_breakdown as unknown as FplLiveStats
  }

  const effectiveXI = applyAutoSubs(starting, bench, liveStats)
  const effectiveCaptainId = determineEffectiveCaptain(entries, effectiveXI, liveStats)
  const countedIds = new Set(effectiveXI.map(x => x.entry.player_id))

  const rows: CorrectedRow[] = []
  for (const { entry, wasSubbedIn, subbedOutPlayerId } of effectiveXI) {
    const base = liveStats[entry.player_id]?.total_points ?? 0
    const isCaptain = entry.player_id === effectiveCaptainId
    rows.push({
      player_id: entry.player_id,
      slot_type: entry.slot_type,
      bench_order: entry.bench_order,
      counted: true,
      was_subbed_in: wasSubbedIn,
      subbed_out_player_id: subbedOutPlayerId ?? null,
      is_captain: isCaptain,
      // points is stored with the captain's haul ALREADY doubled (CLAUDE.md).
      points: isCaptain ? base * 2 : base,
    })
  }
  for (const entry of entries) {
    if (countedIds.has(entry.player_id)) continue
    rows.push({
      player_id: entry.player_id,
      slot_type: entry.slot_type,
      bench_order: entry.bench_order,
      counted: false,
      was_subbed_in: false,
      subbed_out_player_id: null,
      is_captain: false,
      points: liveStats[entry.player_id]?.total_points ?? 0,
    })
  }

  const notes: string[] = []
  for (const { entry, wasSubbedIn, subbedOutPlayerId } of effectiveXI) {
    if (wasSubbedIn && subbedOutPlayerId !== undefined) {
      notes.push(`${name(entry.player_id)} comes on for ${name(subbedOutPlayerId)}.`)
    }
  }
  if (effectiveCaptainId === null) {
    notes.push("Neither the captain nor the vice-captain played, so no armband double applies.")
  } else if (effectiveCaptainId !== lineup.captain_id) {
    notes.push(`${name(lineup.captain_id)} didn't play, so the armband passes to ${name(effectiveCaptainId)}.`)
  }
  if (lineup.vice_captain_id === null) {
    notes.push("No vice-captain set — if the captain didn't play there would be no double.")
  }

  return {
    ok: true,
    rows,
    currentTotal: recorded.filter(r => r.counted).reduce((s, r) => s + r.points, 0),
    newTotal: rows.filter(r => r.counted).reduce((s, r) => s + r.points, 0),
    notes,
  }
}
