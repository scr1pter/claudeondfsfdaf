import { Show, type JSX, type ParentProps } from "solid-js"

/**
 * Signature empty recipe. Three shapes the boards use:
 * - "center" (default): optional glyph, title 13/18 `--vxs-text`, description 12/16 `--vxs-text-3`,
 *   centred, max 240 wide (Tasks pane, Settings search). Optional action slot below.
 * - "line": one centred 12/16 `--vxs-text-3` line, 48 tall ("No results found").
 * - "dashed": 1 px dashed `--vxs-hairline-strong` box, radius 8, padding 12 (Vectorscope "No uncommitted changes").
 * Looks come from recipes/empty.css. Text is passed in; the caller translates.
 */

export type VxsEmptyProps = ParentProps<{
  variant?: "center" | "line" | "dashed"
  glyph?: JSX.Element
  title?: JSX.Element
  description?: JSX.Element
  /** Height of a "line" empty in px (48 on palettes and pickers, 32 in the slash popover). */
  height?: number
  class?: string
}>

export function VxsEmpty(props: VxsEmptyProps) {
  const variant = () => props.variant ?? "center"
  return (
    <div
      data-vxs="empty"
      data-variant={variant()}
      class={props.class}
      style={variant() === "line" && props.height ? { height: `${props.height}px` } : undefined}
    >
      <Show when={variant() === "line"} fallback={
        <>
          <Show when={props.glyph}>
            <span data-part="glyph" aria-hidden="true">
              {props.glyph}
            </span>
          </Show>
          <Show when={props.title}>
            <div data-part="title">{props.title}</div>
          </Show>
          <Show when={props.description}>
            <div data-part="description">{props.description}</div>
          </Show>
          <Show when={props.children}>
            <div data-part="action">{props.children}</div>
          </Show>
        </>
      }>
        {props.title}
      </Show>
    </div>
  )
}
