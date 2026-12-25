// Set up Vector Local away from Settings: from Getting started, Connect a model and the first screen. The steps are the
// ones Settings opens (local-setup.tsx). There the page underneath says what Vector Local covers and
// what still waits; here the setup says it, and ends on "Vector Local is on".
import type { LocalStatus } from "@vectordevai/sdk/v2/client"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, onCleanup, Show, type Accessor } from "solid-js"
import type { ServerSDK } from "@/context/server-sdk"
import { WEB_ACCESS } from "@/features/local/local-model"
import { useLocalStatus } from "@/features/local/use-local"
import { useFrameContext } from "../../frame/frame-context"
import type { OverlayProps } from "../../registry/overlays"
import { curly } from "../curly"
import { LoosenDialog, useLoosening } from "./local-dialogs"
import { LocalSetup } from "./local-setup"
import "./local.css"

/** `sdk`: the server it is for, when that need not be the one selected in the app. */
export type LocalSetupProps = { sdk?: Accessor<ServerSDK> }

export default function LocalSetupAlone(props: OverlayProps<LocalSetupProps>) {
  const dialog = useDialog()
  const loosening = useLoosening()
  const reader = useLocalStatus({ sdk: props.sdk })
  const [done, setDone] = createSignal<LocalStatus>()
  dialog.hold(props.close)
  // The setup and its last page are two dialogs, so neither knows where the focus was before both.
  const before = document.activeElement
  onCleanup(() =>
    setTimeout(() => {
      if (document.activeElement !== document.body) return
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }),
  )
  return (
    <>
      <Show
        when={done()}
        fallback={
          <LocalSetup
            alone
            reader={reader}
            confirm={loosening.confirm}
            onDone={setDone}
            onClose={() => !done() && props.close()}
          />
        }
      >
        {(status) => <Finished status={status()} onClose={props.close} />}
      </Show>
      {/* Last, so the question is over the dialog whose button asked it. */}
      <LoosenDialog loosening={loosening} />
    </>
  )
}

function Finished(props: { status: LocalStatus; onClose: () => void }) {
  const ctx = useFrameContext()
  const title = ctx.t("vxs.settings.local.setup.done")
  const servers = () => props.status.policy.endpoints.length
  return (
    <VxsDialog
      open
      width={480}
      class="vxs-local-dialog vxs-local-done"
      onOpenChange={(open: boolean) => !open && props.onClose()}
    >
      <VxsDialogHeader
        title={title}
        closeLabel={ctx.t("vxs.settings.local.close", { title })}
        closeTitle={ctx.t("vxs.settings.local.close.title")}
      />
      <VxsDialogBody>
        <p>
          {ctx.t(servers() === 1 ? "vxs.settings.local.setup.done.one" : "vxs.settings.local.setup.done.many", {
            count: servers(),
            web: WEB_ACCESS.find((item) => item.id === props.status.policy.web)?.label ?? props.status.policy.web,
          })}
        </p>
        <Show when={props.status.held}>
          {(held) => (
            <p data-part="warning">
              {ctx.t("vxs.settings.local.setup.done.held", { changes: curly(held().changes.join(", ")) })}
            </p>
          )}
        </Show>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="primary" data-vxs-focus onClick={() => props.onClose()}>
          {ctx.t("vxs.settings.local.setup.done.close")}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
