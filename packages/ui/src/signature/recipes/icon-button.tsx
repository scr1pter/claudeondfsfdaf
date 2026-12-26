import { Button as Kobalte } from "@kobalte/core/button"
import { splitProps, type ComponentProps, type JSX } from "solid-js"
import { VxsIcon } from "../icon"
import type { IconName } from "../icons"

export type VxsIconButtonProps = Omit<ComponentProps<typeof Kobalte>, "children" | "aria-label"> & {
  /** Accessible name; also the tooltip text callers pass to VxsTooltip. */
  label: string
  /** Icon name from icons.ts. Omit it and pass `children` for a custom glyph. */
  name?: IconName
  /** 24 (headers, rows, toolbars) or 28 (composer, footers). */
  size?: 24 | 28
  /** Pixel size of the glyph. Default 14. */
  iconSize?: number
  /** "quiet" draws the icon in --vxs-icon-quiet at rest (footers). */
  tone?: "default" | "quiet"
  /** Pressed look while a menu or panel it opened is showing. */
  open?: boolean
  children?: JSX.Element
}

/** Transparent square button with a centred glyph. Hover fills; pressed and open fill harder. */
export function VxsIconButton(props: VxsIconButtonProps) {
  const [local, rest] = splitProps(props, ["label", "name", "size", "iconSize", "tone", "open", "children"])
  return (
    <Kobalte
      type="button"
      {...rest}
      aria-label={local.label}
      data-component="vxs-icon-button"
      data-size={local.size ?? 24}
      data-tone={local.tone === "quiet" ? "quiet" : undefined}
      data-open={local.open ? "" : undefined}
    >
      {local.children ?? (local.name ? <VxsIcon name={local.name} size={local.iconSize ?? 14} /> : null)}
    </Kobalte>
  )
}
