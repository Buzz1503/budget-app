# Pepito+
React 18 + Vite PWA (GitHub Pages) and the same code wrapped by Capacitor 8 as an iOS app (bundle id com.buzz.pepito).
State is one persisted Zustand store, `src/store/useStore.js`; pure logic lives in `src/lib`, `src/health`, `src/body`, `src/sauna`, `src/sleep`.
## Commands
- `npm test` (vitest once, never watch) · `npm run typecheck` · `npm run lint` · `npm run e2e` (background dev server on :5174)
- `npm run build:web` (Pages, base /budget-app/, SW) · `npm run build:native` (`dist-native`) · `npm run cap:sync` (+ `cap sync ios`)
- Health demo: `VITE_DEMO_HEALTH=1 npx vite --port 5175` in the background, then `e2e/_health-demo.mjs` (`CHROMIUM_PATH=/opt/pw-browsers/chromium`).
## Rules
- Never commit `/dev-assets`, body photos, `test-fixtures/private/` or a DEVELOPMENT_TEAM. Never run a dev server in the foreground.
- Plain, calm wording. No medical advice, diagnosis or causal claims. No em dashes in UI copy (comma, colon or full stop).
- Never delete stored user data: a removed feature stops collecting and loses its UI, its rows stay in the store and the backup.
- Nothing with health values goes to the network or the console. No heat or temperature warnings anywhere (a test scans).
- Design: dark only, Inter, tabular numbers, spacing 4/8/12/16/20/24/32/40/56, radii 10/14/20/pill, colour only where it carries
  meaning, no coloured icon tiles. Easy to read: `components/ui/Glance.jsx` + `src/lib/glance.ts` (AnswerLine, StatRow, DeltaChip by
  `betterOf`, StatusDot, InfoButton, ProgressRow), three text levels; every chart passes `src/body/chartGlance.ts`.
- Tabs (`src/lib/nav.js`: one home each, 2 taps max, routes via `openDestination`): Today (readiness line, progress, due, rows, + menu),
  Sleep (Last night, Heart, Trends), Body (Composition, Measurements, Photos), Insights (Compounds, Sleep Lab, Sauna), More. Lazy screens.
- Feel (`components/ui/Interact.jsx`, pure `src/lib/interact.js`): `settings.motion` Full/Calm/Off (Reduce Motion caps at Calm),
  `haptic(kind)` via `PepitoHaptics.swift`, SwipeRow, ContextMenu, RollingNumber; every action toasts 6 s with an exact undo (`_snapshotUndo`,
  audited in `undoAudit` 30 days; Watch/widgets `undoDose`). Today logic `src/lib/today.js`; sheets drag down and grow from their card.
- Removed earlier, data kept: Symptoms "how I feel", daily check-in, Supplies (gear), Body › Training; Sleep sounds, Watch movement
  recording and Watch Start sleep (`nightExtras.sounds/restless`, `soundsLog`, `sleepModeLog` stay; `src/sleep/removed.test.js` guards).
## Health (native only)
- `HEALTH_BUILD` (`src/health/ui.js`) is false on the web. Reads Apple Health; the one write is water with a sauna rating (`writeWater`).
  `@capgo/capacitor-health` plus the Swift plugin `plugins/pepito-health`. Screens lazy in `src/components/health`.
- Data: `bridge.ts` → `dayLogic.ts` (nights, days, workouts) → `sync.ts` (full history once, then from last sync −3 days) → Dexie
  `pepito-health` (`cache.ts`, not in the backup). Bump `NIGHTS_SCHEMA` (now 7) to re-read 2 years. Engines `src/health/engine/*`,
  constants in `config.ts`, wired by `model.ts`; `compoundEffects.ts` feeds Body › Effects.
- Body values: always `getLatestMeasurement` / `dailySeries` (`src/body/bodySeries.ts`); "since" deltas via `getStartValue`
  (`startPoint.ts`). Source families (`sources.ts`): Scale, Evolt, DEXA, one line per source, never mixed. Scan fields `scanFields.ts`.
- Charts: `TrendChart.jsx`, maths `src/body/chartPoints.ts`, `BodyChart.jsx`, lanes `Lanes.jsx`; `--series-*` colours only; ranges
  fit the data (14 days min), under 3 points is a list; suspect scale weights are left out until kept (`readingReviews`).
  Imports (`src/body/import`, IO `src/lib/importFiles.js`): Evolt PDFs, Withings zip/CSV/Medical Report, scan JSON; only add.
- Heart (`heart.ts`, `useHeart.js`, `HeartView.jsx`; Sleep › Heart): 5-min night HR, dose periods, 95% CI vs `heartSettings.reference`
  (null = 8 weeks before Retatrutide), `switches`; never word doses as equivalent (test scans).
## Sleep (Apple Health only)
- One source per night (`buildNights`, by source name, never blended); `healthSettings.sleepSource` (null = any Apple Watch) from
  More › Health › Sleep source (`src/sleep/sources.ts`). A missed night uses the next source, `fallback: true` ("Other source"), out of
  baselines and the Sleep Lab. Stages are summed from one resolved timeline (`buildSegments`; `check` keeps the old totals).
- Restless (`src/sleep/restless.ts`): wake-ups 2 min+ (`wakeEvents`, shared with What happened), awake minutes, fragmentation, HR
  spikes (10 bpm over the night's median for 2 min+, time over the line estimated between readings, `spikeRule`).
- Last night (`SleepTab.jsx`, `SleepMain.jsx`, `tabView.ts`): verdict, Wake-ups card (`wakeDetail.ts`, `WakeCard.jsx`; why-I-woke
  `wakeReasons`, asked once at the top), vs your normal, stages, what shaped it, 14 nights, debt, tonight. Detail: night card, vitals.
- Sleep Lab (`src/sleep/analysis`, worker `src/lib/compute`; Insights): good vs bad nights (`goodBad.ts`, BH at 10%), automatic context
  (`autoContext.ts`, Open-Meteo `src/lib/weather.js` position and dates only), outliers (`outliers.ts`; `excludedNights` marks nights
  `excluded`, out of every analysis, never deleted). Apnea "Screen, not a diagnosis", nightmares. Association never cause, n shown.
## Sauna
- `saunaSessions`, `saunaSettings`, `saunaTimer` (backed up); `src/sauna` (`sauna.ts`, `saunaEffects.ts`, `analytics.ts`, `insights.ts`).
  Day D = night D, morning D+1; nothing before the first session. Watch Cool down 5 min after Stop; `SaunaRatingSheet`; no HR → `hrAround`.
## Compounds and stock
- `isDue(compound, date, { pushes, pauses })` (`src/lib/due.js`) is the only answer to "owed on a date"; Home omits pauses.
  Rests are not missed; pushes never land in a rest; stock walks day by day (`runOutWalk.js`); restarts via `restartDose`, `rungOn`.
- Log anything (`logAnything.js`, `components/log`): off-schedule = `extra`; Restart adds `cycleAnchors`; Watch/Siri `logExtra`, `restartCompound`.
- Blends (`src/lib/blends.js`, `BlendBuilder.jsx`): `peptide.blend` (mine/pre, versioned recipe), stock maths on total mg, logs carry `parts`
  (`expandBlendLogs`), batches via `mixBlendBatch`. `onProtocol: false` = stock only, never due. Stocktakes `src/lib/stocktake.js`, undoable.
- One open vial each; left = total less doses since `activatedAt` plus adjustments (`remainingMg`). `vials.js` is the authority (`stockRows`).
  Stock cards (`stock/VialCard.jsx`, `src/lib/stockView.js`): urgency order, one status word (past order-by = Overdue), tap a sealed vial
  (`openSealedVial`), `bumpSealed`, `binAndOpen`; the count is monthly and lists only what may be off (`mayBeOff`).
## Photos and tape
- Photos (`PhotosSection.jsx`, `components/photos`): resized before storing (`src/lib/photoImage.js`, 2000 px, 0.85, 480 px thumb).
  Adjust stores `align` { scale, x, y, rotation } on the photo (`src/lib/photoAlign.ts`), never edits the image; compare and grid draw
  every photo in one 3:4 frame with it. Auto align: Vision body pose via `PepitoCamera` (`src/native/camera.js`), which also gives
  camera access and Settings. Camera and library usage texts are set in `native_targets.rb` (iOS closes the app without them).
- Tape: Body › Measurements (`components/measurements`), logic `src/body/tape.ts`; `logTape` writes only the sites changed and merges
  into a typed entry on the same day; `tapeSettings` (sites, better per site, reminder) is in the backup.
## Native
- `buildSnapshot` (`src/native`) is the only source for widgets, notifications, Siri and the Watch; queued actions apply once by id.
- Swift: `ios/PepitoKit` (PepitoCore, `swift test` in CI; PepitoWidgetUI; PepitoWatchUI), app `ios/App/App/Native`, targets
  `ios/PepitoWidgets`, `ios/PepitoWatch`, `ios/PepitoWatchWidgets`. Add targets and files only with `ruby ios/scripts/native_targets.rb`;
  flags in `ios/native-features.json`. `PepitoSnapshotTests` renders surfaces to `design-snapshots/` (CI commits them).
- Watch: Home is a menu; only a running sauna opens straight to its screen. Sleep tile and complication are read-only (last night's
  score or hours, tap for a summary from `sleep.lastNight`). Backups `autoBackup.js` (14 kept), PDFs `src/lib/pdf`, local error log.
## After every push
After the final push, end the reply with a section titled How to update my phone: (a) the branch zip,
https://github.com/OWNER/REPO/archive/refs/heads/BRANCH.zip with the real values; (b) the pull request link,
https://github.com/OWNER/REPO/compare/BRANCH?expand=1; (c) numbered plain-English steps from downloading or pulling the code to the app
running on my iPhone (any merge, build commands, npx cap sync ios, opening Xcode, choosing my iPhone, Run); (d) anything to do once for
this change (permissions, settings, a Shortcut to delete). For a smart beginner, no unexplained jargon. Owner/repo from
`git remote get-url origin` (Buzz1503/budget-app); per the README: `npm install`, `npm run cap:sync`, `npm run cap:open`, pick the iPhone, Run.
