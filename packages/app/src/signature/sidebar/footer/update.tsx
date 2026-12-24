// A downloaded update, for every form of the sidebar: Update in its foot, an icon on the rail (rail.tsx) and a dot on
// Show sidebar while it is hidden (frame/hidden-chrome.tsx). The frame holds it once around them, so it is announced
// once, and the question before a restart outlives a change of the sidebar.
import { createContext, type ParentProps, Show, useContext } from "solid-js"
import { createUpdateRestart } from "@/components/updater-action"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { RestartDialog } from "../../screens/dialogs/restart-dialog"

function createSidebarUpdate() {
  const ctx = useFrameContext()
  const pending = () => {
    const update = ctx.bridge.update.pending() ?? signatureSample().update
    return update ? { version: update.version, installing: update.installing === true } : undefined
  }
  const restart = createUpdateRestart({
    update: pending,
    install: () => ctx.bridge.update.install(),
    runningAgents: () => ctx.bridge.update.runningAgents(),
  })
  return {
    pending,
    restart,
    /** What a press does, or what goes on. */
    tip: () =>
      ctx.t(pending()?.installing ? "vxs.sidebar.update.installingTip" : "vxs.sidebar.update.tip", {
        version: pending()?.version ?? "",
      }),
    /** Restarts at once, or asks first while agents work. Does nothing while it installs. */
    start: () => void restart.start(),
  }
}

const Context = createContext<ReturnType<typeof createSidebarUpdate>>()

export function useSidebarUpdate() {
  const update = useContext(Context)
  if (!update) throw new Error("useSidebarUpdate must be used within SidebarUpdate")
  return update
}

export function SidebarUpdate(props: ParentProps) {
  const ctx = useFrameContext()
  const update = createSidebarUpdate()
  return (
    <Context.Provider value={update}>
      {props.children}
      <span data-vxs-part="update-status" role="status" aria-live="polite">
        {update.restart.announcement()}
      </span>
      <Show when={update.restart.confirming()}>
        <RestartDialog
          version={update.pending()?.version ?? ""}
          stopping={update.restart.stopping()}
          onClose={() => update.restart.setConfirming(false)}
          onRestart={() => {
            update.restart.setConfirming(false)
            ctx.bridge.update.install()
          }}
        />
      </Show>
    </Context.Provider>
  )
}
