import { ChevronRight } from 'lucide-react'
import useStore, { todayStr } from '../../store/useStore'
import { useHealth } from '../../health/state'
import useHealthModel from './useHealthModel'
import { HEALTH_BANDS } from './bands'
import { RollingNumber } from '../ui/Interact'

/**
 * Today's one thin readiness row: "Readiness 70 · High" with a coloured dot.
 * Tap opens Sleep › Last night. The full card left Today in the elite pass;
 * its numbers are all in Sleep, and "Why did you wake?" sits at the top there.
 */
export default function ReadinessLine({ goTo }) {
  const available = useHealth((s) => s.available)
  const connected = useStore((s) => s.healthSettings.connected)
  const model = useHealthModel()
  if (!available) return null
  if (!connected) {
    return (
      <button onClick={() => goTo?.('health')} className="flex w-full items-center gap-2 py-1 text-left text-[13px] font-medium" style={{ color: 'var(--text-3)' }} data-testid="readiness-line-connect">
        <span className="min-w-0 flex-1">Connect Apple Health for readiness</span>
        <ChevronRight size={15} />
      </button>
    )
  }
  const r = model.readiness(todayStr())
  const band = r.status === 'ok' ? HEALTH_BANDS[r.band] : null
  return (
    <button onClick={() => goTo?.('last-night')} className="flex w-full items-center gap-2 py-1 text-left" data-testid="readiness-line" data-band={r.band || ''}>
      <i aria-hidden className="block h-2 w-2 shrink-0 rounded-full" style={{ background: band ? band.tone : 'var(--text-3)' }} />
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">
        Readiness{' '}
        {r.status === 'ok' && <><RollingNumber value={r.score} /> <span style={{ color: 'var(--text-3)' }}>·</span> <span style={{ color: band.tone }}>{r.bandLabel}</span></>}
        {r.status === 'building' && <span style={{ color: 'var(--text-2)' }}>building, day {r.buildingDay} of 14</span>}
        {r.status === 'insufficient' && <span style={{ color: 'var(--text-2)' }}>not enough data last night</span>}
      </span>
      <ChevronRight size={15} className="shrink-0" style={{ color: 'var(--text-3)' }} />
    </button>
  )
}
