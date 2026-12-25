// What the transcript knows of its session and the header shows: the session menu, which stands beside the header's title
// (room.ts). A subagent's session has a row of its own under the header, 32 tall and sticky in the transcript's scroller:
// the way back to its parent. A transcript without that header (the Editor) has the menu there. message-timeline.tsx
// renders it and offsets its rows by the row's height. The usage and the context ring stand under the typing bar
// (usage.tsx).
import { Show } from "solid-js"
import { Portal } from "solid-js/web"
import type { useSessionActions } from "@/components/session/session-actions"
import { useLanguage } from "@/context/language"
import { headerRoom } from "./room"
import { SessionMenu } from "./session-menu"

/**
 * The row's height: where the transcript's sticky headers stop (today's row is 64 and 48). The list starts 8 px higher,
 * which the first row's own top padding gives back.
 */
export const signatureRow2Height = (parentID?: string) => (parentID || !headerRoom() ? 32 : 0)

export function SignatureRow2(props: {
  sessionID?: string
  parentID?: string
  parentTitle: string
  childTitle?: string
  actions: ReturnType<typeof useSessionActions>
  onParent(): void
}) {
  const language = useLanguage()
  const room = () => (props.parentID ? undefined : headerRoom())
  return (
    <div data-session-title data-vxs-row2 data-bare={room() ? "" : undefined}>
      <Show when={props.parentID}>
        <nav data-vxs-part="crumb" aria-label={language.t("vxs.header.subagentOf")}>
          <button
            type="button"
            data-component="vxs-header-control"
            data-vxs-part="crumb-parent"
            data-slot="session-title-parent"
            onClick={() => props.onParent()}
          >
            {props.parentTitle}
          </button>
          <span data-vxs-part="crumb-slash" data-slot="session-title-separator" aria-hidden="true">
            /
          </span>
          <Show when={props.sessionID} keyed>
            {(id) => (
              <button
                type="button"
                data-component="vxs-header-control"
                data-vxs-part="crumb-child"
                data-slot="session-title-child"
                title={language.t("vxs.header.rename")}
                onClick={() => props.actions.rename(id)}
              >
                {props.childTitle}
              </button>
            )}
          </Show>
        </nav>
      </Show>
      <Show when={!props.parentID && props.sessionID} keyed>
        {(id) => (
          <Show
            when={room()}
            fallback={
              <>
                <span data-vxs-part="header-spacer" />
                <SessionMenu sessionID={id} actions={props.actions} />
              </>
            }
          >
            {(room) => (
              <Portal mount={room()}>
                <SessionMenu sessionID={id} actions={props.actions} />
              </Portal>
            )}
          </Show>
        )}
      </Show>
    </div>
  )
}
