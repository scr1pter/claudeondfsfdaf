import { base64Encode } from "@vectordevai/core/util/encode"
import { createTabPromptState } from "@/context/prompt"
import type { DraftTab, useTabs } from "@/context/tabs"
import type { ServerScope } from "@/utils/server-scope"
import { handDraft, movePastes } from "./submit"

/**
 * The Editor or an agent's launch makes a session of a draft that was not sent: what stands in its box goes into the
 * session's, with the model, the agent and the access that were chosen for it. Before the draft is promoted, which deletes
 * its copies.
 */
export async function carryDraft(
  tabs: ReturnType<typeof useTabs>,
  draft: DraftTab,
  session: { id: string; directory: string },
  scope: ServerScope,
) {
  handDraft(draft.draftID, session)
  const from = createTabPromptState(tabs, draft, scope, { draftID: draft.draftID })
  const to = createTabPromptState(tabs, { type: "session", server: draft.server, sessionId: session.id }, scope, {
    dir: base64Encode(session.directory),
    id: session.id,
  })
  await Promise.all([from.ready.promise, to.ready.promise])
  from.context.items().forEach(to.context.add)
  to.set(from.current(), from.cursor())
  movePastes(from.capture(), to.capture())
}
