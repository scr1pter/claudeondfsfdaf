// Which Settings pages this account, this computer and this engine have, by the same rules as today's Settings
// (settings-v2/dialog-settings-v2.tsx). Run by the settings feed (feeds/settings.feed.ts); read through facts.ts.
import { createEffect, createSignal } from "solid-js"
import { useEverywhereTab } from "@/components/settings-v2/everywhere"
import { usePlatform } from "@/context/platform"
import { useOptionalServerSync } from "@/context/server-sync"
import { spendLimitsApi } from "@/features/economics/spend-limits-api"
import { createSettingsPlan } from "./plan"

export function useSettingsAvailable() {
  const platform = usePlatform()
  const serverSync = useOptionalServerSync()
  const { plan, refresh } = createSettingsPlan(platform)
  const read = useEverywhereTab(() => plan.everywhere, true)
  // Read in an effect: it waits for the computer's preferences on every change, which would blank the whole Settings
  // place if the navigation read it directly.
  const [everywhere, setEverywhere] = createSignal(false)
  createEffect(() => setEverywhere(read()))

  const available = (page: string) => {
    if (page === "everywhere") return everywhere()
    if (page === "roadmap" || page === "remote" || page === "production") return plan[page]
    if (page === "spend") return !!spendLimitsApi()
    if (page === "account") return !!platform.vectorAccount
    // The engine says whether it has zero data retention (its capability flag); there is no page without a server.
    if (page === "zdr") return serverSync !== undefined && serverSync().capabilities().zeroDataRetention
    if (page === "hands") return !!platform.computer
    return true
  }
  return { available, refresh }
}
