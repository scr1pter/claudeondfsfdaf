// The engine's problems and warnings under a form. A warning carries the board's amber diamond.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { For, Show } from "solid-js"

export function Problems(props: { lines: readonly string[] }) {
  return (
    <Show when={props.lines.length > 0}>
      <div
        // A long plan can have scrolled the place of a new problem out of view.
        ref={(el) => queueMicrotask(() => el.scrollIntoView({ block: "nearest" }))}
        role="alert"
        data-part="problems"
      >
        <For each={props.lines}>{(line) => <p>{line}</p>}</For>
      </div>
    </Show>
  )
}

export function Warnings(props: { lines: readonly string[] }) {
  return (
    <Show when={props.lines.length > 0}>
      <ul data-part="warnings">
        <For each={props.lines}>
          {(line) => (
            <li>
              <VxsIcon name="diamond" size={12} />
              <span>{line}</span>
            </li>
          )}
        </For>
      </ul>
    </Show>
  )
}
