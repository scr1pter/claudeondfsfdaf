// The Browser boards' own drawings, shared by its views. The icon set draws these on another grid.
import type { JSX } from "solid-js"

export const Line = (props: { size?: number; width?: number; children: JSX.Element }) => (
  <svg
    width={props.size ?? 16}
    height={props.size ?? 16}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={props.width ?? 1.75}
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {props.children}
  </svg>
)

export const GlobeGlyph = () => (
  <Line size={12}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.5 2.6 3.7 5.4 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.4-3.7-8.5S9.5 6.1 12 3.5Z" />
  </Line>
)
export const CrossGlyph = (props: { size?: number; width?: number }) => (
  <Line size={props.size} width={props.width}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Line>
)
export const PlusGlyph = () => (
  <Line>
    <path d="M12 5v14M5 12h14" />
  </Line>
)
export const ServersGlyph = () => (
  <Line>
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <path d="M4 12h16M8 8h3M8 16h3" />
  </Line>
)
export const MoreGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="6" cy="12" r="1.5" />
    <circle cx="12" cy="12" r="1.5" />
    <circle cx="18" cy="12" r="1.5" />
  </svg>
)
/** Out of the panel, into a window of its own. */
export const WindowGlyph = () => (
  <Line>
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <rect x="12" y="11.5" width="5.5" height="4.5" rx="1" fill="currentColor" stroke="none" />
  </Line>
)
export const CollapseGlyph = () => (
  <Line>
    <path d="M19.5 10H14V4.5M4.5 14H10v5.5M14 10l6-6M10 14l-6 6" />
  </Line>
)
export const MinusGlyph = () => (
  <Line size={14}>
    <path d="M6 12h12" />
  </Line>
)
export const DoneGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <circle cx="6" cy="6" r="4.75" />
    <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
)
export const ExpandGlyph = (props: { size?: number }) => (
  <Line size={props.size}>
    <path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5l-6 6M4.5 19.5l6-6" />
  </Line>
)
export const BackGlyph = () => (
  <Line>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </Line>
)
export const ForwardGlyph = () => (
  <Line>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Line>
)
export const ReloadGlyph = () => (
  <Line>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4.5v3.8h-3.8" />
  </Line>
)
export const LockGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5 7V5.2a3 3 0 0 1 6 0V7M4.2 7h7.6v6H4.2z" />
  </svg>
)
export const PickGlyph = () => (
  <Line>
    <path d="M6 3.5V18l3.8-3.4 2.6 5.7 2.3-1-2.6-5.7H17z" />
  </Line>
)
export const PlayGlyph = () => (
  <Line size={14} width={2}>
    <path d="M8 5.5v13l10.5-6.5z" />
  </Line>
)
export const GoGlyph = () => (
  <Line size={14} width={2}>
    <path d="M5.5 12h13M13 6.5l5.5 5.5-5.5 5.5" />
  </Line>
)
export const UpGlyph = () => (
  <Line size={12}>
    <path d="M6 14.5l6-6 6 6" />
  </Line>
)
export const PreviousGlyph = () => (
  <Line size={14}>
    <path d="M14.5 6l-6 6 6 6" />
  </Line>
)
export const NextGlyph = () => (
  <Line size={14}>
    <path d="M9.5 6l6 6-6 6" />
  </Line>
)
/** The turning mark of work in progress. */
export const OrbitGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <g data-slot="orbit">
      <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
    </g>
  </svg>
)
export const SpinGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <circle cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <g data-slot="spin">
      <path d="M7 1.75a5.25 5.25 0 0 1 5.25 5.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </g>
  </svg>
)
export const NeedsGlyph = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)
export const PausedGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="3" y="3" width="1.5" height="6" rx="0.75" fill="currentColor" />
    <rect x="7.5" y="3" width="1.5" height="6" rx="0.75" fill="currentColor" />
  </svg>
)
