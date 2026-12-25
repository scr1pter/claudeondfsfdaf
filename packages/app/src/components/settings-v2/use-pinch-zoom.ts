import { createResource } from "solid-js"
import { usePlatform } from "@/context/platform"

// The desktop's pinch-to-zoom choice, shared with the Signature page. Off by default (windows.ts).
// Apart from the page, so that the Signature page, which is loaded at start, does not bring today's settings-v2.css with
// it: loaded that early it came before the shared controls' styles, and today's Settings lost rules to them.
export function createPinchZoom() {
  const platform = usePlatform()
  const [enabled, { mutate }] = createResource(
    () => Promise.resolve(platform.getPinchZoomEnabled?.() ?? false).catch(() => false),
    { initialValue: false },
  )
  const set = (checked: boolean) => {
    mutate(checked)
    void Promise.resolve(platform.setPinchZoomEnabled?.(checked)).catch(() => mutate(!checked))
  }
  return { enabled: () => enabled.latest, set }
}
