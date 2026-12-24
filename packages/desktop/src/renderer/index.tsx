// @refresh reload

import {
  ACCEPTED_FILE_EXTENSIONS,
  AppBaseProviders,
  AppInterface,
  detectLocale,
  handleNotificationClick,
  loadLocaleDict,
  observeTelemetryPreference,
  scrubDiagnosticEvent,
  telemetryEnabled,
  type Locale,
  type Platform,
  PlatformProvider,
  ServerConnection,
  useCommand,
  useWslServers,
} from "@vectordevai/app"
import * as Sentry from "@sentry/solid"
import type { AsyncStorage } from "@solid-primitives/storage"
import { createMemoryHistory, MemoryRouter, type BaseRouterProps } from "@solidjs/router"
import { createEffect, createMemo, createResource, onCleanup, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import pkg from "../../package.json"
import { t } from "./i18n"
import { initializationData, initializationReady } from "./initialization"
import { createStoreSync, readSurface, surfaceStorage } from "./surface"
import { subscribeUpdater } from "./updater-state"
import { resetZoom, setPinchZoomEnabled, setWebviewZoom, webviewZoom, zoomIn, zoomOut } from "./webview-zoom"
import { availableStartupServer, readyWslConnections } from "./wsl/connections"
import { openPathApplication } from "../main/open-path"
import { settingsFromWire } from "../main/computer-wire"
import type { ElectronAPI } from "../preload/types"
import "./styles.css"
import { Splash } from "@vectordevai/ui/logo"
import { useTheme } from "@vectordevai/ui/theme/context"

const root = document.getElementById("root")
if (import.meta.env.DEV && !(root instanceof HTMLElement)) {
  throw new Error(t("error.dev.rootNotFound"))
}

// Chromium emits this as a window error when layout settles over multiple
// frames. It is not actionable and can otherwise drown real renderer faults.
window.addEventListener(
  "error",
  (event) => {
    if (!event.message.startsWith("ResizeObserver loop")) return
    event.preventDefault()
    event.stopImmediatePropagation()
  },
  true,
)

let sentryStarted = false

const configureCrashDiagnostics = () => {
  if (!import.meta.env.VITE_SENTRY_DSN || !telemetryEnabled()) {
    if (sentryStarted) void Sentry.close(2_000)
    sentryStarted = false
    return
  }
  if (sentryStarted) return
  sentryStarted = true
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend: scrubDiagnosticEvent,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE ?? `desktop@${pkg.version}`,
    initialScope: {
      tags: {
        platform: "desktop",
      },
    },
    integrations: (integrations) => {
      return integrations.filter(
        (i) =>
          i.name !== "Breadcrumbs" &&
          !(
            import.meta.env.VITE_VECTOR_CHANNEL === "prod" &&
            (i.name === "GlobalHandlers" || i.name === "BrowserApiErrors")
          ),
      )
    },
  })
}

configureCrashDiagnostics()
observeTelemetryPreference(configureCrashDiagnostics)

const updater = subscribeUpdater(window.api.updater.subscribe)

const deepLinkEvent = "vector:deep-link"

// The browser in its own window, or the chat over the page: the same app with everything else left out.
const surface = readSurface(location.search)
const syncStore = createStoreSync(!!surface)
if (surface) document.documentElement.dataset.vxsSurface = surface.kind

type DesktopWindowState = {
  id?: string
}

const emitDeepLinks = (urls: string[]) => {
  if (urls.length === 0) return
  window.__VECTOR__ ??= {}
  const pending = window.__VECTOR__.deepLinks ?? []
  window.__VECTOR__.deepLinks = [...pending, ...urls]
  window.dispatchEvent(new CustomEvent(deepLinkEvent, { detail: { urls } }))
}

const listenForDeepLinks = () => {
  void window.api.consumeInitialDeepLinks().then((urls) => emitDeepLinks(urls))
  return window.api.onDeepLink((urls) => emitDeepLinks(urls))
}

function windowLastActiveUrlKey(windowID: string) {
  return `vector.desktop.window.${windowID}.last-active-url`
}

function getLastActiveUrl(windowID: string) {
  if (typeof localStorage !== "object") return "/"
  try {
    const value = localStorage.getItem(windowLastActiveUrlKey(windowID))
    if (value?.startsWith("/") && !value.startsWith("//")) return value
  } catch {}
  return "/"
}

function setLastActiveUrl(windowID: string, value: string) {
  if (typeof localStorage !== "object") return
  try {
    localStorage.setItem(windowLastActiveUrlKey(windowID), value)
  } catch {}
}

function DesktopMemoryRouter(props: BaseRouterProps & { windowID: string }) {
  const history = createMemoryHistory()
  if (surface) {
    history.set({ value: surface.route, replace: true, scroll: false })
    // This copy stays with its one session: a link to anywhere else opens in the window with the chat.
    const set: typeof history.set = (next) => {
      if (next.value.split(/[?#]/)[0] === surface.route) return history.set(next)
      void window.api.browserWindow.showChat(next.value).catch(() => undefined)
    }
    return <MemoryRouter {...props} history={{ ...history, set }} />
  }
  const initialUrl = getLastActiveUrl(props.windowID)
  if (initialUrl !== "/") history.set({ value: initialUrl, replace: true, scroll: false })
  onCleanup(history.listen((value) => setLastActiveUrl(props.windowID, value)))
  return <MemoryRouter {...props} history={history} />
}

const createPlatform = (windowState: DesktopWindowState): Platform => {
  const attachmentPaths = new WeakMap<File, string>()
  const os = (() => {
    const ua = navigator.userAgent
    if (ua.includes("Mac")) return "macos"
    if (ua.includes("Windows")) return "windows"
    if (ua.includes("Linux")) return "linux"
    return undefined
  })()

  const runDesktopMenuAction: Platform["runDesktopMenuAction"] = (action) => {
    switch (action) {
      case "view.resetZoom":
        resetZoom()
        return
      case "view.zoomIn":
        zoomIn()
        return
      case "view.zoomOut":
        zoomOut()
        return
    }

    return window.api.runDesktopMenuAction(action)
  }

  const storage = (() => {
    const cache = new Map<string, AsyncStorage>()

    const createStorage = (name: string) => {
      const api: AsyncStorage = {
        getItem: (key: string) => window.api.storeGet(name, key),
        setItem: (key: string, value: string) => window.api.storeSet(name, key, value),
        removeItem: (key: string) => window.api.storeDelete(name, key),
        clear: () => window.api.storeClear(name),
        key: async (index: number) => (await window.api.storeKeys(name))[index],
        getLength: () => window.api.storeLength(name),
        get length() {
          return api.getLength()
        },
      }
      return api
    }

    return (name = "default.dat") => {
      const cached = cache.get(name)
      if (cached) return cached
      const api = surface ? surfaceStorage(name, createStorage(name)) : createStorage(name)
      cache.set(name, api)
      return api
    }
  })()

  const wslServersApi = os === "windows" ? window.api.wslServers : undefined

  return {
    platform: "desktop",
    os,
    // Older preloads do not expose this API.
    computer: "computer" in window.api && window.api.computer ? desktopComputer(window.api.computer) : undefined,
    onComputerScreenshotsRemoved: window.api.onComputerScreenshotsRemoved
      ? (cb) => window.api.onComputerScreenshotsRemoved(cb)
      : undefined,
    onEngineExited: (cb) => window.api.onEngineExited(cb),
    version: pkg.version,
    windowID: windowState.id,
    surface: surface?.kind,
    syncStore,

    async openDirectoryPickerDialog(opts) {
      return window.api.openDirectoryPicker({
        multiple: opts?.multiple ?? false,
        title: opts?.title ?? t("desktop.dialog.chooseFolder"),
      })
    },

    async openAttachmentPickerDialog(opts, onFile) {
      const result = await window.api.openFilePicker({
        multiple: opts?.multiple ?? false,
        title: opts?.title ?? t("desktop.dialog.chooseFile"),
        defaultPath: opts?.defaultPath,
        extensions: opts?.extensions ?? ACCEPTED_FILE_EXTENSIONS,
      })
      if (!result) return
      try {
        for (const file of result.files) {
          const selected = new File([await window.api.readPickedFile(result.token, file.path)], file.name)
          attachmentPaths.set(selected, file.path)
          await onFile(selected)
        }
      } finally {
        await window.api.releasePickedFiles(result.token)
      }
    },

    getPathForFile(file) {
      return attachmentPaths.get(file) ?? window.api.getPathForFile(file)
    },

    async saveFilePickerDialog(opts) {
      return window.api.saveFilePicker({
        title: opts?.title ?? t("desktop.dialog.saveFile"),
        defaultPath: opts?.defaultPath,
      })
    },

    openLink(url: string) {
      window.api.openLink(url)
    },
    async openPath(path: string, app?: string) {
      const application = openPathApplication(app)
      if (app && !application) throw new Error("Vector rejected an unsupported application.")
      return window.api.openPath(path, application)
    },

    back() {
      window.history.back()
    },

    forward() {
      window.history.forward()
    },

    storage,

    updater: {
      state: updater.state,
      check: () => window.api.updater.check(),
      install: () => window.api.updater.install(),
    },

    vectorAccount: window.api.vectorAccount,
    reports: window.api.reports,
    remote: window.api.remote,
    everywherePreferences: window.api.everywherePreferences,
    vault: window.api.vault,
    ops: window.api.ops,
    hosted: window.api.hosted,
    // The main process's answer says whether the alert went (remote-notify.ts); sendPhoneAlert reads it.
    phoneAlerts: window.api.phoneAlerts,
    usageAlerts: window.api.usageAlerts,
    serverCredentials: window.api.serverCredentials,

    exportDebugLogs: () => window.api.exportDebugLogs(),

    recordFatalRendererError: (error) => window.api.recordFatalRendererError(error),

    restart: async () => {
      await window.api.killSidecar().catch(() => undefined)
      window.api.relaunch()
    },

    deepLinksHandled: (urls) => window.api.deepLinksHandled(urls),

    notify: async (title, description, href, options) => {
      // The main window says it once.
      if (surface) return
      const focused = await window.api.getWindowFocused().catch(() => document.hasFocus())
      if (focused && !options?.force) return

      const notification = new Notification(title, {
        body: description ?? "",
        // Bundled with the app (app/public), so a notification reaches no server; Vector Local blocks site assets.
        icon: new URL("/favicon-96x96-v3.png", location.href).href,
      })
      notification.onclick = () => {
        void window.api.showWindow()
        void window.api.setWindowFocus()
        handleNotificationClick(href)
        notification.close()
      }
    },

    fetch: (input, init) => {
      if (input instanceof Request) return fetch(input)
      return fetch(input, init)
    },

    getDefaultServer: async () => {
      const url = await window.api.getDefaultServerUrl().catch(() => null)
      if (!url) return null
      return ServerConnection.Key.make(url)
    },

    setDefaultServer: async (url: string | null) => {
      await window.api.setDefaultServerUrl(url)
    },

    wslServers: wslServersApi,

    parseMarkdown: (markdown: string) => window.api.parseMarkdownCommand(markdown),

    webviewZoom,
    setWebviewZoom,
    // A second copy of the app is no main window and never sees through. Older preloads do not expose this API.
    windowMaterial: surface ? undefined : window.api.windowMaterial,

    getPinchZoomEnabled: () => window.api.getPinchZoomEnabled(),

    getUsageSharing: () => window.api.getUsageSharing(),

    setUsageSharing: (enabled) => window.api.setUsageSharing(enabled),

    browserProfile: {
      remembers: () => window.api.browserData.sites().then((kept) => kept.remember),
      setRemember: (remember) => window.api.browserData.remember(remember).then(() => {}),
      clear: () => window.api.browserData.clear().then(() => {}),
    },
    getBackgroundMode: () => window.api.getBackgroundMode(),

    setBackgroundMode: (mode) => window.api.setBackgroundMode(mode),

    setPinchZoomEnabled,

    runDesktopMenuAction,

    checkAppExists: async (appName: string) => {
      const application = openPathApplication(appName)
      return application ? window.api.checkAppExists(application) : false
    },

    async readClipboardImage() {
      const image = await window.api.readClipboardImage().catch(() => null)
      if (!image) return null
      const blob = new Blob([image.buffer], { type: "image/png" })
      return new File([blob], `pasted-image-${Date.now()}.png`, {
        type: "image/png",
      })
    },
  }
}

/**
 * The app's `platform.computer` over the preload's API. Each method is mapped explicitly (the preload object is a
 * context-bridge copy), and settings arrive with their company rules as pairs, rebuilt here as the Map the app reads.
 */
function desktopComputer(api: ElectronAPI["computer"]): NonNullable<Platform["computer"]> {
  return {
    supported: api.supported === true,
    status: () => api.status(),
    state: () => api.state(),
    onState: (cb) => api.onState(cb),
    command: (command, arg) => api.command(command, arg),
    prefs: () => api.prefs().then(settingsFromWire),
    setPrefs: (patch) => api.setPrefs(patch).then(settingsFromWire),
    permissions: () => api.permissions(),
    recheck: () => api.recheck(),
    inputSetup: (action) =>
      api.inputSetup ? api.inputSetup(action) : Promise.reject(new Error("Input setup is unavailable.")),
    onSetupRequest: (cb) => api.onSetupRequest?.(cb) ?? (() => {}),
    openPane: (id) => api.openPane(id),
    reset: (id) => api.reset(id),
    apps: (query) => api.apps(query),
    removeAlways: (key) => api.removeAlways(key),
    removeAllAlways: () => api.removeAllAlways(),
    block: (app) => api.block(app),
    unblock: (key) => api.unblock(key),
    deleteScreenshots: () => api.deleteScreenshots(),
    appearance: (skin) => (api.appearance ? api.appearance(skin) : Promise.resolve()),
  }
}

// A Hands notification names its conversation by the app's own session path, nothing else.
window.api.onComputerOpen?.((href) => {
  if (typeof href === "string" && /^\/[A-Za-z0-9_-]{1,8192}\/session\/[A-Za-z0-9_-]{1,128}$/.test(href))
    handleNotificationClick(href)
})

let menuTrigger = null as null | ((id: string) => void)
window.api.onMenuCommand((id) => {
  menuTrigger?.(id)
})
if (!surface) listenForDeepLinks()

function LoadingSplash() {
  return (
    <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base">
      <Splash class="w-16 h-20 opacity-50 animate-pulse" />
    </div>
  )
}

function DesktopRoot(props: { windowState: DesktopWindowState }) {
  const platform = createPlatform(props.windowState)
  // Vector's language follows the computer, never a language saved by an earlier version. Its dictionary loads before
  // the first render so the window never shows English first.
  const loadLocale = async () => {
    const next = detectLocale()
    if (next !== "en") await loadLocaleDict(next)
    return next satisfies Locale
  }

  const [windowCount] = createResource(() => window.api.getWindowCount())

  // Fetch sidecar credentials (available immediately, before health check)
  const [sidecar] = createResource(() => window.api.awaitInitialization())

  const [defaultServer] = createResource(() => platform.getDefaultServer?.())
  const [locale] = createResource(loadLocale)
  const [updaterSettled] = createResource(() => updater.settled)
  const router = (props: BaseRouterProps) => (
    <DesktopMemoryRouter {...props} windowID={platform.windowID ?? "browser"} />
  )

  function handleClick(e: MouseEvent) {
    // A citation, or a link its own screen has opened already.
    if (e.defaultPrevented) return
    const link = (e.target as HTMLElement).closest("a.external-link") as HTMLAnchorElement | null
    if (link?.href) {
      e.preventDefault()
      platform.openLink(link.href)
    }
  }

  function Inner() {
    const cmd = useCommand()
    menuTrigger = (id) => cmd.menu(id)

    const theme = useTheme()

    createEffect(() => {
      theme.themeId()
      theme.mode()
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--background-base").trim()
      if (bg) {
        void window.api.setBackgroundColor(bg)
      }
    })

    return null
  }

  function App() {
    const wslServers = useWslServers()
    const ready = createMemo(
      () =>
        !defaultServer.loading &&
        !sidecar.loading &&
        !windowCount.loading &&
        !locale.loading &&
        !updaterSettled.loading,
    )
    const servers = createMemo(() => {
      const data = initializationData(sidecar)
      const list: ServerConnection.Any[] = []
      if (data) {
        list.push({
          displayName: "Local Server",
          type: "sidecar",
          variant: "base",
          http: {
            url: data.url,
            username: data.username ?? undefined,
            password: data.password ?? undefined,
          },
        })
      }
      list.push(...readyWslConnections(wslServers.data))
      return list
    })
    const effectiveDefaultServer = createMemo(() =>
      ServerConnection.Key.make(availableStartupServer(defaultServer.latest, wslServers.data)),
    )

    return (
      <Show when={ready()} fallback={<LoadingSplash />}>
        <Show when={effectiveDefaultServer()} keyed>
          {(key) => (
            <AppInterface defaultServer={key} servers={servers()} router={router}>
              <Inner />
            </AppInterface>
          )}
        </Show>
      </Show>
    )
  }

  onMount(() => {
    document.addEventListener("click", handleClick)
    onCleanup(() => {
      document.removeEventListener("click", handleClick)
    })
  })

  return (
    <PlatformProvider value={platform}>
      <AppBaseProviders locale={locale.latest}>
        <Show when={true}>{(_) => <App />}</Show>
      </AppBaseProviders>
    </PlatformProvider>
  )
}

render(() => {
  const [windowState] = createResource(async () => {
    // A second copy is no main window, and the chat card would be told the id of the window it floats in.
    if (surface) return { id: `surface-${surface.kind}` }
    const api = window.api as typeof window.api & {
      getWindowID?: () => Promise<string>
    }
    return { id: await api.getWindowID?.() }
  })

  return (
    <Show when={windowState.latest} fallback={<LoadingSplash />} keyed>
      {(state) => <DesktopRoot windowState={state} />}
    </Show>
  )
}, root!)
