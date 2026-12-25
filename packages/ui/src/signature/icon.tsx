import { For, Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { icons, isIconName, type IconEl, type IconName } from "./icons"

export type VxsIconProps = Omit<ComponentProps<"svg">, "name" | "viewBox" | "width" | "height" | "stroke"> & {
  name: IconName
  /** Pixel size; defaults to the size listed for the icon in BLEND 2.4. */
  size?: number
  /** Stroke width in viewBox units; defaults to the icon's own. */
  stroke?: number
}

const shape = (el: IconEl, sw: number): JSX.Element => {
  const filled = el.fill === true
  return (
    <path
      d={el.d}
      fill={filled ? "currentColor" : "none"}
      fill-opacity={el.fillOpacity}
      opacity={el.opacity}
      stroke={!filled || el.stroke ? "currentColor" : "none"}
      stroke-width={!filled || el.stroke ? sw : undefined}
      stroke-dasharray={el.dash}
      class={el.orbit ? "vxs-orbit" : undefined}
      style={el.orbit ? { "transform-origin": "12px 12px", animation: "vxs-orbit 1.6s linear infinite" } : undefined}
    />
  )
}

/**
 * Signature icon: inline SVG, round caps and joins, currentColor, no sprite and
 * nothing global. An unknown name throws in development and draws nothing in production.
 * The `vxs-orbit` keyframes live in ./icon.css (imported by signature/index.css).
 */
export function VxsIcon(props: VxsIconProps) {
  const [local, rest] = splitProps(props, ["name", "size", "stroke"])
  const def = () => {
    const name = local.name as string
    if (isIconName(name)) return icons[name]
    if (import.meta.env?.DEV) throw new Error(`VxsIcon: unknown icon "${name}"`)
    return undefined
  }
  return (
    <Show when={def()}>
      {(d) => (
        <svg
          data-vxs-icon={local.name}
          viewBox={`0 0 ${d().vb} ${d().vb}`}
          width={local.size ?? d().size}
          height={local.size ?? d().size}
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          {...rest}
        >
          <For each={d().els}>{(el) => shape(el, local.stroke ?? d().sw)}</For>
        </svg>
      )}
    </Show>
  )
}
