import { Button as Kobalte } from "@kobalte/core/button"
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsIcon } from "../icon"
import type { IconName } from "../icons"

export type VxsChipKind = "blend" | "header" | "tool"

export type VxsChipProps = ComponentProps<typeof Kobalte> & {
  /** blend: composer chips. header: the branch chip. tool: header toolbar buttons. */
  kind?: VxsChipKind
  /** Leading glyph (14 px). */
  icon?: IconName
  /** Trailing 12 px chevron-down. Default on for blend chips. */
  chevron?: boolean
  /** Pressed look while its menu is showing (also follows aria-expanded). */
  open?: boolean
  /** Tool button on state (the purple look). */
  active?: boolean
  /** Header chips: use the UI face instead of mono. */
  ui?: boolean
  /** Extra content after the label, such as a VxsBadge. */
  trailing?: JSX.Element
  children?: JSX.Element
}

/** One chip recipe with three kinds. Menus and popovers are wired by the caller. */
export function VxsChip(props: VxsChipProps) {
  const [local, rest] = splitProps(props, ["kind", "icon", "chevron", "open", "active", "ui", "trailing", "children"])
  const kind = () => local.kind ?? "blend"
  const chevron = () => local.chevron ?? kind() === "blend"
  return (
    <Kobalte
      type="button"
      {...rest}
      data-component="vxs-chip"
      data-kind={kind()}
      data-font={local.ui ? "ui" : undefined}
      data-open={local.open ? "" : undefined}
      data-active={local.active ? "" : undefined}
    >
      <Show when={local.icon}>
        {(name) => (
          <span data-slot="glyph">
            <VxsIcon name={name()} size={14} />
          </span>
        )}
      </Show>
      <Show when={local.children}>
        <span data-slot="label">{local.children}</span>
      </Show>
      {local.trailing}
      <Show when={chevron()}>
        <span data-slot="chevron">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </Show>
    </Kobalte>
  )
}
