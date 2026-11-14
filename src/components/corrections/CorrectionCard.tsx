"use client"

import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { MoreVertical } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PitchSlot } from "@/components/team/Pitch"
import { cn } from "@/lib/utils"
import type { Position } from "@/types"

export interface CardPlayer {
  player_id: number
  web_name: string
  position: Position
  /** Minutes played that gameweek; null when FPL had no data for the player. */
  minutes: number | null
  /** FPL's raw (un-doubled) points. */
  raw_points: number
}

/** What the server's dry run says would happen to this player under the draft lineup. */
export interface CardOutcome {
  counted: boolean
  was_subbed_in: boolean
  /** The EFFECTIVE captain — after the vice-captain fallback — who gets the double. */
  is_captain: boolean
  points: number
  /** For a replacement: the starter they came on for. */
  subbed_out_player_id: number | null
}

interface Props {
  player: CardPlayer
  /** Sub priority 1–4, bench cards only. */
  benchNumber?: number
  isStarter: boolean
  /** The designation chosen in the editor (not necessarily who ends up doubled). */
  designation: "C" | "VC" | null
  canEdit: boolean
  isSelected: boolean
  isEligible: boolean
  dimmed: boolean
  onSelect: () => void
  onSetCaptain: (playerId: number) => void
  onSetVice: (playerId: number) => void
}

/**
 * One player on the correction pitch. Presented the way the scored pitch shows
 * a finished gameweek (players stay where the team placed them; subs are
 * annotated, not moved), and interacts the way Team Selection does: tap to
 * select, tap a green partner to swap, or drag onto another card.
 */
export function CorrectionCard({
  player, benchNumber, isStarter, designation, canEdit,
  isSelected, isEligible, dimmed, onSelect, onSetCaptain, onSetVice,
}: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: player.player_id,
    disabled: !canEdit,
  })

  return (
    <PitchSlot
      outerRef={setNodeRef}
      outerStyle={{ transform: CSS.Transform.toString(transform), transition }}
      position={player.position}
      name={player.web_name}
      subtitle={player.minutes === null ? "—" : `${player.minutes}'`}
      value={player.raw_points}
      benchNumber={benchNumber}
      title={player.minutes === null ? "No stats recorded for this player" : undefined}
      onClick={canEdit ? onSelect : undefined}
      handleProps={canEdit ? { ...attributes, ...listeners } : undefined}
      outerClassName={cn(isDragging && "opacity-40", dimmed && "opacity-40")}
      className={cn(
        isSelected && "!border-primary ring-1 ring-primary/60",
        isEligible && "!border-emerald-500 ring-1 ring-emerald-500/60",
        canEdit && "touch-manipulation select-none",
      )}
      marker={
        designation === "C" ? (
          <span className="text-[9px] font-bold uppercase leading-none text-amber-500">C</span>
        ) : designation === "VC" ? (
          <span className="text-[9px] font-bold uppercase leading-none text-muted-foreground">VC</span>
        ) : undefined
      }
      // Outside the card element so the menu trigger never inherits the drag
      // listeners — otherwise opening it would start a drag.
      actions={canEdit && isStarter ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Actions for ${player.web_name}`}
              onClick={e => e.stopPropagation()}
              onPointerDown={e => e.stopPropagation()}
              onTouchStart={e => e.stopPropagation()}
              className="group absolute right-0 top-0 z-[2] flex h-8 w-8 items-start justify-end p-1 touch-manipulation"
            >
              <span className="flex h-4 w-4 items-center justify-center rounded-full border border-border bg-card text-muted-foreground group-hover:text-foreground group-focus-visible:ring-1 group-focus-visible:ring-ring">
                <MoreVertical className="h-2.5 w-2.5" />
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={e => e.stopPropagation()}>
            {designation !== "C" && (
              <DropdownMenuItem onClick={() => onSetCaptain(player.player_id)}>Make Captain</DropdownMenuItem>
            )}
            {designation !== "VC" && (
              <DropdownMenuItem onClick={() => onSetVice(player.player_id)}>Make Vice-Captain</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : undefined}
    />
  )
}

/** Non-draggable copy rendered inside DragOverlay. */
export function CorrectionCardOverlay({ player, benchNumber }: Pick<Props, "player" | "benchNumber">) {
  return (
    <PitchSlot
      position={player.position}
      name={player.web_name}
      subtitle={player.minutes === null ? "—" : `${player.minutes}'`}
      value={player.raw_points}
      benchNumber={benchNumber}
      className="rotate-1 scale-[1.04] border-primary/40 shadow-2xl"
    />
  )
}

interface ResultProps {
  player: CardPlayer
  outcome: CardOutcome
  benchNumber?: number
  /** The starter this player came on for, if they are a replacement. */
  cameOnFor?: string
  isStarter: boolean
  /** A picked starter who didn't count (played no minutes and was replaced). */
  subbedOff: boolean
}

/**
 * One player on the read-only "Result after auto-subs" pitch. Shows what the
 * scorer will count: replacements sit in the XI tagged with who they came on
 * for, and subbed-out starters sit on the bench.
 */
export function ResultCard({ player, outcome, benchNumber, cameOnFor, isStarter, subbedOff }: ResultProps) {
  const cameOn = !!cameOnFor
  const blanked = isStarter && !cameOn && (player.minutes ?? 0) === 0
  return (
    <PitchSlot
      position={player.position}
      name={player.web_name}
      subtitle={cameOn ? `for ${cameOnFor}` : player.minutes === null ? "—" : `${player.minutes}'`}
      value={outcome.points}
      benchNumber={benchNumber}
      title={cameOn ? `Came on for ${cameOnFor}` : undefined}
      className={cn(
        outcome.is_captain && "bg-amber-500/10",
        cameOn && "!border-emerald-500 ring-1 ring-emerald-500/50",
        blanked && "!border-amber-500 ring-1 ring-amber-500/50",
      )}
      marker={(() => {
        const bits = [
          outcome.is_captain && (
            <span key="c" className="text-[9px] font-bold uppercase leading-none text-amber-500">C ×2</span>
          ),
          cameOn && <span key="i" title="Came on" className="text-[10px] font-bold leading-none text-emerald-500">↑</span>,
          subbedOff && <span key="o" title="Subbed off" className="text-[10px] font-bold leading-none text-rose-500">↓</span>,
          blanked && <span key="b" title="Blanked — no substitute could come on" className="text-[10px] font-extrabold leading-none text-amber-500">!</span>,
        ].filter(Boolean)
        return bits.length ? <>{bits}</> : undefined
      })()}
      outerClassName={cn(!isStarter && !subbedOff && "opacity-60", subbedOff && "opacity-50")}
    />
  )
}
