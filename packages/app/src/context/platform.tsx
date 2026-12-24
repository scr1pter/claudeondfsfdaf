import { createSimpleContext } from "@vectordevai/ui/context"
import type { AsyncStorage, PersistenceSyncAPI, SyncStorage } from "@solid-primitives/storage"
import type { Accessor } from "solid-js"
import type { DesktopMenuAction } from "../desktop-menu"
import type { ServerConnection } from "./server"
import type { WslServersPlatform } from "../wsl/types"
import type { UpdaterPlatform } from "../updater"
import type { VectorAccountPlatform } from "../vector-account"
import type { Computer } from "@vectordevai/schema/computer"
import type { EverywherePreferenceWire } from "@vectordevai/core/everywhere/preferences"
import type { ReportsPlatform } from "../support-reports"
import type { PhoneAlertEvent } from "./settings"
import type { OpsMergeRequest, OpsRequest } from "../features/cloud/ops/ops-requests"
import type { HostedRequest } from "../features/cloud/hosted/hosted-requests"
import type { RemoteReviewAsk } from "./remote-review-ask"

type PickerPaths = string | string[] | null
type OpenDirectoryPickerOptions = { title?: string; multiple?: boolean }
type OpenAttachmentPickerOptions = {
  title?: string
  multiple?: boolean
  accept?: string[]
  extensions?: string[]
  defaultPath?: string
}
type SaveFilePickerOptions = { title?: string; defaultPath?: string }
type PlatformName = "web" | "desktop"
type DesktopOS = "macos" | "windows" | "linux"

/**
 * What a computer sends its phones (WP A41 implements it; the phone app opens it, packages/app/src/phone/alerts.ts).
 * `send` resolves whether the alert went: the desktop answers a send it could not make with `sent: false` rather than
 * rejecting.
 */
export type PhoneAlertsPlatform = {
  send(alert: { event: PhoneAlertEvent; title: string; route?: "sessions" | "approvals" }): Promise<{ sent: boolean }>
}

/**
 * Which of Codium's 80% usage alerts this computer has sent, kept by the desktop's main process for every window and
 * across restarts. `claim` is true for the one window that may send the alert `key` names; `release` gives back one that
 * did not go.
 */
export type UsageAlertsPlatform = {
  claim(key: string): Promise<boolean>
  release(key: string): Promise<void>
}

/** Vector Remote on this computer, as the desktop's main process reports it (WP A41; Settings → Remote is A42). */
export type RemoteStatus = {
  enabled: boolean
  state:
    | "off"
    | "ready"
    | "signed-out"
    | "connecting"
    | "online"
    | "paused"
    | "not-in-plan"
    | "unavailable"
    | "device-limit"
    | "fair-use"
    | "revoked"
    | "replaced"
    | "local-off"
  message?: string
  phones: { device: string; name: string; pairedAt: number; connected: boolean; watching: boolean }[]
  limit: number
  viewers: number
  pairing:
    | { state: "idle" }
    | { state: "waiting"; link: string; expiresAt: number }
    | { state: "confirm"; code: string; phone: string; expiresAt: number }
    | { state: "paired"; phone: string }
    | { state: "failed"; message: string }
}

export type { RemoteReviewAsk }

export type RemotePlatform = {
  status(): Promise<RemoteStatus>
  setEnabled(enabled: boolean): Promise<RemoteStatus>
  /** A pairing offer: `link` is what the QR code shows. */
  startPairing(): Promise<{ link: string; expiresAt: number; status: RemoteStatus }>
  /** The person saw the same six digits on the phone. */
  confirmPairing(code?: string): Promise<RemoteStatus>
  cancelPairing(): Promise<RemoteStatus>
  unpair(device: string): Promise<RemoteStatus>
  /** "Disconnect all phones": a new identity on this computer, and every relay connection closed. */
  disconnectAll(): Promise<RemoteStatus & { killed: boolean }>
  /** Whether a phone started a session's turn or the review that raised this ask. */
  isPhoneTurn(sessionIDs: string[], review?: RemoteReviewAsk): Promise<boolean>
  onChange(callback: (status: RemoteStatus) => void): () => void
}

/** What the desktop window has behind its page: macOS vibrancy, Windows 11 Mica, or nothing. */
export type WindowMaterial = "vibrancy" | "mica" | "solid"

export type WindowMaterialPlatform = {
  /** Says what the page wants. The answer comes through `onChange`, and again whenever the window changes by itself. */
  set(design: { signature: boolean; translucent: boolean }): Promise<void>
  onChange(callback: (material: WindowMaterial) => void): () => void
}

export type EverywherePreferencesPlatform = {
  read(): Promise<EverywherePreferenceWire.Result>
  update(input: EverywherePreferenceWire.Update): Promise<EverywherePreferenceWire.ChangeResult>
  onChange(callback: () => void): () => void
}

/** Brain Vault on this computer, as the desktop's main process reports it (WP A45). No key, code or content. */
export type VaultStatus = {
  /** The OS credential store can keep the vault key; without it no vault is made on this computer. */
  secure: boolean
  /** The nightly backup while the app is open. */
  enabled: boolean
  backend: "vector" | "github"
  githubRepo?: string
  hasVault: boolean
  running?: "backup" | "restore" | "forget" | "delete"
  last?: { version: string; at: number; files: number; sentBytes: number }
  error?: string
  warning?: string
  /** GitHub: the bytes the vault takes in the repository. */
  storedBytes?: number
  nextAt?: number
  /** Brain Vault has not started yet (the engine is not up); nothing else here is this computer's. */
  starting?: true
}

export type VaultResult = { ok: boolean; message: string; status: VaultStatus; code?: string }

export type VaultVersions =
  | {
      ok: true
      label: string
      snapshots: readonly { id: string; createdAt: number; bytes: number }[]
      usage?: { usedBytes: number; quotaBytes: number }
      storedBytes?: number
      readOnly?: boolean
      deleteAt?: number
      mine: boolean
      status: VaultStatus
    }
  | { ok: false; message: string; status: VaultStatus }

export type VaultRestoreResult = VaultResult & {
  needsCode?: boolean
  totals?: {
    restored: number
    active: number
    pinned: number
    waiting: number
    /** B10: learned skills and workflow insights brought back, each a proposal waiting for review. */
    skills: number
    insights: number
    known: number
    refused: number
    documents: number
    unreadable: number
    version: string
    newer: boolean
  }
}

export type VaultPlatform = {
  status(): Promise<VaultStatus>
  configure(input: { enabled?: boolean; backend?: "vector" | "github"; githubRepo?: string }): Promise<VaultResult>
  /** Backs up now; the first backup answers the new vault's recovery code once. */
  backup(): Promise<VaultResult>
  versions(): Promise<VaultVersions>
  /** Restores a version (the newest by default) with this computer's key, or with the recovery code. */
  restore(input: { version?: string; code?: string }): Promise<VaultRestoreResult>
  forget(version: string): Promise<VaultResult>
  /** Deletes the whole vault where backups go now. */
  remove(): Promise<VaultResult>
  onChange(callback: (status: VaultStatus) => void): () => void
}

/** Production checks through the desktop's main process (WP A50): Settings → Production. No token reaches the app. */
export type OpsPlatform = {
  /** One of the requests in features/cloud/ops/ops-requests.ts, answered with vectordev.ai's body or its refusal. */
  request(
    input: OpsRequest,
  ): Promise<
    { ok: true; body: Record<string, unknown> } | { ok: false; status?: number; code?: string; message: string }
  >
  /** A Ship Desk screenshot as a data URL (PNG or WebP only). */
  image(input: { card: string; n: number }): Promise<{ ok: true; src: string } | { ok: false; message: string }>
  /** Undo or Approve merged with the person's own GitHub sign-in, at the commit the card showed. */
  merge(input: OpsMergeRequest): Promise<{ ok: true; message: string } | { ok: false; code?: string; message: string }>
}

/** How the main process answers a cloud computer action; a refusal carries vectordev.ai's code and words. */
export type HostedActionResultLike = { ok: true } | { ok: false; status?: number; code?: string; message: string }

/** Where the Cloud computer pane draws the screen, in the app's own CSS pixels. */
export type HostedPaneBounds = { x: number; y: number; width: number; height: number }

/** What the computer's viewer page says; any words of its own that Vector does not know are `lost`. */
export type HostedPanePhase = "connecting" | "live" | "handed-back" | "ended" | "expired" | "lost"

export type HostedPaneState = {
  id: string
  mode: "view" | "control"
  phase: HostedPanePhase
  /** The side panel's shortcut was pressed on the screen: the app has the keyboard again. */
  returned?: boolean
}

/**
 * The live screen inside the Cloud computer pane (Signature): a native view the main process places over the pane.
 * The app names a run and a rectangle and hears a phase; the link and the computer's address stay in the main process.
 */
export type HostedPanePlatform = {
  /** Asks for a fresh link and shows it at `bounds`; a second call for the run replaces its view. */
  open(input: { id: string; mode: "view" | "control"; bounds: HostedPaneBounds }): Promise<HostedActionResultLike>
  place(input: { id: string; bounds: HostedPaneBounds; visible: boolean }): void
  /** Gives the screen the keyboard: only in control, and only while it shows. */
  focus(id: string): void
  close(id: string): void
  onChange(listener: (state: HostedPaneState) => void): () => void
}

/**
 * The cloud computer through the desktop's main process (WP A56): the composer's "Run on my cloud computer", the bar
 * above the composer and the live view window. No token reaches the app.
 */
export type HostedPlatform = {
  /** One of the requests in features/cloud/hosted/hosted-requests.ts, answered with vectordev.ai's body or its refusal. */
  request(
    input: HostedRequest,
  ): Promise<
    { ok: true; body: Record<string, unknown> } | { ok: false; status?: number; code?: string; message: string }
  >
  /** Opens the session's live view in its own sandboxed window: watch, or control during a take-over. */
  liveView(input: { id: string; mode: "view" | "control" }): Promise<HostedActionResultLike>
  /** Closes that window if it can type on the computer. Whether one was closed. Older desktops have none. */
  endControl?(id: string): Promise<boolean>
  /** The live screen beside the chat; a shell without it opens the window. */
  pane?: HostedPanePlatform
  /**
   * Asks for the session's files and opens the download in the browser once they are packed; `expiresAt` is when its
   * link stops working.
   */
  files(input: {
    id: string
  }): Promise<
    { ok: true; ready?: boolean; expiresAt?: number } | { ok: false; status?: number; code?: string; message: string }
  >
  /** Opens a job's pull request or a recording link in the browser. */
  open(input: {
    kind: "pull-request" | "recording"
    url: string
  }): Promise<{ ok: true } | { ok: false; message: string }>
}

export type FatalRendererErrorLog = {
  error: string
  url: string
  version?: string
  platform: PlatformName
  os?: DesktopOS
}

type PlatformBase = {
  /** App version */
  version?: string

  /** Open a URL in the default browser */
  openLink(url: string): void

  /** Open a local path in a local app (desktop only) */
  openPath?(path: string, app?: string): Promise<void>

  /** Restart the app  */
  restart(): Promise<void>

  /** This page handled these deep links, so a restart no longer opens the launch's copies again (desktop only) */
  deepLinksHandled?(urls: string[]): void

  /** Navigate back in history */
  back(): void

  /** Navigate forward in history */
  forward(): void

  /** Send a system notification (optional deep link) */
  notify(title: string, description?: string, href?: string, options?: { force?: boolean }): Promise<void>

  /** Open a native attachment picker and read selected files sequentially (desktop only) */
  openAttachmentPickerDialog?(
    opts: OpenAttachmentPickerOptions,
    onFile: (file: File) => Promise<unknown>,
  ): Promise<void>

  /** Resolve the native source path for a desktop File. */
  getPathForFile?(file: File): string

  /** Open a native save file picker dialog (desktop only) */
  saveFilePickerDialog?(opts?: SaveFilePickerOptions): Promise<string | null>

  /** Storage mechanism, defaults to localStorage */
  storage?: (name?: string) => SyncStorage | AsyncStorage

  /** Stable platform window identity for window-scoped persistence */
  windowID?: string

  /** This copy of the app shows one part of a session: the browser in its own window, or the chat over the page. */
  surface?: "browser" | "chat"

  /** Keeps a saved store the same in the main window and in a second copy of the app (desktop only). */
  syncStore?: (storage: string | undefined, key: string) => PersistenceSyncAPI | undefined

  /** Application-global desktop updater */
  updater?: UpdaterPlatform

  /** Desktop account status and sign-in; credentials stay in the main process. */
  vectorAccount?: VectorAccountPlatform

  /** Desktop app control; absent in web builds. Linux reports supported: false. */
  computer?: Computer.ComputerPlatform

  /**
   * Desktop only: the built-in engine deleted computer screenshots (retention or Delete all). The value is unchecked
   * here; the listener decodes it with ComputerScreenshotHistory.decode.
   */
  onComputerScreenshotsRemoved?(cb: (removal: unknown) => void): () => void

  /** Desktop only: the built-in engine stopped while Vector was running (not while it quits or restarts). */
  onEngineExited?(cb: () => void): () => void

  /** Bug reports this computer sent and what became of each (desktop only); the report ids stay in the main process. */
  reports?: ReportsPlatform

  /**
   * Alerts from this computer to the account's phones (desktop only; Remote's desktop half, WP A41, provides it): each
   * alert is encrypted end to end to the paired phones' alert keys before vectordev.ai relays it. Settings →
   * Notifications offers the phone events and quiet hours only where it exists.
   */
  phoneAlerts?: PhoneAlertsPlatform

  /** The memory of the 80% usage alerts sent (desktop only, like the plan read behind them). */
  usageAlerts?: UsageAlertsPlatform

  /** Vector Remote on this computer (desktop only; WP A41): pairing, the paired phones and "Disconnect all phones". */
  remote?: RemotePlatform
  everywherePreferences?: EverywherePreferencesPlatform

  /** Brain Vault on this computer (desktop only; WP A45): Settings → Memory → Backup and the nightly backup. */
  vault?: VaultPlatform

  /** Production checks (desktop only; WP A50): Settings → Production, with merges from the person's own GitHub sign-in. */
  ops?: OpsPlatform

  /** The cloud computer (desktop only; WP A56): "Run on my cloud computer", take-over and the live view window. */
  hosted?: HostedPlatform

  /** Saved remote-server passwords in the OS keychain (desktop only); set resolves false when none is available. */
  serverCredentials?: {
    get: (url: string) => Promise<{ username?: string; password: string } | null>
    set: (url: string, credential: { username?: string; password: string }) => Promise<boolean>
    delete: (url: string) => Promise<void>
  }

  /** Fetch override */
  fetch?: typeof fetch

  /** Get the configured default server URL (platform-specific) */
  getDefaultServer?(): Promise<ServerConnection.Key | null>

  /** Set the default server URL to use on app startup (platform-specific) */
  setDefaultServer?(url: ServerConnection.Key | null): Promise<void> | void

  /** Manage WSL sidecar servers (Electron on Windows only) */
  wslServers?: WslServersPlatform

  /** Parse markdown to HTML using native parser (desktop only, returns unprocessed code blocks) */
  parseMarkdown?(markdown: string): Promise<string>

  /** The system's own material behind the sidebar (desktop only; the main window). */
  windowMaterial?: WindowMaterialPlatform

  /** Webview zoom level (desktop only) */
  webviewZoom?: Accessor<number>

  /** Makes the window's zoom the new design's UI scaling; undefined gives today's zoom back, at 100 % (desktop only) */
  setWebviewZoom?(scale: number | undefined): void

  /** Get whether native pinch/Ctrl-scroll zoom gestures are enabled (desktop only) */
  getPinchZoomEnabled?(): Promise<boolean> | boolean

  /** Allow native pinch/Ctrl-scroll zoom gestures (desktop only) */
  setPinchZoomEnabled?(enabled: boolean): Promise<void> | void

  /** Get whether the daily usage counts check-in is on (desktop only) */
  getUsageSharing?(): Promise<boolean>

  /** Turn the daily usage counts check-in on or off (desktop only) */
  setUsageSharing?(enabled: boolean): Promise<void>

  /** Settings › Browser › Profile: the saved profile of Vector's own browser (desktop only). */
  browserProfile?: {
    remembers(): Promise<boolean>
    setRemember(remember: boolean): Promise<void>
    clear(): Promise<void>
  }

  /**
   * What Vector does when its last window closes (desktop only): see BackgroundMode. Nothing when this computer has no
   * tray, where the choice has no effect.
   */
  getBackgroundMode?(): Promise<BackgroundMode | undefined>

  /** Save what Vector does when its last window closes (desktop only) */
  setBackgroundMode?(mode: BackgroundMode): Promise<void>

  /** Run a desktop-only menu action from the app chrome */
  runDesktopMenuAction?(action: DesktopMenuAction): Promise<void> | void

  /** Check if an editor app exists (desktop only) */
  checkAppExists?(appName: string): Promise<boolean>

  /** Read image from clipboard (desktop only) */
  readClipboardImage?(): Promise<File | null>

  /** Export collected diagnostic logs (desktop only) */
  exportDebugLogs?(): Promise<string>

  /** Record a fatal renderer error in platform logs (desktop only) */
  recordFatalRendererError?(error: FatalRendererErrorLog): Promise<void>
}

export type Platform = PlatformBase &
  (
    | { platform: "web"; os?: never }
    | {
        platform: "desktop"
        os?: DesktopOS
        openDirectoryPickerDialog(opts?: OpenDirectoryPickerOptions): Promise<PickerPaths>
      }
  )

/**
 * Whether Vector keeps running in the tray once its last window closes: "auto" while a scheduled task is set or a run is
 * in progress (and always on macOS), "always", or "never" (a run already in progress still finishes first).
 */
export type BackgroundMode = "auto" | "always" | "never"

export const { use: usePlatform, provider: PlatformProvider } = createSimpleContext({
  name: "Platform",
  init: (props: { value: Platform }) => {
    return props.value
  },
})
