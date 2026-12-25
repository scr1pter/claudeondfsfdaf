// Settings › Browser › Local servers: the repository's dev servers (screens/browser/dev-servers.ts) and whether each
// answers. One that does not run is started here as in the browser pane, in a terminal of its own; Stop is offered only
// for a server Vector itself started, here or there.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createEffect, createMemo, createResource, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useServerSDK } from "@/context/server-sdk"
import { runAway } from "@/context/terminal"
import { probePreviewUrl } from "@/pages/session/preview-panel"
import { oneClick, oneKey } from "@/utils/one-press"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import {
  beginningServer,
  setBeginningServer,
  setStartedServer,
  startedServer,
} from "../../screens/browser/control-store"
import { devServers, elsewhereOf, packageManager, startedOn, type DevServer } from "../../screens/browser/dev-servers"
import { endedThere, SLOW_MS } from "../../screens/browser/use-dev-servers"
import { useSettingsRepository, useTaskDirectory } from "../page-data"
import { SettingsCard, SettingsCardRow, SettingsSection } from "../parts"
import { startedUnder } from "./browser-model"

const POLL_MS = 2_000
/** A server elsewhere that ends sooner than this did not start. */
const SETTLE_MS = 3_000

export function LocalServers() {
  const ctx = useFrameContext()
  const sdk = useServerSDK()
  const repository = useSettingsRepository()
  const directory = useTaskDirectory()
  const [state, setState] = createStore({
    up: {} as Record<string, boolean>,
    /** The sample's server, which nothing here can stop. */
    stopped: {} as Record<string, boolean>,
  })
  const [found] = createResource(
    repository,
    async (directory) => {
      const client = sdk().ensureDirSdkContext(directory).client
      const [manifest, files] = await Promise.all([
        client.file.read({ path: "package.json" }).then(
          (result) => result.data,
          () => undefined,
        ),
        client.file.list({ path: "" }).then(
          (result) => (Array.isArray(result.data) ? result.data : []),
          () => [],
        ),
      ])
      const text = manifest?.type === "text" ? manifest.content : ""
      return {
        directory,
        servers: devServers(text),
        manager: packageManager(
          text,
          files.map((file) => file.name),
        ),
      }
    },
    { initialValue: undefined },
  )
  const list = createMemo(() => found.latest?.servers ?? [])
  // The task's own folder first: its Browser pane started the server there.
  const place = createMemo(() => elsewhereOf(sdk().server))
  const remembered = (key: string) => `${startedOn(sdk().server)}${key}`
  const startedHere = (server: DevServer) =>
    startedUnder([directory(), found.latest?.directory], server.script, (key) => startedServer(remembered(key)))
  const key = (server: DevServer) => `${found.latest?.directory}\n${server.script}`
  /** Where the Browser pane of the task that is open starts and looks for it. */
  const folder = () => directory() ?? found.latest?.directory
  const startId = (server: DevServer) => remembered(`${folder()}\n${server.script}`)
  // The sample draws the board's server as one Vector started, for the board comparison of the web build.
  const sample = () => !!signatureSample()?.settings?.desktopBrowser
  const ours = (server: DevServer) => !!startedHere(server) || (sample() && !state.stopped[key(server)])
  const up = (server: DevServer) => !!state.up[key(server)] && !(sample() && state.stopped[key(server)])
  const starting = (server: DevServer) => !!beginningServer(startId(server))

  const say = (title: string, duration = 2400) => showVxsToast({ title, variant: "pill", duration })
  const check = () =>
    list().forEach((server) => {
      const started = startedHere(server)
      const id = startId(server)
      const begun = beginningServer(id)
      // A server that ended by itself is not running, and is no longer there to stop.
      const ended = async () => {
        if (!started) return
        const context = sdk().ensureDirSdkContext(started.directory)
        if (!(await endedThere(context.client, started.terminal))) return
        if (startedServer(remembered(started.key)) !== started.terminal) return
        setStartedServer(remembered(started.key), undefined)
        if (!begun || beginningServer(id) !== begun) return
        setBeginningServer(id, undefined)
        say(ctx.t("vxs.browser.servers.startFailed", { name: server.name }), 4000)
      }
      const running = (address: string) => {
        if (!begun || beginningServer(id) !== begun) return
        setBeginningServer(id, undefined)
        say(ctx.t("vxs.settings.browser.servers.started", { name: server.name, address }))
      }
      const late = !!begun && Date.now() - begun.at > SLOW_MS
      // What answers on this computer says nothing of a repository elsewhere: its terminal there is asked for.
      if (place()) {
        void ended().then(() => {
          if (started && begun && Date.now() - begun.at > SETTLE_MS) return running(place() ?? "")
          if (late && beginningServer(id) === begun) setBeginningServer(id, undefined)
        })
        return
      }
      void probePreviewUrl(`http://localhost:${server.port}`).then((answers) => {
        setState("up", key(server), answers)
        if (answers) return running(`localhost:${server.port}`)
        void ended()
        if (!late || beginningServer(id) !== begun) return
        setBeginningServer(id, undefined)
        say(ctx.t("vxs.browser.servers.slow", { name: server.name }), 4000)
      })
    })
  createEffect(() => {
    if (list().length === 0) return
    check()
    const timer = setInterval(check, POLL_MS)
    onCleanup(() => clearInterval(timer))
  })

  const start = async (server: DevServer) => {
    const cwd = folder()
    const id = startId(server)
    if (!cwd || beginningServer(id) || startedServer(id)) return
    setBeginningServer(id, { at: Date.now(), open: false })
    const terminal = await runAway(sdk().ensureDirSdkContext(cwd).client, {
      title: server.name,
      command: found.latest?.manager ?? "npm",
      args: ["run", server.script],
      cwd,
    })
    if (terminal) {
      setState("stopped", key(server), false)
      return setStartedServer(id, terminal)
    }
    setBeginningServer(id, undefined)
    say(ctx.t("vxs.browser.servers.startFailed", { name: server.name }), 4000)
  }

  const stop = (server: DevServer) => {
    const started = startedHere(server)
    const gone = () => {
      setState("up", key(server), false)
      say(ctx.t("vxs.settings.browser.servers.stopSaid", { name: server.name }))
      if (!started) return setState("stopped", key(server), true)
      setStartedServer(remembered(started.key), undefined)
      setBeginningServer(remembered(started.key), undefined)
    }
    if (!started) return gone()
    const failed = () => say(ctx.t("vxs.settings.browser.servers.stopFailed", { name: server.name }), 4000)
    // Forgotten only once it is closed: a Stop that failed (another engine server is selected) keeps its button.
    void sdk()
      .ensureDirSdkContext(started.directory)
      .client.pty.remove({ ptyID: started.terminal }, { throwOnError: false })
      .then((result) => {
        // Gone already (the engine restarted, say) is as good as closed.
        if (!result.response?.ok && result.response?.status !== 404) return failed()
        gone()
      })
      .catch(() => failed())
  }

  const word = (server: DevServer) => {
    if (starting(server)) return ctx.t("vxs.browser.servers.starting")
    if (place())
      return ctx.t(ours(server) ? "vxs.settings.browser.servers.startedOn" : "vxs.settings.browser.servers.on", {
        server: place() ?? "",
      })
    return ctx.t(up(server) ? "vxs.settings.browser.servers.running" : "vxs.settings.browser.servers.stopped")
  }

  return (
    <Show when={repository()}>
      <SettingsSection title="vxs.settings.browser.servers" description={ctx.t("vxs.settings.browser.servers.text")}>
        <div data-u37="servers">
          <SettingsCard label={ctx.t("vxs.settings.browser.servers")}>
            <Show
              when={list().length > 0}
              fallback={
                <div data-u37="empty" role="listitem">
                  {ctx.t("vxs.settings.browser.servers.empty")}
                </div>
              }
            >
              <For each={list()}>
                {(server) => (
                  <SettingsCardRow
                    glyph={<TerminalGlyph />}
                    title={
                      <span data-u37="server">
                        <span data-part="name">{server.name}</span>
                        <span data-part="address">
                          localhost:{server.port} · {found.latest?.manager} {server.script}
                        </span>
                      </span>
                    }
                  >
                    <span data-u37="state" data-up={(place() ? ours(server) : up(server)) ? "" : undefined}>
                      <span data-part="dot" aria-hidden="true" />
                      {word(server)}
                    </span>
                    {/* One that runs and was started elsewhere is not Vector's to stop. */}
                    <Show when={ours(server) || !up(server)}>
                      <VxsButton
                        kind="ghost"
                        size={24}
                        aria-label={ctx.t(
                          ours(server)
                            ? "vxs.settings.browser.servers.stopNamed"
                            : "vxs.settings.browser.servers.startNamed",
                          { name: server.name },
                        )}
                        disabled={starting(server) && !ours(server)}
                        onKeyDown={oneKey}
                        onClick={oneClick(() => (ours(server) ? stop(server) : void start(server)))}
                      >
                        {ctx.t(
                          ours(server) ? "vxs.settings.browser.servers.stop" : "vxs.settings.browser.servers.start",
                        )}
                      </VxsButton>
                    </Show>
                  </SettingsCardRow>
                )}
              </For>
            </Show>
          </SettingsCard>
        </div>
      </SettingsSection>
    </Show>
  )
}

/** The board's glyph: a window with a prompt, drawn on a 20 box. */
function TerminalGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 8L8.64 10L6.5 12M10.93 12H13.5M2 18H18V2H2V18Z" />
    </svg>
  )
}
