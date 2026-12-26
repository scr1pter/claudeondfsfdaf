// A page the user asked for, a link in the chat or one another pane opens, on its way to Vector's browser. It may be clicked in the main window, in the chat card's own
// copy of the app, or while the browser stands in its own window: the copy that has the page opens it (controller.ts).
import { uuid } from "@/utils/uuid"
import type { FrameContext } from "../../registry/context"
import { inOwnWindow } from "./browser-stage"
import { askCopies, onCopyAsks, surface } from "./control-store"
import { browserWindowApi } from "./desktop-window"
import { addLink, LINK_WAITS } from "./link-queue"

/** `elsewhere` opens the link when the browser has no place to show it, below 768 px say. */
export function openInBrowser(
  ctx: Pick<FrameContext, "openPanel" | "pathname">,
  contextId: string,
  url: string,
  elsewhere: () => void,
) {
  if (surface() === "chat") return hand(contextId, url, elsewhere)
  if (inOwnWindow(contextId)) {
    void browserWindowApi()
      ?.open({ contextId, route: ctx.pathname() })
      .catch(() => undefined)
    return hand(contextId, url, elsewhere)
  }
  if (!ctx.openPanel("preview")) return elsewhere()
  addLink(contextId, url, elsewhere)
}

/** Asks until the copy with the page says it has the link: a window that is still starting hears nothing yet. */
function hand(contextId: string, url: string, elsewhere: () => void) {
  const id = uuid()
  // A copy that hears it late leaves it: its answer would come after the link has opened elsewhere.
  const until = Date.now() + LINK_WAITS - 500
  const ask = () => askCopies(contextId, { do: "link", id, url, until })
  const again = setInterval(ask, 250)
  const done = () => {
    clearInterval(again)
    clearTimeout(late)
    off()
  }
  const late = setTimeout(() => {
    done()
    elsewhere()
  }, LINK_WAITS)
  const off = onCopyAsks(contextId, (act) => (act.do === "linked" && act.id === id ? done() : undefined))
  ask()
}
