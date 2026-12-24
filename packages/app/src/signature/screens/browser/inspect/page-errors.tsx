// The page's errors, which today's Preview tools list and send (features/preview-inspect): their button in row 2 and their
// list above the page. Picking is Inspect's own, so of those tools it takes only the shortcut, which the desktop hears
// while the page has the keyboard.
import { lazy, Suspense } from "solid-js"
import type { BrowserController } from "../controller"
import { toChat } from "../to-chat"
import { PICK_COMMAND } from "./use-inspect"

const PreviewInspect = lazy(() => import("@/features/preview-inspect/preview-inspect"))

export function PageErrors(props: { browser: BrowserController; tools?: HTMLElement }) {
  return (
    <Suspense>
      <PreviewInspect
        contextId={props.browser.contextId}
        url={props.browser.blank() ? "" : (props.browser.front()?.url ?? "")}
        tools={props.tools}
        picker={PICK_COMMAND}
        chat={() => ({
          attach: (part, message) => props.browser.give("errors", [part], message),
          focus: props.browser.write,
          way: (own) => toChat(props.browser, "errors", own),
        })}
      />
    </Suspense>
  )
}
