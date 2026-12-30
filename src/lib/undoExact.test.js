// Undo puts back exactly what was there: the log, the stock, the vial and the
// schedule, for every action the elite pass touches. Each test takes a
// snapshot of the data, does the thing, presses Undo, and compares.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
let useStore
let todayStr
beforeAll(async () => { const m = await import('../store/useStore'); useStore = m.default; todayStr = m.todayStr })

const DATA = ['peptides', 'titration', 'doseLogs', 'injectionRecords', 'skips', 'supplementLogs', 'vials', 'openVials', 'finishedVials', 'stockAdjustments', 'runs', 'doseEvents', 'pushes', 'pauses', 'cycleAnchors']
const data = () => { const s = useStore.getState(); return JSON.parse(JSON.stringify(Object.fromEntries(DATA.map((k) => [k, s[k] ?? null])))) }
const undo = () => useStore.getState().runUndo()

const pep = (id, name, extra = {}) => ({ id, name, frequency: 'daily', startDate: '2026-06-01', startedOn: '2026-06-01', slot: 'AM', timing: 'Morning', route: 'SubQ', ladder: { floor: 2, step: 0, intervalWeeks: 1, ceiling: 2, unit: 'mg' }, recon: { vialMg: 10, bacMl: 2, expiryDays: 28 }, ...extra })

beforeEach(() => {
  const t = todayStr()
  useStore.setState({
    peptides: [pep('reta', 'Retatrutide'), pep('bpc', 'BPC-157', { slot: 'PM' }), pep('ghk', 'GHK-Cu', { cycleOnDays: 28, cycleOffDays: 28, startDate: '2026-01-01' })],
    supplements: [{ id: 'fish', name: 'Fish oil', slot: 'AM', form: 'capsule' }],
    titration: { reta: { level: 0, levelStartDate: '2026-06-01' }, bpc: { level: 0, levelStartDate: '2026-06-01' }, ghk: { level: 0, levelStartDate: '2026-01-01' } },
    doseLogs: [], injectionRecords: [], reactions: [], skips: [], supplementLogs: [], pushes: [], pauses: [], cycleAnchors: {},
    runs: {}, doseEvents: [], finishedVials: [], stockAdjustments: [], vialPrompts: [], lastVialChange: null, undoAudit: [], toast: null,
    vials: [
      { id: 'b1', peptideId: 'reta', vialMg: 10, vendor: 'APS', qtyOnHand: 3, qtyPurchased: 3, addedAt: '2026-01-01T00:00:00Z' },
      { id: 'b2', peptideId: 'bpc', vialMg: 10, vendor: 'APS', qtyOnHand: 2, qtyPurchased: 2, addedAt: '2026-01-01T00:00:00Z' },
    ],
    openVials: {
      reta: { id: 'o1', peptideId: 'reta', batchId: 'b1', vialMg: 10, volumeMl: 2, reconstitutedAt: '2026-01-01', activatedAt: '2026-01-01T00:00:00.000Z', adjustments: [] },
    },
    settings: { ...useStore.getState().settings, haptics: false },
  })
  void t
})

describe('undo restores the exact previous state', () => {
  it('log (a tap or a swipe right)', () => {
    const before = data()
    useStore.getState().logDose('reta')
    expect(useStore.getState().doseLogs).toHaveLength(1)
    undo()
    expect(data()).toEqual(before)
  })
  it('skip (a swipe left)', () => {
    const before = data()
    useStore.getState().skipMany(['reta'])
    expect(useStore.getState().toast.message).toBe('Skipped Retatrutide')
    undo()
    expect(data()).toEqual(before)
  })
  it('Log all: the whole batch, one undo', () => {
    const before = data()
    useStore.getState().logMany(['reta', 'bpc'], ['fish'])
    expect(useStore.getState().doseLogs).toHaveLength(2)
    expect(useStore.getState().supplementLogs).toHaveLength(1)
    undo()
    expect(data()).toEqual(before)
  })
  it('a logged row: Undo after the toast is gone, and the undo of that undo', () => {
    useStore.getState().logDose('reta')
    useStore.getState().dismissToast()
    const logged = data()
    useStore.getState().undoRowLog('reta')
    expect(useStore.getState().doseLogs).toHaveLength(0)
    expect(useStore.getState().undoAudit.at(-1).message).toMatch(/Retatrutide/)
    undo()
    expect(data()).toEqual(logged)
  })
  it('change time', () => {
    useStore.getState().logDose('reta')
    const logged = data()
    const id = useStore.getState().doseLogs[0].id
    useStore.getState().setLogTime(id, new Date(2026, 11, 30, 7, 15).toISOString())
    expect(useStore.getState().doseLogs[0].loggedAt).toBe(new Date(2026, 11, 30, 7, 15).toISOString())
    undo()
    expect(data()).toEqual(logged)
  })
  it('change the dose on a logged row (the log, not the protocol)', () => {
    useStore.getState().logDose('reta')
    const logged = data()
    const id = useStore.getState().doseLogs[0].id
    expect(useStore.getState().setLogDose(id, 1.5)).toBe(true)
    expect(useStore.getState().doseLogs[0].doseValue).toBe(1.5)
    expect(useStore.getState().peptides.find((p) => p.id === 'reta').ladder.floor).toBe(2)
    undo()
    expect(data()).toEqual(logged)
  })
  it('change dose (Make this my new dose while logging)', () => {
    const before = data()
    useStore.getState().logAnything('reta', { doseValue: 3, doseChoice: 'new' })
    expect(useStore.getState().peptides.find((p) => p.id === 'reta').ladder.floor).not.toBe(2)
    undo()
    expect(data().peptides).toEqual(before.peptides)
    expect(data().doseLogs).toEqual(before.doseLogs)
    expect(data().titration).toEqual(before.titration)
  })
  it('restart a resting compound', () => {
    const before = data()
    const r = useStore.getState().restartCompound('ghk', { from: todayStr() })
    expect(r).toBeTruthy()
    undo()
    expect(data().peptides).toEqual(before.peptides)
    expect(data().cycleAnchors).toEqual(before.cycleAnchors)
  })
  it('stock + and −', () => {
    const before = data()
    useStore.getState().bumpSealed('reta', 1)
    expect(useStore.getState().vials.find((v) => v.id === 'b1').qtyOnHand).toBe(4)
    undo()
    expect(data()).toEqual(before)
    useStore.getState().bumpSealed('reta', -1)
    expect(useStore.getState().vials.find((v) => v.id === 'b1').qtyOnHand).toBe(2)
    undo()
    expect(data()).toEqual(before)
  })
  it('open a sealed vial (tap the vial)', () => {
    const before = data()
    useStore.getState().openSealedVial('bpc')
    expect(useStore.getState().openVials.bpc).toBeTruthy()
    expect(useStore.getState().vials.find((v) => v.id === 'b2').qtyOnHand).toBe(1)
    expect(useStore.getState().toast.message).toBe('Opened BPC-157 10 mg')
    undo()
    expect(data()).toEqual(before)
  })
  it('bin an expired vial and open a new one, one tap, one undo', () => {
    const before = data()
    useStore.getState().binAndOpen('reta')
    expect(useStore.getState().openVials.reta.id).not.toBe('o1')
    expect(useStore.getState().finishedVials).toHaveLength(1)
    undo()
    expect(data()).toEqual(before)
  })
  it('try something new, just today', () => {
    const before = data()
    const id = useStore.getState().tryCompound({ refId: 'kpv-test', name: 'KPV test', dose: 500, unit: 'mcg', mode: 'today' })
    expect(useStore.getState().peptides.find((p) => p.id === id).onProtocol).toBe(false)
    expect(useStore.getState().doseLogs.find((l) => l.peptideId === id)).toMatchObject({ extra: true, doseValue: 500 })
    undo()
    expect(data()).toEqual(before)
  })
  it('every undo lands in the hidden audit trail', () => {
    useStore.getState().logDose('reta')
    undo()
    expect(useStore.getState().undoAudit.map((e) => e.message)).toEqual(['Retatrutide logged'])
  })
  it('a tapped vial opens mixed the way the last one was, without a recipe sheet; a chosen batch goes first', () => {
    useStore.setState({ vials: [...useStore.getState().vials, { id: 'b3', peptideId: 'bpc', vialMg: 5, vendor: 'Other', qtyOnHand: 1, qtyPurchased: 1, addedAt: '2026-12-01T00:00:00Z' }] })
    useStore.getState().openSealedVial('bpc', { batchId: 'b3' })
    const s = useStore.getState()
    expect(s.openVials.bpc).toMatchObject({ batchId: 'b3', vialMg: 5, reconstitutedAt: todayStr() })
    expect(s.openVials.bpc.needsMixing).toBeFalsy()
    expect(s.lastVialChange).toBe(null)
    expect(s.vials.find((v) => v.id === 'b3').qtyOnHand).toBe(0)
    expect(s.vials.find((v) => v.id === 'b2').qtyOnHand).toBe(2)
  })
})
