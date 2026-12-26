// The Automations board's own glyphs, copied path for path. The diamond and the running orbit are the sidebar's.
import type { JSX } from "solid-js"

function Line(props: { size: number; box?: number; stroke?: number; children: JSX.Element }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${props.box ?? 24} ${props.box ?? 24}`}
      fill="none"
      stroke="currentColor"
      stroke-width={props.stroke ?? 1.75}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  )
}

export const AutomationsHeadGlyph = () => (
  <Line size={14}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4.5v3.8h-3.8" />
    <path d="M12 8.5V12l2.5 1.8" />
  </Line>
)

export const PlusGlyph = () => (
  <Line size={12} stroke={2.25}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Line>
)

export const CrossGlyph = () => (
  <Line size={10} stroke={2.25}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Line>
)

export const TickGlyph = () => (
  <Line size={10} stroke={3}>
    <path d="M5.5 12.5l4 4 9-9" />
  </Line>
)

export const ChevronGlyph = () => (
  <Line size={12} box={20}>
    <path d="M6.67 8.33L10 11.67L13.33 8.33" />
  </Line>
)

export const PlayGlyph = () => (
  <Line size={12}>
    <path d="M8 5.5v13l10.5-6.5z" />
  </Line>
)

export const PauseGlyph = () => (
  <Line size={12}>
    <path d="M9 6v12M15 6v12" />
  </Line>
)

export const DoneGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 12 12"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    aria-hidden="true"
  >
    <circle cx="6" cy="6" r="4.75" />
    <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
)

export const FailedGlyph = () => (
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

/** Not run yet; also a suggestion. */
export const WaitingGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-dasharray="2 2" />
  </svg>
)

/** A run that came to nothing. */
export const NothingGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.25" />
  </svg>
)
