// The form of a job for the cloud computer: openDoor("morning", { computer, prompt }) for Done by Morning (U32; Codium
// board, view=morning), and with `mode: "now"` for one that starts at once.
import { lazy, Suspense, type ComponentProps } from "solid-js"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { useModal } from "../screens/codium/modal"

const Form = lazy(() => import("../screens/codium/morning-form"))

function Morning(props: OverlayProps<Omit<ComponentProps<typeof Form>, "close">>) {
  useModal(() => props.close())
  return (
    <Suspense>
      <Form {...props} />
    </Suspense>
  )
}

export default defineOverlay({ id: "morning", component: Morning })
