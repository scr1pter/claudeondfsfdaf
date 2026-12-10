// The sidebar's glyphs, drawn exactly as the boards draw them (FRAME 3.1-3.4, 3.9, More 129-150): viewBox, stroke
// width and paths are the board's own, so the pixels match. Round caps and joins, currentColor.
import type { JSX } from "solid-js"
import { ringDash } from "../data/codium-ring"

type SvgProps = { size: number; vb: number; sw?: number; fill?: boolean; children: JSX.Element; class?: string }

function Svg(props: SvgProps) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${props.vb} ${props.vb}`}
      fill="none"
      stroke={props.fill ? "none" : "currentColor"}
      stroke-width={props.fill ? undefined : props.sw}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={props.class}
    >
      {props.children}
    </svg>
  )
}

const line = (size: number, children: JSX.Element) => (
  <Svg size={size} vb={24} sw={1.75}>
    {children}
  </Svg>
)

export const SidebarToggleGlyph = () =>
  line(
    16,
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
      <path d="M9 4.5v15" />
    </>,
  )
export const BackGlyph = () => line(14, <path d="M14.5 6l-6 6 6 6" />)
export const ForwardGlyph = () => line(14, <path d="M9.5 6l6 6-6 6" />)
export const AgentGlyph = () =>
  line(
    14,
    <>
      <rect x="7" y="7" width="10" height="10" rx="2.5" />
      <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
    </>,
  )
export const EditorGlyph = () =>
  line(
    14,
    <>
      <rect x="3.5" y="4" width="6" height="5" rx="1.5" />
      <path d="M6.5 9v8.5A1.5 1.5 0 0 0 8 19h4.5M6.5 12.5h6" />
      <rect x="12.5" y="10.5" width="8" height="4" rx="1.5" />
      <rect x="12.5" y="17" width="8" height="4" rx="1.5" />
    </>,
  )

export const NewSessionGlyph = () =>
  line(
    16,
    <>
      <path d="M11 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-4" />
      <path d="M17.6 3.9a1.9 1.9 0 0 1 2.7 2.7L13 13.9l-3.4.8.8-3.4z" />
    </>,
  )
export const SearchGlyph = () =>
  line(
    16,
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>,
  )
export const AutomationsGlyph = () =>
  line(
    16,
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v3.8h-3.8" />
      <path d="M12 8.5V12l2.5 1.8" />
    </>,
  )
export const OncallGlyph = () =>
  line(
    16,
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6.5 12h2.6l1.6-3.2 2.8 6.4 1.6-3.2h2.4" />
    </>,
  )
export const LensGlyph = (props: { size?: number }) =>
  line(
    props.size ?? 16,
    <>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
    </>,
  )
export const MoreGlyph = () => (
  <Svg size={16} vb={24} fill>
    <circle cx="6" cy="12" r="1.4" fill="currentColor" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    <circle cx="18" cy="12" r="1.4" fill="currentColor" />
  </Svg>
)
export const CloudGlyph = (props: { size?: number }) =>
  line(
    props.size ?? 14,
    <>
      <path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z" />
      <rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8" />
    </>,
  )
export const ChevronDownGlyph = (props: { size?: number }) => line(props.size ?? 14, <path d="M6 9.5l6 6 6-6" />)

/** The needs-you diamond (12 box). */
export const DiamondGlyph = (props: { size: number }) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)

/** The running orbit (12 box): a faint ring and a dot that circles it. */
export const OrbitGlyph = (props: { size?: number }) => (
  <svg width={props.size ?? 12} height={props.size ?? 12} viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <g data-vxs-orbit="" style={{ "transform-origin": "6px 6px" }}>
      <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
    </g>
  </svg>
)

const quiet = (children: JSX.Element) => (
  <Svg size={14} vb={16} sw={1.25}>
    {children}
  </Svg>
)
export const HelpGlyph = () =>
  quiet(
    <>
      <circle cx="8" cy="8" r="6.1" />
      <path d="M6.2 6.25a1.85 1.85 0 0 1 3.6.55c0 1.15-1.8 1.35-1.8 2.4" />
      <circle cx="8" cy="11.35" r="0.7" fill="currentColor" stroke="none" />
    </>,
  )
export const GearGlyph = () =>
  quiet(
    <path d="M8 10.35A2.35 2.35 0 1 0 8 5.65a2.35 2.35 0 0 0 0 4.7Zm4.72-1.35a4.8 4.8 0 0 0 0-2l1.2-.92-1.2-2.08-1.42.58a5.1 5.1 0 0 0-1.72-1L9.4 2H6.6l-.18 1.58a5.1 5.1 0 0 0-1.72 1L3.28 4l-1.2 2.08 1.2.92a4.8 4.8 0 0 0 0 2l-1.2.92L3.28 12l1.42-.58a5.1 5.1 0 0 0 1.72 1L6.6 14h2.8l.18-1.58a5.1 5.1 0 0 0 1.72-1l1.42.58 1.2-2.08-1.2-.92Z" />,
  )
export const UpdateGlyph = () => (
  <Svg size={14} vb={14} sw={1.3}>
    <path d="M7 11V3M3.5 7.63L7 11L10.5 7.63" />
  </Svg>
)
export const SpinnerGlyph = () => (
  <svg data-vxs-spin="" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <path d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)

// More menu glyphs (More board 129-150, 16 px slot).
const small = (children: JSX.Element) => (
  <Svg size={16} vb={16} sw={1.25}>
    {children}
  </Svg>
)
const moreGlyphs: Record<string, () => JSX.Element> = {
  dashboard: () =>
    small(
      <>
        <rect x="2.3" y="2.6" width="4.7" height="4.7" rx="1.1" />
        <rect x="9" y="2.6" width="4.7" height="4.7" rx="1.1" />
        <rect x="2.3" y="8.7" width="4.7" height="4.7" rx="1.1" />
        <rect x="9" y="8.7" width="4.7" height="4.7" rx="1.1" />
      </>,
    ),
  runs: () =>
    small(
      <>
        <circle cx="8" cy="3.4" r="1.6" />
        <circle cx="3.6" cy="12.4" r="1.6" />
        <circle cx="12.4" cy="12.4" r="1.6" />
        <path d="M7.2 4.8 4.4 11M8.8 4.8l2.8 6.2M5.2 12.4h5.6" />
      </>,
    ),
  mcp: () =>
    small(
      <path d="M3.25 5.25a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm9.5 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 14.75a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM4.95 4.3l1.8 6.5M11.05 4.3l-1.8 6.5M5.1 3.25h5.8" />,
    ),
  plugin: () =>
    small(<path d="M6.1 1.6v2.7M9.9 1.6v2.7M4.6 4.3h6.8v1.7a3.4 3.4 0 0 1-6.8 0V4.3ZM8 9.4v.9c0 1.5-3.2.9-3.2 2.4 0 1.4 2.7 1.6 4.6.9" />),
  connected: () =>
    line(
      16,
      <>
        <circle cx="6" cy="12" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <path d="M8.3 11l7.4-3.8M8.3 13l7.4 3.8" />
      </>,
    ),
}

/** A More row glyph by its registry name, or undefined for names this file does not draw. */
export function moreGlyph(name: string): JSX.Element | undefined {
  return moreGlyphs[name]?.()
}

/** The Getting started progress ring (14 box): the track, then the accent arc for the share done. */
export const ProgressRing = (props: { percent: number }) => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <circle cx="7" cy="7" r="5.5" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2" />
    <circle
      cx="7"
      cy="7"
      r="5.5"
      fill="none"
      stroke="var(--vxs-accent)"
      stroke-width="2"
      stroke-dasharray={ringDash(props.percent, 5.5)}
      transform="rotate(-90 7 7)"
    />
  </svg>
)
