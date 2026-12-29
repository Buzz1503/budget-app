import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { planStocktake, compoundKey, vendorTotals, STOCKTAKE_2026_12_29 } from './stocktake'

const p = (id, name, extra = {}) => ({ id, name, frequency: 'daily', startDate: '2026-06-01', ladder: { floor: 1, step: 0, intervalWeeks: 1, ceiling: 1, unit: 'mg' }, recon: { vialMg: 10, bacMl: 2 }, ...extra })
const v = (id, peptideId, vialMg, vendor, qtyOnHand, extra = {}) => ({ id, peptideId, vialMg, vendor, qtyOnHand, qtyPurchased: qtyOnHand, addedAt: '2026-06-01T00:00:00Z', ...extra })

// a stack like the one on the phone: some batches match, some are spelt differently, some are not on the list
const base = () => ({
  peptides: [
    p('bpc157', 'BPC-157'), p('epithalon', 'Epithalon (AEDG)'), p('bpctb', 'BPC-157 + TB-500 blend', { recon: { vialMg: 20, bacMl: 2 } }),
    p('cjcipa', 'CJC-1295 no DAC + Ipamorelin'), p('ghkcu', 'GHK-Cu'), p('kpv', 'KPV'), p('retatrutide', 'Retatrutide'), p('teste', 'Testosterone Enanthate'),
    p('dsip', 'DSIP'), p('motsc', 'MOTS-c'), p('nad', 'NAD+'), p('semax', 'Semax'), p('tesamorelin', 'Tesamorelin'),
  ],
  vials: [
    v('b1', 'bpc157', 10, 'aps', 20),
    v('b2', 'bpc157', 10, 'Emmy', 3),
    v('b3', 'epithalon', 10, 'QSC', 4),
    v('b4', 'bpctb', 20, 'QSC', 10),
    v('b5', 'cjcipa', 10, 'APS', 5),
    v('b6', 'ghkcu', 100, 'APS', 2),
    v('b7', 'ghkcu', 100, 'ERP', 0),
    v('b8', 'ghkcu', 100, 'ERP', 0), // an empty duplicate, no history
    v('b9', 'kpv', 10, '', 0), // a vendor-less "Expected 0" row
    v('b10', 'retatrutide', 10, 'APS', 12, { lot: 'L-22' }),
    v('b11', 'teste', 250, 'Pharma', 2),
    v('b12', 'ghkcu', 50, 'Emmy', 0, { lot: 'G-1' }), // empty, but with history: kept
  ],
  openVials: { teste: { id: 'ot', peptideId: 'teste', batchId: 'b11', vialMg: 250, activatedAt: '2026-12-01T00:00:00Z', adjustments: [] } },
  finishedVials: [],
})

describe('the stocktake list itself', () => {
  it('reproduces the totals: APS 117, ERP 46, QSC 52, 215', () => {
    const t = vendorTotals(STOCKTAKE_2026_12_29.items)
    expect(t.by).toEqual({ APS: 117, ERP: 46, QSC: 52 })
    expect(t.total).toBe(215)
  })
  it('aliases: one key per compound, whatever the spelling', () => {
    expect(compoundKey('Epithalon (AEDG)')).toBe('epitalon')
    expect(compoundKey('Epitalon')).toBe('epitalon')
    expect(compoundKey('BPC-157 + TB-500 (pre-blend) 20 mg')).toBe(compoundKey('BPC-157/TB-500 10 mg/10 mg'))
    expect(compoundKey('BPC-157 + TB-500 blend')).toBe('bpc157+tb500')
    expect(compoundKey('TB-500 (Thymosin Beta-4)')).toBe('tb500')
    expect(compoundKey('NAD+')).toBe('nad+')
    expect(compoundKey('nad')).toBe('nad+')
    expect(compoundKey('GHK-Cu')).toBe(compoundKey('ghk cu'))
  })
})

describe('the plan', () => {
  it('after the stocktake the totals are exactly APS 117, ERP 46, QSC 52, 215', () => {
    const plan = planStocktake(base())
    expect(plan.after.by).toEqual({ APS: 117, ERP: 46, QSC: 52 })
    expect(plan.after.total).toBe(215)
  })
  it('matches case-insensitively and by alias; creates what does not exist (stock only)', () => {
    const plan = planStocktake(base())
    const to = Object.fromEntries(plan.updates.map((u) => [u.batchId, u.to]))
    expect(to.b1).toBe(27) // "aps" = APS
    expect(to.b3).toBe(18) // Epithalon (AEDG) = Epitalon
    expect(to.b4).toBe(16) // the pre-blend, written as 20 mg
    expect(to.b6).toBe(7)
    expect(to.b7).toBe(9)
    expect(to.b10).toBe(29)
    expect(plan.createCompounds.map((c) => c.name).sort()).toEqual(['TB-500', 'Tirzepatide'])
    expect(plan.createBatches.map((c) => `${c.compound} ${c.vialMg} ${c.vendor} ${c.count}`).sort()).toContain('Tirzepatide 20 ERP 10')
  })
  it('stock not on the list is set to 0, not deleted, and listed', () => {
    const plan = planStocktake(base())
    const to = Object.fromEntries(plan.updates.map((u) => [u.batchId, u.to]))
    expect(to.b2).toBe(0)
    expect(to.b5).toBe(0)
    expect(to.b11).toBe(0)
    expect(plan.zeroed.map((z) => `${z.name} ${z.vendor || 'no vendor'} ${z.from}`)).toEqual([
      'BPC-157 Emmy 3', 'CJC-1295 no DAC + Ipamorelin APS 5', 'KPV no vendor 0', 'Testosterone Enanthate Pharma 2',
    ])
    expect(plan.remove).not.toContain('b2')
    expect(plan.remove).not.toContain('b5')
  })
  it('empty duplicates without history go; a row with history stays', () => {
    const plan = planStocktake(base())
    expect(plan.remove.sort()).toEqual(['b8', 'b9'])
    expect(plan.remove).not.toContain('b12')
  })
  it('before and after per compound, vendors inside', () => {
    const plan = planStocktake(base())
    const ghk = plan.rows.find((r) => r.name === 'GHK-Cu' && r.mg === 100)
    expect(ghk).toMatchObject({ from: 2, to: 16 })
    expect(ghk.vendors).toEqual([{ vendor: 'APS', from: 2, to: 7 }, { vendor: 'ERP', from: 0, to: 9 }])
  })
})

// ------------------------------------------------------------------ the store

const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, val) => mem.set(k, String(val)), removeItem: (k) => mem.delete(k) }
let useStore
beforeAll(async () => { useStore = (await import('../store/useStore')).default })

describe('applying it', () => {
  beforeEach(() => useStore.setState({ ...base(), titration: {}, stockAdjustments: [], stocktakes: [], doseLogs: [], vialPrompts: [] }))
  it('applies, keeps it in the stock history, leaves open vials alone; Tirzepatide is stock only; undo restores', () => {
    const openBefore = useStore.getState().openVials
    useStore.getState().applyStocktake()
    const s = useStore.getState()
    expect(vendorTotals(s.vials.map((x) => ({ vendor: x.vendor, count: x.qtyOnHand }))).by).toMatchObject({ APS: 117, ERP: 46, QSC: 52 })
    expect(s.vials.reduce((n, x) => n + x.qtyOnHand, 0)).toBe(215)
    expect(s.openVials).toBe(openBefore)
    expect(s.stockAdjustments.every((a) => a.reason === 'Stocktake 29 Dec 2026' && a.date === '2026-12-29')).toBe(true)
    expect(s.stocktakes[0]).toMatchObject({ label: 'Stocktake 29 Dec 2026' })
    expect(s.stocktakes[0].removed.map((x) => x.id).sort()).toEqual(['b8', 'b9'])
    const tirz = s.peptides.find((x) => x.name === 'Tirzepatide')
    expect(tirz.onProtocol).toBe(false)
    expect(s.peptides.find((x) => x.name === 'TB-500').onProtocol).toBe(false)
    expect(s.vials.find((x) => x.id === 'b2').qtyOnHand).toBe(0) // set to 0, still there
    useStore.getState().runUndo()
    const u = useStore.getState()
    expect(u.vials).toEqual(base().vials)
    expect(u.peptides.some((x) => x.name === 'Tirzepatide')).toBe(false)
    expect(u.stocktakes).toEqual([])
  })
})
