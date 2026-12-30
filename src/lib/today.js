// Today's screen, worked out without React: which slot to show, what is next
// and how long until it, the due line, the supplements line, when a slot was
// finished, and the days-on-protocol streak. Home.jsx draws these.

import { isDue } from './due'
import { slotOf } from './daily'
import { dueInSlot } from './supplements'
import { addDaysStr } from './schedule'

const pad = (n) => String(n).padStart(2, '0')
const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const at = (date, hhmm) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number)
  const d = new Date(date)
  d.setHours(h || 0, m || 0, 0, 0)
  return d
}

/** The slot on screen when Today opens: AM until 2 pm, then PM. */
export function autoSlot(now = new Date()) {
  return now.getHours() < 14 ? 'AM' : 'PM'
}

/** Swiping the dose list sideways: left goes on to PM, right back to AM. */
export function slotAfterSwipe(slot, dx, threshold = 60) {
  if (Math.abs(dx) < threshold) return slot
  return dx < 0 ? 'PM' : 'AM'
}

/** "2 h 14 m", "14 m", "under a minute". */
export function countdownWords(ms) {
  if (ms == null) return ''
  const min = Math.max(0, Math.ceil(ms / 60000))
  if (min < 1) return 'under a minute'
  const h = Math.floor(min / 60)
  const m = min % 60
  if (!h) return `${m} m`
  return m ? `${h} h ${m} m` : `${h} h`
}

/**
 * What comes next once nothing is due now: the first compound of the next slot
 * that has one (tonight, or tomorrow morning), and when its reminder is.
 * Returns { name, slot, at: Date, date } or null.
 */
export function nextDose({ peptides = [], pushes = [], now = new Date(), times = {}, outstandingNow = 0 }) {
  if (outstandingNow > 0) return null
  const today = dayStr(now)
  const am = times.amTime || '07:00'
  const pm = times.pmTime || '20:00'
  const candidates = [
    { date: today, slot: 'AM', when: at(now, am) },
    { date: today, slot: 'PM', when: at(now, pm) },
    { date: addDaysStr(today, 1), slot: 'AM', when: at(new Date(now.getTime() + 86400000), am) },
    { date: addDaysStr(today, 1), slot: 'PM', when: at(new Date(now.getTime() + 86400000), pm) },
  ]
  for (const c of candidates) {
    if (c.when <= now) continue
    const due = peptides.filter((p) => slotOf(p) === c.slot && isDue(p, c.date, { pushes }))
    if (due.length) return { name: due[0].shortName || due[0].name, slot: c.slot, at: c.when, date: c.date, count: due.length }
  }
  return null
}

/** "7 due" with how many of them were carried over from the morning. */
export function dueLine(nowCount, carriedCount = 0) {
  const n = nowCount + carriedCount
  if (!n) return null
  return { count: n, text: `${n} due`, carried: carriedCount }
}

/** Supplements, topicals and as-needed in one row: "Supplements · 0/5". */
export function supplementsLine(supplements = [], slot, { takenIds = new Set(), skippedIds = new Set() } = {}) {
  const due = dueInSlot(supplements, slot)
  const settled = due.filter((x) => takenIds.has(x.id) || skippedIds.has(x.id))
  const done = due.filter((x) => takenIds.has(x.id)).length
  const total = due.length - due.filter((x) => skippedIds.has(x.id) && !takenIds.has(x.id)).length
  return { due, done, total, allDone: due.length > 0 && settled.length === due.length, outstanding: due.filter((x) => !takenIds.has(x.id) && !skippedIds.has(x.id)) }
}

/** When a finished slot was finished: the latest log or take in it, as "9:42 pm". */
export function slotDoneAt({ doseLogs = [], supplementLogs = [], peptideIds = [], supplementIds = [], date }) {
  const times = [
    ...doseLogs.filter((l) => l.date === date && peptideIds.includes(l.peptideId)).map((l) => l.loggedAt),
    ...supplementLogs.filter((l) => l.date === date && supplementIds.includes(l.supplementId)).map((l) => l.takenAt || l.at),
  ].filter(Boolean).sort()
  if (!times.length) return null
  return new Date(times.at(-1)).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
}

/**
 * Days in a row, ending today, on which every compound that was due got logged
 * (or deliberately skipped). Days with nothing due do not break it or add to it.
 */
export function protocolStreak({ peptides = [], doseLogs = [], skips = [], pushes = [], today, maxDays = 60 }) {
  const logged = new Set(doseLogs.map((l) => `${l.date}|${l.peptideId}`))
  const skipped = new Set(skips.filter((k) => k.kind === 'peptide').map((k) => `${k.date}|${k.peptideId}`))
  let n = 0
  let d = today
  for (let i = 0; i < maxDays; i++, d = addDaysStr(d, -1)) {
    const due = peptides.filter((p) => isDue(p, d, { pushes }))
    if (!due.length) continue
    const all = due.every((p) => logged.has(`${d}|${p.id}`) || skipped.has(`${d}|${p.id}`))
    if (!all) {
      if (d === today) continue // today is still going: it neither counts nor breaks
      break
    }
    n += 1
  }
  return n
}

/** "Wednesday, 30 Dec" */
export function headerDate(now = new Date()) {
  return `${now.toLocaleDateString('en-AU', { weekday: 'long' })}, ${now.getDate()} ${now.toLocaleDateString('en-AU', { month: 'short' })}`
}
