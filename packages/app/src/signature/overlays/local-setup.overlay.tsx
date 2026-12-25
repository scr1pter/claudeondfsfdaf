// Set up Vector Local away from Settings: settings/pages/local-setup-alone.tsx. Loaded when it is first opened.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { lazy, Suspense } from "solid-js"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import type { LocalSetupProps } from "../settings/pages/local-setup-alone"

const Setup = lazy(() => import("../settings/pages/local-setup-alone"))

export default defineOverlay({
  id: "local-setup",
  component: (props: OverlayProps<LocalSetupProps>) => {
    // From the first moment, not once it is loaded: a question that waits for the screen would come up in between.
    useDialog().hold(props.close)
    return (
      <Suspense>
        <Setup {...props} />
      </Suspense>
    )
  },
})
