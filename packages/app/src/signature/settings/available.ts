// Which Settings pages this account and this computer have, by the same rules as today's Settings
// (settings-v2/dialog-settings-v2.tsx). Run by the settings feed (feeds/settings.feed.ts); read through facts.ts.
import { createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { useEverywhereTab } from "@/components/settings-v2/everywhere"
import { everywhereOffered } from "@/components/settings-v2/everywhere-model"
import { remoteTab } from "@/components/settings-v2/remote-model"
import { roadmapTab } from "@/components/settings-v2/roadmap-model"
import { usePlatform } from "@/context/platform"
import { useOptionalServerSync } from "@/context/server-sync"
import { opsTab } from "@/features/cloud/ops/ops-model"
import { spendLimitsApi } from "@/features/economics/spend-limits-api"
import { newestRead, onCodiumChange } from "@/vector-account"

/**
 * Whether this account and this computer have a page: Roadmap vote, Remote, Production and Vector everywhere follow
 * the plan (vectordev.ai still decides every action), and four pages need the desktop app.
 */
export function useSettingsAvailable() {
  const platform = usePlatform()
  const serverSync = useOptionalServerSync()
  const [plan, setPlan] = createStore({ roadmap: false, remote: false, production: false, everywhere: false })
  const everywhere = useEverywhereTab(() => plan.everywhere)
  const newestPlan = newestRead()

  const readPlan = async (signedIn: boolean) => {
    const account = platform.vectorAccount
    const newest = newestPlan()
    const local = await platform.remote?.status().catch(() => undefined)
    const status = signedIn ? await account?.codium?.().catch(() => undefined) : undefined
    if (!newest()) return
    setPlan({
      roadmap: Boolean(account?.roadmap) && roadmapTab(status),
      remote: Boolean(platform.remote) && remoteTab(status, local),
      production: Boolean(platform.ops) && opsTab(status),
      everywhere: Boolean(platform.remote) && everywhereOffered(status),
    })
  }

  onMount(() => {
    const account = platform.vectorAccount
    const [person, setPerson] = createSignal<{ email?: string; authenticated: boolean }>({ authenticated: false })
    // Signing in, out or as someone else reads the plan again.
    const follow = (next: { email?: string; authenticated: boolean }) => {
      const same = next.email === person().email && next.authenticated === person().authenticated
      setPerson({ email: next.email, authenticated: next.authenticated })
      if (!same) void readPlan(next.authenticated)
    }
    // Pairing or turning Remote on shows its row even before the plan is read again.
    if (platform.remote)
      onCleanup(
        platform.remote.onChange((next) => {
          if (remoteTab(undefined, next)) setPlan("remote", true)
        }),
      )
    if (account) onCleanup(account.onChange(follow))
    onCleanup(onCodiumChange(() => void readPlan(person().authenticated)))
    void readPlan(false)
    void account
      ?.status()
      .then(follow)
      .catch(() => undefined)
  })

  return (page: string) => {
    if (page === "everywhere") return everywhere()
    if (page === "roadmap" || page === "remote" || page === "production") return plan[page]
    if (page === "spend") return !!spendLimitsApi()
    if (page === "account") return !!platform.vectorAccount
    // The engine says whether it has zero data retention (its capability flag); there is no page without a server.
    if (page === "zdr") return serverSync !== undefined && serverSync().capabilities().zeroDataRetention
    if (page === "hands") return !!platform.computer
    return true
  }
}
