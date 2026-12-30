import { useRef, useState } from 'react'
import { MOTION_LEVELS, MOTION_LABEL } from '../lib/interact'
import { motion } from 'framer-motion'
import * as Icons from 'lucide-react'
import {
  Download, RotateCcw, Award, History, ShieldCheck, Upload, CalendarPlus, Check, AlertTriangle, Wand2,
  Pause,
} from 'lucide-react'
import { format, parseISO } from 'date-fns'
import useStore, { todayStr } from '../store/useStore'
import NumberField from './ui/NumberField'
import { formatDose } from '../lib/calc'
import { buildBackup, restoreBackup, validateBackup, describeBackup, backupFilename } from '../lib/backup'
import SiteMapSettings from './reaction/SiteMapSettings'
import { buildIcs } from '../lib/calendar'
import { deliveryEvents } from '../lib/restock'
import { addDaysStr } from '../lib/schedule'
import { DEFAULT_FX_USD_TO_AUD } from '../lib/cost'
import { activePause } from '../lib/pauses'
import PauseSheet from './PauseSheet'
import PauseHistory from './PauseHistory'

export default function SettingsTab({ goTo }) {
  const settings = useStore((s) => s.settings)
  const doseLogs = useStore((s) => s.doseLogs)
  const peptides = useStore((s) => s.peptides)
  const updateSettings = useStore((s) => s.updateSettings)
  const resetAll = useStore((s) => s.resetAll)
  const undoLog = useStore((s) => s.undoLog)
  const [confirmReset, setConfirmReset] = useState(false)
  const [pausing, setPausing] = useState(false)
  const pauses = useStore((s) => s.pauses)
  const live = activePause(pauses, todayStr())


  const exportJson = () => {
    try {
      const state = useStore.getState()
      const data = {
        exportedAt: new Date().toISOString(),
        peptides: state.peptides, vials: state.vials, doseLogs: state.doseLogs,
        knownGoodMixes: state.knownGoodMixes, titration: state.titration,
        openVials: state.openVials, settings: state.settings,
        mixExplored: state.mixExplored, symptomLogs: state.symptomLogs,
        measurements: state.measurements, photos: state.photos, bodyGoals: state.bodyGoals,
        bodyRefs: state.bodyRefs,
        gearItems: state.gearItems, gearSwaps: state.gearSwaps, gearOptions: state.gearOptions,
        injectionRecords: state.injectionRecords, reactions: state.reactions,
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `peptide-command-center-${format(new Date(), 'yyyy-MM-dd')}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      alert(`Export failed: ${e.message}`)
    }
  }

  const recentLogs = [...doseLogs].reverse().slice(0, 10)

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-2xl font-black tracking-tight">Settings</h1>
        <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
          Lead time, currency, backup and reset
        </p>
      </div>

      {/* Breaks. Above the rest because it is the one thing here you press
          rather than configure, and the day you want it you want it now. */}
      <div className="space-y-2">
        <button onClick={() => setPausing(true)} disabled={!!live} data-testid="settings-pause"
          className="flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-black disabled:opacity-40"
          style={{ background: 'var(--surface-sunk)', color: 'var(--text)' }}>
          <Pause size={15} /> {live ? 'Already paused' : 'Pause the protocol'}
        </button>
        <p className="px-1 t-caption" style={{ color: 'var(--text-2)' }}>Breaks</p>
        <PauseHistory max={6} />
      </div>

      {/* settings */}
      <div className="card space-y-3 p-3">
        <Row label="Currency">
          <input className="input !w-20 text-center" value={settings.currency}
            onChange={(e) => updateSettings({ currency: e.target.value.toUpperCase().slice(0, 3) })} />
        </Row>
        {/* The only rate in the app. Vials are bought in USD and every dollar
            on screen is worked out from this at the moment it is drawn, so
            changing it here moves the whole app at once. */}
        <Row label="USD→AUD rate">
          <NumberField className="!w-24 text-center" value={settings.fx_usd_to_aud} min={0.01}
            aria-label="USD to AUD rate" data-testid="fx-rate"
            onChange={(n) => updateSettings({ fx_usd_to_aud: n > 0 ? n : DEFAULT_FX_USD_TO_AUD })} />
        </Row>
        <p className="-mt-1 px-1 text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
          Vial prices are held in USD. Every {settings.currency} figure in the app is this rate times that,
          nothing is stored in {settings.currency}, so correcting the rate corrects the whole history at once.
        </p>
        <Row label="Restock lead time (days)">
          <NumberField className="!w-20 text-center" value={settings.restockLeadDays} min={1} integer
            aria-label="Restock lead time in days"
            onChange={(n) => updateSettings({ restockLeadDays: n ?? 1 })} />
        </Row>
        {/* Full: springs, swipes and every haptic. Calm: fades and the haptics that
            mean something. Off: nothing moves or buzzes. iOS Reduce Motion caps it at Calm. */}
        <Row label="Your name">
          <input className="input !w-36" value={settings.userName === undefined ? 'Buzz' : settings.userName} placeholder="For the greeting"
            onChange={(e) => updateSettings({ userName: e.target.value.slice(0, 24) })} aria-label="Your name, for the greeting on Today" data-testid="user-name" />
        </Row>
        <Row label="Motion and haptics">
          <div className="sunk flex p-1" style={{ borderRadius: 'var(--r-pill)' }} data-testid="motion-setting">
            {MOTION_LEVELS.map((m) => (
              <button key={m} onClick={() => updateSettings({ motion: m })} data-testid={`motion-${m}`}
                aria-pressed={(settings.motion || 'full') === m}
                className="min-h-[32px] rounded-full px-3 text-[13px] font-bold"
                style={(settings.motion || 'full') === m ? { background: 'var(--accent)', color: 'var(--accent-fg)' } : { color: 'var(--text-2)' }}>
                {MOTION_LABEL[m]}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Haptics">
          <button onClick={() => updateSettings({ haptics: !settings.haptics })}
            className="chip !py-2 font-bold" style={{ color: settings.haptics ? 'var(--good)' : 'var(--text-2)' }}>
            {settings.haptics ? 'On' : 'Off'}
          </button>
        </Row>
        <Row label="Celebration sound">
          <button onClick={() => updateSettings({ sound: !settings.sound })}
            className="chip !py-2 font-bold" style={{ color: settings.sound ? 'var(--good)' : 'var(--text-2)' }}>
            {settings.sound ? 'On' : 'Off'}
          </button>
        </Row>
        <Row label="Disclaimer">
          <button className="chip !py-2 font-bold" onClick={() => updateSettings({ disclaimerDismissed: false })}>
            Show again
          </button>
        </Row>
      </div>

      {/* recent history */}
      <div className="card p-3">
        <p className="mb-2 flex items-center gap-2 text-sm font-bold"><History size={15} style={{ color: 'var(--good)' }} /> Recent logs</p>
        {recentLogs.length === 0 && <p className="text-xs" style={{ color: 'var(--text-2)' }}>Nothing logged yet.</p>}
        <div className="space-y-2">
          {recentLogs.map((l) => {
            const p = peptides.find((x) => x.id === l.peptideId)
            return (
              <div key={l.id} className="flex items-center gap-2 text-xs font-semibold">
                <span className="w-14 shrink-0" style={{ color: 'var(--text-2)' }}>{format(parseISO(l.date), 'd MMM')}</span>
                <span className="flex-1 truncate leading-tight">{p?.name || l.peptideId}, {formatDose(l.doseValue, l.unit)}{l.insulinUnits ? ` (${l.insulinUnits} u)` : ''}</span>
                <button className="font-bold" style={{ color: 'var(--danger)' }} onClick={() => undoLog(l.id)}>undo</button>
              </div>
            )
          })}
        </div>
      </div>

      <BackupCard />
      <CalendarCard />

      {/* data */}
      <div className="card space-y-3 p-3">
        <button onClick={exportJson} className="flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-extrabold"
          style={{ background: 'var(--surface-sunk)' }}>
          <Download size={16} /> Export JSON (data only)
        </button>
        <p className="-mt-1 text-xs font-medium" style={{ color: 'var(--text-2)' }}>
          Structured data without photos. For a complete copy use Full backup above.
        </p>
        {confirmReset ? (
          <div className="space-y-2 text-center">
            <p className="text-xs font-bold" style={{ color: 'var(--danger)' }}>Wipe everything and restore seed data?</p>
            <div className="flex gap-2">
              <button className="flex-1 rounded-full py-2 text-sm font-extrabold" style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
                onClick={() => { resetAll(); setConfirmReset(false) }}>
                Yes, reset
              </button>
              <button className="flex-1 rounded-full py-2 text-sm font-extrabold" style={{ background: 'var(--surface-sunk)' }}
                onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button onClick={() => setConfirmReset(true)}
            className="flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-bold"
            style={{ background: 'var(--surface-sunk)', color: 'var(--danger)' }}>
            <RotateCcw size={15} /> Reset all data
          </button>
        )}
      </div>
      <SiteMapSettings />

      <button onClick={() => goTo?.('wizard')}
        className="btn-primary flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-black">
        <Wand2 size={16} /> Build / rebuild my protocol
      </button>

      <p className="pb-2 text-center text-xs font-medium" style={{ color: 'var(--text-2)' }}>
        Pepito + · data lives in your browser only
      </p>
      <PauseSheet open={pausing} onClose={() => setPausing(false)} />
    </div>
  )
}

function Row({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-semibold">{label}</span>
      {children}
    </div>
  )
}

// ---------- Full backup & restore ----------
function BackupCard() {
  const backupMeta = useStore((s) => s.backupMeta)
  const markBackedUp = useStore((s) => s.markBackedUp)
  const [busy, setBusy] = useState(null)
  const [progress, setProgress] = useState(null)
  const [pending, setPending] = useState(null) // parsed bundle awaiting confirm
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)
  const fileRef = useRef(null)

  const doBackup = async () => {
    setBusy('backup'); setError(null); setDone(null); setProgress(null)
    try {
      const bundle = await buildBackup((d, total) => total && setProgress(`Packing photos ${d}/${total}`))
      const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = backupFilename()
      a.click()
      URL.revokeObjectURL(url)
      markBackedUp(bundle.createdAt)
      const mb = (blob.size / 1e6).toFixed(2)
      setDone(`Backed up, ${bundle.counts.blobs} photo/scan file${bundle.counts.blobs === 1 ? '' : 's'} included (${mb} MB)`)
    } catch (e) {
      setError(`Backup failed: ${e.message}`)
    } finally {
      setBusy(null); setProgress(null)
    }
  }

  const pickFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null); setDone(null)
    try {
      const bundle = JSON.parse(await file.text())
      const problem = validateBackup(bundle)
      if (problem) { setError(problem); return }
      setPending(bundle)
    } catch {
      setError("That file couldn't be read as a backup.")
    }
  }

  const doRestore = async () => {
    setBusy('restore'); setError(null)
    try {
      await restoreBackup(pending, (d, total) => total && setProgress(`Restoring photos ${d}/${total}`))
      setPending(null)
      // reload so the store rehydrates cleanly from the restored data
      window.location.reload()
    } catch (e) {
      setError(`Restore failed: ${e.message}`)
      setBusy(null); setProgress(null)
    }
  }

  const info = pending ? describeBackup(pending) : null

  return (
    <div className="card space-y-3 p-3">
      <p className="flex items-center gap-2 text-sm font-bold">
        <ShieldCheck size={15} style={{ color: 'var(--good)' }} /> Full backup
      </p>
      <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
        Everything lives in this browser. One file saves all your data <span className="font-bold" style={{ color: 'var(--text)' }}>including progress photos and scans</span>, keep a copy somewhere safe.
      </p>

      <button onClick={doBackup} disabled={!!busy}
        className="btn-primary flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-black disabled:opacity-50">
        <Download size={16} /> {busy === 'backup' ? (progress || 'Packing…') : 'Back up everything'}
      </button>

      <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={pickFile} />
      <button onClick={() => fileRef.current?.click()} disabled={!!busy}
        className="flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-bold disabled:opacity-50"
        style={{ background: 'var(--surface-sunk)' }}>
        <Upload size={15} /> Restore from backup
      </button>

      <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
        {backupMeta?.lastBackupAt
          ? `Last backup ${format(parseISO(backupMeta.lastBackupAt), 'd MMM yyyy, HH:mm')}`
          : 'Never backed up'}
      </p>

      {done && <p className="text-xs font-bold" style={{ color: 'var(--good)' }}><Check size={12} className="mr-1 inline" />{done}</p>}
      {error && <p className="text-xs font-bold" style={{ color: 'var(--danger)' }}>{error}</p>}

      {pending && (
        <div className="rounded-[14px] p-3" style={{ background: 'color-mix(in srgb, var(--warn) 14%, transparent)', border: '1px solid color-mix(in srgb, var(--warn) 40%, transparent)' }}>
          <p className="flex items-center gap-2 text-xs font-black" style={{ color: 'var(--warn)' }}>
            <AlertTriangle size={14} /> Replace all current data?
          </p>
          <p className="mt-1 text-xs font-medium" style={{ color: 'var(--text-2)' }}>
            From {info.createdAt ? format(parseISO(info.createdAt), 'd MMM yyyy, HH:mm') : 'unknown date'},
            {' '}{info.peptides} peptides, {info.doseLogs} dose logs, {info.measurements} measurements,
            {' '}{info.symptomLogs} check-ins, {info.gearItems} supplies, {info.reactions} reactions, {info.blobs} photo/scan files.
            <span className="font-bold" style={{ color: 'var(--text)' }}> This overwrites everything currently in the app.</span>
          </p>
          <div className="mt-2 flex gap-2">
            <button onClick={doRestore} disabled={busy === 'restore'}
              className="flex-1 rounded-full py-2 text-xs font-black disabled:opacity-50"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}>
              {busy === 'restore' ? (progress || 'Restoring…') : 'Yes, restore'}
            </button>
            <button onClick={() => setPending(null)} disabled={busy === 'restore'}
              className="flex-1 rounded-full py-2 text-xs font-black" style={{ background: 'var(--surface-sunk)' }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Calendar (.ics) export ----------
function CalendarCard() {
  const restock = useStore((s) => s.restock)
  const peptides = useStore((s) => s.peptides)
  const titration = useStore((s) => s.titration)
  const [mode, setMode] = useState('ongoing')
  const [months, setMonths] = useState(3)
  const [includeDose, setIncludeDose] = useState(true)
  const [result, setResult] = useState(null)

  const doExport = () => {
    try {
      const from = new Date()
      const until = mode === 'range' ? new Date(addDaysStr(todayStr(), months * 30) + 'T23:59:59') : null
      const deliveries = deliveryEvents(restock, peptides)
      const { ics, eventCount } = buildIcs(peptides, titration, { from, until, includeDose, deliveries })
      if (eventCount === 0) {
        setResult({ ok: false, msg: 'No scheduled peptides to export, set a protocol first.' })
        return
      }
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `peptide-schedule-${todayStr()}.ics`
      a.click()
      URL.revokeObjectURL(url)
      setResult({ ok: true, msg: `${eventCount} recurring events exported, open the file to add them to your calendar.` })
    } catch (e) {
      setResult({ ok: false, msg: `Export failed: ${e.message}` })
    }
  }

  return (
    <div className="card space-y-3 p-3">
      <p className="flex items-center gap-2 text-sm font-bold">
        <CalendarPlus size={15} style={{ color: 'var(--text-2)' }} /> Calendar export
      </p>
      <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--text-2)' }}>
        This app can't send notifications. Export your schedule to your phone's calendar and let it remind you.
      </p>

      <div className="flex gap-2">
        {[['ongoing', 'Ongoing'], ['range', 'Date range']].map(([m, label]) => (
          <button key={m} onClick={() => setMode(m)}
            className="flex-1 rounded-full py-2 text-xs font-black"
            style={mode === m
              ? { background: 'var(--accent)', color: 'var(--accent-fg)' }
              : { background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
            {label}
          </button>
        ))}
      </div>

      {mode === 'range' && (
        <Row label="Length">
          <div className="flex gap-1">
            {[1, 3, 6, 12].map((m) => (
              <button key={m} onClick={() => setMonths(m)}
                className="rounded-full px-3 py-1 text-xs font-black"
                style={months === m ? { background: 'var(--accent)', color: 'var(--accent-fg)' } : { background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
                {m}mo
              </button>
            ))}
          </div>
        </Row>
      )}

      <Row label="Include dose in title">
        <button onClick={() => setIncludeDose(!includeDose)} className="chip !py-2 font-bold"
          style={{ color: includeDose ? 'var(--good)' : 'var(--text-2)' }}>
          {includeDose ? 'On' : 'Off'}
        </button>
      </Row>

      <button onClick={doExport} className="btn-primary flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-black">
        <CalendarPlus size={16} /> Download .ics
      </button>

      {result && (
        <p className="text-xs font-bold" style={{ color: result.ok ? 'var(--good)' : 'var(--danger)' }}>{result.msg}</p>
      )}
      <p className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>
        This is a <span className="font-bold" style={{ color: 'var(--text)' }}>snapshot</span>, titration changes won't update
        events already in your calendar. Re-export after you change your protocol.
      </p>
    </div>
  )
}
