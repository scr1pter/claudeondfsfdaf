// The signed-in account's Codium status for a page that only asks whether something is in the plan. The desktop reads
// it; no amount and no token is in it.
import { createResource, onCleanup } from "solid-js"
import { usePlatform } from "@/context/platform"
import { onCodiumChange } from "@/vector-account"

export function usePlanStatus() {
  const platform = usePlatform()
  const [status, { refetch }] = createResource(
    () => platform.vectorAccount?.codium,
    (read) => read().catch(() => undefined),
  )
  const account = platform.vectorAccount
  if (account?.codium) {
    onCleanup(account.onChange(() => void refetch()))
    onCleanup(onCodiumChange(() => void refetch()))
  }
  // `latest` suspends the whole page until the first answer, so it is read only once there is one.
  return () => (status.state === "ready" || status.state === "refreshing" ? status.latest : undefined)
}
