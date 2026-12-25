// "Could not reach This Mac": the start check found no server that answers. It asks again every second, and offers the
// other servers. The check itself, its retry and the switch are app.tsx's ConnectionGate.
import { createMemo, For, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { LaunchYield } from "@/features/launch/launch-yield"
import { useHostName } from "@/signature/composer/where-chips"
import { focusIsFree, StartupScreen } from "./startup-screen"

export function StartupUnreachable(props: {
  onRetry: () => void
  onServerSelected: (key: ServerConnection.Key) => void
  /** The page is back because the server picked here failed too: the keyboard goes back to the servers. */
  returned: boolean
}) {
  const language = useLanguage()
  const server = useServer()
  const hostName = useHostName()
  // The desktop's own engine is this computer; every other server goes by its own name.
  const name = (conn: ServerConnection.Any) =>
    ServerConnection.builtin(conn) ? hostName(conn).label : serverName(conn)
  const others = () => server.list.filter((conn) => ServerConnection.key(conn) !== server.key)
  // The name stands out, wherever the language puts it in the line.
  const token = "\u0000server\u0000"
  const line = createMemo(() => language.t("app.server.unreachable", { server: token }).split(token))

  const timer = setInterval(() => props.onRetry(), 1000)
  onCleanup(() => clearInterval(timer))
  const refs: { servers?: HTMLDivElement } = {}
  onMount(() => {
    if (props.returned && focusIsFree()) refs.servers?.querySelector("button")?.focus({ preventScroll: true })
  })

  return (
    <StartupScreen name="unreachable">
      <LaunchYield reason="unreachable" />
      <p data-part="message" role="alert">
        {line()[0]}
        <strong>{server.current ? name(server.current) : server.key}</strong>
        {line()[1]}
      </p>
      <p data-part="note" role="status">
        {language.t("app.server.retrying")}
      </p>
      <Show when={others().length > 0}>
        <div data-part="servers">
          <h2 id="vxs-startup-servers">{language.t("app.server.otherServers")}</h2>
          <div ref={refs.servers} role="group" aria-labelledby="vxs-startup-servers">
            <For each={others()}>
              {(conn) => (
                <button
                  type="button"
                  data-component="vxs-startup-server"
                  aria-label={language.t("vxs.startup.switch", { server: name(conn) })}
                  title={name(conn)}
                  onClick={() => props.onServerSelected(ServerConnection.key(conn))}
                >
                  {name(conn)}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </StartupScreen>
  )
}
