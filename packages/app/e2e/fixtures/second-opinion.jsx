import { render } from "solid-js/web"
import { AppBaseProviders, AppInterface } from "../../src/app"
import { PlatformProvider } from "../../src/context/platform"
import { ServerConnection } from "../../src/context/server"

// The web App with a stand-in for the desktop's account bridge, for Settings > General's Second opinion row (WP A35).
// The row shows only when the bridge's Codium status says the signed-in account's plan includes Second opinion and
// vectordev.ai lists it (secondOpinionOffered). The web build has no account bridge, so this page adds one.
//
// ?plan= picks the status the bridge answers: signed-out, error (a failed read that still names the perk), absent (a
// plan without entitlements), off (secondOpinion false) or on (secondOpinion true). ?server= is the mocked engine and
// ?path= the App route to open, as the web App would open it. Codium status reads are counted on
// window.secondOpinionFixture. Nothing here reaches vectordev.ai: the bridge answers from these objects.
const query = new URLSearchParams(location.search)
const server = query.get("server") ?? "http://127.0.0.1:4096"
const plan = query.get("plan") ?? "signed-out"
const renewsAt = Date.UTC(2026, 10, 1, 12)

const signedIn = plan !== "signed-out"
const account = signedIn
  ? {
      authenticated: true,
      pending: false,
      name: "Ana Diaz",
      email: "ana@example.com",
      expiresAt: Date.now() + 86_400_000,
    }
  : { authenticated: false, pending: false }
const subscribed = {
  signedIn: true,
  enabled: true,
  access: true,
  plan: { id: "vector-50", name: "Pro", left: 0.64, renewsAt, cancelAtPeriodEnd: false, state: "active" },
  purchased: { bought: false },
  empty: false,
  low: false,
}
const codium = {
  "signed-out": {
    signedIn: false,
    enabled: false,
    access: false,
    purchased: { bought: false },
    empty: false,
    low: false,
  },
  error: {
    ...subscribed,
    error: "Vector could not load your Codium balance. Try again shortly.",
    entitlements: { secondOpinion: true },
  },
  absent: subscribed,
  off: { ...subscribed, entitlements: { secondOpinion: false } },
  on: { ...subscribed, entitlements: { secondOpinion: true } },
}[plan]

const state = { codiumReads: 0 }
window.secondOpinionFixture = state

const platform = {
  platform: "web",
  version: "e2e",
  openLink: () => undefined,
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  restart: async () => window.location.reload(),
  notify: async () => undefined,
  getDefaultServer: async () => ServerConnection.Key.make(server),
  setDefaultServer: () => undefined,
  vectorAccount: {
    status: async () => account,
    start: async () => account,
    cancel: async () => account,
    logout: async () => account,
    codium: async () => {
      state.codiumReads += 1
      return codium
    },
    onChange: () => () => undefined,
  },
}

// The App's router reads the address, so the page moves to the route it opens before the App starts.
const path = query.get("path")
if (path) history.replaceState(null, "", path)

render(
  () => (
    <PlatformProvider value={platform}>
      <AppBaseProviders>
        <AppInterface
          defaultServer={ServerConnection.Key.make(server)}
          servers={[{ type: "http", http: { url: server } }]}
          disableHealthCheck
        />
      </AppBaseProviders>
    </PlatformProvider>
  ),
  document.querySelector("#root"),
)
