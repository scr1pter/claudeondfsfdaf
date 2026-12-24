// Pick an element of the page for the message being written, and see and send the page's errors (board Browser C). The
// tools are today's (features/preview-inspect); this gives them their place in the panel's second row. The rest of the
// board, the device sizes and the console and network drawers, is not built.
import { lazy, Suspense } from "solid-js"
import { previewInspectApi } from "@/features/preview-inspect/preview-inspect-model"
import type { BrowserController } from "./controller"
import { PickGlyph } from "./glyphs"

const PreviewInspect = lazy(() => import("@/features/preview-inspect/preview-inspect"))

/** Only the desktop app has them, and an older one may not. */
export const inspectAvailable = () => !!previewInspectApi()

export function BrowserInspectTools(props: { browser: BrowserController; directory?: string; tools?: HTMLElement }) {
  return (
    <Suspense>
      <PreviewInspect
        contextId={props.browser.contextId}
        directory={props.directory}
        url={props.browser.blank() ? "" : (props.browser.front()?.url ?? "")}
        tools={props.tools}
        icon={PickGlyph}
        chat={props.browser.otherChat}
      />
    </Suspense>
  )
}
