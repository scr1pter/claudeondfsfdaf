import { Popover } from "@kobalte/core/popover"
import { mergeProps, Show, splitProps, type ComponentProps, type ParentProps } from "solid-js"

/**
 * Signature popover recipe (BLEND 2.5: menus and popovers share one surface). Kobalte Popover
 * underneath; the surface CSS lives in recipes/menu.css (data-vxs="popover") and the padding
 * variants in recipes/popover.css. Gutter 6, opens upward when there is no room below. Opening moves
 * focus in; Escape or a close hands it back to the trigger.
 */

export type VxsPopoverProps = ComponentProps<typeof Popover>

export function VxsPopover(props: VxsPopoverProps) {
  const merged = mergeProps({ gutter: 6, flip: true }, props)
  return <Popover {...merged} />
}

export const VxsPopoverTrigger = Popover.Trigger
export const VxsPopoverAnchor = Popover.Anchor
export const VxsPopoverTitle = Popover.Title
export const VxsPopoverDescription = Popover.Description
export const VxsPopoverCloseButton = Popover.CloseButton

export type VxsPopoverContentProps = ParentProps<
  Omit<ComponentProps<typeof Popover.Content>, "children"> & {
    /** Width in px. Omit to size to content. */
    width?: number
    /** Padding 0 instead of the menu's 4, for popovers that draw their own sections. */
    flush?: boolean
    /** Render in a portal (default true). Turn off only when the caller mounts the surface itself. */
    portal?: boolean
  }
>

export function VxsPopoverContent(props: VxsPopoverContentProps) {
  const [local, rest] = splitProps(props, ["width", "flush", "portal", "style", "children"])
  // A function, so the surface is created where it is rendered: inside the portal, once the popover is open. Built
  // earlier, Kobalte's focus scope has no element and focus neither moves in nor comes back.
  const body = () => (
    <Popover.Content
      {...rest}
      data-vxs="popover"
      data-flush={local.flush ? "" : undefined}
      style={{ ...(typeof local.style === "object" ? local.style : {}), ...(local.width ? { width: `${local.width}px` } : {}) }}
    >
      {local.children}
    </Popover.Content>
  )
  return (
    <Show when={local.portal !== false} fallback={body()}>
      <Popover.Portal>{body()}</Popover.Portal>
    </Show>
  )
}
