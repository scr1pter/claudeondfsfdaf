// The Signature Vector everywhere page (U42B) on a stand-in desktop: the page is the app's own, but only the desktop
// app has the built-in engine and the settings it reads, and a web build has neither. ?offered makes the plan offer
// Vector everywhere, which no account does while VECTOR_EVERYWHERE_ENABLED is off; ?web is a web build. The saved
// settings are in sessionStorage, so they survive a reload.
import { MemoryRouter, Route, useLocation } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { EverywherePreferenceWire } from "@vectordevai/core/everywhere/preferences"
import { DialogProvider } from "@vectordevai/ui/context/dialog"
import "@vectordevai/ui/signature/styles"
import { createEffect, onMount, Suspense } from "solid-js"
import { render } from "solid-js/web"
import { CommandProvider } from "../../src/context/command"
import { GlobalProvider } from "../../src/context/global"
import { LanguageProvider } from "../../src/context/language"
import { PlatformProvider, type Platform } from "../../src/context/platform"
import { ProjectTrustProvider } from "../../src/context/project-trust"
import { ServerConnection, ServerProvider } from "../../src/context/server"
import { ServerSDKProvider } from "../../src/context/server-sdk"
import { ServerSyncProvider, useServerSync } from "../../src/context/server-sync"
import { SettingsProvider } from "../../src/context/settings"
import { afterPaint, launchScreen } from "../../src/features/launch/launch-bridge"
import EverywherePage from "../../src/signature/settings/pages/everywhere"
import "../../src/signature/settings/settings.css"
import "../../src/index.css"

// Vite injects the launch veil into every page, and only the app's own layout lifts it.
document.getElementById("vector-launch")?.remove()

const params = new URLSearchParams(location.search)
const saved = "everywhere-fixture"
const read = (): EverywherePreferenceWire.Snapshot =>
  JSON.parse(sessionStorage.getItem(saved) ?? '{"revision":0,"everywhere":{},"locked":[]}')
const writes: EverywherePreferenceWire.Update[] = []
Object.assign(window, { everywhereWrites: writes })
const listeners = new Set<() => void>()
const plan = {
  signedIn: true,
  enabled: true,
  access: true,
  listed: ["remote", "everywhere"],
  entitlements: { remote: { computers: 1 } },
}
const web: Platform = {
  platform: "web",
  openLink() {},
  async restart() {},
  back() {},
  forward() {},
  async notify() {},
}
const desktop = {
  ...web,
  platform: "desktop",
  os: "linux",
  async openDirectoryPickerDialog() {
    return "/vector/other"
  },
  remote: { status: async () => ({ enabled: false }), onChange: () => () => {} },
  vectorAccount: {
    status: async () => ({ authenticated: true }),
    codium: async () => (params.has("offered") ? plan : { ...plan, listed: [] }),
    onChange: () => () => {},
  },
  everywherePreferences: {
    async read() {
      return { version: 1, kind: "ready", snapshot: read() }
    },
    async update(request: EverywherePreferenceWire.Update) {
      writes.push(request)
      // A real save takes long enough for the browser to drop the focus of a control that is off meanwhile.
      await new Promise((done) => setTimeout(done, 120))
      if (request.revision !== read().revision) return { version: 1, kind: "stale" }
      const snapshot = { revision: request.revision + 1, everywhere: request.settings, locked: [] }
      sessionStorage.setItem(saved, JSON.stringify(snapshot))
      listeners.forEach((listener) => listener())
      return { version: 1, kind: "ready", snapshot }
    },
    onChange(callback: () => void) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
  },
} as unknown as Platform
const sidecar = { type: "sidecar", variant: "base", http: { url: location.origin } } satisfies ServerConnection.Sidecar
const key = ServerConnection.key(sidecar)
document.documentElement.dataset.shell = "signature"

function Fixture() {
  const sync = useServerSync()
  const route = useLocation()
  // Vite puts the launch screen over every page, and only NewLayout's LaunchReadyProbe lifts it. Send
  // the same ready signals for this page: its shell painted, no persisted settings, the engine and bootstrap answered.
  onMount(() => afterPaint(() => launchScreen.signal("shell")))
  launchScreen.signal("settings")
  createEffect(() => launchScreen.signal("engine", Boolean(sync().data.path.directory)))
  createEffect(() => launchScreen.signal("data", sync().ready))
  return (
    <main style={{ height: "100vh", overflow: "auto", background: "#191322" }}>
      <output aria-label="Fixture route" style={{ position: "fixed", bottom: "0", right: "0", opacity: "0" }}>
        {route.pathname}
      </output>
      <EverywherePage />
    </main>
  )
}

render(
  () => (
    <PlatformProvider value={params.has("web") ? web : desktop}>
      <LanguageProvider locale="en">
        <QueryClientProvider client={new QueryClient()}>
          <SettingsProvider>
            <DialogProvider>
              <CommandProvider>
                <ServerProvider defaultServer={key} canonicalLocalServer={key} servers={[sidecar]}>
                  <GlobalProvider>
                    <ServerSDKProvider>
                      <ServerSyncProvider>
                        <ProjectTrustProvider>
                          <MemoryRouter>
                            {/* Settings' own shell holds its pages in a Suspense with no fallback: whatever suspends blanks them. */}
                            <Route
                              path="/*fixture"
                              component={() => (
                                <Suspense>
                                  <Fixture />
                                </Suspense>
                              )}
                            />
                          </MemoryRouter>
                        </ProjectTrustProvider>
                      </ServerSyncProvider>
                    </ServerSDKProvider>
                  </GlobalProvider>
                </ServerProvider>
              </CommandProvider>
            </DialogProvider>
          </SettingsProvider>
        </QueryClientProvider>
      </LanguageProvider>
    </PlatformProvider>
  ),
  document.querySelector<HTMLDivElement>("#root")!,
)
