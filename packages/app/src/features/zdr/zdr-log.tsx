import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { LOG_CARD, logCardText } from "@/components/settings-v2/zdr-model"
import { DialogEgressLog } from "@/features/local/egress-log"
import "@/features/local/local.css"

// The network log in Settings › Zero data retention: the one Vector Local keeps (features/local/egress-log.tsx), opened
// for zero data retention. An engine from before it kept one says nothing about it, so the card is not shown.

export function ZdrLogCard(props: { status: ZdrStatus; client?: VectorClient }) {
  const dialog = useDialog()
  const open = () => {
    const client = props.client
    if (!client) return
    // Pushed over Settings, which is itself a dialog: show would close it.
    void dialog.push(() => <DialogEgressLog view="zdr" client={client} retainDays={props.status.log.retain_days} />)
  }
  return (
    <Show when={props.status.log}>
      {(log) => (
        <div class="settings-v2-card settings-v2-card--wide" data-section="log">
          <div class="settings-v2-card-head">
            <div class="settings-v2-card-copy">
              <h3 class="settings-v2-card-title">{LOG_CARD}</h3>
              <p class="settings-v2-card-description">{logCardText(log().retain_days)}</p>
            </div>
            <ButtonV2
              variant="outline"
              data-action="settings-zdr-open-log"
              aria-label="Open the network log"
              onClick={open}
            >
              Open
            </ButtonV2>
          </div>
          <Show when={log().problem}>
            {(problem) => (
              <div class="settings-v2-card-body">
                <p data-slot="local-note">{problem()}</p>
              </div>
            )}
          </Show>
        </div>
      )}
    </Show>
  )
}
