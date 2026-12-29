import { useLogSheet } from '../../lib/nav'
import LogAnythingSheet from './LogAnythingSheet'
import { RestartSheet, PauseSheet } from './RestingSheets'
import BlendBuilder from './BlendBuilder'

/** The log sheets, mounted once at the app's root and opened from anywhere. */
export default function LogHost() {
  const open = useLogSheet((s) => s.open)
  const restartId = useLogSheet((s) => s.restartId)
  const pauseId = useLogSheet((s) => s.pauseId)
  const blendId = useLogSheet((s) => s.blendId)
  return (
    <>
      {open && <LogAnythingSheet />}
      {restartId && <RestartSheet key={restartId} />}
      {pauseId && <PauseSheet key={pauseId} />}
      {blendId && <BlendBuilder key={blendId} />}
    </>
  )
}
