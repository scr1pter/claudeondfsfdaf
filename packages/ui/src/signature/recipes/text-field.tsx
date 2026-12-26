import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsIcon } from "../icon"
import type { IconName } from "../icons"

export type VxsTextFieldProps = Omit<ComponentProps<"input">, "class" | "classList" | "children" | "style"> & {
  /** Required: the field's accessible name when there is no visible label. */
  "aria-label": string
  /** Optional 14 px glyph before the text. */
  icon?: IconName
  /** Styling hooks for the wrapper (layout only: width, margin). */
  class?: string
  style?: JSX.CSSProperties
  invalid?: boolean
  trailing?: JSX.Element
}

/** 28 tall input. The wrapper draws the box; focus changes its border. */
export function VxsTextField(props: VxsTextFieldProps) {
  const [local, rest] = splitProps(props, ["icon", "class", "style", "invalid", "trailing"])
  return (
    <div
      data-component="vxs-text-field"
      class={local.class}
      style={local.style}
      data-invalid={local.invalid ? "" : undefined}
      data-disabled={rest.disabled ? "" : undefined}
    >
      <Show when={local.icon}>
        {(name) => (
          <span data-slot="leading">
            <VxsIcon name={name()} size={14} />
          </span>
        )}
      </Show>
      <input type="text" {...rest} data-slot="input" aria-invalid={local.invalid ? true : undefined} />
      {local.trailing}
    </div>
  )
}
