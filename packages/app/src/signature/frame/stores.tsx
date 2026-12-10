// The frame's persisted stores, created once. <SignatureStores/> is mounted in app.tsx beside SignatureRootAttribute
// (inside SettingsProvider, above the router), so every route and the frame read the same stores. Before it mounts
// (fixtures, tests) the hooks fall back to in-memory stores with the defaults.
import { createEffect, createSignal, onCleanup } from "solid-js"
import { createStore, type SetStoreFunction } from "solid-js/store"
import { Persist, persisted } from "@/utils/persist"
import { useSignature } from "../flag"
import { movePin, pinKey, PINNED_KEY, withPin, withoutPin, type PinnedState } from "./pinned-store"
import {
  clampSidebarWidth,
  defaultSidebarState,
  isSidebarMode,
  LEGACY_WIDTH_KEY,
  migratedWidth,
  SIDEBAR_KEY,
  sidebarColumnWidth,
  toggledSidebar,
  type SidebarMode,
  type SidebarState,
} from "./sidebar-store"

export type AppearanceState = { translucent: boolean }
export const APPEARANCE_KEY = "shell.appearance"
export const APPEARANCE_STORAGE_KEY = `vector.global.dat:${APPEARANCE_KEY}`

type Stores = {
  sidebar: [SidebarState, SetStoreFunction<SidebarState>]
  pinned: [PinnedState, SetStoreFunction<PinnedState>]
  appearance: [AppearanceState, SetStoreFunction<AppearanceState>]
  ready: () => boolean
}

const fallback: Stores = {
  sidebar: createStore(defaultSidebarState()),
  pinned: createStore<PinnedState>({ keys: [] }),
  appearance: createStore<AppearanceState>({ translucent: true }),
  ready: () => true,
}
const [current, setCurrent] = createSignal<Stores>()
const stores = () => current() ?? fallback

/** Mount once, in app.tsx. Creates the stores, migrates the old width once, and sets html[data-vxs-glass]. */
export function SignatureStores() {
  const sidebar = persisted(Persist.global(SIDEBAR_KEY), createStore(defaultSidebarState()))
  const pinned = persisted(Persist.global(PINNED_KEY), createStore<PinnedState>({ keys: [] }))
  const appearance = persisted(Persist.global(APPEARANCE_KEY), createStore<AppearanceState>({ translucent: true }))
  const ready = () => sidebar[3]() && pinned[3]() && appearance[3]()
  setCurrent({
    sidebar: [sidebar[0], sidebar[1]],
    pinned: [pinned[0], pinned[1]],
    appearance: [appearance[0], appearance[1]],
    ready,
  })
  onCleanup(() => setCurrent(undefined))

  createEffect(() => {
    if (!sidebar[3]() || sidebar[0].migrated) return
    let raw: string | null | undefined
    try {
      raw = globalThis.localStorage?.getItem(LEGACY_WIDTH_KEY)
    } catch {}
    const width = migratedWidth(raw)
    sidebar[1]((state) => ({ ...state, migrated: true, ...(width ? { width } : {}) }))
  })

  // Translucent sidebar off draws the solid set (tokens.css). Only while the shell is on, so flag off leaves html as is.
  const signature = useSignature()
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
  const set = (patch: Partial<SidebarState>) => stores().sidebar[1]((state) => ({ ...state, ...patch }))
  return {
    mode: (): SidebarMode => (isSidebarMode(store().mode) ? store().mode : "expanded"),
    width: () => clampSidebarWidth(store().width),
    /** The column the sidebar takes, which is also the stage's left edge. */
    column: () =>
      sidebarColumnWidth({ mode: isSidebarMode(store().mode) ? store().mode : "expanded", width: store().width }),
    setMode: (mode: SidebarMode) => set(mode === "expanded" ? { mode } : { mode, collapsed: mode }),
    setWidth: (width: number) => set({ width: clampSidebarWidth(width) }),
    toggle: () =>
      set(toggledSidebar({ mode: store().mode, collapsed: store().collapsed === "rail" ? "rail" : "hidden" })),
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
