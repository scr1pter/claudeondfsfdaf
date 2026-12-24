// What registry callbacks (`run`, `open`, `visible`, `canOpen`, `render`) receive. The frame builds one FrameContext
// (frame/frame-context.ts); panels get it plus the session. Types only, so the registries stay pure and testable.
import type { ShellBridge } from "../frame/shell-bridge"
import type { VxsKey } from "../i18n"

export type FrameSidebarMode = "expanded" | "rail" | "hidden"

export interface FrameContext {
  /** Router navigation. */
  navigate(href: string): void
  /** Opens a stage place (`/place/<id>/<rest>`). */
  openPlace(id: string, rest?: string): void
  /**
   * Opens a side-panel pane from anywhere in the session view. False when it cannot open: no session, the pane's
   * `canOpen` says no, or a window under 768 px for the Browser and the cloud computer, which have a place of their
   * own there.
   */
  openPanel(id: string): boolean
  /** Runs an app command by id (the same as the desktop menu). */
  trigger(commandId: string): void
  /** True when a command with this id is registered and enabled now. */
  has(commandId: string): boolean
  sidebar: {
    mode(): FrameSidebarMode
    setMode(mode: FrameSidebarMode): void
    toggle(): void
  }
  overlays: {
    open(id: string, props?: Record<string, unknown>): void
    close(id: string): void
  }
  /** NewLayout's openers and data (frame/shell-bridge.tsx). */
  bridge: ShellBridge
  platform: {
    desktop: boolean
    os?: "macos" | "windows" | "linux"
    /** `prod`, `beta` or `dev`. */
    channel: string
  }
  /** The Signature flag itself (the dev toggle). */
  signature: { on(): boolean; set(on: boolean): void }
  /** Asks the Live strip or popover to open (⌘⇧L). The sidebar and header listen. */
  requestLive(): void
  /** Ordered sessions and projects the sidebar tree shows, for previous and next. */
  cycle(kind: "session" | "project", direction: 1 | -1): void
  pathname(): string
  t(key: VxsKey, params?: Record<string, string | number>): string
}

/** A panel callback also knows the session it is drawn for. */
export interface PanelContext extends FrameContext {
  session?: { id: string; directory: string; server?: string }
}
