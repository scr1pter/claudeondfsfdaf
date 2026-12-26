import { Button as Kobalte } from "@kobalte/core/button"
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsIcon } from "../icon"
import type { IconName } from "../icons"

export type VxsRowProps = ComponentProps<typeof Kobalte> & {
  /** A glyph name (drawn at 16) or custom content for the 16 px slot, such as a status glyph. */
  glyph?: IconName | JSX.Element
  /** Right-aligned meta: a time, a count, a diff. 11/14 tabular. */
  meta?: JSX.Element
  /** Second line, 12/16 in --vxs-text-2. Makes the row 44 tall. */
  line2?: JSX.Element
  /** The route or session on screen. Also sets aria-current="page" unless one is passed. */
  selected?: boolean
  /** Needs you, unread or failed: the title reads --vxs-text. */
  emphasis?: boolean
  /** A menu it opened is showing. */
  open?: boolean
  /** The window is not focused: the selected pill dims. */
  inactive?: boolean
  density?: "compact" | "default" | "comfortable"
  /** Fade long titles over their last 20 px instead of an ellipsis (session rows). */
  fade?: boolean
  children?: JSX.Element
}

const isName = (glyph: unknown): glyph is IconName => typeof glyph === "string"

/** Pill row. Roving focus and menus stay with the caller; this draws the box. */
export function VxsRow(props: VxsRowProps) {
  const [local, rest] = splitProps(props, [
    "glyph",
    "meta",
    "line2",
    "selected",
    "emphasis",
    "open",
    "inactive",
    "density",
    "fade",
    "children",
  ])
  return (
    <Kobalte
      type="button"
      aria-current={local.selected ? "page" : undefined}
      {...rest}
      data-component="vxs-row"
      data-focus-ring="inset"
      data-density={local.density && local.density !== "default" ? local.density : undefined}
      data-lines={local.line2 ? "2" : undefined}
      data-selected={local.selected ? "" : undefined}
      data-emphasis={local.emphasis ? "" : undefined}
      data-open={local.open ? "" : undefined}
      data-inactive={local.inactive ? "" : undefined}
      data-fade={local.fade ? "" : undefined}
    >
      <Show when={local.glyph}>
        <span data-slot="glyph">
          {isName(local.glyph) ? <VxsIcon name={local.glyph} size={16} /> : (local.glyph as JSX.Element)}
        </span>
      </Show>
      <span data-slot="body">
        <span data-slot="label">{local.children}</span>
        <Show when={local.line2}>
          <span data-slot="line2">{local.line2}</span>
        </Show>
      </span>
      <Show when={local.meta}>
        <span data-slot="meta">{local.meta}</span>
      </Show>
    </Kobalte>
  )
}
