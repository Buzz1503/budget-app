// Blends through the store: saved as a compound off the protocol, a batch takes
// its parts out of stock (whole vials and draws), a dose logs its parts, and
// the v28 migration adds the KPV + GHK-Cu blend once.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { remainingMg, stockRows } from './vials'
import { isDue } from './due'

const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
let useStore
let migrateKpvGhkBlend
beforeAll(async () => { const m = await import('../store/useStore'); useStore = m.default; migrateKpvGhkBlend = m.migrateKpvGhkBlend })

const kpv = { id: 'kpv', name: 'KPV', frequency: 'daily', startDate: '2026-09-01', ladder: { floor: 100, step: 0, intervalWeeks: 1, ceiling: 100, unit: 'mcg' }, recon: { vialMg: 10, bacMl: 2, expiryDays: 30 } }
const ghk = { id: 'ghkcu', name: 'GHK-Cu', frequency: 'daily', startDate: '2026-09-01', ladder: { floor: 1, step: 0, intervalWeeks: 1, ceiling: 1, unit: 'mg' }, recon: { vialMg: 100, bacMl: 3, expiryDays: 21 } }
const parts = [
  { compoundId: 'kpv', name: 'KPV', mg: 10, sourceVialMg: 10, sourceBacMl: 2 },
  { compoundId: 'ghkcu', name: 'GHK-Cu', mg: 40, sourceVialMg: 100, sourceBacMl: 3 },
]

describe('blends in the store', () => {
  beforeEach(() => {
    useStore.setState({
      peptides: [{ ...kpv }, { ...ghk }], titration: {}, doseLogs: [], doseEvents: [], runs: {}, stockAdjustments: [], finishedVials: [], vialPrompts: [],
      vials: [
        { id: 'bk', peptideId: 'kpv', vialMg: 10, vendor: 'APS', qtyOnHand: 17, addedAt: '2026-01-01' },
        { id: 'bg', peptideId: 'ghkcu', vialMg: 100, vendor: 'APS', qtyOnHand: 2, addedAt: '2026-01-01' },
      ],
      // 50 mg left in the open GHK-Cu vial
      openVials: { ghkcu: { id: 'og', peptideId: 'ghkcu', vialMg: 100, volumeMl: 3, reconstitutedAt: '2026-12-01', activatedAt: '2026-12-01T00:00:00.000Z', adjustments: [{ id: 'a', mg: -50, reason: 'used' }] } },
      pushes: [], pauses: [],
    })
  })

  it('saved as its own compound, off the protocol: never due, no start or run until it is added', () => {
    const id = useStore.getState().saveBlend({ name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, parts })
    const p = useStore.getState().peptides.find((x) => x.id === id)
    expect(p.blend).toMatchObject({ kind: 'mine', version: 1, waterMl: 3, doseUnits: 15 })
    expect(p.onProtocol).toBe(false)
    expect(p.ladder).toMatchObject({ floor: 2.5, unit: 'mg' })
    expect(p.recon).toEqual({ vialMg: 50, bacMl: 3, expiryDays: 21 })
    expect(isDue(p, '2026-12-30')).toBe(false)
    expect(useStore.getState().doseEvents.filter((e) => e.peptideId === id)).toHaveLength(0)
    useStore.getState().setOnProtocol(id, true)
    expect(useStore.getState().doseEvents.find((e) => e.peptideId === id)?.kind).toBe('start')
  })

  it('a new batch: KPV loses one whole vial; 40 mg GHK-Cu comes out of the open vial, then the next sealed one', () => {
    const id = useStore.getState().saveBlend({ name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, parts })
    const r = useStore.getState().mixBlendBatch(id)
    const s = useStore.getState()
    expect(s.vials.find((v) => v.id === 'bk').qtyOnHand).toBe(16)
    // 50 mg was left: 40 drawn, 10 stays; nothing sealed opened
    expect(remainingMg(s.openVials.ghkcu, s.doseLogs)).toBe(10)
    expect(s.vials.find((v) => v.id === 'bg').qtyOnHand).toBe(2)
    expect(s.openVials[id]).toMatchObject({ vialMg: 50, volumeMl: 3, blendVersion: 1 })
    expect(r.recipe).toBe('Add 1.8 ml water to the KPV 10 mg vial, then draw 40 mg GHK-Cu (1.2 ml of your 100 mg/3 ml vial) into it. 3 ml in all.')
    expect(s.stockAdjustments.some((a) => a.reason === 'mixed into KPV + GHK-Cu')).toBe(true)
    // the next batch: 10 mg left in the open GHK-Cu vial, so a sealed one is opened for the other 30
    useStore.getState().mixBlendBatch(id)
    const s2 = useStore.getState()
    expect(s2.vials.find((v) => v.id === 'bg').qtyOnHand).toBe(1)
    expect(remainingMg(s2.openVials.ghkcu, s2.doseLogs)).toBe(70)
    expect(s2.vials.find((v) => v.id === 'bk').qtyOnHand).toBe(15)
    // undo puts the last batch back exactly
    useStore.getState().runUndo()
    const s3 = useStore.getState()
    expect(s3.vials.find((v) => v.id === 'bg').qtyOnHand).toBe(2)
    expect(remainingMg(s3.openVials.ghkcu, s3.doseLogs)).toBe(10)
  })

  it('a logged dose records its parts; the stock card says how many more can be mixed', () => {
    const id = useStore.getState().saveBlend({ name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, parts })
    useStore.getState().mixBlendBatch(id)
    useStore.getState().logAnything(id, {})
    const log = useStore.getState().doseLogs.find((l) => l.peptideId === id)
    expect(log).toMatchObject({ doseValue: 2.5, unit: 'mg', insulinUnits: 15 })
    expect(log.parts).toEqual([
      { compoundId: 'kpv', name: 'KPV', mg: 0.5, version: 1 },
      { compoundId: 'ghkcu', name: 'GHK-Cu', mg: 2, version: 1 },
    ])
    const s = useStore.getState()
    const row = stockRows({ ...s, todayStr: '2026-12-29' }).find((x) => x.peptideId === id)
    expect(row.blend).toBe(true)
    expect(row.dosesLeft).toBe(19) // 20 doses a batch, one logged
    // GHK-Cu: 10 mg open + 200 sealed = 210, 5 batches of 40; KPV 16 batches
    expect(row.canMix).toBe(5)
  })

  it('an edit applies from the next batch; the open batch keeps logging the recipe it was mixed with', () => {
    const id = useStore.getState().saveBlend({ name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, parts })
    useStore.getState().mixBlendBatch(id)
    useStore.getState().saveBlend({ id, name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, parts: [parts[0], { ...parts[1], mg: 20 }] })
    const p = useStore.getState().peptides.find((x) => x.id === id)
    expect(p.blend.version).toBe(2)
    useStore.getState().logAnything(id, { doseValue: 2.5 })
    const log = useStore.getState().doseLogs.find((l) => l.peptideId === id)
    expect(log.parts.find((x) => x.name === 'GHK-Cu')).toMatchObject({ mg: 2, version: 1 })
  })

  it('v28 adds the KPV + GHK-Cu blend once, off the protocol, asking for the GHK-Cu reconstitution when unknown', () => {
    const s = migrateKpvGhkBlend({ peptides: [{ ...kpv }, { ...ghk, recon: { vialMg: 50, bacMl: 2 } }], titration: {} })
    const b = s.peptides.find((p) => p.id === 'blend-kpv-ghkcu')
    expect(b).toMatchObject({ name: 'KPV + GHK-Cu', onProtocol: false })
    expect(b.blend.parts.map((p) => [p.compoundId, p.mg, p.sourceVialMg, p.sourceBacMl])).toEqual([['kpv', 10, 10, 2], ['ghkcu', 40, 100, null]])
    expect(migrateKpvGhkBlend(s)).toBe(s)
  })
})
