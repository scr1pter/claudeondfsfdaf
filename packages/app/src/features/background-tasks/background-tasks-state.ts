import { createStore } from "solid-js/store"
import { readSignatureMirror } from "@/signature/flag"

/*
 * Panel state shared by the header button, the pane, the inline chips and the
 * command palette without a provider: the session page registers its commands
 * from its own component body, where no provider below it is visible. The
 * panel is one per window, like Claude Code's, so it stays open when you move
 * from a session into one of its subagents.
 */

export const BACKGROUND_TASKS_COMMAND = "backgroundTasks.toggle"

const LAYOUT_KEY = "vector.backgroundTasks.pane.v2"
/** v1 docked by default and persisted `floating: false` for everyone who ever opened the pane. */
const LEGACY_LAYOUT_KEY = "vector.backgroundTasks.pane.v1"
const DISMISSED_KEY = "vector.backgroundTasks.dismissed.v1:"
const DISMISSED_LIMIT = 200

/** Docked pane: a flush 320px column like the Changes panel, with no gap (see background-tasks.css). */
export const DOCKED_WIDTH = 320
const DOCKED_RESERVE = `${DOCKED_WIDTH}px`
const EXPANDED_RESERVE = "clamp(320px, 46vw, 720px)"
/** The new design: no more than the chat can spare beside its least 280px (MIN_CHAT_WIDTH). tasks.css has the same. */
const SPARED_RESERVE = "clamp(320px, min(calc(46vw / var(--vxs-zoom, 1)), calc(100% - 280px)), 720px)"

type Layout = { open: boolean; floating: boolean; expanded: boolean }

export type RevealTarget = { cardKey: string; phaseKey?: string; nonce: number }

function storage() {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage
  } catch {
    return undefined
  }
}

/**
 * The pane floats by default; in the new design it is docked, as its boards draw it. A v1 layout carries over only `open` and
 * `expanded`: its `floating: false` was written for everyone who ever opened
 * the pane, not chosen, so the move to v2 drops it and v1 is removed.
 */
export function loadLayout(): Layout {
  const fallback: Layout = { open: false, floating: !readSignatureMirror(), expanded: false }
  try {
    const raw = storage()?.getItem(LAYOUT_KEY)
    if (raw) return parseLayout(raw)
    const legacy = storage()?.getItem(LEGACY_LAYOUT_KEY)
    if (!legacy) return fallback
    storage()?.removeItem(LEGACY_LAYOUT_KEY)
    const layout = { ...parseLayout(legacy), floating: fallback.floating }
    storage()?.setItem(LAYOUT_KEY, JSON.stringify(layout))
    return layout
  } catch {
    return fallback
  }
}

function parseLayout(raw: string): Layout {
  const value = JSON.parse(raw) as Partial<Layout> | null
  return {
    open: value?.open === true,
    floating: value?.floating !== false,
    expanded: value?.expanded === true,
  }
}

const [store, setStore] = createStore<Layout & { reveal?: RevealTarget; crowded: boolean }>({
  ...loadLayout(),
  reveal: undefined,
  crowded: false,
})

let nonce = 0

function persist() {
  try {
    storage()?.setItem(
      LAYOUT_KEY,
      JSON.stringify({ open: store.open, floating: store.floating, expanded: store.expanded }),
    )
  } catch {
    // Private windows and blocked storage keep the defaults.
  }
}

function update(patch: Partial<Layout>) {
  setStore(patch)
  persist()
}

// Which design is on can be known only after this module loaded (the first start), so a pane nobody has opened yet
// takes its place when it opens.
const place = () => (storage()?.getItem(LAYOUT_KEY) ? {} : { floating: loadLayout().floating })

export const backgroundTasksPane = {
  opened: () => store.open,
  floating: () => store.floating || store.crowded,
  /** The person popped it out: their own choice, which is saved. */
  poppedOut: () => store.floating,
  /** The row has no room for it beside the chat, so it floats (the new design; session.tsx says so). */
  crowded: () => store.crowded,
  setCrowded: (crowded: boolean) => setStore("crowded", crowded),
  expanded: () => store.expanded,
  open: () => update({ ...place(), open: true }),
  close: () => update({ open: false }),
  toggle: () => update({ ...place(), open: !store.open }),
  setFloating: (floating: boolean) => update({ floating }),
  setExpanded: (expanded: boolean) => update({ expanded }),
  /** The last chip-driven request to show a card; the pane consumes it and clears it. */
  reveal: () => store.reveal,
  revealCard(cardKey: string, phaseKey?: string) {
    nonce += 1
    setStore({ ...place(), open: true, reveal: { cardKey, phaseKey, nonce } })
    persist()
  },
  clearReveal: () => setStore("reveal", undefined),
  /**
   * CSS length the docked pane takes out of the session split row, for the
   * conversation width in session.tsx. Undefined while closed or floating.
   */
  dockedReserve(): string | undefined {
    if (!store.open || store.floating || store.crowded) return undefined
    if (!store.expanded) return DOCKED_RESERVE
    return readSignatureMirror() ? SPARED_RESERVE : EXPANDED_RESERVE
  },
  /** The same in px, in a window this wide. */
  dockedWidth(windowWidth: number) {
    if (!store.open || store.floating || store.crowded) return 0
    return store.expanded ? Math.min(720, Math.max(DOCKED_WIDTH, windowWidth * 0.46)) : DOCKED_WIDTH
  },
}

/** Finished cards the trash hid for one root session: card key → when it was cleared. */
export function loadDismissed(rootID: string): Record<string, number> {
  try {
    const raw = storage()?.getItem(DISMISSED_KEY + rootID)
    if (!raw) return {}
    const value = JSON.parse(raw) as unknown
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
      ),
    )
  } catch {
    return {}
  }
}

export function saveDismissed(rootID: string, value: Record<string, number>) {
  const entries = Object.entries(value)
    .sort((a, b) => b[1] - a[1])
    .slice(0, DISMISSED_LIMIT)
  try {
    storage()?.setItem(DISMISSED_KEY + rootID, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // The hide still applies for as long as the page stays open.
  }
}
