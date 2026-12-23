// What the Subagents page and the Vectorscope page share (U42A, U42B): who may change the engine's settings, and the
// question before a save stops running work. Both are today's Settings → Agents wiring (settings-v2/subagents.tsx),
// which lives inside that component, over its own models (subagent-switches, subagent-limits, vectorscope-model).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import type { Config } from "@vectordevai/sdk/v2/client"
import { createSignal } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { createOwnerCheck, useCurrentWork } from "@/components/settings-v2/agent-work"
import { nothingRunning, stopWorkDescription, type RunningWork } from "@/components/settings-v2/subagent-switches"
import { vectorScopeOwner } from "@/components/settings-v2/vectorscope-model"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"

/** Who may change the engine's settings, read without suspending the page while the answer is on its way. */
export function useServerOwner() {
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const check = createOwnerCheck()
  const value = () => (check.state === "ready" || check.state === "refreshing" ? check.latest : undefined)
  return {
    capabilities: () => serverSync().capabilities(),
    owner: () => value()?.owner,
    /** Proved owner of the server in use, which the Vectorscope settings ask for. */
    scopeOwner: () => vectorScopeOwner(value(), serverSDK(), check.loading),
  }
}

/** Every save reloads the engine, so Vector asks first when something is working. */
export function useReloadConfirm() {
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const ctx = useFrameContext()
  const [asking, setAsking] = createSignal<{ title: string; button: string; work: RunningWork; apply: () => void }>()
  const currentWork = useCurrentWork()
  return {
    ask(title: string, button: string, apply: () => void) {
      void currentWork().then((work) => {
        if (nothingRunning(work)) return apply()
        setAsking({ title, button, work, apply })
      })
    },
    save: (patch: Config) =>
      serverSync()
        .updateConfig(patch)
        .then(
          () => true,
          (error: unknown) => {
            showToast({
              variant: "error",
              title: ctx.t("vxs.settings.subagents.saveFailed"),
              description: formatServerError(error, language.t),
            })
            return false
          },
        ),
    Dialog: () => (
      <VxsDialog width={440} open={!!asking()} onOpenChange={(open) => !open && setAsking(undefined)}>
        <VxsDialogHeader
          title={asking()?.title}
          description={asking() ? stopWorkDescription(asking()!.work) : undefined}
          closeLabel={ctx.t("vxs.settings.subagents.cancel")}
        />
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={() => setAsking(undefined)}>
            {ctx.t("vxs.settings.subagents.cancel")}
          </VxsButton>
          <VxsButton
            kind="primary"
            onClick={() => {
              const current = asking()
              setAsking(undefined)
              current?.apply()
            }}
          >
            {asking()?.button}
          </VxsButton>
        </VxsDialogFooter>
      </VxsDialog>
    ),
  }
}
