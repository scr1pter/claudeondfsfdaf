import { describe, expect, test } from "bun:test"
import { createMemo, createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import {
  createOpenReviewFile,
  createOpenSessionFileTab,
  createSessionTabs,
  focusTerminalById,
  getTabReorderIndex,
  localDirectory,
  shouldFocusTerminalOnKeyDown,
  shouldShowFileTree,
  userTyping,
  repositoryPath,
} from "./helpers"

describe("shouldShowFileTree", () => {
  test("does not reserve space for a disabled file tree", () => {
    expect(shouldShowFileTree({ visible: false, opened: true })).toBe(false)
    expect(shouldShowFileTree({ visible: true, opened: true })).toBe(true)
  })
})

describe("localDirectory", () => {
  test("a project's session runs in its worktree, also from one of its workspaces", () => {
    expect(localDirectory({ id: "project", worktree: "/repo" }, "/repo")).toBe("/repo")
    expect(localDirectory({ id: "project", worktree: "/repo" }, "/workspaces/one")).toBe("/repo")
  })

  test("a folder without Git runs its own, whatever folder the shared project names", () => {
    expect(localDirectory({ id: "global", worktree: "/" }, "/notes")).toBe("/notes")
    expect(localDirectory({ id: "global", worktree: "/other" }, "/notes")).toBe("/notes")
    expect(localDirectory(undefined, "/notes")).toBe("/notes")
  })
})

describe("createOpenReviewFile", () => {
  test("opens and loads selected review file", () => {
    const calls: string[] = []
    const openReviewFile = createOpenReviewFile({
      showAllFiles: () => calls.push("show"),
      tabForPath: (path) => {
        calls.push(`tab:${path}`)
        return `file://${path}`
      },
      openTab: (tab) => calls.push(`open:${tab}`),
      setActive: (tab) => calls.push(`active:${tab}`),
      loadFile: (path) => calls.push(`load:${path}`),
    })

    openReviewFile("src/a.ts")

    expect(calls).toEqual(["show", "load:src/a.ts", "tab:src/a.ts", "open:file://src/a.ts", "active:file://src/a.ts"])
  })
})

describe("createOpenSessionFileTab", () => {
  test("activates the opened file tab", () => {
    const calls: string[] = []
    const openTab = createOpenSessionFileTab({
      normalizeTab: (value) => {
        calls.push(`normalize:${value}`)
        return `file://${value}`
      },
      openTab: (tab) => calls.push(`open:${tab}`),
      pathFromTab: (tab) => {
        calls.push(`path:${tab}`)
        return tab.slice("file://".length)
      },
      loadFile: (path) => calls.push(`load:${path}`),
      openReviewPanel: () => calls.push("review"),
      setActive: (tab) => calls.push(`active:${tab}`),
    })

    openTab("src/a.ts")

    expect(calls).toEqual([
      "normalize:src/a.ts",
      "open:file://src/a.ts",
      "path:file://src/a.ts",
      "load:src/a.ts",
      "review",
      "active:file://src/a.ts",
    ])
  })
})

describe("focusTerminalById", () => {
  test("focuses textarea when present", () => {
    document.body.innerHTML = `<div id="terminal-wrapper-one"><div data-component="terminal"><textarea></textarea></div></div>`

    const focused = focusTerminalById("one")

    expect(focused).toBe(true)
    expect(document.activeElement?.tagName).toBe("TEXTAREA")
  })

  test("falls back to terminal element focus", () => {
    document.body.innerHTML = `<div id="terminal-wrapper-two"><div data-component="terminal" tabindex="0"></div></div>`
    const terminal = document.querySelector('[data-component="terminal"]') as HTMLElement
    let pointerDown = false
    terminal.addEventListener("pointerdown", () => {
      pointerDown = true
    })

    const focused = focusTerminalById("two")

    expect(focused).toBe(true)
    expect(document.activeElement).toBe(terminal)
    expect(pointerDown).toBe(true)
  })

  test("leaves the focus in a tab's name field while the user renames it", () => {
    document.body.innerHTML = `<div id="terminal-panel"><input type="text" /><div id="terminal-wrapper-three"><div data-component="terminal"><textarea></textarea></div></div></div>`
    const field = document.querySelector("input")!
    field.focus()

    expect(focusTerminalById("three")).toBe(false)
    expect(document.activeElement).toBe(field)

    field.blur()
    expect(focusTerminalById("three")).toBe(true)
    expect(document.activeElement?.tagName).toBe("TEXTAREA")
  })
})

describe("shouldFocusTerminalOnKeyDown", () => {
  test("skips pure modifier keys", () => {
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "Meta", metaKey: true }))).toBe(false)
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }))).toBe(false)
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "Alt", altKey: true }))).toBe(false)
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }))).toBe(false)
  })

  test("skips shortcut key combos", () => {
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "c", metaKey: true }))).toBe(false)
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "c", ctrlKey: true }))).toBe(false)
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true }))).toBe(false)
  })

  test("keeps plain typing focused on terminal", () => {
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "a" }))).toBe(true)
    expect(shouldFocusTerminalOnKeyDown(new KeyboardEvent("keydown", { key: "A", shiftKey: true }))).toBe(true)
  })
})

describe("getTabReorderIndex", () => {
  test("returns target index for valid drag reorder", () => {
    expect(getTabReorderIndex(["a", "b", "c"], "a", "c")).toBe(2)
  })

  test("returns undefined for unknown droppable id", () => {
    expect(getTabReorderIndex(["a", "b", "c"], "a", "missing")).toBeUndefined()
  })
})

describe("createSessionTabs", () => {
  test("normalizes the effective file tab", () => {
    createRoot((dispose) => {
      const [state] = createStore({
        active: undefined as string | undefined,
        all: ["file://src/a.ts", "context"],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: (tab) => (tab.startsWith("file://") ? tab.slice("file://".length) : undefined),
        normalizeTab: (tab) => (tab.startsWith("file://") ? `norm:${tab.slice("file://".length)}` : tab),
      })

      expect(result.activeTab()).toBe("norm:src/a.ts")
      expect(result.activeFileTab()).toBe("norm:src/a.ts")
      expect(result.closableTab()).toBe("norm:src/a.ts")
      dispose()
    })
  })

  test("prefers context and review fallbacks when no file tab is active", () => {
    createRoot((dispose) => {
      const [state] = createStore({
        active: undefined as string | undefined,
        all: ["context"],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: () => undefined,
        normalizeTab: (tab) => tab,
        review: () => true,
        hasReview: () => true,
      })

      expect(result.activeTab()).toBe("context")
      expect(result.closableTab()).toBe("context")
      dispose()
    })

    createRoot((dispose) => {
      const [state] = createStore({
        active: undefined as string | undefined,
        all: [],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: () => undefined,
        normalizeTab: (tab) => tab,
        review: () => true,
        hasReview: () => true,
      })

      expect(result.activeTab()).toBe("review")
      expect(result.activeFileTab()).toBeUndefined()
      expect(result.closableTab()).toBeUndefined()
      dispose()
    })
  })

  test("keeps Deep research's Sources tab beside Preview, never among the file tabs", () => {
    createRoot((dispose) => {
      const [state, setState] = createStore({
        active: "sources" as string | undefined,
        all: ["sources", "file://src/a.ts"],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: (tab) => (tab.startsWith("file://") ? tab.slice("file://".length) : undefined),
        normalizeTab: (tab) => tab,
      })

      expect(result.sourcesOpen()).toBe(true)
      expect(result.activeTab()).toBe("sources")
      expect(result.openedTabs()).toEqual(["file://src/a.ts"])
      expect(result.activeFileTab()).toBeUndefined()
      // Open but not picked, it is where the panel lands once no file tab is left.
      setState({ active: undefined, all: ["sources"] })
      expect(result.activeTab()).toBe("sources")
      dispose()
    })
  })
})

describe("userTyping", () => {
  test("a text field, a text area or an editable element holding the focus is the user typing", () => {
    const input = document.createElement("input")
    const checkbox = Object.assign(document.createElement("input"), { type: "checkbox" })
    const area = document.createElement("textarea")
    const button = document.createElement("button")
    document.body.append(input, checkbox, area, button)
    try {
      for (const [element, typing] of [
        [input, true],
        [area, true],
        [checkbox, false],
        [button, false],
      ] as const) {
        element.focus()
        expect(userTyping(document)).toBe(typing)
      }
      button.blur()
      expect(userTyping({ activeElement: null })).toBe(false)
    } finally {
      input.remove()
      checkbox.remove()
      area.remove()
      button.remove()
    }
  })
})

describe("repositoryPath", () => {
  test("finds a file on Windows whatever the case of the drive letter", () => {
    expect(repositoryPath("C:\\repo", "c:\\repo\\src\\a.ts")).toBe("src/a.ts")
    expect(repositoryPath("c:/repo/", "C:/repo/src/a.ts")).toBe("src/a.ts")
    expect(repositoryPath("C:/repo", "D:/repo/src/a.ts")).toBe("D:/repo/src/a.ts")
    expect(repositoryPath("C:\\Repo", "c:\\repo\\src\\a.ts")).toBe("src/a.ts")
    expect(repositoryPath("C:\\repo", "src\\a.ts")).toBe("src/a.ts")
  })

  test("keeps paths outside the repository, and relative ones, as they are", () => {
    expect(repositoryPath("/repo", "/repo/a.ts")).toBe("a.ts")
    expect(repositoryPath("/repo", "/repo")).toBe("")
    expect(repositoryPath("/repo", "/repository/a.ts")).toBe("/repository/a.ts")
    expect(repositoryPath("/repo", "src/a.ts")).toBe("src/a.ts")
    expect(repositoryPath("/repo", "/repo/a\\b.ts")).toBe("a\\b.ts")
  })
})
