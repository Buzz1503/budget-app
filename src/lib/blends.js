// Blends: several compounds mixed into one vial and drawn as one dose.
//
// A blend is a compound of its own (peptide.blend), so it can be put on the
// protocol, scheduled, cycled, logged and tracked like any other. Its stock
// maths runs on the total mg of its parts: a batch of 10 mg KPV + 40 mg GHK-Cu
// in 3 ml is a 50 mg vial at 16.67 mg/ml, so 15 units (0.15 ml) is 2.5 mg,
// which is 500 mcg KPV + 2 mg GHK-Cu, and the batch holds 20 doses. Every
// existing piece (the open vial, doses left, run-out, the Log button) works
// on that total without knowing it is a blend; each log also records its parts.
//
// peptide.blend = {
//   kind: 'mine' | 'pre',              made here, or a vendor pre-blend
//   waterMl, doseUnits,                the final volume of a batch, the dose on a U-100 syringe
//   parts: [{ compoundId, name, mg, sourceVialMg, sourceBacMl }],
//                                      mg of each part in a batch; the vial it comes from
//   version, versions: [{ version, from, waterMl, doseUnits, parts }]
// }
//
// Pure. Plain arithmetic: no dosing advice.

import { fridgeLifeDays, availableMg, canMix } from './vials'

export { availableMg, canMix }

export const UNITS_PER_ML = 100 // U-100: 100 units = 1 ml
const EPS = 1e-9
const r = (n, dp = 3) => Math.round(n * 10 ** dp) / 10 ** dp

export const isBlend = (p) => !!p?.blend
export const isMyBlend = (p) => p?.blend?.kind === 'mine'
/** A vendor's pre-mixed blend, by its own flag or a name with a + in it (BPC-157 + TB-500, CJC-1295 + Ipamorelin). */
export const isPreBlend = (p) => p?.blend?.kind === 'pre' || (!p?.blend && /[A-Za-z0-9)]\s*\+\s*[A-Za-z0-9(]/.test(String(p?.name || '')))
export const blendLabel = (p) => (isMyBlend(p) ? 'My blend' : isPreBlend(p) ? 'Pre-blend' : null)

/** "KPV + GHK-Cu" */
export function suggestName(parts = []) {
  return parts.map((x) => x.name).filter(Boolean).join(' + ')
}

export const doseMl = (doseUnits) => doseUnits / UNITS_PER_ML

/** Doses in one batch: the volume over one dose's volume. */
export function dosesPerBatch(waterMl, doseUnits) {
  if (!(waterMl > 0) || !(doseUnits > 0)) return 0
  return Math.floor(waterMl / doseMl(doseUnits) + EPS)
}

/** mg of a part in each dose. */
export function mgPerDose(partMg, waterMl, doseUnits) {
  if (!(waterMl > 0)) return 0
  return (partMg * doseMl(doseUnits)) / waterMl
}

/** mg of a part to add to the batch for a wanted amount per dose (the builder's other way round). */
export function mgForDose(perDoseMg, waterMl, doseUnits) {
  if (!(doseUnits > 0)) return 0
  return (perDoseMg * waterMl) / doseMl(doseUnits)
}

/** mg/ml of a part in the mixed blend. */
export const concentration = (partMg, waterMl) => (waterMl > 0 ? partMg / waterMl : 0)

/** How many of the part's vials a batch uses (1, 0.4, 2.5). */
export const vialsUsed = (part) => (part.sourceVialMg > 0 ? part.mg / part.sourceVialMg : null)

/** Whole vials go in as they are; the rest is drawn from a mixed vial. */
export function splitPart(part) {
  const used = vialsUsed(part)
  if (used == null) return { whole: 0, drawMg: part.mg }
  const whole = Math.floor(used + EPS)
  return { whole, drawMg: r(part.mg - whole * part.sourceVialMg, 6) }
}

/** ml to draw from the part's own mixed vial (its reconstitution), or null when that is not known. */
export function drawMl(part, mg = part.mg) {
  if (!(part.sourceVialMg > 0) || !(part.sourceBacMl > 0)) return null
  return r(mg / (part.sourceVialMg / part.sourceBacMl), 3)
}

/** Parts that are drawn from a mixed vial but whose reconstitution is not known: the builder asks for it. */
export function partsNeedingRecon(parts = []) {
  return parts.filter((p) => splitPart(p).drawMg > EPS && drawMl(p, splitPart(p).drawMg) == null)
}

/** Everything the live summary card shows. */
export function blendSummary({ parts = [], waterMl, doseUnits }) {
  const doses = dosesPerBatch(waterMl, doseUnits)
  const totalMg = parts.reduce((t, p) => t + (p.mg || 0), 0)
  const rows = parts.map((p) => ({
    ...p,
    perDoseMg: mgPerDose(p.mg, waterMl, doseUnits),
    mgPerMl: concentration(p.mg, waterMl),
    vials: vialsUsed(p),
    ...splitPart(p),
  }))
  return { doses, totalMg, mgPerMl: concentration(totalMg, waterMl), doseMl: doseMl(doseUnits), perDoseTotalMg: mgPerDose(totalMg, waterMl, doseUnits), rows }
}

/** "500 mcg" under 1 mg, else "2 mg" */
export function amountWords(mg) {
  if (mg == null || !Number.isFinite(mg)) return '–'
  if (mg < 1 - EPS) return `${r(mg * 1000, 1)} mcg`
  return `${r(mg, 2)} mg`
}

/** "15 units = 500 mcg KPV + 2 mg GHK-Cu · 20 doses per blend · uses 1 KPV 10 mg vial + 40 mg of GHK-Cu" */
export function summaryLine(b) {
  const s = blendSummary(b)
  const per = s.rows.map((p) => `${amountWords(p.perDoseMg)} ${p.name}`).join(' + ')
  const uses = s.rows.map((p) => {
    if (p.whole > 0 && p.drawMg < EPS) return `${p.whole} ${p.name} ${r(p.sourceVialMg, 2)} mg ${p.whole === 1 ? 'vial' : 'vials'}`
    if (p.whole > 0) return `${p.whole} ${p.name} ${r(p.sourceVialMg, 2)} mg ${p.whole === 1 ? 'vial' : 'vials'} and ${amountWords(p.drawMg)} more`
    return `${amountWords(p.mg)} of ${p.name}`
  }).join(' + ')
  return `${b.doseUnits} units = ${per} · ${s.doses} doses per blend · uses ${uses}`
}

/**
 * The recipe in one line. "Total water" is the final volume of the batch: the
 * parts drawn in from mixed vials bring their own liquid, so the water added
 * to the base vial is the total less what is drawn in.
 *   "Add 1.8 ml water to the KPV 10 mg vial, then draw 40 mg GHK-Cu (1.2 ml of your 100 mg/3 ml vial) into it. 3 ml in all."
 */
export function recipeLine(b) {
  const parts = b.parts || []
  const split = parts.map((p) => ({ p, ...splitPart(p) }))
  const base = split.find((x) => x.whole > 0) || null
  const draws = split.filter((x) => x.drawMg > EPS)
  const drawn = draws.reduce((t, x) => t + (drawMl(x.p, x.drawMg) || 0), 0)
  const water = r(b.waterMl - drawn, 2)
  const vialWords = (x) => `${x.whole > 1 ? `${x.whole} ` : 'the '}${x.p.name} ${r(x.p.sourceVialMg, 2)} mg ${x.whole > 1 ? 'vials' : 'vial'}`
  const others = split.filter((x) => x !== base && x.whole > 0).map((x) => `add ${vialWords(x)} as powder`)
  const drawWords = draws.map((x) => {
    const ml = drawMl(x.p, x.drawMg)
    return `draw ${amountWords(x.drawMg)} ${x.p.name}${ml != null ? ` (${ml} ml of your ${r(x.p.sourceVialMg, 2)} mg/${r(x.p.sourceBacMl, 2)} ml vial)` : ' (set its reconstitution to get the volume)'} into it`
  })
  if (water < -EPS) return `The parts drawn in come to ${r(drawn, 2)} ml, more than the ${b.waterMl} ml total. Raise the total water.`
  const into = base ? `Add ${water} ml water to ${vialWords(base)}` : `Add ${water} ml water to an empty sterile vial`
  return `${[into, ...others, ...drawWords].join(', then ')}. ${r(b.waterMl, 2)} ml in all.`
}

/** The shortest fridge life of the parts (days), so the batch is used before any of them would go off. */
export function blendFridgeDays(parts = [], peptides = []) {
  const days = parts.map((p) => fridgeLifeDays(peptides.find((x) => x.id === p.compoundId) || null))
  return days.length ? Math.min(...days) : null
}

/** The recipe a log was made with: the version in force on its date. */
export function recipeOn(blend, date) {
  const list = [...(blend?.versions || [])].sort((a, b) => a.from.localeCompare(b.from) || a.version - b.version)
  let found = null
  for (const v of list) if (v.from <= date) found = v
  return found || list[0] || blend
}

/**
 * The parts of one logged dose, from the recipe in force: a dose of 2.5 mg of a
 * 10 + 40 mg blend is 0.5 mg of one and 2 mg of the other.
 */
export function partsOfDose(blend, doseMg, date) {
  const v = recipeOn(blend, date)
  const total = (v?.parts || []).reduce((t, p) => t + (p.mg || 0), 0)
  if (!(total > 0)) return []
  return v.parts.map((p) => ({ compoundId: p.compoundId, name: p.name, mg: r((doseMg * p.mg) / total, 6), version: v.version ?? 1 }))
}

/**
 * Every dose log, with each blend dose also counted under its parts: a virtual
 * log per part (viaBlend set), so effects, Insights and history can count KPV
 * and GHK-Cu as well as the blend. The real logs are unchanged.
 */
export function expandBlendLogs(doseLogs = []) {
  const out = []
  for (const l of doseLogs) {
    out.push(l)
    for (const p of l.parts || []) {
      if (!p.compoundId) continue
      out.push({ ...l, id: `${l.id}:${p.compoundId}`, peptideId: p.compoundId, doseValue: p.mg, unit: 'mg', insulinUnits: null, viaBlend: l.peptideId, parts: undefined })
    }
  }
  return out
}

/** The peptide fields that make a blend a compound: its total-mg ladder and its own reconstitution. */
export function blendCompoundFields(b, peptides = []) {
  const s = blendSummary(b)
  const perDose = r(s.perDoseTotalMg, 6)
  const fridge = blendFridgeDays(b.parts, peptides)
  return {
    ladder: { floor: perDose, step: 0, intervalWeeks: 1, ceiling: perDose, unit: 'mg' },
    recon: { vialMg: r(s.totalMg, 6), bacMl: b.waterMl, expiryDays: fridge ?? 28 },
  }
}

/** The blend record from the builder's state, with its versions: an edit applies from `from` (the next batch). */
export function nextBlend(prev, { name, waterMl, doseUnits, parts, kind = 'mine' }, from) {
  const version = (prev?.version || 0) + 1
  const clean = parts.map((p) => ({ compoundId: p.compoundId || null, name: p.name, mg: r(p.mg, 6), sourceVialMg: p.sourceVialMg ?? null, sourceBacMl: p.sourceBacMl ?? null }))
  const entry = { version, from, waterMl, doseUnits, parts: clean }
  return { kind, name, waterMl, doseUnits, parts: clean, version, versions: [...(prev?.versions || []), entry] }
}

/** The KPV + GHK-Cu blend asked for: 3 ml, 15 units = 500 mcg KPV + 2 mg GHK-Cu, 20 doses a batch. */
export function kpvGhkBlend(peptides = [], from) {
  const find = (re) => peptides.find((p) => !p.blend && re.test(`${p.id} ${p.name}`))
  const kpv = find(/\bkpv\b/i)
  const ghk = find(/ghk/i)
  // the KPV goes in as one whole 10 mg vial; the GHK-Cu is drawn from its 100 mg vial (the stocktake strength)
  const ghkBac = ghk?.recon?.vialMg === 100 && ghk?.recon?.bacMl > 0 ? ghk.recon.bacMl : null
  return nextBlend(null, {
    name: 'KPV + GHK-Cu', waterMl: 3, doseUnits: 15,
    parts: [
      { compoundId: kpv?.id || null, name: 'KPV', mg: 10, sourceVialMg: 10, sourceBacMl: kpv?.recon?.vialMg === 10 ? kpv.recon.bacMl : null },
      { compoundId: ghk?.id || null, name: 'GHK-Cu', mg: 40, sourceVialMg: 100, sourceBacMl: ghkBac },
    ],
  }, from)
}
