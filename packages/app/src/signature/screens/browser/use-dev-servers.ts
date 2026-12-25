// The Dev servers rows: the project's servers, whether each answers, and starting and stopping them. A server started
// here runs in a terminal tab of its own; one that already ran is not ours to stop, so its row opens it instead.
import { createEffect, createMemo, createResource, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useTerminal } from "@/context/terminal"
import { probePreviewUrl } from "@/pages/session/preview-panel"
import { held } from "@/utils/resource"
import { showToast } from "@/utils/toast"
import type { PanelContext } from "../../registry/context"
import { beginningServer, setBeginningServer, setStartedServer, startedServer } from "./control-store"
import { devServers, elsewhereOf, packageManager, startedOn, type DevServer } from "./dev-servers"

const POLL_MS = 1_000
export const SLOW_MS = 60_000
/** A server elsewhere that ends sooner than this did not start. */
const SETTLE_MS = 3_000
/** How often, and how many times, a restart looks whether the old server has let go of its port. */
const RELEASE_MS = 200
const RELEASE_TRIES = 15

/** Whether a terminal on the session's server is gone. One that could not be asked for is not. */
export const endedThere = (client: ReturnType<ReturnType<typeof useSDK>>["client"], terminal: string) =>
  client.pty.get({ ptyID: terminal }, { throwOnError: false }).then(
    (result) => result.response?.status === 404,
    () => false,
  )

export function createDevServers(input: {
  ctx: PanelContext
  /** The rows are on screen, so their dots must be right. */
  watch(): boolean
  /** `keys`: the user asked for it just now, so the page may have the keyboard. */
  open(url: string, keys: boolean): void
  /** The page may open here by itself once its server answers. */
  ready(): boolean
}) {
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const terminal = useTerminal()
  const language = useLanguage()
  const [state, setState] = createStore({
    up: {} as Record<string, boolean>,
    /** Stopped to be started again: "Starting…" from the press on. */
    restarting: {} as Record<string, boolean>,
  })
  const [project] = createResource(
    () => sdk().directory,
    async () => {
      const client = sdk().client
      const [manifest, files] = await Promise.all([
        client.file.read({ path: "package.json" }).then(
          (result) => result.data,
          () => undefined,
        ),
        client.file.list({ path: "" }).then(
          (result) => result.data ?? [],
          () => [],
        ),
      ])
      // An answer of another shape means "no servers found": an error in here would take the whole app down.
      const text = manifest?.type === "text" && typeof manifest.content === "string" ? manifest.content : ""
      const names = Array.isArray(files) ? files.flatMap((file) => (file?.name ? [file.name] : [])) : []
      return { servers: devServers(text), manager: packageManager(text, names) }
    },
  )
  const elsewhere = createMemo(() => elsewhereOf(serverSDK().server))
  const list = createMemo(() => held(project)?.servers ?? [])
  const key = (server: DevServer) => `${startedOn(serverSDK().server)}${sdk().directory}\n${server.script}`
  const address = (server: DevServer) => `localhost:${server.port}`

  // Nothing here can reach a server elsewhere, so its terminal is asked for: one that ended while nobody looked is gone.
  const checkThere = () =>
    list().forEach((server) => {
      const id = key(server)
      const tab = startedServer(id)
      const begun = beginningServer(id)
      const age = begun ? Date.now() - begun.at : 0
      if (!tab) {
        // The window that started it went away before it was answered.
        if (age > SLOW_MS) setBeginningServer(id, undefined)
        return
      }
      void endedThere(sdk().client, tab).then((ended) => {
        if (startedServer(id) !== tab) return
        if (ended) setStartedServer(id, undefined)
        if (!begun || beginningServer(id) !== begun) return
        if (ended || age > SETTLE_MS) setBeginningServer(id, undefined)
        if (ended) notStarted(server)
      })
    })
  const checkHere = () =>
    list().forEach((server) => {
      void probePreviewUrl(`http://${address(server)}`).then((up) => {
        const id = key(server)
        setState("up", id, up)
        const tab = startedServer(id)
        // The end of one started in Settings, or by a window that is gone, is told to nobody here.
        if (!up && tab)
          void endedThere(sdk().client, tab).then((ended) => {
            if (!ended || startedServer(id) !== tab) return
            const failed = !!beginningServer(id)
            setStartedServer(id, undefined)
            setBeginningServer(id, undefined)
            if (failed) notStarted(server)
          })
        const begun = beginningServer(id)
        if (!begun) return
        if (up) {
          setBeginningServer(id, undefined)
          if (begun.open && input.ready()) input.open(`http://${address(server)}`, false)
          return
        }
        if (Date.now() - begun.at < SLOW_MS) return
        setBeginningServer(id, undefined)
        showToast({
          title: input.ctx.t("vxs.browser.servers.slow", { name: server.name }),
          description: input.ctx.t("vxs.browser.servers.slow.detail"),
        })
      })
    })
  const check = () => (elsewhere() ? checkThere() : checkHere())
  createEffect(() => {
    if (list().length === 0) return
    if (!input.watch() && !list().some((server) => beginningServer(key(server)))) return
    check()
    const timer = setInterval(check, POLL_MS)
    onCleanup(() => clearInterval(timer))
  })

  const notStarted = (server: DevServer) =>
    showToast({ variant: "error", title: input.ctx.t("vxs.browser.servers.startFailed", { name: server.name }) })

  const start = async (server: DevServer, open: boolean) => {
    const id = key(server)
    if (beginningServer(id) || startedServer(id)) return
    setBeginningServer(id, { at: Date.now(), open })
    const ended: { tab?: string } = {}
    const tab = await terminal.run(
      {
        title: server.name,
        command: held(project)?.manager ?? "npm",
        args: ["run", server.script],
        cwd: sdk().directory,
      },
      () => {
        // The end of one that was restarted can be told after the next one began.
        if (ended.tab && startedServer(id) !== ended.tab) return
        // It ended before it ever answered, and nobody stopped it.
        const failed = !!beginningServer(id)
        setStartedServer(id, undefined)
        setBeginningServer(id, undefined)
        if (failed) notStarted(server)
      },
    )
    if (tab) {
      ended.tab = tab
      setStartedServer(id, tab)
      return
    }
    setBeginningServer(id, undefined)
    notStarted(server)
  }

  /** Whether it is stopped now. */
  const stop = async (server: DevServer) => {
    const id = key(server)
    const tab = startedServer(id)
    if (!tab) return false
    const result = await sdk()
      .client.pty.remove({ ptyID: tab }, { throwOnError: false })
      .catch(() => undefined)
    // Forgotten only once it is closed: a Stop that failed keeps its button. Gone already (the engine restarted, say)
    // is as good as closed.
    if (result?.response?.ok || result?.response?.status === 404) {
      setStartedServer(id, undefined)
      setBeginningServer(id, undefined)
      void terminal.close(tab).then(check)
      return true
    }
    showVxsToast({
      title: language.t("vxs.settings.browser.servers.stopFailed", { name: server.name }),
      variant: "pill",
      duration: 4000,
    })
    return false
  }

  /** Stops it, waits until its port is free (it would take the next one), and starts it where it was. */
  const restart = async (server: DevServer) => {
    const id = key(server)
    if (state.restarting[id] || !startedServer(id)) return
    setState("restarting", id, true)
    if (await stop(server)) {
      await freed(server, RELEASE_TRIES)
      await start(server, false)
    }
    setState("restarting", id, false)
  }
  const freed = async (server: DevServer, tries: number): Promise<void> => {
    if (elsewhere() || tries === 0 || !(await probePreviewUrl(`http://${address(server)}`))) return
    await new Promise((resolve) => setTimeout(resolve, RELEASE_MS))
    return freed(server, tries - 1)
  }

  return {
    rows: createMemo(() =>
      list().map((server) => {
        const id = key(server)
        return {
          name: server.name,
          port: `:${server.port}`,
          address: address(server),
          elsewhere,
          status: () => {
            if (beginningServer(id) || state.restarting[id]) return "starting"
            return (elsewhere() ? startedServer(id) : state.up[id]) ? "running" : "stopped"
          },
          /** Started from here, so it can be stopped from here. */
          ours: () => !!startedServer(id),
          /** The terminal it runs in, when it was started from here. */
          terminal: () => startedServer(id),
          start: (open: boolean) => void start(server, open),
          stop: () => void stop(server),
          restart: () => void restart(server),
          open: () => input.open(`http://${address(server)}`, true),
        }
      }),
    ),
    elsewhere,
    loading: () => project.loading,
  }
}
