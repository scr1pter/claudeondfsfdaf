// The top of the expanded sidebar (FRAME 3.1-3.4): the chrome row, the six verbs with the More menu, the Live strip.
import { ChromeRow } from "./chrome-row"
import { LiveStrip } from "./live-strip"
import { Verbs } from "./verbs"

export function SidebarTop() {
  return (
    <>
      <ChromeRow />
      <Verbs />
      <LiveStrip />
    </>
  )
}
