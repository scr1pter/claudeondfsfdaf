// The Dev servers rows: the project's servers, whether each answers, and starting and stopping them. A server started
// here runs in a terminal tab of its own; one that already ran is not ours to stop, so its row opens it instead.
import { createEffect, createMemo, createResource, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { useTerminal } from "@/context/terminal"
import { probePreviewUrl } from "@/pages/session/preview-panel"
import { showToast } from "@/utils/toast"
import type { PanelContext } from "../../registry/context"
import { setStartedServer, startedServer } from "./control-store"
import { devServers, packageManager, type DevServer } from "./dev-servers"

const POLL_MS = 1_000
const SLOW_MS = 60_000

export function createDevServers(input: {
  ctx: PanelContext
  /** The rows are on screen, so their dots must be right. */
  watch(): boolean
  open(url: string): void
  blank(): boolean
}) {
  const sdk = useSDK()
  const terminal = useTerminal()
  const [state, setState] = createStore({
    up: {} as Record<string, boolean>,
    /** When each start was asked for, and whether its page opens here once it answers. */
    starting: {} as Record<string, { at: number; open: boolean } | undefined>,
  })
  const [project] = createResource(
    () => sdk().directory,
    async () => {
      const client = sdk().client
      const [manifest, files] = await Promise.all([
        client.file.read({ path: "package.json" }).then((result) => result.data, () => undefined),
        client.file.list({ path: "" }).then((result) => result.data ?? [], () => []),
      ])
      const text = manifest?.type === "text" ? manifest.content : ""
      return { servers: devServers(text), manager: packageManager(text, files.map((file) => file.name)) }
    },
  )
  const list = createMemo(() => project.latest?.servers ?? [])
  const key = (server: DevServer) => `${sdk().directory}\n${server.script}`
  const address = (server: DevServer) => `localhost:${server.port}`

  const check = () =>
    list().forEach((server) => {
      void probePreviewUrl(`http://${address(server)}`).then((up) => {
        const id = key(server)
        setState("up", id, up)
        const begun = state.starting[id]
        if (!begun) return
        if (up) {
          setState("starting", id, undefined)
          if (begun.open && input.blank()) input.open(`http://${address(server)}`)
          return
        }
        if (Date.now() - begun.at < SLOW_MS) return
        setState("starting", id, undefined)
        showToast({
          title: input.ctx.t("vxs.browser.servers.slow", { name: server.name }),
          description: input.ctx.t("vxs.browser.servers.slow.detail"),
        })
      })
    })
  createEffect(() => {
    if (list().length === 0) return
    if (!input.watch() && !Object.values(state.starting).some(Boolean)) return
    check()
    const timer = setInterval(check, POLL_MS)
    onCleanup(() => clearInterval(timer))
  })

  const start = async (server: DevServer, open: boolean) => {
    const id = key(server)
    if (state.starting[id]) return
    setState("starting", id, { at: Date.now(), open })
    const tab = await terminal.run(
      {
        title: server.name,
        command: project.latest?.manager ?? "npm",
        args: ["run", server.script],
        cwd: sdk().directory,
      },
      () => {
        setStartedServer(id, undefined)
        setState("starting", id, undefined)
      },
    )
    if (tab) return setStartedServer(id, tab)
    setState("starting", id, undefined)
    showToast({ variant: "error", title: input.ctx.t("vxs.browser.servers.startFailed", { name: server.name }) })
  }

  return {
    rows: createMemo(() =>
      list().map((server) => {
        const id = key(server)
        return {
          name: server.name,
          port: `:${server.port}`,
          address: address(server),
          status: () => (state.starting[id] ? "starting" : state.up[id] ? "running" : "stopped"),
          /** Started from here, so it can be stopped from here. */
          ours: () => !!startedServer(id),
          start: (open: boolean) => void start(server, open),
          stop: () => {
            const tab = startedServer(id)
            if (!tab) return
            setStartedServer(id, undefined)
            void terminal.close(tab).then(check)
          },
          open: () => input.open(`http://${address(server)}`),
        }
      }),
    ),
    loading: () => project.loading,
  }
}
