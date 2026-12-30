import { useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { markInteractive } from '../lib/coldStart'
import { HEALTH_BUILD, ReadinessLine, syncHealthNow } from '../health/ui'
import { motion, AnimatePresence, useScroll, useMotionValueEvent } from 'framer-motion'
import { Check, Info, Clock, AlertTriangle, Sun, Moon, ChevronRight, ChevronDown, Syringe, X, ShieldCheck, Layers, Bell, Zap, SkipForward, Undo2, CalendarArrowDown, SlidersHorizontal, Pause, Play, PersonStanding, Plus, Search, Sparkles, FlaskConical, Package, Beaker, History, Flame, Pill } from 'lucide-react'
import useStore, { todayStr } from '../store/useStore'
import { currentRung, stepUpDue, addDaysStr, prettyDate } from '../lib/schedule'
import { slotOf } from '../lib/daily'
import { formatDose, formatUnitsLong, unitsFor, round, isNasal } from '../lib/calc'
import { displayName } from '../lib/naming'
import { tenureFor, milestonesFor } from '../lib/tenure'
import { loadMatrix, loadedMatrix, LIB_TO_COMPOUND } from '../lib/mixMatrix'

// start loading the mix matrix with the screen, so the draw-together groups are there on the first frame
loadMatrix().catch(() => { /* groups stay off */ })
import { planShots, MAX_GROUP_ML } from '../lib/grouping'
import { useStockRows } from '../lib/useStock'
import { stockAlertsFor } from '../lib/vials'
import { backupNudge, countEntries } from '../lib/backup'
import Modal from './ui/Modal'
import CoachTip from './ui/CoachTip'
import CoDrawModal from './CoDrawModal'
import { takenOn, FORM_LABEL, takeVerb } from '../lib/supplements'
import { skippedOn, supplementsSkippedOn, skipFor, SKIP_REASONS, REASON_LABEL } from '../lib/skips'
import { pushedLabel } from '../lib/pushes'
import { isDue, canPushOn } from '../lib/due'
import {
  activePause, pausedDays, reasonWords, scopeWords, pauseEnd, pauseDates,
} from '../lib/pauses'
import CompoundSheet from './CompoundSheet'
import DoseChangeSheet from './DoseChangeSheet'
import PauseSheet, { HeldStepUpSheet } from './PauseSheet'
import { SafetyBanner } from './reaction/ReactionTracker'
import LogOnBody from './reaction/LogOnBody'
import SaunaHomeRow from './sauna/SaunaHomeRow'
import { homeSections } from '../lib/homeLayout'
import { FormIcon } from './SupplementsTab'
import AsNeededRow from './sleep/AsNeededRow'
import { useLogSheet, useNav } from '../lib/nav'
import AsNeededSheet from './sleep/AsNeededSheet'
import { restingList } from '../lib/logAnything'
import { REFERENCE_COMPOUNDS } from '../lib/reference'
import { stockStatus, sortByUrgency } from '../lib/stockView'
import { haptic } from '../lib/feedback'
import { greetingFor } from '../lib/interact'
import { autoSlot, slotAfterSwipe, countdownWords, nextDose, dueLine, supplementsLine, slotDoneAt, protocolStreak, headerDate } from '../lib/today'
import { AmbientGlow, Burst, ContextMenu, PullToRefresh, Press, RollingNumber, SpringRing, SwipeRow, useLongPress, useMotionLevel } from './ui/Interact'

const spring = { type: 'spring', stiffness: 260, damping: 22 }
const CELEBRATED = 'pepito-celebrated'
const celebratedKey = (date, slot) => `${date}|${slot}`
const wasCelebrated = (key) => { try { return (JSON.parse(localStorage.getItem(CELEBRATED) || '[]')).includes(key) } catch { return false } }
const markCelebrated = (key) => { try { const list = JSON.parse(localStorage.getItem(CELEBRATED) || '[]').filter((k) => k >= key.slice(0, 10)); localStorage.setItem(CELEBRATED, JSON.stringify([...list, key].slice(-10))) } catch { /* private mode */ } }

export default function Home({ goTo }) {
  const peptides = useStore((s) => s.peptides)
  const titration = useStore((s) => s.titration)
  const doseLogs = useStore((s) => s.doseLogs)
  const runs = useStore((s) => s.runs)
  const settings = useStore((s) => s.settings)
  const notificationSettings = useStore((s) => s.notificationSettings)
  const sections = homeSections({ health: HEALTH_BUILD, saunaOnHome: useStore((s) => s.saunaSettings?.showOnHome !== false) })
  const updateSettings = useStore((s) => s.updateSettings)
  const pauses = useStore((s) => s.pauses)
  const level = useMotionLevel()

  const t = todayStr()
  // the slot picks itself by the time of day; swiping the dose area switches it
  const [slot, setSlotRaw] = useState(() => autoSlot())
  const setSlot = (s) => { if (s !== slot) { haptic('tick'); setSlotRaw(s) } }
  useEffect(() => { markInteractive() }, [])
  const [selected, setSelected] = useState(() => new Set()) // co-draw selection
  const [coDraw, setCoDraw] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  const [loggedSheet, setLoggedSheet] = useState(null) // the logged row tapped: Undo, Change time, Change dose
  const [cascade, setCascade] = useState(null) // { ids, at } after Log all
  const [suppOpen, setSuppOpen] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)

  const toggleSelect = (id) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  const pushes = useStore((st) => st.pushes)
  const showToast = useStore((st) => st.showToast)

  // what is owed today, pushes applied
  const scheduledToday = useMemo(() => peptides.filter((p) => isDue(p, t, { pushes })), [peptides, pushes, t])
  const slotDue = useMemo(() => scheduledToday.filter((p) => slotOf(p) === slot), [scheduledToday, slot])

  const supplements = useStore((s) => s.supplements)
  const supplementLogs = useStore((s) => s.supplementLogs)
  const toggleSupplementTaken = useStore((s) => s.toggleSupplementTaken)
  const skips = useStore((s) => s.skips)
  const skipSupplement = useStore((s) => s.skipSupplement)
  const skipMany = useStore((s) => s.skipMany)
  const unskipToday = useStore((s) => s.unskipToday)
  const unskip = useStore((s) => s.unskip)
  const skippedIds = useMemo(() => skippedOn(skips, t), [skips, t])
  const skippedSupps = useMemo(() => supplementsSkippedOn(skips, t), [skips, t])
  const [skipping, setSkipping] = useState(null)
  const [sheetId, setSheetId] = useState(null)
  const [dosing, setDosing] = useState(null)
  const [logOnBody, setLogOnBody] = useState(null)
  const [pausing, setPausing] = useState(false)
  const [amountSheet, setAmountSheet] = useState(null)
  const paused = !!activePause(pauses, t)
  const [heldFor, setHeldFor] = useState(null)
  const takenIds = useMemo(() => takenOn(supplementLogs, t), [supplementLogs, t])
  const supp = useMemo(() => supplementsLine(supplements, slot, { takenIds, skippedIds: skippedSupps }), [supplements, slot, takenIds, skippedSupps])
  const takenAmount = (id) => {
    const l = supplementLogs.find((x) => x.supplementId === id && x.date === t)
    if (!l || l.amount == null) return null
    const when = l.takenAt ? new Date(l.takenAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).toLowerCase() : ''
    return `${l.amount} ${l.unit || ''}${when ? ` at ${when}` : ''}`
  }

  const loggedToday = useMemo(() => new Set(doseLogs.filter((l) => l.date === t).map((l) => l.peptideId)), [doseLogs, t])

  const logDose = useStore((st) => st.logDose)
  const logMany = useStore((st) => st.logMany)
  const undoRowLog = useStore((st) => st.undoRowLog)
  const pushDose = useStore((st) => st.pushDose)
  const unpushFrom = useStore((st) => st.unpushFrom)

  const outstandingPeptides = useMemo(() => slotDue.filter((p) => !loggedToday.has(p.id) && !skippedIds.has(p.id)), [slotDue, loggedToday, skippedIds])

  // anything still open from the morning, carried into the evening's list
  const earlierSlot = slot === 'PM' ? 'AM' : null
  const carried = useMemo(() => {
    if (!earlierSlot) return []
    return scheduledToday.filter((p) => slotOf(p) === earlierSlot && !loggedToday.has(p.id) && !skippedIds.has(p.id))
  }, [earlierSlot, scheduledToday, loggedToday, skippedIds])
  const carriedSupps = useMemo(() => (earlierSlot ? supplementsLine(supplements, earlierSlot, { takenIds, skippedIds: skippedSupps }).outstanding : []), [earlierSlot, supplements, takenIds, skippedSupps])

  const due = dueLine(outstandingPeptides.length + supp.outstanding.length, carried.length + carriedSupps.length)
  /** Log all: everything owed now, the morning's leftovers included, one undo for the batch. */
  const logAll = () => {
    const ids = [...carried.map((p) => p.id), ...outstandingPeptides.map((p) => p.id)]
    setCascade({ ids, at: Date.now() })
    logMany(ids, [...carriedSupps.map((x) => x.id), ...supp.outstanding.map((x) => x.id)])
  }

  const selectedPeptides = slotDue.filter((p) => selected.has(p.id) && !loggedToday.has(p.id) && !skippedIds.has(p.id))
  // progress in this slot: skipped items leave the count rather than sitting in it as a shortfall
  const slotPeptideTotal = slotDue.filter((p) => !skippedIds.has(p.id)).length
  const slotDone = slotDue.filter((p) => loggedToday.has(p.id)).length + supp.done
  const slotTotal = slotPeptideTotal + supp.total
  const slotComplete = slotTotal > 0 && slotDone >= slotTotal && outstandingPeptides.length === 0 && supp.outstanding.length === 0
  const firstRun = doseLogs.length === 0

  // the next dose, live, once nothing is due now
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(id) }, [])
  const next = useMemo(() => nextDose({ peptides, pushes, now, times: notificationSettings, outstandingNow: due ? due.count : 0 }), [peptides, pushes, now, notificationSettings, due])

  // ---- celebration: once per slot per day, under a second ----
  const streak = useMemo(() => protocolStreak({ peptides, doseLogs, skips, pushes, today: t }), [peptides, doseLogs, skips, pushes, t])
  const [burst, setBurst] = useState(0)
  const [bigBurst, setBigBurst] = useState(false)
  const wasComplete = useRef(slotComplete)
  useEffect(() => {
    const key = celebratedKey(t, slot)
    if (slotComplete && !wasComplete.current && !wasCelebrated(key)) {
      markCelebrated(key)
      const big = streak >= 7
      setBigBurst(big)
      setBurst(Date.now())
      haptic('complete')
      setDoneOpen(false)
    }
    wasComplete.current = slotComplete
  }, [slotComplete, slot, t, streak])
  // switching slot is not completing it
  useEffect(() => { wasComplete.current = slotComplete; setDoneOpen(false) }, [slot]) // eslint-disable-line react-hooks/exhaustive-deps
  const doneAt = slotComplete ? slotDoneAt({ doseLogs, supplementLogs, peptideIds: slotDue.map((p) => p.id), supplementIds: supp.due.map((x) => x.id), date: t }) : null

  // "back up your data" nudge
  const backupMeta = useStore((s) => s.backupMeta)
  const symptomLogs = useStore((s) => s.symptomLogs)
  const measurements = useStore((s) => s.measurements)
  const photos = useStore((s) => s.photos)
  const dismissBackupNudge = useStore((s) => s.dismissBackupNudge)
  const nudge = useMemo(() => {
    if (!backupMeta) return null
    if (backupMeta.nudgeDismissedAt && Date.now() - new Date(backupMeta.nudgeDismissedAt) < 86400000) return null
    return backupNudge({ lastBackupAt: backupMeta.lastBackupAt, lastBackupEntryCount: backupMeta.lastBackupEntryCount, entryCount: countEntries({ doseLogs, symptomLogs, measurements, photos }) })
  }, [backupMeta, doseLogs, symptomLogs, measurements, photos])

  // ---- draw-together groups: one row each ----
  const [matrix, setMatrix] = useState(() => loadedMatrix())
  const injectable = useMemo(() => slotDue.filter((p) => !isNasal(p)), [slotDue])
  useEffect(() => {
    if (matrix || injectable.length < 2) return
    let alive = true
    loadMatrix().then((m) => { if (alive) setMatrix(m) }).catch(() => { /* groups stay off */ })
    return () => { alive = false }
  }, [matrix, injectable.length])
  const unloggedInjectable = useMemo(() => injectable.filter((p) => !loggedToday.has(p.id) && !skippedIds.has(p.id)), [injectable, loggedToday, skippedIds])
  const plan = useMemo(() => {
    if (!matrix || unloggedInjectable.length < 2) return null
    const items = unloggedInjectable.map((p) => {
      const units = unitsFor(p, currentRung(p, titration[p.id]).dose)
      return { id: p.id, compoundId: p.alwaysSeparate ? null : (LIB_TO_COMPOUND[p.id] || p.id), name: p.name, units, ml: units / 100, separate: !!p.alwaysSeparate, separateReason: p.separateReason }
    })
    return planShots(items, (a, b) => matrix.lookup(a, b)?.verdict || null)
  }, [matrix, unloggedInjectable, titration])
  const groups = useMemo(() => (plan?.groups || []).filter((g) => g.items.length > 1), [plan])
  const openGroup = (group) => { setSelected(new Set(group.items.map((i) => i.id))); setCoDraw(true) }

  const stockRows = useStockRows()
  const alerts = useMemo(() => stockAlertsFor(stockRows), [stockRows])
  // the alerts line: order-now and expired, one line, only when there is one
  const alertBits = useMemo(() => sortByUrgency(stockRows).flatMap((r) => {
    const st = stockStatus(r)
    if (st === 'expired') return [{ id: r.peptideId, text: `${displayName(r.peptide || r)} vial expired`, tone: 'var(--danger)' }]
    if (st === 'overdue' || st === 'now') return [{ id: r.peptideId, text: `${displayName(r.peptide || r)}: order now`, tone: 'var(--danger)' }]
    return []
  }), [stockRows])
  const openStockAt = (pid) => { useNav.setState({ stockFocus: pid }); goTo('supplies') }

  const stepUps = useMemo(() => scheduledToday
    .filter((p) => stepUpDue(p, titration[p.id], t))
    .map((p) => ({ id: p.id, name: displayName(p), weeks: p.ladder?.intervalWeeks || 1, doseText: formatDose(currentRung(p, titration[p.id]).dose, p.ladder?.unit) })), [scheduledToday, titration, t])
  const milestones = useMemo(() => peptides.map((p) => {
    const ten = tenureFor(p, { runs, pauses, todayStr: t })
    const hit = ten?.running ? milestonesFor(ten.currentDays).today : null
    return hit ? { id: p.id, text: `${displayName(p)}, ${hit.label} on it today.` } : null
  }).filter(Boolean), [peptides, runs, t, pauses])
  const overdueToday = useMemo(() => [
    ...scheduledToday.filter((p) => !loggedToday.has(p.id) && !skippedIds.has(p.id)).map((p) => ({ kind: 'peptide', id: p.id, name: displayName(p) })),
    ...supplements.filter((x) => !takenIds.has(x.id) && !skippedSupps.has(x.id)).map((x) => ({ kind: 'supplement', id: x.id, name: x.name })),
  ], [scheduledToday, loggedToday, skippedIds, supplements, takenIds, skippedSupps])
  const logOverdue = () => logMany(overdueToday.filter((x) => x.kind === 'peptide').map((x) => x.id), overdueToday.filter((x) => x.kind === 'supplement').map((x) => x.id))

  // the large title collapses into a compact bar as the page scrolls
  const { scrollY } = useScroll()
  const [compact, setCompact] = useState(false)
  useMotionValueEvent(scrollY, 'change', (y) => setCompact(y > 96))

  // a sideways swipe on the progress area switches slot
  const swipeStart = useRef(null)
  const slotSwipe = {
    onPointerDown: (e) => { swipeStart.current = { x: e.clientX, y: e.clientY } },
    onPointerUp: (e) => {
      if (!swipeStart.current) return
      const dx = e.clientX - swipeStart.current.x
      const dy = e.clientY - swipeStart.current.y
      swipeStart.current = null
      if (Math.abs(dx) > Math.abs(dy) * 1.5) setSlot(slotAfterSwipe(slot, dx))
    },
  }

  const refresh = async () => {
    haptic('press')
    try {
      if (useStore.getState().healthSettings?.connected) await syncHealthNow(useStore.getState().healthSettings)
    } catch { /* the cache stays as it was */ }
    setNow(new Date())
  }

  const name = settings.userName === undefined ? 'Buzz' : settings.userName
  const greeting = `${greetingFor(now)}${name ? `, ${name}` : ''}`
  const rowProps = (p, extra = {}) => ({
    peptide: p,
    done: loggedToday.has(p.id),
    titration,
    skipped: skippedIds.has(p.id),
    skipReason: skipFor(skips, p.id, t)?.reason,
    onLog: () => logDose(p.id),
    onLogOnBody: () => setLogOnBody(p.id),
    onTapLogged: () => setLoggedSheet(p.id),
    onUndo: () => undoRowLog(p.id),
    onSkipNow: () => skipMany([p.id]),
    onSkipWhy: () => setSkipping({ kind: 'peptide', ids: [p.id], name: p.name }),
    onUnskip: () => unskipToday(p.id),
    onChangeDose: () => setDosing(p.id),
    canPush: canPushOn(p, { pushes, loggedIds: loggedToday, skippedIds, dateStr: t }),
    pushedFrom: pushedLabel(pushes, p.id, t),
    onPush: () => { if (pushDose(p.id)) showToast(`${displayName(p)} moved to tomorrow`, () => unpushFrom(p.id)) },
    selected: selected.has(p.id),
    onToggleSelect: () => toggleSelect(p.id),
    onOpenSheet: () => setSheetId(p.id),
    onOpenVial: () => openStockAt(p.id),
    onHistory: () => setSheetId(p.id),
    cascadeIndex: cascade && Date.now() - cascade.at < 3000 ? cascade.ids.indexOf(p.id) : -1,
    ...extra,
  })

  const slotRows = slotDue
  const showRows = !slotComplete || doneOpen

  return (
    <PullToRefresh onRefresh={refresh}>
      <div className="space-y-3" data-testid="today">
        <AmbientGlow flash={burst} />
        <Disclaimer open={!settings.disclaimerDismissed || showAbout} firstRun={!settings.disclaimerDismissed}
          onClose={() => { updateSettings({ disclaimerDismissed: true }); setShowAbout(false) }} />

        {/* the compact bar the title collapses into */}
        <AnimatePresence>
          {compact && (
            <motion.div className="fixed inset-x-0 top-0 z-30 backdrop-blur-xl" data-testid="today-compact-bar"
              initial={{ y: -56, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -56, opacity: 0 }}
              style={{ background: 'color-mix(in srgb, var(--bg) 82%, transparent)', borderBottom: '1px solid var(--border)', paddingTop: 'env(safe-area-inset-top)' }}>
              <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2">
                <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">{headerDate(now)}</p>
                <span className="num text-[13px] font-semibold" style={{ color: 'var(--text-2)' }}>{slotDone}/{slotTotal}</span>
                <SlotSwitch slot={slot} onChange={setSlot} small />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 1 · header: the date, a greeting, the slot */}
        <header data-testid="today-header">
          <h1 className="t-display" data-testid="today-date"><span className="sr-only">Pepito +, today: </span>{headerDate(now)}</h1>
          <div className="mt-2 flex items-center gap-2">
            <p className="flex min-w-0 flex-1 items-center gap-2 text-[15px] font-medium" style={{ color: 'var(--text-2)' }}>
              <span className="truncate" data-testid="today-greeting">{greeting}</span>
              <button onClick={() => setShowAbout(true)} aria-label="About this app" style={{ color: 'var(--text-3)' }}><Info size={14} /></button>
              {!paused && (
                <button onClick={() => setPausing(true)} aria-label="Pause the protocol" data-testid="home-pause" style={{ color: 'var(--text-3)' }}><Pause size={14} /></button>
              )}
            </p>
            <AlertBell alerts={alerts} nudge={nudge} goTo={goTo} onDismissNudge={dismissBackupNudge}
              stepUps={stepUps} overdue={overdueToday} onLogOverdue={logOverdue} milestones={milestones} />
            <SlotSwitch slot={slot} onChange={setSlot} />
          </div>
        </header>

        {/* 2 · readiness, one thin line (native) */}
        {sections.includes('readiness') && (
          <div className="min-h-[28px]"><Suspense fallback={<div className="skel h-5 w-40 rounded-full" />}><ReadinessLine goTo={goTo} /></Suspense></div>
        )}

        <SafetyBanner />
        <PausedBanner onAskStepUp={setHeldFor} />

        {/* 3 · progress and what is due, in one row; swipe it sideways to switch slot */}
        <div className="card flex items-center gap-4 p-4" data-testid="today-progress" {...slotSwipe} style={{ touchAction: 'pan-y' }}>
          <div className="relative">
            <SpringRing value={slotDone} max={Math.max(1, slotTotal)} size={60} stroke={6} bounce={burst} testid="slot-ring"
              color={slotComplete ? 'var(--good)' : 'var(--accent)'}>
              <span className="num text-[15px] font-black" data-testid="slot-count"><RollingNumber value={`${slotDone}/${slotTotal}`} /></span>
            </SpringRing>
            <Burst fire={burst} big={bigBurst} />
          </div>
          <div className="min-w-0 flex-1">
            {due ? (
              <>
                <p className="text-[15px] font-bold" data-testid="due-line">{due.text}</p>
                {due.carried > 0 && <p className="text-[13px] font-medium" style={{ color: 'var(--warn)' }} data-testid="due-carried">{due.carried} from this morning</p>}
              </>
            ) : slotComplete ? (
              <>
                <p className="flex items-center gap-1.5 text-[15px] font-bold" data-testid="slot-done-line">{slot} done <Check size={16} strokeWidth={3} style={{ color: 'var(--good)' }} /> <span className="num" style={{ color: 'var(--text-2)' }}>{doneAt}</span></p>
                {streak >= 7 && <span className="mt-1 inline-flex rounded-full px-2.5 py-1 text-[12px] font-bold tint-good" data-testid="streak-chip">{streak >= 7 && streak < 14 ? '7' : streak} days on protocol</span>}
              </>
            ) : (
              <p className="text-[15px] font-semibold" style={{ color: 'var(--text-2)' }} data-testid="nothing-due">{slot === 'AM' ? 'Nothing this morning' : 'Nothing tonight'}</p>
            )}
            {!due && next && (
              <p className="num text-[13px] font-medium" style={{ color: 'var(--text-2)' }} data-testid="next-countdown">Next: {next.name} in {countdownWords(next.at - now)}</p>
            )}
          </div>
          {due && due.count > 0 && (
            <Press onClick={logAll} hapticKind={null} data-testid="log-all" className="btn-primary shrink-0 rounded-full px-4 py-2.5 text-[13px] font-black">
              Log all
            </Press>
          )}
        </div>

        {/* 4 · the doses: full rows, swipe right to log, left to skip; groups and blends are one row */}
        {slotComplete && !doneOpen && (
          <button onClick={() => setDoneOpen(true)} className="card flex w-full items-center gap-3 px-4 py-3 text-left" data-testid="slot-done-collapsed">
            <Check size={16} strokeWidth={3} style={{ color: 'var(--good)' }} />
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{slot} done{doneAt ? ` · ${doneAt}` : ''}</span>
            <ChevronDown size={16} style={{ color: 'var(--text-3)' }} />
          </button>
        )}
        {showRows && (carried.length > 0 || slotDue.length > 0) && (
          <div className="card rows overflow-hidden" data-testid="dose-list">
            {carried.map((p, i) => <DoseRow key={`c-${p.id}`} index={i} {...rowProps(p, { fromEarlier: true, canPush: false })} />)}
            {slotRows.map((p, i) => <DoseRow key={p.id} index={carried.length + i} {...rowProps(p)} beckon={firstRun && i === slotRows.findIndex((x) => !loggedToday.has(x.id))} />)}
          </div>
        )}
        {/* combining is a shortcut offered under the doses, never instead of them */}
        {showRows && groups.length > 0 && selected.size === 0 && (
          <div className="card rows overflow-hidden" data-testid="combine-card">
            <ShotSummary groups={groups} slot={slot} />
            {groups.map((g) => <GroupRow key={g.items.map((x) => x.id).join('+')} group={g} peptides={peptides} titration={titration} onLog={() => openGroup(g)}
              onSkip={() => skipMany(g.items.map((x) => x.id))} />)}
          </div>
        )}
        {slotDue.length === 0 && carried.length === 0 && !slotComplete && (
          <div className="card flex items-center gap-3 px-4 py-4" data-testid="today-empty" {...slotSwipe}>
            <span className="min-w-0 flex-1 text-[15px] font-medium" style={{ color: 'var(--text-2)' }}>{slot === 'AM' ? 'No doses this morning.' : 'No doses tonight.'}</span>
            <Press onClick={() => setSlot(slot === 'AM' ? 'PM' : 'AM')} className="rounded-full px-3 py-2 text-[13px] font-bold" style={{ background: 'var(--surface-sunk)' }}>See {slot === 'AM' ? 'PM' : 'AM'}</Press>
          </div>
        )}
        <CoachTip id="log-button" when={slotDue.length > 0}>
          Tap a row to log it, or swipe it right. Swipe left to skip, hold for more. Undo sits on the toast if you mis-tap.
        </CoachTip>

        {(plan?.groups || []).filter((g) => g.separate).map((g, i) => (
          <p key={i} className="flex items-start gap-2 px-1 text-[13px] font-medium leading-relaxed" data-testid="separate-note" style={{ color: 'var(--text-2)' }}>
            <ShieldCheck size={13} className="mt-0.5 shrink-0" style={{ color: 'var(--warn)' }} />
            <span><span className="font-semibold" style={{ color: 'var(--text)' }}>{g.items.map((x) => x.name).join(', ')}</span>{', '}{g.separateReason || 'always injected on its own.'}</span>
          </p>
        ))}

        {/* 5 · supplements, topicals and as-needed: one collapsed row */}
        <SupplementsBlock supp={supp} open={suppOpen} setOpen={setSuppOpen} slot={slot}
          takenIds={takenIds} skippedIds={skippedSupps}
          onTakeAll={() => logMany([], supp.outstanding.map((x) => x.id))}
          onToggle={(sup) => (sup.amountUnit && !takenIds.has(sup.id) ? setAmountSheet({ kind: 'supplement', id: sup.id }) : toggleSupplementTaken(sup.id))}
          takenAmount={takenAmount}
          onSkip={(sup) => setSkipping({ kind: 'supplement', ids: [sup.id], name: sup.name })}
          onUnskip={(sup) => { const rec = skips.find((k) => k.kind === 'supplement' && k.supplementId === sup.id && k.date === t); if (rec) unskip(rec.id) }}
          onAsNeeded={() => setAmountSheet({ kind: 'asNeeded', slot })} />

        {/* 6 · alerts, only when there is one */}
        {alertBits.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[13px] font-semibold" data-testid="alerts-line">
            <AlertTriangle size={14} style={{ color: alertBits[0].tone }} />
            {alertBits.map((a, i) => (
              <button key={`${a.id}-${a.text}`} onClick={() => openStockAt(a.id)} style={{ color: a.tone }} data-testid="alert-bit">
                {a.text}{i < alertBits.length - 1 ? <span style={{ color: 'var(--text-3)' }}> ·</span> : null}
              </button>
            ))}
          </div>
        )}

        {/* 7 · resting chips */}
        <RestingChips />

        {/* 8 · sauna */}
        {sections.includes('sauna') && <SaunaHomeRow />}

        {selected.size > 0 && <div aria-hidden className="h-20" />}
        <div aria-hidden className="h-16" />

        <Fab goTo={goTo} hidden={selected.size > 0} />

        <AsNeededSheet target={amountSheet} onClose={() => setAmountSheet(null)} />
        <CompoundSheet open={!!sheetId} compoundId={sheetId} onClose={() => setSheetId(null)} goTo={goTo} />
        <DoseChangeSheet peptideId={dosing} open={!!dosing} onClose={() => setDosing(null)} />
        <PauseSheet open={pausing} onClose={() => setPausing(false)} />
        {logOnBody && <LogOnBody peptideId={logOnBody} onClose={() => setLogOnBody(null)} />}
        <HeldStepUpSheet peptideId={heldFor} open={!!heldFor} onClose={() => setHeldFor(null)} />
        <LoggedSheet peptideId={loggedSheet} onClose={() => setLoggedSheet(null)} />

        <SkipSheet target={skipping} onClose={() => setSkipping(null)}
          onConfirm={(reason) => {
            if (!skipping) return
            if (skipping.kind === 'supplement') skipSupplement(skipping.ids[0], reason)
            else skipMany(skipping.ids, reason)
            setSkipping(null)
            setSelected(new Set())
          }} />

        {/* co-draw action bar */}
        <AnimatePresence>
          {selected.size > 0 && !coDraw && (
            <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 28 }}
              className="fixed inset-x-0 z-[45] px-3" style={{ bottom: 'calc(var(--nav-h, 92px) + 10px)' }} data-testid="codraw-bar">
              <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-[14px] p-3"
                style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)', boxShadow: '0 8px 30px rgba(0,0,0,0.45)' }}>
                <button onClick={() => setSelected(new Set())} className="shrink-0 rounded-full p-2" style={{ background: 'var(--surface-sunk)' }} aria-label="Clear selection"><X size={16} /></button>
                <div className="min-w-0 flex-1 text-[13px] font-bold leading-tight">{selected.size} selected{selected.size < 2 ? ' · pick 1 more' : ' · one shot, one site'}</div>
                <button data-testid="skip-selected" onClick={() => setSkipping({ kind: 'peptide', ids: selectedPeptides.map((x) => x.id), name: selectedPeptides.map((x) => x.name).join(', ') })}
                  className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-3 text-[13px] font-black" style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }} aria-label="Skip the selected doses">
                  <SkipForward size={14} /> Skip
                </button>
                <button disabled={selected.size < 2} onClick={() => setCoDraw(true)} className="btn-primary flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 py-3 text-[13px] font-black disabled:opacity-40">
                  <Syringe size={16} /> Log together
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <CoDrawModal open={coDraw} onClose={() => { setCoDraw(false); setSelected(new Set()) }} peptides={selectedPeptides} />
      </div>
    </PullToRefresh>
  )
}

/** AM / PM, a pill that slides. */
function SlotSwitch({ slot, onChange, small = false }) {
  return (
    <div className="sunk flex shrink-0 p-1" style={{ borderRadius: 'var(--r-pill)' }} data-testid={small ? 'slot-switch-compact' : 'slot-switch'}>
      {['AM', 'PM'].map((s) => (
        <button key={s} onClick={() => onChange(s)} aria-label={s} aria-pressed={slot === s}
          className={`relative flex items-center gap-1 px-3 text-[13px] font-semibold ${small ? 'min-h-[28px]' : 'min-h-[36px]'}`} style={{ borderRadius: 'var(--r-pill)' }}>
          {slot === s && <motion.span layoutId={small ? 'slot-pill-compact' : 'slot-pill'} className="absolute inset-0" style={{ background: 'var(--accent)', borderRadius: 'var(--r-pill)' }} />}
          <span className="relative flex items-center gap-1" style={{ color: slot === s ? 'var(--accent-fg)' : 'var(--text-2)' }}>
            {s === 'AM' ? <Sun size={13} /> : <Moon size={13} />}{s}
          </span>
        </button>
      ))}
    </div>
  )
}

/**
 * One dose. Swipe right to log, left to skip (an undo once logged). Tap the
 * Log button or the row to log; tap a logged row for Undo, Change time, Change
 * dose. Hold for everything else.
 */
function DoseRow({ peptide: p, index = 0, done, titration, skipped, skipReason, onLog, onLogOnBody, onTapLogged, onUndo, onSkipNow, onSkipWhy, onUnskip, onChangeDose, canPush, pushedFrom, onPush, selected, onToggleSelect, onOpenSheet, onOpenVial, onHistory, beckon, fromEarlier = false, cascadeIndex = -1 }) {
  const level = useMotionLevel()
  const { dose } = currentRung(p, titration[p.id])
  const nasal = isNasal(p)
  const units = nasal ? null : unitsFor(p, dose)
  const name = displayName(p)
  const wasDone = useRef(done)
  const [fill, setFill] = useState(false)
  useEffect(() => {
    if (done && !wasDone.current) setFill(true)
    wasDone.current = done
  }, [done])

  const actions = done
    ? [
      { label: 'Undo', icon: Undo2, onSelect: onUndo, testid: 'unlog-peptide' },
      { label: 'Change time', icon: Clock, onSelect: onTapLogged, testid: 'ctx-time' },
      { label: 'Change dose', icon: SlidersHorizontal, onSelect: onTapLogged, testid: 'ctx-dose' },
      { label: 'View history', icon: History, onSelect: onHistory, testid: 'ctx-history' },
    ]
    : skipped
      ? [{ label: 'Undo skip', icon: Undo2, onSelect: onUnskip, testid: 'ctx-unskip' }, { label: 'View history', icon: History, onSelect: onHistory }]
      : [
        { label: 'Log', icon: Check, onSelect: onLog, testid: 'ctx-log' },
        { label: 'Log on body', icon: PersonStanding, onSelect: onLogOnBody, testid: 'ctx-log-body', hidden: nasal },
        { label: 'Skip', icon: SkipForward, onSelect: onSkipWhy, testid: 'skip-peptide' },
        { label: 'Change dose', icon: SlidersHorizontal, onSelect: onChangeDose, testid: 'change-dose' },
        { label: 'Push to tomorrow', icon: CalendarArrowDown, onSelect: onPush, testid: 'push-peptide', hidden: !canPush },
        { label: selected ? 'Remove from co-draw' : 'Log together', icon: Layers, onSelect: onToggleSelect, testid: 'row-codraw', hidden: nasal || p.alwaysSeparate },
        { label: 'Open vial', icon: Beaker, onSelect: onOpenVial, testid: 'ctx-vial' },
        { label: 'View history', icon: History, onSelect: onHistory, testid: 'open-compound-sheet' },
        { label: 'Pause', icon: Pause, onSelect: () => useLogSheet.getState().showPause(p.id), testid: 'pause-peptide' },
      ]

  if (skipped) {
    return (
      <ContextMenu actions={actions} testid="skipped-row">
        <SwipeRow onSkip={onUnskip} canLog={false} skipLabel="Undo" skipIcon={Undo2}>
          <div className="flex items-center gap-3 p-4" style={{ opacity: 0.6 }}>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold leading-tight">{name}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] font-medium" style={{ color: 'var(--text-3)' }}>
                <SkipForward size={12} /> Skipped today{skipReason ? ` · ${REASON_LABEL[skipReason] || skipReason}` : ''} · nothing taken from stock
              </p>
            </div>
            <button onClick={onUnskip} className="flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-black"
              style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} aria-label={`Undo skip: ${p.name}`}>
              <Undo2 size={14} /> Undo
            </button>
          </div>
        </SwipeRow>
      </ContextMenu>
    )
  }

  return (
    <ContextMenu actions={actions} testid="dose-row-wrap" style={selected ? { background: 'var(--surface-sunk)' } : undefined}>
      <SwipeRow onLog={done ? null : onLog} onSkip={done ? onUndo : onSkipNow} canLog={!done} skipLabel={done ? 'Undo' : 'Skip'} skipIcon={done ? Undo2 : SkipForward} logIcon={Check}>
        <motion.div layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: Math.min(index * 0.03, 0.2) }}
          className="relative" style={done ? { background: 'color-mix(in srgb, var(--good) 8%, var(--surface))' } : undefined}>
          {/* Log all fills the rows one after another */}
          {fill && level === 'full' && (
            <motion.span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: 'color-mix(in srgb, var(--good) 22%, transparent)', originX: 0 }}
              initial={{ scaleX: 0, opacity: 1 }} animate={{ scaleX: 1, opacity: 0 }}
              transition={{ scaleX: { duration: 0.32, delay: Math.max(0, cascadeIndex) * 0.07 }, opacity: { duration: 0.5, delay: 0.3 + Math.max(0, cascadeIndex) * 0.07 } }}
              onAnimationComplete={() => setFill(false)} />
          )}
          <div onClick={done ? onTapLogged : onLog}
            onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (done ? onTapLogged : onLog)() } }}
            role="button" tabIndex={0} data-testid="log-row" data-done={done ? 'true' : undefined}
            className={`relative flex min-w-0 cursor-pointer items-center gap-3 p-4 text-left ${beckon ? 'beckon' : ''}`}
            aria-label={done ? `${p.name} logged` : `Log ${p.name}`} title={done ? "Tap for Undo, Change time or Change dose" : undefined}>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold leading-tight">{name}{p.blend && <span className="ml-1.5 text-[12px] font-semibold" style={{ color: 'var(--text-3)' }}>blend</span>}</span>
              <span className="mt-0.5 flex items-baseline gap-2">
                <span className="text-[15px] font-bold tabular-nums">{formatDose(dose, p.ladder.unit)}</span>
                {!nasal && <span className="text-[15px] font-semibold tabular-nums" style={{ color: 'var(--text-2)' }}>{formatUnitsLong(units)}</span>}
              </span>
              {pushedFrom ? (
                <span className="mt-1 flex min-w-0 items-center gap-1 text-[13px] font-medium leading-tight" data-testid="pushed-marker" style={{ color: 'var(--text-3)' }}>
                  <CalendarArrowDown size={12} className="shrink-0" /><span className="min-w-0 truncate">{pushedFrom}</span>
                </span>
              ) : (
                <span className="mt-1 flex items-center gap-1 text-[13px] font-medium leading-tight" style={{ color: fromEarlier ? 'var(--warn)' : 'var(--text-3)' }}>
                  <Clock size={12} /> {fromEarlier ? 'from this morning' : p.timing}
                </span>
              )}
            </span>
            {done ? (
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 400, damping: 15 }}
                data-testid="unlog-row" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px]" style={{ background: 'var(--surface-sunk)', color: 'var(--good)' }}>
                <Check size={24} strokeWidth={3} />
              </motion.span>
            ) : (
              <span className="flex shrink-0 items-center gap-2">
                {!nasal && (
                  <button onClick={(e) => { e.stopPropagation(); onLogOnBody?.() }} onKeyDown={(e) => e.stopPropagation()} data-testid="log-on-body"
                    aria-label={`Log ${p.name} on body`} className="flex h-11 w-9 items-center justify-center rounded-[12px]" style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
                    <PersonStanding size={16} />
                  </button>
                )}
                <span className="btn-primary flex h-11 min-w-[52px] items-center justify-center rounded-[14px] px-3 text-[13px] font-black">Log</span>
              </span>
            )}
          </div>
        </motion.div>
      </SwipeRow>
    </ContextMenu>
  )
}

/** A draw-together group as one row: the names, the shot, Log together. */
/** One line over the grouped rows: how many shots this saves, with the why behind a tap. */
function ShotSummary({ groups, slot }) {
  const [why, setWhy] = useState(false)
  const doses = groups.reduce((n, g) => n + g.items.length, 0)
  const units = groups.reduce((n, g) => n + g.units, 0)
  const ml = groups.reduce((n, g) => n + g.ml, 0)
  return (
    <div data-testid="shot-plan">
      <div className="flex items-center gap-3 px-4 py-3" data-testid="codraw-row" data-groups={JSON.stringify(groups.map((g) => g.items.map((x) => x.name)))}>
        <Layers size={16} className="shrink-0" style={{ color: 'var(--good)' }} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-tight">{groups.length === 1 ? '1 shot' : `${groups.length} shots`} instead of {doses} this {slot}</span>
          <span className="block text-[13px] font-medium tabular-nums" style={{ color: 'var(--text-2)' }}>{formatUnitsLong(units)} · {round(ml, 2)} mL total</span>
        </span>
        <button onClick={() => setWhy((v) => !v)} aria-label="Why these are combined" aria-expanded={why}
          className="tappable flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
          <Info size={15} />
        </button>
      </div>
      <AnimatePresence initial={false}>
        {why && (
          <motion.p initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            data-testid="codraw-note" className="overflow-hidden px-4 pb-3 text-[13px] font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
            Only pairs the matrix rates safe to mix are combined, capped at {MAX_GROUP_ML} mL a syringe. Still inspect every draw.
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  )
}

function GroupRow({ group, peptides, titration, onLog, onSkip }) {
  const names = group.items.map((i) => displayName(peptides.find((p) => p.id === i.id) || { name: i.name }))
  return (
    <SwipeRow onLog={onLog} onSkip={onSkip} logIcon={Layers} logLabel="Log together">
      <div className="flex items-center gap-3 p-4" data-testid="group-row" data-groups={JSON.stringify(group.items.map((x) => x.name))}>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-tight">{names.join(' + ')}</span>
          <span className="mt-0.5 flex items-baseline gap-2">
            <span className="text-[15px] font-bold tabular-nums">{formatUnitsLong(group.units)}</span>
            <span className="text-[15px] font-semibold tabular-nums" style={{ color: 'var(--text-2)' }}>{round(group.ml, 2)} mL, one shot</span>
          </span>
        </span>
        <Press onClick={onLog} data-testid="log-together" aria-label={`Log together: ${names.join(' + ')}`} className="btn-primary flex h-11 shrink-0 items-center justify-center rounded-[14px] px-3 text-[13px] font-black">Log together</Press>
      </div>
    </SwipeRow>
  )
}

/** Supplements, topicals and as-needed: one row that opens with a spring. */
function SupplementsBlock({ supp, open, setOpen, slot, takenIds, skippedIds, onTakeAll, onToggle, takenAmount, onSkip, onUnskip, onAsNeeded }) {
  const level = useMotionLevel()
  if (!supp.due.length) return <AsNeededRow slot={slot} onOpen={onAsNeeded} />
  return (
    <div className="card overflow-hidden" data-testid="take-group">
      <div className="flex items-center gap-3 px-4 py-3">
        <button onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open} data-testid="supplements-toggle">
          <Pill size={16} style={{ color: supp.allDone ? 'var(--good)' : 'var(--text-2)' }} />
          <span className="min-w-0 flex-1 text-[15px] font-semibold" data-testid="supplements-line">
            {supp.allDone ? <>Supplements <Check size={14} strokeWidth={3} className="inline" style={{ color: 'var(--good)' }} /></> : <>Supplements <span className="num" style={{ color: 'var(--text-2)' }}>· {supp.done}/{supp.total}</span></>}
          </span>
          <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ type: 'spring', stiffness: 400, damping: 28 }}><ChevronDown size={16} style={{ color: 'var(--text-3)' }} /></motion.span>
        </button>
        {!supp.allDone && supp.outstanding.length > 0 && (
          <Press onClick={onTakeAll} hapticKind={null} data-testid="take-all" className="shrink-0 rounded-full px-3 py-2 text-[13px] font-black" style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}>Take all</Press>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={level === 'full' ? { type: 'spring', stiffness: 300, damping: 30 } : { duration: 0.15 }} className="overflow-hidden">
            <div className="space-y-2 px-3 pb-3">
              {supp.due.map((sup, i) => (
                <TakeRow key={sup.id} supplement={sup} taken={takenIds.has(sup.id)} index={i} skipped={skippedIds.has(sup.id)}
                  onToggle={() => onToggle(sup)} takenLine={sup.amountUnit ? takenAmount(sup.id) : null}
                  onSkip={() => onSkip(sup)} onUnskip={() => onUnskip(sup)} />
              ))}
              <p className="px-1 pt-1 text-[12px] font-semibold" style={{ color: 'var(--text-3)' }}>As needed</p>
              <AsNeededRow slot={slot} onOpen={onAsNeeded} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** "GHK-Cu resting · Restart", one chip each. */
function RestingChips() {
  const peptides = useStore((s) => s.peptides)
  const pauses = useStore((s) => s.pauses)
  const showRestart = useLogSheet((s) => s.showRestart)
  const list = useMemo(() => restingList(peptides, todayStr(), { pauses }), [peptides, pauses])
  if (!list.length) return null
  return (
    <div className="flex flex-wrap gap-2" data-testid="resting-card">
      {list.map((r) => (
        <Press key={r.id} onClick={() => showRestart(r.id)} data-testid="resting-restart" data-kind={r.kind}
          className="flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
          <Moon size={13} /> {r.name} {r.kind === 'paused' ? 'paused' : r.kind === 'finished' ? 'rest finished' : 'resting'} <span style={{ color: 'var(--text-3)' }}>·</span> <span style={{ color: 'var(--text)' }}>Restart</span>
        </Press>
      ))}
    </div>
  )
}

/** Tap a logged row: Undo, Change time, Change dose. */
function LoggedSheet({ peptideId, onClose }) {
  const peptides = useStore((s) => s.peptides)
  const doseLogs = useStore((s) => s.doseLogs)
  const undoRowLog = useStore((s) => s.undoRowLog)
  const setLogTime = useStore((s) => s.setLogTime)
  const setLogDose = useStore((s) => s.setLogDose)
  const [dose, setDose] = useState('')
  const t = todayStr()
  const p = peptides.find((x) => x.id === peptideId)
  const log = peptideId ? doseLogs.filter((l) => l.peptideId === peptideId && l.date === t).at(-1) : null
  const [time, setTime] = useState('')
  useEffect(() => {
    if (!log) return
    const d = new Date(log.loggedAt)
    setTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)
    const pep = useStore.getState().peptides.find((x) => x.id === log.peptideId)
    setDose(String(log.doseValue ?? (pep ? currentRung(pep, useStore.getState().titration[pep.id]).dose : '')))
  }, [log?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = !!(p && log)
  return (
    <Modal open={open} onClose={onClose} title={p ? displayName(p) : ''}>
      {open && (
        <div className="space-y-3 pb-2" data-testid="logged-sheet">
          <p className="text-[15px] font-medium" style={{ color: 'var(--text-2)' }}>
            Logged {formatDose(log.doseValue ?? currentRung(p, useStore.getState().titration[p.id]).dose, p.ladder?.unit)} at {new Date(log.loggedAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}
          </p>
          <Press onClick={() => { undoRowLog(p.id); onClose() }} className="flex w-full items-center justify-center gap-2 rounded-full py-3 text-[15px] font-black" style={{ background: 'var(--surface-sunk)' }} data-testid="logged-undo">
            <Undo2 size={16} /> Undo
          </Press>
          <div className="flex items-center gap-2">
            <label className="min-w-0 flex-1 text-[15px] font-semibold" htmlFor="log-time">Change time</label>
            <input id="log-time" type="time" className="input !w-32" value={time} onChange={(e) => setTime(e.target.value)} data-testid="logged-time" />
            <Press onClick={() => {
              const [h, m] = time.split(':').map(Number)
              const d = new Date(log.loggedAt); d.setHours(h || 0, m || 0, 0, 0)
              setLogTime(log.id, d.toISOString()); onClose()
            }} className="btn-primary rounded-full px-4 py-2.5 text-[13px] font-black" data-testid="logged-time-save">Save</Press>
          </div>
          <div className="flex items-center gap-2">
            <label className="min-w-0 flex-1 text-[15px] font-semibold" htmlFor="log-dose">Change dose</label>
            <input id="log-dose" type="number" inputMode="decimal" className="input !w-24" value={dose} onChange={(e) => setDose(e.target.value)} data-testid="logged-dose-input" />
            <span className="text-[13px] font-medium" style={{ color: 'var(--text-2)' }}>{p.ladder?.unit}</span>
            <Press disabled={!(Number(dose) > 0)} onClick={() => { if (setLogDose(log.id, dose)) onClose() }} className="btn-primary rounded-full px-4 py-2.5 text-[13px] font-black disabled:opacity-40" data-testid="logged-dose">Save</Press>
          </div>
        </div>
      )}
    </Modal>
  )
}

// ------------------------------------------------------------ the + button

const FAB_ITEMS = [
  { id: 'log', label: 'Log something', icon: Search },
  { id: 'try', label: 'Try something new', icon: Sparkles },
  { id: 'blend', label: 'Make a blend', icon: FlaskConical },
  { id: 'vial', label: 'Open a vial', icon: Beaker },
  { id: 'stock', label: 'Add stock', icon: Package },
]

/** Bottom right, above the tab bar. Tap for the menu; hold to go straight to Log something. */
function Fab({ goTo, hidden }) {
  const [open, setOpen] = useState(false)
  const [sheet, setSheet] = useState(null) // 'try' | 'vial'
  const level = useMotionLevel()
  const press = useLongPress(() => { haptic('press'); useLogSheet.getState().show() })
  // the toast slides in where the + sits, so the + steps up while one shows
  const toastUp = useStore((s) => !!s.toast)
  const promptUp = useStore((s) => (s.vialPrompts || []).length > 0)
  const pick = (id) => {
    setOpen(false)
    if (id === 'log') useLogSheet.getState().show()
    if (id === 'try') setSheet('try')
    if (id === 'blend') useLogSheet.getState().showBlend('new')
    if (id === 'vial') setSheet('vial')
    if (id === 'stock') { useNav.setState({ stockFocus: 'add' }); goTo('supplies') }
  }
  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-[46]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)}
            style={{ background: 'rgba(4, 6, 12, 0.6)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }} data-testid="fab-backdrop" />
        )}
      </AnimatePresence>
      <motion.div className="fixed right-4 z-[47] flex flex-col items-end gap-2" style={{ bottom: 'calc(var(--nav-h, 92px) + 16px)' }}
        animate={{ y: open ? 0 : promptUp ? -84 : toastUp ? -64 : 0 }} transition={level === 'off' ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }}>
        <AnimatePresence>
          {open && FAB_ITEMS.map((it, i) => {
            const Icon = it.icon
            return (
              <motion.button key={it.id} onClick={() => pick(it.id)} data-testid={`fab-${it.id}`}
                initial={{ opacity: 0, y: 24, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.85 }}
                transition={level === 'full' ? { type: 'spring', stiffness: 520, damping: 30, delay: (FAB_ITEMS.length - 1 - i) * 0.035 } : { duration: 0.12 }}
                className="flex items-center gap-3 rounded-full py-2.5 pl-4 pr-3 text-[15px] font-semibold"
                style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)', boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
                {it.label}<Icon size={18} style={{ color: 'var(--text-2)' }} />
              </motion.button>
            )
          })}
        </AnimatePresence>
        {!hidden && (
          <motion.button onClick={() => { haptic('press'); setOpen((v) => !v) }} {...press} data-testid="fab" aria-label={open ? 'Close' : 'Add or log'} aria-expanded={open}
            whileTap={level === 'full' ? { scale: 0.9 } : undefined}
            className="btn-primary flex h-14 w-14 items-center justify-center rounded-full" style={{ boxShadow: '0 10px 28px rgba(132, 204, 22, 0.35)' }}>
            <motion.span animate={{ rotate: open ? 45 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 26 }}><Plus size={26} strokeWidth={2.6} /></motion.span>
          </motion.button>
        )}
      </motion.div>
      <TrySheet open={sheet === 'try'} onClose={() => setSheet(null)} />
      <OpenVialSheet open={sheet === 'vial'} onClose={() => setSheet(null)} />
    </>
  )
}

/** Try something new: any compound from the library, Just today or Add to my stack. The dose is yours to type. */
function TrySheet({ open, onClose }) {
  const peptides = useStore((s) => s.peptides)
  const tryCompound = useStore((s) => s.tryCompound)
  const [q, setQ] = useState('')
  const [pick, setPick] = useState(null)
  const [dose, setDose] = useState('')
  const [unit, setUnit] = useState('mg')
  useEffect(() => { if (open) { setQ(''); setPick(null); setDose(''); setUnit('mg') } }, [open])
  const known = useMemo(() => new Set(peptides.map((p) => p.name.toLowerCase())), [peptides])
  const list = useMemo(() => {
    const all = REFERENCE_COMPOUNDS.filter((c) => !known.has(String(c.name).toLowerCase()))
    const s = q.trim().toLowerCase()
    return (s ? all.filter((c) => c.name.toLowerCase().includes(s)) : all).slice(0, 40)
  }, [q, known])
  const custom = q.trim() && !list.some((c) => c.name.toLowerCase() === q.trim().toLowerCase()) ? { id: null, name: q.trim() } : null
  const go = (mode) => { if (tryCompound({ refId: pick.id, name: pick.name, dose, unit, mode })) onClose() }
  return (
    <Modal open={open} onClose={onClose} title="Try something new"
      pinned={!pick ? (
        <div className="flex items-center gap-2 rounded-[10px] px-3" style={{ background: 'var(--surface-sunk)' }}>
          <Search size={16} style={{ color: 'var(--text-3)' }} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Any compound" aria-label="Any compound" className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none" data-testid="try-search" />
        </div>
      ) : null}>
      {!pick ? (
        <div className="rows pb-2" data-testid="try-list">
          {custom && <button onClick={() => setPick(custom)} className="flex w-full items-center gap-2 py-3 text-left text-[15px] font-semibold" data-testid="try-custom"><Plus size={15} /> {custom.name}</button>}
          {list.map((c) => (
            <button key={c.id} onClick={() => setPick(c)} className="flex w-full items-center gap-2 py-3 text-left text-[15px] font-semibold" data-testid="try-item">
              <span className="min-w-0 flex-1 truncate">{c.name}</span><ChevronRight size={15} style={{ color: 'var(--text-3)' }} />
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3 pb-2" data-testid="try-confirm">
          <p className="text-[15px] font-bold">{pick.name}</p>
          <div className="flex items-center gap-2">
            <input type="number" inputMode="decimal" value={dose} onChange={(e) => setDose(e.target.value)} placeholder="Dose" aria-label="Dose" className="input min-w-0 flex-1" data-testid="try-dose" />
            <div className="sunk flex p-1" style={{ borderRadius: 'var(--r-pill)' }}>
              {['mcg', 'mg'].map((u) => (
                <button key={u} onClick={() => setUnit(u)} aria-pressed={unit === u} className="min-h-[32px] rounded-full px-3 text-[13px] font-bold"
                  style={unit === u ? { background: 'var(--accent)', color: 'var(--accent-fg)' } : { color: 'var(--text-2)' }}>{u}</button>
              ))}
            </div>
          </div>
          <p className="text-[13px] font-medium" style={{ color: 'var(--text-3)' }}>The dose you took or plan to take. Nothing is suggested.</p>
          <div className="flex gap-2">
            <Press disabled={!(Number(dose) > 0)} onClick={() => go('today')} hapticKind={null} className="btn-primary flex-1 rounded-full py-3 text-[15px] font-black disabled:opacity-40" data-testid="try-today">Just today</Press>
            <Press disabled={!(Number(dose) > 0)} onClick={() => go('stack')} className="flex-1 rounded-full py-3 text-[15px] font-black disabled:opacity-40" style={{ background: 'var(--surface-sunk)' }} data-testid="try-stack">Add to my stack</Press>
          </div>
          <button onClick={() => setPick(null)} className="w-full py-2 text-[13px] font-semibold" style={{ color: 'var(--text-3)' }}>Back</button>
        </div>
      )}
    </Modal>
  )
}

/** Open a vial: every compound with a sealed vial; tapping one opens it with its last reconstitution. */
function OpenVialSheet({ open, onClose }) {
  const peptides = useStore((s) => s.peptides)
  const vials = useStore((s) => s.vials)
  const openSealedVial = useStore((s) => s.openSealedVial)
  const rows = useMemo(() => peptides.map((p) => ({ p, sealed: vials.filter((v) => v.peptideId === p.id).reduce((n, v) => n + (v.qtyOnHand || 0), 0) }))
    .filter((r) => r.sealed > 0).sort((a, b) => a.p.name.localeCompare(b.p.name)), [peptides, vials])
  return (
    <Modal open={open} onClose={onClose} title="Open a vial">
      <div className="rows pb-2" data-testid="open-vial-list">
        {rows.length === 0 && <p className="py-3 text-[15px] font-medium" style={{ color: 'var(--text-2)' }}>No sealed vials in stock.</p>}
        {rows.map(({ p, sealed }) => (
          <button key={p.id} onClick={() => { openSealedVial(p.id); onClose() }} className="flex w-full items-center gap-3 py-3 text-left" data-testid="open-vial-item">
            <Beaker size={16} style={{ color: 'var(--text-2)' }} />
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{displayName(p)}</span>
            <span className="num text-[13px] font-medium" style={{ color: 'var(--text-3)' }}>{sealed} sealed</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}

/**
 * Every standing nudge in one place: a bell that carries a count and opens on
 * tap. They used to be full-width cards stacked above the doses, which meant
 * the first thing on the screen was housekeeping rather than the one question
 * Home exists to answer.
 */
/**
 * Asks why, without insisting. A skip with no reason is still a skip — the
 * point is to record the decision, and demanding an explanation for it is how
 * a quick tap turns into something you avoid doing.
 */
function SkipSheet({ target, onClose, onConfirm }) {
  const [reason, setReason] = useState('')
  useEffect(() => { if (target) setReason('') }, [target])
  if (!target) return null
  const many = target.ids.length > 1

  return (
    <Modal open onClose={onClose} title={many ? `Skip ${target.ids.length} doses?` : `Skip ${target.name}?`}>
      <div className="space-y-3" data-testid="skip-sheet">
        <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
          Recorded as skipped, not missed. Nothing comes out of your stock, and it
          won't count against you.
        </p>
        <div className="flex flex-wrap gap-2">
          {SKIP_REASONS.map((r) => (
            <button key={r.id} onClick={() => setReason(reason === r.id ? '' : r.id)}
              className="rounded-full px-3 py-2 text-xs font-bold"
              style={reason === r.id
                ? { background: 'var(--accent)', color: 'var(--accent-fg)' }
                : { background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
              {r.label}
            </button>
          ))}
        </div>
        <p className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>Optional, tap Skip without one.</p>
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-full py-3 text-xs font-black"
            style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
            Cancel
          </button>
          <button onClick={() => onConfirm(reason)} data-testid="skip-confirm"
            className="flex-1 rounded-full py-3 text-xs font-black"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}>
            Skip {many ? `all ${target.ids.length}` : ''}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/**
 * One oral supplement on the Home list. Deliberately the simplest row in the
 * app: name, dose, and a single tap that toggles. Tapping again undoes it,
 * because the common mistake is a mis-tap, not a genuine second dose.
 */
function TakeRow({ supplement: s, taken, skipped, onToggle, onSkip, onUnskip, index = 0, takenLine = null }) {
  const settled = taken || skipped
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.04, 0.25) }}
      data-testid="take-row"
      className="card flex w-full items-center gap-3 p-3"
      style={taken ? { background: 'color-mix(in srgb, var(--good) 10%, var(--surface))' }
        : skipped ? { background: 'color-mix(in srgb, var(--text) 8%, var(--surface))' } : undefined}
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px]"
        style={taken
          ? { background: 'color-mix(in srgb, var(--good) 20%, transparent)', color: 'var(--good)' }
          : skipped
            ? { background: 'var(--surface-sunk)', color: 'var(--text)' }
            : { background: 'color-mix(in srgb, var(--warn) 16%, transparent)', color: 'var(--warn)' }}>
        {skipped ? <SkipForward size={16} /> : <FormIcon form={s.form} size={16} />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold leading-tight"
          style={settled ? { textDecoration: 'line-through', opacity: 0.7 } : undefined}>
          {s.name}
        </p>
        <p className="truncate text-xs font-semibold leading-tight"
          style={{ color: skipped ? 'var(--text)' : 'var(--text-2)' }}>
          {skipped ? 'Skipped today' : taken && takenLine ? takenLine : s.amountUnit ? `Amount in ${s.amountUnit}` : (s.dose || FORM_LABEL[s.form] || s.form)}
        </p>
      </div>

      {skipped ? (
        <motion.button whileTap={{ scale: 0.94 }} onClick={onUnskip}
          aria-label={`Undo skip: ${s.name}`}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-black"
          style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }}>
          <Undo2 size={12} /> Undo
        </motion.button>
      ) : (
        <>
          {!taken && (
            <motion.button whileTap={{ scale: 0.94 }} onClick={onSkip}
              aria-label={`Skip ${s.name}`} data-testid="skip-supplement"
              className="flex h-8 shrink-0 items-center justify-center rounded-full px-3"
              style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
              <SkipForward size={13} />
            </motion.button>
          )}
          <motion.button whileTap={{ scale: 0.94 }} onClick={onToggle}
            aria-label={`${taken ? 'Undo' : takeVerb(s)}: ${s.name}`} aria-pressed={taken}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-black"
            style={taken
              ? { background: 'color-mix(in srgb, var(--good) 20%, transparent)', color: 'var(--good)' }
              : { background: 'var(--accent)', color: 'var(--accent-fg)' }}>
            {taken ? <><Check size={12} /> {takeVerb(s)}</> : takeVerb(s)}
          </motion.button>
        </>
      )}
    </motion.div>
  )
}

function AlertBell({ alerts, nudge, goTo, onDismissNudge, stepUps = [], overdue = [], onLogOverdue, milestones = [] }) {
  const [open, setOpen] = useState(false)
  const confirmStepUp = useStore((s) => s.confirmStepUp)
  const holdStepUp = useStore((s) => s.holdStepUp)
  const count = alerts.length + stepUps.length + milestones.length + (overdue.length ? 1 : 0) + (nudge ? 1 : 0)
  const urgent = alerts.some((a) => a.kind === 'expired' || a.kind === 'stock')

  useEffect(() => { if (count === 0) setOpen(false) }, [count])
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (count === 0) return null

  return (
    <>
      <motion.button whileTap={{ scale: 0.9 }} onClick={() => setOpen(true)}
        aria-label={`${count} thing${count === 1 ? '' : 's'} to look at`}
        aria-expanded={open} data-testid="alert-bell"
        className="relative flex h-10 w-10 items-center justify-center rounded-full"
        style={{ background: 'var(--surface-sunk)', color: urgent ? 'var(--warn)' : 'var(--text-2)' }}>
        <Bell size={18} />
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs font-black"
          style={{ background: urgent ? 'var(--warn)' : 'var(--info)', color: 'var(--accent-fg)' }}>
          {count}
        </span>
      </motion.button>

      {/* A full overlay rather than a popover hung off the bell.
          The panel used to be painted in `--surface`, which is a five-percent
          white, glass, by design, for a card sitting on the page. Floated over
          the page as a panel it let the header and the cards read straight
          through it, so the screen showed both at once and neither legibly.
          The ground under it is dimmed and the panel itself is solid. */}
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-[60] flex items-start justify-center p-3"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}>
            <div className="absolute inset-0" data-testid="alert-backdrop"
              onClick={() => setOpen(false)} aria-hidden
              style={{ background: 'rgba(4, 6, 12, 0.72)', backdropFilter: 'blur(3px)' }} />

            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 340, damping: 26 }}
              role="dialog" aria-modal="true" aria-label="Things to look at"
              data-testid="alert-panel"
              className="relative mt-12 flex max-h-[76vh] w-full flex-col overflow-hidden rounded-[18px]"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border)',
                boxShadow: 'var(--shadow)',
              }}>
              <div className="flex shrink-0 items-center gap-2 px-4 py-3"
                style={{ borderBottom: '1px solid var(--border)' }}>
                <p className="min-w-0 flex-1 text-sm font-black">
                  {count} to look at
                </p>
                <button onClick={() => setOpen(false)} data-testid="alert-close" aria-label="Close"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                  style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
                  <X size={16} />
                </button>
              </div>

              {/* one item per row, each carrying its own actions */}
              <div className="rows min-h-0 flex-1 overflow-y-auto">
                {overdue.length > 0 && (
                  <BellItem icon={Clock} tone="var(--warn)" testid="bell-overdue"
                    title={`${overdue.length} still due today`}
                    body={overdue.map((x) => x.name).join(', ')}>
                    <BellAction primary onClick={() => { onLogOverdue?.(); setOpen(false) }}
                      testid="bell-log-overdue">Log {overdue.length}</BellAction>
                  </BellItem>
                )}

                {/* The titration question, asked here instead of interrupting
                    the list of things to do. It is a decision, not a dose. */}
                {stepUps.map((st) => (
                  <BellItem key={st.id} icon={Zap} testid="bell-stepup"
                    title={`${st.name}, ${st.weeks} week${st.weeks === 1 ? '' : 's'} at ${st.doseText}. Tolerating well?`}
                    body="Advancing moves to the next rung; holding keeps this dose and asks again next interval.">
                    <BellAction primary onClick={() => confirmStepUp(st.id)} testid="stepup-advance">
                      Advance
                    </BellAction>
                    <BellAction onClick={() => holdStepUp(st.id)} testid="stepup-hold">Hold here</BellAction>
                  </BellItem>
                ))}

                {/* A marker passed, stated once and never dressed up as an
                    achievement. It is a fact about elapsed time. */}
                {milestones.map((m) => (
                  <BellItem key={m.id} icon={Clock} testid="bell-milestone"
                    title={m.text}
                    body="Its timeline and everything taken so far are on its compound page."
                    onClick={() => { setOpen(false); goTo('protocol') }} />
                ))}

                {alerts.map((a) => (
                  <BellItem key={a.id} icon={AlertTriangle} testid="bell-alert"
                    tone={a.kind === 'expired' ? 'var(--danger)' : a.kind === 'ordered' ? 'var(--info)' : 'var(--warn)'}
                    title={a.text}
                    onClick={() => { setOpen(false); goTo('supplies') }} />
                ))}

                {nudge && (
                  <BellItem icon={ShieldCheck} testid="bell-nudge" title={nudge.text}>
                    <BellAction primary onClick={() => { setOpen(false); goTo('settings') }}>
                      Back up now
                    </BellAction>
                    <BellAction onClick={() => { onDismissNudge(); setOpen(false) }}>Later</BellAction>
                  </BellItem>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/**
 * One notification.
 *
 * Its actions live inside it rather than floating at the foot of the panel,
 * because with four notices open it stops being obvious which one a button at
 * the bottom belongs to. A long compound name wraps here; nothing truncates,
 * since the whole point of the row is to be read.
 */
function BellItem({ icon: Icon, tone, title, body, children, onClick, testid }) {
  const inner = (
    <>
      <Icon size={14} className="mt-0.5 shrink-0" style={{ color: tone || 'var(--text-2)' }} />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold leading-relaxed" style={{ color: tone === 'var(--danger)' ? tone : 'var(--text)' }}>
          {title}
        </p>
        {body && (
          <p className="mt-0.5 text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>{body}</p>
        )}
        {children && <div className="mt-2 flex flex-wrap gap-2">{children}</div>}
      </div>
      {onClick && <ChevronRight size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--text-3)' }} />}
    </>
  )
  if (onClick) {
    return (
      <button onClick={onClick} data-testid={testid}
        className="flex w-full items-start gap-2.5 px-4 py-3 text-left">
        {inner}
      </button>
    )
  }
  return <div className="flex items-start gap-2.5 px-4 py-3" data-testid={testid}>{inner}</div>
}

function BellAction({ children, onClick, primary, testid }) {
  return (
    <button onClick={onClick} data-testid={testid}
      className="flex min-h-[36px] items-center rounded-full px-3 text-xs font-black"
      style={primary
        ? { background: 'var(--accent)', color: 'var(--accent-fg)' }
        : { background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
      {children}
    </button>
  )
}

/**
 * The framing, shown once. It used to sit permanently at the top of Home, which
 * meant the first thing on the screen every single morning was a caveat the
 * user had already read. Dismissal is persisted in settings, so it never comes
 * back; the ⓘ in the header reopens it on demand.
 */
/**
 * The protocol is stopped, and this says so before anything else does.
 *
 * Without it the screen below reads as an ordinary day with nothing logged,
 * which is exactly the ambiguity a pause exists to remove. The reason is on it
 * because "paused" on its own is the thing you will not remember in March.
 *
 * Resume is here rather than buried in Settings: the day you want it is the day
 * you open the app meaning to take something, and that is this screen.
 */
function PausedBanner({ onAskStepUp }) {
  const pauses = useStore((s) => s.pauses)
  const peptides = useStore((s) => s.peptides)
  const titration = useStore((s) => s.titration)
  const endPause = useStore((s) => s.endPause)
  const restorePause = useStore((s) => s.restorePause)
  const showToast = useStore((s) => s.showToast)
  const t = todayStr()
  const live = activePause(pauses, t)

  // A step-up whose interval ran out while nothing was being taken. Asked about
  // on the way back in, one compound at a time, rather than applied silently.
  const held = useMemo(() => {
    if (live) return []
    return peptides.filter((p) => {
      const ts = titration[p.id]
      if (!ts?.levelStartDate) return false
      const { level, maxLevel } = currentRung(p, ts)
      if (level >= maxLevel) return false
      const wasPaused = pauses.some((x) => (!x.peptideIds || x.peptideIds.includes(p.id))
        && pauseEnd(x) && pauseEnd(x) >= ts.levelStartDate)
      if (!wasPaused) return false
      return stepUpDue(p, ts, t)
    })
  }, [live, peptides, titration, pauses, t])

  if (!live) {
    if (!held.length) return null
    return (
      <div className="card p-3" data-testid="held-step-ups"
        style={{ background: 'color-mix(in srgb, var(--info) 12%, transparent)' }}>
        <p className="t-caption" style={{ color: 'var(--info)' }}>Held while you were paused</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {held.map((p) => (
            <button key={p.id} onClick={() => onAskStepUp?.(p.id)} data-testid="held-step-up-open"
              className="rounded-full px-2.5 py-1.5 text-xs font-black"
              style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }}>
              {displayName(p)}, step up?
            </button>
          ))}
        </div>
      </div>
    )
  }

  const days = pausedDays(live, t)
  const end = pauseEnd(live)

  return (
    <div className="card p-3" data-testid="paused-banner" data-reason={live.reason}
      style={{ background: 'var(--surface-sunk)' }}>
      <div className="flex items-start gap-2.5">
        <Pause size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--text-2)' }} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">
            Paused · <span style={{ color: 'var(--text-2)' }}>{reasonWords(live)}</span>
          </p>
          <p className="text-xs font-semibold tabular-nums" style={{ color: 'var(--text-2)' }}>
            {days} day{days === 1 ? '' : 's'} · {scopeWords(live, peptides)} · {pauseDates(live)}
          </p>
          {live.note && (
            <p className="mt-1 text-xs font-medium leading-relaxed" style={{ color: 'var(--text-3)' }}>
              {live.note}
            </p>
          )}
          <p className="mt-1 text-xs font-medium leading-relaxed" style={{ color: 'var(--text-3)' }}>
            {end
              ? `Back on its own on ${prettyDate(addDaysStr(end, 1))}.`
              : 'Nothing here counts as missed. Log a dose anyway if you take one.'}
          </p>
        </div>
      </div>
      <button onClick={() => {
        const r = endPause(live.id)
        if (!r) return
        showToast('Back on the protocol', () => restorePause(r.removed ? r.pause : { ...r.pause, endedOn: null }))
      }} data-testid="resume-protocol"
        className="btn-primary mt-2.5 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-xs font-black">
        <Play size={13} /> Resume
      </button>
    </div>
  )
}

function Disclaimer({ open, firstRun, onClose }) {
  return (
    <Modal open={open} onClose={firstRun ? undefined : onClose} title="Pepito +">
      <div className="space-y-3">
        <p className="text-sm font-bold leading-relaxed">
          Personal tracking tool, not medical advice.
        </p>
        <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
          Every dose, ladder, cycle and reconstitution in here is an editable starting point drawn from
          anecdotal reports, not a prescription. Verify everything for yourself, and talk to someone
          qualified before you change what you're doing.
        </p>
        <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
          Your logs, photos and measurements stay on this device, they're never uploaded anywhere.
        </p>
        <button onClick={onClose} className="btn-primary w-full rounded-full py-3 text-sm font-black">
          Got it
        </button>
      </div>
    </Modal>
  )
}

