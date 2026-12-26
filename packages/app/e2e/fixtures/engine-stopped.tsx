// The whole app on a stand-in for the desktop, whose built-in engine stops when the page says so. ?server=other makes
// another computer's server the active one, ?stop=now stops the engine as soon as the app listens for it, and ?os=windows
// makes the stand-in a Windows one.
// window.engine.stop() is the desktop's report; window.engine.restarts counts what Restart asked of it.
import { render } from "solid-js/web"
import { AppBaseProviders, AppInterface } from "../../src/app"
import { PlatformProvider, type Platform } from "../../src/context/platform"
import { ServerConnection } from "../../src/context/server"

declare global {
  interface Window {
    engine: { stop(): void; restarts: number }
  }
}

const query = new URLSearchParams(location.search)
const listeners = new Set<() => void>()
window.engine = { stop: () => listeners.forEach((listener) => listener()), restarts: 0 }

const platform: Platform = {
  ...(query.get("os") === "windows"
    ? { platform: "desktop", os: "windows", openDirectoryPickerDialog: async () => null }
    : { platform: "web" }),
  openLink() {},
  back() {},
  forward() {},
  async notify() {},
  async restart() {
    window.engine.restarts++
  },
  onEngineExited: (listener) => {
    listeners.add(listener)
    if (query.get("stop") === "now") queueMicrotask(listener)
    return () => listeners.delete(listener)
  },
}

const builtin: ServerConnection.Any = {
  type: "sidecar",
  variant: "base",
  displayName: "This computer",
  http: { url: "http://127.0.0.1:4096" },
}
const other: ServerConnection.Any = { type: "http", http: { url: "https://build-box.example.com:4096" } }
const active = query.get("server") === "other" ? other : builtin

// The router reads the address: the app opens on Home.
history.replaceState(null, "", "/")
render(
  () => (
    <PlatformProvider value={platform}>
      <AppBaseProviders locale="en">
        <AppInterface
          defaultServer={ServerConnection.key(active)}
          canonicalLocalServer={ServerConnection.key(builtin)}
          servers={[builtin, other]}
          disableHealthCheck
        />
      </AppBaseProviders>
    </PlatformProvider>
  ),
  document.getElementById("root")!,
)
