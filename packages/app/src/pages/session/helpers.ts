import { batch, createEffect, createMemo, on, onCleanup, onMount, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { makeEventListener } from "@solid-primitives/event-listener"
import type { TerminalReveal } from "@/context/terminal"
import { LEGACY_PANEL_IDS } from "@/signature/registry/panels"
import { isWindowsRoot } from "@/context/file/path"
import { same } from "@/utils/same"

const emptyTabs: string[] = []

// The side panel's pane ids: today's five, then every pane the Signature registry holds (the side panel adds them
// once, when its module loads). A session tab with one of these ids is a pane, never a file.
const panelIds = new Set<string>(LEGACY_PANEL_IDS)
const legacyPanelIds: readonly string[] = LEGACY_PANEL_IDS

export function registerSessionPanels(ids: readonly string[]) {
  ids.forEach((id) => panelIds.add(id))
}

type Tabs = {
  active: Accessor<string | undefined>
  all: Accessor<string[]>
}

type TabsInput = {
  tabs: Accessor<Tabs>
  pathFromTab: (tab: string) => string | undefined
  normalizeTab: (tab: string) => string
  review?: Accessor<boolean>
  hasReview?: Accessor<boolean>
}

export const getSessionKey = (dir: string | undefined, id: string | undefined) => `${dir ?? ""}${id ? `/${id}` : ""}`

/**
 * The folder a session of the project runs in when no workspace is chosen. All folders without a Git history of their
 * own share the engine's "global" project, whose worktree is the disk's root or the last such folder opened, so a folder
 * of that project is its own.
 */
export function localDirectory(project: { id: string; worktree: string } | undefined, directory: string) {
  if (!project || project.id === "global") return directory
  return project.worktree
}

export function shouldShowFileTree(input: { visible: boolean; opened: boolean }) {
  return input.opened && input.visible
}

export const createSessionTabs = (input: TabsInput) => {
  const review = input.review ?? (() => false)
  const hasReview = input.hasReview ?? (() => false)
  const contextOpen = createMemo(() => input.tabs().active() === "context" || input.tabs().all().includes("context"))
  const codespaceOpen = createMemo(
    () => input.tabs().active() === "codespace" || input.tabs().all().includes("codespace"),
  )
  const previewOpen = createMemo(() => input.tabs().active() === "preview" || input.tabs().all().includes("preview"))
  // Deep research's Sources tab sits next to Preview.
  const sourcesOpen = createMemo(() => input.tabs().active() === "sources" || input.tabs().all().includes("sources"))
  // Panes the registry added beyond today's five, in registry order, while their tab is open.
  const addedOpen = createMemo(
    () =>
      [...panelIds].filter(
        (id) => !legacyPanelIds.includes(id) && (input.tabs().active() === id || input.tabs().all().includes(id)),
      ),
    emptyTabs,
    { equals: same },
  )
  const openedTabs = createMemo(
    () => {
      const seen = new Set<string>()
      return input
        .tabs()
        .all()
        .flatMap((tab) => {
          if (panelIds.has(tab)) return []
          const value = input.pathFromTab(tab) ? input.normalizeTab(tab) : tab
          if (seen.has(value)) return []
          seen.add(value)
          return [value]
        })
    },
    emptyTabs,
    { equals: same },
  )
  const activeTab = createMemo(() => {
    const active = input.tabs().active()
    if (active && active !== "review" && panelIds.has(active)) return active
    if (active === "review" && review()) return active
    if (active && input.pathFromTab(active)) return input.normalizeTab(active)

    const first = openedTabs()[0]
    if (first) return first
    if (contextOpen()) return "context"
    if (codespaceOpen()) return "codespace"
    if (previewOpen()) return "preview"
    if (sourcesOpen()) return "sources"
    const added = addedOpen()[0]
    if (added) return added
    if (review() && hasReview()) return "review"
    return "empty"
  })
  const activeFileTab = createMemo(() => {
    const active = activeTab()
    if (!openedTabs().includes(active)) return
    return active
  })
  const closableTab = createMemo(() => {
    const active = activeTab()
    if (active === "context") return active
    if (!openedTabs().includes(active)) return
    return active
  })

  return {
    contextOpen,
    codespaceOpen,
    previewOpen,
    sourcesOpen,
    addedOpen,
    openedTabs,
    activeTab,
    activeFileTab,
    closableTab,
  }
}

/** Whether the user is in the name field of a terminal's tab. Losing the focus ends the rename, so a terminal that is
    still opening, or asks for the focus again a moment later, leaves it there. */
export const renamingTerminal = () =>
  document.activeElement instanceof HTMLInputElement && !!document.activeElement.closest("#terminal-panel")

export const focusTerminalById = (id: string) => {
  if (renamingTerminal()) return false
  const wrapper = document.getElementById(`terminal-wrapper-${id}`)
  const terminal = wrapper?.querySelector('[data-component="terminal"]')
  if (!(terminal instanceof HTMLElement)) return false

  const textarea = terminal.querySelector("textarea")
  if (textarea instanceof HTMLTextAreaElement) {
    textarea.focus()
    return true
  }

  terminal.focus()
  terminal.dispatchEvent(
    typeof PointerEvent === "function"
      ? new PointerEvent("pointerdown", { bubbles: true, cancelable: true })
      : new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
  )
  return true
}

const skip = new Set(["Alt", "Control", "Meta", "Shift"])

export const shouldFocusTerminalOnKeyDown = (event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">) => {
  if (skip.has(event.key)) return false
  return !(event.ctrlKey || event.metaKey || event.altKey)
}

/** The active terminal tab that typing outside any field may move into: never an agent's, where a stray keystroke
    would reach the agent's program. */
export const typingTerminal = (tabs: readonly { id: string; agent?: string }[], active: string | undefined) => {
  const tab = tabs.find((pty) => pty.id === active)
  return tab?.agent === undefined ? tab?.id : undefined
}

/** Whether the user is typing in a field right now (the composer, a search box, a terminal): an agent's reveal with
    focus then leaves the keyboard where it is, so what they type next does not land in the agent's program. */
export const userTyping = (doc: Pick<Document, "activeElement"> | undefined = globalThis.document) => {
  const element = doc?.activeElement as HTMLElement | null | undefined
  if (!element || element === (doc as Document | undefined)?.body) return false
  if (element.isContentEditable || element.tagName === "TEXTAREA" || element.tagName === "SELECT") return true
  if (element.tagName !== "INPUT") return false
  return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(
    (element as HTMLInputElement).type,
  )
}

/** Follows an agent's requests to show a terminal. Each new reveal opens the panel. One without focus, or one asking
    for focus while the user types elsewhere, leaves its tab quiet, the returned id: neither the panel nor the terminal
    takes the keyboard focus for it until another tab is active or the panel closes, so the user's focus stays where it
    was. */
export const createTerminalReveal = (input: {
  revealed: Accessor<TerminalReveal | undefined>
  active: Accessor<string | undefined>
  opened: Accessor<boolean>
  open: (revealed: TerminalReveal) => void
  typing?: () => boolean
}) => {
  const typing = input.typing ?? (() => userTyping())
  createEffect(
    on(
      input.revealed,
      (revealed) => {
        if (revealed) input.open(revealed)
      },
      { defer: true },
    ),
  )
  return createMemo(
    on(
      [input.revealed, input.active, input.opened],
      ([revealed, active, opened], previous, quiet: string | undefined) => {
        if (revealed !== previous?.[0]) return revealed && (!revealed.focus || typing()) ? revealed.id : undefined
        if (!opened) return undefined
        return quiet === active ? quiet : undefined
      },
    ),
  )
}

export const createOpenReviewFile = (input: {
  showAllFiles: () => void
  tabForPath: (path: string) => string
  openTab: (tab: string) => void
  setActive: (tab: string) => void
  loadFile: (path: string) => any | Promise<void>
}) => {
  return (path: string) => {
    batch(() => {
      input.showAllFiles()
      const maybePromise = input.loadFile(path)
      const open = () => {
        const tab = input.tabForPath(path)
        input.openTab(tab)
        input.setActive(tab)
      }
      if (maybePromise instanceof Promise) void maybePromise.then(open)
      else open()
    })
  }
}

export const createOpenSessionFileTab = (input: {
  normalizeTab: (tab: string) => string
  openTab: (tab: string) => void
  pathFromTab: (tab: string) => string | undefined
  loadFile: (path: string) => void
  openReviewPanel: () => void
  setActive: (tab: string) => void
}) => {
  return (value: string) => {
    const next = input.normalizeTab(value)
    input.openTab(next)

    const path = input.pathFromTab(next)
    if (!path) return

    input.loadFile(path)
    input.openReviewPanel()
    input.setActive(next)
  }
}

export const getTabReorderIndex = (tabs: readonly string[], from: string, to: string) => {
  const fromIndex = tabs.indexOf(from)
  const toIndex = tabs.indexOf(to)
  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return undefined
  return toIndex
}

export const createSizing = () => {
  const [state, setState] = createStore({ active: false })
  let t: number | undefined

  const stop = () => {
    if (t !== undefined) {
      clearTimeout(t)
      t = undefined
    }
    setState("active", false)
  }

  const start = () => {
    if (t !== undefined) {
      clearTimeout(t)
      t = undefined
    }
    setState("active", true)
  }

  onMount(() => {
    makeEventListener(window, "pointerup", stop)
    makeEventListener(window, "pointercancel", stop)
    makeEventListener(window, "blur", stop)
  })

  onCleanup(() => {
    if (t !== undefined) clearTimeout(t)
  })

  return {
    active: () => state.active,
    start,
    touch() {
      start()
      t = window.setTimeout(stop, 120)
    },
  }
}

export type Sizing = ReturnType<typeof createSizing>

/** A file's path inside the repository; the input itself when it is not in it. Windows paths match in either case. */
export function repositoryPath(directory: string, input: string) {
  const windows = isWindowsRoot(directory)
  const plain = (value: string) => (windows ? value.replace(/\\/g, "/") : value)
  const path = plain(input)
  const root = plain(directory).replace(/\/+$/, "")
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b)
  if (same(path, root)) return ""
  if (same(path.slice(0, root.length + 1), `${root}/`)) return path.slice(root.length + 1)
  return path
}
