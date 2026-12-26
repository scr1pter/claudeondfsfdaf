import { stopSignal } from "@/utils/stop-signal"
import { usePermission } from "./permission"
import { useSDK } from "./sdk"
import { useSync } from "./sync"

/**
 * For a button that starts or continues a run without the message box: tells the engine the mode that box shows, as a
 * message does before it is sent. A conversation nobody sent to from the box has no mode yet, and nothing would ask in
 * it. False when the engine did not take the mode, and the person was told why, or when they stopped the conversation
 * meanwhile: nothing may be started then.
 */
export function useSettleMode() {
  const permission = usePermission()
  const sdk = useSDK()
  const sync = useSync()
  // A helper goes by the conversation above it, which is the one with the message box.
  const top = (sessionID: string, seen: readonly string[] = []): string => {
    const parent = sync().session.get(sessionID)?.parentID
    return parent && !seen.includes(parent) ? top(parent, [...seen, sessionID]) : sessionID
  }
  return async (sessionID: string) => {
    const id = top(sessionID)
    const stop = stopSignal(sessionID)
    const taken = await permission.settle(id, sync().session.get(id)?.directory ?? sdk().directory, sdk().client)
    return taken && !stop.aborted
  }
}
