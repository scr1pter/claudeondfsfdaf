// The app as the desktop starts it (packages/desktop/src/renderer/index.tsx): the real providers, the real start check
// and the real launch glass over it, on a fake desktop that writes down what it is asked. The web build has no start
// check, no updater, no logs and no crash reports, so the startup screens (U30B) cannot all be reached there.
//
// ?crash=1            a part of the app throws while it is drawn. &leak=1: a key and a password are in its message.
//                     &odd=1: what is thrown throws when it is read. &startup=1: the local server did not start.
// ?session=<path>     opens that address instead of Home
// ?hold=1             the desktop is still getting ready, as while the keychain asks; window.__startup.release() ends it
// ?fail=1             with hold: the glass gives up at once instead of after a minute
// ?web=1              no updater, logs, relaunch or computer name
// ?alone=1            no other server
// ?update=none|error|disabled|downloading
//                     what the update check answers (disabled: no updates in this build). Default: 2.0.1 is ready
import * as Sentry from "@sentry/solid"
import { createMemoryHistory, MemoryRouter, type BaseRouterProps } from "@solidjs/router"
import { createSignal, Show } from "solid-js"
import { render } from "solid-js/web"
import { AppBaseProviders, AppInterface } from "../../src/app"
import { useCommand } from "../../src/context/command"
import type { LaunchWindow } from "../../src/features/launch/launch-host"
import { scrubDiagnosticEvent } from "../../src/features/privacy/telemetry"
import { PlatformProvider, type Platform } from "../../src/context/platform"
import { ServerConnection } from "../../src/context/server"
import type { UpdaterState } from "../../src/updater"

declare global {
  interface Window {
    __startup?: { calls: string[]; release: () => void; menu?: (id: string) => void }
  }
}

const query = new URLSearchParams(location.search)
const on = (name: string) => query.get(name) === "1"
const calls: string[] = []
const [held, setHeld] = createSignal(on("hold"))
window.__startup = { calls, release: () => setHeld(false) }

// Crash reports are on, set up as entry.tsx does, and go nowhere: what would be sent is written down whole.
localStorage.setItem("vector.privacy.crash-diagnostics", "enabled")
if (!on("web"))
  Sentry.init({
    dsn: "https://public@localhost/1",
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend: scrubDiagnosticEvent,
    integrations: (all) =>
      all.filter((item) => !["Breadcrumbs", "GlobalHandlers", "BrowserSession"].includes(item.name)),
    transport: () => ({
      send: async (envelope) => {
        calls.push(`report ${JSON.stringify(envelope)}`)
        return {}
      },
      flush: async () => true,
    }),
  })

const [update, setUpdate] = createSignal<UpdaterState>({
  status: query.get("update") === "disabled" ? "disabled" : "idle",
})
const answers: Record<string, UpdaterState> = {
  none: { status: "up-to-date" },
  downloading: { status: "downloading", version: "2.0.1" },
  error: { status: "error", message: "The update server did not answer." },
}
const platform: Platform = {
  platform: on("web") ? "web" : "desktop",
  version: "2.0.0",
  openLink: () => {},
  back: () => {},
  forward: () => {},
  notify: async () => {},
  restart: async () => {
    calls.push("restart")
  },
  ...(on("web")
    ? {}
    : {
        os: "macos",
        exportDebugLogs: async () => {
          calls.push("logs")
          return "logs.zip"
        },
        recordFatalRendererError: async (input) => {
          calls.push(`recorded ${input.error}`)
        },
        updater: {
          state: update,
          check: async () => {
            calls.push("check")
            setUpdate({ status: "checking" })
            await new Promise((done) => setTimeout(done, 300))
            return setUpdate(answers[query.get("update") ?? ""] ?? { status: "ready", version: "2.0.1" })
          },
          install: async () => {
            calls.push("install")
          },
        },
      }),
} as Platform

// The board's own error (Onboarding.dc.html, DETAILS).
function thrown() {
  if (on("odd")) {
    const get = () => {
      throw new Error("unreadable")
    }
    return Object.defineProperties(new Error(), {
      message: { get },
      stack: { get },
      cause: { get },
      localServerStartup: { get },
    })
  }
  const error = new TypeError(
    on("leak")
      ? `Could not read https://you:hunter2-hunter2@localhost/data with ${["sk", "ant", "0123456789abcdefghijklmnop"].join("-")}`
      : "Cannot read properties of undefined (reading 'directory')",
  )
  error.stack = [
    `TypeError: ${error.message}`,
    "    at ProjectRows (src/components/workspace-navigation.tsx:412:38)",
    "    at WorkspaceNavigation (src/components/workspace-navigation.tsx:96:7)",
    "    at LayoutNew (src/pages/layout-new.tsx:6880:9)",
    "    at App (src/app.tsx:652:7)",
  ].join("\n")
  if (on("leak"))
    error.cause = new Error(
      `Refused: password: 'hunter2-cause', x-api-key: hunter2-header, ${["hunter2", "localhost.test"].join("@")}, /Users/hunter2/vector/a.ts:1:2`,
    )
  return on("startup") ? Object.assign(error, { localServerStartup: true }) : error
}

function Broken() {
  if (on("crash")) throw thrown()
  return null
}

const local: ServerConnection.Any = on("web")
  ? { type: "http", displayName: "Office server", http: { url: "http://127.0.0.1:4096" } }
  : { type: "sidecar", variant: "base", displayName: "Local Server", http: { url: "http://127.0.0.1:4096" } }
const other: ServerConnection.Any = {
  type: "http",
  displayName: "build-box",
  http: { url: "http://127.0.0.1:4097" },
}
const router = (props: BaseRouterProps) => {
  const history = createMemoryHistory()
  if (query.get("session")) history.set({ value: query.get("session")!, scroll: false, replace: true })
  return <MemoryRouter {...props} history={history} />
}

/** The desktop's own menu, as the renderer hands its commands to the app. */
function Menu() {
  const command = useCommand()
  window.__startup!.menu = (id) => command.menu(id)
  return null
}

render(
  () => (
    <PlatformProvider value={platform}>
      <AppBaseProviders>
        <Show when={!held()}>
          <AppInterface
            defaultServer={ServerConnection.key(local)}
            canonicalLocalServer={ServerConnection.key(local)}
            servers={on("alone") ? [local] : [local, other]}
            router={router}
            disableHealthCheck={on("crash")}
          >
            <Broken />
            <Menu />
          </AppInterface>
        </Show>
      </AppBaseProviders>
    </PlatformProvider>
  ),
  document.getElementById("root")!,
)

if (on("fail")) (window as unknown as LaunchWindow).__vectorLaunch?.fail()
