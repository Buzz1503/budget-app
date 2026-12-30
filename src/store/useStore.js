import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { format } from 'date-fns'
import {
  seedPeptides, seedVials, seedTitration, seedOpenVials, seedRuns, seedDoseEvents,
  testosteroneEnanthate, TEST_E_ID, DEFAULT_BAC_ML, LEGACY_BAC_ML,
} from '../data/seed'
import { SEED_KNOWN_GOOD } from '../lib/mixing'
import { canPush } from '../lib/pushes'
import { pauseEnd } from '../lib/pauses'
import { applyScanHistory, moveStartEntry, repairStartPoint } from '../body/scanHistory'
import { migrateSourceFamilies } from '../body/sources'
import { applyScanImport } from '../body/scanImport'
import { validWakeTarget } from '../health/engine/planner'
import EVOLT_HISTORY from '../data/evolt_scans.json'
import { findMixedGroup, severityRank, migrateReactionLab } from '../lib/reactionTracker'
import { PIN_BY_ID } from '../lib/sitePins'
import { withIdentity } from '../lib/peptideIdentity'
import { applyImport } from '../lib/bloodImport'
import {
  seedGear, cleanItem, finishItem, withOption, newId as newGearId,
} from '../lib/gear'
import { DEFAULT_WINDOW_DAYS } from '../lib/siteRotation'
import { seedTests as seedBloodTests, seedMarkers as seedBloodMarkers } from '../lib/bloods'
import { currentRung, cycleInfo, addDaysStr, resolveDoseChange, levelStateOn } from '../lib/schedule'
import { pushDestination, isDue } from '../lib/due'
import { reanchoredWeekdays, restartedPeptide } from '../lib/logAnything'
import { isMyBlend, partsOfDose, nextBlend, blendCompoundFields, splitPart, recipeLine, kpvGhkBlend } from '../lib/blends'
import { planStocktake, STOCKTAKE_2026_12_29 } from '../lib/stocktake'
import { addAudit, pruneAudit } from '../lib/interact'
import { enrichPeptide } from '../lib/reference'
import { toPeptide } from '../lib/wizardDefaults'
import { countEntries } from '../lib/backup'
import { toMg, doseToUnits, concentration, isNasal, convertLadderForRoute } from '../lib/calc'
import { DEFAULT_BODY_REFS } from '../lib/metrics'
import { attributeSymptom, attributionSnapshot } from '../lib/attribution'
import { slotForCategory } from '../lib/supplements'
import { DEFAULT_HABITS } from '../lib/healthDefaults'
import { DEFAULT_AS_NEEDED, lastAmount, makeAsNeededLog, migrateVariableSupplements, migrateHabits, nothingUnusual, mergeMorningCheck } from '../sleep/logging'
import { backfillTopicals } from '../lib/topicals'
import { applyCheck, toAbandon, localDay } from '../lib/reactionCourse'
import { captureFor, normaliseNeedle, coDrawInfo } from '../lib/injectionCapture'
import { lastNeedle, rememberNeedle } from '../lib/needle'
import { DEFAULT_SAUNA_SETTINGS, newSession, sessionFromTimer, hhmmOf, cleanRating } from '../sauna/sauna'
import { haptic } from '../lib/feedback'
import { applyPendingActions } from '../native/actions'
import {
  changeVial, vialChangeNeeded, hasOpenVial, remainingMg as openRemainingMg, expiryOf, migrateVialModel,
  SNOOZE_ORDER_DAYS, recipeFor,
} from '../lib/vials'
import { DEFAULT_FX_USD_TO_AUD, referenceUsdPerVial } from '../lib/cost'

/** v28: add the KPV + GHK-Cu blend once, stock only, with nothing logged and nothing on the protocol. */
export function migrateKpvGhkBlend(s) {
  const peptides = s.peptides || []
  if (peptides.some((p) => p.blend && /kpv/i.test(p.name) && /ghk/i.test(p.name))) return s
  const t = format(new Date(), 'yyyy-MM-dd')
  const blend = kpvGhkBlend(peptides, t)
  const fields = blendCompoundFields(blend, peptides)
  const peptide = {
    id: 'blend-kpv-ghkcu', name: blend.name, route: 'SubQ', startDate: t, startedOn: t, frequency: 'daily', timing: 'Flexible', slot: 'AM',
    cycleOnDays: 0, cycleOffDays: 0, onProtocol: false, blend, ...fields,
  }
  return { ...s, peptides: [...peptides, peptide], titration: { ...(s.titration || {}), [peptide.id]: { level: 0, levelStartDate: t } } }
}

export const todayStr = () => format(new Date(), 'yyyy-MM-dd')
/** Local date and minutes after midnight for an epoch ms. */
export const localParts = (ms) => {
  const d = new Date(ms)
  return { date: format(d, 'yyyy-MM-dd'), minutes: d.getHours() * 60 + d.getMinutes() }
}

// localStorage wrapped so a genuine quota/security failure surfaces once, without crashing.
let storageErrorHandler = null
export function onStorageError(fn) { storageErrorHandler = fn }
const safeStorage = {
  getItem: (k) => {
    try { return localStorage.getItem(k) } catch { return null }
  },
  setItem: (k, v) => {
    try { localStorage.setItem(k, v) } catch (e) { storageErrorHandler?.(e) }
  },
  removeItem: (k) => {
    try { localStorage.removeItem(k) } catch { /* ignore */ }
  },
}

function initialState() {
  const t = todayStr()
  const peptides = withIdentity(seedPeptides(t))
  return {
    peptides,
    vials: seedVials(peptides),
    doseLogs: [],
    knownGoodMixes: [...SEED_KNOWN_GOOD],
    titration: seedTitration(peptides, t),
    openVials: seedOpenVials(peptides, t, new Date().toISOString()),
    mixExplored: [], // codex: sorted-pair keys the user has revealed
    symptomLogs: [],
    measurements: [], // body-comp entries (structured; no blobs)
    // where every "since" delta starts: { date, label, values, entryId, device } or null for the default
    bodyStart: null,
    // which source each body chart shows, by metric: { weight: 'scale', bodyFat: 'evolt' }
    chartSources: {},
    photos: [], // progress-photo metadata; blobs live in IndexedDB by blobKey
    bodyGoals: {}, // { metric: targetValue }; weight and bodyFat drive the Composition projection
    bodyProfile: { heightCm: null }, // height for FFMI; empty uses the latest scan's
    // Body › Measurements: sites shown in the log sheet (null: measured ones and the defaults),
    // better direction turned round per site, and the reminder every 2 weeks (src/body/tape.ts)
    tapeSettings: { sites: null, better: {}, reminder: false },
    // Heart: the good sleep reference { from, to } (null: the 8 weeks before the first Retatrutide dose),
    // compound switches { id, from, to, date }, dismissed switch offers, the transition window in days
    heartSettings: { reference: null, transitionDays: 14 },
    switches: [],
    switchDismissed: [],
    // Run 1. Why I woke, per night: { [date]: { tags: [], at, skipped? } }, asked once on Today
    wakeReasons: {},
    // nights left out of every analysis by choice (outlier nights): { [date]: { reason, at } }
    excludedNights: {},
    // stocktakes applied: [{ id, label, date, appliedAt, removed }] (the empty rows removed are kept here)
    stocktakes: [],
    // undone actions, hidden, kept 30 days: [{ id, message, source, undoneAt }]
    undoAudit: [],
    // overnight outside temperature per night from Open-Meteo: { [date]: { avgC, minC, at } }
    weatherNights: {},
    weatherSettings: { lat: -27.6, lon: 153.12, place: 'Rochedale South, Brisbane', enabled: true },
    readingReviews: {},                 // Scale weights that looked wrong, by "date|value": 'keep' or 'hide' (never deleted)
    // Fixed distances up a limb, in cm, so every arm/thigh reading is taken at
    // the identical spot. Set once, editable, shown next to the field each time.
    bodyRefs: { ...DEFAULT_BODY_REFS },
    backupMeta: { lastBackupAt: null, lastBackupEntryCount: 0, nudgeDismissedAt: null },
    // Oral supplements: the same daily-habit shape as the peptide stack, minus
    // everything that belongs to a needle. Logs are one row per taken-day.
    supplements: [],
    supplementLogs: [],
    // Doses deliberately not taken. Kept apart from doseLogs because a skip is
    // not a dose: nothing was drawn, nothing left the vial, and adherence has
    // to be able to tell the two apart from a plain miss.
    skips: [],
    /**
     * Doses moved to the next day.
     *
     * { id, peptideId, from, to, at } — a third outcome alongside logged and
     * skipped, and deliberately neither. "Not today, but I still mean to" is
     * what people actually do with a Mon/Thu compound, and recording it as a
     * skip would misreport a decision they did not make.
     */
    pushes: [],
    /**
     * Breaks from the protocol.
     *
     * { id, startedOn, endedOn, endsOn, reason, reasonText, note, peptideIds, at }
     * — the fourth outcome, and the only one that covers a stretch rather than a
     * single dose. `peptideIds: null` means the whole protocol. A pause draws
     * nothing, so stock is untouched and the days inside it are neither taken
     * nor missed; they are days the protocol was not running.
     */
    pauses: [],
    /**
     * Reaction tracker.
     *
     * One question: which peptide irritates the site, how badly, and for how
     * long. It reads the dose log but writes only here, so nothing in this
     * slice can disturb logging, stock or adherence.
     */
    reactionSettings: {
      checkTime: '20:00',      // when the evening check becomes due
      lastCheckAt: null,       // the last time the check was actually answered
      windowDays: DEFAULT_WINDOW_DAYS, // how far back "recent sites" looks
    },
    injectionRecords: [],      // {id, doseLogId, peptideId, pinId, siteGroup, side, timestamp, mixed}
    reactions: [],             // {injectionRecordId, ratings[], worstSeverity, goneAt, photoIds}
    safetyFlags: [],           // {id, date, type, clearedAt}
    /**
     * The photo site map.
     *
     * `photoKey` names an IndexedDB blob. The image itself never touches this
     * store, the repository or any build output, and is only in a backup when
     * `includePhotoInBackup` has been turned on by hand.
     */
    siteMap: {
      photoKey: null,
      importedAt: null,
      pinOverrides: {},        // { pinId: {x, y} } — everything else is the default table
      includePhotoInBackup: false,
    },
    /**
     * Supplies and equipment: needles, syringes, swabs, sharps.
     *
     * Its own ledger. It never reads or writes vials, doses, run-out dates or
     * adherence, and none of those read it.
     */
    gearItems: seedGear(),
    gearSwaps: [],             // one dated record per finished box
    gearOptions: {},           // dropdown values the user has added, by option key
    /**
     * Apple Health (native app only). The health data itself is never kept
     * here — it lives in its own IndexedDB cache (src/health/cache.ts), is
     * rebuilt from Health, and is left out of backups. What is kept here is
     * what the user chose and entered: settings, daily check-ins and habits.
     */
    healthSettings: {
      connected: false,                  // the first-run screen was completed
      sleepPriority: ['watch', 'withings', 'phone', 'other'],
      sleepSource: null,                 // the chosen sleep source by name, as Health lists it; null is any Apple Watch
      sleepNeedH: 8,
      maxHR: null,                       // null: 208 − 0.7 × age
      wakeTarget: null,                  // 'HH:MM'; null: median of the last 14 nights
      checkinEnabled: true,
      overlays: {},                      // per chart type: { ticks, changes, tenure, compounds, bloods }
    },
    checkins: {},                        // { 'YYYY-MM-DD': { energy, mood, appetite, drive } } — 1 to 5
    habits: DEFAULT_HABITS.map((h) => ({ ...h })),
    habitLogs: {},                       // { 'YYYY-MM-DD': { habitId: true | false } }
    /**
     * Sleep Lab (v26). As-needed items have no schedule: nothing is due,
     * nothing is missed, nothing reminds. Evening details sit beside the yes
     * or no answers in habitLogs (same evening date); the morning check is
     * filed under the date you woke up.
     */
    asNeededItems: DEFAULT_AS_NEEDED.map((i) => ({ ...i })),
    asNeededLogs: [],                    // { id, itemId, name, amount, unit, at, source }
    eveningDetails: {},                  // { 'YYYY-MM-DD': { drinks, lastDrinkAt, lastMealAt, wokenBy } }
    morningChecks: {},                   // { wakeDate: { rested, dreams, headache, dryMouth, pee, partner, at } }
    // What the Watch and the iPhone recorded overnight, by wake date. Not
    // re-derivable from Health, so it lives here and in the backup.
    //   restless and sounds: the removed Watch movement recording and Sleep sounds;
    //   no longer collected, kept as stored (and in the backup)
    //   lateUseMin: Screen Time minutes after bedtime (by the evening's date, see lateUse)
    nightExtras: {},
    withingsReports: [],                // Withings Medical Report summaries, one per period; never charted (src/body/import/withings.ts)
    sleepModeLog: {},                   // removed Watch Start sleep: lights out and get-up per wake date; kept, no longer collected
    soundsLog: [],                      // removed Sleep sounds: its start and stop log; kept, no longer collected
    lateUse: {},                         // { eveningDate: minutes } from the Screen Time monitor
    apneaOverrides: {},                  // STOP-BANG answers set by hand: { snoring: true, ... }
    sleepSettings: {
      // restlessness, sleepSounds, schedule: settings of the removed movement
      // recording and Sleep sounds; old values stay as stored, unused
      sleepAudioApps: ['YouTube'],       // left out of late phone use
      eveningPrompt: true,               // 30 min before planned bedtime
      morningPrompt: true,               // usual wake time + 30 min
      morningPromptAfterMin: 30,
      setupCardDismissed: false,
    },
    // Sauna (stage 2D). Sessions travel with the backup like any other log.
    saunaSessions: [],                   // see SaunaSession in src/sauna/sauna.ts
    saunaSettings: { ...DEFAULT_SAUNA_SETTINGS, timerNoteSeen: false, notifyAsked: false },
    saunaTimer: null,                    // { startedAt, targetMin, tempC, rounds } while one runs
    saunaDismissed: [],                  // Health workout ids answered "not a sauna"
    // Native surfaces (stage 3B): reminders, the Watch, the Face ID lock. All
    // in the backup. nativeState remembers which queued actions were applied
    // and which low-stock items have already had their one notification.
    notificationSettings: {
      amTime: '07:00', pmTime: '20:00', nudgeDelayMin: 90,
      doses: true, nudges: true, timeSensitive: true,
      reactions: true, reactionTime: '19:00', stock: true, sauna: true,
      countCheck: true, countTime: '18:00', // Sunday, once a week
      permissionAsked: false,
      remindOn: 'watch',                 // dose reminders on 'watch' | 'iphone' | 'both' (3C)
      restarts: true, restartTime: '19:00', // the evening before a cycled compound restarts
    },
    watchSettings: { countSaunaTowardMove: false, coolDown: true },
    securitySettings: { faceIdLock: false, graceSec: 0 },
    nativeState: { processedActionIds: [], stockAlerted: [], lastWatchSync: null, ordersSent: {}, orderSnoozed: {}, countCheckOn: null, watch: null },
    // Vials that have been used up. Kept as a record rather than deleted: it is
    // the only trace of how long a vial actually lasted.
    finishedVials: [],
    // Draws taken out of a shared vial by someone who is not on this protocol.
    // Deliberately not doseLogs: they move the vial, and nothing else.
    sharedDraws: [],
    // Every hand change to what is on the shelf (a count check, a typo fixed,
    // an order that arrived), with the reason. Kept so the shelf never changes
    // without a trace.
    stockAdjustments: [],
    // What the v25 move to the open-vial model did, per compound.
    stockMigration: null,
    // Not persisted: the questions waiting to be answered (change the vial,
    // thrown out?) and the change just made, for the recipe and its Undo.
    vialPrompts: [],
    lastVialChange: null,
    /**
     * How long each compound has been run, across stops and restarts.
     *
     * { peptideId: [{ id, startedOn, endedOn|null, reason }] } — the open run
     * is the one with endedOn null. Removing a compound closes its run rather
     * than deleting it, because "I ran this for four months last year" is a
     * fact about me that survives me taking it off the list.
     */
    runs: seedRuns(peptides, t),
    /**
     * Every change to what a dose actually was, in order.
     *
     * The titration slice only ever knew the rung it is on now, which cannot
     * draw a line. These are the points on it: step-ups, holds, manual
     * overrides, route changes and the run boundaries. Append-only.
     */
    doseEvents: seedDoseEvents(peptides, t),
    /**
     * Blood results.
     *
     * tests are the record, oldest first. Everything else is what the person
     * has said about it: markers the catalogue does not carry, intervals a
     * different lab printed, notes to themselves, and how often they mean to
     * retest a panel. The seed data is imported as ordinary tests rather than
     * held apart, because a result from 2014 is a result.
     */
    bloods: {
      tests: seedBloodTests(),
      customMarkers: [],
      rangeOverrides: {},   // { [markerName]: { refLow, refHigh } }
      markerNotes: {},      // { [markerName]: 'my own words' }
      retestIntervals: {},  // { [panel]: days }
    },
    coachMarks: {}, // one-time beginner tips already seen, by id
    // restock list: horizon, per-line quantity overrides, what's been ordered,
    // expected delivery dates, and editable consumable unit costs
    restock: { horizon: 'cycles', qty: {}, checked: {}, delivery: {}, unitCostsUsd: {} },
    // fx_usd_to_aud is the only half of a price that is allowed to change
    // without the vial changing. Everything in dollars is multiplied out from
    // it at render time — see lib/cost.js for why none of it is stored.
    settings: {
      currency: 'AUD', fx_usd_to_aud: DEFAULT_FX_USD_TO_AUD, restockLeadDays: 30,
      disclaimerDismissed: false, haptics: true, sound: false,
      // Settings › Motion and haptics: 'full' | 'calm' | 'off' (iOS Reduce Motion caps it at calm)
      motion: 'full',
    },
  }
}

let toastNonce = 0

/**
 * The v25 move onto the open-vial model, run after every earlier migration has
 * brought the save up to the shape this one starts from. Nothing is deleted:
 * sealed batches, finished vials, shared draws and dose logs are left exactly
 * as they were; the open vial keeps what the screen said was left in it.
 */
function migrateStock(s) {
  const t = todayStr()
  const now = new Date()
  const batches = (s.vials || []).map((v) => {
    if (v.addedAt) return v
    // batch ids carry the moment they were added, where they were made in the app
    const ms = Number(String(v.id || '').split('-')[1])
    return { ...v, addedAt: ms > 1e12 ? new Date(ms).toISOString() : null }
  })
  const moved = migrateVialModel({
    peptides: s.peptides || [], openVials: s.openVials || {}, vials: batches, doseLogs: s.doseLogs || [], todayStr: t, now,
  })
  return {
    ...s,
    openVials: moved.openVials,
    vials: moved.vials,
    stockAdjustments: s.stockAdjustments || [],
    stockMigration: { at: now.toISOString(), rows: moved.report },
  }
}

/**
 * v26, the Sleep Lab. Magnesium glycinate and phosphatidylserine become
 * variable-gram items (same ids, so their history stays; added when absent);
 * the habits become the evening factor list, with caffeine, cold plunge and
 * late meal hidden and their records kept.
 */
export function migrateSleepLab(s) {
  const t = todayStr()
  const sup = migrateVariableSupplements(s.supplements || [], (i) => `sup-sleep-${i}-${Date.now()}`, t)
  return {
    ...s,
    supplements: sup.supplements,
    habits: migrateHabits(s.habits || DEFAULT_HABITS.map((h) => ({ ...h }))),
    asNeededItems: s.asNeededItems || DEFAULT_AS_NEEDED.map((i) => ({ ...i })),
    asNeededLogs: s.asNeededLogs || [],
    eveningDetails: s.eveningDetails || {},
    morningChecks: s.morningChecks || {},
  }
}

function migrateBefore25(persisted, from) {
  if (!persisted || from >= 23) return persisted
  const s = { ...persisted }
  const t = todayStr()
  if (from < 22) {
    // v21/v22: the Evolt history and the estimated starting scan. Scans
    // already on record are left alone; an untimed copy of a scan is
    // replaced by the timed import; a starting point chosen by hand stays.
    const next = applyScanHistory(s.measurements || [], s.bodyStart, EVOLT_HISTORY)
    s.measurements = next.measurements
    s.bodyStart = next.bodyStart
    // a target wake time outside 03:00 to 12:00 was stored by mistake
    if (s.healthSettings?.wakeTarget && !validWakeTarget(s.healthSettings.wakeTarget)) {
      s.healthSettings = { ...s.healthSettings, wakeTarget: null }
    }
  }
  // v24 (stage 3B): notification, Watch and lock settings arrive with their
  // defaults through merge; nothing stored changes.
  if (from < 23) {
    // the estimated starting entry moves from 13 Jan to 1 Jan 2025, then
    // every entry is stamped with its family (Scale, Evolt or DEXA) and
    // keeps the source it had. Values are untouched; nothing is deleted.
    const moved = moveStartEntry(s.measurements || [], s.bodyStart)
    s.bodyStart = moved.bodyStart
    s.measurements = migrateSourceFamilies(moved.measurements).measurements
  }
  if (from < 20) {
    // Idempotent: a topical already on the shelf is reused and a night
    // that already has a log is left alone, so running this over a save
    // that has partly done it adds only what is missing.
    const next = backfillTopicals({
      supplements: s.supplements || [], supplementLogs: s.supplementLogs || [],
    }, t)
    s.supplements = next.supplements
    s.supplementLogs = next.supplementLogs
    // Reactions grow a lifecycle and injections remember who shared the
    // syringe. Past injections gain the co-draw fields from the dose they
    // hang off; their needle stays unrecorded rather than guessed, and
    // every reaction keeps the ratings it already had.
    s.injectionRecords = (s.injectionRecords || []).map((r) => {
      if (r.coDrawPeptideIds !== undefined) return r
      const co = coDrawInfo(s.doseLogs || [], r.doseLogId)
      return {
        ...r,
        coDraw: co.coDraw, coDrawId: co.coDrawId,
        coDrawPeptideIds: co.peptideIds.length ? co.peptideIds : [r.peptideId].filter(Boolean),
        needle: r.needle ?? null,
      }
    })
  }
  if (from < 19) {
    // Only ever added, never replaced: a save that somehow already has an
    // inventory keeps it. Nothing outside the three gear keys is touched,
    // which is the whole point of keeping it a separate ledger.
    s.gearItems = s.gearItems || seedGear()
    s.gearSwaps = s.gearSwaps || []
    s.gearOptions = s.gearOptions || {}
  }
  if (from < 18) {
    // Codes and colours are added, never overwritten: a library edited by
    // hand keeps whatever it was given.
    s.peptides = withIdentity(s.peptides || [])
    s.reactionSettings = {
      ...(s.reactionSettings || {}),
      windowDays: s.reactionSettings?.windowDays ?? DEFAULT_WINDOW_DAYS,
    }
  }
  if (from < 17) {
    // "Include map photo in backup" is meant to be off until somebody
    // turns it on. Nothing but the switch could ever have set it, and the
    // switch did not record that it had been used — so a `true` here
    // cannot be shown to be the user's choice, and a full-body photograph
    // is not a thing to leave in a backup file on the balance of doubt.
    if (s.siteMap && !s.siteMap.includePhotoInBackupSetAt) {
      s.siteMap = { ...s.siteMap, includePhotoInBackup: false }
    }
  }
  if (from < 16) {
    // Reaction Lab is gone. Its records are not: every injection is
    // re-pinned to the nearest site on the photo map, every check-in is
    // read as one of the four words, and every resolved date becomes a
    // "Gone" date. Anything that had no site to re-pin to is kept with
    // `needsPinning` set, so it can be placed by hand instead of being
    // dropped — the one thing a migration must never do.
    const { records, reactions, unmapped } = migrateReactionLab({
      injectionRecords: s.injectionRecords || [],
      reactions: s.reactions || [],
      reactionCheckins: s.reactionCheckins || [],
      reactionPhotos: s.reactionPhotos || [],
    })
    s.injectionRecords = records
    s.reactions = reactions
    s.safetyFlags = s.safetyFlags || []
    s.siteMap = s.siteMap || {
      photoKey: null, importedAt: null, pinOverrides: {}, includePhotoInBackup: false,
    }
    s.reactionSettings = {
      checkTime: s.reactionSettings?.windowTimes?.evening || '20:00',
      lastCheckAt: null,
    }
    if (unmapped.length) {
      // eslint-disable-next-line no-console
      console.warn(`[v16] ${unmapped.length} injection(s) had no site on the photo map and need pinning by hand:`, unmapped)
    }
    delete s.reactionCheckins
    delete s.reactionPhotos
    delete s.reactionTreatments
    delete s.investigations
    delete s.investigationSteps
  }
  if (from < 14) {
    // A save written before pauses existed has none. The key is created
    // so nothing downstream has to guard for it.
    s.pauses = s.pauses || []
  }
  if (from < 13) {
    // A save written before the Bloods tab existed has no results at all,
    // so it gets the seed — the same import a fresh install gets. A save
    // that somehow already has some keeps them untouched.
    // Anything the save already said about markers is kept; only the
    // results themselves are seeded, and only when there are none.
    s.bloods = {
      customMarkers: [],
      rangeOverrides: {},
      markerNotes: {},
      retestIntervals: {},
      ...(s.bloods || {}),
      tests: s.bloods?.tests?.length ? s.bloods.tests : seedBloodTests(),
    }
  }
  if (from < 12) {
    // Nothing to backfill — a save written before pushes existed simply
    // has none. The key is created so nothing downstream has to guard.
    s.pushes = s.pushes || []
  }
  if (from < 11) {
    // The app is dark only now. Nothing reads settings.theme any more, and
    // a dead key would otherwise ride along in every backup from here on.
    if (s.settings) {
      const { theme, ...settings } = s.settings
      s.settings = settings
    }
  }
  if (from < 10) {
    // Tenure needs a starting point and an open run for everything
    // already on the protocol. The honest one is the schedule's own
    // startDate — the first day the app believed a dose was due — and
    // the user can move it backwards from there.
    s.doseEvents = s.doseEvents || []
    s.runs = s.runs || {}
    for (const p of (s.peptides || [])) {
      if (!p.startedOn) p.startedOn = p.startDate || t
      if (!s.runs[p.id]?.length) {
        s.runs[p.id] = [{ id: `run-${p.id}`, startedOn: p.startedOn, endedOn: null }]
      }
      // The rung standing now is the only dose history that was ever
      // stored, so it becomes the first point on the line rather than
      // the line starting empty for everyone who upgrades.
      if (!s.doseEvents.some((e) => e.peptideId === p.id)) {
        s.doseEvents.push({
          id: `de-mig-${p.id}`, peptideId: p.id, kind: 'start', date: p.startedOn, at: null,
          to: p.ladder?.floor ?? null, unit: p.ladder?.unit ?? null,
        })
      }
    }
    // Rotation is gone: the reaction log, the path mode and the per-
    // compound zone described a feature that no longer exists, and a
    // dead slice in storage is a dead slice in every future backup.
    //
    // The siteId already on a dose log is left exactly where it is. Those
    // are records of things that happened, the app simply stops reading
    // the field — deleting history to tidy up a removed feature would be
    // the app editing the past to match its own present.
    delete s.siteReactions
    delete s.rotation
    s.peptides = (s.peptides || []).map(({ allowedZone, ...p }) => p)
  }
  if (from < 9) {
    // Money stops being stored in AUD. An existing costAud was entered at
    // whatever rate was in force then, and nothing recorded what that was
    // — so the default rate is the only honest divisor available, and the
    // result is the figure that reproduces what the user already sees.
    // A zero is dropped rather than carried across: it always meant
    // "never filled in", and keeping it would read as "this was free" and
    // block the reference price from ever standing in.
    const fx = DEFAULT_FX_USD_TO_AUD
    s.settings = { fx_usd_to_aud: fx, ...(s.settings || {}) }
    s.sharedDraws = s.sharedDraws || []
    s.vials = (s.vials || []).map((v) => {
      const { costAud, ...rest } = v
      const usd = rest.usdPerVial != null
        ? rest.usdPerVial
        : (costAud > 0 ? Math.round((costAud / fx) * 100) / 100 : null)
      return { ...rest, usdPerVial: usd, drawProfiles: rest.drawProfiles || [] }
    })
    // The restock list kept its own per-unit AUD overrides. Same rule.
    if (s.restock?.unitCosts) {
      s.restock = {
        ...s.restock,
        unitCostsUsd: Object.fromEntries(
          Object.entries(s.restock.unitCosts)
            .filter(([, aud]) => aud > 0)
            .map(([id, aud]) => [id, Math.round((aud / fx) * 100) / 100])
        ),
      }
      delete s.restock.unitCosts
    }
  }
  if (from < 8) {
    // XP, levels, badges and streaks are gone. Dropping the slice rather
    // than leaving it inert keeps a stale streak count out of every
    // future backup file, and there is nothing here worth restoring: it
    // only ever described how the app was used, never what was taken.
    delete s.gamification
    delete s.recapSeen
    delete s.needleNotes
  }
  if (from < 7) {
    s.finishedVials = s.finishedVials || []
    // Existing rows are already one-batch-per-peptide; they just predate
    // the extra fields. Nothing is restructured — the array always allowed
    // several rows per peptide, there was simply no way to add them.
    s.vials = (s.vials || []).map((v) => ({
      sealedExpiry: '', coaKey: null, coaMeta: null, ...v,
    }))
    // The active vial gains the clock the "doses left" count reads from.
    // Backdated to when it was reconstituted where that is known, so an
    // existing part-used vial does not suddenly read as full.
    s.openVials = Object.fromEntries(
      Object.entries(s.openVials || {}).map(([id, o]) => [id, {
        ...o,
        vialMg: o?.vialMg ?? (s.peptides || []).find((p) => p.id === id)?.recon?.vialMg ?? null,
        activatedAt: o?.activatedAt || (o?.reconstitutedAt ? `${o.reconstitutedAt}T00:00:00.000Z` : null),
      }])
    )
  }
  if (from < 6) s.skips = s.skips || []
  if (from < 5) {
    // The zone this step used to set is gone with rotation; the route
    // change it also made is not, so that half stays.
    s.peptides = (s.peptides || []).map((p) => (
      p.id === TEST_E_ID && p.route === 'IM' ? { ...p, route: 'SubQ' } : p
    ))
  }
  if (from < 4) {
    // new slices, empty — nothing to convert, just present
    s.supplements = s.supplements || []
    s.supplementLogs = s.supplementLogs || []
  }
  if (from < 3) {
    // v3: one reconstitution volume across the board. Only peptides still
    // sitting on their original seeded value are moved — a volume the user
    // chose themselves is theirs, and gets left alone.
    s.peptides = (s.peptides || []).map((p) => {
      const wasSeeded = LEGACY_BAC_ML[p.id]
      if (!wasSeeded || p.recon?.bacMl !== wasSeeded) return p
      return { ...p, recon: { ...p.recon, bacMl: DEFAULT_BAC_ML } }
    })
  }
  if (from < 2) {
    // v2: Semax and Selank can be switched to a nasal spray. The flag only
    // offers the choice — the route itself stays whatever the user has.
    s.peptides = (s.peptides || []).map((p) => (
      ['semax', 'selank'].includes(p.id) ? { ...p, intranasalCapable: true } : p
    ))
  }
  if (from >= 1) return s
  if (!s.peptides?.some((p) => p.id === TEST_E_ID)) {
    const te = testosteroneEnanthate(t)
    s.peptides = [...(s.peptides || []), te]
    s.titration = { ...(s.titration || {}), [TEST_E_ID]: { level: 0, levelStartDate: t } }
    s.openVials = {
      ...(s.openVials || {}),
      [TEST_E_ID]: { remainingMg: te.recon.vialMg, reconstitutedAt: null },
    }
    s.vials = [...(s.vials || []), {
      id: `vial-${TEST_E_ID}`, peptideId: TEST_E_ID, vialMg: te.recon.vialMg,
      usdPerVial: null, vendor: '', lot: '', drawProfiles: [], qtyPurchased: 1, qtyOnHand: 1,
    }]
  }
  return s
}

const useStore = create(
  persist(
    (set, get) => ({
      ...initialState(),
      toast: null, // transient, not persisted

      /**
       * A brief line about what just happened, with a way back.
       *
       * `undo` is a plain thunk rather than a serialised description of the
       * change, so reversing is the same code path as doing — there is no
       * second implementation of "what the opposite of this action is" to fall
       * out of step with the first.
       */
      // Every toast stays six seconds (the elite pass): long enough to catch a
      // mis-tap, short enough not to sit on the screen. A `dwell` passed by
      // older callers is ignored.
      showToast(message, undo = null, { kind = null } = {}) {
        set({ toast: { message, undo, nonce: ++toastNonce, ...(kind ? { kind } : {}) } })
      },
      dismissToast() {
        set({ toast: null })
      },
      runUndo() {
        const t = get().toast
        if (t?.undo) {
          t.undo()
          get()._auditUndo(t.message)
          haptic('undo')
        }
        set({ toast: null })
      },
      /** Run an undo from somewhere other than the toast (a row's Undo, the Watch), and keep it in the audit trail. */
      runUndoFn(message, fn) {
        if (typeof fn !== 'function') return false
        fn()
        get()._auditUndo(message)
        haptic('undo')
        return true
      },
      /** The hidden audit trail: what was undone and when, for 30 days. */
      _auditUndo(message, source = 'phone') {
        set((s) => ({ undoAudit: addAudit(s.undoAudit, { message: String(message || ''), source }) }))
      },
      /**
       * An undo that puts back exactly what was there: the named slices of the
       * store as they were before the action. Used by the actions added in the
       * elite pass (vial open, bin, add or remove a sealed vial).
       */
      _snapshotUndo(keys) {
        const s = get()
        const before = Object.fromEntries(keys.map((k) => [k, s[k]]))
        return () => { set(before); get()._refreshVialPrompts?.() }
      },

      // ---------- peptides ----------
      updatePeptide(id, patch) {
        set((s) => ({ peptides: s.peptides.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
      },
      updateLadder(id, patch) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id ? { ...p, ladder: { ...p.ladder, ...patch } } : p)),
        }))
      },
      // Switching between injecting and spraying changes the unit the dose is
      // counted in, so the ladder is converted rather than left reading mcg for
      // a spray bottle. Rounded to whole sprays and never below one — the
      // resulting mcg is shown right next to it, so any change is visible.
      setRoute(id, route) {
        set((s) => ({
          peptides: s.peptides.map((p) => {
            if (p.id !== id) return p
            const wasNasal = p.route === 'Nasal'
            const nowNasal = route === 'Nasal'
            if (wasNasal === nowNasal) return { ...p, route }
            return { ...p, route, ladder: convertLadderForRoute(p.ladder, nowNasal) }
          }),
        }))
        get()._recordDoseEvent(id, 'route', { note: route })
      },
      updateRecon(id, patch) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id ? { ...p, recon: { ...p.recon, ...patch } } : p)),
        }))
      },
      // `data.id` may carry a compound id from the matrix — keeping it as the
      // peptide id is what wires the new entry into Mix and co-draw
      // with no manual mapping. Returns null if that id is already in the stack.
      /** Append one point to the dose timeline. */
      _recordDoseEvent(peptideId, kind, patch = {}) {
        const ev = {
          id: `de-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          peptideId, kind, date: patch.date || todayStr(), at: new Date().toISOString(), ...patch,
        }
        set((s) => ({ doseEvents: [...(s.doseEvents || []), ev] }))
        return ev.id
      },

      /** Open a run for a compound, closing nothing — restarts stack up. */
      _openRun(peptideId, startedOn) {
        set((s) => {
          const mine = s.runs?.[peptideId] || []
          if (mine.some((r) => !r.endedOn)) return {}
          return {
            runs: {
              ...s.runs,
              [peptideId]: [...mine, {
                id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                startedOn: startedOn || todayStr(), endedOn: null,
              }],
            },
          }
        })
      },

      /** Close the open run. Never deletes one — the history is the point. */
      _closeRun(peptideId, reason = 'removed') {
        set((s) => {
          const mine = s.runs?.[peptideId] || []
          if (!mine.some((r) => !r.endedOn)) return {}
          return {
            runs: {
              ...s.runs,
              [peptideId]: mine.map((r) => (r.endedOn ? r : { ...r, endedOn: todayStr(), reason })),
            },
          }
        })
      },

      addPeptide(data = {}) {
        const t = todayStr()
        const id = data.id || `custom-${Date.now()}`
        if (get().peptides.some((p) => p.id === id)) return null
        const base = {
          route: 'SubQ', startDate: t, frequency: 'daily', timing: 'Flexible',
          cycleOnDays: 0, cycleOffDays: 0,
          ladder: { floor: 100, step: 100, intervalWeeks: 1, ceiling: 500, unit: 'mcg' },
          recon: { vialMg: 10, bacMl: 2, expiryDays: 28 },
          ...data,
          id,
        }
        // Attach the evidence reference and seed the descriptive protocol text.
        // Structured dose/ladder/recon are never derived from it.
        const peptide = { ...base, ...(enrichPeptide(base) || {}) }
        // startedOn is tenure and startDate is the schedule's anchor. They are
        // the same day when you start today, and different the moment you say
        // you have been on this since March — which is the whole point of it.
        if (!peptide.startedOn) peptide.startedOn = peptide.startDate || t
        set((s) => ({
          peptides: [...s.peptides, peptide],
          titration: { ...s.titration, [id]: { level: 0, levelStartDate: t } },
        }))
        // stock only (a blend not added yet, a vial bought for later): no run, no start, until it goes on the protocol
        if (peptide.onProtocol === false) return id
        get()._openRun(id, peptide.startedOn)
        get()._recordDoseEvent(id, 'start', {
          date: peptide.startedOn,
          to: peptide.ladder?.floor ?? null, unit: peptide.ladder?.unit ?? null,
        })
        return id
      },

      /**
       * Move a compound's start date, including backwards.
       *
       * Tenure only. No logs are written, no stock moves and adherence does not
       * shift — a date you were taking something on is not evidence that you
       * recorded it, and the app must not manufacture the difference.
       */
      setStartedOn(id, date) {
        if (!date) return
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id ? { ...p, startedOn: date } : p)),
          runs: {
            ...s.runs,
            [id]: (s.runs?.[id] || []).map((r, i) => (i === 0 ? { ...r, startedOn: date } : r)),
          },
          // The 'start' point is the same fact as the start date, so it moves
          // with it. Leaving it behind would draw a line that starts two years
          // after the run it belongs to.
          doseEvents: (s.doseEvents || []).map((e) => (
            e.peptideId === id && e.kind === 'start' ? { ...e, date } : e
          )),
        }))
      },

      /**
       * What I was doing before I started logging.
       *
       * Entered by hand, kept apart from logs, and labelled estimated wherever
       * it surfaces. It feeds tenure and the earliest segment of the timeline;
       * it never feeds adherence, because nothing here was recorded at the time.
       */
      setPriorDoseHistory(id, entries = []) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id
            ? { ...p, priorDoseHistory: entries.filter((e) => e && e.fromDate) }
            : p)),
        }))
      },
      addPriorDose(id, entry = {}) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id
            ? {
              ...p,
              priorDoseHistory: [...(p.priorDoseHistory || []), {
                id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                fromDate: entry.fromDate || todayStr(),
                dose: entry.dose ?? p.ladder?.floor ?? 0,
                unit: entry.unit || p.ladder?.unit || 'mcg',
                frequency: entry.frequency || p.frequency || 'daily',
              }].sort((a, b) => a.fromDate.localeCompare(b.fromDate)),
            }
            : p)),
        }))
      },
      removePriorDose(id, entryId) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id
            ? { ...p, priorDoseHistory: (p.priorDoseHistory || []).filter((e) => e.id !== entryId) }
            : p)),
        }))
      },
      setShortName(id, shortName) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === id ? { ...p, shortName: String(shortName || '').trim() } : p)),
        }))
      },
      /**
       * Take a compound out of my protocol.
       *
       * Protocol, stock and history are three independent layers, and this
       * touches exactly one of them. The vials you own stay on the shelf —
       * deleting them would be the app throwing away a record of your own
       * property — and the doses you actually took stay in the log, because
       * they happened. Stopping a compound is a statement about the future,
       * not permission to rewrite the past.
       *
       * The only thing that ends is the schedule.
       */
      removePeptide(id) {
        // Closes the run rather than forgetting it: re-adding later starts a
        // second run beside the first, and the lifetime total is the sum of both.
        get()._closeRun(id, 'removed')
        get()._recordDoseEvent(id, 'stop')
        set((s) => {
          const titration = { ...s.titration }
          const openVials = { ...s.openVials }
          delete titration[id]
          delete openVials[id]
          return {
            peptides: s.peptides.filter((p) => p.id !== id),
            titration,
            openVials,
          }
        })
      },

      // ---------- titration (tolerance-gated) ----------
      confirmStepUp(id) {
        const s = get()
        const p = s.peptides.find((x) => x.id === id)
        if (!p) return
        const { level, maxLevel, rungs } = currentRung(p, s.titration[id])
        if (level >= maxLevel) return
        const newLevel = level + 1
        set((st) => ({
          titration: { ...st.titration, [id]: { level: newLevel, levelStartDate: todayStr() } },
        }))
        get()._recordDoseEvent(id, 'step-up', {
          from: rungs[level], to: rungs[newLevel], unit: p.ladder.unit,
        })
        const prev = s.titration[id]
        get().showToast(
          `${p.name} stepped up to ${rungs[newLevel]} ${p.ladder.unit}`,
          () => set((st) => ({ titration: { ...st.titration, [id]: prev } }))
        )
      },
      holdStepUp(id) {
        // declined → keep dose, restart the interval so it re-asks next interval
        const s = get()
        const p = s.peptides.find((x) => x.id === id)
        set((st) => ({
          titration: { ...st.titration, [id]: { ...st.titration[id], levelStartDate: todayStr() } },
        }))
        if (p) {
          const { dose } = currentRung(p, s.titration[id])
          get()._recordDoseEvent(id, 'hold', { from: dose, to: dose, unit: p.ladder.unit })
        }
      },
      setRungLevel(id, level) {
        const s = get()
        const p = s.peptides.find((x) => x.id === id)
        if (!p) return
        const { maxLevel } = currentRung(p, s.titration[id])
        const clamped = Math.max(0, Math.min(level, maxLevel))
        const { dose: fromDose, rungs } = currentRung(p, s.titration[id])
        set((st) => ({
          titration: { ...st.titration, [id]: { level: clamped, levelStartDate: todayStr() } },
        }))
        if (rungs[clamped] !== fromDose) {
          get()._recordDoseEvent(id, 'override', {
            from: fromDose, to: rungs[clamped], unit: p.ladder.unit,
          })
        }
      },

      /**
       * Set the dose by hand, right now.
       *
       * Changing a dose used to mean walking back through Build / rebuild, which
       * is the wrong amount of ceremony for the most ordinary edit there is.
       *
       * The number is never refused: `resolveDoseChange` reshapes the ladder
       * around it instead, because refusing would leave the app disagreeing with
       * what is already in the syringe.
       *
       * Everything downstream — units per shot, vial draw-down, run-out dates,
       * time at this dose — is derived from the ladder and the rung, so all of
       * it follows without being told.
       */
      setDose(id, newDose, reason = '') {
        const s = get()
        const p = s.peptides.find((x) => x.id === id)
        if (!p) return null
        const dose = Number(newDose)
        if (!isFinite(dose) || dose <= 0) return null
        const { dose: fromDose } = currentRung(p, s.titration[id])
        if (Math.abs(dose - fromDose) < 1e-9) return null

        const snapshot = { ladder: { ...p.ladder }, titration: { ...(s.titration[id] || {}) } }

        const { ladder, level } = resolveDoseChange(p.ladder, dose)

        const t = todayStr()
        set((st) => ({
          peptides: st.peptides.map((x) => (x.id === id ? { ...x, ladder } : x)),
          titration: { ...st.titration, [id]: { ...(st.titration[id] || {}), level, levelStartDate: t } },
        }))
        const eventId = get()._recordDoseEvent(id, 'override', {
          from: fromDose, to: dose, unit: p.ladder?.unit, note: reason || null, date: t,
        })
        return { eventId, snapshot, from: fromDose, to: dose, unit: p.ladder?.unit }
      },

      /** Put a hand-set dose back the way it was, ladder and all. */
      revertDose(id, change) {
        if (!change?.snapshot) return
        set((s) => ({
          peptides: s.peptides.map((x) => (x.id === id ? { ...x, ladder: change.snapshot.ladder } : x)),
          titration: { ...s.titration, [id]: change.snapshot.titration },
          doseEvents: (s.doseEvents || []).filter((e) => e.id !== change.eventId),
        }))
      },

      // ---------- logging ----------
      // Append one dose log + decrement its inventory. No toast here so a
      // co-draw can record several doses then award once. Returns the peptide.
      _recordDose(peptideId, loggedAt, coDrawId, dateStr, opts = {}) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p) return null
        const t = dateStr || todayStr()
        const dose = opts.doseValue != null ? opts.doseValue : currentRung(p, s.titration[peptideId]).dose
        const doseMg = toMg(dose, p.ladder.unit)
        const conc = concentration(p.recon.vialMg, p.recon.bacMl)
        const log = {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          peptideId, date: t, doseValue: dose, unit: p.ladder.unit,
          // a nasal dose isn't drawn into a syringe, so it has no unit count
          // and no injection site
          insulinUnits: isNasal(p) ? null : Math.round(doseToUnits(doseMg, conc) * 10) / 10,
          route: p.route || 'SubQ',
          loggedAt: loggedAt || new Date(`${t}T12:00:00`).toISOString(),
          coDrawId: coDrawId || null,
        }
        // Nothing is taken out of a vial here. What is left in the open vial is
        // worked out from the log (lib/vials), so this log is the whole record
        // and deleting or editing it puts the drug back with no bookkeeping.
        //
        // A backfill onto a day that ran on a vial since finished passes
        // movesStock: false for the same reason: that drug came out of a vial
        // that is already gone, so it must not count against the one now open.
        if (opts.movesStock === false) {
          log.drawnFrom = opts.drawnFrom || null
          log.movedStock = false
        }
        // logged on a day it was not due ("Just this once"): counts everywhere, marked Extra
        if (opts.extra) log.extra = true
        // a blend: the amount of each part, from the recipe its open batch was mixed with
        if (p.blend) {
          const version = s.openVials[peptideId]?.blendVersion ?? null
          const blend = version != null ? { ...p.blend, versions: (p.blend.versions || []).filter((v) => v.version === version) } : p.blend
          log.parts = partsOfDose(blend, doseMg, t)
        }
        set((st) => ({ doseLogs: [...st.doseLogs, log] }))
        if (opts.prompt !== false) get()._queueVialPrompt(peptideId)
        return p
      },

      /**
       * A dose that was taken but never logged, added after the fact.
       *
       * Recorded exactly like a live one — same inventory draw, same effect on
       * run-out dates and adherence — because it was the same event. The only
       * difference is the date it lands on and a flag saying it was entered
       * later, so the record does not quietly claim to be something it isn't.
       */
      backfillDose(peptideId, dateStr, { doseValue = null, coDrawId = null } = {}) {
        if (!peptideId || !dateStr) return null
        // A dose from before the open vial was opened is dated before it, so it
        // never counts against it: no special case needed here.
        const p = get()._recordDose(
          peptideId, new Date(`${dateStr}T12:00:00`).toISOString(), coDrawId, dateStr,
          { doseValue, prompt: false },
        )
        if (!p) return null
        set((st) => ({
          doseLogs: st.doseLogs.map((l, i) => (i === st.doseLogs.length - 1 ? { ...l, backfilled: true } : l)),
        }))
        return p
      },

      /**
       * Catch up a whole co-draw group: one syringe, one site, one moment.
       *
       * The same shape as logCoDraw, because it records the same event — the
       * only difference is that it happened on a day that has already passed.
       * Splitting it into separate logs would put three punctures into the
       * history where there was one.
       */
      backfillCoDraw(peptideIds = [], dateStr, { doses = {} } = {}) {
        if (!peptideIds.length || !dateStr) return []
        const coDrawId = `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const done = []
        for (const id of peptideIds) {
          const p = get().backfillDose(id, dateStr, {
            coDrawId: peptideIds.length > 1 ? coDrawId : null, doseValue: doses[id] ?? null,
          })
          if (p) done.push(p)
        }
        return done
      },

      /**
       * Correct a log that was recorded wrong.
       *
       * The open vial is worked out from the log, so changing the dose changes
       * what is left by the difference with no further bookkeeping.
       */
      editLog(logId, patch = {}) {
        set((s) => {
          const log = s.doseLogs.find((l) => l.id === logId)
          if (!log) return {}
          const next = { ...log, ...patch, edited: true }
          // a date change keeps loggedAt in step, so history sorts correctly
          if (patch.date && patch.date !== log.date) {
            next.loggedAt = new Date(`${patch.date}T12:00:00`).toISOString()
          }
          return { doseLogs: s.doseLogs.map((l) => (l.id === logId ? next : l)) }
        })
        get()._refreshVialPrompts()
      },

      // The ids just written to the log, newest batch first — what an Undo of
      // that action has to take back out again.
      _lastLoggedIds(count) {
        return get().doseLogs.slice(-count).map((l) => l.id)
      },

      /** The feel of Log, Take and Skip, when haptics are on. */
      _feedback(kind = 'success') {
        if (get().settings?.haptics === false) return
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
        haptic(kind)
      },

      logDose(peptideId) {
        const p = get()._recordDose(peptideId, new Date().toISOString(), null)
        if (!p) return
        get()._feedback('success')
        const [id] = get()._lastLoggedIds(1)
        get()._recordUnsited(peptideId, id)
        get().showToast(`${p.name} logged`, () => get().undoLog(id))
      },

      /**
       * A live injection with no site chosen yet.
       *
       * A quick log still happened somewhere on a body, so it gets a record
       * with a null pin rather than none at all. That is what lets the evening
       * check offer "Add site" on it, and what keeps it counting towards the
       * compound's own reaction rate while staying out of every per-site
       * figure. Nasal doses are not injected and get nothing.
       */
      _recordUnsited(peptideId, doseLogId) {
        const p = get().peptides.find((x) => x.id === peptideId)
        if (!p || isNasal(p)) return null
        return get().logInjection({ peptideId, pinId: null, doseLogId })
      },

      /**
       * The same dose, with a site attached.
       *
       * Deliberately _recordDose plus logInjection rather than a second logging
       * path: the dose log is what stock, adherence and every chart read, and a
       * dose logged on the body has to be indistinguishable from a quick one in
       * all of them. The only difference is that this one also knows where it
       * went.
       */
      logDoseOnSite(peptideId, pinId, extras = {}) {
        const p = get()._recordDose(peptideId, new Date().toISOString(), null)
        if (!p) return null
        get()._feedback('success')
        const [id] = get()._lastLoggedIds(1)
        const record = get().logInjection({
          peptideId, pinId, doseLogId: id,
          ...(extras.needle !== undefined ? { needle: extras.needle } : {}),
        })
        const pin = PIN_BY_ID[pinId]
        get().showToast(
          `Logged ${p.name}, ${pin?.label || 'no site'}`,
          () => { get().removeInjectionRecord(record.id); get().undoLog(id) },
        )
        return record
      },

      /**
       * Give an already-logged dose a site.
       *
       * Attaches to the existing dose rather than writing a second one — the
       * drug was taken once, and a quick log that is later pinned is the same
       * event with more known about it.
       */
      attachSiteToDose(doseLogId, pinId) {
        const s = get()
        const existing = s.injectionRecords.find((r) => r.doseLogId === doseLogId)
        if (existing) {
          get().updateInjectionRecord(existing.id, { pinId })
          return existing
        }
        const log = s.doseLogs.find((l) => l.id === doseLogId)
        if (!log) return null
        return get().logInjection({
          peptideId: log.peptideId, pinId, doseLogId, timestamp: log.loggedAt,
        })
      },

      /**
       * Log a whole slot in one tap.
       *
       * Deliberately not a co-draw: these are separate injections that happen
       * to be due together, so they get separate logs and no shared coDrawId.
       * One toast covers the batch, and its Undo takes the whole batch back
       * out — a row of six toasts, each undoing one sixth of what just
       * happened, is not an undo anybody can use.
       */
      logMany(peptideIds = [], supplementIds = []) {
        const loggedAt = new Date().toISOString()
        const names = []
        for (const id of peptideIds) {
          const p = get()._recordDose(id, loggedAt, null)
          if (p) names.push(p.name)
        }
        const doseIds = get()._lastLoggedIds(names.length)
        // one record per dose, in the order they were just written
        peptideIds.slice(0, doseIds.length).forEach((pid, i) => get()._recordUnsited(pid, doseIds[i]))
        const suppTaken = []
        for (const id of supplementIds) {
          if (get().toggleSupplementTaken(id, null, { quiet: true })) suppTaken.push(id)
        }
        const n = names.length + suppTaken.length
        if (n === 0) return
        get().showToast(
          n === 1 ? `${names[0] || 'Taken'} logged` : `${n} logged`,
          () => {
            for (const id of doseIds) get().undoLog(id)
            for (const id of suppTaken) get().toggleSupplementTaken(id, null, { quiet: true })
          },
        )
      },

      /**
       * Log anything, any day: from "Log something else", the main log's dose
       * edit, the Watch and Siri. The dose can differ from the protocol's:
       * `doseChoice` 'once' logs it once, 'new' makes it the dose from today
       * (`titration` 'replace' flattens a titration plan to it, 'step' only
       * changes today's step). On a day it is not due, `choice` 'once' logs
       * it as Extra, 'restart' ends a rest or pause with today as day 1,
       * 'reanchor' moves the weekday pattern so today is day 1. One toast,
       * one Undo (10 seconds) for all of it.
       */
      logAnything(peptideId, { doseValue = null, at = null, pinId = null, choice = 'once', doseChoice = 'once', titration = 'step', source = 'phone' } = {}) {
        const s0 = get()
        const p0 = s0.peptides.find((x) => x.id === peptideId)
        if (!p0) return null
        const t = todayStr()
        const protocolDose = currentRung(p0, s0.titration[peptideId]).dose
        const dose = doseValue != null && Number(doseValue) > 0 ? Number(doseValue) : protocolDose
        const undo = []
        // 1. the schedule, so a restart or re-anchor makes today due
        let scheduleWords = null
        if (choice === 'restart') { const r = get().restartCompound(peptideId, { from: t, quiet: true }); if (r) { undo.push(r.undo); scheduleWords = 'restarted from today' } }
        if (choice === 'reanchor') { const r = get().reanchorCompound(peptideId, t, { quiet: true }); if (r) { undo.push(r.undo); scheduleWords = 'today is day 1' } }
        // 2. the dose, when it becomes the new one
        let change = null
        if (doseChoice === 'new' && Math.abs(dose - protocolDose) > 1e-9) {
          if (titration === 'replace') change = get().replaceTitration(peptideId, dose)
          else change = get().setDose(peptideId, dose, 'Changed while logging')
          if (change) undo.push(() => get().revertDose(peptideId, change))
        }
        // 3. the log itself, through the same path as every other log
        const p = get().peptides.find((x) => x.id === peptideId)
        const due = isDue(p, t, { pushes: get().pushes || [] })
        const loggedAt = at ? new Date(at).toISOString() : new Date().toISOString()
        const rec = get()._recordDose(peptideId, loggedAt, null, localDay(new Date(loggedAt)), { doseValue: dose, extra: !due })
        if (!rec) return null
        const [logId] = get()._lastLoggedIds(1)
        if (source === 'watch' || source === 'siri') {
          const l = get().doseLogs.find((x) => x.id === logId)
          if (l) set((st) => ({ doseLogs: st.doseLogs.map((x) => (x.id === logId ? { ...x, source } : x)) }))
        }
        const record = pinId ? get().logInjection({ peptideId, pinId, doseLogId: logId }) : get()._recordUnsited(peptideId, logId)
        undo.push(() => { if (record?.id && pinId) get().removeInjectionRecord(record.id); get().undoLog(logId) })
        if (source === 'phone') get()._feedback('success')
        const unit = p.ladder?.unit || ''
        const units = isNasal(p) ? null : Math.round(doseToUnits(toMg(dose, unit), concentration(p.recon.vialMg, p.recon.bacMl)))
        const name = rec.shortName || rec.name
        const message = change
          ? `${name} is now ${dose} ${unit}${units != null ? ` (${units} units)` : ''} from today`
          : `${name} logged${!due ? ' as extra' : ''}${scheduleWords ? `, ${scheduleWords}` : ''}`
        if (source === 'phone') get().showToast(message, () => { for (const fn of [...undo].reverse()) fn() })
        return { logId, extra: !due, change, message }
      },

      /** Make a dose the whole plan from today: a titration ladder flattened to it. */
      replaceTitration(peptideId, dose) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p || !(dose > 0)) return null
        const fromDose = currentRung(p, s.titration[peptideId]).dose
        const snapshot = { ladder: { ...p.ladder }, titration: { ...(s.titration[peptideId] || {}) } }
        const t = todayStr()
        set((st) => ({
          peptides: st.peptides.map((x) => (x.id === peptideId ? { ...x, ladder: { ...x.ladder, floor: dose, ceiling: dose, step: 0 } } : x)),
          titration: { ...st.titration, [peptideId]: { level: 0, levelStartDate: t } },
        }))
        const eventId = get()._recordDoseEvent(peptideId, 'override', { from: fromDose, to: dose, unit: p.ladder?.unit, note: 'Titration plan replaced', date: t })
        return { eventId, snapshot, from: fromDose, to: dose, unit: p.ladder?.unit }
      },

      /**
       * Restart a resting or paused compound from a date (today by default):
       * a pause covering it ends, a cycle counts from that day (a new anchor,
       * so the days before keep their cycle), and an optional new plan applies.
       * Recorded as a restart on the dose timeline. Returns an undo.
       */
      restartCompound(peptideId, { from = null, plan = null, quiet = false } = {}) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p) return null
        const d = from || todayStr()
        const before = { peptide: { ...p }, pauses: s.pauses, titration: { ...(s.titration[peptideId] || {}) }, doseEvents: s.doseEvents || [] }
        // a pause of this compound alone ends the day before
        const pause = (s.pauses || []).find((x) => x.peptideIds?.includes(peptideId) && (!pauseEnd(x) || pauseEnd(x) >= d) && x.startedOn <= d)
        if (pause) {
          if (pause.peptideIds.length === 1) get().endPause(pause.id, d)
          else set((st) => ({ pauses: st.pauses.map((x) => (x.id === pause.id ? { ...x, peptideIds: x.peptideIds.filter((id) => id !== peptideId) } : x)) }))
        }
        let next = restartedPeptide(p, d)
        if (plan) {
          const patch = {}
          for (const k of ['frequency', 'scheduleWeekdays', 'cycleOnDays', 'cycleOffDays']) if (plan[k] !== undefined) patch[k] = plan[k]
          next = { ...next, ...patch }
        }
        set((st) => ({ peptides: st.peptides.map((x) => (x.id === peptideId ? next : x)) }))
        if (plan?.dose && plan.dose !== currentRung(next, get().titration[peptideId]).dose) get().setDose(peptideId, plan.dose, 'New plan on restart')
        const dose = currentRung(get().peptides.find((x) => x.id === peptideId), get().titration[peptideId]).dose
        get()._recordDoseEvent(peptideId, 'restart', { date: d, to: dose, unit: p.ladder?.unit, note: plan ? 'Restarted with a new plan' : 'Restarted' })
        get().applyCycleRestarts?.(d)
        const undo = () => set((st) => ({
          peptides: st.peptides.map((x) => (x.id === peptideId ? before.peptide : x)),
          pauses: before.pauses,
          titration: { ...st.titration, [peptideId]: before.titration },
          doseEvents: before.doseEvents,
        }))
        if (!quiet) get().showToast(`${p.shortName || p.name} restarts ${d === todayStr() ? 'today' : `on ${d}`}`, undo)
        return { undo }
      },

      /** Move a weekday pattern (5 on 2 off and the like) so `date` is day 1 of an on block. */
      reanchorCompound(peptideId, date = null, { quiet = false } = {}) {
        const p = get().peptides.find((x) => x.id === peptideId)
        if (!p) return null
        const d = date || todayStr()
        const days = reanchoredWeekdays(p, d)
        if (!days) return null
        const before = { ...p }
        set((st) => ({ peptides: st.peptides.map((x) => (x.id === peptideId ? { ...x, scheduleWeekdays: days, scheduleChanges: [...(x.scheduleChanges || []), { date: d, from: x.scheduleWeekdays || null, to: days }] } : x)) }))
        const undo = () => set((st) => ({ peptides: st.peptides.map((x) => (x.id === peptideId ? before : x)) }))
        if (!quiet) get().showToast(`${p.shortName || p.name}: today is day 1`, undo)
        return { undo }
      },

      /** Pause one compound until a date, or until it is restarted (until null). */
      pauseCompound(peptideId, { until = null, from = null } = {}) {
        const p = get().peptides.find((x) => x.id === peptideId)
        if (!p) return null
        const id = get().startPause({ peptideIds: [peptideId], endsOn: until, startedOn: from || todayStr(), reason: 'break' })
        if (!id) return null
        get().showToast(`${p.shortName || p.name} paused${until ? ` until ${until}` : ''}`, () => get().removePause(id))
        return id
      },

      /** A supplement taken again (or for the first time) today: always a new log, never a toggle. */
      takeSupplement(id, { at = null, source = 'phone' } = {}) {
        const s = get()
        const supp = s.supplements.find((x) => x.id === id)
        if (!supp) return null
        const takenAt = at ? new Date(at).toISOString() : new Date().toISOString()
        const row = {
          id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          supplementId: id, date: localDay(new Date(takenAt)), takenAt, name: supp.name, slot: supp.slot || 'AM', dose: supp.dose || '', backfilled: false,
        }
        set({ supplementLogs: [...s.supplementLogs, row] })
        if (source === 'phone') {
          get()._feedback('success')
          get().showToast(`${supp.name} taken`, () => set((st) => ({ supplementLogs: st.supplementLogs.filter((l) => l.id !== row.id) })))
        }
        return row
      },

      // Co-draw: several peptides drawn into one syringe → one injection event
      // at one site with one shared timestamp + coDrawId.
      logCoDraw(peptideIds) {
        get()._feedback('success')
        const loggedAt = new Date().toISOString()
        const coDrawId = `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const logged = []
        for (const id of peptideIds) {
          const p = get()._recordDose(id, loggedAt, coDrawId)
          if (p) logged.push(p)
        }
        if (!logged.length) return
        const ids = get()._lastLoggedIds(logged.length)
        get().showToast(
          logged.length > 1 ? `${logged.length} logged in one shot` : `${logged[0].name} logged`,
          () => { for (const id of ids) get().undoLog(id) }
        )
      },
      // Deleting a log puts the drug back in the open vial: what is left is
      // worked out from the log, so the dose that never happened no longer counts.
      undoLog(logId) {
        set((s) => {
          const log = s.doseLogs.find((l) => l.id === logId)
          if (!log) return {}
          // the injection record hangs off the dose: undoing one that was never
          // rated leaves nothing behind. A record that has been rated is kept,
          // because somebody looked at that site and said what they saw.
          const rx = s.injectionRecords.find((r) => r.doseLogId === logId)
          const rated = rx && s.reactions.some((x) => x.injectionRecordId === rx.id)
          return {
            doseLogs: s.doseLogs.filter((l) => l.id !== logId),
            injectionRecords: rx && !rated
              ? s.injectionRecords.filter((r) => r.id !== rx.id)
              : s.injectionRecords,
          }
        })
        get()._refreshVialPrompts()
      },

      /**
       * Take back today's log for one compound.
       *
       * The toast's Undo is six seconds long, which is the right length for a
       * mis-tap and the wrong length for noticing at bedtime that you ticked
       * the wrong row this morning. This is the same reversal, reachable for
       * as long as the day lasts: the log goes, and what it drew goes back in
       * the vial.
       */
      unlogToday(peptideId, dateStr = null) {
        const t = dateStr || todayStr()
        const mine = get().doseLogs.filter((l) => l.peptideId === peptideId && l.date === t)
        if (!mine.length) return null
        // the most recent one, so a double-tap undoes what it just did
        const last = mine[mine.length - 1]
        get().undoLog(last.id)
        return last
      },

      // ---------- blood results ----------

      /**
       * Record a test.
       *
       * `values` carries only the markers that were actually measured. A marker
       * left blank is absent, not zero — a panel that did not include a marker
       * and a marker that came back at zero are different facts, and collapsing
       * them would put a false point on every graph.
       */
      addBloodTest({ date, lab = '', ref = '', notes = '', values = {} } = {}) {
        if (!date) return null
        const clean = {}
        for (const [k, v] of Object.entries(values)) {
          if (v === '' || v == null) continue
          const n = Number(v)
          if (isFinite(n)) clean[k] = n
        }
        const id = `bt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        set((s) => ({
          bloods: {
            ...s.bloods,
            tests: [...s.bloods.tests, { id, date, lab, ref, notes, values: clean, attachment: null }]
              .sort((a, b) => a.date.localeCompare(b.date)),
          },
        }))
        return id
      },

      updateBloodTest(id, patch = {}) {
        set((s) => ({
          bloods: {
            ...s.bloods,
            tests: s.bloods.tests
              .map((t) => (t.id === id ? { ...t, ...patch } : t))
              .sort((a, b) => a.date.localeCompare(b.date)),
          },
        }))
      },

      /** Set or clear one marker on one test. Clearing removes it entirely. */
      setBloodValue(id, marker, value) {
        set((s) => ({
          bloods: {
            ...s.bloods,
            tests: s.bloods.tests.map((t) => {
              if (t.id !== id) return t
              const values = { ...t.values }
              const n = Number(value)
              if (value === '' || value == null || !isFinite(n)) delete values[marker]
              else values[marker] = n
              return { ...t, values }
            }),
          },
        }))
      },

      removeBloodTest(id) {
        set((s) => ({ bloods: { ...s.bloods, tests: s.bloods.tests.filter((t) => t.id !== id) } }))
      },

      /** A marker the catalogue does not carry. */
      addCustomMarker({ name, panel = 'Chemistry', unit = '', refLow = null, refHigh = null } = {}) {
        const clean = String(name || '').trim()
        if (!clean) return null
        const s = get()
        const exists = [...seedBloodMarkers(), ...s.bloods.customMarkers].some((m) => m.name === clean)
        if (exists) return null
        set((st) => ({
          bloods: {
            ...st.bloods,
            customMarkers: [...st.bloods.customMarkers, { name: clean, panel, unit, refLow, refHigh, custom: true }],
          },
        }))
        return clean
      },

      removeCustomMarker(name) {
        set((s) => ({
          bloods: {
            ...s.bloods,
            customMarkers: s.bloods.customMarkers.filter((m) => m.name !== name),
            // and the values recorded against it, which now belong to nothing
            tests: s.bloods.tests.map((t) => {
              if (t.values?.[name] == null) return t
              const values = { ...t.values }
              delete values[name]
              return { ...t, values }
            }),
          },
        }))
      },

      /**
       * Move a reference interval.
       *
       * Two labs running the same assay publish different intervals, and the
       * one that matters is the one printed on the report in front of you. The
       * seed value is a default, never a fact.
       */
      setRangeOverride(marker, { refLow, refHigh } = {}) {
        set((s) => {
          const next = { ...s.bloods.rangeOverrides }
          if (refLow === undefined && refHigh === undefined) delete next[marker]
          else next[marker] = { ...(next[marker] || {}), ...(refLow !== undefined ? { refLow } : {}), ...(refHigh !== undefined ? { refHigh } : {}) }
          return { bloods: { ...s.bloods, rangeOverrides: next } }
        })
      },
      clearRangeOverride(marker) {
        set((s) => {
          const next = { ...s.bloods.rangeOverrides }
          delete next[marker]
          return { bloods: { ...s.bloods, rangeOverrides: next } }
        })
      },

      setMarkerNote(marker, note) {
        set((s) => ({
          bloods: { ...s.bloods, markerNotes: { ...s.bloods.markerNotes, [marker]: note } },
        }))
      },

      setRetestInterval(panel, days) {
        set((s) => ({
          bloods: {
            ...s.bloods,
            retestIntervals: { ...s.bloods.retestIntervals, [panel]: days == null ? undefined : Number(days) },
          },
        }))
      },

      /**
       * Write a previewed import into the blood record, all at once.
       *
       * Takes the plan the preview produced and nothing else: by this point every
       * decision — merge or replace, what to do with a name the app did not know,
       * which values were confirmed — has already been made on screen. Touches the
       * `bloods` slice only. Returns what happened, which test each result became
       * (so a report can be attached to it), and a `restore` that puts the record
       * back exactly as it was.
       */
      importBloodResults(plan) {
        const prev = get().bloods
        const result = applyImport(prev, plan)
        set({ bloods: result.bloods })
        return { ...result, restore: () => set({ bloods: prev }) }
      },

      /** The report itself — a PDF or a photo — kept in IndexedDB, not here. */
      setBloodAttachment(id, attachment) {
        set((s) => ({
          bloods: { ...s.bloods, tests: s.bloods.tests.map((t) => (t.id === id ? { ...t, attachment } : t)) },
        }))
      },

      // My own observations about a compound, kept apart from symptom check-ins:
      // a symptom is a data point the attribution engine reads, a note is a
      // sentence to my future self, and merging them would corrupt both.
      setPeptideNote(id, note) {
        set((s) => ({ peptides: s.peptides.map((p) => (p.id === id ? { ...p, note } : p)) }))
      },

      // ---------- stock room ----------
      // A batch is a group of identical sealed vials — same peptide, same size,
      // same vendor. Several batches of one peptide are normal and stay apart:
      // a 10 mg from one vendor and a 20 mg from another are different things
      // to draw from, and one merged number would lose both facts.
      addVial(peptideId, data) {
        const now = new Date()
        const vial = {
          id: `vial-${now.getTime()}-${Math.random().toString(36).slice(2, 5)}`,
          peptideId, vialMg: 10, usdPerVial: null, vendor: '', lot: '',
          sealedExpiry: '', coaKey: null,
          drawProfiles: [],
          // the order the batches arrived in: the oldest is opened first
          addedAt: now.toISOString(),
          qtyPurchased: 1, qtyOnHand: 1, ...data,
        }
        set((s) => ({
          vials: [...s.vials, vial],
          stockAdjustments: [...(s.stockAdjustments || []), {
            id: `sa-${now.getTime()}-${Math.random().toString(36).slice(2, 5)}`,
            batchId: vial.id, peptideId, from: 0, to: vial.qtyOnHand, delta: vial.qtyOnHand,
            reason: 'order arrived', at: now.toISOString(), date: todayStr(),
          }],
        }))
        return vial.id
      },

      // ---------- shared vials ----------
      // One vial, more than one person drawing from it at different doses.
      // The profiles describe who draws what; the vial's remaining_mg stays a
      // single number, because there is only one vial.
      addDrawProfile(vialId, profile = {}) {
        const id = `dp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        set((s) => ({
          vials: s.vials.map((v) => (v.id === vialId
            ? {
              ...v,
              drawProfiles: [...(v.drawProfiles || []), {
                id, label: 'Someone else', doseMg: 0, frequency: 'daily', ...profile,
              }],
            }
            : v)),
        }))
        return id
      },
      updateDrawProfile(vialId, profileId, patch) {
        set((s) => ({
          vials: s.vials.map((v) => (v.id === vialId
            ? { ...v, drawProfiles: (v.drawProfiles || []).map((d) => (d.id === profileId ? { ...d, ...patch } : d)) }
            : v)),
        }))
      },
      // Removing a profile removes a description of who draws, never the vial
      // and never anything already logged out of it.
      removeDrawProfile(vialId, profileId) {
        set((s) => ({
          vials: s.vials.map((v) => (v.id === vialId
            ? { ...v, drawProfiles: (v.drawProfiles || []).filter((d) => d.id !== profileId) }
            : v)),
        }))
      },

      /**
       * A draw taken by someone other than the stack owner.
       *
       * It comes out of the same open vial the owner's own doses come out of —
       * that is the whole point of sharing one — so it runs through the same
       * decrement, including rolling onto the next sealed vial when this one
       * runs dry. It is not a dose log: it is not on the owner's protocol, so
       * it must not touch their adherence or their history.
       */
      logSharedDraw(peptideId, profileId) {
        const s = get()
        const open = s.openVials[peptideId]
        if (!open || open.unlinked) return null
        const batch = s.vials.find((v) => v.id === open.batchId)
          || s.vials.find((v) => v.peptideId === peptideId && (v.drawProfiles || []).length > 0)
        const profile = (batch?.drawProfiles || []).find((d) => d.id === profileId)
        const doseMg = Number(profile?.doseMg)
        if (!(doseMg > 0)) return null
        const draw = {
          id: `sd-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          peptideId, profileId, label: profile.label || '', doseMg,
          date: todayStr(), at: new Date().toISOString(),
        }
        set((st) => ({ sharedDraws: [...(st.sharedDraws || []), draw] }))
        get()._queueVialPrompt(peptideId)
        get().showToast(
          `${profile.label || 'Draw'} · ${doseMg} mg out of the vial`,
          () => get().undoSharedDraw(draw.id),
        )
        return draw.id
      },
      undoSharedDraw(drawId) {
        set((s) => ({ sharedDraws: (s.sharedDraws || []).filter((d) => d.id !== drawId) }))
        get()._refreshVialPrompts()
      },
      /** Bought more, was given some, binned one: a signed nudge either way, with the reason kept. */
      adjustVialQty(id, delta, reason = 'adjusted') {
        const now = new Date()
        set((s) => {
          const v = s.vials.find((x) => x.id === id)
          if (!v) return {}
          const qtyOnHand = Math.max(0, (v.qtyOnHand || 0) + delta)
          // buying more raises the purchased total too, so cost-per-mg stays
          // honest; binning one does not un-buy it
          const qtyPurchased = delta > 0
            ? (v.qtyPurchased ?? v.qtyOnHand ?? 0) + delta
            : (v.qtyPurchased ?? v.qtyOnHand ?? 0)
          return {
            vials: s.vials.map((x) => (x.id === id ? { ...x, qtyOnHand, qtyPurchased } : x)),
            stockAdjustments: [...(s.stockAdjustments || []), {
              id: `sa-${now.getTime()}-${Math.random().toString(36).slice(2, 5)}`,
              batchId: id, peptideId: v.peptideId, from: v.qtyOnHand || 0, to: qtyOnHand, delta: qtyOnHand - (v.qtyOnHand || 0),
              reason, at: now.toISOString(), date: todayStr(),
            }],
          }
        })
      },
      setBatchCoa(id, coaKey, coaMeta = null) {
        set((s) => ({
          vials: s.vials.map((v) => (v.id === id ? { ...v, coaKey, coaMeta } : v)),
        }))
      },

      /**
       * Break the link between a protocol item and any vial.
       *
       * "Not in stock" is a real, supportable state: the compound still
       * schedules, still logs, still counts for adherence. It just has no vial
       * behind it, so nothing is counted down and nothing is asked. The
       * alternative (refusing to schedule what you have not bought) hides the
       * very doses you most need reminding about.
       */
      unlinkVial(peptideId) {
        set((s) => ({
          openVials: {
            ...s.openVials,
            [peptideId]: { peptideId, vialMg: null, batchId: null, reconstitutedAt: null, activatedAt: null, unlinked: true, adjustments: [] },
          },
          vialPrompts: s.vialPrompts.filter((x) => x.peptideId !== peptideId),
        }))
      },
      updateVial(id, patch) {
        set((s) => ({ vials: s.vials.map((v) => (v.id === id ? { ...v, ...patch } : v)) }))
      },
      removeVial(id) {
        set((s) => ({ vials: s.vials.filter((v) => v.id !== id) }))
      },

      // ---------- the open vial ----------
      // At most one open vial per compound. What is left in it is never stored:
      // it is the total less every dose logged since it was opened (lib/vials).

      /** The question to ask about a compound's vial right now, or null. */
      _vialPromptFor(peptideId) {
        const s = get()
        const peptide = s.peptides.find((x) => x.id === peptideId)
        if (!peptide) return null
        const r = vialChangeNeeded({
          peptide, tState: s.titration[peptideId], open: s.openVials[peptideId], vials: s.vials,
          doseLogs: s.doseLogs, sharedDraws: s.sharedDraws, todayStr: todayStr(), pushes: s.pushes, pauses: s.pauses,
        })
        if (!r.needed) return null
        return {
          id: `vp-change-${peptideId}`, kind: 'change', peptideId, name: peptide.name,
          noOpen: !!r.noOpen, remainingMg: r.remainingMg, nextMg: r.nextMg, at: Date.now(),
        }
      },
      /** Right after a log: ask once whether the vial should be changed. */
      _queueVialPrompt(peptideId) {
        const prompt = get()._vialPromptFor(peptideId)
        if (!prompt) return null
        set((s) => (s.vialPrompts.some((x) => x.id === prompt.id) ? {} : { vialPrompts: [...s.vialPrompts, prompt] }))
        return prompt
      },
      /** Drop a question that no longer applies (the dose was undone, the vial was changed another way). */
      _refreshVialPrompts() {
        const s = get()
        if (!s.vialPrompts.length) return
        const t = todayStr()
        const keep = s.vialPrompts.filter((pr) => {
          if (pr.kind === 'expired') {
            const p = s.peptides.find((x) => x.id === pr.peptideId)
            return !!p && !!expiryOf(s.openVials[pr.peptideId], p, t)?.askNow
          }
          return !!get()._vialPromptFor(pr.peptideId)
        })
        if (keep.length !== s.vialPrompts.length) set({ vialPrompts: keep })
      },
      /** On open and once a day: the vials that have reached the end of their fridge life. */
      checkVialExpiry() {
        const s = get()
        const t = todayStr()
        const have = new Set(s.vialPrompts.map((x) => x.id))
        const add = []
        for (const p of s.peptides) {
          if (!expiryOf(s.openVials[p.id], p, t)?.askNow) continue
          const id = `vp-expired-${p.id}`
          if (!have.has(id)) add.push({ id, kind: 'expired', peptideId: p.id, name: p.name, at: Date.now() })
        }
        if (add.length) set((st) => ({ vialPrompts: [...st.vialPrompts, ...add] }))
        return add
      },
      dismissVialPrompt(id) {
        set((s) => ({ vialPrompts: s.vialPrompts.filter((x) => x.id !== id) }))
      },

      /**
       * Finish the open vial and open the next sealed one, oldest batch first.
       *
       * `reason`: 'empty' (it ran out), 'expired' (thrown out, what was left is
       * recorded as waste) or 'manual'. With `openNext: false` the vial is only
       * marked finished, for the odd case where the next one is opened later.
       */
      startNewVial(peptideId, { reason = 'empty', openNext = true, batchId = null } = {}) {
        const s = get()
        const peptide = s.peptides.find((x) => x.id === peptideId)
        if (!peptide) return null
        // a blend made here has no sealed vials of its own: the next one is a new batch, mixed from its parts
        if (isMyBlend(peptide) && openNext) return get().mixBlendBatch(peptideId, { reason })
        const open = s.openVials[peptideId]
        if (open?.unlinked) return null
        const now = new Date()
        const t = todayStr()
        const res = changeVial({
          peptide, open, vials: s.vials, doseLogs: s.doseLogs, sharedDraws: s.sharedDraws, reason, openNext, now, todayStr: t, batchId,
        })
        const prev = { open: open ?? null, vials: s.vials, vialMg: peptide.recon?.vialMg ?? null, finishedId: res.finished?.id || null }
        set((st) => ({
          openVials: { ...st.openVials, [peptideId]: res.open },
          vials: res.vials,
          finishedVials: res.finished ? [...(st.finishedVials || []), res.finished] : st.finishedVials,
          peptides: res.opened
            ? st.peptides.map((x) => (x.id === peptideId ? { ...x, recon: { ...x.recon, vialMg: res.open.vialMg } } : x))
            : st.peptides,
          vialPrompts: st.vialPrompts.filter((x) => x.peptideId !== peptideId),
          lastVialChange: {
            peptideId, name: peptide.name, reason,
            opened: res.opened, outOfStock: res.outOfStock, needsMixing: !!res.needsMixing,
            overfillMg: res.finished?.overfillMg || 0, wasteMg: res.finished?.wasteMg || 0,
            recipe: res.opened && res.needsMixing ? recipeFor(peptide, st.titration[peptideId], res.open.vialMg, t) : null,
            at: now.getTime(), prev,
          },
        }))
        return get().lastVialChange
      },
      // ---------- elite pass: Today ----------
      /**
       * "Try something new": a compound from the library that is not in the
       * stack. 'today' adds it stock only and logs this one dose as extra;
       * 'stack' adds it to the protocol from today at the dose given. The dose
       * is whatever was typed, nothing is suggested. One Undo puts everything
       * back exactly as it was.
       */
      tryCompound({ refId = null, name, dose, unit = 'mg', mode = 'today' }) {
        const n = String(name || '').trim()
        const d = Number(dose)
        if (!n || !(d > 0)) return null
        const undo = get()._snapshotUndo(['peptides', 'titration', 'runs', 'doseEvents', 'doseLogs', 'injectionRecords', 'openVials'])
        const existing = get().peptides.find((p) => p.name.toLowerCase() === n.toLowerCase())
        const id = existing?.id || get().addPeptide({
          ...(refId ? { id: refId, libraryId: refId } : {}), name: n, onProtocol: mode === 'stack' ? undefined : false,
          ladder: { floor: d, step: 0, intervalWeeks: 1, ceiling: d, unit },
        })
        if (!id) return null
        if (mode === 'today') {
          get().logAnything(id, { doseValue: d, choice: 'once', doseChoice: 'once', source: 'quiet' })
          get()._feedback('success')
          get().showToast(`Logged ${n} ${d} ${unit}, just today`, undo)
        } else {
          get().showToast(`${n} added to your stack at ${d} ${unit}`, undo)
        }
        return id
      },
      /** Change the time a dose was logged (the row's Change time). Undo puts the old time back. */
      setLogTime(logId, iso) {
        const log = get().doseLogs.find((l) => l.id === logId)
        if (!log || !iso) return false
        const undo = get()._snapshotUndo(['doseLogs'])
        set((st) => ({ doseLogs: st.doseLogs.map((l) => (l.id === logId ? { ...l, loggedAt: new Date(iso).toISOString(), edited: true } : l)) }))
        const time = new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
        get().showToast(`${log.name || 'Dose'} logged at ${time}`, undo)
        return true
      },
      /**
       * Undo a logged row after its toast has gone (tap the row, or swipe it
       * left). The same reversal as the toast, put through the audit trail.
       */
      /** Change the dose recorded on a log (not the protocol). Stock follows; one Undo. */
      setLogDose(logId, doseValue) {
        const v = Number(doseValue)
        if (!(v > 0)) return false
        const undo = get()._snapshotUndo(['doseLogs', 'openVials', 'vialPrompts'])
        get().editLog(logId, { doseValue: v })
        const log = get().doseLogs.find((l) => l.id === logId)
        const p = get().peptides.find((x) => x.id === log?.peptideId)
        get().showToast(`${p?.shortName || p?.name || 'Dose'} changed to ${v} ${p?.ladder?.unit || ''}`.trim(), undo)
        return true
      },
      undoRowLog(peptideId, dateStr = null) {
        const t = dateStr || todayStr()
        const undo = get()._snapshotUndo(['doseLogs', 'injectionRecords'])
        const gone = get().unlogToday(peptideId, t)
        if (!gone) return null
        const p = get().peptides.find((x) => x.id === peptideId)
        get()._auditUndo(`Undo ${p?.name || 'dose'} (${t})`)
        haptic('undo')
        // and the way back again, in case the undo was the mis-tap
        get().showToast(`${p?.shortName || p?.name || 'Dose'} back on the list`, undo)
        return gone
      },

      // ---------- elite pass: Stock ----------
      /**
       * Open a sealed vial: the next sealed vial of this compound (a chosen
       * batch when given) becomes the open one, with the last reconstitution
       * for that compound and strength. The vial it replaces is finished, as a
       * vial change always does. One exact Undo.
       */
      openSealedVial(peptideId, { batchId = null } = {}) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p) return null
        const sealed = s.vials.filter((v) => v.peptideId === peptideId && (v.qtyOnHand || 0) > 0)
        if (!sealed.length) return null
        const undo = get()._snapshotUndo(['vials', 'openVials', 'finishedVials', 'stockAdjustments', 'vialPrompts', 'lastVialChange', 'peptides'])
        const res = get().startNewVial(peptideId, { reason: hasOpenVial(s.openVials?.[peptideId]) ? 'manual' : 'open', openNext: true, batchId })
        if (!res) { undo(); return null }
        // mixed the way the last one was (the compound's reconstitution for this strength), so no recipe sheet
        if (res.opened && !isMyBlend(p)) { get().markVialMixed(peptideId); set({ lastVialChange: null }) }
        haptic('vialOpen')
        const mg = get().openVials?.[peptideId]?.vialMg ?? p.recon?.vialMg
        get().showToast(`Opened ${p.shortName || p.name}${mg ? ` ${Math.round(mg * 100) / 100} mg` : ''}`, undo)
        return res
      },
      /** Bin the open vial (expired or spoiled) and, when there is a sealed one, open it. One Undo for both. */
      binAndOpen(peptideId) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p || !hasOpenVial(s.openVials?.[peptideId])) return null
        const undo = get()._snapshotUndo(['vials', 'openVials', 'finishedVials', 'stockAdjustments', 'vialPrompts', 'lastVialChange', 'peptides'])
        const hasSealed = s.vials.some((v) => v.peptideId === peptideId && (v.qtyOnHand || 0) > 0)
        const res = get().startNewVial(peptideId, { reason: 'expired', openNext: hasSealed })
        if (!res) { undo(); return null }
        if (hasSealed && res.opened && !isMyBlend(p)) { get().markVialMixed(peptideId); set({ lastVialChange: null }) }
        haptic(hasSealed ? 'vialOpen' : 'press')
        const nm = p.shortName || p.name
        get().showToast(hasSealed ? `Binned the old ${nm} vial, opened a new one` : `Binned the ${nm} vial`, undo)
        return res
      },
      /** + and − on a stock card: one sealed vial more or fewer, kept in stock history. */
      bumpSealed(peptideId, delta, { batchId = null, vialMg = null } = {}) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p || !delta) return null
        const undo = get()._snapshotUndo(['vials', 'stockAdjustments'])
        const mine = s.vials.filter((v) => v.peptideId === peptideId && (vialMg == null || Math.abs((v.vialMg || 0) - vialMg) < 1e-6))
        let batch = batchId ? mine.find((v) => v.id === batchId) : null
        if (delta > 0) {
          batch = batch || [...mine].sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')))[0]
          if (batch) get().adjustVialQty(batch.id, delta, 'added on the stock card')
          else get().addVial(peptideId, { vialMg: vialMg ?? p.recon?.vialMg ?? 10, qtyPurchased: delta, qtyOnHand: delta, vendor: '' })
        } else {
          batch = batch || mine.filter((v) => (v.qtyOnHand || 0) > 0).sort((a, b) => String(a.addedAt || '').localeCompare(String(b.addedAt || '')))[0]
          if (!batch) return null
          get().adjustVialQty(batch.id, delta, 'removed on the stock card')
        }
        haptic('press')
        const total = get().vials.filter((v) => v.peptideId === peptideId).reduce((n, v) => n + (v.qtyOnHand || 0), 0)
        get().showToast(`${p.shortName || p.name}: ${total} sealed`, undo)
        return total
      },

      // ---------- stocktake ----------
      /**
       * Apply a stocktake as a count adjustment on sealed vials: matched rows
       * set to the count, new compounds (stock only) and batches created,
       * sealed stock not on the list set to 0 (never deleted), empty
       * duplicates without history removed. Open vials are not touched. Kept in
       * the stock history under the stocktake's name; one undo puts it all back.
       */
      applyStocktake(take = STOCKTAKE_2026_12_29) {
        const s = get()
        const plan = planStocktake(s, take)
        const before = { peptides: s.peptides, vials: s.vials, stockAdjustments: s.stockAdjustments, titration: s.titration, stocktakes: s.stocktakes }
        const now = new Date()
        const stamp = (batchId, peptideId, from, to) => ({
          id: `sa-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`, batchId, peptideId, from, to, delta: to - from,
          reason: take.label, stocktake: take.id, at: now.toISOString(), date: take.date,
        })
        const created = plan.createCompounds.map((c) => ({
          id: c.id, name: c.name, route: 'SubQ', startDate: take.date, startedOn: take.date, frequency: 'daily', timing: 'Flexible', slot: 'AM',
          cycleOnDays: 0, cycleOffDays: 0, onProtocol: false,
          ladder: { floor: 0, step: 0, intervalWeeks: 1, ceiling: 0, unit: 'mg' },
          recon: { vialMg: c.vialMg, bacMl: 2, expiryDays: 28 },
          ...(c.preBlend ? { blend: { kind: 'pre' } } : {}),
        }))
        const adjustments = []
        const byId = new Map(s.vials.map((v) => [v.id, v]))
        const updates = new Map(plan.updates.map((u) => [u.batchId, u]))
        let vials = s.vials.map((v) => {
          if (!updates.has(v.id)) return v
          const { to, vendor } = updates.get(v.id)
          const renamed = vendor ? { vendor } : {}
          if (to === (v.qtyOnHand || 0)) return vendor ? { ...v, ...renamed } : v
          adjustments.push(stamp(v.id, v.peptideId, v.qtyOnHand || 0, to))
          return { ...v, ...renamed, qtyOnHand: to, qtyPurchased: Math.max(v.qtyPurchased ?? 0, to) }
        })
        vials = vials.filter((v) => !plan.remove.includes(v.id))
        plan.createBatches.forEach((c, i) => {
          const id = `vial-${now.getTime()}-${i}-${Math.random().toString(36).slice(2, 5)}`
          vials.push({ id, peptideId: c.peptideId, vialMg: c.vialMg, usdPerVial: null, vendor: c.vendor, lot: '', sealedExpiry: '', coaKey: null, drawProfiles: [], addedAt: now.toISOString(), qtyPurchased: c.count, qtyOnHand: c.count, ...(c.label ? { label: c.label } : {}) })
          adjustments.push(stamp(id, c.peptideId, 0, c.count))
        })
        set((st) => ({
          peptides: [...st.peptides, ...created],
          titration: { ...st.titration, ...Object.fromEntries(created.map((c) => [c.id, { level: 0, levelStartDate: take.date }])) },
          vials,
          stockAdjustments: [...(st.stockAdjustments || []), ...adjustments],
          stocktakes: [...(st.stocktakes || []), { id: take.id, label: take.label, date: take.date, appliedAt: now.toISOString(), removed: plan.remove.map((id) => byId.get(id)).filter(Boolean) }],
        }))
        get().showToast(`${take.label} applied: ${plan.after.total} sealed vials`, () => set(before))
        get()._refreshVialPrompts()
        return plan
      },

      // ---------- blends ----------
      /**
       * Save a blend made here: a compound of its own (type Blend), not on the
       * protocol until it is added. An edit keeps every earlier recipe: it
       * applies from the next batch, and past logs keep the recipe they were
       * logged with.
       */
      saveBlend({ id = null, name, waterMl, doseUnits, parts }) {
        const s = get()
        const t = todayStr()
        const prev = id ? s.peptides.find((x) => x.id === id) : null
        const blend = nextBlend(prev?.blend || null, { name, waterMl, doseUnits, parts, kind: 'mine' }, t)
        const fields = blendCompoundFields(blend, s.peptides)
        if (prev) {
          const before = { ...prev }
          set((st) => ({ peptides: st.peptides.map((x) => (x.id === id ? { ...x, name, shortName: '', blend, ladder: fields.ladder, recon: fields.recon } : x)) }))
          get().showToast(`${name} saved, from the next batch`, () => set((st) => ({ peptides: st.peptides.map((x) => (x.id === id ? before : x)) })))
          return id
        }
        const newId = get().addPeptide({
          id: `blend-${Date.now()}`, name, frequency: 'daily', timing: 'Flexible', slot: 'AM', route: 'SubQ',
          onProtocol: false, blend, ...fields,
        })
        if (newId) get().showToast(`${name} saved. Add it to your protocol when you want to use it`, () => get()._removeBlend(newId))
        return newId
      },
      /** Undo a blend just made: it has no logs yet, so it goes. A blend with history is never removed. */
      _removeBlend(id) {
        const s = get()
        if (s.doseLogs.some((l) => l.peptideId === id)) return false
        set((st) => ({
          peptides: st.peptides.filter((x) => x.id !== id),
          doseEvents: (st.doseEvents || []).filter((e) => e.peptideId !== id),
          runs: Object.fromEntries(Object.entries(st.runs || {}).filter(([k]) => k !== id)),
        }))
        return true
      },
      /** On the protocol (scheduled, reminded, due) or stock only. */
      setOnProtocol(id, on) {
        const before = get().peptides.find((x) => x.id === id)
        if (!before) return
        const t = todayStr()
        // going on the protocol today starts it today: the schedule and tenure count from here
        set((st) => ({ peptides: st.peptides.map((x) => (x.id === id ? { ...x, onProtocol: !!on, ...(on && before.onProtocol === false ? { startDate: t, startedOn: t } : {}) } : x)) }))
        if (on && before.onProtocol === false) {
          get()._openRun(id, t)
          get()._recordDoseEvent(id, 'start', { date: t, to: before.ladder?.floor ?? null, unit: before.ladder?.unit ?? null })
        }
        get().showToast(`${before.shortName || before.name} ${on ? 'added to your protocol' : 'is stock only now'}`, () => set((st) => ({ peptides: st.peptides.map((x) => (x.id === id ? before : x)) })))
      },
      /**
       * Mix a new batch of a blend. Each part comes out of its own stock: whole
       * vials go into the batch as they are (sealed count down by one each); a
       * part drawn from a mixed vial comes out of that compound's open vial,
       * and when that does not hold enough, the next sealed one is opened and
       * the rest drawn from it. The blend's old batch is finished and the new
       * one opened, mixed today. One undo for all of it.
       */
      mixBlendBatch(blendId, { reason = 'empty' } = {}) {
        const s0 = get()
        const blendP = s0.peptides.find((x) => x.id === blendId)
        if (!blendP?.blend) return null
        const before = { vials: s0.vials, openVials: s0.openVials, finishedVials: s0.finishedVials, stockAdjustments: s0.stockAdjustments, peptides: s0.peptides }
        const now = new Date()
        const t = todayStr()
        const label = blendP.name
        for (const part of blendP.blend.parts) {
          if (!part.compoundId) continue
          const { whole, drawMg } = splitPart(part)
          let short = 0
          for (let i = 0; i < whole; i++) {
            const st = get()
            const batch = st.vials.filter((v) => v.peptideId === part.compoundId && (v.qtyOnHand || 0) > 0)
              .sort((a, b) => (a.vialMg === part.sourceVialMg ? 0 : 1) - (b.vialMg === part.sourceVialMg ? 0 : 1) || String(a.addedAt || '').localeCompare(String(b.addedAt || '')))[0]
            if (batch) get().adjustVialQty(batch.id, -1, `mixed into ${label}`)
            else short += part.sourceVialMg || 0
          }
          let need = drawMg + short
          for (let guard = 0; need > 1e-9 && guard < 50; guard++) {
            const st = get()
            const open = st.openVials[part.compoundId]
            const left = hasOpenVial(open) ? Math.max(0, openRemainingMg(open, st.doseLogs, st.sharedDraws)) : 0
            if (left <= 1e-9) {
              const changed = get().startNewVial(part.compoundId, { reason: 'empty' })
              if (!changed?.opened) break
              continue
            }
            const take = Math.min(left, need)
            set((st2) => ({
              openVials: { ...st2.openVials, [part.compoundId]: { ...st2.openVials[part.compoundId], adjustments: [...(st2.openVials[part.compoundId].adjustments || []), { id: `adj-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, mg: -Math.round(take * 1e6) / 1e6, reason: `drawn into ${label}`, at: now.toISOString() }] } },
            }))
            need -= take
          }
        }
        // the blend's own vial: the old batch finished, the new one open and mixed today
        const st = get()
        const res = changeVial({ peptide: blendP, open: st.openVials[blendId], vials: [], doseLogs: st.doseLogs, sharedDraws: st.sharedDraws, reason, openNext: false, now, todayStr: t })
        const totalMg = blendP.blend.parts.reduce((n, x) => n + (x.mg || 0), 0)
        const open = {
          id: `open-${now.getTime()}-${Math.random().toString(36).slice(2, 5)}`, peptideId: blendId, batchId: null,
          vialMg: Math.round(totalMg * 1e6) / 1e6, volumeMl: blendP.blend.waterMl, reconstitutedAt: t, activatedAt: now.toISOString(),
          lot: '', vendor: '', adjustments: [], expiryAskedOn: null, needsMixing: false, blendVersion: blendP.blend.version,
        }
        const recipe = recipeLine(blendP.blend)
        set((s2) => ({
          openVials: { ...s2.openVials, [blendId]: open },
          finishedVials: res.finished ? [...(s2.finishedVials || []), res.finished] : s2.finishedVials,
          vialPrompts: s2.vialPrompts.filter((x) => x.peptideId !== blendId),
          lastVialChange: null,
        }))
        get().showToast(`New batch of ${label}. ${recipe}`, () => set(before))
        get()._refreshVialPrompts()
        return { opened: true, blend: true, recipe, open }
      },
      /** The KPV + GHK-Cu blend, once (a new install and the v28 migration both ask for it). */
      ensureKpvGhkBlend() {
        const s = get()
        if (s.peptides.some((x) => x.blend && /kpv/i.test(x.name) && /ghk/i.test(x.name))) return null
        const b = kpvGhkBlend(s.peptides, todayStr())
        const fields = blendCompoundFields(b, s.peptides)
        return get().addPeptide({ id: 'blend-kpv-ghkcu', name: b.name, frequency: 'daily', timing: 'Flexible', slot: 'AM', route: 'SubQ', onProtocol: false, blend: b, ...fields })
      },

      /** Take back the change just made (offered for ten seconds). */
      undoVialChange() {
        const s = get()
        const c = s.lastVialChange
        if (!c) return false
        set((st) => ({
          openVials: c.prev.open ? { ...st.openVials, [c.peptideId]: c.prev.open } : st.openVials,
          vials: c.prev.vials,
          finishedVials: (st.finishedVials || []).filter((f) => f.id !== c.prev.finishedId),
          peptides: st.peptides.map((x) => (x.id === c.peptideId && c.prev.vialMg != null ? { ...x, recon: { ...x.recon, vialMg: c.prev.vialMg } } : x)),
          lastVialChange: null,
        }))
        get()._refreshVialPrompts()
        return true
      },
      dismissVialChange() {
        if (get().lastVialChange) set({ lastVialChange: null })
      },
      /**
       * Answer a question. 'yes' starts a new vial. 'still' (the vial has some
       * left) keeps it open and asks again at the next log; what it runs over by
       * is recorded when it is finally finished. 'notyet' on a vial past its
       * fridge life keeps it for now and does not ask again.
       */
      answerVialPrompt(id, answer) {
        const s = get()
        const pr = s.vialPrompts.find((x) => x.id === id)
        if (!pr) return null
        set({ vialPrompts: s.vialPrompts.filter((x) => x.id !== id) })
        const open = s.openVials[pr.peptideId]
        if (answer === 'yes') return get().startNewVial(pr.peptideId, { reason: pr.kind === 'expired' ? 'expired' : 'empty' })
        if (pr.kind === 'expired') {
          if (open) set((st) => ({ openVials: { ...st.openVials, [pr.peptideId]: { ...open, expiryAskedOn: todayStr() } } }))
          return { kept: true }
        }
        if (open) {
          set((st) => ({
            openVials: {
              ...st.openVials,
              [pr.peptideId]: { ...open, stillSomeAt: [...(open.stillSomeAt || []), new Date().toISOString()] },
            },
          }))
        }
        return { kept: true }
      },
      /** The recipe was followed: the vial is mixed as of now. */
      markVialMixed(peptideId) {
        set((s) => {
          const o = s.openVials[peptideId]
          if (!o) return {}
          return {
            openVials: { ...s.openVials, [peptideId]: { ...o, reconstitutedAt: todayStr(), needsMixing: false } },
            lastVialChange: s.lastVialChange?.peptideId === peptideId ? { ...s.lastVialChange, needsMixing: false, mixed: true } : s.lastVialChange,
          }
        })
      },
      /** Mark the open vial finished by hand (an edge case: the usual way is the question after a log). */
      finishVial(peptideId) {
        return get().startNewVial(peptideId, { reason: 'manual', openNext: false })
      },
      /** Set what is left by hand (a dose never logged, a spill). Kept as an adjustment with a reason. */
      adjustOpenVial(peptideId, targetMg, reason = 'adjusted') {
        const s = get()
        const o = s.openVials[peptideId]
        if (!hasOpenVial(o)) return false
        const current = openRemainingMg(o, s.doseLogs, s.sharedDraws)
        const delta = Math.round((Number(targetMg) - current) * 1e6) / 1e6
        if (!isFinite(delta) || delta === 0) return false
        set((st) => ({
          openVials: {
            ...st.openVials,
            [peptideId]: {
              ...o,
              adjustments: [...(o.adjustments || []), { id: `adj-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, mg: delta, reason, at: new Date().toISOString() }],
            },
          },
        }))
        get()._refreshVialPrompts()
        return true
      },

      // ---------- the weekly count ----------
      /**
       * Apply what was counted on the shelf: { batchId: sealed vials counted }.
       * Only a difference is written, each with the reason "count check".
       */
      applyCountCheck(counts = {}) {
        const now = new Date()
        const t = todayStr()
        const written = []
        set((s) => {
          const vials = s.vials.map((v) => {
            if (!(v.id in counts)) return v
            const to = Math.max(0, Math.round(Number(counts[v.id])))
            const from = v.qtyOnHand || 0
            if (!isFinite(to) || to === from) return v
            written.push({
              id: `sa-${now.getTime()}-${written.length}-${Math.random().toString(36).slice(2, 5)}`,
              batchId: v.id, peptideId: v.peptideId, from, to, delta: to - from,
              reason: 'count check', at: now.toISOString(), date: t,
            })
            return { ...v, qtyOnHand: to }
          })
          return {
            vials,
            stockAdjustments: [...(s.stockAdjustments || []), ...written],
            nativeState: { ...s.nativeState, countCheckOn: t },
          }
        })
        return written
      },
      /** Skipped: not asked again until next week. */
      skipCountCheck() {
        set((s) => ({ nativeState: { ...s.nativeState, countCheckOn: todayStr() } }))
      },

      // ---------- order notices ----------
      snoozeOrder(peptideId) {
        const until = addDaysStr(todayStr(), SNOOZE_ORDER_DAYS)
        set((s) => ({ nativeState: { ...s.nativeState, orderSnoozed: { ...(s.nativeState.orderSnoozed || {}), [peptideId]: until } } }))
        return until
      },
      /** Remember what order notices were delivered or scheduled, so none is sent twice. */
      markOrdersSent(map = {}) {
        set((s) => {
          const sent = { ...(s.nativeState.ordersSent || {}) }
          const snoozed = { ...(s.nativeState.orderSnoozed || {}) }
          for (const [id, key] of Object.entries(map)) {
            // a new order date starts afresh: an old snooze no longer applies to it
            if (sent[id] !== key && snoozed[id] && snoozed[id] < todayStr()) delete snoozed[id]
            sent[id] = key
          }
          return { nativeState: { ...s.nativeState, ordersSent: sent, orderSnoozed: snoozed } }
        })
      },

      // ---------- mixing ----------
      markKnownGood(key) {
        set((s) => (s.knownGoodMixes.includes(key) ? {} : { knownGoodMixes: [...s.knownGoodMixes, key] }))
      },
      unmarkKnownGood(key) {
        set((s) => ({ knownGoodMixes: s.knownGoodMixes.filter((k) => k !== key) }))
      },
      // Compatibility Codex: reveal a pair once, award discovery XP the first time.
      exploreMixPair(key) {
        const s = get()
        if (s.mixExplored.includes(key)) return
        set({ mixExplored: [...s.mixExplored, key] })

      },

      // ---------- skipping ----------
      // A skip is an explicit "not today", which is a different thing from
      // forgetting. It never touches inventory — nothing was used — and it is
      // stored rather than inferred so the distinction survives.
      // `dateStr` lets a past day be cleared as deliberately as today can be:
      // "I was away that week" is a decision, and recording it as one keeps it
      // out of the missed column where it would read as a lapse.
      skipDose(peptideId, reason = '', dateStr = null) {
        const t = dateStr || todayStr()
        const s = get()
        if (s.skips.some((k) => k.kind === 'peptide' && k.peptideId === peptideId && k.date === t)) return
        get()._feedback('skip')
        const p = s.peptides.find((x) => x.id === peptideId)
        set({
          skips: [...s.skips, {
            id: `sk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            kind: 'peptide', peptideId, date: t, at: new Date().toISOString(),
            name: p?.name || '', reason: reason || '',
          }],
        })
      },
      /**
       * Move today's occurrence to tomorrow.
       *
       * Repeatable with no limit — each call records another hop, so a dose can
       * follow you down the week until you log it or skip it. Nothing is drawn
       * and nothing is written to the log, so stock does not move and adherence
       * does not see a miss; the schedule is untouched, so the following doses
       * stay on their own days.
       */
      pushDose(peptideId, dateStr = null) {
        const from = dateStr || todayStr()
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p || !canPush(p)) return null
        // a settled dose has no occurrence left to move
        if (s.doseLogs.some((l) => l.peptideId === peptideId && l.date === from)) return null
        if (s.skips.some((k) => k.kind === 'peptide' && k.peptideId === peptideId && k.date === from)) return null
        if (s.pushes.some((x) => x.peptideId === peptideId && x.from === from)) return null
        // tomorrow, or the next on-cycle day when tomorrow is a rest
        const to = pushDestination(p, from)
        if (!to) return null
        const id = `pu-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        set({
          pushes: [...s.pushes, {
            id, peptideId, from, to, at: new Date().toISOString(), name: p.name || '',
          }],
        })
        return id
      },
      /**
       * A compound that restarts from the floor starts its new on-cycle stretch
       * at the bottom of the ladder. The surfaces that look ahead (widgets, the
       * Watch, reminders) already show that dose without the app being open;
       * this puts it in the store the next time the app runs, so everything
       * else agrees. Idempotent: once applied, the level is already the floor.
       * Returns how many compounds were reset.
       */
      applyCycleRestarts(dateStr = null) {
        const t = dateStr || todayStr()
        const s = get()
        const resets = []
        for (const p of s.peptides) {
          const ts = s.titration[p.id]
          if (!ts) continue
          const st = levelStateOn(p, ts, t)
          if (st.restarted) resets.push({ p, st, from: currentRung(p, ts).dose })
        }
        if (!resets.length) return 0
        set((state) => {
          const titration = { ...state.titration }
          for (const r of resets) titration[r.p.id] = { level: 0, levelStartDate: r.st.levelStartDate }
          return { titration }
        })
        for (const r of resets) {
          get()._recordDoseEvent(r.p.id, 'cycle-reset', {
            date: r.st.levelStartDate, from: r.from, to: currentRung(r.p, { level: 0 }).dose, unit: r.p.ladder?.unit,
            note: 'Cycle restarted from the floor',
          })
        }
        return resets.length
      },
      /** Undo a push, putting the occurrence back on the day it came from. */
      unpush(id) {
        set((s) => ({ pushes: s.pushes.filter((x) => x.id !== id) }))
      },
      /** Undo the push that moved this compound off `dateStr`. */
      unpushFrom(peptideId, dateStr = null) {
        const from = dateStr || todayStr()
        set((s) => ({
          pushes: s.pushes.filter((x) => !(x.peptideId === peptideId && x.from === from)),
        }))
      },

      // ---------- reaction tracker ----------

      updateReactionSettings(patch = {}) {
        set((s) => ({ reactionSettings: { ...s.reactionSettings, ...patch } }))
      },

      /**
       * Record one injection at one pin.
       *
       * Two peptides on the same pin at the same time cannot be told apart
       * afterwards, so both are marked `mixed` here rather than being silently
       * counted — the scorecards then leave them out instead of averaging a
       * number nobody can act on.
       */
      logInjection(rec = {}) {
        const s = get()
        const timestamp = rec.timestamp || new Date().toISOString()
        const pin = rec.pinId ? PIN_BY_ID[rec.pinId] : null
        const id = `ir-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        const clash = findMixedGroup(s.injectionRecords, {
          pinId: rec.pinId, timestamp, peptideId: rec.peptideId,
        })
        // the dose is read off the ladder when the caller has not supplied one,
        // so a record logged from a pin tap alone still says how much went in
        const peptide = s.peptides.find((p) => p.id === rec.peptideId)
        const rung = peptide ? currentRung(peptide, s.titration?.[peptide.id]) : null
        const record = {
          id,
          doseLogId: rec.doseLogId || null,
          peptideId: rec.peptideId || null,
          dose: rec.dose ?? rung?.dose ?? null,
          units: rec.units ?? peptide?.ladder?.unit ?? null,
          pinId: pin ? pin.id : (rec.pinId || null),
          siteGroup: pin ? pin.group : null,
          side: pin ? pin.side : null,
          timestamp,
          mixed: !!clash.length,
          needsPinning: !pin,
          // pulled from what the app already knows, so logging stays one tap:
          // who shared the syringe, and the last needle used. Anything the
          // caller passes wins, and every one of them can be corrected afterwards.
          ...(() => {
            const cap = captureFor({
              peptide, doseLogId: rec.doseLogId, doseLogs: s.doseLogs, lastNeedle: lastNeedle(s.settings),
            })
            return {
              coDraw: rec.coDraw ?? cap.coDraw,
              coDrawId: rec.coDrawId ?? cap.coDrawId,
              coDrawPeptideIds: rec.coDrawPeptideIds ?? cap.coDrawPeptideIds,
              needle: rec.needle !== undefined ? normaliseNeedle(rec.needle) : cap.needle,
              route: cap.route,
            }
          })(),
        }
        const clashIds = clash.map((r) => r.id)
        set((st) => ({
          ...(rec.needle ? { settings: rememberNeedle(st.settings, rec.needle) } : {}),
          injectionRecords: [
            ...st.injectionRecords.map((r) => (clashIds.includes(r.id) ? { ...r, mixed: true } : r)),
            record,
          ],
        }))
        return record
      },

      updateInjectionRecord(id, patch = {}) {
        set((s) => ({
          // a needle picked on a record becomes the default for the next one
          ...(patch.needle ? { settings: rememberNeedle(s.settings, patch.needle) } : {}),
          injectionRecords: s.injectionRecords.map((r) => {
            if (r.id !== id) return r
            const next = { ...r, ...patch }
            if (patch.pinId) {
              const pin = PIN_BY_ID[patch.pinId]
              if (pin) {
                next.siteGroup = pin.group
                next.side = pin.side
                next.needsPinning = false
              }
            }
            return next
          }),
        }))
      },

      removeInjectionRecord(id) {
        set((s) => ({
          injectionRecords: s.injectionRecords.filter((r) => r.id !== id),
          reactions: s.reactions.filter((x) => x.injectionRecordId !== id),
        }))
      },

      /**
       * Record tonight's answer for one site.
       *
       * One rating per date: answering the same evening twice corrects it
       * rather than adding a second observation of the same moment. The worst
       * severity is kept alongside, because it is what the scorecards report
       * and recomputing it on every read would make "worst so far" quietly
       * change when an old rating is corrected downwards.
       */
      rateSite(injectionRecordId, severity, date = todayStr(), symptoms = null) {
        set((s) => {
          const existing = s.reactions.find((r) => r.injectionRecordId === injectionRecordId)
          // a check that says nothing about symptoms carries yesterday's forward,
          // so a bare "still there" does not quietly erase what was ticked
          const last = existing ? [...(existing.ratings || [])].sort((a, b) => String(a.date).localeCompare(String(b.date))).at(-1) : null
          const base = existing || { injectionRecordId, ratings: [], worstSeverity: null, goneAt: null, photoIds: [] }
          const next = applyCheck(base, {
            date, severity, symptoms: symptoms ?? last?.symptoms ?? [],
          })
          return {
            reactions: existing
              ? s.reactions.map((r) => (r.injectionRecordId === injectionRecordId ? next : r))
              : [...s.reactions, next],
          }
        })
      },

      /**
       * The daily check: today's symptoms and severity, and an optional photo.
       * Gone resolves the reaction on the spot. One check a day — answering
       * again corrects it.
       */
      recordReactionCheck(injectionRecordId, { severity, symptoms = [], date = todayStr(), photoKey = null } = {}) {
        get().rateSite(injectionRecordId, severity, date, symptoms)
        if (photoKey) get().addReactionPhoto(injectionRecordId, photoKey, date)
      },

      /**
       * Log a reaction against an injection: opens it. Whatever was captured
       * with the injection can be corrected in the same breath.
       */
      logReaction(injectionRecordId, { severity = 'mild', symptoms = [], date = todayStr(), record = null, photoKey = null } = {}) {
        if (record && Object.keys(record).length) get().updateInjectionRecord(injectionRecordId, record)
        get().recordReactionCheck(injectionRecordId, { severity, symptoms, date, photoKey })
      },

      /**
       * Write down reactions that have gone a week without a check. Safe to run
       * as often as you like: it only ever marks ones not already marked, and
       * nothing is deleted.
       */
      sweepReactions(today = localDay()) {
        const list = toAbandon({ reactions: get().reactions }, today)
        if (!list.length) return 0
        const by = Object.fromEntries(list.map((x) => [x.injectionRecordId, x.abandonedAt]))
        set((s) => ({
          reactions: s.reactions.map((r) => (by[r.injectionRecordId] ? { ...r, abandonedAt: by[r.injectionRecordId] } : r)),
        }))
        return list.length
      },

      /** "Gone" — the reaction has finished. The date is what ends the duration. */
      markGone(injectionRecordId, date = todayStr()) {
        set((s) => ({
          reactions: s.reactions.map((r) => (
            r.injectionRecordId === injectionRecordId ? applyCheck(r, { date, severity: 'none' }) : r
          )),
        }))
      },

      /** "Still there" — yesterday's answer, dated today. */
      markStillThere(injectionRecordId, date = todayStr()) {
        const rx = get().reactions.find((r) => r.injectionRecordId === injectionRecordId)
        if (!rx) return
        const last = [...(rx.ratings || [])].filter((x) => x.severity !== 'none')
          .sort((a, b) => String(a.date).localeCompare(String(b.date))).at(-1)
        get().rateSite(injectionRecordId, last?.severity || rx.worstSeverity || 'mild', date, last?.symptoms ?? [])
      },

      /** One photo per row, stored as an IndexedDB blob key. No annotation. */
      addReactionPhoto(injectionRecordId, blobKey, date = todayStr()) {
        if (!blobKey) return
        set((s) => {
          const existing = s.reactions.find((r) => r.injectionRecordId === injectionRecordId)
          if (!existing) {
            return {
              reactions: [...s.reactions, {
                injectionRecordId, ratings: [], worstSeverity: null, goneAt: null, photoIds: [blobKey],
                photoDates: { [blobKey]: date },
              }],
            }
          }
          return {
            reactions: s.reactions.map((r) => (r.injectionRecordId === injectionRecordId
              ? {
                ...r,
                photoIds: [...new Set([...(r.photoIds || []), blobKey])],
                photoDates: { ...(r.photoDates || {}), [blobKey]: date },
              }
              : r)),
          }
        })
      },

      removeReactionPhoto(injectionRecordId, blobKey) {
        set((s) => ({
          reactions: s.reactions.map((r) => (r.injectionRecordId === injectionRecordId
            ? { ...r, photoIds: (r.photoIds || []).filter((k) => k !== blobKey) }
            : r)),
        }))
      },

      /** Mark the evening check answered, so it stops being due tonight. */
      recordCheck(atIso = null) {
        set((s) => ({
          reactionSettings: { ...s.reactionSettings, lastCheckAt: atIso || new Date().toISOString() },
        }))
      },

      // ---------- safety ----------

      /**
       * Raise a safety flag. These cannot be switched off in settings: the
       * banner stays until it is cleared by hand, which is the whole point of
       * it.
       */
      raiseSafetyFlag(type, date = todayStr()) {
        const s = get()
        const open = s.safetyFlags.find((f) => f.type === type && !f.clearedAt)
        if (open) return open
        const flag = { id: `sf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, type, date, clearedAt: null }
        set((st) => ({ safetyFlags: [...st.safetyFlags, flag] }))
        return flag
      },

      clearSafetyFlag(type) {
        const now = new Date().toISOString()
        set((s) => ({
          safetyFlags: s.safetyFlags.map((f) => (
            f.type === type && !f.clearedAt ? { ...f, clearedAt: now } : f
          )),
        }))
      },

      clearAllSafetyFlags() {
        const now = new Date().toISOString()
        set((s) => ({
          safetyFlags: s.safetyFlags.map((f) => (f.clearedAt ? f : { ...f, clearedAt: now })),
        }))
      },

      // ---------- site map ----------

      /**
       * Point the map at an imported photo.
       *
       * Pin positions and history are deliberately untouched: replacing the
       * photo is retaking the same picture, not starting again, and losing
       * every adjusted pin would make anyone reluctant to replace a bad one.
       */
      setMapPhoto(photoKey) {
        set((s) => ({
          siteMap: { ...s.siteMap, photoKey, importedAt: new Date().toISOString() },
        }))
      },

      clearMapPhoto() {
        set((s) => ({ siteMap: { ...s.siteMap, photoKey: null, importedAt: null } }))
      },

      setPinOverride(pinId, pos) {
        set((s) => ({
          siteMap: {
            ...s.siteMap,
            pinOverrides: { ...s.siteMap.pinOverrides, [pinId]: { x: pos.x, y: pos.y } },
          },
        }))
      },

      resetPin(pinId) {
        set((s) => {
          const next = { ...s.siteMap.pinOverrides }
          delete next[pinId]
          return { siteMap: { ...s.siteMap, pinOverrides: next } }
        })
      },

      resetAllPins() {
        set((s) => ({ siteMap: { ...s.siteMap, pinOverrides: {} } }))
      },

      /**
       * The only thing that may turn the map photo on in a backup.
       *
       * It stamps when the choice was made, so a later migration can tell an
       * explicit "yes" apart from a value that arrived some other way and
       * needs putting back to off.
       */
      setIncludeMapPhotoInBackup(on) {
        set((s) => ({
          siteMap: {
            ...s.siteMap,
            includePhotoInBackup: !!on,
            includePhotoInBackupSetAt: new Date().toISOString(),
          },
        }))
      },

      // ---------- supplies & equipment ----------

      /**
       * Add an item, or top up the row it would duplicate.
       *
       * Returns { item, merged }. `mergeInto` is the id of an existing row the
       * caller was offered and accepted; without it a duplicate is just a second
       * row, because the person may well want one (a different brand, say).
       */
      addGearItem(data, { mergeInto = null } = {}) {
        const s = get()
        if (mergeInto) {
          const target = s.gearItems.find((i) => i.id === mergeInto)
          if (target) {
            const qty = (Number(target.qty) || 0) + (Number(data.qty) || 0)
            set({ gearItems: s.gearItems.map((i) => (i.id === mergeInto ? { ...i, qty } : i)) })
            return { item: { ...target, qty }, merged: true }
          }
        }
        const item = cleanItem({ ...data, id: newGearId('gear'), createdAt: Date.now() })
        set({ gearItems: [...s.gearItems, item] })
        return { item, merged: false }
      },

      /**
       * Change anything about an item.
       *
       * Saving an edit clears the "confirm quantity" flag: having looked at the
       * row enough to change it is as good as confirming it.
       */
      updateGearItem(id, patch = {}) {
        set((s) => ({
          gearItems: s.gearItems.map((i) => (i.id === id
            ? cleanItem({ ...i, ...patch, id, verify: false, createdAt: i.createdAt })
            : i)),
        }))
      },

      /** "Looks right" — dismiss the prompt without changing the row. */
      confirmGearItem(id) {
        set((s) => ({ gearItems: s.gearItems.map((i) => (i.id === id ? { ...i, verify: false } : i)) }))
      },

      deleteGearItem(id) {
        const before = get().gearItems
        const gone = before.find((i) => i.id === id)
        if (!gone) return
        set({ gearItems: before.filter((i) => i.id !== id) })
        get().showToast('Item deleted', () => set({ gearItems: before }))
      },

      /**
       * Finish the box in use, swapping a spare in when one is chosen.
       *
       * The toast's Undo puts back both arrays exactly as they were, so a
       * mis-tap on Finished costs nothing.
       */
      finishGearItem(itemId, { promoteId = null, date } = {}) {
        const s = get()
        const day = date || todayStr()
        const result = finishItem(s.gearItems, s.gearSwaps, { itemId, promoteId, date: day })
        if (!result.ok) {
          get().showToast(result.reason)
          return result
        }
        const prev = { gearItems: s.gearItems, gearSwaps: s.gearSwaps }
        set({ gearItems: result.items, gearSwaps: result.swaps })
        get().showToast(
          result.outcome === 'promoted'
            ? `Swapped in a new box: ${result.swap.label}`
            : `Finished: ${result.swap.label}`,
          () => set(prev),
        )
        return result
      },

      removeGearSwap(id) {
        const before = get().gearSwaps
        set({ gearSwaps: before.filter((x) => x.id !== id) })
        get().showToast('Swap removed from history', () => set({ gearSwaps: before }))
      },

      /** A new value for one dropdown. Returns the value as stored, or null if refused. */
      addGearOption(key, raw) {
        const s = get()
        const { extras, value } = withOption(s.gearOptions, key, raw, s.gearItems)
        if (value != null && extras !== s.gearOptions) set({ gearOptions: extras })
        return value
      },

      // ---------- pauses ----------

      /**
       * Stop the protocol, or part of it, for a while.
       *
       * `peptideIds: null` pauses everything. An `endsOn` ends it on its own
       * when the day comes; without one it runs until Resume is pressed. The
       * schedule is not touched and nothing is written to the log — the days
       * inside a pause are days the protocol was not running, which is a
       * different fact from a dose going unrecorded.
       */
      startPause({ reason = 'break', reasonText = '', note = '', endsOn = null, peptideIds = null, startedOn = null } = {}) {
        const t = startedOn || todayStr()
        const s = get()
        const ids = peptideIds && peptideIds.length ? [...peptideIds] : null
        // a second pause over the same compounds would double-count every day
        // inside the overlap, so the one already running is the one that stands
        const clash = s.pauses.some((p) => !pauseEnd(p)
          && (!p.peptideIds || !ids || p.peptideIds.some((x) => ids.includes(x))))
        if (clash) return null
        if (endsOn && endsOn < t) return null
        const id = `pa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        set({
          pauses: [...s.pauses, {
            id, startedOn: t, endedOn: null, endsOn: endsOn || null,
            reason, reasonText: reason === 'other' ? reasonText.trim() : '',
            note: note.trim(), peptideIds: ids, at: new Date().toISOString(),
          }],
        })
        return id
      },

      /**
       * Come back.
       *
       * The pause keeps its dates rather than being deleted, because "we were
       * away for a fortnight in October" stays true afterwards and the calendar
       * has to keep saying so. Ending today means today is back on the protocol,
       * so the pause's last day is yesterday — unless it only started today, in
       * which case it covered nothing and goes.
       */
      endPause(id = null, onDate = null) {
        const t = onDate || todayStr()
        const s = get()
        const target = id
          ? s.pauses.find((p) => p.id === id)
          : s.pauses.find((p) => !pauseEnd(p))
        if (!target) return null
        if (target.startedOn >= t) {
          set({ pauses: s.pauses.filter((p) => p.id !== target.id) })
          return { removed: true, pause: target }
        }
        const endedOn = addDaysStr(t, -1)
        set({
          pauses: s.pauses.map((p) => (p.id === target.id ? { ...p, endedOn } : p)),
        })
        return { removed: false, pause: { ...target, endedOn } }
      },

      /** Put a pause back the way it was — the undo behind Resume. */
      restorePause(snapshot) {
        if (!snapshot) return
        set((s) => (s.pauses.some((p) => p.id === snapshot.id)
          ? { pauses: s.pauses.map((p) => (p.id === snapshot.id ? snapshot : p)) }
          : { pauses: [...s.pauses, snapshot] }))
      },

      updatePause(id, patch = {}) {
        set((s) => ({ pauses: s.pauses.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
      },

      removePause(id) {
        set((s) => ({ pauses: s.pauses.filter((p) => p.id !== id) }))
      },

      /**
       * Take the step-up that was held while everything was paused.
       *
       * Answered on the way back in rather than applied on the way out, because
       * the interval between rungs is meant to be time at a dose and a fortnight
       * not taking it is not time at it. Declining restarts the clock from today
       * instead, so the question is not asked again tomorrow.
       */
      resolveHeldStepUp(peptideId, take) {
        const s = get()
        const p = s.peptides.find((x) => x.id === peptideId)
        if (!p) return null
        const t = todayStr()
        if (!take) {
          set({ titration: { ...s.titration, [peptideId]: { ...(s.titration[peptideId] || {}), levelStartDate: t } } })
          return { advanced: false }
        }
        const { level, maxLevel, rungs } = currentRung(p, s.titration[peptideId])
        if (level >= maxLevel) return { advanced: false }
        const next = level + 1
        set({ titration: { ...s.titration, [peptideId]: { ...(s.titration[peptideId] || {}), level: next, levelStartDate: t } } })
        get()._recordDoseEvent(peptideId, 'step-up', {
          from: rungs[level], to: rungs[next], unit: p.ladder?.unit, date: t,
          note: 'taken on resume',
        })
        return { advanced: true, from: rungs[level], to: rungs[next] }
      },

      skipSupplement(supplementId, reason = '') {
        const t = todayStr()
        const s = get()
        if (s.skips.some((k) => k.kind === 'supplement' && k.supplementId === supplementId && k.date === t)) return
        const sup = s.supplements.find((x) => x.id === supplementId)
        const id = `sk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        set({
          skips: [...s.skips, {
            id,
            kind: 'supplement', supplementId, date: t, at: new Date().toISOString(),
            name: sup?.name || '', reason: reason || '',
          }],
        })
        get()._feedback('skip')
        get().showToast(`Skipped ${sup?.name || 'it'}`, () => set((st) => ({ skips: st.skips.filter((k) => k.id !== id) })))
      },
      /** Skip several at once — a whole co-draw group, or a multi-selection. */
      skipMany(peptideIds = [], reason = '', dateStr = null, { quiet = false } = {}) {
        const t = dateStr || todayStr()
        const before = new Set(get().skips.map((k) => k.id))
        for (const id of peptideIds) get().skipDose(id, reason, dateStr)
        const added = get().skips.filter((k) => !before.has(k.id)).map((k) => k.id)
        if (quiet || !added.length) return added
        const names = get().skips.filter((k) => added.includes(k.id)).map((k) => k.name).filter(Boolean)
        get().showToast(added.length === 1 ? `Skipped ${names[0] || 'it'}${t !== todayStr() ? ` on ${t}` : ''}` : `Skipped ${added.length}`,
          () => set((st) => ({ skips: st.skips.filter((k) => !added.includes(k.id)) })))
        return added
      },
      /** Undo a skip, putting the occurrence back on today's list. */
      unskip(id) {
        set((s) => ({ skips: s.skips.filter((k) => k.id !== id) }))
      },
      unskipToday(peptideId) {
        const t = todayStr()
        set((s) => ({
          skips: s.skips.filter((k) => !(k.kind === 'peptide' && k.peptideId === peptideId && k.date === t)),
        }))
      },

      // ---------- supplements ----------
      addSupplement(data = {}) {
        const t = todayStr()
        const id = data.id || `sup-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        if (get().supplements.some((x) => x.id === id)) return null
        // A library row already carries a considered slot; anything hand-entered
        // falls back to the category rule (daily → AM, sleep → PM).
        const entry = {
          name: '', brand: '', form: 'capsule', dose: '', doseNote: '', caution: '',
          category: 'daily', libraryId: null,
          ...data,
          slot: data.slot || slotForCategory(data.category),
          id,
          addedOn: data.addedOn || t,
        }
        set((s) => ({ supplements: [...s.supplements, entry] }))
        return id
      },
      updateSupplement(id, patch) {
        set((s) => ({
          supplements: s.supplements.map((x) => (x.id === id ? { ...x, ...patch } : x)),
        }))
      },
      removeSupplement(id) {
        set((s) => ({
          supplements: s.supplements.filter((x) => x.id !== id),
          supplementLogs: s.supplementLogs.filter((l) => l.supplementId !== id),
        }))
      },
      // Taking a supplement is a toggle, not an event: tapping again on the same
      // day undoes a mis-tap rather than recording a second dose.
      toggleSupplementTaken(id, dateStr = null, { quiet = false } = {}) {
        const t = dateStr || todayStr()
        const s = get()
        const existing = s.supplementLogs.find((l) => l.supplementId === id && l.date === t)
        if (existing) {
          set({ supplementLogs: s.supplementLogs.filter((l) => l !== existing) })
          return false
        }
        const supp = s.supplements.find((x) => x.id === id)
        set({
          supplementLogs: [...s.supplementLogs, {
            id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            supplementId: id, date: t, takenAt: new Date().toISOString(),
            name: supp?.name || '', slot: supp?.slot || 'AM', dose: supp?.dose || '',
            backfilled: !!dateStr,
          }],
        })
        if (!quiet) {
          get()._feedback('success')
          get().showToast(`${supp?.name || 'Supplement'} ${supp?.form === 'topical' ? 'applied' : 'taken'}`, () => get().toggleSupplementTaken(id, dateStr))
        }
        return true
      },

      /**
       * A supplement taken in a variable amount (grams): one log with the
       * amount and the time. Logging again the same day replaces the amount.
       */
      logSupplementAmount(id, { amount, at = new Date().toISOString(), date = null } = {}) {
        const s = get()
        const supp = s.supplements.find((x) => x.id === id)
        const value = Number(amount)
        if (!supp || !(value > 0)) return null
        const t = date || todayStr()
        const row = {
          id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          supplementId: id, date: t, takenAt: new Date(at).toISOString(),
          name: supp.name, slot: supp.slot || 'PM', dose: `${value} ${supp.amountUnit || 'g'}`,
          amount: Math.round(value * 1000) / 1000, unit: supp.amountUnit || 'g', backfilled: !!date && date !== todayStr(),
        }
        set({ supplementLogs: [...s.supplementLogs.filter((l) => !(l.supplementId === id && l.date === t)), row] })
        return row
      },

      // ---------- as needed ----------
      logAsNeeded(itemId, { amount, unit, at = new Date().toISOString(), source = 'phone' } = {}) {
        const item = get().asNeededItems.find((i) => i.id === itemId)
        if (!item) return null
        const log = makeAsNeededLog(item, { amount, unit, at, source }, `an-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
        if (!log) return null
        set((s) => ({ asNeededLogs: [...s.asNeededLogs, log] }))
        if (source === 'phone') {
          get()._feedback('success')
          get().showToast(`${item.name} ${log.amount} ${log.unit} logged`, () => get().deleteAsNeededLog(log.id))
        }
        return log
      },
      updateAsNeededLog(id, patch = {}) {
        set((s) => ({ asNeededLogs: s.asNeededLogs.map((l) => (l.id === id ? { ...l, ...patch } : l)) }))
      },
      deleteAsNeededLog(id) {
        set((s) => ({ asNeededLogs: s.asNeededLogs.filter((l) => l.id !== id) }))
      },
      updateAsNeededItem(id, patch = {}) {
        set((s) => ({ asNeededItems: s.asNeededItems.map((i) => (i.id === id ? { ...i, ...patch } : i)) }))
      },
      addAsNeededItem({ name, slot = 'PM', units = ['mg'], step = 1 }) {
        const clean = String(name || '').trim()
        if (!clean) return null
        const id = `an-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
        set((s) => ({ asNeededItems: [...s.asNeededItems, { id, name: clean, short: clean.split(' ')[0], slot, units, step }] }))
        return id
      },

      // ---------- evening factors and the morning check ----------
      setEveningDetail(date, patch = {}) {
        set((s) => ({ eveningDetails: { ...s.eveningDetails, [date]: { ...(s.eveningDetails[date] || {}), ...patch } } }))
      },
      /** Every factor no and no drinks for an evening; the meal time is kept. */
      answerNothingUnusual(date) {
        const s = get()
        const r = nothingUnusual(s.habits, s.habitLogs[date] || {}, s.eveningDetails[date] || {})
        set({ habitLogs: { ...s.habitLogs, [date]: r.log }, eveningDetails: { ...s.eveningDetails, [date]: r.detail } })
      },
      answerMorningCheck(wakeDate, patch = {}) {
        set((s) => ({ morningChecks: { ...s.morningChecks, [wakeDate]: mergeMorningCheck(s.morningChecks[wakeDate], patch, new Date().toISOString()) } }))
      },
      /** A STOP-BANG answer set by hand; null goes back to the automatic one. */
      setApneaOverride(key, value) {
        set((s) => {
          const next = { ...s.apneaOverrides }
          if (value == null) delete next[key]
          else next[key] = !!value
          return { apneaOverrides: next }
        })
      },
      setLateUse(nights = {}) {
        set((s) => ({ lateUse: { ...s.lateUse, ...nights } }))
      },
      setSleepSettings(patch = {}) {
        set((s) => ({ sleepSettings: { ...s.sleepSettings, ...patch } }))
      },

      // ---------- sauna ----------
      addSaunaSession(p) {
        const id = `sauna-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const session = newSession(p, id)
        set((s) => ({ saunaSessions: [...s.saunaSessions, session] }))
        return session
      },
      updateSaunaSession(id, patch = {}) {
        set((s) => ({ saunaSessions: s.saunaSessions.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
      },
      /** The quick step after saving: how it felt, the toggles, electrolytes and water (written to Health once). */
      rateSaunaSession(id, input = {}) {
        const s0 = get().saunaSessions.find((x) => x.id === id)
        if (!s0) return
        const r = cleanRating(input, new Date().toISOString())
        // water already written to Apple Health stays as it is: the app never
        // deletes from Health, so a changed amount would count twice there
        if (s0.waterWritten) r.waterMl = s0.waterMl
        get().updateSaunaSession(id, { ...r, waterWritten: !!s0.waterWritten })
      },
      deleteSaunaSession(id) {
        const gone = get().saunaSessions.find((x) => x.id === id)
        set((s) => ({ saunaSessions: s.saunaSessions.filter((x) => x.id !== id) }))
        return gone ? () => set((s) => ({ saunaSessions: [...s.saunaSessions, gone] })) : null
      },
      setSaunaSettings(patch = {}) {
        set((s) => ({ saunaSettings: { ...s.saunaSettings, ...patch } }))
      },
      startSaunaTimer({ targetMin, tempC, rounds = 1, now = Date.now(), source = 'phone' }) {
        set({ saunaTimer: { startedAt: now, targetMin, tempC, rounds, source } })
      },
      clearSaunaTimer() {
        set({ saunaTimer: null })
      },
      dismissSaunaWorkout(workoutId) {
        set((s) => ({ saunaDismissed: [...new Set([...s.saunaDismissed, workoutId])] }))
      },

      // ---------- health: settings, check-in, journal ----------
      setNotificationSettings(patch = {}) {
        set((s) => ({ notificationSettings: { ...s.notificationSettings, ...patch } }))
      },
      setWatchSettings(patch = {}) {
        set((s) => ({ watchSettings: { ...s.watchSettings, ...patch } }))
      },
      setSecuritySettings(patch = {}) {
        set((s) => ({ securitySettings: { ...s.securitySettings, ...patch } }))
      },
      setNativeState(patch = {}) {
        set((s) => ({ nativeState: { ...s.nativeState, ...patch } }))
      },

      /**
       * Apply what widgets, notifications, Siri and the Watch queued.
       *
       * Each action is applied once (by id) through the same store actions an
       * in-app tap uses: _recordDose moves stock and the open vial, a group is a
       * co-draw, a skip and a push are the ones Home writes. Nothing is
       * deleted. Returns what was applied and what was set aside, and why.
       */
      applyNativeActions(actions = [], { dueOn = null } = {}) {
        const plan = applyPendingActions(get(), actions, { dueOn })
        const created = []
        for (const o of plan.ops) {
          switch (o.op) {
            case 'logDose': {
              const p = get()._recordDose(o.peptideId, o.at, null, o.date)
              if (p) get()._recordUnsited(o.peptideId, get()._lastLoggedIds(1)[0])
              break
            }
            case 'logCoDraw': {
              const coDrawId = `cd-${Date.parse(o.at) || Date.now()}-${Math.random().toString(36).slice(2, 6)}`
              const done = o.peptideIds.filter((id) => get()._recordDose(id, o.at, coDrawId, o.date))
              const ids = get()._lastLoggedIds(done.length)
              done.forEach((pid, i) => get()._recordUnsited(pid, ids[i]))
              break
            }
            case 'vialChange': {
              const kind = o.kind === 'expired' ? 'expired' : 'change'
              const id = `vp-${kind}-${o.peptideId}`
              if (!get().vialPrompts.some((x) => x.id === id)) {
                // answered from a notification or the Watch before the phone showed it:
                // still only applies if the question still stands
                const pr = kind === 'expired'
                  ? get().checkVialExpiry().find((x) => x.id === id)
                  : get()._queueVialPrompt(o.peptideId)
                if (!pr) break
              }
              get().answerVialPrompt(id, o.answer)
              break
            }
            case 'snoozeOrder':
              get().snoozeOrder(o.peptideId)
              break
            // Undo from the Watch or a widget: the same reversal as the phone's row Undo, kept in the audit trail
            case 'unlog': {
              const gone = get().unlogToday(o.peptideId, o.date)
              if (gone) get()._auditUndo(`Undo ${gone.name || o.peptideId} (${o.date})`, 'watch')
              break
            }
            case 'untake': {
              if (get().supplementLogs.some((l) => l.supplementId === o.supplementId && l.date === o.date)) {
                set((st) => ({ supplementLogs: st.supplementLogs.filter((l) => !(l.supplementId === o.supplementId && l.date === o.date)) }))
                get()._auditUndo(`Undo take ${o.supplementId} (${o.date})`, 'watch')
              }
              break
            }
            case 'unskip': {
              set((st) => ({ skips: st.skips.filter((k) => !(k.date === o.date && k.kind === o.kind && (o.kind === 'peptide' ? k.peptideId : k.supplementId) === o.refId)) }))
              get()._auditUndo(`Undo skip ${o.refId} (${o.date})`, 'watch')
              break
            }
            case 'logAnything':
              get().logAnything(o.peptideId, { at: o.at, doseValue: o.doseValue, doseChoice: o.doseChoice, choice: 'once', source: o.source || 'watch' })
              break
            case 'takeAgain':
              get().takeSupplement(o.supplementId, { at: o.at, source: 'watch' })
              break
            case 'restart':
              get().restartCompound(o.peptideId, { from: o.date, quiet: true })
              break
            case 'takeSupplement': {
              // a variable-amount supplement taken from the Watch or a notification: the last amount
              const supp = get().supplements.find((x) => x.id === o.supplementId)
              const last = supp?.amountUnit ? lastAmount(get().supplementLogs, o.supplementId) : null
              if (last) get().logSupplementAmount(o.supplementId, { amount: last.amount, at: o.at, date: o.date })
              else get().toggleSupplementTaken(o.supplementId, o.date, { quiet: true })
              break
            }
            case 'logAsNeeded':
              get().logAsNeeded(o.itemId, { amount: o.amount, unit: o.unit, at: o.at, source: o.source })
              break
            case 'eveningNothing':
              get().answerNothingUnusual(o.date)
              break
            case 'eveningLog': {
              if (o.drinks != null) {
                get().setEveningDetail(o.date, { drinks: o.drinks })
                get().setHabit(o.date, 'alcohol', o.drinks > 0)
              }
              for (const f of o.factors) get().setHabit(o.date, f, true)
              break
            }
            case 'morningCheck':
              get().answerMorningCheck(o.date, o.patch)
              break
            case 'saunaRating': {
              // the session the Watch just finished: matched by its start, else its workout
              const list = get().saunaSessions
              const hit = list.find((x) => (o.workoutId && x.workoutId === o.workoutId) || (o.start && x.startedAt && Math.abs(x.startedAt - o.start) < 120000))
              if (hit) get().rateSaunaSession(hit.id, o.rating)
              break
            }
            case 'watchStatus': {
              const prev = get().nativeState.watch || {}
              get().setNativeState({ watch: { ...prev, complication: o.complication ?? prev.complication ?? null, battery: o.battery ?? prev.battery ?? null, at: o.at } })
              break
            }
            case 'skipDose':
              get().skipDose(o.peptideId, '', o.date)
              break
            case 'skipSupplement': {
              const s = get()
              if (!s.skips.some((k) => k.kind === 'supplement' && k.supplementId === o.supplementId && k.date === o.date)) {
                const supp = s.supplements.find((x) => x.id === o.supplementId)
                set({ skips: [...s.skips, { id: `sk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, kind: 'supplement', supplementId: o.supplementId, date: o.date, at: new Date().toISOString(), name: supp?.name || '', reason: '' }] })
              }
              break
            }
            case 'pushDose':
              get().pushDose(o.peptideId, o.date)
              break
            case 'startSauna':
              get().startSaunaTimer({ targetMin: o.targetMin, tempC: o.tempC, rounds: o.rounds, now: o.startedAt, source: o.source || 'phone' })
              break
            case 'stopSauna': {
              const stopAt = Math.min(o.stoppedAt, o.timer.startedAt + 2 * 3600000)
              const draft = sessionFromTimer(o.timer, stopAt, localParts)
              created.push(get().addSaunaSession({ ...draft, needsReview: !!o.needsReview, endedAt: stopAt, startedAt: o.timer.startedAt }))
              get().clearSaunaTimer()
              break
            }
            case 'saunaFromWatch': {
              const x = o.summary
              const start = localParts(x.start)
              const hr = { avg: x.avgHR ?? null, peak: x.peakHR ?? null, samples: x.samples || [], sparse: false, from: 'watch' }
              // the optional cool-down after Stop: heart rate for up to 5 minutes from leaving
              const coolDown = x.exitAt && x.coolDown?.length ? { exitAt: x.exitAt, samples: x.coolDown } : null
              // a session timed on the iPhone that the Watch also recorded is one session, now with its heart rate
              const twin = get().saunaSessions.find((q) => !q.workoutId && q.date === start.date
                && Math.abs((q.startedAt ?? new Date(`${q.date}T${q.start}:00`).getTime()) - x.start) <= 5 * 60000)
              if (twin) {
                get().updateSaunaSession(twin.id, { source: 'watch', workoutId: x.workoutId || null, hr, coolDown, rounds: x.rounds || twin.rounds, endedAt: x.end, startedAt: x.start })
                if (o.clearsTimer) get().clearSaunaTimer()
                break
              }
              created.push(get().addSaunaSession({
                date: start.date,
                start: hhmmOf(start.minutes),
                lengthMin: Math.max(1, Math.round((x.end - x.start) / 60000)),
                tempC: x.tempC,
                type: x.type || 'Infrared',
                rounds: x.rounds || 1,
                source: 'watch',
                workoutId: x.workoutId || null,
                startedAt: x.start,
                endedAt: x.end,
                hr,
                coolDown,
              }))
              if (o.clearsTimer) get().clearSaunaTimer()
              break
            }
            default:
          }
        }
        get().setNativeState({ processedActionIds: plan.processedIds })
        return { ...plan, created }
      },

      setHealthSettings(patch = {}) {
        set((s) => ({ healthSettings: { ...s.healthSettings, ...patch } }))
      },
      setChartOverlay(chartType, patch = {}) {
        set((s) => ({
          healthSettings: {
            ...s.healthSettings,
            overlays: {
              ...s.healthSettings.overlays,
              [chartType]: { ...(s.healthSettings.overlays?.[chartType] || {}), ...patch },
            },
          },
        }))
      },
      /** One 1–5 answer. Tapping the same value again clears it. */
      setCheckin(date, key, value) {
        set((s) => {
          const day = { ...(s.checkins[date] || {}) }
          if (day[key] === value || value == null) delete day[key]
          else day[key] = value
          const checkins = { ...s.checkins }
          if (Object.keys(day).length) checkins[date] = day
          else delete checkins[date]
          return { checkins }
        })
      },
      addHabit(name) {
        const clean = String(name || '').trim()
        if (!clean) return null
        const id = `habit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
        set((s) => ({ habits: [...s.habits, { id, name: clean }] }))
        return id
      },
      renameHabit(id, name) {
        const clean = String(name || '').trim()
        if (!clean) return
        set((s) => ({ habits: s.habits.map((h) => (h.id === id ? { ...h, name: clean } : h)) }))
      },
      /** Removing a habit keeps its past answers out of every comparison too. */
      removeHabit(id) {
        set((s) => ({
          habits: s.habits.filter((h) => h.id !== id),
          habitLogs: Object.fromEntries(Object.entries(s.habitLogs).map(([d, row]) => {
            const { [id]: _gone, ...rest } = row
            return [d, rest]
          }).filter(([, row]) => Object.keys(row).length)),
        }))
      },
      /** Yes, no, or unanswered (null). */
      setHabit(date, id, value) {
        set((s) => {
          const day = { ...(s.habitLogs[date] || {}) }
          if (value == null) delete day[id]
          else day[id] = !!value
          const habitLogs = { ...s.habitLogs }
          if (Object.keys(day).length) habitLogs[date] = day
          else delete habitLogs[date]
          return { habitLogs }
        })
      },
      /** Whether the Effects view draws phases at this compound's starts, stops and dose changes. */
      setTrackEffects(peptideId, on) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === peptideId ? { ...p, trackEffects: !!on } : p)),
        }))
      },
      setAffectsRecoveryBaseline(peptideId, on) {
        set((s) => ({
          peptides: s.peptides.map((p) => (p.id === peptideId ? { ...p, affectsRecoveryBaseline: !!on } : p)),
        }))
      },

      // ---------- symptoms ----------
      /**
       * A check-in, for today or for a day that has already been.
       *
       * `dateStr` is what makes this backdatable from the calendar. Everything
       * else is unchanged, including the attribution snapshot — which is taken
       * against the protocol as it stands now rather than as it stood that day,
       * because the app has no record of the latter and guessing would be worse
       * than the small inaccuracy of the former.
       */
      logSymptomCheckin({ tags, note, site, dateStr = null }) {
        const s = get()
        const t = dateStr || todayStr()
        // active peptides on this date, captured for later pattern overlay
        const active = s.peptides
          .filter((p) => cycleInfo(p, t).isOn)
          .map((p) => ({ id: p.id, name: p.name, cycleDay: cycleInfo(p, t).cycleDay, level: currentRung(p, s.titration[p.id]).level }))
        // Attribution is snapshotted onto the entry rather than recomputed on
        // read: months later the stack will have changed, and the honest answer
        // is what the suspects were on the day, not what they'd be now.
        const ctx = {
          peptides: s.peptides, titration: s.titration, doseLogs: s.doseLogs,
          doseEvents: s.doseEvents || [], todayStr: t,
        }
        const withCause = tags.map((tg) => {
          const snap = attributionSnapshot(attributeSymptom(tg.id, ctx))
          return snap ? { ...tg, attribution: snap } : tg
        })
        const entry = {
          id: `sym-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: t, tags: withCause, note: note || '', site: site || null, activePeptides: active,
        }
        // one check-in per day replaces the prior one
        const symptomLogs = [...s.symptomLogs.filter((l) => l.date !== t), entry]
        const hadCheckinToday = s.symptomLogs.some((l) => l.date === t)
        set({ symptomLogs })



        const hasNegative = tags.some((tg) => tg.polarity === 'neg')
        const clearDay = tags.length > 0 && !hasNegative

        get().showToast(
          dateStr && dateStr !== todayStr()
            ? `Check-in saved for ${dateStr}`
            : clearDay ? 'Clear day logged' : 'Check-in logged'
        )
      },
      deleteSymptomLog(id) {
        set((s) => ({ symptomLogs: s.symptomLogs.filter((l) => l.id !== id) }))
      },

      // ---------- body composition ----------
      addMeasurement(data) {
        const s = get()
        const entry = {
          id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: data.date || todayStr(), source: data.source || 'manual', ...data,
        }
        // one entry per date+source replaces the prior one; two scans on one
        // day from different devices, or one kept off the charts, both stay
        const sameSlot = (m) => m.date === entry.date && m.source === entry.source
          && (m.device || null) === (entry.device || null) && !!m.hiddenFromCharts === !!entry.hiddenFromCharts
        const measurements = [
          ...s.measurements.filter((m) => !sameSlot(m)),
          entry,
        ].sort((a, b) => a.date.localeCompare(b.date))
        set({ measurements })
        get().showToast('Measurement saved')
      },
      /**
       * Correct an entry that is already in the history.
       *
       * `editedAt` is stamped so the list can mark it, and the array is sorted
       * again because the date is editable: an entry moved to last March
       * belongs in last March, and every chart, trend and average below reads
       * this array in order.
       */
      updateMeasurement(id, patch = {}) {
        set((s) => ({
          measurements: s.measurements
            .map((m) => (m.id === id ? { ...m, ...patch, editedAt: new Date().toISOString() } : m))
            .sort((a, b) => a.date.localeCompare(b.date)),
        }))
      },
      /**
       * Save tape from the log sheet: only the sites given. A typed entry on the
       * same date takes them in (nothing else on it changes); otherwise a new one.
       */
      logTape(date, fields = {}) {
        if (!date || !Object.keys(fields).length) return null
        const s = get()
        const same = [...s.measurements].reverse().find((m) => m.date === date && (m.source || 'manual') === 'manual' && !m.device && !m.hiddenFromCharts && !m.scanType)
        if (same) {
          get().updateMeasurement(same.id, fields)
          get().showToast('Measurements saved')
          return same.id
        }
        const entry = { id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, date, source: 'manual', ...fields }
        set({ measurements: [...s.measurements, entry].sort((a, b) => a.date.localeCompare(b.date)) })
        get().showToast('Measurements saved')
        return entry.id
      },
      setHeartSettings(patch = {}) {
        set((s) => ({ heartSettings: { ...s.heartSettings, ...patch } }))
      },
      /** Record a switch from one compound to another (one tap from the offer). */
      addSwitch({ from, to, date }) {
        if (!from || !to || !date) return null
        const id = `sw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        set((s) => ({ switches: [...(s.switches || []).filter((x) => !(x.from === from && x.to === to)), { id, from, to, date }] }))
        return id
      },
      removeSwitch(id) {
        set((s) => ({ switches: (s.switches || []).filter((x) => x.id !== id) }))
      },
      /** Why I woke: the chips chosen for a night (never asked again for it). */
      setWakeReasons(date, tags) {
        if (!date) return
        set((s) => ({ wakeReasons: { ...(s.wakeReasons || {}), [date]: { tags: [...new Set(tags || [])], at: Date.now() } } }))
      },
      skipWakeReasons(date) {
        if (!date) return
        set((s) => ({ wakeReasons: { ...(s.wakeReasons || {}), [date]: { tags: [], at: Date.now(), skipped: true } } }))
      },
      /** Leave a night out of baselines and every analysis; restore puts it back. Nothing is deleted. */
      excludeNight(date, reason = 'chosen') {
        if (!date) return
        set((s) => ({ excludedNights: { ...(s.excludedNights || {}), [date]: { reason, at: Date.now() } } }))
      },
      restoreNight(date) {
        set((s) => { const next = { ...(s.excludedNights || {}) }; delete next[date]; return { excludedNights: next } })
      },
      /** Weather per night, merged in (cached; fetched again only for nights not yet stored). */
      mergeWeatherNights(nights) {
        set((s) => ({ weatherNights: { ...(s.weatherNights || {}), ...(nights || {}) } }))
      },
      setWeatherSettings(patch = {}) {
        set((s) => ({ weatherSettings: { ...s.weatherSettings, ...patch } }))
      },
      dismissSwitch(key) {
        set((s) => ({ switchDismissed: [...new Set([...(s.switchDismissed || []), key])] }))
      },
      setTapeSettings(patch = {}) {
        set((s) => ({ tapeSettings: { ...s.tapeSettings, ...patch } }))
      },
      deleteMeasurement(id) {
        set((s) => ({ measurements: s.measurements.filter((m) => m.id !== id) }))
      },
      /** Put a deleted or pre-edit entry back exactly as it was, for Undo. */
      restoreMeasurement(entry) {
        if (!entry) return
        set((s) => ({
          measurements: [...s.measurements.filter((m) => m.id !== entry.id), entry]
            .sort((a, b) => a.date.localeCompare(b.date)),
        }))
      },
      /** Write a planned scan import; returns Undo, which puts the entries back as they were. */
      importScans(plan) {
        const before = get().measurements
        set({ measurements: applyScanImport(before, plan) })
        return () => set({ measurements: before })
      },
      /**
       * Write one import from More > Data > Import: new entries are added
       * beside what is there (an id already in use gets a suffix), reports are
       * added per period. Nothing on record is changed. Returns Undo, which
       * takes out exactly what this import added.
       */
      importBody({ measurements: incoming = [], reports = [] } = {}) {
        const s = get()
        const ids = new Set(s.measurements.map((m) => m.id))
        const added = incoming.map((m) => {
          let id = m.id
          for (let n = 2; ids.has(id); n++) id = `${m.id}-${n}`
          ids.add(id)
          return { ...m, id }
        })
        const have = new Set((s.withingsReports || []).map((r) => `${r.from}|${r.to}`))
        const importedAt = new Date().toISOString()
        const newReports = reports.filter((r) => !have.has(`${r.from}|${r.to}`)).map((r) => ({ ...r, importedAt }))
        set({
          measurements: [...s.measurements, ...added].sort((a, b) => a.date.localeCompare(b.date)),
          withingsReports: [...(s.withingsReports || []), ...newReports].sort((a, b) => a.to.localeCompare(b.to)),
        })
        const addedIds = new Set(added.map((m) => m.id))
        const reportIds = new Set(newReports.map((r) => r.id))
        return {
          added: added.length + newReports.length,
          undo: () => set((st) => ({
            measurements: st.measurements.filter((m) => !addedIds.has(m.id)),
            withingsReports: (st.withingsReports || []).filter((r) => !reportIds.has(r.id)),
          })),
        }
      },
      /** Set where "since" deltas start from: a date, optional label and values, the entry it came from. */
      setBodyStart(start) {
        if (!start?.date) return
        set({ bodyStart: {
          date: start.date,
          label: start.label || null,
          values: Object.fromEntries(Object.entries(start.values || {}).filter(([, v]) => v != null && v !== '' && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)])),
          entryId: start.entryId || null,
          device: start.device || null,
        } })
      },
      /** Remember which source a body chart shows (Scale or Evolt), per metric. */
      setChartSource(metric, family) {
        set((s) => ({ chartSources: { ...(s.chartSources || {}), [metric]: family } }))
      },
      /** Back to the default: the first tracked compound's start date. */
      resetBodyStart() {
        set({ bodyStart: null })
      },
      /** Keep or hide a weigh-in that looked wrong; null puts it back to flagged. The reading itself is never touched. */
      setReadingReview(key, state) {
        set((s) => {
          const next = { ...(s.readingReviews || {}) }
          if (state == null) delete next[key]
          else next[key] = state
          return { readingReviews: next }
        })
      },
      setBodyProfile(patch = {}) {
        set((s) => ({ bodyProfile: { ...s.bodyProfile, ...patch } }))
      },
      setBodyGoal(metric, value) {
        set((s) => ({ bodyGoals: { ...s.bodyGoals, [metric]: value } }))
      },
      setBodyRef(key, cm) {
        const v = Math.max(0, Math.round((+cm || 0) * 10) / 10)
        set((s) => ({ bodyRefs: { ...s.bodyRefs, [key]: v } }))
      },
      // ---------- progress photos (metadata; blob lives in IndexedDB) ----------
      addPhoto({ pose, blobKey, date, thumbKey = null, width = null, height = null }) {
        const s = get()
        const entry = {
          id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: date || todayStr(), pose: pose || 'front', blobKey,
          // the thumbnail for the timeline and the stored size; Adjust adds `align` later
          ...(thumbKey ? { thumbKey } : {}), ...(width && height ? { width, height } : {}),
        }
        set({ photos: [...s.photos, entry].sort((a, b) => a.date.localeCompare(b.date)) })

        // 4-week photo streak: photos on ≥4 distinct ISO weeks
        get().showToast('Photo saved')
        return entry
      },
      /** Correct an imported photo's date or pose. Re-sorted, like the list is. */
      updatePhoto(id, patch = {}) {
        set((s) => ({
          photos: s.photos
            .map((p) => (p.id === id ? { ...p, ...patch } : p))
            .sort((a, b) => a.date.localeCompare(b.date)),
        }))
      },
      removePhoto(id) {
        set((s) => ({ photos: s.photos.filter((p) => p.id !== id) }))
      },

      // ---------- misc ----------
      updateSettings(patch) {
        set((s) => ({ settings: { ...s.settings, ...patch } }))
      },
      // ---------- restock ----------
      setRestockHorizon(horizon) {
        set((s) => ({ restock: { ...s.restock, horizon } }))
      },
      setRestockQty(key, qty) {
        set((s) => ({ restock: { ...s.restock, qty: { ...s.restock.qty, [key]: Math.max(0, Math.round(qty || 0)) } } }))
      },
      clearRestockQty(key) {
        set((s) => {
          const qty = { ...s.restock.qty }
          delete qty[key]
          return { restock: { ...s.restock, qty } }
        })
      },
      toggleRestockChecked(key) {
        set((s) => {
          const checked = { ...s.restock.checked }
          if (checked[key]) delete checked[key]
          else checked[key] = new Date().toISOString()
          return { restock: { ...s.restock, checked } }
        })
      },
      setRestockDelivery(key, date) {
        set((s) => {
          const delivery = { ...s.restock.delivery }
          if (date) delivery[key] = date
          else delete delivery[key]
          return { restock: { ...s.restock, delivery } }
        })
      },
      setRestockUnitCost(id, usd) {
        set((s) => ({ restock: { ...s.restock, unitCostsUsd: { ...s.restock.unitCostsUsd, [id]: Math.max(0, usd || 0) } } }))
      },
      resetRestock() {
        set((s) => ({ restock: { ...s.restock, qty: {}, checked: {}, delivery: {} } }))
      },

      // ---------- schedule wizard ----------
      // Builds the stack from wizard entries. Existing peptides are updated in
      // place rather than duplicated, and nothing else is touched unless the
      // user explicitly asked to start over — which clears the stack and its
      // inventory, and deliberately leaves the dose history alone.
      /**
       * Apply a round of protocol edits.
       *
       * Only the compounds passed in are touched. Everything else in the
       * protocol is left exactly as it was, because "I came here to change one
       * dose" must not be a way to lose the other eleven.
       *
       * `removed` takes compounds out of the protocol only — their stock and
       * their logged history both survive, the same as removePeptide.
       */
      applyWizard(entries, { startOver = false, startDate = null, removed = [] } = {}) {
        const t = startDate || todayStr()
        if (startOver) {
          // The one deliberate exception, behind its own confirmed checkbox.
          // Stock and logs still survive it — only the schedule is cleared.
          set((s) => ({
            peptides: [],
            titration: {},
            openVials: {},
            restock: { ...s.restock, qty: {}, checked: {}, delivery: {} },
          }))
        }
        for (const id of removed) get().removePeptide(id)

        const applied = []
        for (const entry of entries) {
          const data = toPeptide(entry, entry.existing ? (entry.startDate || t) : t)
          const exists = get().peptides.some((p) => p.id === data.id)
          if (exists) {
            get().updatePeptide(data.id, data)
            // An edit is not a restart. The rung the user has climbed to is
            // kept, only clamped if the ladder they just set is shorter than
            // where they were standing on the old one.
            set((s) => {
              const prev = s.titration[data.id] || { level: 0, levelStartDate: t }
              const { maxLevel } = currentRung({ ...data }, prev)
              return {
                titration: {
                  ...s.titration,
                  [data.id]: { ...prev, level: Math.min(prev.level ?? 0, maxLevel) },
                },
              }
            })
          } else {
            get().addPeptide(data)
          }
          // optional stock + cost feed inventory and the restock list
          const qty = Math.max(0, Math.round(entry.stockVials || 0))
          // Unset, not zero: a vial nobody has priced falls back to the
          // reference table, and $0.00 is a price rather than a silence.
          const usd = entry.usdPerVial != null && entry.usdPerVial >= 0
            ? entry.usdPerVial
            : referenceUsdPerVial(data)
          if (qty > 0 || usd != null) {
            set((s) => ({
              vials: [
                ...s.vials.filter((v) => v.id !== `vial-${data.id}`),
                {
                  id: `vial-${data.id}`, peptideId: data.id, vialMg: data.recon.vialMg || 0,
                  usdPerVial: usd, vendor: '', lot: '', drawProfiles: [],
                  qtyPurchased: qty, qtyOnHand: qty,
                },
              ],
            }))
          }
          applied.push(data.id)
        }
        set((s) => ({ coachMarks: { ...s.coachMarks, 'wizard-done': true } }))
        return applied
      },

      // One-time coach tips: shown until dismissed, then never again.
      markCoachSeen(id) {
        set((s) => (s.coachMarks?.[id] ? {} : { coachMarks: { ...s.coachMarks, [id]: true } }))
      },
      resetCoachMarks() {
        set({ coachMarks: {} })
      },

      // ---------- backup bookkeeping ----------
      markBackedUp(when = new Date().toISOString()) {
        const s = get()
        set({
          backupMeta: {
            ...s.backupMeta,
            lastBackupAt: when,
            lastBackupEntryCount: countEntries(s),
            nudgeDismissedAt: null,
          },
        })
      },
      dismissBackupNudge() {
        set((s) => ({ backupMeta: { ...s.backupMeta, nudgeDismissedAt: new Date().toISOString() } }))
      },

      // Attach reference info to peptides that predate it, without touching any
      // protocol value the user has already set.
      enrichLibraryFromReference() {
        set((s) => ({
          peptides: s.peptides.map((p) => {
            const patch = enrichPeptide(p)
            return patch ? { ...p, ...patch } : p
          }),
        }))
      },
      resetAll() {
        set({ ...initialState(), toast: null })
      },
    }),
    {
      name: 'peptide-command-center', // storage key is history — renaming it would orphan existing data
      version: 28,
      storage: createJSONStorage(() => safeStorage),
      // Saves written before a release can't pick new library entries up from
      // the seed, so each version bump backfills them here — once. Deleting one
      // afterwards sticks, because the migration only runs on the bump.
      //   v1: the oil-based injectable
      //   v2: the intranasal-capable flag on Semax / Selank
      //   v3: 2 mL reconstitution default
      //   v4: oral supplements
      //   v5: thigh-only zone on the reaction-prone compounds
      //   v6: skipped doses
      //   v7: batch stock room + the active vial's own clock
      //   v8: gamification and the weekly recap removed
      //   v9: prices held in USD + one exchange rate, never in stored AUD
      //   v10: injection-site rotation removed
      //   v11: light mode removed
      //   v12: doses can be pushed to the next day
      //   v13: blood results
      //   v14: pauses
      //   v15: Reaction Lab
      //   v16: Reaction Lab replaced by the photo site map and the simplified tracker
      //   v17: the map photo is out of backups again unless it was asked for
      //   v18: a code and a colour on every compound, for the map
      //   v19: supplies and equipment, seeded from the user's own inventory
      //   v20: two nightly topicals, with the nights since each was started
      //   v21: the user's 13 Jan 2025 Evolt scan (adjusted and original) as the starting point
      //   v22: the full Evolt history (15 scans), scan fields first-class, a bad wake target cleared
      //   v23: body sources are Scale, Evolt and DEXA (every entry stamped, none deleted);
      //        the estimated start moves to 1 Jan 2025
      //   v25: the open-vial stock model
      //   v26: Sleep Lab: as-needed items, variable-gram supplements, the evening factor list
      migrate: (persisted, from) => {
        let s = migrateBefore25(persisted, from)
        if (s && from < 25) s = migrateStock(s)
        if (s && from < 26) s = migrateSleepLab(s)
        // v27: a starting point still on the 13 Jan 2025 scan goes back to the estimated 1 Jan 2025 entry
        if (s && from < 27) {
          const fixed = repairStartPoint(s.measurements || [], s.bodyStart)
          if (fixed.repaired) s = { ...s, measurements: fixed.measurements, bodyStart: fixed.bodyStart }
        }
        // v28: the KPV + GHK-Cu blend, ready in the compounds list (not on the protocol)
        if (s && from < 28) s = migrateKpvGhkBlend(s)
        return s
      },
      partialize: (s) => {
        const { toast, vialPrompts, lastVialChange, ...rest } = s
        return Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v !== 'function'))
      },
      // Older saves predate backupMeta and the reference attachment; fill both
      // in on load so existing users get them without losing anything.
      merge: (persisted, current) => ({
        ...current,
        ...persisted,
        backupMeta: { ...current.backupMeta, ...(persisted?.backupMeta || {}) },
        coachMarks: { ...current.coachMarks, ...(persisted?.coachMarks || {}) },
        restock: { ...current.restock, ...(persisted?.restock || {}) },
        bodyRefs: { ...current.bodyRefs, ...(persisted?.bodyRefs || {}) },
        bodyProfile: { ...current.bodyProfile, ...(persisted?.bodyProfile || {}) },
        tapeSettings: { ...current.tapeSettings, ...(persisted?.tapeSettings || {}) },
        heartSettings: { ...current.heartSettings, ...(persisted?.heartSettings || {}) },
        weatherSettings: { ...current.weatherSettings, ...(persisted?.weatherSettings || {}) },
        // saves written before v19 have neither key
        supplements: persisted?.supplements || current.supplements,
        supplementLogs: persisted?.supplementLogs || current.supplementLogs,
        skips: persisted?.skips || current.skips,
        finishedVials: persisted?.finishedVials || current.finishedVials,
        sharedDraws: persisted?.sharedDraws || current.sharedDraws,
        stockAdjustments: persisted?.stockAdjustments || current.stockAdjustments,
        stockMigration: persisted?.stockMigration ?? current.stockMigration,
        doseEvents: persisted?.doseEvents || current.doseEvents,
        pushes: persisted?.pushes || current.pushes,
        pauses: persisted?.pauses || current.pauses,
        reactionSettings: { ...current.reactionSettings, ...(persisted?.reactionSettings || {}) },
        injectionRecords: persisted?.injectionRecords || current.injectionRecords,
        reactions: persisted?.reactions || current.reactions,
        safetyFlags: persisted?.safetyFlags || current.safetyFlags,
        // an empty inventory is a real state (everything deleted), so these take
        // the saved value whenever there is one, not only when it is non-empty
        gearItems: persisted?.gearItems || current.gearItems,
        gearSwaps: persisted?.gearSwaps || current.gearSwaps,
        gearOptions: persisted?.gearOptions || current.gearOptions,
        siteMap: {
          ...current.siteMap,
          ...(persisted?.siteMap || {}),
          pinOverrides: { ...(persisted?.siteMap?.pinOverrides || {}) },
        },
        bloods: { ...current.bloods, ...(persisted?.bloods || {}) },
        runs: { ...current.runs, ...(persisted?.runs || {}) },
        // merged rather than replaced, so a setting added in a later release
        // arrives with its default instead of being undefined on every existing
        // save — fx_usd_to_aud is the first one this actually matters for
        settings: { ...current.settings, ...(persisted?.settings || {}) },
        healthSettings: { ...current.healthSettings, ...(persisted?.healthSettings || {}) },
        saunaSettings: { ...current.saunaSettings, ...(persisted?.saunaSettings || {}) },
        notificationSettings: { ...current.notificationSettings, ...(persisted?.notificationSettings || {}) },
        watchSettings: { ...current.watchSettings, ...(persisted?.watchSettings || {}) },
        securitySettings: { ...current.securitySettings, ...(persisted?.securitySettings || {}) },
        nativeState: { ...current.nativeState, ...(persisted?.nativeState || {}) },
        chartSources: { ...(persisted?.chartSources || {}) },
        checkins: persisted?.checkins || current.checkins,
        habits: persisted?.habits || current.habits,
        habitLogs: persisted?.habitLogs || current.habitLogs,
        asNeededItems: persisted?.asNeededItems || current.asNeededItems,
        asNeededLogs: persisted?.asNeededLogs || current.asNeededLogs,
        eveningDetails: persisted?.eveningDetails || current.eveningDetails,
        morningChecks: persisted?.morningChecks || current.morningChecks,
        sleepSettings: { ...current.sleepSettings, ...(persisted?.sleepSettings || {}) },
        nightExtras: persisted?.nightExtras || current.nightExtras,
        lateUse: persisted?.lateUse || current.lateUse,
        apneaOverrides: persisted?.apneaOverrides || current.apneaOverrides,
      }),
      onRehydrateStorage: () => (state) => {
        state?.enrichLibraryFromReference?.()
        state?.applyCycleRestarts?.()
        // the audit trail keeps 30 days
        if (state?.undoAudit?.length) useStore.setState({ undoAudit: pruneAudit(state.undoAudit) })
      },
    }
  )
)

export default useStore
