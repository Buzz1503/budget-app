// A stocktake: the sealed vials counted on the shelf, applied as a count
// adjustment. Matched by compound, strength and vendor (case and spelling
// forgiven: "Epithalon (AEDG)" is Epitalon). Sealed stock not on the list is
// set to 0, never deleted. Open vials are not touched. Pure: the plan is worked
// out here and the store applies it (with an undo).

export const STOCKTAKE_2026_12_29 = {
  id: 'stocktake-2026-12-29',
  date: '2026-12-29',
  label: 'Stocktake 29 Dec 2026',
  items: [
    { compound: 'BPC-157', mg: 10, vendor: 'APS', count: 27 },
    { compound: 'BPC-157', mg: 10, vendor: 'ERP', count: 8 },
    { compound: 'BPC-157 + TB-500', mg: 20, label: '10 mg/10 mg', preBlend: true, vendor: 'QSC', count: 16 },
    { compound: 'DSIP', mg: 5, vendor: 'APS', count: 5 },
    { compound: 'Epitalon', mg: 10, vendor: 'QSC', count: 18 },
    { compound: 'GHK-Cu', mg: 100, vendor: 'APS', count: 7 },
    { compound: 'GHK-Cu', mg: 100, vendor: 'ERP', count: 9 },
    { compound: 'KPV', mg: 10, vendor: 'APS', count: 17 },
    { compound: 'MOTS-c', mg: 40, vendor: 'APS', count: 5 },
    { compound: 'NAD+', mg: 500, vendor: 'APS', count: 8 },
    { compound: 'NAD+', mg: 500, vendor: 'ERP', count: 9 },
    { compound: 'Retatrutide', mg: 10, vendor: 'APS', count: 29 },
    { compound: 'Retatrutide', mg: 20, vendor: 'APS', count: 6 },
    { compound: 'Semax', mg: 10, vendor: 'APS', count: 7 },
    { compound: 'TB-500', mg: 10, vendor: 'QSC', count: 18 },
    { compound: 'Tesamorelin', mg: 10, vendor: 'APS', count: 6 },
    { compound: 'Tesamorelin', mg: 10, vendor: 'ERP', count: 10 },
    { compound: 'Tirzepatide', mg: 20, vendor: 'ERP', count: 10 },
  ],
}

// spellings that mean the same compound
const ALIASES = {
  epithalon: 'epitalon', epithalonaedg: 'epitalon', epitalonaedg: 'epitalon', aedg: 'epitalon',
  thymosinbeta4: 'tb500', tb4: 'tb500', tb500thymosinbeta4: 'tb500',
  nad: 'nad+', motsc: 'motsc', ghkcu: 'ghkcu', copperpeptide: 'ghkcu',
  bpc157tb500: 'bpc157+tb500', bpctb: 'bpc157+tb500', wolverine: 'bpc157+tb500',
  reta: 'retatrutide', tirz: 'tirzepatide',
}

/** One key per compound, whatever the spelling: "BPC-157 + TB-500 (pre-blend)", "bpc157 / tb500 blend" → "bpc157+tb500". */
export function compoundKey(name) {
  const s = String(name || '').toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+(\.\d+)?\s*(mg|mcg)\b(\s*\/\s*\d+(\.\d+)?\s*(mg|mcg)\b)?/g, '')
    .replace(/\bpre-?blend\b|\bblend\b/g, '')
    .replace(/\s*\/\s*/g, '+')
  const parts = s.split('+').map((x) => x.replace(/[^a-z0-9]/g, '')).filter(Boolean)
  const canon = (x) => ALIASES[x] || x
  if (parts.length > 1) {
    const key = parts.map(canon).sort().join('+')
    return ALIASES[key.replace(/\+/g, '')] || key
  }
  return canon(parts[0] || '')
}

const vendorKey = (v) => String(v || '').trim().toLowerCase()

/** Does a batch's strength match the stocktake's? A pre-blend may be written as its total (20) or per part (10). */
function strengthMatches(item, vialMg) {
  if (Math.abs((vialMg || 0) - item.mg) < 1e-6) return true
  return !!item.preBlend && Math.abs((vialMg || 0) * 2 - item.mg) < 1e-6
}

/** The compound in the stack for a stocktake line, or null (it will be created, stock only). */
export function findCompound(peptides, item) {
  const key = compoundKey(item.compound)
  return peptides.find((p) => compoundKey(p.name) === key || compoundKey(p.id) === key || (p.libraryId && compoundKey(p.libraryId) === key)) || null
}

/** Totals by vendor and overall, from a list of { vendor, count }. */
export function vendorTotals(lines) {
  const by = {}
  let total = 0
  for (const l of lines) {
    if (!(l.count > 0)) continue
    const v = String(l.vendor || '').trim() || 'No vendor'
    by[v] = (by[v] || 0) + l.count
    total += l.count
  }
  return { by, total }
}

/** Has a batch any history worth keeping: ever opened, a certificate, a lot number? */
export function batchHasHistory(batch, { openVials = {}, finishedVials = [] } = {}) {
  if (batch.lot || batch.coaKey) return true
  if (Object.values(openVials).some((o) => o?.batchId === batch.id)) return true
  return finishedVials.some((f) => f.batchId === batch.id)
}

/**
 * The plan: each line matched to a batch (or a batch to create), the batches
 * not on the list set to 0, empty duplicates without history to remove, and
 * the before and after per compound and per vendor.
 */
export function planStocktake(state, take = STOCKTAKE_2026_12_29) {
  const peptides = state.peptides || []
  const vials = state.vials || []
  const ctx = { openVials: state.openVials || {}, finishedVials: state.finishedVials || [] }
  const createCompounds = []
  const updates = new Map() // batchId → new count
  const renames = new Map() // batchId → the stocktake's spelling of the vendor
  const createBatches = []
  const matched = new Set()

  for (const item of take.items) {
    let p = findCompound(peptides, item)
    let pid = p?.id || null
    if (!p) {
      const already = createCompounds.find((c) => compoundKey(c.name) === compoundKey(item.compound))
      if (already) pid = already.id
      else {
        pid = `stock-${compoundKey(item.compound).replace(/[^a-z0-9]/g, '-')}`
        createCompounds.push({ id: pid, name: item.compound, preBlend: !!item.preBlend, vialMg: item.mg })
      }
    }
    const same = vials.filter((v) => v.peptideId === pid && strengthMatches(item, v.vialMg) && vendorKey(v.vendor) === vendorKey(item.vendor))
    if (same.length) {
      // the first keeps the count; any others with the same key are duplicates and go to 0
      updates.set(same[0].id, item.count)
      if (same[0].vendor !== item.vendor) renames.set(same[0].id, item.vendor)
      same.forEach((v) => matched.add(v.id))
      for (const d of same.slice(1)) updates.set(d.id, 0)
    } else {
      createBatches.push({ peptideId: pid, vialMg: item.mg, vendor: item.vendor, count: item.count, compound: item.compound, label: item.label || null })
    }
  }

  // sealed stock not on the list: set to 0, never deleted
  const zeroed = []
  for (const v of vials) {
    if (matched.has(v.id)) continue
    updates.set(v.id, 0)
    if ((v.qtyOnHand || 0) > 0 || !v.vendor) zeroed.push({ batchId: v.id, peptideId: v.peptideId, name: peptides.find((p) => p.id === v.peptideId)?.name || v.peptideId, vialMg: v.vialMg, vendor: v.vendor || '', from: v.qtyOnHand || 0 })
  }

  // empty rows left after the merge, with no history: removed (kept when they have history)
  const remove = []
  const after = (v) => (updates.has(v.id) ? updates.get(v.id) : v.qtyOnHand || 0)
  for (const v of vials) {
    if (after(v) > 0 || batchHasHistory(v, ctx)) continue
    const twin = vials.some((w) => w.id !== v.id && w.peptideId === v.peptideId && Math.abs((w.vialMg || 0) - (v.vialMg || 0)) < 1e-6 && vendorKey(w.vendor) === vendorKey(v.vendor) && (after(w) > 0 || matched.has(w.id)))
      || createBatches.some((c) => c.peptideId === v.peptideId && Math.abs(c.vialMg - (v.vialMg || 0)) < 1e-6 && vendorKey(c.vendor) === vendorKey(v.vendor))
    // a duplicate of a row that stays, or a vendor-less "Expected 0" placeholder
    if (twin || !v.vendor) remove.push(v.id)
  }

  // before and after, per compound and strength, vendors inside
  const nameOf = (pid) => peptides.find((p) => p.id === pid)?.name || createCompounds.find((c) => c.id === pid)?.name || pid
  const rowsBy = new Map()
  const add = (pid, mg, vendor, from, to) => {
    const k = `${pid}|${mg}`
    if (!rowsBy.has(k)) rowsBy.set(k, { peptideId: pid, name: nameOf(pid), mg, vendors: [], from: 0, to: 0 })
    const r = rowsBy.get(k)
    const existing = r.vendors.find((x) => vendorKey(x.vendor) === vendorKey(vendor))
    if (existing) { existing.from += from; existing.to += to } else r.vendors.push({ vendor: vendor || '', from, to })
    r.from += from; r.to += to
  }
  const vendorOf = (v) => renames.get(v.id) || v.vendor
  for (const v of vials) add(v.peptideId, v.vialMg, vendorOf(v), v.qtyOnHand || 0, after(v))
  for (const c of createBatches) add(c.peptideId, c.vialMg, c.vendor, 0, c.count)
  const rows = [...rowsBy.values()].filter((r) => r.from || r.to || r.vendors.some((x) => x.from || x.to))
    .sort((a, b) => a.name.localeCompare(b.name) || a.mg - b.mg)
  for (const r of rows) r.vendors.sort((a, b) => a.vendor.localeCompare(b.vendor))

  const beforeLines = vials.map((v) => ({ vendor: v.vendor, count: v.qtyOnHand || 0 }))
  const afterLines = [...vials.filter((v) => !remove.includes(v.id)).map((v) => ({ vendor: vendorOf(v), count: after(v) })), ...createBatches.map((c) => ({ vendor: c.vendor, count: c.count }))]
  return {
    id: take.id, date: take.date, label: take.label,
    createCompounds, createBatches, updates: [...updates].map(([batchId, to]) => ({ batchId, to, ...(renames.has(batchId) ? { vendor: renames.get(batchId) } : {}) })), zeroed, remove, rows,
    before: vendorTotals(beforeLines), after: vendorTotals(afterLines), listed: vendorTotals(take.items),
  }
}
