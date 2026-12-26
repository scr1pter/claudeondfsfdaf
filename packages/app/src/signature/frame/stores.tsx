// The frame's persisted stores, created once. <SignatureStores/> is mounted in app.tsx beside SignatureRootAttribute
// (inside SettingsProvider, above the router), so every route and the frame read the same stores. Before it mounts
// (fixtures, tests) the hooks fall back to in-memory stores with the defaults.
import { batch, createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { createStore, type SetStoreFunction } from "solid-js/store"
import { Persist, persisted } from "@/utils/persist"
import { defaultView, type ViewOptions } from "../sidebar/tree/model"
import { useSignature } from "../flag"
import { movePin, pinKey, PINNED_KEY, withPin, withoutPin, type PinnedState } from "./pinned-store"
import {
  clampSidebarWidth,
  defaultSidebarState,
  drawnSidebarWidth,
  isSidebarMode,
  LEGACY_WIDTH_KEY,
  SIDEBAR_EXPANDED,
  SIDEBAR_KEY,
  SIDEBAR_NARROW,
  sidebarColumnWidth,
  startedWidth,
  toggledSidebar,
  type SidebarMode,
  type SidebarState,
} from "./sidebar-store"

export type AppearanceState = { translucent: boolean }
export const APPEARANCE_KEY = "shell.appearance"
export const APPEARANCE_STORAGE_KEY = `vector.global.dat:${APPEARANCE_KEY}`

/** The sidebar tree's own state: one store, so every reader and writer sees the same view options. */
type TreeState = { view: ViewOptions; host: string; unread: string[]; collapsed: string[] }
export const TREE_KEY = "shell.tree"
const emptyTree = (): TreeState => ({ view: defaultView(), host: "", unread: [], collapsed: [] })

type Stores = {
  sidebar: [SidebarState, SetStoreFunction<SidebarState>]
  pinned: [PinnedState, SetStoreFunction<PinnedState>]
  appearance: [AppearanceState, SetStoreFunction<AppearanceState>]
  tree: [TreeState, SetStoreFunction<TreeState>, ready: () => boolean]
  ready: () => boolean
}

const fallback: Stores = {
  sidebar: createStore(defaultSidebarState()),
  pinned: createStore<PinnedState>({ keys: [] }),
  appearance: createStore<AppearanceState>({ translucent: true }),
  tree: [...createStore(emptyTree()), () => true],
  ready: () => true,
}
const [current, setCurrent] = createSignal<Stores>()
const stores = () => current() ?? fallback

/** What the resize handle shows while it is dragged. Never stored: the release does that, once. */
type SidebarPreview = { mode: SidebarMode; width?: number }
const [preview, setPreview] = createSignal<SidebarPreview>()
/** The window's width, which a zoom changes as well. No limit until <SignatureStores/> reads it. */
const [viewport, setViewport] = createSignal(Infinity)
/** The full sidebar was opened by hand in a window under SIDEBAR_NARROW. Never stored; ends when the window is wide. */
const [opened, setOpened] = createSignal(false)

/** Mount once, in app.tsx. Creates the stores, migrates the old width once, and sets html[data-vxs-glass]. */
export function SignatureStores() {
  const sidebar = persisted(Persist.global(SIDEBAR_KEY), createStore(defaultSidebarState()))
  const pinned = persisted(Persist.global(PINNED_KEY), createStore<PinnedState>({ keys: [] }))
  const appearance = persisted(Persist.global(APPEARANCE_KEY), createStore<AppearanceState>({ translucent: true }))
  const tree = persisted(Persist.global(TREE_KEY), createStore(emptyTree()))
  const ready = () => sidebar[3]() && pinned[3]() && appearance[3]()
  setCurrent({
    sidebar: [sidebar[0], sidebar[1]],
    pinned: [pinned[0], pinned[1]],
    appearance: [appearance[0], appearance[1]],
    tree: [tree[0], tree[1], tree[3]],
    ready,
  })
  const measure = () =>
    batch(() => {
      setViewport(window.innerWidth)
      if (window.innerWidth >= SIDEBAR_NARROW) setOpened(false)
    })
  measure()
  window.addEventListener("resize", measure)
  onCleanup(() => {
    window.removeEventListener("resize", measure)
    setViewport(Infinity)
    setOpened(false)
    setPreview(undefined)
    setCurrent(undefined)
  })

  const signature = useSignature()
  createEffect(() => {
    // With the switch off the old sidebar can still be dragged: its width is taken over when the new one shows.
    if (!signature() || !sidebar[3]() || (sidebar[0].carried && sidebar[0].start)) return
    let raw: string | null | undefined
    try {
      raw = globalThis.localStorage?.getItem(LEGACY_WIDTH_KEY)
    } catch {}
    sidebar[1]((state) => ({ ...state, carried: true, start: SIDEBAR_EXPANDED, width: startedWidth(state, raw) }))
  })

  // Translucent sidebar off draws the solid set (tokens.css). Only while the shell is on, so flag off leaves html as is.
  createEffect(() => {
    const root = document.documentElement
    const off = signature() && appearance[3]() && appearance[0].translucent === false
    if (off) root.dataset.vxsGlass = "off"
    else delete root.dataset.vxsGlass
  })
  onCleanup(() => delete document.documentElement.dataset.vxsGlass)

  return null
}

export function useShellSidebar() {
  const store = () => stores().sidebar[0]
  // Any other change (⌘B, the toggle, Settings) ends a drag: what it sets is what shows.
  const set = (patch: Partial<SidebarState>) =>
    batch(() => {
      setPreview(undefined)
      if (patch.mode) setOpened(patch.mode === "expanded" && viewport() < SIDEBAR_NARROW)
      stores().sidebar[1]((state) => ({ ...state, ...patch }))
    })
  const stored = (): SidebarMode => (isSidebarMode(store().mode) ? store().mode : "expanded")
  /** What shows without a drag: in a very narrow window the rail stands in for the full sidebar. */
  const drawn = (): SidebarMode =>
    stored() === "expanded" && viewport() < SIDEBAR_NARROW && !opened() ? "rail" : stored()
  // A memo: a drag sets the preview every frame, and what reads only the mode (the command list) must not run again.
  const mode = createMemo(() => preview()?.mode ?? drawn())
  const width = () => drawnSidebarWidth(preview()?.width ?? store().width, viewport())
  return {
    mode,
    width,
    /** The column the sidebar takes, which is also the stage's left edge. */
    column: () => sidebarColumnWidth({ mode: mode(), width: width() }),
    setMode: (mode: SidebarMode) => set(mode === "expanded" ? { mode } : { mode, collapsed: mode }),
    setWidth: (width: number) => set({ width: clampSidebarWidth(width) }),
    /** What the toggle collapses to: Settings › Appearance, "When the sidebar is hidden". */
    collapsed: (): "rail" | "hidden" => (store().collapsed === "rail" ? "rail" : "hidden"),
    /** A sidebar that is collapsed now changes to the choice right away. */
    setCollapsed: (collapsed: "rail" | "hidden") =>
      set(stored() === "expanded" ? { collapsed } : { collapsed, mode: collapsed }),
    toggle: () => {
      if (drawn() !== stored()) return set({ mode: "expanded" })
      set(toggledSidebar({ mode: store().mode, collapsed: store().collapsed === "rail" ? "rail" : "hidden" }))
    },
    /** True from the resize handle's press to its release or cancel. */
    dragging: () => preview() !== undefined,
    preview: (next: SidebarPreview) => setPreview(next),
    cancel: () => setPreview(undefined),
    /**
     * Stores what a resize ended on. A full width is kept as the one to open to; a rail or hidden sidebar leaves that
     * width alone and becomes what the toggle goes back to. A resize that changed nothing on screen stores nothing: a
     * narrow window may draw less than was chosen.
     */
    settle: (next: SidebarPreview) => {
      if (next.mode !== "expanded") return set(next.mode === drawn() ? {} : { mode: next.mode, collapsed: next.mode })
      const from = stored()
      const same = next.width === undefined || next.width === drawnSidebarWidth(store().width, viewport())
      set({
        mode: next.mode,
        ...(same ? {} : { width: clampSidebarWidth(next.width!) }),
        ...(from === "expanded" ? {} : { collapsed: from }),
      })
    },
    ready: () => stores().ready(),
  }
}

export function useShellPinned() {
  const store = () => stores().pinned[0]
  const set = (keys: string[]) => stores().pinned[1]("keys", keys)
  return {
    keys: () => store().keys ?? [],
    isPinned: (server: string, session: string) => (store().keys ?? []).includes(pinKey(server, session)),
    pin: (server: string, session: string) => set(withPin(store().keys ?? [], pinKey(server, session))),
    unpin: (server: string, session: string) => set(withoutPin(store().keys ?? [], pinKey(server, session))),
    move: (server: string, session: string, index: number) =>
      set(movePin(store().keys ?? [], pinKey(server, session), index)),
  }
}

/** The Translucent sidebar switch (glass 50 on, 0 off). Settings › Appearance binds to this. */
export function useShellAppearance() {
  return {
    translucent: () => stores().appearance[0].translucent !== false,
    setTranslucent: (value: boolean) => stores().appearance[1]("translucent", value),
  }
}

export function useShellTree() {
  return stores().tree
}

/** The sidebar's row density: the View menu's, and Settings › Appearance binds to the same one. */
export function useShellDensity() {
  const view = () => ({ ...defaultView(), ...stores().tree[0].view })
  return {
    density: () => view().density,
    setDensity: (density: ViewOptions["density"]) => stores().tree[1]("view", { ...view(), density }),
  }
}
