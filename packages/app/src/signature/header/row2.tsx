// Header row 2 (BLEND 4.2; SESSION 8.2 option a): today's sticky title row inside the transcript scroller, 32 tall.
// Left: the subagent breadcrumb (root sessions show nothing; the title is on row 1). Right: the usage pill, the
// context ring and the session menu. message-timeline.tsx renders it under the flag and offsets its rows by 32 px.
import { Show } from "solid-js"
import { SessionContextUsage } from "@/components/session-context-usage"
import { SessionCostReadout } from "@/components/session-cost-readout"
import type { useSessionActions } from "@/components/session/session-actions"
import { useLanguage } from "@/context/language"
import { SessionMenu } from "./session-menu"

/**
 * Row 2's height: the offset of the transcript's virtual rows and where its sticky headers stop under the flag
 * (today's row is 64 and 48). The 8 px before the first block is the first row's own top padding.
 */
export const SIGNATURE_ROW2_HEIGHT = 32

export function SignatureRow2(props: {
  sessionID?: string
  parentID?: string
  parentTitle: string
  childTitle?: string
  actions: ReturnType<typeof useSessionActions>
  onParent(): void
}) {
  const language = useLanguage()
  return (
    <div data-session-title data-vxs-row2>
      <Show when={props.parentID}>
        <nav data-vxs-part="crumb" aria-label={language.t("vxs.header.subagentOf")}>
          <button
            type="button"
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
      <span data-vxs-part="header-spacer" />
      <Show when={props.sessionID} keyed>
        {(id) => (
          <>
            <SessionCostReadout />
            <SessionContextUsage placement="bottom" buttonAppearance="v2" />
            <Show when={!props.parentID}>
              <SessionMenu sessionID={id} actions={props.actions} />
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}
