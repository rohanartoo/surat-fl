import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { getProfile, canActAsAuctionMaster } from "@/lib/roles"
import { getTeamGameweekPerformance } from "@/lib/scoring"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { CorrectionPicker } from "@/components/corrections/CorrectionPicker"
import { LineupCorrectionEditor, type EditorPlayer } from "@/components/corrections/LineupCorrectionEditor"

interface PageProps {
  searchParams: Promise<{ gw?: string; team?: string }>
}

type CorrectionLogRow = {
  id: string
  gameweek: number
  reason: string
  total_before: number
  total_after: number
  created_at: string
  team: { display_name: string } | null
  performer: { display_name: string } | null
}

export default async function CorrectionsPage({ searchParams }: PageProps) {
  const profile = await getProfile()
  if (!profile || !(await canActAsAuctionMaster())) redirect("/dashboard")

  const { gw: gwParam, team: teamParam } = await searchParams
  const supabase = await createClient()

  const [{ data: statusRows }, { data: teamsData }, { data: logData }] = await Promise.all([
    supabase.from("gameweek_scoring_status").select("gameweek").order("gameweek", { ascending: false }),
    supabase.from("teams").select("id, display_name").order("display_name"),
    supabase
      .from("gameweek_corrections")
      .select("id, gameweek, reason, total_before, total_after, created_at, team:teams(display_name), performer:profiles!gameweek_corrections_performed_by_fkey(display_name)")
      .order("created_at", { ascending: false })
      .limit(25),
  ])

  const gameweeks = ((statusRows ?? []) as { gameweek: number }[]).map(r => r.gameweek)
  const teams = (teamsData ?? []) as { id: string; display_name: string }[]
  const log = (logData ?? []) as unknown as CorrectionLogRow[]

  // Only a finalized gameweek can be corrected: an unfinalized one is still
  // rebuilt from live squads by the scoring sync, so an edit here would vanish.
  const selectedGw = gwParam && gameweeks.includes(Number(gwParam)) ? Number(gwParam) : null
  const selectedTeam = teamParam && teams.some(t => t.id === teamParam) ? teamParam : null

  let editor: React.ReactNode = null
  if (selectedGw !== null && selectedTeam !== null) {
    const team = teams.find(t => t.id === selectedTeam)!
    const performance = await getTeamGameweekPerformance(selectedTeam, selectedGw, supabase)
    const all = [...performance.starting, ...performance.bench]

    if (all.length === 0) {
      editor = (
        <Card className="border-border/60 border-dashed">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {team.display_name} has no recorded lineup for Gameweek {selectedGw}.
          </CardContent>
        </Card>
      )
    } else {
      const players: EditorPlayer[] = all.map(p => ({
        player_id: p.player_id,
        web_name: p.web_name,
        position: p.position,
        minutes: p.stat_breakdown?.minutes ?? null,
        raw_points: p.stat_breakdown?.total_points ?? p.points,
        slot_type: p.slot_type,
        bench_order: p.bench_order,
        is_captain: p.is_captain,
      }))
      // Remount when the recorded data changes (e.g. after a save refreshes the
      // page) so the editor starts from the corrected lineup, not stale state.
      const dataKey = `${selectedGw}:${selectedTeam}:` + all
        .map(p => `${p.player_id}${p.slot_type[0]}${p.bench_order ?? ""}${p.counted ? 1 : 0}${p.is_captain ? "c" : ""}${p.points}`)
        .join(",")
      editor = (
        <LineupCorrectionEditor
          dataKey={dataKey}
          gameweek={selectedGw}
          teamId={selectedTeam}
          teamName={team.display_name}
          players={players}
          penalty={performance.points_penalty}
        />
      )
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Lineup Corrections</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Fix a team&apos;s lineup or captain for a gameweek that has already finished scoring. Totals and the league
          table update straight away, and every correction is logged. For a gameweek still in progress, change the
          squad itself instead — the next sync rebuilds it.
        </p>
      </div>

      {gameweeks.length === 0 ? (
        <Card className="border-border/60 border-dashed">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No gameweek has finished scoring yet, so there is nothing to correct.
          </CardContent>
        </Card>
      ) : (
        <CorrectionPicker gameweeks={gameweeks} teams={teams} selectedGw={selectedGw} selectedTeam={selectedTeam} />
      )}

      {editor}

      <Card className="border-border/60">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Corrections log</CardTitle>
            <Badge variant="secondary" className="font-mono text-xs">{log.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {log.length === 0 ? (
            <p className="text-sm text-muted-foreground italic px-4 py-6 text-center">No corrections yet.</p>
          ) : (
            <div className="divide-y divide-border/30">
              {log.map(c => (
                <div key={c.id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-sm">
                      <span className="font-medium">{c.team?.display_name ?? "Unknown team"}</span>
                      <span className="text-muted-foreground"> · GW {c.gameweek}</span>
                    </p>
                    <p className="font-mono text-sm">
                      {c.total_before} → {c.total_after}
                      <span className="text-muted-foreground text-xs">
                        {" "}({c.total_after - c.total_before >= 0 ? "+" : ""}{c.total_after - c.total_before})
                      </span>
                    </p>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {c.reason} — {c.performer?.display_name ?? "unknown"},{" "}
                    {new Date(c.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
