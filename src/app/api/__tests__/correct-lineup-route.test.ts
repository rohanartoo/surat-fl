import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { createMockSupabase, type MockSupabase } from "./route-test-helpers"

let mockSupabase: MockSupabase

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => mockSupabase,
}))

vi.mock("@/lib/roles", () => ({
  requireRole: vi.fn(),
  getProfile: vi.fn(),
}))

const { POST } = await import("@/app/api/admin/correct-lineup/route")
const { requireRole, getProfile } = await import("@/lib/roles")

function call(body: unknown) {
  return POST(new NextRequest("http://localhost/api/admin/correct-lineup", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  }))
}

type Pos = "GK" | "DEF" | "MID" | "FWD"
function dbRow(id: number, web_name: string, position: Pos, minutes: number, raw: number, counted = false, extra: object = {}) {
  return {
    player_id: id,
    points: raw,
    counted,
    is_simulated: false,
    stat_breakdown: { minutes, total_points: raw },
    player: { web_name, position },
    ...extra,
  }
}

// 1 GK1  2 GK2(bench)  3-6 DEF  7-10 MID  11-12 FWD  13 D5  14 M5  15 F3 (bench)
const squad = [
  dbRow(1, "GK1", "GK", 90, 2, true), dbRow(2, "GK2", "GK", 90, 3),
  dbRow(3, "D1", "DEF", 90, 1, true), dbRow(4, "D2", "DEF", 90, 1, true), dbRow(5, "D3", "DEF", 90, 1, true), dbRow(6, "D4", "DEF", 90, 1, true),
  dbRow(7, "M1", "MID", 90, 4, true), dbRow(8, "M2", "MID", 90, 5, true), dbRow(9, "M3", "MID", 90, 2, true), dbRow(10, "M4", "MID", 90, 1, true),
  dbRow(11, "F1", "FWD", 90, 6, true), dbRow(12, "F2", "FWD", 90, 2, true),
  dbRow(13, "D5", "DEF", 90, 1), dbRow(14, "M5", "MID", 90, 2), dbRow(15, "F3", "FWD", 90, 1),
]

const body = {
  gameweek: 9,
  team_id: "team-1",
  starting: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  bench: [2, 13, 14, 15],
  captain_id: 8,
  vice_captain_id: 7,
}

function db(over: { status?: unknown; rows?: unknown; rpc?: { data?: unknown; error?: unknown } } = {}) {
  mockSupabase = createMockSupabase({
    tables: {
      gameweek_scoring_status: { data: "status" in over ? over.status : { gameweek: 9 } },
      gameweek_points: { data: "rows" in over ? over.rows : squad },
    },
    rpcs: { rpc_correct_gameweek_lineup: over.rpc ?? { data: { old_total: 0, new_total: 0 } } },
  })
}

beforeEach(() => {
  vi.mocked(requireRole).mockReset().mockResolvedValue(undefined)
  vi.mocked(getProfile).mockReset().mockResolvedValue({ id: "admin-1" } as never)
})

describe("POST /api/admin/correct-lineup — access", () => {
  it("requires at least the auction master role, and maps a failure to 403", async () => {
    vi.mocked(requireRole).mockRejectedValue(new Error("Requires role: auction_master"))
    db()
    const res = await call({ ...body, dry_run: true })
    expect(res.status).toBe(403)
    expect(requireRole).toHaveBeenCalledWith("auction_master")
    expect(mockSupabase.rpcCalls).toHaveLength(0)
  })
})

describe("POST /api/admin/correct-lineup — validation", () => {
  it.each([
    ["a missing team", { team_id: undefined }],
    ["a gameweek outside 1–38", { gameweek: 99 }],
    ["a non-list starting XI", { starting: "nope" }],
    ["a missing captain", { captain_id: undefined }],
  ])("rejects %s with 400", async (_label, patch) => {
    db()
    const res = await call({ ...body, ...patch, dry_run: true })
    expect(res.status).toBe(400)
  })

  it("rejects an illegal formation with the reason", async () => {
    db()
    const res = await call({ ...body, starting: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12], bench: [6, 13, 14, 15], dry_run: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/at most 1 GK/)
  })
})

describe("POST /api/admin/correct-lineup — the finalized gate", () => {
  it("refuses a gameweek that hasn't finalized, with 409 and nothing written", async () => {
    db({ status: null })
    const res = await call({ ...body, dry_run: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/isn't finalized/)
    expect(mockSupabase.rpcCalls).toHaveLength(0)
  })

  it("refuses a team with no recorded lineup that week", async () => {
    db({ rows: [] })
    expect((await call({ ...body, dry_run: true })).status).toBe(404)
  })

  it("refuses simulated gameweek rows", async () => {
    db({ rows: squad.map(r => ({ ...r, is_simulated: true })) })
    expect((await call({ ...body, dry_run: true })).status).toBe(409)
  })
})

describe("POST /api/admin/correct-lineup — dry run", () => {
  it("returns the preview and never calls the write RPC", async () => {
    db()
    const res = await call({ ...body, dry_run: true })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.current_total).toBe(26) // GK1 2 + D1-4 4 + M1-4 12 + F1-2 8
    expect(json.new_total).toBe(31)     // captain M2's 5 is now doubled
    expect(json.players).toHaveLength(15)
    // The editor's result pitch needs to know who each replacement came on for.
    for (const p of json.players) expect(p).toHaveProperty("subbed_out_player_id")
    expect(mockSupabase.rpcCalls).toHaveLength(0)
  })
})

describe("POST /api/admin/correct-lineup — save", () => {
  it("needs a reason of at least 5 characters", async () => {
    db()
    expect((await call({ ...body, expected_total: 26 })).status).toBe(400)
    expect((await call({ ...body, expected_total: 26, reason: "hi" })).status).toBe(400)
    expect(mockSupabase.rpcCalls).toHaveLength(0)
  })

  it("needs the total the admin previewed", async () => {
    db()
    expect((await call({ ...body, reason: "Missed deadline" })).status).toBe(400)
  })

  it("applies the correction through the RPC with the computed rows and who did it", async () => {
    db({ rpc: { data: { old_total: 26, new_total: 31 } } })
    const res = await call({ ...body, expected_total: 26, reason: "  Missed the deadline  " })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, old_total: 26, new_total: 31 })

    expect(mockSupabase.rpcCalls).toHaveLength(1)
    const { name, args } = mockSupabase.rpcCalls[0] as { name: string; args: Record<string, unknown> }
    expect(name).toBe("rpc_correct_gameweek_lineup")
    expect(args).toMatchObject({
      p_gameweek: 9, p_team_id: "team-1", p_expected_total: 26, p_performed_by: "admin-1", p_reason: "Missed the deadline",
    })
    expect(args.p_rows).toHaveLength(15)
  })

  it("maps the RPC's 'score changed since you loaded' guard to 409", async () => {
    db({ rpc: { error: { message: "The recorded score changed since this page loaded (now 30, expected 26)." } } })
    const res = await call({ ...body, expected_total: 26, reason: "Missed deadline" })
    expect(res.status).toBe(409)
  })

  it("maps other RPC failures to 400", async () => {
    db({ rpc: { error: { message: "The corrected lineup must cover exactly the 15 players recorded." } } })
    const res = await call({ ...body, expected_total: 26, reason: "Missed deadline" })
    expect(res.status).toBe(400)
  })
})
