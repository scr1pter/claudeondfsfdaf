import { createMemo, type Accessor } from "solid-js"
import type { Session, Message } from "@vectordevai/sdk/v2/client"
import { useSDK } from "@/context/sdk"
import { delegatedSpend, sessionSpend, sessionTokens } from "@/utils/session-cost"
import { isInternalSession } from "@/utils/internal-sessions"
import { createObservedQuery } from "@/utils/observed-query"

// What a session delegated, named per Vector helper. Helper sessions are in no list, so they are read as the session's
// children, again whenever its rolled-up spend moves while the breakdown is shown. Autocomplete moves it on nearly
// every pause in typing, so a breakdown behind a hover only reads while hovered.
export function createDelegatedSpend(
  info: Accessor<Session | undefined>,
  shown: Accessor<boolean> = () => true,
  messages: Accessor<readonly Message[]> = () => [],
) {
  const sdk = useSDK()
  // A string, so an update that leaves the delegated spend unchanged does not read the children again.
  const revision = createMemo(() => {
    const session = info()
    if (!shown()) return
    if (
      !session ||
      !(session.subagentCost || session.subagentUnpricedSteps || session.subagentTokens || session.subagentCodiumSteps)
    )
      return
    return [
      session.id,
      session.subagentCost ?? 0,
      session.subagentUnpricedSteps ?? 0,
      session.subagentCodiumSteps ?? 0,
      sessionTokens({
        tokens: session.subagentTokens,
        tokensOwnOnly: session.subagentTokensOwnOnly,
        subagentTokensOwnOnly: true,
      }),
    ].join(" ")
  })
  const children = createObservedQuery(() => {
    const key = revision()
    const sessionID = key?.split(" ")[0] ?? ""
    const client = sdk().client
    return {
      queryKey: ["session-delegated-spend", sdk().directory, key ?? ""] as const,
      enabled: key !== undefined,
      retry: false,
      queryFn: () =>
        client.session.children({ sessionID }).then((result) => ({ sessionID, sessions: result.data ?? [] })),
      // What was read last stays while it is read again.
      placeholderData: (previous: { sessionID: string; sessions: Session[] } | undefined) => previous,
    }
  })
  return createMemo(() => {
    const read = children().data
    const loaded = read?.sessionID === info()?.id ? read?.sessions : undefined
    // Until the children are read, what was delegated cannot be split between helpers and subagents.
    return {
      ...delegatedSpend(info(), loaded ?? [], messages()),
      split: loaded !== undefined,
      sessions: loaded ?? [],
      children: (loaded ?? [])
        .filter((session) => !isInternalSession(session))
        .map((session) => ({
          id: session.id,
          label: session.title.replace(/\s*\(@[^)]+ subagent\)\s*$/, ""),
          ...sessionSpend(session),
          tokens: sessionTokens(session) ?? 0,
        }))
        .sort((a, b) => b.cost - a.cost || b.tokens - a.tokens),
    }
  })
}
