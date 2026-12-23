import { Show, createSignal } from "solid-js"
import "@/features/local/local.css"

/** Where zero data retention keeps a feature off, the place says so, with Why, as OffInLocal does for Vector Local. */
export function OffInZdr(props: { why: string; name?: string }) {
  const [open, setOpen] = createSignal(false)
  return (
    <div data-component="zdr-off">
      <div data-slot="local-off-head">
        <span data-slot="local-off-label">Off with zero data retention</span>
        <Show when={props.name}>{(name) => <span data-slot="local-off-name">{name()}</span>}</Show>
        <button type="button" data-slot="local-link" aria-expanded={open()} onClick={() => setOpen((value) => !value)}>
          Why
        </button>
      </div>
      <Show when={open()}>
        <p data-slot="local-why">{props.why}</p>
      </Show>
    </div>
  )
}
