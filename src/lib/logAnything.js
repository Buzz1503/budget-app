// Log anything, any day. Pure: the store's state goes in, rows and words come
// out. Every log still goes through the store's logging actions (stock,
// titration, tenure, cycles, effects); this only decides what to offer, how
// to describe it, and what an off-schedule log can do to the schedule.

import { parseISO, format } from 'date-fns'
import { isDue, isResting, isCycled } from './due'
import { cyclePhase, addDaysStr, daysBetween, currentRung } from './schedule'
import { scheduledWeekdaySet, needsProtocolSetup, weekdayOf, slotOf } from './daily'
import { isPausedOn, pauseOn, coversDate } from './pauses'
import { displayName } from './naming'

export const LOG_ANYTHING = { suggested: 4, recent: 8, lookbackDays: 60, hourSpread: 2, recentDays: 3 }

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const short = (d) => (d ? format(parseISO(d), 'd MMM') : '')

/** "7:40 am" */
export function clockWords(iso) {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const h = d.getHours()
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

export const FREQ_WORDS = { weekly: 'Weekly', '2xweek': '2 a week', '3xweek': '3 a week', '5on2off': '5 on 2 off', daily: 'Daily', nightly: 'Nightly' }

// common short names people type
const ALIASES = {
  retatrutide: ['reta', 'ret'], 'mots-c': ['mots', 'motsc'], 'bpc-157': ['bpc', 'bpc157'], 'tb-500': ['tb', 'tb500', 'tb4'],
  tirzepatide: ['tirz', 'tirzep', 'mounjaro'], semaglutide: ['sema', 'ozempic'], 'ghk-cu': ['ghk'], 'ss-31': ['ss31'],
  dexamphetamine: ['dex', 'dexies'], temazepam: ['temaz', 'tem'], diazepam: ['valium', 'dia'], restavit: ['doxylamine'],
  magnesium: ['mag', 'mg'], phosphatidylserine: ['ps'], tesamorelin: ['tesa'], semax: ['sem'], selank: ['sel'], epithalon: ['epi', 'epitalon'],
  'nad+': ['nad'], ipamorelin: ['ipa'], 'cjc-1295': ['cjc'],
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9+]/g, '')

/** The words a row can be found by: its names, its short name, and the common aliases. */
export function aliasesFor(name, shortName = '') {
  const out = new Set([norm(name), norm(shortName)])
  for (const w of String(name).toLowerCase().split(/[\s(),/]+/)) if (w) out.add(norm(w))
  const lower = String(name).toLowerCase()
  for (const [k, v] of Object.entries(ALIASES)) if (lower.includes(k) || norm(lower).includes(norm(k))) for (const a of v) out.add(a)
  out.delete('')
  return [...out]
}

/** Partial names and aliases: "mots", "Reta", "BPC", "TB". */
export function matches(item, query) {
  const q = norm(query)
  if (!q) return true
  return item.aliases.some((a) => a.startsWith(q) || (q.length >= 3 && a.includes(q)))
}

/** Where a compound stands on a date, as the chip on its row (null when it is simply due). */
export function peptideStatus(p, date, { pushes = [], pauses = [], doseLogs = [] } = {}) {
  const today = doseLogs.filter((l) => l.peptideId === p.id && l.date === date).sort((a, b) => String(a.loggedAt).localeCompare(String(b.loggedAt)))
  const logged = today.length ? today[today.length - 1] : null
  if (needsProtocolSetup(p)) return { kind: 'setup', chip: 'Set your protocol', logged }
  if (isPausedOn(pauses, p.id, date)) {
    const pause = pauseOn(pauses, p.id, date)
    const until = pause?.endsOn ? `, until ${short(pause.endsOn)}` : ''
    return { kind: 'paused', chip: `Paused${until}`, since: pause?.startedOn || null, until: pause?.endsOn || null, logged, pauseId: pause?.id || null }
  }
  if (isResting(p, date)) {
    const ph = cyclePhase(p, date)
    const since = addDaysStr(date, -(ph.dayOfPhase - 1))
    return { kind: 'resting', chip: `Resting since ${short(since)}`, since, until: addDaysStr(ph.backOn, -1), backOn: ph.backOn, logged }
  }
  if (logged) return { kind: 'logged', chip: `Already logged ${clockWords(logged.loggedAt)}`, logged }
  if (!isDue(p, date, { pushes })) return { kind: 'off', chip: `Off day · ${FREQ_WORDS[p.frequency] || 'not today'}`, logged }
  return { kind: 'due', chip: null, logged }
}

/** "Already logged 7:40 am" on top of any other state, for the confirm card. */
export function alreadyLine(status) {
  return status?.logged ? `Already logged at ${clockWords(status.logged.loggedAt)}` : null
}

/**
 * Every row the sheet can offer: compounds (any state), supplements and
 * as-needed items, plus today's draw-together groups as one row each.
 */
export function stackItems(state, date, { groups = [], unitsOf = () => null } = {}) {
  const { peptides = [], titration = {}, supplements = [], supplementLogs = [], asNeededItems = [], asNeededLogs = [], doseLogs = [], pushes = [], pauses = [] } = state
  const items = []
  for (const p of peptides.filter((x) => !x.archived)) {
    const status = peptideStatus(p, date, { pushes, pauses, doseLogs })
    const dose = needsProtocolSetup(p) ? null : currentRung(p, titration[p.id]).dose
    items.push({
      key: `p:${p.id}`, kind: 'peptide', id: p.id, name: displayName(p), fullName: p.name, aliases: aliasesFor(p.name, p.shortName),
      dose, unit: p.ladder?.unit || 'mg', units: dose == null ? null : unitsOf(p, dose), slot: slotOf(p), status,
    })
  }
  for (const s of supplements.filter((x) => !x.archived)) {
    const today = supplementLogs.filter((l) => l.supplementId === s.id && l.date === date).at(-1)
    items.push({
      key: `s:${s.id}`, kind: 'supplement', id: s.id, name: s.name, aliases: aliasesFor(s.name), dose: s.dose || null, slot: s.slot || 'AM',
      status: today ? { kind: 'logged', chip: `Already taken ${clockWords(today.takenAt)}`, logged: { loggedAt: today.takenAt } } : { kind: 'due', chip: null },
    })
  }
  for (const a of asNeededItems.filter((x) => !x.archived)) {
    const today = asNeededLogs.filter((l) => l.itemId === a.id && String(l.at).slice(0, 10) === date).sort((x, y) => String(x.at).localeCompare(String(y.at))).at(-1)
    items.push({
      key: `a:${a.id}`, kind: 'asNeeded', id: a.id, name: a.name, aliases: aliasesFor(a.name, a.short), slot: a.slot || 'PM',
      status: today ? { kind: 'logged', chip: `Already taken ${clockWords(today.at)}`, logged: { loggedAt: today.at } } : { kind: 'due', chip: null },
    })
  }
  for (const g of groups) {
    const members = g.itemIds.map((id) => items.find((i) => i.kind === 'peptide' && i.id === id)).filter(Boolean)
    if (members.length < 2) continue
    items.push({ key: `g:${g.id}`, kind: 'group', id: g.id, name: members.map((m) => m.name).join(' + '), memberIds: members.map((m) => m.id), aliases: members.flatMap((m) => m.aliases), slot: g.slot, status: { kind: 'due', chip: 'Draw together' }, units: members.reduce((t, m) => t + (m.units || 0), 0) })
  }
  return items
}

/** Every log of anything, as { key, at } for ranking. */
export function allLogs(state) {
  const out = []
  for (const l of state.doseLogs || []) if (l.loggedAt && !l.backfilled) out.push({ key: `p:${l.peptideId}`, at: l.loggedAt })
  for (const l of state.supplementLogs || []) if (l.takenAt && !l.backfilled) out.push({ key: `s:${l.supplementId}`, at: l.takenAt })
  for (const l of state.asNeededLogs || []) if (l.at) out.push({ key: `a:${l.itemId}`, at: l.at })
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Suggested now: what you usually log at this time of day and on this day of
 * the week, plus what you logged in the last few days but not today. Nothing
 * already logged today, nothing already in today's due list.
 */
export function suggestions(items, logs, now = new Date(), { exclude = new Set() } = {}) {
  const nowMs = now.getTime()
  const hour = now.getHours() + now.getMinutes() / 60
  const dow = now.getDay()
  const todayKey = format(now, 'yyyy-MM-dd')
  const score = new Map()
  for (const l of logs) {
    const t = new Date(l.at)
    const days = (nowMs - t.getTime()) / 86400000
    if (days < 0 || days > LOG_ANYTHING.lookbackDays) continue
    if (format(t, 'yyyy-MM-dd') === todayKey) continue
    const dh = Math.abs(t.getHours() + t.getMinutes() / 60 - hour)
    const hourW = Math.exp(-Math.min(dh, 24 - dh) / LOG_ANYTHING.hourSpread)
    const dayW = t.getDay() === dow ? 1.5 : 1
    let w = hourW * dayW * Math.exp(-days / 30)
    if (days <= LOG_ANYTHING.recentDays) w += 0.5
    score.set(l.key, (score.get(l.key) || 0) + w)
  }
  return items
    .filter((i) => i.kind !== 'group' && score.get(i.key) > 0 && i.status?.kind !== 'logged' && !exclude.has(i.key))
    .sort((a, b) => score.get(b.key) - score.get(a.key) || a.name.localeCompare(b.name))
    .slice(0, LOG_ANYTHING.suggested)
}

/** The last 8 different things logged. */
export function recentItems(items, logs) {
  const byKey = new Map(items.map((i) => [i.key, i]))
  const out = []
  for (const l of logs) {
    const item = byKey.get(l.key)
    if (item && !out.includes(item)) out.push(item)
    if (out.length >= LOG_ANYTHING.recent) break
  }
  return out
}

/** Everything in the stack, alphabetical (groups first, they are the quickest). */
export function everything(items) {
  return [...items].sort((a, b) => (a.kind === 'group' ? -1 : 0) - (b.kind === 'group' ? -1 : 0) || a.name.localeCompare(b.name))
}

// ------------------------------------------------------------ the schedule

/**
 * What an off-schedule log can also do. The first is the default.
 *   once      Just this once: logged as Extra, the schedule stays
 *   restart   Restart from today: ends a rest or a pause, today is day 1
 *   reanchor  Make today day 1: moves the weekday pattern so today starts the next on block
 */
export function offScheduleOptions(status, peptide) {
  if (!status || status.kind === 'due' || status.kind === 'setup') return []
  if (status.kind === 'logged') return []
  if (status.kind === 'paused' || status.kind === 'resting') return ['once', 'restart']
  if (status.kind === 'off' && patternOf(peptide)) return ['once', 'reanchor']
  return ['once']
}

export const OPTION_WORDS = { once: 'Just this once', restart: 'Restart from today', reanchor: 'Make today day 1' }

/** A weekday pattern that can be moved (5 on 2 off, 2 or 3 a week, weekly); null for daily. */
export function patternOf(p) {
  if (!p || p.frequency === 'daily' || p.frequency === 'nightly') return null
  const set = scheduledWeekdaySet(p)
  return set.size > 0 && set.size < 7 ? set : null
}

/**
 * The pattern moved so `date` is day 1 of an on block: the days keep their
 * spacing from the start of a block (the first on day after an off day).
 */
export function reanchoredWeekdays(p, date) {
  const set = patternOf(p)
  if (!set) return null
  const days = [...set].sort((a, b) => a - b)
  const start = days.find((d) => !set.has((d + 6) % 7)) ?? days[0]
  const offsets = days.map((d) => (d - start + 7) % 7)
  const today = weekdayOf(date)
  return [...new Set(offsets.map((o) => (today + o) % 7))].sort((a, b) => a - b)
}

/** The compound as it would be after a restart from `date` (a cycle restarts on that day). */
export function restartedPeptide(p, date) {
  if (!isCycled(p)) return p
  return { ...p, cycleAnchors: [...new Set([...(p.cycleAnchors || []), date])].sort() }
}

/** "Next 7 days: Mon Tue Wed Thu Fri on, Sat Sun off" */
export function previewWords(p, from, days = 7, { pushes = [], pauses = [] } = {}) {
  const on = []
  const off = []
  for (let i = 0; i < days; i++) {
    const d = addDaysStr(from, i)
    ;(isDue(p, d, { pushes, pauses }) ? on : off).push(WEEKDAY[weekdayOf(d)])
  }
  const label = days === 7 ? 'Next 7 days' : `Next ${days} days`
  if (!off.length) return `${label}: on every day`
  if (!on.length) return `${label}: off every day`
  return `${label}: ${on.join(' ')} on, ${off.join(' ')} off`
}

/** The next 14 days as dots, for the restart sheet. */
export function previewDays(p, from, days = 14, { pushes = [], pauses = [] } = {}) {
  return Array.from({ length: days }, (_, i) => {
    const d = addDaysStr(from, i)
    return { date: d, day: WEEKDAY[weekdayOf(d)], on: isDue(p, d, { pushes, pauses }) }
  })
}

// ------------------------------------------------------- resting and paused

/**
 * The resting card's line for each compound resting or paused on a date.
 * A cycled rest says when it began and when it is planned to end; on the
 * first day back the line says the rest is finished.
 */
export function restingList(peptides = [], date, { pauses = [] } = {}) {
  const out = []
  for (const p of peptides.filter((x) => !x.archived && !needsProtocolSetup(x))) {
    const name = displayName(p)
    // a pause of the whole protocol has its own banner; only a compound's own pause shows here
    const pause = pauses.find((x) => x.peptideIds?.includes(p.id) && coversDate(x, date))
    if (pause) {
      out.push({ id: p.id, kind: 'paused', name, since: pause.startedOn, until: pause.endsOn || null, pauseId: pause.id,
        line: `${name} paused since ${short(pause.startedOn)} · ${pause.endsOn ? `until ${short(pause.endsOn)}` : 'until you restart'}` })
      continue
    }
    if (isResting(p, date)) {
      const ph = cyclePhase(p, date)
      const since = addDaysStr(date, -(ph.dayOfPhase - 1))
      const ends = addDaysStr(ph.backOn, -1)
      out.push({ id: p.id, kind: 'resting', name, since, until: ends, backOn: ph.backOn, line: `${name} resting since ${short(since)} · planned rest ends ${short(ends)}` })
      continue
    }
    // the first day back after a planned rest
    if (isCycled(p) && restFinishedOn(p, date)) out.push({ id: p.id, kind: 'finished', name, line: `${name} rest finished · Restart?` })
  }
  return out
}

/** True on the first day of an on stretch that follows a rest (not the very first stretch, not a restart). */
export function restFinishedOn(p, date) {
  if (!isCycled(p)) return false
  const prev = addDaysStr(date, -1)
  return isResting(p, prev) && !isResting(p, date) && !(p.cycleAnchors || []).includes(date)
}

/** The plan in one line: "0.5 mg, 5 on 2 off, 8 weeks on then 4 off". */
export function planLine(p, tState) {
  const dose = needsProtocolSetup(p) ? null : currentRung(p, tState).dose
  const parts = []
  if (dose != null) parts.push(`${dose} ${p.ladder?.unit || ''}`.trim())
  parts.push(FREQ_WORDS[p.frequency] || p.frequency || 'Daily')
  if (isCycled(p)) parts.push(`${weeksOrDays(p.cycleOnDays)} on then ${weeksOrDays(p.cycleOffDays)} off`)
  return parts.join(', ')
}
const weeksOrDays = (n) => (n % 7 === 0 ? `${n / 7} ${n / 7 === 1 ? 'week' : 'weeks'}` : `${n} ${n === 1 ? 'day' : 'days'}`)

// --------------------------------------------------------------- protocol

/** A vendor's pre-mixed blend by its name: "BPC-157 + TB-500", "CJC-1295 no DAC + Ipamorelin". */
export const isPreBlendName = (name) => /[A-Za-z0-9)]\s*\+\s*[A-Za-z0-9(]/.test(String(name || ''))

/** Where a compound is today: "Day 3 of 5 on", "Rest day 12 of 28", "Day 40 of 56 on", or null for an ongoing daily. */
export function positionWords(p, date, { pauses = [] } = {}) {
  if (needsProtocolSetup(p)) return null
  const pause = pauseOn(pauses, p.id, date)
  if (pause && pause.peptideIds) return `Paused day ${daysBetween(pause.startedOn, date) + 1}${pause.endsOn ? ` of ${daysBetween(pause.startedOn, pause.endsOn) + 1}` : ''}`
  if (isCycled(p)) {
    const ph = cyclePhase(p, date)
    if (ph.phase === 'rest') return `Rest day ${ph.dayOfPhase} of ${ph.phaseLength}`
    if (ph.phase === 'on') return `Day ${ph.dayOfPhase} of ${ph.phaseLength} on`
    if (ph.phase === 'before') return `Starts ${short(p.startDate)}`
  }
  const set = patternOf(p)
  if (set && set.size > 1) {
    // inside a run of consecutive on weekdays: which day of how many
    const wd = weekdayOf(date)
    if (!set.has(wd)) return 'Off day'
    let first = wd
    while (set.has((first + 6) % 7) && (first + 6) % 7 !== wd) first = (first + 6) % 7
    let len = 0
    for (let d = first; set.has(d % 7) && len < 7; d++) len++
    return `Day ${((wd - first + 7) % 7) + 1} of ${len} on`
  }
  return null
}

/** The next day it is due, from `from` (the day after when it is logged today). */
export function nextDue(p, from, { pushes = [], pauses = [] } = {}, limit = 120) {
  for (let i = 0; i < limit; i++) {
    const d = addDaysStr(from, i)
    if (isDue(p, d, { pushes, pauses })) return d
  }
  return null
}

/** Protocol groups: Active, Resting, Paused, Archived, each with its position and next due date. */
export function protocolGroups(peptides = [], date, { pushes = [], pauses = [], doseLogs = [] } = {}) {
  const groups = { active: [], resting: [], paused: [], blends: [], stock: [], archived: [] }
  for (const p of peptides) {
    if (p.archived) { groups.archived.push({ peptide: p, position: null, nextDue: null }); continue }
    // blends (made here or a vendor's pre-blend) together under Blends, whatever their state
    if (p.blend || isPreBlendName(p.name)) {
      groups.blends.push({ peptide: p, position: p.onProtocol === false ? 'Not on your protocol' : positionWords(p, date, { pauses }), nextDue: needsProtocolSetup(p) ? null : nextDue(p, date, { pushes, pauses }) })
      continue
    }
    if (p.onProtocol === false) { groups.stock.push({ peptide: p, position: 'Stock only', nextDue: null }); continue }
    const loggedToday = doseLogs.some((l) => l.peptideId === p.id && l.date === date)
    const row = { peptide: p, position: positionWords(p, date, { pauses }), nextDue: needsProtocolSetup(p) ? null : nextDue(p, loggedToday ? addDaysStr(date, 1) : date, { pushes, pauses }) }
    const pause = pauseOn(pauses, p.id, date)
    if (pause && pause.peptideIds) groups.paused.push(row)
    else if (isResting(p, date)) groups.resting.push(row)
    else groups.active.push(row)
  }
  return groups
}
