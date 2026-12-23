import { MemoryRouter, Route } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { EverywherePreferenceWire } from "@vectordevai/core/everywhere/preferences"
import { DialogProvider } from "@vectordevai/ui/context/dialog"
import { createEffect, onMount } from "solid-js"
import { render } from "solid-js/web"
import { EverywhereView } from "../../src/signature/settings/pages/everywhere-view"
import { GlobalProvider } from "../../src/context/global"
import { LanguageProvider } from "../../src/context/language"
import { PlatformProvider, type Platform } from "../../src/context/platform"
import { ProjectTrustProvider } from "../../src/context/project-trust"
import { ServerConnection, ServerProvider } from "../../src/context/server"
import { ServerSDKProvider } from "../../src/context/server-sdk"
import { ServerSyncProvider, useServerSync } from "../../src/context/server-sync"
import { afterPaint, launchScreen } from "../../src/features/launch/launch-bridge"
import "../../src/index.css"

// The page's own sheet is scoped to the Signature shell.
document.documentElement.setAttribute("data-shell", "signature")

const database = { writes: [] as EverywherePreferenceWire.Update[] }
Object.assign(window, { everywherePreferenceFixture: database })
let snapshot: EverywherePreferenceWire.Snapshot = { revision: 0, everywhere: {}, locked: [] }
const listeners = new Set<() => void>()
const platform: Platform = {
  platform: "desktop",
  openLink() {},
  async restart() {},
  back() {},
  forward() {},
  async notify() {},
  vectorAccount: {
    async codium() {
      return { signedIn: true, access: true, listed: ["everywhere", "remote"], remote: { computers: 1 } }
    },
  } as unknown as NonNullable<Platform["vectorAccount"]>,
  remote: {
    async status() {
      return { enabled: true, state: "online" }
    },
    onChange: () => () => {},
  } as unknown as NonNullable<Platform["remote"]>,
  async openDirectoryPickerDialog() {
    return "/vector/other"
  },
  everywherePreferences: {
    async read() {
      return { version: 1, kind: "ready", snapshot }
    },
    async update(request) {
      database.writes.push(request)
      if (database.writes.length === 1) return { version: 1, kind: "cancelled" }
      if (request.revision !== snapshot.revision) return { version: 1, kind: "stale" }
      snapshot = { revision: snapshot.revision + 1, everywhere: request.settings, locked: [] }
      listeners.forEach((listener) => listener())
      return { version: 1, kind: "ready", snapshot }
    },
    onChange(callback) {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
  },
}
const sidecar = { type: "sidecar", variant: "base", http: { url: location.origin } } satisfies ServerConnection.Sidecar
const key = ServerConnection.key(sidecar)

function Fixture() {
  const sync = useServerSync()
  // Vite puts the launch screen over every page, and only NewLayout's LaunchReadyProbe lifts it. Send
  // the same ready signals for this page: its shell painted, no persisted settings, the engine and bootstrap answered.
  onMount(() => afterPaint(() => launchScreen.signal("shell")))
  launchScreen.signal("settings")
  createEffect(() => launchScreen.signal("engine", Boolean(sync().data.path.directory)))
  createEffect(() => launchScreen.signal("data", sync().ready))
  return <EverywhereView />
}

render(
  () => (
    <PlatformProvider value={platform}>
      <LanguageProvider locale="en">
        <QueryClientProvider client={new QueryClient()}>
          <DialogProvider>
            <ServerProvider defaultServer={key} canonicalLocalServer={key} servers={[sidecar]}>
              <GlobalProvider>
                <ServerSDKProvider>
                  <ServerSyncProvider>
                    <ProjectTrustProvider>
                      <MemoryRouter>
                        <Route path="/*fixture" component={Fixture} />
                      </MemoryRouter>
                    </ProjectTrustProvider>
                  </ServerSyncProvider>
                </ServerSDKProvider>
              </GlobalProvider>
            </ServerProvider>
          </DialogProvider>
        </QueryClientProvider>
      </LanguageProvider>
    </PlatformProvider>
  ),
  document.querySelector<HTMLDivElement>("#root")!,
)
