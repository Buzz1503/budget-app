import { describe, it, expect } from 'vitest'
import {
  dosesPerBatch, mgPerDose, mgForDose, concentration, vialsUsed, splitPart, drawMl, blendSummary, summaryLine, recipeLine,
  blendFridgeDays, canMix, recipeOn, partsOfDose, expandBlendLogs, blendCompoundFields, nextBlend, kpvGhkBlend, partsNeedingRecon,
  isPreBlend, blendLabel, suggestName, UNITS_PER_ML,
} from './blends'

const parts = [
  { compoundId: 'kpv', name: 'KPV', mg: 10, sourceVialMg: 10, sourceBacMl: 2 },
  { compoundId: 'ghkcu', name: 'GHK-Cu', mg: 40, sourceVialMg: 100, sourceBacMl: 3 },
]
const b = { waterMl: 3, doseUnits: 15, parts }

describe('the KPV + GHK-Cu blend maths', () => {
  it('10 mg KPV and 40 mg GHK-Cu in 3 ml: 15 units is 500 mcg + 2 mg, 20 doses, 3.33 and 13.33 mg/ml', () => {
    expect(UNITS_PER_ML).toBe(100)
    expect(dosesPerBatch(3, 15)).toBe(20)
    expect(mgPerDose(10, 3, 15)).toBeCloseTo(0.5, 9)
    expect(mgPerDose(40, 3, 15)).toBeCloseTo(2, 9)
    expect(concentration(10, 3)).toBeCloseTo(3.333, 3)
    expect(concentration(40, 3)).toBeCloseTo(13.333, 3)
    expect(vialsUsed(parts[0])).toBe(1)
    expect(vialsUsed(parts[1])).toBeCloseTo(0.4, 9)
    expect(splitPart(parts[1])).toEqual({ whole: 0, drawMg: 40 })
    expect(drawMl(parts[1])).toBe(1.2)
    expect(summaryLine({ ...b })).toBe('15 units = 500 mcg KPV + 2 mg GHK-Cu · 20 doses per blend · uses 1 KPV 10 mg vial + 40 mg of GHK-Cu')
    expect(recipeLine(b)).toBe('Add 1.8 ml water to the KPV 10 mg vial, then draw 40 mg GHK-Cu (1.2 ml of your 100 mg/3 ml vial) into it. 3 ml in all.')
  })
  it('per dose or per vial: either fills in the other', () => {
    expect(mgForDose(0.5, 3, 15)).toBeCloseTo(10, 9)
    expect(mgForDose(2, 3, 15)).toBeCloseTo(40, 9)
    // 20 units in 4 ml: 400 mcg a dose needs 8 mg in the batch
    expect(mgForDose(0.4, 4, 20)).toBeCloseTo(8, 9)
  })
  it('the compound fields: a 50 mg vial in 3 ml at 2.5 mg a dose, so the stock maths needs nothing new', () => {
    const f = blendCompoundFields(b, [{ id: 'kpv', recon: { expiryDays: 30 } }, { id: 'ghkcu', recon: { expiryDays: 28 } }])
    expect(f.ladder).toMatchObject({ floor: 2.5, ceiling: 2.5, unit: 'mg' })
    expect(f.recon).toEqual({ vialMg: 50, bacMl: 3, expiryDays: 28 })
    const s = blendSummary(b)
    expect(s.doses).toBe(20)
    expect(s.perDoseTotalMg).toBeCloseTo(2.5, 9)
    expect(s.doseMl).toBe(0.15)
  })
  it('the shorter fridge life of the parts', () => {
    expect(blendFridgeDays(parts, [{ id: 'kpv', recon: { expiryDays: 30 } }, { id: 'ghkcu', recon: { expiryDays: 21 } }])).toBe(21)
  })
  it('a part drawn from a mixed vial without a known reconstitution is asked for', () => {
    expect(partsNeedingRecon([{ ...parts[1], sourceBacMl: null }]).map((p) => p.name)).toEqual(['GHK-Cu'])
    expect(partsNeedingRecon([{ ...parts[0], sourceBacMl: null }])).toEqual([]) // a whole vial needs no volume
    expect(recipeLine({ ...b, parts: [parts[0], { ...parts[1], sourceBacMl: null }] })).toContain('set its reconstitution to get the volume')
  })
  it('names: suggested from the parts; pre-blends and my blends labelled', () => {
    expect(suggestName(parts)).toBe('KPV + GHK-Cu')
    expect(isPreBlend({ name: 'BPC-157 + TB-500 blend' })).toBe(true)
    expect(blendLabel({ name: 'CJC-1295 no DAC + Ipamorelin' })).toBe('Pre-blend')
    expect(blendLabel({ name: 'KPV + GHK-Cu', blend: { kind: 'mine' } })).toBe('My blend')
    expect(blendLabel({ name: 'KPV' })).toBeNull()
    expect(blendLabel({ name: 'NAD+' })).toBeNull()
  })
})

describe('stock: can mix, whole and partial vials', () => {
  const blendPeptide = { id: 'blend-kpv-ghk', blend: b }
  it('limited by whichever part runs out first', () => {
    const ctx = {
      vials: [
        { id: 'v1', peptideId: 'kpv', vialMg: 10, qtyOnHand: 17 },
        { id: 'v2', peptideId: 'ghkcu', vialMg: 100, qtyOnHand: 3 },
      ],
      openVials: { ghkcu: { peptideId: 'ghkcu', vialMg: 100, activatedAt: '2026-12-01T00:00:00Z', adjustments: [] } },
      doseLogs: [{ peptideId: 'ghkcu', doseValue: 40, unit: 'mg', loggedAt: '2026-12-10T00:00:00Z' }],
    }
    // GHK-Cu: 300 sealed + 60 left in the open vial = 360 mg, 9 batches of 40; KPV 17 batches
    expect(canMix(blendPeptide, ctx)).toBe(9)
    expect(canMix(blendPeptide, { vials: [{ peptideId: 'kpv', vialMg: 10, qtyOnHand: 2 }, { peptideId: 'ghkcu', vialMg: 100, qtyOnHand: 5 }] })).toBe(2)
    expect(canMix({ blend: { ...b, parts: [{ ...parts[0], compoundId: null }] } }, ctx)).toBe(0)
  })
})

describe('logging and versions', () => {
  it('a dose records its parts; each part is counted as well as the blend', () => {
    const v1 = nextBlend(null, { name: 'KPV + GHK-Cu', ...b }, '2026-12-29')
    expect(partsOfDose(v1, 2.5, '2026-12-30')).toEqual([
      { compoundId: 'kpv', name: 'KPV', mg: 0.5, version: 1 },
      { compoundId: 'ghkcu', name: 'GHK-Cu', mg: 2, version: 1 },
    ])
    const logs = expandBlendLogs([{ id: 'l1', peptideId: 'blend', doseValue: 2.5, unit: 'mg', parts: partsOfDose(v1, 2.5, '2026-12-30') }])
    expect(logs.map((l) => [l.peptideId, l.doseValue, l.viaBlend || null])).toEqual([['blend', 2.5, null], ['kpv', 0.5, 'blend'], ['ghkcu', 2, 'blend']])
  })
  it('an edit applies from the next batch; past logs keep the recipe they were made with', () => {
    const v1 = nextBlend(null, { name: 'KPV + GHK-Cu', ...b }, '2026-12-29')
    const v2 = nextBlend(v1, { name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, parts: [parts[0], { ...parts[1], mg: 20 }] }, '2027-01-20')
    expect(v2.version).toBe(2)
    expect(v2.versions).toHaveLength(2)
    expect(recipeOn(v2, '2027-01-05').version).toBe(1)
    expect(recipeOn(v2, '2027-01-25').version).toBe(2)
    expect(partsOfDose(v2, 2.5, '2027-01-05').find((p) => p.name === 'GHK-Cu').mg).toBe(2)
    expect(partsOfDose(v2, 1.5, '2027-01-25').find((p) => p.name === 'GHK-Cu').mg).toBe(1)
  })
  it('the KPV + GHK-Cu blend from the stack', () => {
    const blend = kpvGhkBlend([{ id: 'kpv', name: 'KPV', recon: { vialMg: 10, bacMl: 2 } }, { id: 'ghkcu', name: 'GHK-Cu', recon: { vialMg: 50, bacMl: 2 } }], '2026-12-29')
    expect(blend).toMatchObject({ kind: 'mine', name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15, version: 1 })
    expect(blend.parts.map((p) => [p.compoundId, p.mg, p.sourceVialMg])).toEqual([['kpv', 10, 10], ['ghkcu', 40, 100]])
    // the GHK-Cu 100 mg reconstitution is not known from a 50 mg setting: the builder asks
    expect(blend.parts[1].sourceBacMl).toBeNull()
    expect(summaryLine(blend)).toBe('15 units = 500 mcg KPV + 2 mg GHK-Cu · 20 doses per blend · uses 1 KPV 10 mg vial + 40 mg of GHK-Cu')
  })
})
