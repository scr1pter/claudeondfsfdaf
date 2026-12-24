// What goes from the browser into the message being written: a screenshot, a picked element, the page's errors.
//
// In the desktop app the message the user sees may be in another copy of the app: the chat card over the page in the
// full view, or the main window while the browser is in its own. A message box of this copy is then out of sight, so
// the file goes to the copy that shows the chat (browser-stage.tsx).
import type { ImageAttachmentPart } from "@/context/prompt"
import { uuid } from "@/utils/uuid"
import { askCopies, browserRuns, onCopyAsks, surface, type BrowserAct } from "./control-store"
import { browserWindowApi } from "./desktop-window"
import { LINK_WAITS } from "./link-queue"
import { cardKeys } from "./run-view"

export type OtherChat = {
  attach(part: ImageAttachmentPart): void
  /** Brings the user to that message box. */
  focus(): void
}

/** The chat to use in place of this copy's own, or undefined where the user writes in this one. */
export function otherChat(input: {
  contextId: string
  sessionKey: string
  route(): string
  failed(): void
}): OtherChat | undefined {
  const window = surface() === "browser"
  if (!window && !(browserRuns(input.sessionKey) && browserWindowApi()?.chatCard)) return
  const to = window ? "window" : "card"
  return {
    attach: (part) => hand(input.contextId, (id, until) => ({ do: "attach", id, until, to, part }), input.failed),
    focus: () => {
      if (window) void browserWindowApi()?.showChat(input.route())
      if (!window) cardKeys.take?.()
      hand(
        input.contextId,
        (id, until) => ({ do: "write", id, until, to }),
        () => undefined,
      )
    },
  }
}

type Handed = Extract<BrowserAct, { do: "attach" | "write" }>

/** Asks until the copy with the chat says it has it: one that is still opening the session hears nothing yet. */
function hand(contextId: string, act: (id: string, until: number) => Handed, failed: () => void) {
  const asked = act(uuid(), Date.now() + LINK_WAITS - 500)
  const done = () => {
    clearInterval(again)
    clearTimeout(late)
    off()
  }
  const again = setInterval(() => askCopies(contextId, asked), 250)
  const late = setTimeout(() => {
    done()
    failed()
  }, LINK_WAITS)
  const off = onCopyAsks(contextId, (answer) => (answer.do === "handed" && answer.id === asked.id ? done() : undefined))
  askCopies(contextId, asked)
}

/** The other end, in the copy with the chat. Answers with what gives it up. */
export function onHanded(
  contextId: string,
  here: (to: Handed["to"]) => boolean,
  take: { attach(part: ImageAttachmentPart): void; write(): void },
) {
  const heard = new Set<string>()
  return onCopyAsks(contextId, (act) => {
    if ((act.do !== "attach" && act.do !== "write") || !here(act.to) || Date.now() > act.until) return
    askCopies(contextId, { do: "handed", id: act.id })
    if (heard.has(act.id)) return
    heard.add(act.id)
    if (act.do === "write") return take.write()
    take.attach(act.part)
  })
}
