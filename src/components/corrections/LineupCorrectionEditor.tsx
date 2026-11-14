"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, rectSortingStrategy } from "@dnd-kit/sortable"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Pitch, groupByPosition } from "@/components/team/Pitch"
import { EmptySlot } from "@/components/team/SquadManager"
import { CorrectionCard, CorrectionCardOverlay, ResultCard, type CardOutcome } from "./CorrectionCard"
import { buildResultLineup } from "@/lib/result-lineup"
import { eligibleSwapPartners, swapPlayers, moveToStarting, type EditableLineup } from "@/lib/lineup-edit"
import { validateFormation } from "@/lib/auction-engine"
import { cn } from "@/lib/utils"
import { SQUAD_RULES } from "@/types"
import type { Position } from "@/types"

export interface EditorPlayer {
  player_id: number
  web_name: string
  position: Position
  minutes: number | null
  /** FPL's raw (un-doubled) points for the week. */
  raw_points: number
  slot_type: "starting" | "bench"
  bench_order: number | null
  is_captain: boolean
}

interface Preview {
  current_total: number
  new_total: number
  notes: string[]
  players: (CardOutcome & { player_id: number })[]
}

/** A dry-run result is only valid for the exact draft it was computed for. */
type PreviewState = { key: string; preview?: Preview; error?: string }

async function post(body: object, signal?: AbortSignal) {
  const res = await fetch("/api/admin/correct-lineup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.")
  return data
}

/**
 * Edits one team's lineup for a finalized gameweek on a pitch, the same way
 * Team Selection does: tap a player, tap a green partner to swap (or drag), and
 * use the ⋮ menu for captain and vice-captain. Unlike Team Selection nothing is
 * saved per swap — the draft stays local, the server's dry run previews it (the
 * same auto-sub and captain code that will be written), and one confirmed save
 * logs the whole correction.
 */
interface EditorProps {
  gameweek: number
  teamId: string
  teamName: string
  players: EditorPlayer[]
  /** Drop-quota penalty already applied that week — shown, never edited here. */
  penalty: number | null
}

type SavedSummary = { old_total: number; new_total: number }

/**
 * The page re-renders with the corrected data after a save, and `dataKey`
 * changes with it so the editor starts again from the new recorded lineup. That
 * remount would also wipe the "Saved" confirmation, so the confirmation lives
 * here, in the part that survives it. It is tied to the team and gameweek it
 * was made for, so it never shows against a different team.
 */
export function LineupCorrectionEditor({ dataKey, ...props }: EditorProps & { dataKey: string }) {
  const [saved, setSaved] = useState<(SavedSummary & { identity: string }) | null>(null)
  const identity = `${props.gameweek}:${props.teamId}`
  return (
    <EditorBody
      key={dataKey}
      {...props}
      saved={saved && saved.identity === identity ? saved : null}
      onSaved={s => setSaved(s ? { ...s, identity } : null)}
    />
  )
}

function EditorBody({
  gameweek,
  teamId,
  teamName,
  players,
  penalty,
  saved,
  onSaved,
}: EditorProps & { saved: SavedSummary | null; onSaved: (s: SavedSummary | null) => void }) {
  const router = useRouter()

  const byId = useMemo(() => new Map(players.map(p => [p.player_id, p])), [players])
  // Stable within-row ordering, so swapping never reshuffles the pitch.
  const order = useMemo(() => new Map(players.map((p, i) => [p.player_id, i])), [players])
  const positionOf = (id: number) => byId.get(id)!.position

  const initial = useMemo(() => {
    const bench = players
      .filter(p => p.slot_type === "bench")
      .sort((a, b) => (a.bench_order ?? 99) - (b.bench_order ?? 99))
      .map(p => p.player_id)
    return {
      lineup: { starting: players.filter(p => p.slot_type === "starting").map(p => p.player_id), bench } as EditableLineup,
      captain: players.find(p => p.is_captain)?.player_id ?? null,
    }
  }, [players])

  const [lineup, setLineup] = useState<EditableLineup>(initial.lineup)
  const [captain, setCaptain] = useState<number | null>(initial.captain)
  const [vice, setVice] = useState<number | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [activeId, setActiveId] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [previewState, setPreviewState] = useState<PreviewState | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Same sensors as Team Selection: a mouse drag needs a small movement, touch
  // needs a press-and-hold (so a swipe still scrolls), and tapping is the
  // primary way to swap on a phone.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const draftKey = useMemo(
    () => JSON.stringify([lineup.starting, lineup.bench, captain, vice]),
    [lineup, captain, vice],
  )

  // Local checks first, so the server isn't asked to preview an obviously
  // invalid lineup. The server re-validates everything regardless.
  const localError = useMemo(() => {
    const formation = validateFormation(lineup.starting.map(id => ({ position: byId.get(id)!.position })))
    if (formation) return formation
    if (captain === null) return "Pick a captain — tap ⋮ on a starter and choose Make Captain."
    return null
  }, [lineup, captain, byId])

  const dirty =
    captain !== initial.captain ||
    vice !== null ||
    [...lineup.starting].sort((a, b) => a - b).join() !== [...initial.lineup.starting].sort((a, b) => a - b).join() ||
    lineup.bench.join() !== initial.lineup.bench.join()

  // Debounced server dry run. The result is stamped with the draft it belongs
  // to, so a slow response for an older lineup can never be shown for a newer one.
  useEffect(() => {
    if (localError || captain === null) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = await post({
          gameweek, team_id: teamId, starting: lineup.starting, bench: lineup.bench,
          captain_id: captain, vice_captain_id: vice, dry_run: true,
        }, controller.signal)
        setPreviewState({ key: draftKey, preview: data })
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") return
        setPreviewState({ key: draftKey, error: e instanceof Error ? e.message : "Preview failed." })
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [draftKey, localError, captain, vice, lineup, gameweek, teamId])

  const live = previewState && previewState.key === draftKey ? previewState : null
  const preview = live?.preview ?? null
  const previewError = live?.error ?? null
  const outcomes = useMemo(() => new Map((preview?.players ?? []).map(p => [p.player_id, p])), [preview])

  const eligible = useMemo(
    () => (selectedId === null ? new Set<number>() : eligibleSwapPartners(lineup, positionOf, selectedId)),
    // positionOf only reads byId, which is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lineup, selectedId],
  )
  const emptyStartEligible = selectedId !== null && lineup.bench.includes(selectedId)

  function commit(next: EditableLineup) {
    setLineup(next)
    onSaved(null)
    setSaveError(null)
    setConfirming(false)
    setNotice(null)
    // An armband that leaves the XI has to be re-picked.
    if (captain !== null && !next.starting.includes(captain)) setCaptain(null)
    if (vice !== null && !next.starting.includes(vice)) setVice(null)
  }

  function handleSelect(id: number) {
    if (saving) return
    setNotice(null)
    if (selectedId === id) { setSelectedId(null); return }
    if (selectedId !== null && eligible.has(id)) {
      commit(swapPlayers(lineup, selectedId, id))
      setSelectedId(null)
      return
    }
    setSelectedId(id)
  }

  function handleSelectEmpty() {
    if (selectedId === null || !emptyStartEligible) return
    commit(moveToStarting(lineup, selectedId))
    setSelectedId(null)
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveId(Number(event.active.id))
    setSelectedId(null)
    setNotice(null)
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null)
    const { active, over } = event
    if (!over || active.id === over.id) return
    const dragged = Number(active.id)

    if (String(over.id).startsWith("empty-start-")) {
      commit(moveToStarting(lineup, dragged))
      return
    }
    const target = Number(over.id)
    if (!Number.isFinite(target)) return
    // Reordering within the XI isn't a lineup change.
    if (lineup.starting.includes(dragged) && lineup.starting.includes(target)) return
    if (!eligibleSwapPartners(lineup, positionOf, dragged).has(target)) {
      setNotice("That swap would leave an illegal formation.")
      return
    }
    commit(swapPlayers(lineup, dragged, target))
  }

  function setCaptainTo(id: number) {
    setCaptain(id)
    if (vice === id) setVice(null)
    onSaved(null); setSaveError(null); setConfirming(false)
  }

  function setViceTo(id: number) {
    setVice(id)
    if (captain === id) setCaptain(null)
    onSaved(null); setSaveError(null); setConfirming(false)
  }

  function reset() {
    setLineup(initial.lineup)
    setCaptain(initial.captain)
    setVice(null)
    setSelectedId(null)
    setNotice(null)
    onSaved(null); setSaveError(null); setConfirming(false)
  }

  const delta = preview ? preview.new_total - preview.current_total : 0
  const canSave = !localError && !previewError && preview !== null && dirty && reason.trim().length >= 5 && !saving

  async function save() {
    if (!preview || captain === null) return
    setSaving(true)
    setSaveError(null)
    try {
      const data = await post({
        gameweek, team_id: teamId, starting: lineup.starting, bench: lineup.bench,
        captain_id: captain, vice_captain_id: vice,
        expected_total: preview.current_total, reason: reason.trim(),
      })
      onSaved({ old_total: data.old_total, new_total: data.new_total })
      setConfirming(false)
      setReason("")
      router.refresh()
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Could not save the correction.")
      setConfirming(false)
    } finally {
      setSaving(false)
    }
  }

  const designation = (id: number): "C" | "VC" | null => (captain === id ? "C" : vice === id ? "VC" : null)

  function card(id: number, isStarter: boolean, benchNumber?: number) {
    const p = byId.get(id)!
    return (
      <CorrectionCard
        key={id}
        player={p}
        benchNumber={benchNumber}
        isStarter={isStarter}
        designation={designation(id)}
        canEdit={!saving}
        isSelected={selectedId === id}
        isEligible={eligible.has(id)}
        dimmed={selectedId !== null && id !== selectedId && !eligible.has(id)}
        onSelect={() => handleSelect(id)}
        onSetCaptain={setCaptainTo}
        onSetVice={setViceTo}
      />
    )
  }

  const startingRows = groupByPosition(
    lineup.starting.map(id => byId.get(id)!),
    p => p.position,
    order,
    p => p.player_id,
  )
  const result = useMemo(
    () => (preview ? buildResultLineup(lineup.starting, lineup.bench, outcomes) : null),
    [preview, lineup, outcomes],
  )
  const resultRows = result
    ? groupByPosition(result.xi.map(id => byId.get(id)!), p => p.position, order, p => p.player_id)
    : null
  function resultCard(id: number, isStarter: boolean, benchNumber?: number) {
    const p = byId.get(id)!
    const outcome = outcomes.get(id)!
    const outId = result?.cameOnFor.get(id)
    return (
      <ResultCard
        key={id}
        player={p}
        outcome={outcome}
        isStarter={isStarter}
        benchNumber={benchNumber}
        cameOnFor={outId !== undefined ? byId.get(outId)?.web_name : undefined}
        subbedOff={!isStarter && lineup.starting.includes(id)}
      />
    )
  }
  const emptyStartSlots = Math.max(0, SQUAD_RULES.starting - lineup.starting.length)
  const activePlayer = activeId !== null ? byId.get(activeId) ?? null : null

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{teamName} — Gameweek {gameweek}</CardTitle>
        <p className="text-xs text-muted-foreground">
          Set the lineup the team <em>should</em> have submitted. Auto-subs and the captain double are re-applied
          with the normal scoring rules, using each player&apos;s recorded minutes and points.
        </p>
      </CardHeader>

      <CardContent className="space-y-4 px-1 pb-4 sm:px-6">
        {/* Result */}
        <div className="mx-2 sm:mx-0 rounded-md bg-secondary/50 px-4 py-3">
          {localError ? (
            <p className="text-sm text-destructive">{localError}</p>
          ) : previewError ? (
            <p className="text-sm text-destructive">{previewError}</p>
          ) : preview ? (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm text-muted-foreground">Player points</span>
              <span className="font-mono text-lg font-semibold">{preview.current_total}</span>
              <span className="text-muted-foreground">→</span>
              <span className="font-mono text-lg font-semibold">{preview.new_total}</span>
              <span className={cn(
                "font-mono text-sm",
                delta > 0 && "text-emerald-500", delta < 0 && "text-destructive", delta === 0 && "text-muted-foreground",
              )}>
                ({delta > 0 ? "+" : ""}{delta})
              </span>
              {penalty !== null && penalty !== 0 && (
                <span className="text-xs text-muted-foreground">
                  · the team&apos;s {penalty} drop-quota penalty that week is separate and unchanged
                </span>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Calculating…</p>
          )}
        </div>

        <div className="space-y-3 px-3 sm:px-0">
            <div className="space-y-1.5 text-xs text-muted-foreground">
              <p>
                <strong className="text-foreground">Tap a player</strong>, then tap someone highlighted green to swap
                them — or drag one card onto another. Use <strong className="text-foreground">⋮</strong> on a starter to
                make them captain or vice-captain.
              </p>
              <p>
                The left pitch is the lineup the team picked — it&apos;s the one you edit. The right pitch is what
                scored after auto-subs: a bench player who comes on takes the place of the starter who played no
                minutes (↑), and that starter moves to the bench (↓). The vice-captain only matters if the captain
                didn&apos;t play.
              </p>
            </div>

            {notice && <p className="text-sm text-amber-500 bg-amber-500/10 px-3 py-2 rounded-md">{notice}</p>}

        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 items-start">
          {/* Editable pitch: what the team picked */}
          <div className="min-w-0">
          <h3 className="mb-1 px-3 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground sm:px-0">Team&apos;s picks <span className="font-normal normal-case tracking-normal">— edit here</span></h3>
          <DndContext
            // Explicit, stable id — see SquadManager for why dnd-kit needs one.
            id="lineup-correction"
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={[...lineup.starting, ...lineup.bench]} strategy={rectSortingStrategy}>
              <Pitch
                rows={[
                  ...startingRows.map(row => row.map(p => card(p.player_id, true))),
                  // An XI that was short on the night has no known position for
                  // its empty slots, so they sit in a row under the forwards.
                  Array.from({ length: emptyStartSlots }).map((_, i) => (
                    <EmptySlot
                      key={`empty-start-${i}`}
                      id={`empty-start-${i}`}
                      label="Empty starting slot"
                      isEligible={emptyStartEligible}
                      dimmed={selectedId !== null && !emptyStartEligible}
                      onSelect={handleSelectEmpty}
                    />
                  )),
                ]}
                bench={lineup.bench.map((id, i) => card(id, false, i + 1))}
              />
            </SortableContext>
            <DragOverlay>
              {activePlayer && (
                <CorrectionCardOverlay
                  player={activePlayer}
                  benchNumber={lineup.bench.includes(activePlayer.player_id) ? lineup.bench.indexOf(activePlayer.player_id) + 1 : undefined}
                />
              )}
            </DragOverlay>
          </DndContext>
          </div>

          {/* Read-only pitch: what scored, after auto-subs */}
          <div className="min-w-0">
            <h3 className="mb-1 px-3 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground sm:px-0">Result after auto-subs <span className="font-normal normal-case tracking-normal">— what scores</span></h3>
            {result && resultRows ? (
              <Pitch
                rows={resultRows.map(row => row.map(p => resultCard(p.player_id, true)))}
                bench={result.bench.map((id, i) => resultCard(id, false, i + 1))}
                footer={preview && preview.notes.length > 0 && (
                  <div className="mt-2 rounded-[calc(var(--radius)-2px)] border border-border/60 px-3 py-2.5 space-y-1">
                    <p className="mb-1.5 text-center text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      Auto-subs &amp; captaincy
                    </p>
                    {preview.notes.map(n => (
                      <p key={n} className="text-xs text-muted-foreground">
                        <span className={cn("mr-1 font-bold", n.includes("comes on") ? "text-emerald-500" : "text-amber-500")}>
                          {n.includes("comes on") ? "↑" : "!"}
                        </span>
                        {n}
                      </p>
                    ))}
                  </div>
                )}
              />
            ) : (
              <div className="mx-2 flex min-h-96 items-center justify-center rounded-md border border-dashed border-border/60 px-4 text-center text-sm text-muted-foreground sm:mx-0">
                {localError ?? previewError ?? "Calculating…"}
              </div>
            )}
          </div>
        </div>

        {/* Controls */}
        <div className="space-y-4 px-3 sm:px-0">
            <Button size="sm" variant="outline" onClick={reset} disabled={!dirty || saving}>
              Reset to recorded lineup
            </Button>

            <div className="space-y-3 border-t border-border/40 pt-4">
              <div className="space-y-1.5">
                <label htmlFor="correction-reason" className="text-xs font-medium">
                  Reason <span className="text-muted-foreground font-normal">(saved in the corrections log)</span>
                </label>
                <Input
                  id="correction-reason"
                  placeholder="e.g. Couldn't save lineup before the GW9 deadline"
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  className="h-9 text-sm"
                  maxLength={300}
                />
              </div>

              {saved && (
                <p className="text-sm text-emerald-500 bg-emerald-500/10 px-3 py-2 rounded-md">
                  Saved. {teamName}&apos;s Gameweek {gameweek} player points went from {saved.old_total} to {saved.new_total}.
                </p>
              )}
              {saveError && (
                <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-md">{saveError}</p>
              )}

              {confirming && preview ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3 space-y-3">
                  <p className="text-sm">
                    Correct <strong>{teamName}</strong>&apos;s Gameweek {gameweek}: {preview.current_total} → {preview.new_total} player points.
                    This changes the league table and is recorded in the corrections log.
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={save} disabled={saving}>
                      {saving ? "Saving…" : "Confirm correction"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirming(false)} disabled={saving}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" onClick={() => { setSaveError(null); setConfirming(true) }} disabled={!canSave}>
                  Review &amp; save correction
                </Button>
              )}
              {!dirty && !saved && (
                <p className="text-xs text-muted-foreground">Change the lineup or captain to enable saving.</p>
              )}
            </div>
        </div>
      </CardContent>
    </Card>
  )
}
