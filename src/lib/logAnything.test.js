// Log anything, any day: rows and their chips, suggestions, aliases, the
// off-schedule choices and their previews, resting and paused, the protocol
// groups, and the store actions that do the logging.
import { describe, it, expect, beforeAll, beforeEach, vi, afterEach } from 'vitest'
import {
  peptideStatus, stackItems, suggestions, recentItems, everything, matches, aliasesFor, allLogs,
  offScheduleOptions, reanchoredWeekdays, restartedPeptide, previewWords, previewDays,
  restingList, restFinishedOn, protocolGroups, positionWords, nextDue, planLine, alreadyLine,
} from './logAnything'
import { isDue } from './due'
import { cycleEvents } from './due'

const recon = { vialMg: 20, bacMl: 2, expiryDays: 28 }
const reta = { id: 'reta', name: 'Retatrutide', frequency: 'weekly', scheduleWeekdays: [0], startDate: '2026-08-02', startedOn: '2026-08-02', slot: 'AM', route: 'SubQ', cycleOnDays: 0, cycleOffDays: 0, ladder: { floor: 2, step: 2, intervalWeeks: 4, ceiling: 12, unit: 'mg' }, recon }
// 28 days on, 28 off from 6 Oct: on until 2 Nov, resting from 3 Nov, back 1 Dec
const mots = { id: 'motsc', name: 'MOTS-c', frequency: 'daily', startDate: '2026-10-06', startedOn: '2026-10-06', slot: 'AM', route: 'SubQ', cycleOnDays: 28, cycleOffDays: 28, ladder: { floor: 1, step: 0, intervalWeeks: 1, ceiling: 1, unit: 'mg' }, recon: { vialMg: 40, bacMl: 2 } }
// 5 on 2 off, Mon to Fri
const kpv = { id: 'kpv', name: 'KPV', frequency: '5on2off', startDate: '2026-09-01', startedOn: '2026-09-01', slot: 'AM', route: 'SubQ', cycleOnDays: 0, cycleOffDays: 0, ladder: { floor: 100, step: 0, intervalWeeks: 1, ceiling: 100, unit: 'mcg' }, recon: { vialMg: 10, bacMl: 2 } }
const bpc = { id: 'bpc157', name: 'BPC-157', frequency: 'daily', startDate: '2026-09-01', startedOn: '2026-09-01', slot: 'AM', route: 'SubQ', cycleOnDays: 0, cycleOffDays: 0, ladder: { floor: 250, step: 0, intervalWeeks: 1, ceiling: 250, unit: 'mcg' }, recon: { vialMg: 10, bacMl: 2 } }
const SAT = '2026-11-28'
const SUN = '2026-11-29'

describe('status chips', () => {
  it('each state: due, off day, resting, paused, already logged, needs set-up', () => {
    expect(peptideStatus(reta, SUN).kind).toBe('due')
    expect(peptideStatus(reta, SAT)).toMatchObject({ kind: 'off', chip: 'Off day · Weekly' })
    expect(peptideStatus(kpv, SAT).chip).toBe('Off day · 5 on 2 off')
    expect(peptideStatus(mots, SUN)).toMatchObject({ kind: 'resting', chip: 'Resting since 3 Nov', since: '2026-11-03', until: '2026-11-30', backOn: '2026-12-01' })
    const pauses = [{ id: 'pa1', startedOn: '2026-11-20', endsOn: '2026-12-05', endedOn: null, peptideIds: ['bpc157'] }]
    expect(peptideStatus(bpc, SUN, { pauses })).toMatchObject({ kind: 'paused', chip: 'Paused, until 5 Dec' })
    const logs = [{ peptideId: 'reta', date: SUN, loggedAt: new Date(2026, 10, 29, 7, 40).toISOString() }]
    const st = peptideStatus(reta, SUN, { doseLogs: logs })
    expect(st).toMatchObject({ kind: 'logged', chip: 'Already logged 7:40 am' })
    expect(alreadyLine(st)).toBe('Already logged at 7:40 am')
    expect(peptideStatus({ ...reta, ladder: { ...reta.ladder, ceiling: 0 } }, SUN).kind).toBe('setup')
  })
})

describe('the sheet rows', () => {
  const state = {
    peptides: [reta, mots, kpv, bpc], titration: { reta: { level: 2 } },
    supplements: [{ id: 'mag', name: 'Magnesium glycinate', slot: 'PM', dose: '400 mg' }, { id: 'ps', name: 'Phosphatidylserine', slot: 'PM' }],
    supplementLogs: [], asNeededItems: [{ id: 'an-temazepam', name: 'Temazepam', short: 'Temazepam', slot: 'PM', units: ['mg'] }, { id: 'an-dex', name: 'Dexamphetamine', short: 'Dex', slot: 'AM', units: ['mg'] }],
    asNeededLogs: [], doseLogs: [], pushes: [], pauses: [],
  }
  it('everything in the stack, alphabetical, with the dose and syringe units; a draw-together group is one row', () => {
    const items = stackItems(state, SUN, { groups: [{ id: 'g1', slot: 'AM', itemIds: ['bpc157', 'kpv'] }], unitsOf: (p, d) => (p.id === 'reta' ? 30 : 5) })
    const r = items.find((i) => i.key === 'p:reta')
    expect(r).toMatchObject({ dose: 6, unit: 'mg', units: 30 })
    const g = items.find((i) => i.kind === 'group')
    expect(g).toMatchObject({ name: 'BPC-157 + KPV', memberIds: ['bpc157', 'kpv'] })
    const names = everything(items).map((i) => i.name)
    expect(names[0]).toBe('BPC-157 + KPV')
    expect(names.slice(1)).toEqual([...names.slice(1)].sort((a, b) => a.localeCompare(b)))
    expect(items.some((i) => i.kind === 'asNeeded' && i.name === 'Temazepam')).toBe(true)
    expect(items.some((i) => i.kind === 'supplement' && i.name === 'Phosphatidylserine')).toBe(true)
  })
  it('search: partial names and the common aliases', () => {
    const items = stackItems(state, SUN)
    const find = (q) => items.filter((i) => matches(i, q)).map((i) => i.id)
    expect(find('mots')).toEqual(['motsc'])
    expect(find('Reta')).toEqual(['reta'])
    expect(find('BPC')).toEqual(['bpc157'])
    expect(find('dex')).toEqual(['an-dex'])
    expect(find('ps')).toContain('ps')
    expect(find('mag')).toContain('mag')
    expect(aliasesFor('TB-500')).toContain('tb')
    expect(find('')).toHaveLength(items.length)
  })
  it('suggested now: the usual time and weekday, then recent but not today; nothing already logged today; recent is 8 distinct', () => {
    const now = new Date(2026, 10, 29, 21, 0) // Sunday 9 pm
    const logs = []
    // temazepam most Sunday nights at 9 pm, BPC most mornings, magnesium yesterday evening
    for (let w = 1; w <= 4; w++) logs.push({ key: 'a:an-temazepam', at: new Date(2026, 10, 29 - 7 * w, 21, 10).toISOString() })
    for (let d = 1; d <= 6; d++) logs.push({ key: 'p:bpc157', at: new Date(2026, 10, 29 - d, 7, 30).toISOString() })
    logs.push({ key: 's:mag', at: new Date(2026, 10, 28, 21, 30).toISOString() })
    logs.push({ key: 'p:reta', at: new Date(2026, 10, 29, 8, 0).toISOString() }) // today
    const items = stackItems({ ...state, doseLogs: [{ peptideId: 'reta', date: SUN, loggedAt: new Date(2026, 10, 29, 8).toISOString() }] }, SUN)
    const s = suggestions(items, logs.sort((a, b) => b.at.localeCompare(a.at)), now)
    expect(s[0].key).toBe('a:an-temazepam')
    expect(s.map((i) => i.key)).toContain('s:mag')
    expect(s.map((i) => i.key)).not.toContain('p:reta')
    expect(s.length).toBeLessThanOrEqual(4)
    const recent = recentItems(items, logs.sort((a, b) => b.at.localeCompare(a.at)))
    expect(recent.map((i) => i.key).slice(0, 2)).toEqual(['p:reta', 's:mag'])
    expect(new Set(recent.map((i) => i.key)).size).toBe(recent.length)
    expect(allLogs({ doseLogs: [{ peptideId: 'x', loggedAt: '2026-11-01T00:00:00Z' }, { peptideId: 'y', loggedAt: '2026-11-02T00:00:00Z', backfilled: true }] })).toHaveLength(1)
  })
})

describe('off-schedule choices', () => {
  it('which choices: none when due; once + restart for resting or paused; once + day 1 for an on/off pattern', () => {
    expect(offScheduleOptions(peptideStatus(reta, SUN), reta)).toEqual([])
    expect(offScheduleOptions(peptideStatus(mots, SUN), mots)).toEqual(['once', 'restart'])
    expect(offScheduleOptions(peptideStatus(kpv, SAT), kpv)).toEqual(['once', 'reanchor'])
    expect(offScheduleOptions({ kind: 'paused' }, bpc)).toEqual(['once', 'restart'])
  })
  it('Make today day 1 for 5 on 2 off: Saturday becomes day 1, with the 7-day preview', () => {
    const days = reanchoredWeekdays(kpv, SAT)
    expect(days).toEqual([0, 1, 2, 3, 6]) // Sat Sun Mon Tue Wed
    const moved = { ...kpv, scheduleWeekdays: days }
    expect(isDue(moved, SAT)).toBe(true)
    expect(previewWords(moved, SAT)).toBe('Next 7 days: Sat Sun Mon Tue Wed on, Thu Fri off')
    expect(previewWords(kpv, '2026-11-30')).toBe('Next 7 days: Mon Tue Wed Thu Fri on, Sat Sun off')
    // weekly: today becomes the injection day; 2 a week keeps its spacing
    expect(reanchoredWeekdays(reta, SAT)).toEqual([6])
    expect(reanchoredWeekdays({ ...reta, frequency: '2xweek', scheduleWeekdays: [1, 4] }, SAT)).toEqual([2, 6])
    expect(reanchoredWeekdays(bpc, SAT)).toBeNull()
  })
  it('Restart from today: the cycle counts from today, the days before keep their cycle', () => {
    const r = restartedPeptide(mots, SUN)
    expect(isDue(r, SUN)).toBe(true)
    expect(isDue(r, '2026-12-26')).toBe(true) // day 28 of the new stretch
    expect(isDue(r, '2026-12-27')).toBe(false)
    // history unchanged: 10 Nov was a rest day before and still is
    expect(isDue(r, '2026-11-10')).toBe(false)
    expect(isDue(r, '2026-10-20')).toBe(true)
    expect(previewDays(r, SUN, 14).every((d) => d.on)).toBe(true)
    // the effects engine sees the restart and rest periods as off periods
    const ev = cycleEvents(r, '2027-01-10')
    expect(ev.find((e) => e.date === '2026-11-03')).toMatchObject({ kind: 'stop' })
    expect(ev.find((e) => e.date === SUN)).toMatchObject({ kind: 'restart', label: 'Restarted' })
    expect(ev.find((e) => e.date === '2026-12-27')).toMatchObject({ kind: 'stop' })
    expect(ev.some((e) => e.date === '2026-12-01')).toBe(false)
  })
})

describe('resting and paused', () => {
  it('the resting card lines; a whole-protocol pause has its own banner', () => {
    const pauses = [
      { id: 'p1', startedOn: '2026-11-20', endsOn: null, endedOn: null, peptideIds: ['bpc157'] },
      { id: 'p2', startedOn: '2026-11-25', endsOn: '2026-12-02', endedOn: null, peptideIds: null },
    ]
    const list = restingList([reta, mots, kpv, bpc], SUN, { pauses })
    expect(list.map((x) => x.line)).toEqual([
      'MOTS-c resting since 3 Nov · planned rest ends 30 Nov',
      'BPC-157 paused since 20 Nov · until you restart',
    ])
  })
  it('rest finished on the first day back, not on a restart day', () => {
    expect(restFinishedOn(mots, '2026-12-01')).toBe(true)
    expect(restFinishedOn(mots, '2026-11-30')).toBe(false)
    expect(restingList([mots], '2026-12-01')[0].line).toBe('MOTS-c rest finished · Restart?')
    expect(restFinishedOn({ ...mots, cycleAnchors: ['2026-12-01'] }, '2026-12-01')).toBe(false)
  })
  it('protocol groups with positions and next due dates', () => {
    const pauses = [{ id: 'p1', startedOn: '2026-11-20', endsOn: '2026-12-05', endedOn: null, peptideIds: ['bpc157'] }]
    const g = protocolGroups([reta, mots, kpv, bpc, { ...kpv, id: 'old', archived: true }], SUN, { pauses, doseLogs: [{ peptideId: 'reta', date: SUN }] })
    expect(g.active.map((x) => x.peptide.id)).toEqual(['reta', 'kpv'])
    expect(g.resting.map((x) => x.peptide.id)).toEqual(['motsc'])
    expect(g.paused.map((x) => x.peptide.id)).toEqual(['bpc157'])
    expect(g.archived).toHaveLength(1)
    expect(g.resting[0].position).toBe('Rest day 27 of 28')
    expect(g.resting[0].nextDue).toBe('2026-12-01')
    expect(g.paused[0].position).toBe('Paused day 10 of 16')
    expect(g.paused[0].nextDue).toBe('2026-12-06')
    // logged today: next week
    expect(g.active[0].nextDue).toBe('2026-12-06')
    expect(positionWords(kpv, '2026-11-25')).toBe('Day 3 of 5 on')
    expect(positionWords(kpv, SAT)).toBe('Off day')
    expect(positionWords(mots, '2026-10-20')).toBe('Day 15 of 28 on')
    expect(nextDue(kpv, SAT)).toBe('2026-11-30')
    expect(planLine(mots, {})).toBe('1 mg, Daily, 4 weeks on then 4 weeks off')
  })
})

// ------------------------------------------------------------------- the store

const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
let useStore
beforeAll(async () => { useStore = (await import('../store/useStore')).default })

describe('logging through the store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0)) // Saturday 9 am
    useStore.setState({ peptides: [{ ...reta }, { ...mots }, { ...kpv }], titration: { reta: { level: 2, levelStartDate: '2026-11-01' } }, doseLogs: [], doseEvents: [], injectionRecords: [], pauses: [], pushes: [], supplementLogs: [], supplements: [{ id: 'mag', name: 'Magnesium', slot: 'PM' }] })
  })
  afterEach(() => vi.useRealTimers())

  it('Just this once on an off day: logged as Extra, the schedule unchanged, counts toward stock and history', () => {
    const r = useStore.getState().logAnything('kpv', {})
    expect(r.extra).toBe(true)
    const s = useStore.getState()
    expect(s.doseLogs).toHaveLength(1)
    expect(s.doseLogs[0]).toMatchObject({ peptideId: 'kpv', extra: true, doseValue: 100, date: SAT })
    expect(s.peptides.find((p) => p.id === 'kpv').scheduleWeekdays).toBeUndefined()
    expect(s.toast.message).toBe('KPV logged as extra')
    expect(s.toast.dwell).toBeUndefined() // every toast is six seconds now
  })
  it('Just this dose leaves the protocol as it is; Make this my new dose changes it from today and records a dose step', () => {
    useStore.getState().logAnything('reta', { doseValue: 8 })
    let s = useStore.getState()
    expect(s.doseLogs[0].doseValue).toBe(8)
    expect(s.doseEvents).toHaveLength(0)
    useStore.getState().logAnything('reta', { doseValue: 8, doseChoice: 'new', titration: 'step' })
    s = useStore.getState()
    expect(s.doseEvents.at(-1)).toMatchObject({ kind: 'override', from: 6, to: 8, date: SAT })
    expect(s.toast.message).toBe('Retatrutide is now 8 mg (80 units) from today')
    // the titration plan stays: 10 and 12 are still ahead
    expect(s.peptides.find((p) => p.id === 'reta').ladder.ceiling).toBe(12)
    // undo takes back the log and the dose change together
    useStore.getState().runUndo()
    s = useStore.getState()
    expect(s.doseLogs).toHaveLength(1)
    expect(s.doseEvents).toHaveLength(0)
  })
  it('replace the titration plan: the ladder becomes the new dose from today', () => {
    useStore.getState().logAnything('reta', { doseValue: 7, doseChoice: 'new', titration: 'replace' })
    const p = useStore.getState().peptides.find((x) => x.id === 'reta')
    expect(p.ladder).toMatchObject({ floor: 7, ceiling: 7, step: 0 })
    expect(useStore.getState().doseEvents.at(-1).note).toBe('Titration plan replaced')
  })
  it('Restart from today ends a rest: today is day 1, recorded as a restart; undo puts it back', () => {
    useStore.getState().logAnything('motsc', { choice: 'restart' })
    let s = useStore.getState()
    const p = s.peptides.find((x) => x.id === 'motsc')
    expect(p.cycleAnchors).toEqual([SAT])
    expect(s.doseLogs[0].extra).toBeUndefined()
    expect(s.doseEvents.some((e) => e.kind === 'restart' && e.date === SAT)).toBe(true)
    useStore.getState().runUndo()
    s = useStore.getState()
    expect(s.peptides.find((x) => x.id === 'motsc').cycleAnchors).toBeUndefined()
    expect(s.doseLogs).toHaveLength(0)
  })
  it('Make today day 1 re-anchors 5 on 2 off', () => {
    useStore.getState().logAnything('kpv', { choice: 'reanchor' })
    const p = useStore.getState().peptides.find((x) => x.id === 'kpv')
    expect(p.scheduleWeekdays).toEqual([0, 1, 2, 3, 6])
    expect(useStore.getState().doseLogs[0].extra).toBeUndefined()
  })
  it('pause until a date or until restarted; a restart ends the pause', () => {
    useStore.getState().pauseCompound('kpv', { until: '2026-12-05' })
    expect(useStore.getState().pauses[0]).toMatchObject({ peptideIds: ['kpv'], endsOn: '2026-12-05' })
    useStore.setState({ pauses: [] })
    useStore.getState().pauseCompound('kpv', {})
    expect(useStore.getState().pauses[0].endsOn).toBeNull()
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0))
    useStore.getState().restartCompound('kpv', {})
    expect(useStore.getState().pauses[0].endedOn).toBe('2026-12-01')
  })
  it('a supplement can be taken again today: a new log, not a toggle', () => {
    useStore.getState().takeSupplement('mag')
    useStore.getState().takeSupplement('mag')
    expect(useStore.getState().supplementLogs).toHaveLength(2)
  })
})

describe('the calendar', () => {
  it('an Extra log gets its own dot; a restart gets a marker', async () => {
    const { buildCalendar } = await import('./calendarView')
    const { dotsFor } = await import('../components/MonthGrid')
    const restarted = { ...mots, cycleAnchors: [SUN] }
    const cal = buildCalendar({
      peptides: [kpv, restarted], doseLogs: [{ id: 'l1', peptideId: 'kpv', date: SAT, extra: true, loggedAt: `${SAT}T09:00:00` }],
      todayStr: SUN, from: SAT, to: SUN,
    })
    expect(cal.byDate[SAT].extra).toBe(1)
    expect(dotsFor(cal.byDate[SAT]).dots.map((d) => d.kind)).toContain('extra')
    expect(cal.byDate[SUN].restarted).toBe(true)
    expect(cal.byDate[SUN].events.find((e) => e.kind === 'restart').text).toBe('MOTS-c, restarted')
  })
})

describe('rest finished: one notification that day', () => {
  it('fires once, on the first day back, and respects the restart setting', async () => {
    const { buildSchedule } = await import('../native/notifySchedule')
    const base = { peptides: [mots], titration: {}, doseLogs: [], supplements: [], supplementLogs: [], skips: [], pushes: [], pauses: [], notificationSettings: { remindOn: 'iphone' } }
    const now = new Date(2026, 10, 29, 12, 0)
    const ids = buildSchedule(base, { now }).map((n) => n.id).filter((id) => id.includes('restfinished'))
    expect(ids).toHaveLength(1)
    expect(ids[0]).toMatch(/restfinished\.2026-12-01$/)
    expect(buildSchedule({ ...base, notificationSettings: { remindOn: 'iphone', restarts: false } }, { now }).some((n) => n.id.includes('restfinished'))).toBe(false)
    // restarted early: no rest left to finish
    expect(buildSchedule({ ...base, peptides: [{ ...mots, cycleAnchors: ['2026-11-29'] }] }, { now }).some((n) => n.id.includes('restfinished'))).toBe(false)
  })
})

describe('the Watch and Siri', () => {
  it('logExtra and restartCompound become store operations, once each (offline queue replays change nothing)', async () => {
    const { applyPendingActions } = await import('../native/actions')
    const state = { peptides: [kpv, mots], supplements: [{ id: 'mag', name: 'Magnesium' }], asNeededItems: [{ id: 'an-dex', name: 'Dexamphetamine', units: ['mg'] }], doseLogs: [], nativeState: { processedActionIds: ['old'] } }
    const plan = applyPendingActions(state, [
      { id: 'a1', type: 'logExtra', at: '2026-11-28T09:00:00.000Z', source: 'watch', payload: { kind: 'peptide', refId: 'kpv', dose: 200, doseChoice: 'new' } },
      { id: 'a2', type: 'logExtra', at: '2026-11-28T09:01:00.000Z', source: 'siri', payload: { kind: 'peptide', refId: 'motsc' } },
      { id: 'a3', type: 'restartCompound', at: '2026-11-28T09:02:00.000Z', source: 'siri', payload: { refId: 'motsc', date: SAT } },
      { id: 'a4', type: 'logExtra', at: '2026-11-28T09:03:00.000Z', source: 'watch', payload: { kind: 'supplement', refId: 'mag' } },
      { id: 'old', type: 'logExtra', at: '2026-11-28T09:04:00.000Z', source: 'watch', payload: { kind: 'peptide', refId: 'kpv' } },
      { id: 'a5', type: 'logExtra', at: '2026-11-28T09:05:00.000Z', source: 'watch', payload: { kind: 'peptide', refId: 'gone' } },
    ])
    expect(plan.ops).toEqual([
      { op: 'logAnything', peptideId: 'kpv', at: '2026-11-28T09:00:00.000Z', doseValue: 200, doseChoice: 'new', source: 'watch' },
      { op: 'logAnything', peptideId: 'motsc', at: '2026-11-28T09:01:00.000Z', doseValue: null, doseChoice: 'once', source: 'siri' },
      { op: 'restart', peptideId: 'motsc', date: SAT },
      { op: 'takeAgain', supplementId: 'mag', at: '2026-11-28T09:03:00.000Z' },
    ])
    expect(plan.ignored).toEqual([{ id: 'old', reason: 'duplicate' }, { id: 'a5', reason: 'missing' }])
  })
  it('the snapshot carries suggested, recent and everything, with the Crown step and units', async () => {
    const { logElseSection } = await import('../native/snapshot')
    const state = { peptides: [reta, mots, kpv], titration: { reta: { level: 2 } }, doseLogs: [{ peptideId: 'motsc', date: '2026-11-27', loggedAt: new Date(2026, 10, 27, 8).toISOString() }], supplements: [], supplementLogs: [], asNeededItems: [], asNeededLogs: [], pushes: [], pauses: [] }
    const le = logElseSection(state, SAT, new Date(2026, 10, 28, 8, 30))
    expect(le.recent.map((e) => e.refId)).toEqual(['motsc'])
    expect(le.suggested.map((e) => e.refId)).toEqual(['motsc'])
    expect(le.all.map((e) => e.name)).toEqual(['KPV', 'MOTS-c', 'Retatrutide'])
    const r = le.all.find((e) => e.refId === 'reta')
    expect(r).toMatchObject({ dose: 6, unit: 'mg', step: 2, unitsPer: 10, line: '6 mg, 60 units', chip: 'Off day · Weekly' })
    expect(le.all.find((e) => e.refId === 'motsc')).toMatchObject({ resting: true, chip: 'Resting since 3 Nov' })
  })
})

describe('Insights: rests, pauses and restarts on the overlays and in effects', () => {
  it('a pause is an off period; a restart shows once a day', async () => {
    const { pauseEvents, oncePerDay } = await import('./useCompounds')
    const ev = pauseEvents(bpc, [{ id: 'p', startedOn: '2026-11-01', endsOn: '2026-11-10', endedOn: null, peptideIds: ['bpc157'] }, { id: 'q', startedOn: '2026-11-01', peptideIds: null }], SUN)
    expect(ev.map((e) => [e.kind, e.date])).toEqual([['stop', '2026-11-01'], ['restart', '2026-11-11']])
    expect(oncePerDay([{ kind: 'restart', date: SUN }, { kind: 'restart', date: SUN }, { kind: 'step-up', date: SUN }])).toHaveLength(2)
  })
})

describe('the snapshot section decodes on the Watch', () => {
  it('dose is a number or null, never a supplement text', async () => {
    const { logElseSection } = await import('../native/snapshot')
    const state = { peptides: [reta], titration: {}, doseLogs: [], supplements: [{ id: 'mag', name: 'Magnesium', dose: '400 mg' }], supplementLogs: [],
      asNeededItems: [{ id: 'an-dex', name: 'Dexamphetamine', units: ['mg'], step: 2.5 }], asNeededLogs: [{ itemId: 'an-dex', amount: 5, unit: 'mg', at: '2026-11-27T08:00:00Z' }], pushes: [], pauses: [] }
    const le = logElseSection(state, SAT, new Date(2026, 10, 28, 9))
    for (const e of le.all) expect(e.dose === null || typeof e.dose === 'number').toBe(true)
    expect(le.all.find((e) => e.refId === 'mag')).toMatchObject({ dose: null, line: '400 mg', unit: null })
    expect(le.all.find((e) => e.refId === 'an-dex')).toMatchObject({ dose: 5, unit: 'mg', step: 2.5, line: 'Last 5 mg' })
  })
  it('an as-needed item from the Watch without an amount takes the last one', async () => {
    const { applyPendingActions } = await import('../native/actions')
    const plan = applyPendingActions({ asNeededItems: [{ id: 'an-dex', units: ['mg'], step: 2.5 }], asNeededLogs: [{ itemId: 'an-dex', amount: 5, unit: 'mg', at: '2026-11-27T08:00:00Z' }] },
      [{ id: 'x', type: 'logExtra', at: '2026-11-28T09:00:00.000Z', source: 'watch', payload: { kind: 'asNeeded', refId: 'an-dex' } }])
    expect(plan.ops[0]).toMatchObject({ op: 'logAsNeeded', amount: 5, unit: 'mg' })
  })
})
