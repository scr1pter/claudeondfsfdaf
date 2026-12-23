// The Plan board's own small marks, copied from its svg (Plan 645-760). The icon set has none of them at these sizes.
import { Match, Switch } from "solid-js"
import type { StepLook, SubstepLook } from "./plan-model"

type Size = { size: number }

export const OrbitGlyph = (props: Size) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <g data-slot="orbit">
      <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
    </g>
  </svg>
)
export const DiamondGlyph = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)
export const DoneGlyph = (props: Size) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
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
export const StopGlyph = (props: Size) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2.75" y="2.75" width="6.5" height="6.5" rx="1.5" fill="currentColor" />
  </svg>
)
const SkipGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
    <path d="M4 6h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)
const FailGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
    <path
      d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
    />
  </svg>
)
export const CommentGlyph = (props: Size) => (
  <svg
    width={props.size}
    height={props.size}
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.4"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M16.25 3.75H3.75V16.25L6.875 14.4643H16.25V3.75Z" />
  </svg>
)
const line = (size: number, d: string, stroke = 1.75) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={stroke}
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)
export const FileGlyph = () => line(12, "M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18")
export const CrossGlyph = () => line(12, "M6.5 6.5l11 11M17.5 6.5l-11 11")
export const TrashGlyph = () => line(14, "M5 7h14M10 4.5h4M7 7l1 12.5h8L17 7")
export const OpenFileGlyph = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M12.5 3.5H6.5v17h12v-6" />
    <path d="M15 3.5h5.5V9M20.5 3.5l-7 7" />
  </svg>
)
export const MoreGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2.2" y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
    <rect x="7.2" y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
    <rect x="12.2" y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
  </svg>
)
export const HandleGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="4" cy="3" r="1" fill="currentColor" />
    <circle cx="8" cy="3" r="1" fill="currentColor" />
    <circle cx="4" cy="6" r="1" fill="currentColor" />
    <circle cx="8" cy="6" r="1" fill="currentColor" />
    <circle cx="4" cy="9" r="1" fill="currentColor" />
    <circle cx="8" cy="9" r="1" fill="currentColor" />
  </svg>
)

/** The marker in front of a step. A waiting step shows its number. */
export function StepMark(props: { look: StepLook; number: number; label: string }) {
  return (
    <span role="img" aria-label={props.label} data-slot="mark" data-look={props.look}>
      <Switch fallback={props.number}>
        <Match when={props.look === "running"}>
          <OrbitGlyph size={12} />
        </Match>
        <Match when={props.look === "done"}>
          <DoneGlyph size={14} />
        </Match>
        <Match when={props.look === "stopped"}>
          <StopGlyph size={14} />
        </Match>
        <Match when={props.look === "skipped"}>
          <SkipGlyph />
        </Match>
        <Match when={props.look === "failed"}>
          <FailGlyph />
        </Match>
      </Switch>
    </span>
  )
}

export function SubstepMark(props: { look: SubstepLook }) {
  return (
    <span aria-hidden="true" data-slot="mark" data-look={props.look}>
      <Switch
        fallback={
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <circle cx="5" cy="5" r="3.75" fill="none" stroke="currentColor" stroke-width="1.25" />
          </svg>
        }
      >
        <Match when={props.look === "done"}>{line(10, "M5.5 12.5l4.2 4.2 8.8-9.4", 2)}</Match>
        <Match when={props.look === "running"}>
          <OrbitGlyph size={10} />
        </Match>
      </Switch>
    </span>
  )
}
