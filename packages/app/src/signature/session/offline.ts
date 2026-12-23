// Whether the server a new session runs on answers, and the notice's Reconnect. The app reads every server's health
// each ten seconds (utils/server-health.ts); Reconnect asks now, and an answer counts until that read agrees.
import { createEffect, createMemo, on, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { ServerConnection } from "@/context/server"
import { useCheckServerHealth } from "@/utils/server-health"
import type { OfflineNotice } from "./new-session"

export function createOffline(server: Accessor<ServerConnection.Any | undefined>): Accessor<OfflineNotice | undefined> {
  const global = useGlobal()
  const check = useCheckServerHealth()
  const [store, setStore] = createStore({ state: "offline" as OfflineNotice["state"], answered: false })
  const healthy = createMemo(() => {
    const conn = server()
    return conn && global.servers.health[ServerConnection.key(conn)]?.healthy
  })
  createEffect(on(healthy, () => setStore({ state: "offline", answered: false }), { defer: true }))
  const reconnect = () => {
    const conn = server()
    if (!conn) return
    setStore("state", "trying")
    void check(conn.http).then((result) => setStore({ state: "still", answered: result.healthy }))
  }
  return createMemo(() => {
    if (healthy() !== false || store.answered) return undefined
    return { state: store.state, onReconnect: reconnect }
  })
}
