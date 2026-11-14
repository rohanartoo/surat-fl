import { describe, it, expect } from "vitest"
import { buildResultLineup, type ResultOutcome } from "@/lib/result-lineup"

const played: ResultOutcome = { counted: true, was_subbed_in: false, subbed_out_player_id: null }
const out: ResultOutcome = { counted: false, was_subbed_in: false, subbed_out_player_id: null }
const unused: ResultOutcome = { counted: false, was_subbed_in: false, subbed_out_player_id: null }
const cameOn = (for_: number): ResultOutcome => ({ counted: true, was_subbed_in: true, subbed_out_player_id: for_ })

// XI 1..11, bench 20..23
const starting = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const bench = [20, 21, 22, 23]

function outcomes(overrides: Record<number, ResultOutcome>) {
  const m = new Map<number, ResultOutcome>()
  for (const id of starting) m.set(id, played)
  for (const id of bench) m.set(id, unused)
  for (const [id, o] of Object.entries(overrides)) m.set(Number(id), o)
  return m
}

describe("buildResultLineup", () => {
  it("leaves the lineup as picked when nobody was subbed", () => {
    const r = buildResultLineup(starting, bench, outcomes({}))
    expect(r.xi).toEqual(starting)
    expect(r.bench).toEqual(bench)
    expect(r.cameOnFor.size).toBe(0)
  })

  it("puts the replacement in the XI and the subbed-out starter on the bench", () => {
    const r = buildResultLineup(starting, bench, outcomes({ 3: out, 21: cameOn(3) }))
    expect(r.xi).toContain(21)
    expect(r.xi).not.toContain(3)
    expect(r.xi).toHaveLength(11)
    expect(r.bench).toEqual([3, 20, 22, 23])
    expect(r.cameOnFor.get(21)).toBe(3)
  })

  it("handles two subs at once", () => {
    const r = buildResultLineup(starting, bench, outcomes({ 3: out, 9: out, 21: cameOn(3), 22: cameOn(9) }))
    expect(r.xi).toHaveLength(11)
    expect(r.xi).toEqual(expect.arrayContaining([21, 22]))
    expect(r.bench).toEqual([3, 9, 20, 23])
    expect(r.cameOnFor.get(22)).toBe(9)
  })

  it("keeps a blanked starter in the XI when no one could replace them", () => {
    // Counted, didn't come off: the bench couldn't legally cover them.
    const r = buildResultLineup(starting, bench, outcomes({}))
    expect(r.xi).toContain(1)
    expect(r.bench).not.toContain(1)
  })

  it("keeps unused bench players in priority order, after the subbed-out starters", () => {
    const r = buildResultLineup(starting, [23, 22, 21, 20], outcomes({ 4: out, 21: cameOn(4) }))
    expect(r.bench).toEqual([4, 23, 22, 20])
  })

  it("doesn't mutate its inputs", () => {
    const s = [...starting], b = [...bench]
    buildResultLineup(s, b, outcomes({ 3: out, 21: cameOn(3) }))
    expect(s).toEqual(starting)
    expect(b).toEqual(bench)
  })

  it("keeps every player exactly once", () => {
    const r = buildResultLineup(starting, bench, outcomes({ 3: out, 21: cameOn(3) }))
    expect([...r.xi, ...r.bench].sort((a, b) => a - b)).toEqual([...starting, ...bench].sort((a, b) => a - b))
  })
})
