// The servers whose zero data retention counts for a help question: the one the app is connected to, and that of the
// session or draft on screen, which the sidebar opens without connecting to it.
import { useLocation, useParams, useSearchParams } from "@solidjs/router"
import { createEffect, createSignal } from "solid-js"
import { useGlobal } from "@/context/global"
import { resolveRouteServer, useServer, type ServerConnection } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { decode64 } from "@/utils/base64"

/** Undefined on Home. A key that is undefined, or not in the server list, is a server that cannot be asked. */
const [shown, setShown] = createSignal<{ key: string | undefined }>()

/** A page with no session or draft of its own (Settings, an agent workspace) covers the last one and does not leave it. */
export function followServer() {
  const location = useLocation()
  const params = useParams<{ serverKey?: string }>()
  const [search] = useSearchParams<{ draftId?: string }>()
  const tabs = useTabs()
  createEffect(() => {
    if (params.serverKey) return setShown({ key: decode64(params.serverKey) })
    if (location.pathname === "/") return setShown(undefined)
    const draft = tabs.store.find((tab) => tab.type === "draft" && tab.draftID === search.draftId)
    if (draft) setShown({ key: draft.server })
  })
}

export function useEngines() {
  const global = useGlobal()
  const server = useServer()
  const engine = (item: ServerConnection.Any | undefined) => item && global.ensureServerCtx(item).sdk.client
  return () => {
    const last = shown()
    return [engine(server.current), ...(last ? [engine(resolveRouteServer(global.servers.list(), last.key))] : [])]
  }
}
