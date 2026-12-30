import { describe, it, expect } from 'vitest'
import { autoSlot, slotAfterSwipe, countdownWords, nextDose, dueLine, supplementsLine, slotDoneAt, protocolStreak, headerDate } from './today'

const p = (id, extra = {}) => ({ id, name: id, frequency: 'daily', startDate: '2026-12-01', slot: 'AM', ladder: { floor: 1, step: 0, intervalWeeks: 1, ceiling: 1, unit: 'mg' }, recon: { vialMg: 10, bacMl: 2 }, ...extra })

describe('the slot', () => {
  it('picks itself by the time of day', () => {
    expect(autoSlot(new Date(2026, 11, 30, 8))).toBe('AM')
    expect(autoSlot(new Date(2026, 11, 30, 13, 59))).toBe('AM')
    expect(autoSlot(new Date(2026, 11, 30, 14))).toBe('PM')
    expect(autoSlot(new Date(2026, 11, 30, 21))).toBe('PM')
  })
  it('swipe left goes on to PM, right back to AM, a short drag does nothing', () => {
    expect(slotAfterSwipe('AM', -90)).toBe('PM')
    expect(slotAfterSwipe('PM', 90)).toBe('AM')
    expect(slotAfterSwipe('AM', -20)).toBe('AM')
  })
})

describe('what is next', () => {
  it('counts down to the next slot that has something due', () => {
    const now = new Date(2026, 11, 30, 17, 46)
    const n = nextDose({ peptides: [p('reta', { name: 'Reta', slot: 'PM' })], now, times: { amTime: '07:00', pmTime: '20:00' } })
    expect(n).toMatchObject({ name: 'Reta', slot: 'PM', date: '2026-12-30' })
    expect(countdownWords(n.at - now)).toBe('2 h 14 m')
  })
  it('rolls over to tomorrow morning, and is quiet while something is due now', () => {
    const now = new Date(2026, 11, 30, 21, 0)
    expect(nextDose({ peptides: [p('bpc')], now, times: { amTime: '07:00', pmTime: '20:00' } })).toMatchObject({ slot: 'AM', date: '2026-12-31' })
    expect(nextDose({ peptides: [p('bpc')], now, outstandingNow: 2 })).toBe(null)
  })
  it('words', () => {
    expect(countdownWords(14 * 60000)).toBe('14 m')
    expect(countdownWords(3 * 3600000)).toBe('3 h')
    expect(countdownWords(10000)).toBe('1 m')
    expect(countdownWords(0)).toBe('under a minute')
  })
})

describe('the due line and supplements', () => {
  it('"7 due", counting what was carried from the morning', () => {
    expect(dueLine(5, 2)).toEqual({ count: 7, text: '7 due', carried: 2 })
    expect(dueLine(0, 0)).toBe(null)
  })
  it('supplements: done of total, skipped leave the total, all done once settled', () => {
    const supps = [{ id: 'a', slot: 'AM' }, { id: 'b', slot: 'AM' }, { id: 'c', slot: 'AM' }, { id: 'd', slot: 'PM' }]
    const l1 = supplementsLine(supps, 'AM', { takenIds: new Set(['a']), skippedIds: new Set(['b']) })
    expect(l1).toMatchObject({ done: 1, total: 2, allDone: false })
    expect(l1.outstanding.map((x) => x.id)).toEqual(['c'])
    const l2 = supplementsLine(supps, 'AM', { takenIds: new Set(['a', 'c']), skippedIds: new Set(['b']) })
    expect(l2).toMatchObject({ done: 2, total: 2, allDone: true })
    expect(supplementsLine(supps, 'PM').total).toBe(1)
  })
})

describe('a finished slot and the streak', () => {
  it('"PM done 9:42 pm" from the last log in the slot', () => {
    const at = new Date(2026, 11, 30, 21, 42).toISOString()
    expect(slotDoneAt({ doseLogs: [{ peptideId: 'reta', date: '2026-12-30', loggedAt: new Date(2026, 11, 30, 20, 5).toISOString() }, { peptideId: 'ss31', date: '2026-12-30', loggedAt: at }], peptideIds: ['reta', 'ss31'], date: '2026-12-30' })).toBe('9:42 pm')
  })
  it('counts days with everything due logged or skipped; today in progress neither counts nor breaks', () => {
    const peptides = [p('bpc')]
    const days = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29']
    const doseLogs = days.map((d) => ({ peptideId: 'bpc', date: d }))
    expect(protocolStreak({ peptides, doseLogs, today: '2026-12-30' })).toBe(7)
    expect(protocolStreak({ peptides, doseLogs: doseLogs.filter((l) => l.date !== '2026-12-26'), today: '2026-12-30' })).toBe(3)
    expect(protocolStreak({ peptides, doseLogs: doseLogs.filter((l) => l.date !== '2026-12-26'), skips: [{ kind: 'peptide', peptideId: 'bpc', date: '2026-12-26' }], today: '2026-12-30' })).toBe(7)
  })
  it('the header date', () => {
    expect(headerDate(new Date(2026, 11, 30))).toBe('Wednesday, 30 Dec')
  })
})
