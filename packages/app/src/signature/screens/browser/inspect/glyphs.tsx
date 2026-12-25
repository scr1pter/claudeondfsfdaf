// The Browser C board's own drawings.
import { Match, Switch } from "solid-js"
import { Line } from "../glyphs"
import type { DeviceId } from "./devices"

export const DeviceGlyph = (props: { device: DeviceId }) => (
  <Line size={14}>
    <Switch>
      <Match when={props.device === "phone"}>
        <rect x="7" y="3" width="10" height="18" rx="2.5" />
        <path d="M11 18h2" />
      </Match>
      <Match when={props.device === "tablet"}>
        <rect x="5" y="3" width="14" height="18" rx="2.5" />
        <path d="M11 18h2" />
      </Match>
      <Match when={props.device === "desktop"}>
        <rect x="3" y="4.5" width="18" height="12" rx="2" />
        <path d="M9 20h6M12 16.5V20" />
      </Match>
      <Match when={props.device === "fit"}>
        <path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" />
      </Match>
    </Switch>
  </Line>
)
export const RotateGlyph = () => (
  <Line>
    <path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9M19.5 4.5V9H15" />
  </Line>
)
export const InspectGlyph = () => (
  <Line>
    <rect x="2.5" y="4.5" width="12.5" height="10" rx="2" />
    <path d="M6.5 19h4.5M8.75 14.5V19" />
    <rect x="16" y="8.5" width="5.5" height="11" rx="1.5" />
  </Line>
)
export const ClearGlyph = () => (
  <Line size={12}>
    <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
  </Line>
)
export const ChevronGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M6.67 8.33L10 11.67L13.33 8.33" />
  </svg>
)
export const ErrorGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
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
export const WarningGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.4"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M8 2.5 14.2 13.5H1.8Z M8 6.6v3.1 M8 11.7v.01" />
  </svg>
)
export const TargetGlyph = () => (
  <Line size={12}>
    <circle cx="12" cy="12" r="6" />
    <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
  </Line>
)
export const LogGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M6.5 8L8.64 10L6.5 12M10.93 12H13.5M2 18H18V2H2V18Z" />
  </svg>
)
