import { splitProps, type ComponentProps } from "solid-js"

export type VxsBadgeProps = ComponentProps<"span"> & {
  /** neutral: changed files. accent: running. needs: waiting on you. */
  tone?: "neutral" | "accent" | "needs"
}

/** Small mono count. Callers give it an aria-label such as "6 changed files". */
export function VxsBadge(props: VxsBadgeProps) {
  const [local, rest] = splitProps(props, ["tone", "children"])
  return (
    <span {...rest} data-component="vxs-badge" data-tone={local.tone ?? "neutral"}>
      {local.children}
    </span>
  )
}
