import { useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { Moon, RotateCcw } from 'lucide-react'
import useStore, { todayStr } from '../../store/useStore'
import Modal from '../ui/Modal'
import { useLogSheet } from '../../lib/nav'
import { addDaysStr, currentRung } from '../../lib/schedule'
import { isCycled } from '../../lib/due'
import { displayName } from '../../lib/naming'
import { restingList, restartedPeptide, previewDays, planLine, peptideStatus, FREQ_WORDS } from '../../lib/logAnything'

const soft = { color: 'var(--text-2)' }
const muted = { color: 'var(--text-3)' }
const short = (d) => format(parseISO(d), 'd MMM')
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Today: one line per resting or paused compound, collapsed past two, each with Restart. */
export function RestingCard() {
  const peptides = useStore((s) => s.peptides)
  const pauses = useStore((s) => s.pauses)
  const showRestart = useLogSheet((s) => s.showRestart)
  const [open, setOpen] = useState(false)
  const list = useMemo(() => restingList(peptides, todayStr(), { pauses }), [peptides, pauses])
  if (!list.length) return null
  const shown = list.length > 2 && !open ? [] : list
  return (
    <div className="card px-4 py-1" data-testid="resting-card">
      {list.length > 2 && (
        <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 py-3 text-left" data-testid="resting-toggle">
          <Moon size={16} style={soft} />
          <span className="min-w-0 flex-1 text-[15px] font-semibold">{list.length} resting or paused</span>
          <span className="text-[13px] font-semibold" style={muted}>{open ? 'Hide' : 'Show'}</span>
        </button>
      )}
      <div className="rows">
        {shown.map((r) => (
          <div key={r.id} className="flex items-center gap-3 py-3" data-testid="resting-row" data-kind={r.kind}>
            <span className="min-w-0 flex-1 text-[14px] font-medium leading-snug">{r.line}</span>
            <button onClick={() => showRestart(r.id)} className="shrink-0 rounded-full px-3 py-1.5 text-xs font-black" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="resting-restart">Restart</button>
          </div>
        ))}
      </div>
    </div>
  )
}

function Pills({ options, value, onChange, testid }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" data-testid={testid}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)} data-testid={`${testid}-${o.id}`}
          className="min-h-[34px] rounded-full px-3 text-xs font-bold"
          style={value === o.id ? { background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)' } : { background: 'var(--surface-sunk)', color: 'var(--text-3)', border: '1px solid transparent' }}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Restart a resting or paused compound: when, same plan or a changed one, a 14-day preview. */
export function RestartSheet() {
  const id = useLogSheet((s) => s.restartId)
  const hide = useLogSheet((s) => s.hideSheets)
  const p = useStore((s) => s.peptides.find((x) => x.id === id))
  const titration = useStore((s) => s.titration)
  const pauses = useStore((s) => s.pauses)
  const pushes = useStore((s) => s.pushes)
  const restart = useStore((s) => s.restartCompound)
  const t = todayStr()
  const [when, setWhen] = useState('today')
  const [picked, setPicked] = useState(t)
  const [change, setChange] = useState(false)
  const dose0 = p ? currentRung(p, titration[p.id]).dose : null
  const [dose, setDose] = useState(dose0)
  const [frequency, setFrequency] = useState(p?.frequency || 'daily')
  const [weekdays, setWeekdays] = useState(p?.scheduleWeekdays || [])
  const [onDays, setOnDays] = useState(p?.cycleOnDays || 0)
  const [offDays, setOffDays] = useState(p?.cycleOffDays || 0)
  if (!p) return null
  const from = when === 'today' ? t : when === 'tomorrow' ? addDaysStr(t, 1) : picked
  const status = peptideStatus(p, t, { pauses })
  const plan = change ? { dose: Number(dose), frequency, scheduleWeekdays: weekdays.length ? weekdays : undefined, cycleOnDays: Number(onDays) || 0, cycleOffDays: Number(offDays) || 0 } : null
  // the preview: the compound as it will be, with this compound's pause ended
  const future = { ...restartedPeptide(p, from), ...(plan ? { frequency, scheduleWeekdays: plan.scheduleWeekdays, cycleOnDays: plan.cycleOnDays, cycleOffDays: plan.cycleOffDays } : {}) }
  const otherPauses = pauses.filter((x) => !(x.peptideIds?.length === 1 && x.peptideIds[0] === p.id))
  const days = previewDays(isCycled(future) || !isCycled(p) ? future : p, from, 14, { pushes, pauses: otherPauses })
  const restEnds = status.kind === 'resting' && status.until > from ? status.until : status.kind === 'paused' && status.until && status.until > from ? status.until : null
  const go = () => { restart(p.id, { from, plan }); hide() }
  return (
    <Modal open onClose={hide} title={`Restart ${displayName(p)}`}>
      <div className="space-y-4" data-testid="restart-sheet">
        <div>
          <p className="text-[13px] font-semibold" style={muted}>Start</p>
          <div className="mt-2"><Pills testid="restart-when" value={when} onChange={setWhen} options={[{ id: 'today', label: 'Today' }, { id: 'tomorrow', label: 'Tomorrow' }, { id: 'pick', label: 'Pick a date' }]} /></div>
          {when === 'pick' && <input type="date" min={t} value={picked} onChange={(e) => setPicked(e.target.value || t)} className="mt-2 rounded-[10px] px-3 py-2" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="restart-date" />}
        </div>
        <div>
          <p className="text-[13px] font-semibold" style={muted}>Plan</p>
          <div className="mt-2"><Pills testid="restart-plan" value={change ? 'change' : 'same'} onChange={(v) => setChange(v === 'change')} options={[{ id: 'same', label: 'Same as before' }, { id: 'change', label: 'Change plan' }]} /></div>
          {!change && <p className="mt-2 text-[14px] font-medium" style={soft} data-testid="restart-plan-line">{planLine(p, titration[p.id])}</p>}
          {change && (
            <div className="mt-3 space-y-3" data-testid="restart-change">
              <label className="flex items-center gap-2 text-[14px] font-medium">Dose
                <input inputMode="decimal" value={dose ?? ''} onChange={(e) => setDose(e.target.value.replace(',', '.'))} className="w-24 rounded-[10px] px-3 py-2 tabular-nums" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="restart-dose" />
                {p.ladder?.unit}
              </label>
              <Pills testid="restart-frequency" value={frequency} onChange={setFrequency} options={Object.entries(FREQ_WORDS).map(([k, v]) => ({ id: k, label: v }))} />
              {frequency !== 'daily' && frequency !== 'nightly' && (
                <div className="flex flex-wrap gap-1" data-testid="restart-weekdays">
                  {WEEK.map((w, i) => (
                    <button key={w} onClick={() => setWeekdays((d) => (d.includes(i) ? d.filter((x) => x !== i) : [...d, i].sort()))} aria-pressed={weekdays.includes(i)}
                      className="h-9 w-11 rounded-full text-xs font-bold" style={weekdays.includes(i) ? { background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)' } : { background: 'var(--surface-sunk)', color: 'var(--text-3)' }}>{w}</button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2 text-[14px] font-medium">
                Cycle
                <input inputMode="numeric" value={onDays} onChange={(e) => setOnDays(e.target.value.replace(/\D/g, ''))} className="w-14 rounded-[10px] px-2 py-2 text-center tabular-nums" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} aria-label="Days on" data-testid="restart-on" /> days on,
                <input inputMode="numeric" value={offDays} onChange={(e) => setOffDays(e.target.value.replace(/\D/g, ''))} className="w-14 rounded-[10px] px-2 py-2 text-center tabular-nums" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} aria-label="Days off" data-testid="restart-off" /> off
              </div>
              <p className="text-xs font-medium" style={muted}>0 days on or off means no cycle.</p>
            </div>
          )}
        </div>
        {restEnds && <p className="text-[14px] font-medium" style={soft} data-testid="restart-rest-ends">Your planned {status.kind === 'paused' ? 'pause' : 'rest'} ends {short(restEnds)}.</p>}
        <div>
          <p className="text-[13px] font-semibold" style={muted}>Next 14 days</p>
          <div className="mt-2 grid grid-cols-7 gap-1" data-testid="restart-preview">
            {days.map((d) => (
              <div key={d.date} className="flex flex-col items-center gap-1 rounded-[10px] py-1.5" style={{ background: 'var(--surface-sunk)' }} data-on={d.on ? 'true' : 'false'}>
                <span className="text-[10px] font-semibold" style={muted}>{d.day}</span>
                <span className="h-2 w-2 rounded-full" style={{ background: d.on ? 'var(--good)' : 'transparent', border: d.on ? 'none' : '1px solid var(--text-3)' }} />
              </div>
            ))}
          </div>
        </div>
        <button onClick={go} className="btn-primary flex w-full items-center justify-center gap-2 rounded-full py-3 text-base font-black" data-testid="restart-go"><RotateCcw size={16} /> Restart</button>
      </div>
    </Modal>
  )
}

/** Pause one compound: until a date, or until you restart it. */
export function PauseSheet() {
  const id = useLogSheet((s) => s.pauseId)
  const hide = useLogSheet((s) => s.hideSheets)
  const p = useStore((s) => s.peptides.find((x) => x.id === id))
  const pause = useStore((s) => s.pauseCompound)
  const t = todayStr()
  const [mode, setMode] = useState('restart')
  const [until, setUntil] = useState(addDaysStr(t, 7))
  if (!p) return null
  const go = () => { pause(p.id, { until: mode === 'date' ? until : null }); hide() }
  return (
    <Modal open onClose={hide} title={`Pause ${displayName(p)}`}>
      <div className="space-y-4" data-testid="pause-sheet">
        <Pills testid="pause-mode" value={mode} onChange={setMode} options={[{ id: 'restart', label: 'Until I restart' }, { id: 'date', label: 'Until a date' }]} />
        {mode === 'date' && <input type="date" min={t} value={until} onChange={(e) => setUntil(e.target.value || until)} className="rounded-[10px] px-3 py-2" style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }} data-testid="pause-until" />}
        <p className="text-[14px] font-medium" style={soft}>Paused days are not missed, and nothing comes out of stock. It shows on Today with a Restart button.</p>
        <button onClick={go} className="btn-primary w-full rounded-full py-3 text-base font-black" data-testid="pause-go">Pause</button>
      </div>
    </Modal>
  )
}
