// Which plan pages this account has: Roadmap vote, Remote, Production and Vector everywhere, and the parts phone alerts
// and GitHub agents. vectordev.ai still decides every action; this only says whether they show.
import { createSignal, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { everywhereOffered } from "@/components/settings-v2/everywhere-model"
import { phoneAlertsOffered } from "@/components/settings-v2/notifications-model"
import { remoteTab } from "@/components/settings-v2/remote-model"
import { roadmapTab } from "@/components/settings-v2/roadmap-model"
import type { Platform } from "@/context/platform"
import { opsTab } from "@/features/cloud/ops/ops-model"
import { newestRead, onCodiumChange } from "@/vector-account"

const NONE = { roadmap: false, remote: false, production: false, everywhere: false, alerts: false, agents: false }

/**
 * Reads the plan at once, after signing in, out or as someone else, and with `refresh`. A read that fails (offline) says
 * nothing about the plan: the same person keeps the pages they had.
 */
export function createSettingsPlan(platform: Pick<Platform, "vectorAccount" | "remote" | "ops">) {
  const account = platform.vectorAccount
  const [plan, setPlan] = createStore({ ...NONE })
  const [person, setPerson] = createSignal<{ email?: string; authenticated: boolean }>({ authenticated: false })
  const newestPlan = newestRead()

  const read = async () => {
    const newest = newestPlan()
    const signedIn = person().authenticated
    const local = await platform.remote?.status().catch(() => undefined)
    const status = signedIn ? await account?.codium?.().catch(() => undefined) : undefined
    if (!newest()) return
    // An expired sign-in answers with an error too, but it does say something: no plan.
    if (signedIn && (!status || (status.signedIn && status.error))) {
      if (platform.remote && remoteTab(undefined, local)) setPlan("remote", true)
      return
    }
    setPlan({
      roadmap: Boolean(account?.roadmap) && roadmapTab(status),
      remote: Boolean(platform.remote) && remoteTab(status, local),
      production: Boolean(platform.ops) && opsTab(status),
      everywhere: Boolean(platform.remote) && everywhereOffered(status),
      alerts: phoneAlertsOffered(status),
      agents: status?.listed?.includes("github-agents") === true,
    })
  }
  /** Whether this is someone else than before. */
  const changed = (next: { email?: string; authenticated: boolean }) => {
    if (next.email === person().email && next.authenticated === person().authenticated) return false
    setPerson({ email: next.email, authenticated: next.authenticated })
    // The pages of whoever was signed in before are not this person's.
    setPlan({ ...NONE })
    return true
  }
  const refresh = async () => {
    const next = await account?.status().catch(() => undefined)
    if (next) changed(next)
    await read()
  }

  // Pairing or turning Remote on shows its row even before the plan is read again.
  if (platform.remote)
    onCleanup(
      platform.remote.onChange((next) => {
        if (remoteTab(undefined, next)) setPlan("remote", true)
      }),
    )
  if (account) onCleanup(account.onChange((next) => changed(next) && void read()))
  onCleanup(onCodiumChange(() => void read()))
  void refresh()

  return { plan, refresh }
}
