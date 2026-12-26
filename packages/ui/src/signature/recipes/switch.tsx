import { Switch as Kobalte } from "@kobalte/core/switch"
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"

export type VxsSwitchProps = Omit<ComponentProps<typeof Kobalte>, "children"> & {
  /** Visible label. Pass `ariaLabel` or `aria-labelledby` instead for a bare switch. */
  label?: JSX.Element
  ariaLabel?: string
}

/** Kobalte switch drawn as the 32 x 18 Signature track. */
export function VxsSwitch(props: VxsSwitchProps) {
  const [local, rest] = splitProps(props, ["label", "ariaLabel", "aria-labelledby", "aria-describedby"])
  return (
    <Kobalte {...rest} data-component="vxs-switch">
      {/* The input is the switch: names on the root would leave it unnamed. */}
      <Kobalte.Input
        data-slot="input"
        aria-label={local.ariaLabel}
        aria-labelledby={local["aria-labelledby"]}
        aria-describedby={local["aria-describedby"]}
      />
      <Kobalte.Control data-slot="control">
        <Kobalte.Thumb data-slot="thumb" />
      </Kobalte.Control>
      <Show when={local.label}>
        <Kobalte.Label data-slot="label">{local.label}</Kobalte.Label>
      </Show>
    </Kobalte>
  )
}
