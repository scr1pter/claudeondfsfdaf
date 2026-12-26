// Where the Plan pane leads: a file in Changes, the plan's own file in a file tab, a message in the conversation.
import { Plan } from "@vectordevai/core/session/plan"
import { useLocation } from "@solidjs/router"
import { createEffect, createRoot, createSignal } from "solid-js"
import { useComments } from "@/context/comments"
import { useFile } from "@/context/file"
import { useLayout } from "@/context/layout"
import { createOpenSessionFileTab } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { projectPath } from "./plan-model"

const [asked, setAsked] = createSignal<{ session: string; path: string }>()

/** The file a step's chip asked Changes for, while Changes stays open on it, so it can say that file has not changed. */
export const askedPlanFile = asked

export function usePlanLinks(session: () => { id: string; directory: string }) {
  const layout = useLayout()
  const { tabs, view, sessionKey } = useSessionLayout()
  const comments = useComments()
  const file = useFile()
  const location = useLocation()
  const openPanel = () => view().reviewPanel.open("other")
  const openTab = createOpenSessionFileTab({
    normalizeTab: file.tab,
    openTab: (tab) => void tabs().open(tab),
    pathFromTab: file.pathFromTab,
    loadFile: (path) => void file.load(path),
    openReviewPanel: openPanel,
    setActive: (tab) => tabs().setActive(tab),
  })
  return {
    changes(path?: string) {
      // Changes opens its reader on the file of the focused comment, keeps the file and drops the focus; a file that
      // has not changed only drops it.
      if (path) comments.setFocus({ file: path, id: "plan" })
      openPanel()
      void tabs().open("review")
      setAsked(path ? { session: session().id, path } : undefined)
      if (path) forgetOnLeave(layout, sessionKey())
      focusTab()
    },
    /** The plan's readable copy, as a path inside the project. Undefined when it is kept somewhere else. */
    planFile(path: string | undefined) {
      return path ? projectPath(Plan.relative(path, session().directory)) : undefined
    },
    openFile(path: string) {
      openTab(path)
      focusTab()
    },
    /** The timeline scrolls to the message its address names, loading older pages when it has to. */
    message(id: string) {
      const page = location.pathname + location.search
      const hash = `#message-${id}`
      if (location.hash !== hash) return address(page + hash)
      address(page)
      requestAnimationFrame(() => address(page + hash))
    },
  }
}

/** The pane goes when another tab shows, and the focus with it: the tab that shows takes it over. */
function focusTab() {
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>('#review-panel [data-vxs-part="panel-tabs"] [role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true }),
  )
}

/** Forgets the asked file once Changes is left. The pane that asked is gone by then, so this watches on its own. */
function forgetOnLeave(layout: ReturnType<typeof useLayout>, key: string) {
  createRoot((dispose) => {
    const asking = asked()
    const tabs = layout.tabs(key)
    const view = layout.view(key)
    createEffect(() => {
      if (asked() === asking && tabs.active() === "review" && view.reviewPanel.opened()) return
      if (asked() === asking) setAsked(undefined)
      dispose()
    })
  })
}

/**
 * Names a place in the page's address without the router's own jump to it: that one scrolls every box around the
 * message, and the window's frame with them. The router reads the address again, as after Back.
 */
function address(value: string) {
  window.history.replaceState(window.history.state, "", value)
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }))
}

export type PlanLinks = ReturnType<typeof usePlanLinks>
