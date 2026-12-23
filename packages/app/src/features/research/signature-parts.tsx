import { VxsIcon, type VxsIconProps } from "@vectordevai/ui/signature/icon"
import { Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"

// Small pieces the plan, the Sources pane, the report and the chat's rows share in the Signature shell.

/** The turning dot of something at work. */
export function Orbit(props: { size?: 10 | 12 }) {
  return (
    <svg width={props.size ?? 10} height={props.size ?? 10} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
      <g class="vxs-orbit" style={{ "transform-origin": "6px 6px", animation: "vxs-orbit 1.6s linear infinite" }}>
        <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
      </g>
    </svg>
  )
}

/** The square of something that was stopped. */
export function Stopped(props: { size?: 10 | 12 }) {
  return (
    <svg width={props.size ?? 10} height={props.size ?? 10} viewBox="0 0 12 12" aria-hidden="true">
      <rect x="3" y="3" width="6" height="6" rx="1.25" fill="currentColor" />
    </svg>
  )
}

/** The dashed ring of something that waits its turn. */
export function Queued() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-dasharray="2 2" />
    </svg>
  )
}

/** The ringed check of something finished. */
export function Finished() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
      <path
        d="M3.9 6.1l1.4 1.4 2.8-2.9"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

export function PreviewPill() {
  const language = useLanguage()
  return <span data-slot="preview">{language.t("vxs.research.preview")}</span>
}

/** A centred line between two rules: something ended, and nothing is left of it here. */
export function Note(props: { children: JSX.Element }) {
  return (
    <div data-vxs-research="note" role="note">
      {props.children}
    </div>
  )
}

/** One 28 px activity row: a glyph, a name, what it is doing and a number or a time at the end. */
export function ActivityRow(props: {
  icon?: VxsIconProps["name"]
  glyph?: JSX.Element
  tone?: "running" | "ready"
  name: string
  detail: string
  end?: string
}) {
  return (
    <>
      <span data-slot="glyph" data-tone={props.tone} aria-hidden="true">
        {props.icon ? <VxsIcon name={props.icon} size={14} /> : props.glyph}
      </span>
      <span data-slot="name">{props.name}</span>
      <span data-slot="detail" title={props.detail}>
        {props.detail}
      </span>
      <span data-slot="space" />
      <Show when={props.end}>
        <span data-slot="end">{props.end}</span>
      </Show>
    </>
  )
}
