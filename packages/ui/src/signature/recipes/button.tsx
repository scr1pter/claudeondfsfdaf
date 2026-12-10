import { Button as Kobalte } from "@kobalte/core/button"
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsIcon } from "../icon"
import type { IconName } from "../icons"

export type VxsButtonKind = "primary" | "accent" | "secondary" | "ghost" | "danger" | "tint"

export type VxsButtonProps = ComponentProps<typeof Kobalte> & {
  kind?: VxsButtonKind
  /** Height in px: 28 (default), 24 (toolbars), 22 or 20 (bars and pills). */
  size?: 28 | 24 | 22 | 20
  /** Optional 14 px leading icon. */
  icon?: IconName
  children?: JSX.Element
}

/** Pill button. Text comes in as children; nothing is translated here. */
export function VxsButton(props: VxsButtonProps) {
  const [local, rest] = splitProps(props, ["kind", "size", "icon", "children"])
  return (
    <Kobalte
      type="button"
      {...rest}
      data-component="vxs-button"
      data-kind={local.kind ?? "secondary"}
      data-size={local.size ?? 28}
    >
      <Show when={local.icon}>{(name) => <VxsIcon name={name()} size={14} />}</Show>
      {local.children}
    </Kobalte>
  )
}
