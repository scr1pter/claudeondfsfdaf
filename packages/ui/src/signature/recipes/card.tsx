import { splitProps, type ComponentProps, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"

/**
 * Signature card recipe (BLEND 2.5 Outline card, BLEND 4.6 dock). Two variants:
 * - outline: transparent fill, 1 px hairline, no shadow. Radius 10 in the transcript, 12 in docks;
 *   `strong` uses `--vxs-hairline-strong` (docks and findings).
 * - raised: `--vxs-raised` fill, `--vxs-raised-border`, `--vxs-raised-highlight` (permission dock, composer family).
 * Looks come from recipes/card.css. Children and text are the caller's.
 */

export type VxsCardProps = ComponentProps<"div"> & {
  variant?: "outline" | "raised"
  /** 10 (transcript, default) or 12 (docks). */
  radius?: 10 | 12
  /** `--vxs-hairline-strong` border instead of `--vxs-hairline` (outline only). */
  strong?: boolean
  /** Hover draws the strong hairline (cards that open something). */
  interactive?: boolean
  /** Element to render, "div" by default ("section", "article", "button"...). */
  as?: keyof JSX.IntrinsicElements
}

export function VxsCard(props: VxsCardProps) {
  const [local, rest] = splitProps(props, ["variant", "radius", "strong", "interactive", "as"])
  return (
    <Dynamic
      component={local.as ?? "div"}
      {...(rest as Record<string, unknown>)}
      data-vxs="card"
      data-variant={local.variant ?? "outline"}
      data-radius={local.radius ?? 10}
      data-strong={local.strong ? "" : undefined}
      data-interactive={local.interactive ? "" : undefined}
    />
  )
}
