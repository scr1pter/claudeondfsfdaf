import type { AssistantMessage, Message } from "@vectordevai/sdk/v2"
import { type Accessor, createMemo, createResource } from "solid-js"
import { getSessionContext } from "../util/session-context"
import { useSDK } from "./sdk"
import { useSync } from "./sync"

/**
 * What the session's context holds, with the engine's own reading in place of the one worked out from the messages, so
 * it is also right after an undo or a compaction and agrees with the app's Context tab. An engine without the route
 * leaves the messages' reading as it was.
 */
export function useSessionContext(sessionID: Accessor<string | undefined>, messages: Accessor<readonly Message[]>) {
  const sync = useSync()
  const sdk = useSDK()
  const spoken = createMemo(() => getSessionContext(messages()))
  // The engine is asked again when a step reports its usage, a compaction ends, or messages are undone or brought back.
  const revision = createMemo(() => {
    const id = sessionID()
    const last = spoken()
    if (!id || !last || !sync.data.capabilities.sessionContext) return
    const revert = sync.session.get(id)?.revert
    return JSON.stringify([id, last.message.id, last.tokens, last.message.finish, revert?.messageID, revert?.partID])
  })
  const [measured] = createResource(revision, (key) => {
    const id: string = JSON.parse(key)[0]
    return sdk.client.session.context({ sessionID: id }).then(
      (result) => (result.data ? { sessionID: id, info: result.data } : undefined),
      () => undefined,
    )
  })
  return createMemo(() => {
    const last = spoken()
    const latest = measured.latest
    if (!last || !latest || latest.sessionID !== sessionID() || !sync.data.capabilities.sessionContext)
      return last && { ...last, window: undefined }
    const described = latest.info.last?.messageID
    return {
      message:
        messages().findLast(
          (message): message is AssistantMessage => message.role === "assistant" && message.id === described,
        ) ?? last.message,
      tokens: latest.info.tokens,
      window: latest.info.window,
    }
  })
}
