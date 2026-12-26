// The Vercel and Supabase accounts an earlier version connected. Vector has no page to connect one any more: they are
// read to list them on Connected tools, where they can be disconnected, and to show that screen in the More menu.
import { createSignal } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import type { AccountSource } from "../screens/connections/connections-model"

/** What the desktop answers about them: nothing to connect one with. */
type AccountsApi = {
  saved: () => Promise<Pick<AccountSource, "provider" | "account">[]>
  disconnect: (provider: AccountSource["provider"]) => Promise<{ revoked: boolean; missing?: boolean }>
}

const UNREAD: readonly AccountSource[] = [
  { provider: "vercel", unread: true },
  { provider: "supabase", unread: true },
]

// The accounts an earlier version connected. The desktop keeps them for the whole computer, so they are kept here
// outside the page: one that is being disconnected still says so when the page is opened again.
const [accounts, setAccounts] = createSignal<readonly AccountSource[]>([])
const [leaving, setLeaving] = createSignal<readonly AccountSource["provider"][]>([])
const accountReads = { last: 0 }

export function useSavedAccounts() {
  const api = (window as unknown as { api?: { cloud?: { connections: AccountsApi } } }).api?.cloud?.connections
  const read = () => {
    const mine = ++accountReads.last
    void api
      ?.saved()
      // Never nothing: an account that cannot be seen could still be there.
      .catch(() => UNREAD)
      .then((next) => mine === accountReads.last && setAccounts(next))
  }
  read()
  // Another window can have disconnected one.
  makeEventListener(window, "focus", read)
  return {
    accounts: () => accounts().map((item) => ({ ...item, leaving: leaving().includes(item.provider) })),
    again: read,
    /** Disconnects one. Its row stays until `drop`, so that the page can see to the focus. */
    disconnect: async (provider: AccountSource["provider"]) => {
      if (!api) return
      const done = () => setLeaving((before) => before.filter((item) => item !== provider))
      setLeaving((before) => [...before, provider])
      const answer = await api.disconnect(provider).catch((error) => {
        done()
        throw error
      })
      const rest = (await api.saved().catch(() => undefined)) ?? accounts().filter((item) => item.provider !== provider)
      const drop = () => {
        // What was asked before the account left could still name it.
        accountReads.last++
        setAccounts(rest)
        done()
      }
      return { ...answer, drop }
    },
  }
}
