// Done by Morning's jobs and reports (U32; Codium board, view=jobs): openDoor("cloud-jobs", { computer }), or without a
// computer from where there is no conversation, such as Live. No report can then be returned to one.
import { lazy, Show, Suspense } from "solid-js"
import { SDKProvider } from "@/context/sdk"
import { useHostedComputer, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { useModal } from "../screens/codium/modal"
import { useSettingsRepository } from "../settings/page-data"

const Jobs = lazy(() => import("../screens/codium/jobs"))

function CloudJobs(props: OverlayProps<{ computer?: HostedComputer }>) {
  useModal(() => props.close())
  const directory = useSettingsRepository()
  return (
    <Suspense>
      <Show
        when={props.computer}
        fallback={
          <SDKProvider directory={() => directory() ?? ""}>
            <OwnJobs close={() => props.close()} />
          </SDKProvider>
        }
      >
        {(computer) => <Jobs computer={computer()} close={() => props.close()} />}
      </Show>
    </Suspense>
  )
}

function OwnJobs(props: { close: () => void }) {
  return <Jobs computer={useHostedComputer(() => undefined)} close={() => props.close()} />
}

export default defineOverlay({ id: "cloud-jobs", component: CloudJobs })
