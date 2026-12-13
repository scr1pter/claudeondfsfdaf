// What the chips open: the ui menu and popover recipes, mounted the way Kobalte needs them, and the Chat board's own
// radio row.
//
// The recipes build their Kobalte content before the portal that holds it exists, so the content's focus scope never
// gets its element: focus stays on the chip, the arrow keys do nothing and Escape does not hand focus back. Here the
// content is created inside Kobalte's portal (the recipes' `portal={false}` path), which is what Kobalte expects. Once
// the recipes do that themselves, the two content wrappers can go.

import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { Popover } from "@kobalte/core/popover"
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsMenuContent, type VxsMenuContentProps } from "@vectordevai/ui/signature/recipes/menu"
import { VxsPopoverContent, type VxsPopoverContentProps } from "@vectordevai/ui/signature/recipes/popover"

export function ChipMenuContent(
  props: Omit<VxsMenuContentProps, "portal"> & {
    /** Which chip's menu this is: chips.css keys the menu's own rules on it (`data-vxs-chips`). */
    chips: string
  },
) {
  const [local, rest] = splitProps(props, ["chips"])
  // Kobalte names a menu after its trigger ("Mode: Manual"). The boards name it for what it is ("Mode"), so the
  // reference to the trigger is emptied and the recipe's `label` is the name.
  return (
    <DropdownMenu.Portal>
      <VxsMenuContent {...rest} portal={false} data-vxs-chips={local.chips} aria-labelledby="" />
    </DropdownMenu.Portal>
  )
}

export function ChipPopoverContent(props: Omit<VxsPopoverContentProps, "portal">) {
  return (
    <Popover.Portal>
      <VxsPopoverContent {...props} portal={false} />
    </Popover.Portal>
  )
}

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
        <span data-part="check" aria-hidden="true">
          <DropdownMenu.ItemIndicator>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M5.5 12.5l4 4 9-9" />
            </svg>
          </DropdownMenu.ItemIndicator>
        </span>
      </Show>
    </DropdownMenu.RadioItem>
  )
}
