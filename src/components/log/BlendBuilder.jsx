import { useMemo, useState } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import useStore from '../../store/useStore'
import Modal from '../ui/Modal'
import { useLogSheet } from '../../lib/nav'
import { displayName } from '../../lib/naming'
import { REFERENCE_COMPOUNDS } from '../../lib/reference'
import {
  suggestName, mgForDose, mgPerDose, vialsUsed, summaryLine, recipeLine, partsNeedingRecon, amountWords, blendSummary, blendFridgeDays,
} from '../../lib/blends'

const soft = { color: 'var(--text-2)' }
const muted = { color: 'var(--text-3)' }
const r = (n, dp = 3) => Math.round(n * 10 ** dp) / 10 ** dp
const num = (v) => { const x = Number(String(v).replace(',', '.')); return Number.isFinite(x) ? x : 0 }

function Stepper({ label, value, step, min = step, onChange, unit, testid }) {
  return (
    <div className="flex items-center gap-3" data-testid={testid}>
      <span className="min-w-0 flex-1 text-[15px] font-medium">{label}</span>
      <button onClick={() => onChange(Math.max(min, r(value - step)))} aria-label={`Less ${label}`} className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: 'var(--surface-sunk)' }}><Minus size={15} /></button>
      <span className="w-20 text-center text-[17px] font-semibold tabular-nums">{value}{unit ? ` ${unit}` : ''}</span>
      <button onClick={() => onChange(r(value + step))} aria-label={`More ${label}`} className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: 'var(--surface-sunk)' }}><Plus size={15} /></button>
    </div>
  )
}

/** One part: the vial it comes from, and either mg in the vial or an amount per dose (the other is filled in). */
function PartRow({ part, waterMl, doseUnits, onChange, onRemove, needsRecon }) {
  const perDose = mgPerDose(part.mg, waterMl, doseUnits)
  const used = vialsUsed(part)
  const input = 'w-24 rounded-[10px] px-3 py-2 tabular-nums'
  const style = { background: 'var(--surface-sunk)', color: 'var(--text)' }
  return (
    <div className="space-y-2 py-3" data-testid="blend-part">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[15px] font-semibold">{part.name}</p>
        <button onClick={onRemove} aria-label={`Remove ${part.name}`} className="p-1" style={muted}><X size={16} /></button>
      </div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup">
        {[['vial', 'Amount in the vial'], ['dose', 'Amount per dose']].map(([id, label]) => (
          <button key={id} role="radio" aria-checked={part.mode === id} onClick={() => onChange({ mode: id })} data-testid={`blend-mode-${id}`}
            className="min-h-[32px] rounded-full px-3 text-xs font-bold"
            style={part.mode === id ? { background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)' } : { background: 'var(--surface-sunk)', color: 'var(--text-3)' }}>{label}</button>
        ))}
      </div>
      {part.mode === 'vial' ? (
        <label className="flex items-center gap-2 text-[14px] font-medium">
          <input inputMode="decimal" value={part.mgText ?? r(part.mg)} onChange={(e) => onChange({ mgText: e.target.value, mg: num(e.target.value) })} className={input} style={style} data-testid="blend-part-mg" /> mg in the vial
          <span className="ml-auto tabular-nums" style={soft}>{amountWords(perDose)} a dose</span>
        </label>
      ) : (
        <label className="flex items-center gap-2 text-[14px] font-medium">
          <input inputMode="decimal" value={part.doseText ?? r(perDose * (part.doseUnit === 'mcg' ? 1000 : 1))} onChange={(e) => onChange({ doseText: e.target.value, mg: mgForDose(num(e.target.value) / (part.doseUnit === 'mcg' ? 1000 : 1), waterMl, doseUnits) })} className={input} style={style} data-testid="blend-part-dose" />
          <select value={part.doseUnit || 'mcg'} onChange={(e) => onChange({ doseUnit: e.target.value, doseText: undefined })} className="rounded-[10px] px-2 py-2 text-sm" style={style}><option>mcg</option><option>mg</option></select>
          <span className="ml-auto tabular-nums" style={soft}>{r(part.mg, 2)} mg in the vial</span>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium" style={soft}>
        <label className="flex items-center gap-1">From a
          <input inputMode="decimal" value={part.sourceVialMg ?? ''} onChange={(e) => onChange({ sourceVialMg: num(e.target.value) || null })} className="w-16 rounded-[10px] px-2 py-1 tabular-nums" style={style} aria-label={`${part.name} vial strength`} data-testid="blend-part-vial" /> mg vial
        </label>
        <span className="tabular-nums">{used != null ? `uses ${used === Math.round(used) ? `${used} ${used === 1 ? 'vial' : 'vials'}` : `${r(used, 2)} of a vial`}` : ''}</span>
      </div>
      {(needsRecon || part.sourceBacMl != null) && (
        <label className="flex items-center gap-1 text-[13px] font-medium" style={needsRecon ? { color: 'var(--warn)' } : soft} data-testid="blend-part-recon">
          {needsRecon ? `How much water is in your ${part.sourceVialMg || ''} mg ${part.name} vial?` : 'Its vial is mixed with'}
          <input inputMode="decimal" value={part.sourceBacMl ?? ''} onChange={(e) => onChange({ sourceBacMl: num(e.target.value) || null })} className="w-16 rounded-[10px] px-2 py-1 tabular-nums" style={style} aria-label={`${part.name} water`} /> ml
        </label>
      )}
    </div>
  )
}

/** Make your own blend: one screen, the maths live. */
export default function BlendBuilder() {
  const blendId = useLogSheet((s) => s.blendId)
  const hide = useLogSheet((s) => s.hideSheets)
  const peptides = useStore((s) => s.peptides)
  const saveBlend = useStore((s) => s.saveBlend)
  const editing = blendId && blendId !== 'new' ? peptides.find((p) => p.id === blendId) : null
  const b0 = editing?.blend
  const [waterMl, setWater] = useState(b0?.waterMl ?? 3)
  const [doseUnits, setUnits] = useState(b0?.doseUnits ?? 15)
  const [parts, setParts] = useState(() => (b0?.parts || []).map((p) => ({ ...p, mode: 'vial' })))
  const [name, setName] = useState(editing?.name ?? '')
  const [touchedName, setTouchedName] = useState(!!editing)
  const [adding, setAdding] = useState('')
  const shownName = touchedName ? name : suggestName(parts)

  // the stack first (the vial strengths you have), then the reference library
  const choices = useMemo(() => {
    const own = peptides.filter((p) => !p.blend && !p.archived).map((p) => ({ key: `p:${p.id}`, compoundId: p.id, name: displayName(p), vialMg: p.recon?.vialMg ?? null, bacMl: p.recon?.bacMl ?? null }))
    const known = new Set(own.map((x) => x.name.toLowerCase()))
    const lib = REFERENCE_COMPOUNDS.filter((c) => !known.has(String(c.name).toLowerCase())).map((c) => ({ key: `r:${c.id}`, compoundId: null, refId: c.id, name: c.name, vialMg: null, bacMl: null }))
    return [...own, ...lib]
  }, [peptides])

  const addPart = (key) => {
    const c = choices.find((x) => x.key === key)
    if (!c) return
    setParts((ps) => [...ps, { compoundId: c.compoundId, name: c.name, mg: c.vialMg || 0, sourceVialMg: c.vialMg, sourceBacMl: c.bacMl, mode: 'vial' }])
    setAdding('')
  }
  const update = (i, patch) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  const recon = partsNeedingRecon(parts)
  const valid = parts.length >= 2 && parts.every((p) => p.mg > 0) && waterMl > 0 && doseUnits > 0 && shownName.trim()
  const b = { name: shownName, waterMl, doseUnits, parts }
  const sum = blendSummary(b)
  const fridge = blendFridgeDays(parts, peptides)
  const unlinked = parts.filter((p) => !p.compoundId)

  return (
    <Modal open onClose={hide} title={editing ? `Edit ${editing.name}` : 'Make a blend'}>
      <div className="space-y-4" data-testid="blend-builder">
        <label className="block">
          <span className="text-[13px] font-semibold" style={muted}>Name</span>
          <input value={shownName} onChange={(e) => { setTouchedName(true); setName(e.target.value) }} placeholder="Named from its parts"
            className="mt-1 w-full rounded-[10px] px-3 py-2 text-[15px]" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="blend-name" />
        </label>
        <Stepper label="Total water" unit="ml" value={waterMl} step={0.5} onChange={setWater} testid="blend-water" />
        <Stepper label="Dose" unit="units" value={doseUnits} step={1} onChange={setUnits} testid="blend-units" />
        <p className="-mt-2 text-[13px] font-medium tabular-nums" style={muted}>{r(doseUnits / 100, 3)} ml on a U-100 syringe (100 units = 1 ml)</p>

        <div className="card rows px-4 py-1" data-testid="blend-parts">
          {parts.map((p, i) => (
            <PartRow key={`${p.name}-${i}`} part={p} waterMl={waterMl} doseUnits={doseUnits} needsRecon={recon.includes(p)}
              onChange={(patch) => update(i, patch)} onRemove={() => setParts((ps) => ps.filter((_, j) => j !== i))} />
          ))}
          <label className="flex items-center gap-2 py-3 text-[15px] font-semibold">
            <Plus size={16} style={soft} />
            <select value={adding} onChange={(e) => addPart(e.target.value)} className="min-w-0 flex-1 rounded-[10px] px-2 py-2 text-sm" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="blend-add">
              <option value="">Add a compound</option>
              {choices.map((c) => <option key={c.key} value={c.key}>{c.name}{c.vialMg ? ` (${c.vialMg} mg vial)` : ''}</option>)}
            </select>
          </label>
        </div>

        {parts.length > 0 && (
          <div className="card p-4" data-testid="blend-summary">
            <p className="text-[13px] font-semibold" style={muted}>Summary</p>
            <p className="mt-1 text-[15px] font-semibold leading-snug tabular-nums" data-testid="blend-summary-line">{summaryLine(b)}</p>
            <ul className="mt-2 space-y-0.5 text-[13px] font-medium tabular-nums" style={soft}>
              {sum.rows.map((p) => <li key={p.name}>{p.name}: {r(p.mg, 2)} mg in {waterMl} ml, {r(p.mgPerMl, 2)} mg/ml</li>)}
              {fridge != null && <li>Keeps {fridge} days in the fridge once mixed (the shortest of its parts)</li>}
            </ul>
            <p className="mt-2 text-[13px] font-medium leading-snug" style={soft} data-testid="blend-recipe">{recipeLine(b)}</p>
            {unlinked.length > 0 && <p className="mt-2 text-[13px] font-medium" style={{ color: 'var(--warn)' }}>{unlinked.map((p) => p.name).join(', ')} {unlinked.length === 1 ? 'is' : 'are'} not in your stock, so a batch cannot take {unlinked.length === 1 ? 'it' : 'them'} out of stock.</p>}
          </div>
        )}

        <button disabled={!valid} onClick={() => { saveBlend({ id: editing?.id || null, name: shownName.trim(), waterMl, doseUnits, parts }); hide() }}
          className="btn-primary w-full rounded-full py-3 text-base font-black disabled:opacity-40" data-testid="blend-save">
          {editing ? 'Save, from the next batch' : 'Save blend'}
        </button>
        <p className="text-center text-[13px] font-medium" style={muted}>{editing ? 'Past doses keep the recipe they were logged with.' : 'It joins your compounds, ready to add to your protocol.'}</p>
      </div>
    </Modal>
  )
}
