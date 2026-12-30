import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence, useAnimationControls } from 'framer-motion'
import { Plus, Minus, ChevronRight, Check } from 'lucide-react'
import useStore from '../../store/useStore'
import { round } from '../../lib/calc'
import { stockStatus, STATUS, sealedStrip } from '../../lib/stockView'
import { haptic } from '../../lib/feedback'
import Modal from '../ui/Modal'
import { ContextMenu, RollingNumber, useLongPress, useMotionLevel } from '../ui/Interact'

const TONE = { danger: 'var(--danger)', warn: 'var(--warn)', good: 'var(--good)', quiet: 'var(--text-3)' }
const GHOST = { background: 'var(--surface-sunk)', color: 'var(--text)' }

/** "● Order soon": one word and a dot. */
export function StatusWord({ row }) {
  const st = STATUS[stockStatus(row)]
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold" data-testid="stock-status" data-status={st.word}>
      <span className="h-2 w-2 rounded-full" style={{ background: TONE[st.tone] }} aria-hidden="true" />
      <span style={{ color: st.tone === 'good' || st.tone === 'quiet' ? 'var(--text-2)' : TONE[st.tone] }}>{st.word}</span>
    </span>
  )
}

/**
 * A vial, drawn. The liquid sits at `level` (0 to 1) and springs to a new level;
 * when it drops the surface wobbles. Sealed vials are small and full.
 */
export function VialGlyph({ level = 1, size = 'lg', expired = false, sealed = false, other = false, testid }) {
  const motionLevel = useMotionLevel()
  const w = size === 'lg' ? 30 : 15
  const h = size === 'lg' ? 56 : 28
  const capH = h * 0.16
  const bodyY = capH + h * 0.04
  const bodyH = h - bodyY
  const clamped = Math.max(0, Math.min(1, level))
  const liquidH = bodyH * clamped
  const wobble = useAnimationControls()
  const prev = useRef(clamped)
  useEffect(() => {
    if (motionLevel === 'full' && clamped < prev.current - 0.001) {
      wobble.start({ rotate: [0, -7, 5, -3, 1.5, 0], transition: { duration: 0.8, ease: 'easeOut' } })
    }
    prev.current = clamped
  }, [clamped, motionLevel, wobble])
  const liquid = expired ? 'var(--danger)' : clamped < 0.15 && !sealed ? 'var(--warn)' : 'var(--text-2)'
  const id = useRef(`v${Math.random().toString(36).slice(2, 8)}`).current
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={expired ? 'pulse-danger' : undefined} data-testid={testid} data-level={round(clamped, 2)} aria-hidden="true" style={{ overflow: 'visible', borderRadius: 4 }}>
      <defs><clipPath id={id}><rect x={1} y={bodyY} width={w - 2} height={bodyH - 1} rx={size === 'lg' ? 5 : 3} /></clipPath></defs>
      <rect x={w * 0.18} y={0} width={w * 0.64} height={capH} rx={2} fill={other ? 'var(--text-3)' : 'var(--text-2)'} opacity={0.9} />
      <g clipPath={`url(#${id})`}>
        <rect x={0} y={bodyY} width={w} height={bodyH} fill="var(--surface-sunk)" />
        <motion.g animate={wobble} style={{ originX: '50%', originY: `${bodyY + bodyH - liquidH}px` }}>
          <motion.rect x={-w * 0.25} width={w * 1.5} fill={liquid} opacity={sealed ? 0.45 : 0.75}
            initial={false} animate={{ y: bodyY + bodyH - liquidH, height: liquidH + 2 }}
            transition={motionLevel === 'off' ? { duration: 0 } : { type: 'spring', stiffness: 140, damping: 16 }} />
        </motion.g>
      </g>
      <rect x={1} y={bodyY} width={w - 2} height={bodyH - 1} rx={size === 'lg' ? 5 : 3} fill="none" stroke={expired ? 'var(--danger)' : 'var(--border-strong, var(--text-3))'} strokeWidth={1.2} />
    </svg>
  )
}

/** Plus that adds one on a tap, and keeps adding while held; one commit on release. */
function HoldPlus({ onCommit, label }) {
  const [pending, setPending] = useState(0)
  const timer = useRef(null)
  const count = useRef(0)
  const stop = (commit) => {
    clearTimeout(timer.current); clearInterval(timer.current); timer.current = null
    const n = count.current
    count.current = 0
    setPending(0)
    if (commit && n > 0) onCommit(n)
  }
  const start = (e) => {
    e.stopPropagation()
    count.current = 1
    setPending(1)
    haptic('tick')
    timer.current = setTimeout(() => {
      timer.current = setInterval(() => { count.current += 1; setPending(count.current); haptic('tick') }, 160)
    }, 450)
  }
  useEffect(() => () => stop(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="relative">
      <AnimatePresence>
        {pending > 1 && (
          <motion.span initial={{ y: 4, opacity: 0 }} animate={{ y: -2, opacity: 1 }} exit={{ opacity: 0 }}
            className="num absolute -top-6 left-1/2 -translate-x-1/2 rounded-full px-2 py-0.5 text-[13px] font-bold" style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}>
            +{pending}
          </motion.span>
        )}
      </AnimatePresence>
      <button onPointerDown={start} onPointerUp={(e) => { e.stopPropagation(); stop(true) }} onPointerLeave={() => timer.current && stop(true)} onPointerCancel={() => stop(false)}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCommit(1) } }}
        aria-label={label} data-testid="stock-plus" className="flex h-11 w-11 items-center justify-center rounded-full" style={GHOST}>
        <Plus size={18} />
      </button>
    </span>
  )
}

/**
 * One compound: the open vial with its level, the sealed vials beside it, one
 * status word, + and −. Tap a sealed vial to open it; hold one to choose the
 * batch. An expired open vial pulses red; tapping it bins it and opens the next.
 */
export function StockCard({ row: r, onDetails }) {
  const vials = useStore((s) => s.vials)
  const openSealedVial = useStore((s) => s.openSealedVial)
  const bumpSealed = useStore((s) => s.bumpSealed)
  const binAndOpen = useStore((s) => s.binAndOpen)
  const level = useMotionLevel()
  const [confirm, setConfirm] = useState(null) // 'binOpen' | 'bin'
  const [picker, setPicker] = useState(false)
  const [lifting, setLifting] = useState(null)
  const strip = sealedStrip(vials, r.peptideId, { openMg: r.vialMg })
  const expired = !!r.expiry?.expired
  const fill = r.open && r.vialMg ? r.openRemainingMg / r.vialMg : 0
  const openKey = r.open?.id || r.open?.activatedAt || 'none'

  const openOne = (batchId) => {
    if (level !== 'full') { openSealedVial(r.peptideId, { batchId }); return }
    setLifting(batchId || strip.shown[0]?.key)
    setTimeout(() => { openSealedVial(r.peptideId, { batchId }); setLifting(null) }, 220)
  }
  const minus = () => {
    if (strip.total > 0) bumpSealed(r.peptideId, -1)
    else if (r.open) setConfirm('bin')
  }
  const tapOpenVial = () => {
    if (expired) setConfirm('binOpen')
    else onDetails()
  }
  const holdSealed = useLongPress(() => { haptic('press'); setPicker(true) })

  const menu = [
    { label: 'Open a vial', onSelect: () => openOne(), hidden: !strip.total, testid: 'ctx-open-vial' },
    { label: 'Choose vendor or strength', onSelect: () => setPicker(true), hidden: strip.batches.length < 2 },
    { label: 'Add a sealed vial', onSelect: () => bumpSealed(r.peptideId, 1) },
    { label: 'Bin the open vial', onSelect: () => setConfirm('bin'), hidden: !r.open, tone: 'danger' },
    { label: 'Details', onSelect: onDetails },
  ]

  return (
    <>
    <ContextMenu actions={menu} testid="stock-card-wrap">
      <div className="card tappable cursor-pointer p-4" data-testid="stock-group" data-peptide={r.peptideId} data-status={STATUS[stockStatus(r)].word}
        onClick={(e) => { if (!e.target.closest('button')) onDetails() }}>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">
            {r.name}{r.vialMg ? <span className="num ml-1.5 text-[13px] font-medium" style={{ color: 'var(--text-2)' }}>{round(r.vialMg, 2)} mg</span> : null}
          </p>
          <StatusWord row={r} />
        </div>

        <div className="mt-3 flex items-end gap-3">
          {/* the open vial */}
          <button onClick={tapOpenVial} className="relative flex h-[60px] w-[34px] shrink-0 items-end justify-center" data-testid="open-vial"
            aria-label={expired ? `${r.name} vial expired, bin it and open a new one` : r.open ? `${r.name} open vial, ${Math.round(fill * 100)} percent left` : `${r.name}, no open vial`}>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={openKey} className="block"
                initial={level === 'full' ? { x: 36, y: -14, opacity: 0 } : { opacity: 0 }}
                animate={{ x: 0, y: 0, opacity: 1 }} exit={{ opacity: 0, scale: 0.85 }}
                transition={level === 'off' ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 24 }}>
                {r.open ? <VialGlyph level={fill} expired={expired} testid="open-vial-glyph" /> : <span className="block h-[56px] w-[30px] rounded-[6px]" style={{ border: '1.5px dashed var(--text-3)' }} />}
              </motion.span>
            </AnimatePresence>
          </button>

          {/* the sealed ones */}
          <div className="flex min-w-0 flex-1 items-end gap-1.5" data-testid="sealed-strip">
            <AnimatePresence initial={false}>
              {strip.shown.map((v, i) => (
                <motion.button key={v.key} layout onClick={() => openOne(v.batchId)} {...holdSealed}
                  onPointerDown={(e) => { e.stopPropagation(); holdSealed.onPointerDown?.(e) }}
                  data-testid="sealed-vial" aria-label={`Open a sealed ${r.name} ${v.mg} mg vial`}
                  initial={level === 'full' ? { scale: 0, y: 8 } : { opacity: 0 }}
                  animate={lifting === v.key || (lifting === v.batchId && i === strip.shown.findIndex((x) => x.batchId === v.batchId)) ? { y: -14, x: -12, scale: 1.1 } : { scale: 1, y: 0, x: 0, opacity: 1 }}
                  exit={level === 'full' ? { x: 16, opacity: 0 } : { opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                  className="flex flex-col items-center">
                  <VialGlyph size="sm" sealed other={v.other} />
                  {v.other && <span className="num mt-0.5 text-[11px] font-semibold" style={{ color: 'var(--text-3)' }}>{round(v.mg, 1)}</span>}
                </motion.button>
              ))}
            </AnimatePresence>
            {strip.more > 0 && <span className="num pb-1 text-[13px] font-semibold" style={{ color: 'var(--text-2)' }} data-testid="sealed-more">+{strip.more}</span>}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button onClick={minus} disabled={!strip.total && !r.open} aria-label={`One ${r.name} vial fewer`} data-testid="stock-minus"
              className="flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30" style={GHOST}>
              <Minus size={18} />
            </button>
            <HoldPlus label={`Add a sealed ${r.name} vial`} onCommit={(n) => bumpSealed(r.peptideId, n)} />
          </div>
        </div>

        <button onClick={onDetails} className="mt-3 flex w-full items-center gap-2 text-left" data-testid="stock-details">
          <span className="min-w-0 flex-1 text-[13px] font-medium" style={{ color: 'var(--text-2)' }} data-testid="stock-open-line">
            {r.untracked ? 'Not tracked'
              : r.open ? <><RollingNumber value={r.dosesLeft ?? 0} /> {r.dosesLeft === 1 ? 'dose' : 'doses'} left</>
                : r.out ? 'Out of stock' : 'No open vial'}
            {' · '}<RollingNumber value={strip.total} testid="sealed-count" /> sealed
            {r.needsMixing ? ' · not mixed yet' : ''}
            {r.expiry?.showUseBy && !expired ? <> · <span style={{ color: 'var(--warn)' }} data-testid="stock-use-by">{r.expiry.useBy}</span></> : null}
          </span>
          <span className="flex items-center text-[13px] font-semibold" style={{ color: 'var(--text-2)' }}>Details <ChevronRight size={14} /></span>
        </button>
      </div>
    </ContextMenu>

        <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm === 'binOpen' ? 'Bin it and open a new one?' : 'Bin the open vial?'}>
          <div className="space-y-3 pb-2" data-testid="bin-confirm">
            <p className="text-[15px]" style={{ color: 'var(--text-2)' }}>
              {confirm === 'binOpen'
                ? (strip.total ? `The ${r.name} vial is past its fridge life. It is marked finished and the next sealed one opens.` : `The ${r.name} vial is past its fridge life. It is marked finished. No sealed vial is left to open.`)
                : `The open ${r.name} vial is marked finished. Undo puts it back.`}
            </p>
            <button onClick={() => { binAndOpen(r.peptideId); setConfirm(null) }} data-testid="bin-yes"
              className="btn-primary w-full rounded-full py-3 text-[15px] font-black">
              {confirm === 'binOpen' && strip.total ? 'Bin it and open a new one' : 'Bin it'}
            </button>
          </div>
        </Modal>

        <Modal open={picker} onClose={() => setPicker(false)} title={`Open which ${r.name}?`}>
          <div className="rows pb-2" data-testid="batch-picker">
            {strip.batches.map((b) => (
              <button key={b.id} onClick={() => { setPicker(false); openOne(b.id) }} className="flex w-full items-center gap-3 py-3 text-left" data-testid="batch-pick">
                <VialGlyph size="sm" sealed />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{round(b.vialMg, 2)} mg{b.vendor ? ` · ${b.vendor}` : ''}</span>
                  <span className="num block text-[13px]" style={{ color: 'var(--text-2)' }}>{b.qtyOnHand} sealed{b.lot ? ` · batch ${b.lot}` : ''}</span>
                </span>
                <Check size={16} style={{ color: 'var(--text-3)' }} />
              </button>
            ))}
          </div>
        </Modal>
    </>
  )
}

/** A blend made here: the mixed vial, "Can mix 9 more", Mix a new batch (the recipe follows). */
export function BlendCard({ row: r, onDetails }) {
  const mix = useStore((s) => s.mixBlendBatch)
  const fill = r.open && r.vialMg ? r.openRemainingMg / r.vialMg : 0
  const level = useMotionLevel()
  return (
    <div className="card tappable cursor-pointer p-4" data-testid="stock-group" data-peptide={r.peptideId} data-blend="true" data-status={STATUS[stockStatus(r)].word}
      onClick={(e) => { if (!e.target.closest('button')) onDetails() }}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">{r.name}<span className="ml-1.5 text-[13px] font-medium" style={{ color: 'var(--text-2)' }}>my blend</span></p>
        <StatusWord row={r} />
      </div>
      <div className="mt-3 flex items-end gap-3">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={r.open?.id || r.open?.activatedAt || 'none'} className="block shrink-0" data-testid="blend-level"
            initial={level === 'full' ? { y: -14, opacity: 0 } : { opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24 }}>
            {r.open ? <VialGlyph level={fill} expired={!!r.expiry?.expired} /> : <span className="block h-[56px] w-[30px] rounded-[6px]" style={{ border: '1.5px dashed var(--text-3)' }} />}
          </motion.span>
        </AnimatePresence>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{r.open ? <><RollingNumber value={r.dosesLeft ?? 0} /> {r.dosesLeft === 1 ? 'dose' : 'doses'} left</> : 'No batch mixed'}</span>
          <span className="block text-[13px] font-medium" style={{ color: r.canMix ? 'var(--text-2)' : 'var(--warn)' }} data-testid="blend-can-mix">
            {r.canMix ? <>Can mix <RollingNumber value={r.canMix} /> more</> : 'Not enough of a part to mix another'}
          </span>
        </span>
      </div>
      <div className="mt-3 flex gap-2">
        <button onClick={() => { haptic('vialOpen'); mix(r.peptideId) }} disabled={!r.canMix} className="flex-1 rounded-full py-2.5 text-[13px] font-black disabled:opacity-40" style={GHOST} data-testid="blend-mix-batch">
          Mix a new batch
        </button>
        <button onClick={onDetails} className="flex items-center rounded-full px-4 text-[13px] font-semibold" style={{ color: 'var(--text-2)' }} data-testid="stock-details">Details <ChevronRight size={14} /></button>
      </div>
    </div>
  )
}
