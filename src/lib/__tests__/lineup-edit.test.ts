import { describe, it, expect } from "vitest"
import { eligibleSwapPartners, swapPlayers, moveToStarting, type EditableLineup } from "@/lib/lineup-edit"
import type { Position } from "@/types"

// A 4-4-2 XI with a bench of one of each outfield position plus a keeper:
//   GK 1 | DEF 2 3 4 5 | MID 6 7 8 9 | FWD 10 11     bench: GK 20, DEF 21, MID 22, FWD 23
const positions: Record<number, Position> = {
  1: "GK", 2: "DEF", 3: "DEF", 4: "DEF", 5: "DEF", 6: "MID", 7: "MID", 8: "MID", 9: "MID", 10: "FWD", 11: "FWD",
  20: "GK", 21: "DEF", 22: "MID", 23: "FWD",
}
const positionOf = (id: number) => positions[id]
const lineup: EditableLineup = { starting: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], bench: [20, 21, 22, 23] }

describe("eligibleSwapPartners", () => {
  it("lets a starter swap with a bench player of the same position", () => {
    expect(eligibleSwapPartners(lineup, positionOf, 2).has(21)).toBe(true)
    expect(eligibleSwapPartners(lineup, positionOf, 1).has(20)).toBe(true)
  })

  it("lets a bench player be tapped first and find the same partners", () => {
    expect(eligibleSwapPartners(lineup, positionOf, 21).has(2)).toBe(true)
  })

  it("refuses a swap that would drop a position below its minimum", () => {
    // Only one GK may start and the minimum is one, so the keeper can't make way
    // for an outfield player.
    expect(eligibleSwapPartners(lineup, positionOf, 1).has(21)).toBe(false)
    expect(eligibleSwapPartners(lineup, positionOf, 1).has(22)).toBe(false)
    // Likewise an outfield starter can't be replaced by the spare keeper.
    expect(eligibleSwapPartners(lineup, positionOf, 2).has(20)).toBe(false)
  })

  it("refuses a swap that would push a position past its maximum", () => {
    // FWD max is 3 and three forwards already start; the bench holds a fourth.
    // Swapping any non-forward out for him would make four, which must not be offered.
    const pos: Record<number, Position> = { ...positions, 9: "FWD", 23: "FWD" }
    const full: EditableLineup = { starting: [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 23], bench: [20, 21, 22, 9] }
    expect(eligibleSwapPartners(full, id => pos[id], 6).has(9)).toBe(false)
    // …while swapping one of the starting forwards for him is the same position, so fine.
    expect(eligibleSwapPartners(full, id => pos[id], 10).has(9)).toBe(true)
  })

  it("allows a cross-position swap when both limits still hold", () => {
    // 4-4-2 → 5-3-2: DEF 4→5 (max 5), MID 4→3 (min 2).
    expect(eligibleSwapPartners(lineup, positionOf, 6).has(21)).toBe(true)
  })

  it("refuses a cross-position swap that breaks a minimum", () => {
    // 3-5-2: DEF is already at its minimum of 3. Swapping a defender for the bench
    // FWD would leave 2 defenders (FWD 2→3 is within its max, so only the DEF
    // minimum is in play); swapping for the bench DEF is fine.
    const pos: Record<number, Position> = {
      1: "GK", 2: "DEF", 3: "DEF", 4: "DEF", 6: "MID", 7: "MID", 8: "MID", 9: "MID", 12: "MID", 10: "FWD", 11: "FWD",
      20: "GK", 21: "DEF", 23: "FWD", 13: "MID",
    }
    const threeFiveTwo: EditableLineup = { starting: [1, 2, 3, 4, 6, 7, 8, 9, 12, 10, 11], bench: [20, 21, 23, 13] }
    const partners = eligibleSwapPartners(threeFiveTwo, id => pos[id], 2)
    expect(partners.has(23)).toBe(false)
    expect(partners.has(21)).toBe(true)
  })

  it("always allows bench players to reorder among themselves", () => {
    const partners = eligibleSwapPartners(lineup, positionOf, 20)
    expect([21, 22, 23].every(id => partners.has(id))).toBe(true)
    expect(partners.has(20)).toBe(false)
  })

  it("never offers two starters to each other", () => {
    expect(eligibleSwapPartners(lineup, positionOf, 2).has(3)).toBe(false)
  })

  it("lets any bench player fill a short XI, whatever the position", () => {
    const short: EditableLineup = { starting: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], bench: [20, 21, 22, 23, 11] }
    const partners = eligibleSwapPartners(short, positionOf, 2)
    expect([20, 21, 22, 23, 11].every(id => partners.has(id))).toBe(true)
  })

  it("returns nothing for a player who isn't in the lineup", () => {
    expect(eligibleSwapPartners(lineup, positionOf, 999).size).toBe(0)
  })
})

describe("swapPlayers", () => {
  it("swaps a starter and a bench player in place, leaving everyone else where they were", () => {
    const next = swapPlayers(lineup, 2, 21)
    expect(next.starting).toEqual([1, 21, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(next.bench).toEqual([20, 2, 22, 23])
  })

  it("is symmetric: swapping from the bench side gives the same result", () => {
    expect(swapPlayers(lineup, 21, 2)).toEqual(swapPlayers(lineup, 2, 21))
  })

  it("reorders the bench", () => {
    expect(swapPlayers(lineup, 20, 23).bench).toEqual([23, 21, 22, 20])
  })

  it("keeps the XI at 11 and the bench at 4", () => {
    const next = swapPlayers(swapPlayers(lineup, 6, 21), 20, 22)
    expect(next.starting).toHaveLength(11)
    expect(next.bench).toHaveLength(4)
    expect(new Set([...next.starting, ...next.bench]).size).toBe(15)
  })

  it("does nothing for two starters or an unknown player, and never mutates its input", () => {
    const frozen: EditableLineup = Object.freeze({ starting: Object.freeze([...lineup.starting]) as number[], bench: Object.freeze([...lineup.bench]) as number[] })
    expect(swapPlayers(frozen, 2, 3)).toBe(frozen)
    expect(swapPlayers(frozen, 2, 999)).toBe(frozen)
    expect(swapPlayers(frozen, 2, 21)).not.toBe(frozen)
    expect(frozen.starting).toEqual(lineup.starting)
  })
})

describe("moveToStarting", () => {
  const short: EditableLineup = { starting: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], bench: [20, 21, 22, 23, 11] }

  it("moves a bench player into the open slot and closes the gap in the bench", () => {
    const next = moveToStarting(short, 21)
    expect(next.starting).toEqual([...short.starting, 21])
    expect(next.bench).toEqual([20, 22, 23, 11])
  })

  it("does nothing once the XI is full, or for a player not on the bench", () => {
    expect(moveToStarting(lineup, 20)).toBe(lineup)
    expect(moveToStarting(short, 1)).toBe(short)
  })
})
