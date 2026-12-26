// Which Settings pages, and parts of them, this account, this computer and this engine have, by the same rules as
// today's Settings (settings-v2/dialog-settings-v2.tsx) and as the pages draw them. Run by the settings feed
// (feeds/settings.feed.ts); read through facts.ts.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createEffect, createSignal } from "solid-js"
import { useEverywhereTab } from "@/components/settings-v2/everywhere"
import { useGlobal } from "@/context/global"
import { usePlatform } from "@/context/platform"
import { useOptionalServerSync } from "@/context/server-sync"
import { spendLimitsApi } from "@/features/economics/spend-limits-api"
import { createSettingsPlan } from "./plan"
import { useOtherServer } from "./server-scope"

export function useSettingsAvailable() {
  const platform = usePlatform()
  const global = useGlobal()
  const serverSync = useOptionalServerSync()
  const other = useOtherServer()
  const { plan, refresh } = createSettingsPlan(platform)
  const read = useEverywhereTab(() => plan.everywhere, true)
  // Read in an effect: it waits for the computer's preferences on every change, which would blank the whole Settings
  // place if the navigation read it directly.
  const [everywhere, setEverywhere] = createSignal(false)
  createEffect(() => setEverywhere(read()))

  /** The engine the pages read: the one of the task Settings opens from, which can be another one than the window's. */
  const engine = () => {
    const connection = other()
    return connection ? global.ensureServerCtx(connection).sync : serverSync?.()
  }
  // The review settings are staged: the engine's owner turns them on in the settings file.
  const reviews = () => engine()?.globalConfig()?.experimental?.vectorscope === true

  const available = (page: string) => {
    if (page === "everywhere") return everywhere()
    if (page === "roadmap" || page === "remote" || page === "production") return plan[page]
    if (page === "spend") return !!spendLimitsApi()
    if (page === "account") return !!platform.vectorAccount
    // The engine says whether it has zero data retention (its capability flag); there is no page without a server.
    if (page === "zdr") return engine()?.capabilities().zeroDataRetention === true
    if (page === "hands") return !!platform.computer
    if (page === "reviewSettings") return reviews() && engine()?.capabilities().vectorscopeSettings === true
    if (page === "reviewMemory") return reviews() && engine()?.capabilities().vectorscopeReviewMemoryControls === true
    if (page === "connectedTools") return engine()?.capabilities().connections === true
    if (page === "codiumModels") return engine()?.data.provider.connected.includes(ModelPlanStatus.PROVIDER_ID) === true
    if (page === "phoneAlerts") return plan.alerts
    if (page === "githubAgents") return plan.agents
    return true
  }
  return { available, refresh }
}
