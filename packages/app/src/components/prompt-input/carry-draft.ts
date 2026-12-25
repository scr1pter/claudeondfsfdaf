import { base64Encode } from "@vectordevai/core/util/encode"
import { createTabPromptState } from "@/context/prompt"
import type { DraftTab, useTabs } from "@/context/tabs"
import type { ServerScope } from "@/utils/server-scope"
import { movePastes, takeDraft } from "./submit"

/**
 * The Editor or an agent's launch makes a session of a draft that was not sent. What stands in the draft's box goes into
 * the session's, with the model, the agent and the access that were chosen for it.
 */
export async function draftSession<T extends { id: string; directory: string }>(input: {
  tabs: ReturnType<typeof useTabs>
  draft: DraftTab
  scope: ServerScope
  /** `empty`: nothing stands in the draft's box. */
  create: (empty: boolean) => Promise<T | undefined>
}) {
  const taken = takeDraft(input.draft.draftID)
  if (!taken) throw new Error("Your message is still being sent. Try again when its session is open.")
  const written = async () => {
    const box = createTabPromptState(input.tabs, input.draft, input.scope, { draftID: input.draft.draftID })
    await box.ready.promise
    return (
      box.context.items().length > 0 || box.current().some((part) => part.type !== "text" || part.content.trim() !== "")
    )
  }
  const carry = async (session: T | undefined) => {
    if (!session) return undefined
    if (taken.give) {
      taken.give(session)
      return session
    }
    // The draft is not on screen. Its copies go when it becomes the session, so its words go over now.
    const from = createTabPromptState(input.tabs, input.draft, input.scope, { draftID: input.draft.draftID })
    const to = createTabPromptState(
      input.tabs,
      { type: "session", server: input.draft.server, sessionId: session.id },
      input.scope,
      { dir: base64Encode(session.directory), id: session.id },
    )
    await Promise.all([from.ready.promise, to.ready.promise])
    from.context.items().forEach(to.context.add)
    to.set(from.current(), from.cursor())
    // A command for the terminal stays one.
    to.setShell(from.shell())
    movePastes(from.capture(), to.capture())
    return session
  }
  // A step that throws at once must release the draft too.
  return Promise.resolve()
    .then(written)
    .then((words) => input.create(!words))
    .then(carry)
    .finally(taken.release)
}
