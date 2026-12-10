import { Show } from "solid-js"

/** Signature turn error: the diagnostics block (BLEND 4.7). The legacy `Card variant="error"` stays for the flag off. */
export function TurnErrorCard(props: { text: string; label?: string }) {
  return (
    <div role="alert" data-component="vxs-turn-error">
      <Show when={props.label}>
        <div data-slot="vxs-turn-error-label">{props.label}</div>
      </Show>
      <div data-slot="vxs-turn-error-text">{props.text}</div>
    </div>
  )
}
