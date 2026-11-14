"use client"

import { useRouter } from "next/navigation"
import { useTransition } from "react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/**
 * Chooses which finalized gameweek and team to correct. Both live in the URL
 * (?gw=&team=) so the server component loads the right squad and a correction
 * is a shareable link.
 */
export function CorrectionPicker({
  gameweeks,
  teams,
  selectedGw,
  selectedTeam,
}: {
  gameweeks: number[]
  teams: { id: string; display_name: string }[]
  selectedGw: number | null
  selectedTeam: string | null
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  function go(gw: number | null, team: string | null) {
    const params = new URLSearchParams()
    if (gw !== null) params.set("gw", String(gw))
    if (team) params.set("team", team)
    startTransition(() => router.push(`/corrections?${params.toString()}`))
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <Select
        value={selectedGw !== null ? String(selectedGw) : undefined}
        onValueChange={v => go(Number(v), selectedTeam)}
        disabled={isPending}
      >
        <SelectTrigger className="h-9 w-full sm:w-[180px] text-sm">
          <SelectValue placeholder="Gameweek" />
        </SelectTrigger>
        <SelectContent>
          {gameweeks.map(gw => (
            <SelectItem key={gw} value={String(gw)} className="text-sm">Gameweek {gw}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={selectedTeam ?? undefined}
        onValueChange={v => go(selectedGw, v)}
        disabled={isPending}
      >
        <SelectTrigger className="h-9 w-full sm:w-[240px] text-sm">
          <SelectValue placeholder="Team" />
        </SelectTrigger>
        <SelectContent>
          {teams.map(t => (
            <SelectItem key={t.id} value={t.id} className="text-sm">{t.display_name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
