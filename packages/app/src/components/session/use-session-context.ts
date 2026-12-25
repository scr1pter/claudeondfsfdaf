import type { SessionContext } from "@vectordevai/sdk/v2/client"
import { createMemo } from "solid-js"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { useProviders } from "@/hooks/use-providers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { createObservedQuery } from "@/utils/observed-query"
import { contextReading, contextRevision, withKnownWindow } from "./session-context-model"

/**
 * The open session's context, from the engine's own measurement. The ring, the context pop-up and the Context tab all
 * read it here, so they always show the same numbers. Until it answers, and on an engine without the route, `reading`
 * is worked out from the messages as before.
 */
export function useSessionContext() {
  const sync = useSync()
  const sdk = useSDK()
  const serverSync = useServerSync()
  const providers = useProviders(() => sdk().directory)
  const { params } = useSessionLayout()
  const known = () => [...providers.all().values()]

  const messages = createMemo(() => (params.id ? (sync().data.message[params.id] ?? []) : []))
  const session = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))
  const revision = createMemo(() => contextRevision(messages(), session()?.revert))
  const supported = () => serverSync().capabilities().sessionContext

  const query = createObservedQuery(() => {
    const sessionID = params.id
    const client = sdk().client
    return {
      queryKey: [
        "session-context",
        sdk().directory,
        sessionID ?? "",
        revision(),
        JSON.stringify([serverSync().globalConfig()?.compaction, sync().data.config.compaction]),
      ] as const,
      // A session that was deleted gives up its record and its messages while its page is still open for a moment.
      enabled: session() !== undefined && supported(),
      queryFn: async () => {
        const result = await client.session.context({ sessionID: sessionID! })
        if (!result.data) throw new Error("The engine did not answer")
        return result.data
      },
      // A step that finishes replaces the numbers in place; another session never shows this one's.
      placeholderData: (previous: SessionContext | undefined, last?: { queryKey: readonly unknown[] }) =>
        last?.queryKey[2] === sessionID ? previous : undefined,
      retry: 1,
    }
  })

  const info = createMemo(() => {
    const data = params.id && supported() ? query().data : undefined
    return data && withKnownWindow(data, known())
  })
  const reading = createMemo(() =>
    contextReading({
      info: info(),
      messages: messages(),
      undone: session()?.revert?.messageID,
      providers: known(),
    }),
  )

  return {
    supported,
    info,
    reading,
    /** Requests were sent, but not through the engine loop that measures them. An older answer says nothing about it. */
    unmeasured: () => info()?.state === "empty" && !query().isPlaceholderData && reading() !== undefined,
    failed: () => query().isError && info() === undefined,
    retry: () => void query().refetch(),
  }
}
