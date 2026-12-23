// The stage of a session that is gone (U34A, SessionTools view=notfound). pages/session.tsx shows it in place of
// today's block and still decides when, and what closing the tab does.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useNavigate } from "@solidjs/router"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { isLoopbackServerUrl, serverName, ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { SignatureHeader } from "../../header"

export function SessionNotFound(props: {
  server: ServerConnection.Key
  sessionID?: string
  /** Draw the header strip too: the route failed before the page, which has its own. */
  header: boolean
  onClose: () => void
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const servers = useServer()
  const tabs = useTabs()
  const navigate = useNavigate()

  // The computer the app runs on is named as the sidebar and the composer name it.
  const host = () => {
    const server = servers.list.find((item) => ServerConnection.key(item) === props.server)
    if (!server) return props.server
    if (server.type !== "sidecar" && !(server.type === "http" && isLoopbackServerUrl(server.http.url)))
      return serverName(server)
    const mac = platform.os ? platform.os === "macos" : /mac/i.test(navigator.platform)
    return language.t(mac ? "vxs.composer.host.mac" : "vxs.composer.host.computer")
  }

  return (
    <div data-vxs-not-found>
      <Show when={props.header}>
        <SignatureHeader kind="place" />
      </Show>
      <div data-slot="stage">
        {/* It can take the place of a session that was open, so a screen reader is told. */}
        <div data-slot="words" role="alert">
          <h1>{language.t("vxs.notFound.title")}</h1>
          <p>{language.t("vxs.notFound.text")}</p>
        </div>
        <Show when={props.sessionID}>
          {(id) => (
            <div data-slot="where">
              <div>{host()}</div>
              <code aria-label={language.t("vxs.notFound.id")}>{id()}</code>
            </div>
          )}
        </Show>
        <VxsButton
          onClick={() => {
            const listed = tabs.store.some(
              (tab) => tab.type === "session" && tab.server === props.server && tab.sessionId === props.sessionID,
            )
            props.onClose()
            // A link to a session that never had a tab leaves nothing to close: go home, so the button always leads out.
            if (!listed) navigate("/")
          }}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M7 7l10 10M17 7L7 17" />
          </svg>
          {language.t("vxs.notFound.close")}
        </VxsButton>
      </div>
    </div>
  )
}
