// Stock at a glance: one status word per compound, the order to show them in,
// the sealed vials to draw, and which compounds a count should look at. Pure.
import { addDaysStr } from './schedule'
import { ORDER_DOT_DAYS } from './vials'

/** One word and its colour. Past order-by dates say Overdue, never "Order by" a day gone. */
export const STATUS = {
  expired: { word: 'Expired', tone: 'danger', rank: 0 },
  overdue: { word: 'Overdue', tone: 'danger', rank: 1 },
  now: { word: 'Order now', tone: 'danger', rank: 2 },
  soon: { word: 'Order soon', tone: 'warn', rank: 3 },
  good: { word: 'Good', tone: 'good', rank: 4 },
  none: { word: 'Not tracked', tone: 'quiet', rank: 5 },
}

export function stockStatus(row) {
  if (!row) return 'none'
  if (row.expiry?.expired) return 'expired'
  if (row.untracked || (!row.setUp && !row.blend)) return 'none'
  if (row.out) return 'now'
  if (row.orderByDays != null) {
    if (row.orderByDays < 0) return 'overdue'
    if (row.orderByDays === 0) return 'now'
    if (row.orderByDays <= ORDER_DOT_DAYS) return 'soon'
  }
  if (row.blend && row.canMix === 0 && !row.open) return 'now'
  return 'good'
}

/** Most urgent first: Expired, Overdue, Order now, Order soon, Good; then by order-by date, then name. */
export function sortByUrgency(rows) {
  return [...rows].sort((a, b) => {
    const ra = STATUS[stockStatus(a)].rank
    const rb = STATUS[stockStatus(b)].rank
    if (ra !== rb) return ra - rb
    const da = a.orderBy || '9999'
    const db = b.orderBy || '9999'
    if (da !== db) return da < db ? -1 : 1
    return String(a.name).localeCompare(String(b.name))
  })
}

/** "Overdue since 24 Nov", "Order by 3 Jan", or null. The date itself only lives in Details. */
export function orderByWords(row, shortDate) {
  if (!row?.orderBy || row.untracked) return null
  if (row.out) return 'Order now, none left'
  if (row.orderByDays < 0) return `Overdue since ${shortDate(row.orderBy)}`
  if (row.orderByDays === 0) return 'Order today'
  return `Order by ${shortDate(row.orderBy)}`
}

/**
 * The sealed vials beside the open one: one small vial each, up to `max`,
 * then "+n". Batches of another strength carry their mg.
 */
export function sealedStrip(vials, peptideId, { max = 6, openMg = null } = {}) {
  const batches = vials
    .filter((v) => v.peptideId === peptideId && (v.qtyOnHand || 0) > 0)
    .sort((a, b) => String(a.addedAt || '').localeCompare(String(b.addedAt || '')))
  const total = batches.reduce((n, v) => n + v.qtyOnHand, 0)
  const strengths = new Set(batches.map((v) => v.vialMg))
  const shown = []
  for (const b of batches) {
    for (let i = 0; i < b.qtyOnHand && shown.length < max; i++) {
      shown.push({ key: `${b.id}-${i}`, batchId: b.id, mg: b.vialMg, vendor: b.vendor || '', other: strengths.size > 1 || (openMg != null && b.vialMg !== openMg) })
    }
  }
  return { shown, more: Math.max(0, total - shown.length), total, batches }
}

/**
 * The count check: monthly, from the first Sunday of the month (at the set
 * time) until it is done or skipped that month.
 */
export function monthlyCountDue({ now = new Date(), last = null, time = '18:00', on = true } = {}) {
  if (!on) return false
  const first = firstSunday(now.getFullYear(), now.getMonth())
  const [h, m] = String(time).split(':').map(Number)
  const opens = new Date(first.getFullYear(), first.getMonth(), first.getDate(), h || 0, m || 0, 0, 0)
  if (now.getTime() < opens.getTime()) return false
  return !last || last < ymd(first)
}

export function firstSunday(year, month) {
  const d = new Date(year, month, 1)
  d.setDate(1 + ((7 - d.getDay()) % 7))
  return d
}

/** Is this date the first Sunday of its month? */
export function isFirstSunday(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  return ymd(firstSunday(y, mo - 1)) === `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * Compounds a count should look at: the logs used more than the open vial held
 * (overfill), or nothing has confirmed the shelf in the last 30 days (no count,
 * no stock change). The rest are left out unless asked for.
 */
export function mayBeOff({ rows = [], vials = [], stockAdjustments = [], lastCount = null, today }) {
  const since = addDaysStr(today, -30)
  const counted = lastCount && lastCount >= since
  const touched = new Set(stockAdjustments.filter((a) => (a.date || String(a.at || '').slice(0, 10)) >= since).map((a) => a.peptideId))
  const sealedIds = new Set(vials.filter((v) => (v.qtyOnHand || 0) > 0).map((v) => v.peptideId))
  const out = new Set()
  for (const id of sealedIds) {
    const row = rows.find((r) => r.peptideId === id)
    if (row?.overfillMg > 0) out.add(id)
    else if (!counted && !touched.has(id)) out.add(id)
  }
  return out
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
