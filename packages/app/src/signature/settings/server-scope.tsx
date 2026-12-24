// The server a Settings page (and Connected tools) reads and saves on: the one of the task Settings was opened from, which can be another one
// than the window's. The navigation and the pages are inside, so a page that uses the app's own contexts (useServer,
// useServerSync, useServerSDK, useModels) is on the right server without knowing about this.
import { QueryClientProvider } from "@tanstack/solid-query"
import { useLocation } from "@solidjs/router"
import { createMemo, Show, type ParentProps } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { ModelsProvider } from "@/context/models"
import { PointedServerProvider, resolveRouteServer, ServerConnection, useServer } from "@/context/server"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider } from "@/context/server-sync"
import { useFrameContext } from "../frame/frame-context"
import { parsePlacePath } from "../registry/places"
import { parseSettingsRest } from "./search-index"

/** The pages that read or save something on the server. The others are about this computer, the account or the app. */
const ON_SERVER = new Set([
  "browser",
  "general",
  "github",
  "local",
  "memory",
  "models",
  "permissions",
  "playbooks",
  "providers",
  "review",
  "subagents",
  "trust",
  "usage",
  "zdr",
])

/** The task's server when it is not the window's; undefined as well once it was removed (SettingsServerGate). */
function useOtherServer() {
  const bridge = useFrameContext().bridge
  const server = useServer()
  return () => {
    const elsewhere = bridge.elsewhere()
    return elsewhere && resolveRouteServer(server.list, elsewhere.server)
  }
}

export function SettingsServerScope(props: ParentProps) {
  const global = useGlobal()
  const other = useOtherServer()
  // By key: a new name or password for the server leaves the open page alone.
  const key = createMemo(() => {
    const connection = other()
    return connection && ServerConnection.key(connection)
  })
  return (
    <Show when={key()} keyed fallback={props.children}>
      {(key) => {
        const connection = createMemo<ServerConnection.Any>(
          (before) => resolveRouteServer(global.servers.list(), key) ?? before,
          other()!,
        )
        return (
          <PointedServerProvider server={connection()}>
            <QueryClientProvider client={global.ensureServerCtx(connection()).queryClient}>
              <ServerSDKProvider server={connection}>
                <ServerSyncProvider server={connection}>
                  <ModelsProvider>{props.children}</ModelsProvider>
                </ServerSyncProvider>
              </ServerSDKProvider>
            </QueryClientProvider>
          </PointedServerProvider>
        )
      }}
    </Show>
  )
}

/**
 * Around the open page. With the task's server removed while Settings is open, a page that would read and save on it
 * says so: it never takes the window's server in its place.
 */
export function SettingsServerGate(props: ParentProps<{ page: string }>) {
  const bridge = useFrameContext().bridge
  const global = useGlobal()
  const language = useLanguage()
  const gone = () => {
    const elsewhere = bridge.elsewhere()
    return !!elsewhere && ON_SERVER.has(props.page) && !resolveRouteServer(global.servers.list(), elsewhere.server)
  }
  return (
    <Show when={gone()} fallback={props.children}>
      <div data-vxs-settings="page">
        <div data-part="column">
          <h1 data-part="title">{language.t("vxs.settings.server.gone")}</h1>
          <p data-part="subtitle">{language.t("vxs.settings.server.gone.text")}</p>
        </div>
      </div>
    </Show>
  )
}

/** Under a page's title, when what it saves goes to another server than the window's. */
export function SettingsServerNote() {
  const language = useLanguage()
  const location = useLocation()
  const server = useServer()
  const name = () => {
    const page = parseSettingsRest(parsePlacePath(location.pathname)?.rest ?? "").page
    if (page && ON_SERVER.has(page) && server.key !== server.windowKey) return server.name
  }
  return (
    <Show when={name()}>
      {(name) => <p data-part="server">{language.t("vxs.settings.server", { name: name() })}</p>}
    </Show>
  )
}
