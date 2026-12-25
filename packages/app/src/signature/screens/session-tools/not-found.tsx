// SessionTools view=notfound: a tab or a link points to a session its server does not have. The header strip stays and is
// empty, the session's stage holds the message.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { onMount, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import type { ServerConnection } from "@/context/server"
import { useHostName } from "@/signature/composer/where-chips"
import { handFocus } from "@/signature/frame/hand-focus"

export function SessionNotFound(props: {
  /** The server the session was looked for on; its key when it is no longer in the list. */
  server: ServerConnection.Any | string
  sessionID?: string
  /** The session is there, but not the folder it worked in, as after an agent was merged. */
  gone?: boolean
  onRetry?: () => void
  onClose: () => void
}) {
  const language = useLanguage()
  const hostName = useHostName()
  // The control that led here went with the page it was on.
  onMount(() => handFocus(() => {}, ["[data-vxs-session-missing] h1"], true))
  return (
    <div data-vxs-session-missing>
      {/* It can take the place of a session that was open, so a screen reader is told. */}
      <div data-slot="words" role="alert">
        <h1 tabIndex={-1}>{language.t(props.gone ? "vxs.notFound.gone" : "session.error.notFound")}</h1>
        <p>{language.t(props.gone ? "vxs.notFound.gone.description" : "session.error.notFound.description")}</p>
      </div>
      <Show when={props.sessionID}>
        {(id) => (
          <div data-slot="where">
            <div data-slot="server">
              {typeof props.server === "string" ? props.server : hostName(props.server).label}
            </div>
            <code aria-label={language.t("vxs.notFound.id")}>{id()}</code>
          </div>
        )}
      </Show>
      <Show when={props.onRetry}>
        {(again) => (
          <VxsButton kind="secondary" size={28} onClick={() => again()()}>
            {language.t("vxs.notFound.again")}
          </VxsButton>
        )}
      </Show>
      <VxsButton kind="secondary" size={28} onClick={props.onClose}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="M7 7l10 10M17 7L7 17" stroke-width="2" stroke-linecap="round" />
        </svg>
        {language.t("vxs.notFound.close")}
      </VxsButton>
    </div>
  )
}
