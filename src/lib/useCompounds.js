import { useMemo } from 'react'
import useStore, { todayStr } from '../store/useStore'
import { doseTimeline, runsFor } from './tenure'
import { displayName } from './naming'
import { cycleEvents } from './due'
import { addDaysStr } from './schedule'
import { pauseEnd } from './pauses'

/**
 * A compound's own pauses as off periods: a stop where it began and a restart
 * the day after it ended, so effects compare it as off and overlays mark it.
 */
export function pauseEvents(peptide, pauses = [], todayStr) {
  const out = []
  for (const x of pauses) {
    if (!x.peptideIds?.includes(peptide.id) || x.startedOn > todayStr) continue
    out.push({ id: `pause-off-${peptide.id}-${x.startedOn}`, date: x.startedOn, kind: 'stop', label: 'Paused', estimated: false })
    const end = pauseEnd(x)
    if (end && end < todayStr) out.push({ id: `pause-on-${peptide.id}-${end}`, date: addDaysStr(end, 1), kind: 'restart', label: 'Restarted', estimated: false })
  }
  return out
}

/** One restart (or stop) per compound per day, whichever record it came from. */
export function oncePerDay(points) {
  const seen = new Set()
  return points.filter((pt) => {
    if (pt.kind !== 'restart' && pt.kind !== 'stop') return true
    const k = `${pt.kind}|${pt.date}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Compounds with their dose timeline points and runs, the shape the engines take. */
export function useCompounds() {
  const peptides = useStore((s) => s.peptides)
  const doseEvents = useStore((s) => s.doseEvents)
  const runs = useStore((s) => s.runs)
  const pauses = useStore((s) => s.pauses)
  const t = todayStr()
  return useMemo(() => peptides.filter((p) => !p.archived).map((p) => ({
    id: p.id,
    name: displayName(p),
    libraryId: p.libraryId || null,
    frequency: p.frequency || null,
    route: p.route || 'SubQ',
    affectsRecoveryBaseline: p.affectsRecoveryBaseline,
    trackEffects: p.trackEffects,
    // A cycle going off is a stop and coming back on is a restart, so the
    // effects engine compares the on stretches with the rests either side.
    // A pause of this compound alone counts the same way, and a restart shows once.
    points: oncePerDay([...doseTimeline(p, { doseEvents, runs, todayStr: t }).points, ...cycleEvents(p, t), ...pauseEvents(p, pauses, t)]
      .sort((a, b) => a.date.localeCompare(b.date))),
    runs: runsFor(p, runs),
  })), [peptides, doseEvents, runs, pauses, t])
}
