// Doors: one opener for every place and overlay, whoever asks (a shortcut, a link, another screen, the old openers in
// pages/layout-new.tsx). `openDoor(id, props)` goes to the registered place or overlay with that id; until a unit adds
// its file, and always with the switch off, it opens today's surface instead. Nothing here loads the registries
// (NewLayout hands them over), so any part of the app may import this file.
import { createSignal, onCleanup, untrack, type Accessor } from "solid-js"
import { parseSettingsRest } from "../settings/search-index"

export type PlaceDoor =
  | "settings"
  | "vectorscope"
  | "agent-dashboard"
  | "connections"
  | "automations"
  | "artifacts"
  | "search"

export type OverlayDoor =
  | "coordinated-runs"
  | "launcher"
  | "review-sheet"
  | "walkthrough"
  | "getting-started"
  | "help-drawer"
  | "feedback"
  | "release-notes"
  | "palette"
  | "workflow"
  | "race"
  | "morning"
  | "cloud-jobs"
  | "mcp-sign-in"

export type DoorID = PlaceDoor | OverlayDoor

/** A place receives `rest` (what follows `/place/<id>/`; for Settings, the page). An overlay receives every prop. */
export type DoorProps = { rest?: string } & Record<string, unknown>

export type DoorHost = {
  /** The switch. Off: every door is today's surface. */
  on(): boolean
  hasPlace(id: string): boolean
  hasOverlay(id: string): boolean
  hasSettingsPage(id: string): boolean
  openPlace(id: string, rest?: string): void
  openOverlay(id: string, props: DoorProps): void
  closeOverlay(id: string): void
  /** The place on screen, if any. */
  place(): string | undefined
  overlayOpen(id: string): boolean
}

const [host, setHost] = createSignal<DoorHost>()

/** Called once by NewLayout. */
export function provideDoors(value: DoorHost) {
  setHost(() => value)
  onCleanup(() => setHost((current) => (current === value ? undefined : current)))
}

function doorKind(value: DoorHost | undefined, id: DoorID, rest?: string) {
  if (!value?.on()) return
  // Settings is built page by page: a page nobody has added yet still opens in today's dialog. Without a page it is
  // General, in both designs. A caller may name the page as today's dialog does ("computer" for "hands").
  if (value.hasPlace(id))
    return id === "settings" && !value.hasSettingsPage(parseSettingsRest(rest ?? "").page) ? undefined : "place"
  return value.hasOverlay(id) ? "overlay" : undefined
}

/** Opens the place or overlay with this id, or runs `today` while there is none. */
export function openDoor(id: DoorID, props: DoorProps = {}, today?: () => void) {
  untrack(() => {
    const current = host()
    const kind = doorKind(current, id, props.rest)
    if (kind === "place") return current?.openPlace(id, props.rest)
    if (kind === "overlay") return current?.openOverlay(id, props)
    today?.()
  })
}

/** True when `openDoor(id)` would open a place or an overlay rather than today's surface. */
export const hasDoor = (id: DoorID, rest?: string) => doorKind(host(), id, rest) !== undefined

/** True while the place or overlay with this id is on screen. */
export function doorOpen(id: DoorID) {
  const current = host()
  if (!current?.on()) return false
  return current.place() === id || current.overlayOpen(id)
}

export type DoorSurface = {
  /** On screen, in either design. */
  open: Accessor<boolean>
  /** Draw today's surface. */
  today: Accessor<boolean>
  show(props?: DoorProps): void
  hide(): void
}

/**
 * A surface NewLayout draws itself today (a drawer, a sheet, a panel) that a place or overlay file can take over. What
 * runs while it is open (polling, detection, focus) reads `open`, so it keeps running under the new one.
 */
export function createDoorSurface(id: DoorID): DoorSurface {
  const [today, setToday] = createSignal(false)
  return {
    open: () => today() || doorOpen(id),
    today,
    show: (props) => openDoor(id, props, () => setToday(true)),
    // A place is left by going somewhere else; only today's surface and an overlay can be closed.
    hide: () => {
      setToday(false)
      untrack(() => {
        if (host()?.overlayOpen(id)) host()?.closeOverlay(id)
      })
    },
  }
}

/** Settings pages that have another name in today's dialog, or no tab of their own there. */
const TODAY_TAB: Record<string, string> = {
  hands: "computer",
  appearance: "general",
  browser: "general",
  review: "general",
}

/** The tab of today's Settings dialog for a Settings page (`rest`). */
export function settingsTab(rest = "") {
  const page = parseSettingsRest(rest).page
  return TODAY_TAB[page] ?? page
}
