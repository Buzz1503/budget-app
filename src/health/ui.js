// The Health screens, reachable only where Health can exist.
//
// HEALTH_BUILD folds to `false` in the GitHub Pages build, so every lazy import
// below is dead code there and none of the Health screens (or their libraries)
// ship to the web. The native build and the dev demo get them as lazy chunks.
import { lazy } from 'react'

export const HEALTH_BUILD = __NATIVE__ || (import.meta.env.DEV && import.meta.env.VITE_DEMO_HEALTH === '1')

const none = () => null

export const HealthBoot = HEALTH_BUILD ? lazy(() => import('../components/health/HealthBoot')) : none
export const HealthSettings = HEALTH_BUILD ? lazy(() => import('../components/health/HealthSettings')) : none
export const HomeHealthCard = HEALTH_BUILD ? lazy(() => import('../components/health/HomeHealthCard')) : none
/** Today's thin readiness row (the elite pass); the full card above is kept for any older caller. */
export const ReadinessLine = HEALTH_BUILD ? lazy(() => import('../components/health/ReadinessLine')) : none
export const BodyHealthView = HEALTH_BUILD ? lazy(() => import('../components/health/BodyHealthView')) : none
// Readiness in detail (was Body › Recovery): opened from the Today card
export const ReadinessView = BodyHealthView
export const HeartView = HEALTH_BUILD ? lazy(() => import('../components/health/HeartView')) : none
export const SleepLabView = HEALTH_BUILD ? lazy(() => import('../components/health/SleepLabView')) : none
export const CompoundInsights = HEALTH_BUILD ? lazy(() => import('../components/health/CompoundInsights')) : none
export const SaunaInsights = HEALTH_BUILD ? lazy(() => import('../components/sauna/SaunaInsights')) : none
export const MeasurementsHealth = HEALTH_BUILD ? lazy(() => import('../components/health/MeasurementsHealth')) : none
export const DayHealth = HEALTH_BUILD ? lazy(() => import('../components/health/DayHealth')) : none
export const CompoundHealth = HEALTH_BUILD ? lazy(() => import('../components/health/CompoundHealth')) : none
export const MarkerHealthOverlay = HEALTH_BUILD ? lazy(() => import('../components/health/MarkerHealthOverlay')) : none
export const EffectsView = HEALTH_BUILD ? lazy(() => import('../components/health/EffectsView')) : none
export const SleepTab = HEALTH_BUILD ? lazy(() => import('../components/health/SleepTab')) : none
export const SaunaHealthProvider = HEALTH_BUILD ? lazy(() => import('../components/health/SaunaHealthProvider')) : none
export const SaunaWatchCards = HEALTH_BUILD ? lazy(() => import('../components/health/SaunaWatchCards')) : none
export const SleepReportButtons = HEALTH_BUILD ? lazy(() => import('../components/health/SleepReport')) : none

/** Pull to refresh on Today: sync Apple Health now. Nothing at all on the web. */
export const syncHealthNow = HEALTH_BUILD
  ? async ({ sleepPriority, sleepSource } = {}) => {
    const { useHealth } = await import('./state')
    await useHealth.getState().sync({ priority: sleepPriority, sleepSource: sleepSource ?? null })
  }
  : async () => {}
