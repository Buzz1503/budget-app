import { describe, it, expect } from 'vitest'
import { stockStatus, sortByUrgency, orderByWords, sealedStrip, monthlyCountDue, isFirstSunday, mayBeOff, STATUS } from './stockView'

const row = (over) => ({ peptideId: over.name, name: over.name, setUp: true, untracked: false, out: false, orderBy: '2027-03-01', orderByDays: 60, expiry: null, ...over })
const short = (d) => ({ '2026-11-24': '24 Nov', '2027-07-12': '12 Jul', '2027-01-03': '3 Jan' }[d] || d)

describe('one status word', () => {
  it('Expired beats everything, so an expired vial never reads "Order by" a far date', () => {
    const reta = row({ name: 'Reta', orderBy: '2027-07-12', orderByDays: 194, expiry: { expired: true } })
    expect(STATUS[stockStatus(reta)].word).toBe('Expired')
  })
  it('a past order-by date says Overdue (Test E, 24 Nov)', () => {
    const teste = row({ name: 'Test E', orderBy: '2026-11-24', orderByDays: -36 })
    expect(STATUS[stockStatus(teste)].word).toBe('Overdue')
    expect(orderByWords(teste, short)).toBe('Overdue since 24 Nov')
  })
  it('today is Order now, within the warning window Order soon, else Good', () => {
    expect(stockStatus(row({ name: 'a', orderByDays: 0 }))).toBe('now')
    expect(stockStatus(row({ name: 'a', out: true }))).toBe('now')
    expect(stockStatus(row({ name: 'a', orderByDays: 3 }))).toBe('soon')
    expect(stockStatus(row({ name: 'a', orderByDays: 40 }))).toBe('good')
    expect(stockStatus(row({ name: 'a', untracked: true }))).toBe('none')
    expect(orderByWords(row({ name: 'a', orderBy: '2027-01-03', orderByDays: 4 }), short)).toBe('Order by 3 Jan')
  })
  it('sorts by urgency: Expired, Overdue, Order now, Order soon, Good', () => {
    const rows = [
      row({ name: 'Good' }), row({ name: 'Soon', orderByDays: 5, orderBy: '2027-01-04' }), row({ name: 'Now', out: true }),
      row({ name: 'Over', orderByDays: -2, orderBy: '2026-12-28' }), row({ name: 'Exp', expiry: { expired: true } }),
    ]
    expect(sortByUrgency(rows).map((r) => r.name)).toEqual(['Exp', 'Over', 'Now', 'Soon', 'Good'])
  })
})

describe('the sealed vials beside the open one', () => {
  it('one per vial up to six, then +n, oldest batch first, other strengths marked', () => {
    const vials = [
      { id: 'new', peptideId: 'bpc', vialMg: 5, qtyOnHand: 10, addedAt: '2026-12-01' },
      { id: 'old', peptideId: 'bpc', vialMg: 10, qtyOnHand: 2, addedAt: '2026-01-01' },
      { id: 'x', peptideId: 'other', vialMg: 10, qtyOnHand: 4 },
    ]
    const s = sealedStrip(vials, 'bpc', { openMg: 10 })
    expect(s.total).toBe(12)
    expect(s.shown).toHaveLength(6)
    expect(s.more).toBe(6)
    expect(s.shown[0]).toMatchObject({ batchId: 'old', mg: 10 })
    expect(s.shown[2]).toMatchObject({ batchId: 'new', mg: 5, other: true })
  })
})

describe('the count check is monthly and only lists what may be off', () => {
  it('due from the first Sunday of the month at 6 pm until done that month', () => {
    // January 2027: the first Sunday is the 3rd
    expect(monthlyCountDue({ now: new Date(2027, 0, 3, 17, 59), last: '2026-12-06' })).toBe(false)
    expect(monthlyCountDue({ now: new Date(2027, 0, 3, 18, 0), last: '2026-12-06' })).toBe(true)
    expect(monthlyCountDue({ now: new Date(2027, 0, 20, 9), last: '2026-12-06' })).toBe(true)
    expect(monthlyCountDue({ now: new Date(2027, 0, 20, 9), last: '2027-01-03' })).toBe(false)
    expect(monthlyCountDue({ now: new Date(2027, 0, 20, 9), last: null, on: false })).toBe(false)
    expect(isFirstSunday('2027-01-03')).toBe(true)
    expect(isFirstSunday('2027-01-10')).toBe(false)
  })
  it('lists compounds with overfill or nothing confirming the shelf in 30 days', () => {
    const vials = [{ peptideId: 'a', qtyOnHand: 2 }, { peptideId: 'b', qtyOnHand: 1 }, { peptideId: 'c', qtyOnHand: 3 }, { peptideId: 'd', qtyOnHand: 0 }]
    const rows = [{ peptideId: 'c', overfillMg: 0.4 }]
    const adj = [{ peptideId: 'a', date: '2026-12-29' }]
    expect([...mayBeOff({ rows, vials, stockAdjustments: adj, today: '2026-12-30' })].sort()).toEqual(['b', 'c'])
    expect([...mayBeOff({ rows, vials, stockAdjustments: adj, lastCount: '2026-12-20', today: '2026-12-30' })]).toEqual(['c'])
  })
})
