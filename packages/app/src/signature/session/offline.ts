// Whether the server a new session runs on answers, and the notice's Reconnect. The app reads every server's health
// each ten seconds (utils/server-health.ts); Reconnect asks now, and an answer counts until that read agrees.
import { createEffect, createMemo, on, onCleanup, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { ServerConnection } from "@/context/server"
import { useCheckServerHealth } from "@/utils/server-health"
import type { OfflineNotice } from "./new-session"

/** One round of the app's own read (10 s) and the time it may take. */
const ANSWER_MS = 15_000

export function createOffline(server: Accessor<ServerConnection.Any | undefined>): Accessor<OfflineNotice | undefined> {
  const global = useGlobal()
  const check = useCheckServerHealth()
  const [store, setStore] = createStore({ state: "offline" as OfflineNotice["state"], answered: false })
  const key = () => {
    const conn = server()
    return conn && ServerConnection.key(conn)
  }
  const healthy = createMemo(() => {
    const conn = server()
    return conn && global.servers.health[ServerConnection.key(conn)]?.healthy
  })
  createEffect(on(healthy, () => setStore({ state: "offline", answered: false }), { defer: true }))
  // An answer stands for one round of that read and no longer: the server may have stopped again since.
  const timer = { id: undefined as ReturnType<typeof setTimeout> | undefined }
  onCleanup(() => clearTimeout(timer.id))
  const reconnect = () => {
    const conn = server()
    if (!conn) return
    setStore("state", "trying")
    void check(conn.http).then((result) => {
      if (store.state !== "trying" || key() !== ServerConnection.key(conn)) return
      setStore({ state: "still", answered: result.healthy })
      clearTimeout(timer.id)
      if (result.healthy) timer.id = setTimeout(() => setStore({ state: "offline", answered: false }), ANSWER_MS)
    })
  }
  return createMemo(() => {
    if (healthy() !== false || store.answered) return undefined
    return { state: store.state, onReconnect: reconnect }
  })
}
