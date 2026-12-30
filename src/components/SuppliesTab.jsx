import { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ShoppingCart, Check, Truck, AlertTriangle, Clock, Package, Wind, RotateCcw, Pencil,
  Droplets, DollarSign, Plus, Trash2, ChevronDown,
} from 'lucide-react'
import { format, parseISO } from 'date-fns'
import useStore, { todayStr } from '../store/useStore'
import { restockPlan, HORIZONS, DEFAULT_UNIT_COSTS_USD } from '../lib/restock'
import { totalSpendUsd, vialsFor } from '../lib/inventory'
import { useMoney } from '../lib/useMoney'
import { useOpenVialsView } from '../lib/useStock'
import { InfoButton } from './ui/Glance'
import { loadMatrix, LIB_TO_COMPOUND } from '../lib/mixMatrix'
import { formatDose, round } from '../lib/calc'
import CoachTip from './ui/CoachTip'
import StockRoom from './StockRoom'
import NumberField from './ui/NumberField'
import PickerField from './ui/PickerField'

const money = (n) => `$${(Math.round((n || 0) * 100) / 100).toFixed(2)}`

const PRIORITY = {
  now: { label: 'Order now', tone: 'var(--danger)' },
  soon: { label: 'Coming up', tone: 'var(--warn)' },
  ok: { label: 'Covered', tone: 'var(--text-2)' },
}

/**
 * One screen for everything supplies: what you hold, how fast it burns, when it
 * runs out, and what to order. Every number on this page comes from `restockPlan`
 * — there is no second copy of the burn-rate, run-out or cost math anywhere.
 */
export default function SuppliesTab({ goTo }) {
  // Two halves of the same question: what you hold, and what to order. The
  // stock room is the physical shelf; the restock list is the plan. They were
  // one screen and kept colliding — the shelf is a list of objects, the plan is
  // a list of decisions.
  const [view, setView] = useState('stock')
  const peptides = useStore((s) => s.peptides)
  const titration = useStore((s) => s.titration)
  const vials = useStore((s) => s.vials)
  const openVials = useOpenVialsView()
  const restock = useStore((s) => s.restock)
  const settings = useStore((s) => s.settings)
  const leadDays = useStore((s) => s.settings.restockLeadDays)
  const setRestockHorizon = useStore((s) => s.setRestockHorizon)
  const resetRestock = useStore((s) => s.resetRestock)
  const t = todayStr()

  // The syringe count collapses co-draws, which needs the chemistry matrix.
  // Until it resolves each dose counts as its own syringe — the safe over-count,
  // and the UI says which of the two it is.
  const [matrix, setMatrix] = useState(null)
  useEffect(() => {
    let alive = true
    loadMatrix().then((m) => { if (alive) setMatrix(m) }).catch(() => { /* over-count stands */ })
    return () => { alive = false }
  }, [])

  const verdictOf = useMemo(() => {
    if (!matrix) return null
    return (a, b) => matrix.lookup(LIB_TO_COMPOUND[a] || a, LIB_TO_COMPOUND[b] || b)?.verdict || null
  }, [matrix])

  const plan = useMemo(
    () => restockPlan({ peptides, titration, vials, openVials, todayStr: t, restock, leadDays, verdictOf }),
    [peptides, titration, vials, openVials, t, restock, leadDays, verdictOf]
  )
  const m = useMoney()
  // USD on the shelf, turned into money at today's rate rather than remembered
  const spend = useMemo(() => m.vial(totalSpendUsd(vials)), [m, vials])

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h1 className="text-2xl font-black tracking-tight">Stock</h1>
            {view === 'stock' && (
              <InfoButton title="Stock">
                <p>Most urgent first. The open vial counts down from your log, so there is nothing to update by hand.</p>
                <p>Tap a sealed vial to open it, hold it to choose which. Plus adds a sealed vial, hold it to add several. Every change has an Undo.</p>
                <p>Order by is the run-out date less your order lead time. A date that has passed says Overdue.</p>
              </InfoButton>
            )}
          </div>
          {view !== 'stock' && (
            <p className="text-sm font-medium" style={{ color: 'var(--text-2)' }}>
              What to order for {plan.label.toLowerCase()}, through {plan.until}
            </p>
          )}
        </div>
        <span className="chip shrink-0 !py-2 tabular-nums" style={{ color: 'var(--text-2)' }}>
          <DollarSign size={13} /> {round(spend, 0)} {settings.currency} spent
        </span>
      </div>

      <div className="flex rounded-full p-1" data-testid="stock-view" style={{ background: 'var(--surface-sunk)' }}>
        {[['stock', 'Stock'], ['restock', 'Restock list']].map(([id, label]) => (
          <button key={id} onClick={() => setView(id)} aria-label={label}
            className="relative flex-1 rounded-full py-2 text-xs font-black">
            {view === id && (
              <motion.span layoutId="stock-view-pill" className="absolute inset-0 rounded-full"
                style={{ background: 'var(--accent)' }} />
            )}
            <span className="relative" style={{ color: view === id ? 'var(--accent-fg)' : 'var(--text-2)' }}>{label}</span>
          </button>
        ))}
      </div>

      {view === 'stock' && <StockRoom goTo={goTo} onRestock={() => setView('restock')} />}

      {view === 'restock' && (<>
      <CoachTip id="supplies-intro" tone="indigo">
        Counted from your actual schedule, not an average: doses in an off-cycle stretch cost nothing,
        and a co-draw needs one syringe between them. Every quantity is editable.
      </CoachTip>

      {/* horizon */}
      <div className="flex gap-2">
        {HORIZONS.map((h) => (
          <button key={h.id} onClick={() => setRestockHorizon(h.id)}
            className="flex-1 rounded-full py-2 text-xs font-black"
            style={plan.horizon === h.id
              ? { background: 'var(--accent)', color: 'var(--accent-fg)' }
              : { background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
            {h.label}
          </button>
        ))}
      </div>

      {/* order total */}
      <motion.div layout className="card p-3"
        style={{ background: 'var(--surface-sunk)' }}>
        <div className="flex items-center gap-3">
          <ShoppingCart size={20} className="shrink-0" style={{ color: 'var(--good)' }} />
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-black tracking-tight" data-testid="order-total">
              {money(m.vial(plan.totalUsd))} <span className="text-sm">{settings.currency}</span>
            </p>
            <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
              {money(m.vial(plan.vialCostUsd))} compounds · {money(m.vial(plan.consumableCostUsd))} consumables
              <span style={{ color: 'var(--text-3)' }}> · ${plan.totalUsd.toFixed(2)} USD @ {m.fx}</span>
            </p>
          </div>
        </div>
        {plan.orderNow.length > 0 && (
          <p className="mt-2 flex items-start gap-2 text-xs font-bold" style={{ color: 'var(--danger)' }}>
            <AlertTriangle size={13} className="mt-1 shrink-0" />
            <span>
              {plan.orderNow.length} item{plan.orderNow.length === 1 ? '' : 's'} to order now, within your {leadDays}-day lead time.
            </span>
          </p>
        )}
      </motion.div>

      {/* compounds */}
      <p className="px-1 pt-1 text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--text)' }}>
        Compounds · soonest to run out first
      </p>
      {plan.rows.length === 0 && (
        <div className="card p-4 text-center text-sm font-bold" style={{ color: 'var(--text-2)' }}>
          Nothing with a set protocol yet, build your schedule first.
        </div>
      )}
      {plan.rows.map((r) => <CompoundCard key={r.key} row={r} days={plan.days} currency={settings.currency} />)}

      {/* consumables */}
      <p className="px-1 pt-2 text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--warn)' }}>
        Consumables · {plan.consumables.syringes} syringe{plan.consumables.syringes === 1 ? '' : 's'} for {plan.consumables.injections} dose{plan.consumables.injections === 1 ? '' : 's'}
        {plan.consumables.grouped ? ' (co-draws counted as one)' : ' (co-draws not yet counted)'}
      </p>
      {plan.consumables.rows.map((r) => <ConsumableRow key={r.key} row={r} />)}

      <button onClick={resetRestock}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-full py-3 text-xs font-bold"
        style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
        <RotateCcw size={13} /> Clear ticks, quantities and delivery dates
      </button>

      <p className="px-1 pb-2 text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
        Costs come from what you've recorded paying per vial, plus editable unit prices for consumables.
        Personal tracking tool, not medical advice, and not a purchasing recommendation.
      </p>
      </>)}
    </div>
  )
}

function Row({ children, checked, onToggle, checkLabel, warn }) {
  return (
    <motion.div layout className="card p-3"
      style={{
        opacity: checked ? 0.6 : 1,
        ...(warn && !checked ? { borderColor: 'color-mix(in srgb, var(--warn) 40%, transparent)' } : null),
      }}>
      <div className="flex items-start gap-3">
        <button onClick={onToggle} aria-label={checkLabel}
          className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[10px]"
          style={checked
            ? { background: 'var(--accent)', color: 'var(--accent-fg)' }
            : { background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
          {checked ? <Check size={14} strokeWidth={3} /> : null}
        </button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </motion.div>
  )
}

function QtyStepper({ value, onChange, onReset, suggested }) {
  return (
    <div className="flex items-center gap-2">
      <button onClick={() => onChange(Math.max(0, value - 1))}
        className="h-7 w-7 rounded-full text-sm font-black" style={{ background: 'var(--surface-sunk)' }} aria-label="One fewer">−</button>
      <span className="min-w-8 text-center text-sm font-black tabular-nums">{value}</span>
      <button onClick={() => onChange(value + 1)}
        className="h-7 w-7 rounded-full text-sm font-black" style={{ background: 'var(--surface-sunk)' }} aria-label="One more">+</button>
      {value !== suggested && (
        <button onClick={onReset} className="ml-1 text-xs font-bold underline" style={{ color: 'var(--text-2)' }}>
          suggested {suggested}
        </button>
      )}
    </div>
  )
}

function DeliveryField({ value, onChange }) {
  const [open, setOpen] = useState(!!value)
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex items-center gap-1 text-xs font-bold" style={{ color: 'var(--text-2)' }}>
        <Truck size={12} /> Add expected delivery
      </button>
    )
  }
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs font-bold" style={{ color: 'var(--text-2)' }}>
      <Truck size={12} className="mt-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <PickerField kind="date" label="Expected delivery date" value={value || null} emptyText="No date yet"
          clearText="Remove delivery date" testid="delivery-date"
          onChange={(v) => { onChange(v || ''); if (!v) setOpen(false) }} />
      </div>
    </div>
  )
}

function Stat({ label, value, sub, warn, title }) {
  return (
    <div className="rounded-[14px] py-2 text-center" style={{ background: 'var(--surface-sunk)' }} title={title}>
      <p className="text-sm font-extrabold" style={warn ? { color: 'var(--warn)' } : undefined}>{value}</p>
      <p className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--text-2)' }}>{label}{sub ? ` · ${sub}` : ''}</p>
    </div>
  )
}

function VField({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold uppercase" style={{ color: 'var(--text-2)' }}>{label}</span>
      {children}
    </label>
  )
}

/** Holdings and the order line for one compound — one card, one set of numbers. */
function CompoundCard({ row, days, currency }) {
  const m = useMoney()
  const vials = useStore((s) => s.vials)
  const restock = useStore((s) => s.restock)
  const setRestockQty = useStore((s) => s.setRestockQty)
  const clearRestockQty = useStore((s) => s.clearRestockQty)
  const toggleRestockChecked = useStore((s) => s.toggleRestockChecked)
  const setRestockDelivery = useStore((s) => s.setRestockDelivery)
  const addVial = useStore((s) => s.addVial)
  const updateVial = useStore((s) => s.updateVial)
  const removeVial = useStore((s) => s.removeVial)
  const markVialMixed = useStore((s) => s.markVialMixed)
  const peptides = useStore((s) => s.peptides)
  const [expanded, setExpanded] = useState(false)

  const p = peptides.find((x) => x.id === row.peptideId)
  const checked = !!restock.checked?.[row.key]
  const eta = restock.delivery?.[row.key] || ''
  const pri = PRIORITY[row.priority]
  const mine = vialsFor(vials, row.peptideId)
  const exp = row.expiry

  return (
    <Row checked={checked} onToggle={() => toggleRestockChecked(row.key)} warn={row.priority === 'now'}
      checkLabel={`${checked ? 'Un-tick' : 'Tick'} ${row.name} as ordered`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-black">
            {row.nasal && <Wind size={12} style={{ color: 'var(--text-2)' }} />}
            <span className="truncate leading-tight">{row.name}</span>
          </p>
          <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            {row.doses} dose{row.doses === 1 ? '' : 's'} in {days} days at {formatDose(row.dose, row.unit)}
          </p>
        </div>
        <span className="chip shrink-0 !py-1 text-xs font-black" style={{ color: pri.tone }}>{pri.label}</span>
      </div>

      {/* holdings, the Stock half */}
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Stat label="on hand" value={row.nasal ? `${row.spraysLeft} sprays` : `${round(row.stockMg, 1)} mg`} />
        <Stat label="runs out" warn={row.priority === 'now'}
          value={isFinite(row.daysLeft) ? `~${row.daysLeft}d` : '–'}
          title={row.runOutDate ? `runs out ${row.runOutDate}` : 'no burn rate yet'}
          sub={row.runOutDate ? format(parseISO(row.runOutDate), row.daysLeft > 300 ? 'MMM yyyy' : 'd MMM') : ''} />
        <Stat label="cost/dose" value={row.costPerDoseUsd != null ? `$${round(m.vial(row.costPerDoseUsd), 2)}` : '–'} />
      </div>

      {exp && (
        <p className="mt-2 flex items-center gap-2 text-xs font-semibold"
          style={{ color: exp.daysLeft < 0 ? 'var(--danger)' : exp.daysLeft <= 5 ? 'var(--warn)' : 'var(--text-2)' }}>
          <Droplets size={12} />
          Open vial ({round(row.openMg, 1)} mg left), {exp.daysLeft < 0 ? `expired ${-exp.daysLeft}d ago` : `expires ${format(parseISO(exp.expiresAt), 'd MMM')} (${exp.daysLeft}d)`}
        </p>
      )}
      {!exp && row.openMg > 0 && (
        <p className="mt-2 flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
          <Droplets size={12} /> Open vial: {round(row.openMg, 1)} mg, not reconstituted yet
        </p>
      )}
      {!exp && !row.premixed && row.openMg > 0 && (
        <button className="mt-2 rounded-full px-3 py-2 text-xs font-bold"
          style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)' }}
          onClick={() => markVialMixed(row.peptideId)}>
          Mixed today (starts the {p?.recon?.expiryDays ?? 28} day fridge clock)
        </button>
      )}

      {/* order line, the Restock half */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
        <QtyStepper value={row.qty} suggested={row.suggestedVials}
          onChange={(n) => setRestockQty(row.key, n)} onReset={() => clearRestockQty(row.key)} />
        <span className="text-xs font-black tabular-nums">
          {row.unitCostUsd > 0 ? money(row.qty * m.vial(row.unitCostUsd)) : <span style={{ color: 'var(--text-2)' }}>No price set</span>}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <DeliveryField value={eta} onChange={(d) => setRestockDelivery(row.key, d)} />
        <button onClick={() => setExpanded(!expanded)} className="flex items-center gap-1 text-xs font-bold"
          style={{ color: 'var(--text-2)' }}>
          {expanded ? 'Hide' : 'Purchases'} ({mine.length})
          <motion.span animate={{ rotate: expanded ? 180 : 0 }} style={{ display: 'inline-flex' }}><ChevronDown size={13} /></motion.span>
        </button>
      </div>

      {expanded && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-2 space-y-2 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
          {mine.map((v) => (
            <div key={v.id} className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] items-end gap-2">
              <VField label="qty">
                <NumberField className="!px-2 !py-2 text-center" value={v.qtyOnHand} min={0} step="1" integer
                  aria-label={`${row.name} vials on hand`}
                  onChange={(n) => updateVial(v.id, { qtyOnHand: n ?? 0 })} />
              </VField>
              <VField label="mg/vial">
                <NumberField className="!px-2 !py-2 text-center" value={v.vialMg} min={0}
                  aria-label={`${row.name} mg per vial`}
                  onChange={(n) => updateVial(v.id, { vialMg: n ?? 0 })} />
              </VField>
              {/* USD, because USD is what the vial was bought in and the only
                  thing worth writing down. The AUD beside it is worked out. */}
              <VField label="cost (USD)">
                <NumberField className="!px-2 !py-2 text-center" value={v.usdPerVial ?? 0} min={0}
                  aria-label={`${row.name} USD per vial`}
                  onChange={(n) => updateVial(v.id, { usdPerVial: n > 0 ? n : null })} />
              </VField>
              <VField label="vendor">
                <input className="input !px-2 !py-2" value={v.vendor} placeholder="–"
                  onChange={(e) => updateVial(v.id, { vendor: e.target.value })} />
              </VField>
              <button className="pb-1" onClick={() => removeVial(v.id)} aria-label="Remove vial row">
                <Trash2 size={15} style={{ color: 'var(--danger)' }} />
              </button>
            </div>
          ))}
          <button className="flex items-center gap-1 rounded-full px-3 py-2 text-xs font-bold"
            style={{ background: 'var(--surface-sunk)' }}
            onClick={() => addVial(row.peptideId, { vialMg: row.vialMg })}>
            <Plus size={13} /> Add vial purchase
          </button>
        </motion.div>
      )}
    </Row>
  )
}

function ConsumableRow({ row }) {
  const m = useMoney()
  const restock = useStore((s) => s.restock)
  const setRestockQty = useStore((s) => s.setRestockQty)
  const clearRestockQty = useStore((s) => s.clearRestockQty)
  const toggleRestockChecked = useStore((s) => s.toggleRestockChecked)
  const setRestockUnitCost = useStore((s) => s.setRestockUnitCost)
  const setRestockDelivery = useStore((s) => s.setRestockDelivery)
  const checked = !!restock.checked?.[row.key]
  const [editing, setEditing] = useState(false)

  return (
    <Row checked={checked} onToggle={() => toggleRestockChecked(row.key)}
      checkLabel={`${checked ? 'Un-tick' : 'Tick'} ${row.label} as ordered`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-black leading-tight">{row.label}</p>
          <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            suggested {row.suggestedVials} {row.unitLabel}
          </p>
        </div>
        <span className="text-xs font-black tabular-nums">{money(row.qty * m.vial(row.unitCostUsd))}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <QtyStepper value={row.qty} suggested={row.suggestedVials}
          onChange={(n) => setRestockQty(row.key, n)} onReset={() => clearRestockQty(row.key)} />
        {editing ? (
          <label className="flex items-center gap-1 text-xs font-bold">
            $
            <NumberField step="0.01" className="!w-20 !py-1 !text-xs"
              aria-label={`Unit cost for ${row.label}`}
              value={row.unitCostUsd} min={0}
              onChange={(n) => setRestockUnitCost(row.id, n ?? 0)}
              onBlur={() => setEditing(false)} autoFocus />
            USD each
          </label>
        ) : (
          <button onClick={() => setEditing(true)} className="flex items-center gap-1 text-xs font-bold" style={{ color: 'var(--text-2)' }}>
            <Pencil size={11} /> {money(m.vial(row.unitCostUsd))} each
            {row.unitCostUsd === DEFAULT_UNIT_COSTS_USD[row.id] ? ' (default)' : ''}
          </button>
        )}
      </div>
      <div className="mt-2">
        <DeliveryField value={restock.delivery?.[row.key] || ''} onChange={(d) => setRestockDelivery(row.key, d)} />
      </div>
    </Row>
  )
}
