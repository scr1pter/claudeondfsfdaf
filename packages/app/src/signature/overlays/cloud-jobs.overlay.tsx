// Done by Morning's jobs and reports (U32; Codium board, view=jobs): openDoor("cloud-jobs", { computer }).
import { lazy, Suspense, type ComponentProps } from "solid-js"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { useOpener } from "../screens/codium/opener"

const Jobs = lazy(() => import("../screens/codium/jobs"))

function CloudJobs(props: OverlayProps<Omit<ComponentProps<typeof Jobs>, "close">>) {
  useOpener()
  return (
    <Suspense>
      <Jobs {...props} />
    </Suspense>
  )
}

export default defineOverlay({ id: "cloud-jobs", component: CloudJobs })
