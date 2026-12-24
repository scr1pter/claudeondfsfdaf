// Settings › Browser › Local servers: the repository's dev servers (screens/browser/dev-servers.ts) and whether each
// answers. Stop is offered only for a server Vector itself started, from the browser pane, in a terminal of its own.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createEffect, createMemo, createResource, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useServerSDK } from "@/context/server-sdk"
import { probePreviewUrl } from "@/pages/session/preview-panel"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { setBeginningServer, setStartedServer, startedServer } from "../../screens/browser/control-store"
import { devServers, elsewhereOf, packageManager, startedOn, type DevServer } from "../../screens/browser/dev-servers"
import { endedThere } from "../../screens/browser/use-dev-servers"
import { useSettingsRepository, useTaskDirectory } from "../page-data"
import { SettingsCard, SettingsCardRow, SettingsSection } from "../parts"
import { startedUnder } from "./browser-model"

const POLL_MS = 2_000

export function LocalServers() {
  const ctx = useFrameContext()
  const sdk = useServerSDK()
  const repository = useSettingsRepository()
  const directory = useTaskDirectory()
  const [state, setState] = createStore({
    up: {} as Record<string, boolean>,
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
  // The sample draws the board's server as one Vector started, for the board comparison of the web build.
  const ours = (server: DevServer) =>
    !state.stopped[key(server)] && !!(startedHere(server) || signatureSample()?.settings?.desktopBrowser)

  const check = () =>
    list().forEach((server) => {
      // What answers on this computer says nothing of a repository elsewhere: its terminal there is asked for.
      if (place()) {
        const started = startedHere(server)
        if (!started) return
        const id = remembered(started.key)
        void endedThere(sdk().ensureDirSdkContext(started.directory).client, started.terminal).then((ended) => {
          if (ended && startedServer(id) === started.terminal) setStartedServer(id, undefined)
        })
        return
      }
      void probePreviewUrl(`http://localhost:${server.port}`).then((up) => setState("up", key(server), up))
    })
  createEffect(() => {
    if (list().length === 0) return
    check()
    const timer = setInterval(check, POLL_MS)
    onCleanup(() => clearInterval(timer))
  })

  const stop = (server: DevServer) => {
    const id = key(server)
    const started = startedHere(server)
    const gone = () => {
      setState("stopped", id, true)
      if (!started) return
      setStartedServer(remembered(started.key), undefined)
      setBeginningServer(remembered(started.key), undefined)
    }
    if (!started) return gone()
    const failed = () =>
      showVxsToast({
        title: ctx.t("vxs.settings.browser.servers.stopFailed", { name: server.name }),
        variant: "pill",
        duration: 4000,
      })
    // Forgotten only once it is closed: a Stop that failed (another engine server is selected) keeps its button.
    void sdk()
      .ensureDirSdkContext(started.directory)
      .client.pty.remove({ ptyID: started.terminal }, { throwOnError: false })
      .then((result) => {
        // Gone already (the engine restarted, say) is as good as closed.
        if (!result.response?.ok && result.response?.status !== 404) return failed()
        gone()
        check()
      })
      .catch(() => failed())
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
                    <Show
                      when={!place()}
                      fallback={
                        <span data-u37="state" data-up={ours(server) ? "" : undefined}>
                          <span data-part="dot" aria-hidden="true" />
                          {ctx.t(
                            ours(server) ? "vxs.settings.browser.servers.startedOn" : "vxs.settings.browser.servers.on",
                            { server: place() ?? "" },
                          )}
                        </span>
                      }
                    >
                      <span data-u37="state" data-up={state.up[key(server)] ? "" : undefined}>
                        <span data-part="dot" aria-hidden="true" />
                        {ctx.t(
                          state.up[key(server)]
                            ? "vxs.settings.browser.servers.running"
                            : "vxs.settings.browser.servers.stopped",
                        )}
                      </span>
                    </Show>
                    <Show when={ours(server)}>
                      <VxsButton
                        kind="ghost"
                        size={24}
                        aria-label={ctx.t("vxs.settings.browser.servers.stopNamed", { name: server.name })}
                        onClick={() => stop(server)}
                      >
                        {ctx.t("vxs.settings.browser.servers.stop")}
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
