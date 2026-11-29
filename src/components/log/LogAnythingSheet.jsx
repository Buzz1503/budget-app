import { useEffect, useMemo, useState } from 'react'
import { Search, ChevronLeft, Minus, Plus, Layers } from 'lucide-react'
import useStore, { todayStr } from '../../store/useStore'
import Modal from '../ui/Modal'
import { useLogSheet } from '../../lib/nav'
import { loadMatrix, LIB_TO_COMPOUND } from '../../lib/mixMatrix'
import { dayPlan } from '../../native/snapshot'
import { unitsFor, formatDose, formatUnitsLong, isNasal } from '../../lib/calc'
import { buildRungs, currentRung } from '../../lib/schedule'
import { suggestSite } from '../../lib/siteRotation'
import { lastAmount } from '../../sleep/logging'
import {
  stackItems, allLogs, suggestions, recentItems, everything, matches, alreadyLine,
  offScheduleOptions, OPTION_WORDS, restartedPeptide, reanchoredWeekdays, previewWords,
} from '../../lib/logAnything'

const soft = { color: 'var(--text-2)' }
const muted = { color: 'var(--text-3)' }
const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
const atFrom = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString() }

function Chip({ children, testid }) {
  return <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[12px] font-semibold" style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }} data-testid={testid}>{children}</span>
}

function Row({ item, onPick }) {
  const dose = item.kind === 'peptide' && item.dose != null ? `${formatDose(item.dose, item.unit)}${item.units != null ? ` · ${formatUnitsLong(item.units)}` : ''}` : item.kind === 'group' ? formatUnitsLong(item.units) : item.dose || ''
  return (
    <button onClick={() => onPick(item)} className="flex w-full items-center gap-3 px-4 py-3 text-left" data-testid="log-any-row" data-key={item.key}>
      {item.kind === 'group' && <Layers size={16} className="shrink-0" style={soft} />}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{item.name}</span>
        {dose && <span className="block text-[13px] font-medium tabular-nums" style={soft}>{dose}</span>}
      </span>
      {item.status?.chip && <Chip testid="log-any-chip">{item.status.chip}</Chip>}
    </button>
  )
}

function Group({ title, items, onPick, testid }) {
  if (!items.length) return null
  return (
    <section className="space-y-1.5" data-testid={testid}>
      <h3 className="px-1 text-[13px] font-semibold" style={muted}>{title}</h3>
      <div className="card rows p-0">{items.map((i) => <Row key={`${testid}-${i.key}`} item={i} onPick={onPick} />)}</div>
    </section>
  )
}

function Choice({ options, value, onChange, testid }) {
  return (
    <div className="mt-2 space-y-1" role="radiogroup" data-testid={testid}>
      {options.map((o) => (
        <label key={o.id} className="flex items-center gap-2 text-[14px] font-medium">
          <input type="radio" name={testid} checked={value === o.id} onChange={() => onChange(o.id)} data-testid={`${testid}-${o.id}`} />
          {o.label}
        </label>
      ))}
    </div>
  )
}

/** The compact confirm card: dose (editable), time, site, and the choices an unusual log needs. Two taps for a normal log. */
function Confirm({ item, onBack, onDone }) {
  const s = useStore()
  const p = item.kind === 'peptide' ? s.peptides.find((x) => x.id === item.id) : null
  const asNeeded = item.kind === 'asNeeded' ? s.asNeededItems.find((x) => x.id === item.id) : null
  const protocolDose = p ? currentRung(p, s.titration[p.id]).dose : null
  const last = asNeeded ? lastAmount(s.asNeededLogs, asNeeded.id) : null
  const [dose, setDose] = useState(p ? protocolDose : asNeeded ? (last?.amount ?? asNeeded.step ?? 1) : null)
  const [unit, setUnit] = useState(asNeeded ? (last?.unit || asNeeded.units[0]) : p?.ladder?.unit)
  const [time, setTime] = useState(nowHHMM())
  const options = p ? offScheduleOptions(item.status, p) : []
  const [choice, setChoice] = useState(options[0] || 'once')
  const [doseChoice, setDoseChoice] = useState('once')
  const titrated = p && buildRungs(p.ladder).length > 1
  const [titration, setTitration] = useState('step')
  const injectable = p && !isNasal(p)
  const site = useMemo(() => (injectable ? suggestSite(p.id, { records: s.injectionRecords, reactions: s.reactions, nowIso: new Date().toISOString(), nameOf: (id) => s.peptides.find((x) => x.id === id)?.name || id }) : null), [injectable, p, s.injectionRecords, s.reactions, s.peptides])
  const [useSite, setUseSite] = useState(true)
  const rungs = p ? buildRungs(p.ladder) : []
  const step = p ? (p.ladder.step > 0 ? p.ladder.step : (rungs.length > 1 ? rungs[1] - rungs[0] : Math.max(protocolDose * 0.1, p.ladder.unit === 'mcg' ? 50 : 0.25))) : asNeeded?.step || 1
  const already = alreadyLine(item.status)
  const changed = p && Math.abs((dose ?? 0) - protocolDose) > 1e-9
  const units = p && !isNasal(p) && dose > 0 ? unitsFor(p, dose) : null
  const verb = item.kind === 'supplement' ? 'Take' : 'Log'
  const preview = p && choice === 'restart' ? previewWords(restartedPeptide(p, todayStr()), todayStr(), 7, { pauses: [] })
    : p && choice === 'reanchor' ? previewWords({ ...p, scheduleWeekdays: reanchoredWeekdays(p, todayStr()) }, todayStr(), 7, { pushes: s.pushes })
      : null

  const submit = () => {
    const at = atFrom(time)
    if (item.kind === 'group') s.logCoDraw(item.memberIds)
    else if (item.kind === 'supplement') s.takeSupplement(item.id, { at })
    else if (item.kind === 'asNeeded') s.logAsNeeded(item.id, { amount: Number(dose), unit, at })
    else s.logAnything(p.id, { doseValue: Number(dose), at, pinId: injectable && useSite ? site?.pinId : null, choice, doseChoice: changed ? doseChoice : 'once', titration })
    onDone()
  }

  return (
    <div className="space-y-4" data-testid="log-any-confirm">
      <button onClick={onBack} className="flex items-center gap-1 text-sm font-bold" style={soft} data-testid="log-any-back"><ChevronLeft size={16} /> Back</button>
      <div>
        <p className="text-[19px] font-semibold">{item.name}</p>
        {item.status?.chip && item.status.kind !== 'logged' && <div className="mt-1"><Chip>{item.status.chip}</Chip></div>}
        {already && <p className="mt-1 text-[14px] font-medium" style={soft} data-testid="log-any-already">{already}</p>}
      </div>

      {(p || asNeeded) && (
        <div className="card p-4" data-testid="log-any-dose">
          <p className="text-[13px] font-semibold" style={muted}>Dose</p>
          <div className="mt-2 flex items-center gap-3">
            <button onClick={() => setDose((d) => Math.max(step, Math.round((Number(d) - step) * 1000) / 1000))} aria-label="Less" className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: 'var(--surface-sunk)' }} data-testid="dose-less"><Minus size={16} /></button>
            <input inputMode="decimal" value={dose ?? ''} onChange={(e) => setDose(e.target.value.replace(',', '.'))} aria-label="Dose"
              className="w-24 rounded-[10px] px-3 py-2 text-center text-[20px] font-semibold tabular-nums" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="dose-input" />
            <button onClick={() => setDose((d) => Math.round((Number(d) + step) * 1000) / 1000)} aria-label="More" className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: 'var(--surface-sunk)' }} data-testid="dose-more"><Plus size={16} /></button>
            {asNeeded && asNeeded.units.length > 1 ? (
              <select value={unit} onChange={(e) => setUnit(e.target.value)} className="rounded-[10px] px-2 py-2 text-sm" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }}>{asNeeded.units.map((u) => <option key={u}>{u}</option>)}</select>
            ) : <span className="text-[15px] font-semibold">{unit}</span>}
          </div>
          {units != null && <p className="mt-2 text-[14px] font-medium tabular-nums" style={soft} data-testid="dose-units">{formatUnitsLong(units)} on a U-100 syringe</p>}
          {changed && (
            <>
              <Choice testid="dose-choice" value={doseChoice} onChange={setDoseChoice} options={[{ id: 'once', label: 'Just this dose' }, { id: 'new', label: 'Make this my new dose' }]} />
              {doseChoice === 'new' && titrated && (
                <Choice testid="titration-choice" value={titration} onChange={setTitration} options={[{ id: 'step', label: "Just change today's step" }, { id: 'replace', label: 'Replace the titration plan from today' }]} />
              )}
            </>
          )}
        </div>
      )}

      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-[14px] font-medium" style={soft}>Time
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="rounded-[10px] px-2 py-1.5 tabular-nums" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="log-any-time" />
        </label>
      </div>
      {injectable && site && (
        <label className="flex items-center gap-2 text-[14px] font-medium" data-testid="log-any-site">
          <input type="checkbox" checked={useSite} onChange={(e) => setUseSite(e.target.checked)} />
          Site: {site.pin?.label || site.pinId} <span style={muted}>(next in rotation)</span>
        </label>
      )}

      <button onClick={submit} className="btn-primary w-full rounded-full py-3 text-base font-black" data-testid="log-any-submit">
        {already ? `${verb} another` : verb}
      </button>
      {options.length > 1 && (
        <>
          <Choice testid="schedule-choice" value={choice} onChange={setChoice} options={options.map((o) => ({ id: o, label: OPTION_WORDS[o] }))} />
          {preview && <p className="text-[13px] font-medium" style={soft} data-testid="schedule-preview">{preview}</p>}
        </>
      )}
    </div>
  )
}

/** "Log something else": search, Suggested now, Recent and everything in the stack. */
export default function LogAnythingSheet() {
  const open = useLogSheet((s) => s.open)
  const itemKey = useLogSheet((s) => s.itemKey)
  const hide = useLogSheet((s) => s.hide)
  const state = useStore()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(null)
  const t = todayStr()
  // today's draw-together groups, from the mixing matrix, as the main log has them
  const [matrix, setMatrix] = useState(null)
  useEffect(() => { if (!open || matrix) return; let alive = true; loadMatrix().then((m) => { if (alive) setMatrix(m) }).catch(() => {}); return () => { alive = false } }, [open, matrix])
  const groups = useMemo(() => {
    if (!open || !matrix) return []
    try {
      const verdictOf = (a, b) => matrix.lookup(LIB_TO_COMPOUND[a] || a, LIB_TO_COMPOUND[b] || b)?.verdict || null
      const plan = dayPlan(state, t, verdictOf)
      const refToId = new Map(plan.items.map((i) => [i.id, i.refId]))
      return plan.groups.map((g) => ({ ...g, itemIds: g.itemIds.map((id) => refToId.get(id)).filter(Boolean) }))
    } catch { return [] }
  }, [open, matrix, state, t])
  const items = useMemo(() => (open ? stackItems(state, t, { groups, unitsOf: (p, d) => (isNasal(p) ? null : unitsFor(p, d)) }) : []), [open, state, t, groups])
  const logs = useMemo(() => (open ? allLogs(state) : []), [open, state])
  useEffect(() => { if (open) { setQuery(''); setPicked(itemKey) } }, [open, itemKey])
  if (!open) return null
  const due = new Set(items.filter((i) => i.status?.kind === 'due' && i.kind === 'peptide').map((i) => i.key))
  const item = picked ? items.find((i) => i.key === picked) : null
  // searching: the single items first, a draw-together group that contains them after
  const found = query ? everything(items).filter((i) => matches(i, query)).sort((a, b) => (a.kind === 'group') - (b.kind === 'group')) : null
  return (
    <Modal open onClose={hide} title={item ? (item.kind === 'supplement' ? 'Take' : 'Log') : 'Log something else'}>
      <div data-testid="log-any-sheet">
        {item ? <Confirm item={item} onBack={() => setPicked(null)} onDone={hide} /> : (
          <div className="space-y-4">
            <label className="flex items-center gap-2 rounded-full px-3 py-2" style={{ background: 'var(--surface-sunk)' }}>
              <Search size={16} style={muted} />
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your stack" aria-label="Search your stack"
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" data-testid="log-any-search" />
            </label>
            {found ? (
              found.length ? <Group title="Matches" items={found} onPick={(i) => setPicked(i.key)} testid="log-any-found" />
                : <p className="px-1 text-sm font-medium" style={soft}>Nothing in your stack matches.</p>
            ) : (
              <>
                <Group title="Suggested now" items={suggestions(items, logs, new Date(), { exclude: due })} onPick={(i) => setPicked(i.key)} testid="log-any-suggested" />
                <Group title="Recent" items={recentItems(items, logs)} onPick={(i) => setPicked(i.key)} testid="log-any-recent" />
                <Group title="Everything in my stack" items={everything(items)} onPick={(i) => setPicked(i.key)} testid="log-any-all" />
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
