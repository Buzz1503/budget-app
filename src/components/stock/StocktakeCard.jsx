import { useMemo, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import useStore from '../../store/useStore'
import Modal from '../ui/Modal'
import { planStocktake, STOCKTAKE_2026_12_29 } from '../../lib/stocktake'

const soft = { color: 'var(--text-2)' }
const muted = { color: 'var(--text-3)' }
const tone = (from, to) => (to > from ? 'var(--good)' : to < from ? 'var(--warn)' : 'var(--text-2)')

function Change({ from, to }) {
  return <span className="tabular-nums" style={{ color: tone(from, to) }}>{from} → {to}</span>
}

/**
 * The 29 Dec 2026 stocktake, until it is applied: a preview of every
 * compound's sealed count before and after (vendors inside), what is set to 0,
 * what is created and what is cleaned up, the totals, then one Apply.
 */
export default function StocktakeCard() {
  const state = useStore()
  const apply = useStore((s) => s.applyStocktake)
  const [open, setOpen] = useState(false)
  const done = (state.stocktakes || []).some((x) => x.id === STOCKTAKE_2026_12_29.id)
  const plan = useMemo(() => (open ? planStocktake(state, STOCKTAKE_2026_12_29) : null), [open, state])
  if (done) return null
  const vendors = plan ? [...new Set([...Object.keys(plan.before.by), ...Object.keys(plan.after.by)])].sort() : []
  return (
    <>
      <button onClick={() => setOpen(true)} className="card flex w-full items-center gap-3 p-4 text-left" data-testid="stocktake-card">
        <ClipboardCheck size={18} style={soft} />
        <span className="min-w-0 flex-1">
          <span className="t-label block">{STOCKTAKE_2026_12_29.label}</span>
          <span className="block text-[13px] font-medium" style={muted}>215 sealed vials counted. Preview before applying.</span>
        </span>
      </button>
      {open && plan && (
        <Modal open onClose={() => setOpen(false)} title={STOCKTAKE_2026_12_29.label}>
          <div className="space-y-4" data-testid="stocktake-preview">
            <p className="text-[14px] font-medium" style={soft}>Sealed vials only. Open vials stay as they are. Anything not on the list goes to 0 and stays in your stock.</p>
            <div className="card rows px-4 py-1">
              {plan.rows.map((r) => (
                <div key={`${r.peptideId}-${r.mg}`} className="py-2.5" data-testid="stocktake-row">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 text-[15px] font-semibold">{r.name} <span className="font-medium" style={muted}>{r.mg} mg</span></span>
                    <span className="text-[15px] font-semibold"><Change from={r.from} to={r.to} /></span>
                  </div>
                  {r.vendors.map((x) => (
                    <div key={x.vendor || 'none'} className="flex items-baseline gap-2 pl-3 text-[13px] font-medium">
                      <span className="min-w-0 flex-1" style={soft}>{x.vendor || 'No vendor'}</span>
                      <Change from={x.from} to={x.to} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {plan.zeroed.length > 0 && (
              <div className="card p-4" data-testid="stocktake-zeroed">
                <p className="text-[13px] font-semibold" style={muted}>Not on the list, set to 0 (kept)</p>
                <ul className="mt-1 space-y-0.5 text-[14px] font-medium">
                  {plan.zeroed.map((z) => <li key={z.batchId}>{z.name} {z.vialMg} mg, {z.vendor || 'no vendor'}: <Change from={z.from} to={0} /></li>)}
                </ul>
              </div>
            )}
            {(plan.createCompounds.length > 0 || plan.remove.length > 0) && (
              <div className="card p-4 text-[14px] font-medium" style={soft}>
                {plan.createCompounds.length > 0 && <p data-testid="stocktake-created">New, stock only (not on your protocol): {plan.createCompounds.map((c) => c.name).join(', ')}</p>}
                {plan.remove.length > 0 && <p className="mt-1" data-testid="stocktake-removed">{plan.remove.length} empty duplicate {plan.remove.length === 1 ? 'row' : 'rows'} with no history tidied away</p>}
              </div>
            )}
            <div className="card p-4" data-testid="stocktake-totals">
              <p className="text-[13px] font-semibold" style={muted}>Totals</p>
              {vendors.map((vn) => (
                <div key={vn} className="flex items-baseline gap-2 text-[15px] font-medium">
                  <span className="min-w-0 flex-1">{vn}</span>
                  <Change from={plan.before.by[vn] || 0} to={plan.after.by[vn] || 0} />
                </div>
              ))}
              <div className="mt-1 flex items-baseline gap-2 border-t pt-1 text-[15px] font-semibold" style={{ borderColor: 'var(--border)' }}>
                <span className="min-w-0 flex-1">All sealed vials</span>
                <Change from={plan.before.total} to={plan.after.total} />
              </div>
            </div>
            <button onClick={() => { apply(STOCKTAKE_2026_12_29); setOpen(false) }} className="btn-primary w-full rounded-full py-3 text-base font-black" data-testid="stocktake-apply">
              Apply stocktake
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
