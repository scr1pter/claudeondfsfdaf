import { createQuery } from "@tanstack/solid-query"
import type { SessionContext } from "@vectordevai/sdk/v2/client"
import { createMemo } from "solid-js"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { useProviders } from "@/hooks/use-providers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { getSessionContext } from "./session-context-metrics"
import { contextRevision, describedMessages, measuredContext } from "./session-context-model"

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

  const messages = createMemo(() => (params.id ? (sync().data.message[params.id] ?? []) : []))
  const session = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))
  const revision = createMemo(() => contextRevision(messages(), session()?.revert))
  const supported = () => serverSync().capabilities().sessionContext

  const query = createQuery(() => {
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
      enabled: sessionID !== undefined && supported(),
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

  // Reading the data of a query still on its way would suspend the whole tab, so it is not read until there is some.
  const info = () => (params.id && supported() && !query.isPending ? query.data : undefined)
  const reading = createMemo(() => {
    const known = [...providers.all().values()]
    return measuredContext(getSessionContext(describedMessages(messages(), info()), known), info(), known)
  })

  return {
    supported,
    info,
    reading,
    failed: () => query.isError && info() === undefined,
    retry: () => void query.refetch(),
  }
}
