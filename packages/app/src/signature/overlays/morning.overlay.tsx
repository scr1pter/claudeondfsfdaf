// Done by Morning's form (U32; Codium board, view=morning): openDoor("morning", { computer, prompt }).
import { lazy, Suspense, type ComponentProps } from "solid-js"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { useOpener } from "../screens/codium/opener"

const Form = lazy(() => import("../screens/codium/morning-form"))

function Morning(props: OverlayProps<Omit<ComponentProps<typeof Form>, "close">>) {
  useOpener()
  return (
    <Suspense>
      <Form {...props} />
    </Suspense>
  )
}

export default defineOverlay({ id: "morning", component: Morning })
