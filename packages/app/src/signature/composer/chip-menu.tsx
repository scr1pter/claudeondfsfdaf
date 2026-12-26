// The Chat board's own radio row, for the menus the chips open. The menu and popover surfaces are the ui recipes,
// used directly; this row is kept because the board draws it differently from the recipe's: 10 px on both sides, a
// status word in the row's own size, the board's lighter check mark, and host rows with no mark at all.

import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsMenuCheck } from "@vectordevai/ui/signature/recipes/menu"

/**
 * A radio row as the Chat board draws it: the glyph, the label, a status word, then the board's check mark on the
 * current row. A pick closes the menu, as every pick on the board does.
 */
export function ChipMenuRadioItem(
  props: ComponentProps<typeof DropdownMenu.RadioItem> & {
    icon?: JSX.Element
    /** A word at the end of the row, such as "Ready". */
    meta?: string
    /** No check mark: the row says it is current to assistive tech only (the host rows). */
    plain?: boolean
  },
) {
  const [local, rest] = splitProps(props, ["icon", "meta", "plain", "children"])
  return (
    <DropdownMenu.RadioItem closeOnSelect {...rest} data-vxs="menu-item">
      <Show when={local.icon}>
        <span data-part="glyph" aria-hidden="true">
          {local.icon}
        </span>
      </Show>
      <span data-part="label">{local.children as JSX.Element}</span>
      <Show when={local.meta}>
        <span data-part="meta">{local.meta}</span>
      </Show>
      <Show when={!local.plain}>
        <VxsMenuCheck mark="fine" />
      </Show>
    </DropdownMenu.RadioItem>
  )
}
