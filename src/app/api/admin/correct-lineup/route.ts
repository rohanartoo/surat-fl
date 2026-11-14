import { NextRequest, NextResponse } from "next/server"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { requireRole, getProfile } from "@/lib/roles"
import { buildCorrection, type RecordedRow } from "@/lib/gameweek-correction"
import type { GameweekStatBreakdown, Position } from "@/types"

function createClient() {
  return createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

function err(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status })
}

const isIdList = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every(n => Number.isInteger(n))

type PlayerJoin = { web_name: string; position: Position }

/**
 * POST /api/admin/correct-lineup — admin / auction master only.
 *
 * Corrects one team's lineup for a gameweek that has already been FINALIZED:
 * moves players between the XI and bench, sets bench order, and sets the
 * captain / vice-captain, then re-scores the week with the live auto-sub and
 * captain rules (buildCorrection). A finalized gameweek is never rebuilt by the
 * sync, which is why this exists instead of editing the live squad.
 *
 * Body: { gameweek, team_id, starting: number[], bench: number[],
 *         captain_id, vice_captain_id?: number | null,
 *         dry_run?: boolean, expected_total?: number, reason?: string }
 *
 * dry_run: true  → returns the preview, writes nothing.
 * otherwise      → needs `reason` and `expected_total` (the current total the
 *                  admin saw), then applies it via rpc_correct_gameweek_lineup.
 */
export async function POST(request: NextRequest) {
  try {
    await requireRole("auction_master")
  } catch (e) {
    return err(e instanceof Error ? e.message : "Forbidden.", 403)
  }

  const body = await request.json().catch(() => null)
  if (!body) return err("Invalid request body.")
  const { gameweek, team_id, starting, bench, captain_id, vice_captain_id = null, dry_run, expected_total, reason } = body

  if (!Number.isInteger(gameweek) || gameweek < 1 || gameweek > 38) return err("gameweek must be 1–38.")
  if (typeof team_id !== "string" || !team_id) return err("team_id required.")
  if (!isIdList(starting) || !isIdList(bench)) return err("starting and bench must be lists of player ids.")
  if (!Number.isInteger(captain_id)) return err("captain_id required.")
  if (vice_captain_id !== null && !Number.isInteger(vice_captain_id)) return err("vice_captain_id must be a player id or null.")

  const supabase = createClient()

  // Only a finalized gameweek can be corrected here. An unfinalized one is
  // still rebuilt from live squads by the sync, which would overwrite this.
  // (rpc_correct_gameweek_lineup checks this again — that is the real gate.)
  const { data: status, error: statusErr } = await supabase
    .from("gameweek_scoring_status").select("gameweek").eq("gameweek", gameweek).maybeSingle()
  if (statusErr) return err(statusErr.message, 500)
  if (!status) {
    return err(`GW ${gameweek} isn't finalized yet — change the live squad instead and the next sync rebuilds it.`, 409)
  }

  const { data: rows, error: rowsErr } = await supabase
    .from("gameweek_points")
    .select("player_id, points, counted, stat_breakdown, is_simulated, player:players!gameweek_points_player_id_fkey(web_name, position)")
    .eq("team_id", team_id)
    .eq("gameweek", gameweek)
    .not("player_id", "is", null)
  if (rowsErr) return err(rowsErr.message, 500)
  if (!rows || rows.length === 0) return err("No recorded lineup for that team and gameweek.", 404)
  if (rows.some((r: { is_simulated: boolean }) => r.is_simulated)) return err("Simulated gameweeks can't be corrected.", 409)

  const recorded: RecordedRow[] = rows.map((r: {
    player_id: number; points: number; counted: boolean
    stat_breakdown: GameweekStatBreakdown | null; player: PlayerJoin | PlayerJoin[]
  }) => {
    const player = Array.isArray(r.player) ? r.player[0] : r.player
    return {
      player_id: r.player_id,
      web_name: player?.web_name ?? `#${r.player_id}`,
      position: player?.position as Position,
      stat_breakdown: r.stat_breakdown,
      points: r.points,
      counted: r.counted,
    }
  })

  const result = buildCorrection(recorded, { starting, bench, captain_id, vice_captain_id })
  if (!result.ok) return err(result.error)

  if (dry_run === true) {
    return NextResponse.json({
      current_total: result.currentTotal,
      new_total: result.newTotal,
      notes: result.notes,
      players: result.rows,
    })
  }

  if (typeof reason !== "string" || reason.trim().length < 5) {
    return err("A reason is required (at least 5 characters) — it goes in the corrections log.")
  }
  if (!Number.isInteger(expected_total)) return err("expected_total required.")

  const profile = await getProfile()
  const { data, error } = await supabase
    .rpc("rpc_correct_gameweek_lineup", {
      p_gameweek: gameweek,
      p_team_id: team_id,
      p_rows: result.rows,
      p_expected_total: expected_total,
      p_performed_by: profile?.id ?? null,
      p_reason: reason.trim(),
    })
    .single<{ old_total: number; new_total: number }>()
  if (error) {
    // The RPC's own guards (not finalized / score changed under you) are
    // conflicts the admin can resolve by reloading; anything else is a bad request.
    const conflict = /not finalized|changed since|Simulated/.test(error.message)
    return err(error.message, conflict ? 409 : 400)
  }

  return NextResponse.json({ success: true, old_total: data.old_total, new_total: data.new_total })
}
