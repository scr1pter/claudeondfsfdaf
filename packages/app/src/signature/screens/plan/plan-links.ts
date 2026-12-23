// Where the Plan pane leads: a file in Changes, the plan's own file in a file tab, a message in the conversation.
import { Plan } from "@vectordevai/core/session/plan"
import { useLocation } from "@solidjs/router"
import { createSignal } from "solid-js"
import { useComments } from "@/context/comments"
import { useFile } from "@/context/file"
import { createOpenSessionFileTab } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { projectPath } from "./plan-model"

const [asked, setAsked] = createSignal<{ session: string; path: string }>()

/** The file a step's chip last asked Changes for, so Changes can say that one file has not changed yet. */
export const askedPlanFile = asked

export function usePlanLinks(session: () => { id: string; directory: string }) {
  const { tabs, view } = useSessionLayout()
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
      setAsked(path ? { session: session().id, path } : undefined)
      // Changes opens its reader on the file of the focused comment, keeps the file and drops the focus; a file that
      // has not changed only drops it.
      if (path) comments.setFocus({ file: path, id: "plan" })
      openPanel()
      void tabs().open("review")
    },
    /** The plan's readable copy, as a path inside the project. Undefined when it is kept somewhere else. */
    planFile(path: string | undefined) {
      return path ? projectPath(Plan.relative(path, session().directory)) : undefined
    },
    openFile: openTab,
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

/**
 * Names a place in the page's address without the router's own jump to it: that one scrolls every box around the
 * message, and the window's frame with them. The router reads the address again, as after Back.
 */
function address(value: string) {
  window.history.replaceState(window.history.state, "", value)
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }))
}

export type PlanLinks = ReturnType<typeof usePlanLinks>
