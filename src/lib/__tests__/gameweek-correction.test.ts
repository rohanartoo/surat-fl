import { describe, it, expect } from "vitest"
import { buildCorrection, type RecordedRow, type Lineup, type CorrectedRow } from "@/lib/gameweek-correction"
import type { GameweekStatBreakdown, Position } from "@/types"

// Fixtures below are the real corrections made by hand in this league (GW5,
// GW9, GW10), so buildCorrection has to reproduce the totals that were checked
// against the recorded data at the time.

function row(
  player_id: number,
  web_name: string,
  position: Position,
  minutes: number,
  raw: number,
  /** The points currently recorded (captain doubled) and whether it counts. */
  recorded: { points?: number; counted?: boolean } = {},
): RecordedRow {
  return {
    player_id,
    web_name,
    position,
    stat_breakdown: { minutes, total_points: raw } as GameweekStatBreakdown,
    points: recorded.points ?? raw,
    counted: recorded.counted ?? false,
  }
}

function ok(result: ReturnType<typeof buildCorrection>) {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`)
  return result
}

const byId = (rows: CorrectedRow[], id: number) => rows.find(r => r.player_id === id)!

// ── GW5 · Scouse Titans: Dewsbury-Hall should have been the first sub, not Sarr ──
describe("GW5 — bench order decides who comes on", () => {
  // ids: 1 Kelleher GK, 2 Emersonn, 3 J.Timber, 4 Mitchell, 5 Van de Ven, 6 James (0 min) DEF,
  //      7 Janelt, 8 Odegaard, 9 Kluivert (0 min) MID, 10 Haaland (C), 11 Wissa FWD,
  //      20 Verbruggen GK, 21 Sarr MID, 22 Hall DEF, 23 Dewsbury-Hall MID
  const recorded: RecordedRow[] = [
    row(1, "Kelleher", "GK", 90, 6, { counted: true }),
    row(2, "Emersonn", "DEF", 80, 2, { counted: true }),
    row(3, "J.Timber", "DEF", 59, 0, { counted: true }),
    row(4, "Mitchell", "DEF", 90, 7, { counted: true }),
    row(5, "Van de Ven", "DEF", 90, 1, { counted: true }),
    row(6, "James", "DEF", 0, 0),
    row(7, "Janelt", "MID", 90, 3, { counted: true }),
    row(8, "Ødegaard", "MID", 72, 2, { counted: true }),
    row(9, "Kluivert", "MID", 0, 0),
    row(10, "Haaland", "FWD", 90, 6, { points: 12, counted: true }),
    row(11, "Wissa", "FWD", 90, 0, { counted: true }),
    row(20, "Verbruggen", "GK", 90, 6),
    row(21, "Sarr", "MID", 8, 1, { counted: true }),
    row(22, "Hall", "DEF", 90, 13, { counted: true }),
    row(23, "Dewsbury-Hall", "MID", 90, 3),
  ]
  const xi = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

  it("reproduces the recorded 47 when the bench order is as saved", () => {
    const lineup: Lineup = { starting: xi, bench: [20, 21, 22, 23], captain_id: 10, vice_captain_id: null }
    const result = ok(buildCorrection(recorded, lineup))
    expect(result.newTotal).toBe(47)
    expect(byId(result.rows, 21)).toMatchObject({ counted: true, was_subbed_in: true, subbed_out_player_id: 6 })
    expect(byId(result.rows, 22)).toMatchObject({ counted: true, was_subbed_in: true, subbed_out_player_id: 9 })
  })

  it("scores 49 with Dewsbury-Hall as the first outfield sub — he replaces Sarr", () => {
    const lineup: Lineup = { starting: xi, bench: [23, 22, 21, 20], captain_id: 10, vice_captain_id: null }
    const result = ok(buildCorrection(recorded, lineup))
    expect(result.currentTotal).toBe(47)
    expect(result.newTotal).toBe(49)
    expect(byId(result.rows, 23)).toMatchObject({ counted: true, was_subbed_in: true, subbed_out_player_id: 6, bench_order: 1 })
    expect(byId(result.rows, 21)).toMatchObject({ counted: false, was_subbed_in: false, subbed_out_player_id: null })
    expect(result.notes).toContain("Dewsbury-Hall comes on for James.")
  })
})

// ── GW9 · Cursed Scousers: Pickford should have started, N.Jackson captain ──
describe("GW9 — keeper swap and captain change", () => {
  // 1 Trafford GK, 2 Pickford GK; DEF 3 Jacquet 4 Konsa 5 White(0) 6 Matheus 7 Dunk;
  // MID 8 Schade(C) 9 Fernandes 10 Rice 11 Gakpo 12 Rayan; FWD 13 Evanilson 14 N.Jackson 15 Strand Larsen(0)
  const recorded: RecordedRow[] = [
    row(1, "Trafford", "GK", 90, 2, { counted: true }),
    row(2, "Pickford", "GK", 90, 7),
    row(3, "Jacquet", "DEF", 90, 2, { counted: true }),
    row(4, "Konsa", "DEF", 90, 10, { counted: true }),
    row(5, "White", "DEF", 0, 0),
    row(6, "Matheus N.", "DEF", 90, 2, { counted: true }),
    row(7, "Dunk", "DEF", 90, 6),
    row(8, "Schade", "MID", 83, 3, { points: 6, counted: true }),
    row(9, "B.Fernandes", "MID", 90, 2, { counted: true }),
    row(10, "Rice", "MID", 90, 8, { counted: true }),
    row(11, "Gakpo", "MID", 66, 2, { counted: true }),
    row(12, "Rayan", "MID", 87, 3, { counted: true }),
    row(13, "Evanilson", "FWD", 75, 9, { counted: true }),
    row(14, "N.Jackson", "FWD", 90, 9, { counted: true }),
    row(15, "Strand Larsen", "FWD", 0, 0),
  ]
  const lineup: Lineup = {
    starting: [2, 3, 4, 5, 8, 9, 10, 11, 13, 14, 15],
    bench: [1, 12, 6, 7],
    captain_id: 14,
    vice_captain_id: 8,
  }

  it("moves 55 to 66", () => {
    const result = ok(buildCorrection(recorded, lineup))
    expect(result.currentTotal).toBe(55)
    expect(result.newTotal).toBe(66)
  })

  it("doubles N.Jackson, un-doubles Schade, and keeps the two outfield subs", () => {
    const { rows } = ok(buildCorrection(recorded, lineup))
    expect(byId(rows, 14)).toMatchObject({ is_captain: true, points: 18 })
    expect(byId(rows, 8)).toMatchObject({ is_captain: false, points: 3 })
    expect(byId(rows, 2)).toMatchObject({ counted: true, slot_type: "starting", bench_order: null, points: 7 })
    expect(byId(rows, 1)).toMatchObject({ counted: false, slot_type: "bench", bench_order: 1 })
    expect(byId(rows, 6)).toMatchObject({ counted: true, was_subbed_in: true, subbed_out_player_id: 5 })
    expect(byId(rows, 12)).toMatchObject({ counted: true, was_subbed_in: true, subbed_out_player_id: 15 })
  })

  it("a benched keeper can never be subbed on for an outfield blank", () => {
    const { rows } = ok(buildCorrection(recorded, lineup))
    expect(byId(rows, 1).was_subbed_in).toBe(false)
  })
})

// ── GW10 · Kopites: four-for-four swap and a new captain ──
describe("GW10 — four-for-four swap", () => {
  // 1 Suzuki GK, 2 Guehi 3 Robertson 4 Silva DEF, 5 McBurnie 6 Solanke 7 Thiago(C) FWD,
  // 8 Enciso 9 Gibbs-White 10 Ndiaye 11 Palmer MID; bench 20 Hornicek GK, 21 Cunha MID, 22 Araujo 23 Tarkowski DEF
  const recorded: RecordedRow[] = [
    row(1, "Suzuki", "GK", 90, 0, { counted: true }),
    row(2, "Guéhi", "DEF", 45, 0, { counted: true }),
    row(3, "Robertson", "DEF", 90, 2, { counted: true }),
    row(4, "Silva", "DEF", 90, 3, { counted: true }),
    row(5, "McBurnie", "FWD", 90, 2, { counted: true }),
    row(6, "Solanke", "FWD", 47, 1, { counted: true }),
    row(7, "Thiago", "FWD", 22, -2, { points: -4, counted: true }),
    row(8, "Enciso", "MID", 90, 1, { counted: true }),
    row(9, "Gibbs-White", "MID", 90, 5, { counted: true }),
    row(10, "Ndiaye", "MID", 90, 2, { counted: true }),
    row(11, "Palmer", "MID", 90, 2, { counted: true }),
    row(20, "Horníček", "GK", 90, 3),
    row(21, "Cunha", "MID", 90, 5),
    row(22, "Araujo", "DEF", 90, 7),
    row(23, "Tarkowski", "DEF", 90, 2),
  ]
  const lineup: Lineup = {
    starting: [20, 3, 4, 22, 23, 8, 10, 11, 21, 6, 7],
    bench: [1, 9, 2, 5],
    captain_id: 11,
    vice_captain_id: null,
  }

  it("moves 14 to 28 as a legal 4-4-2", () => {
    const result = ok(buildCorrection(recorded, lineup))
    expect(result.currentTotal).toBe(14)
    expect(result.newTotal).toBe(28)
    expect(result.rows.filter(r => r.counted)).toHaveLength(11)
  })

  it("doubles Palmer (2 → 4) and takes the armband off Thiago (-4 → -2)", () => {
    const { rows } = ok(buildCorrection(recorded, lineup))
    expect(byId(rows, 11)).toMatchObject({ is_captain: true, points: 4 })
    expect(byId(rows, 7)).toMatchObject({ is_captain: false, points: -2 })
  })

  it("fires no subs, since all eleven starters played", () => {
    const { rows, notes } = ok(buildCorrection(recorded, lineup))
    expect(rows.some(r => r.was_subbed_in)).toBe(false)
    expect(notes.filter(n => n.includes("comes on"))).toEqual([])
  })

  it("numbers the bench from the order given", () => {
    const { rows } = ok(buildCorrection(recorded, lineup))
    expect([1, 9, 2, 5].map(id => byId(rows, id).bench_order)).toEqual([1, 2, 3, 4])
  })
})

// ── Rejections and the armband fallback ──
describe("buildCorrection — validation and captaincy", () => {
  const recorded: RecordedRow[] = [
    row(1, "GK1", "GK", 90, 2),
    row(2, "GK2", "GK", 90, 3),
    row(3, "D1", "DEF", 90, 1), row(4, "D2", "DEF", 90, 1), row(5, "D3", "DEF", 90, 1), row(6, "D4", "DEF", 90, 1),
    row(7, "M1", "MID", 90, 4), row(8, "M2", "MID", 90, 5), row(9, "M3", "MID", 0, 0), row(10, "M4", "MID", 90, 1),
    row(11, "F1", "FWD", 90, 6), row(12, "F2", "FWD", 90, 2),
    row(13, "D5", "DEF", 90, 1), row(14, "M5", "MID", 90, 2), row(15, "F3", "FWD", 90, 1),
  ]
  const good: Lineup = {
    starting: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    bench: [2, 13, 14, 15],
    captain_id: 8,
    vice_captain_id: 7,
  }

  it("accepts a legal lineup", () => {
    expect(buildCorrection(recorded, good).ok).toBe(true)
  })

  it("rejects an illegal formation", () => {
    const twoKeepers: Lineup = { ...good, starting: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12], bench: [6, 13, 14, 15] }
    const result = buildCorrection(recorded, twoKeepers)
    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).toMatch(/at most 1 GK/)
  })

  it("rejects a player outside the recorded squad", () => {
    const result = buildCorrection(recorded, { ...good, bench: [2, 13, 14, 999] })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/wasn't in this team's squad/) })
  })

  it("rejects a duplicated player and a lineup that leaves someone out", () => {
    expect(buildCorrection(recorded, { ...good, bench: [2, 13, 14, 14] })).toMatchObject({ ok: false })
    expect(buildCorrection(recorded, { ...good, bench: [2, 13, 14] })).toMatchObject({ ok: false })
  })

  it("rejects a captain on the bench, and a vice who is also the captain", () => {
    expect(buildCorrection(recorded, { ...good, captain_id: 2 })).toMatchObject({ ok: false, error: expect.stringMatching(/captain must be in the Starting XI/i) })
    expect(buildCorrection(recorded, { ...good, vice_captain_id: 8 })).toMatchObject({ ok: false, error: expect.stringMatching(/different players/) })
  })

  it("passes the armband to the vice when the captain didn't play", () => {
    const result = ok(buildCorrection(recorded, { ...good, captain_id: 9, vice_captain_id: 8 }))
    expect(byId(result.rows, 9).is_captain).toBe(false)
    expect(byId(result.rows, 8)).toMatchObject({ is_captain: true, points: 10 })
    expect(result.notes.some(n => n.includes("M3 didn't play") && n.includes("M2"))).toBe(true)
  })

  it("applies no double when neither captain nor vice played, or when there is no vice", () => {
    const noVice = ok(buildCorrection(recorded, { ...good, captain_id: 9, vice_captain_id: null }))
    expect(noVice.rows.some(r => r.is_captain)).toBe(false)
    expect(noVice.notes.some(n => n.includes("No vice-captain"))).toBe(true)
  })
})
