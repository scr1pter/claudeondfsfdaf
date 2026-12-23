// The sidebar's glyphs, copied path for path from the boards (Chat 104-213, More 89-150 and 301-311; FRAME 3.1-3.4,
// 3.9). Line glyphs are stroked with currentColor, round caps and joins; the colour comes from the part that draws them.
import type { JSX } from "solid-js"
import { ringDash } from "../data/codium-ring"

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

export const HideSidebarGlyph = () => (
  <Line size={16}>
    <rect x="3" y="4.5" width="18" height="15" rx="3" />
    <path d="M9 4.5v15" />
  </Line>
)

export const BackGlyph = () => (
  <Line size={14}>
    <path d="M14.5 6l-6 6 6 6" />
  </Line>
)

export const ForwardGlyph = () => (
  <Line size={14}>
    <path d="M9.5 6l6 6-6 6" />
  </Line>
)

export const AgentGlyph = () => (
  <Line size={14}>
    <rect x="7" y="7" width="10" height="10" rx="2.5" />
    <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
  </Line>
)

export const EditorGlyph = () => (
  <Line size={14}>
    <rect x="3.5" y="4" width="6" height="5" rx="1.5" />
    <path d="M6.5 9v8.5A1.5 1.5 0 0 0 8 19h4.5M6.5 12.5h6" />
    <rect x="12.5" y="10.5" width="8" height="4" rx="1.5" />
    <rect x="12.5" y="17" width="8" height="4" rx="1.5" />
  </Line>
)

export const NewSessionGlyph = () => (
  <Line size={16}>
    <path d="M11 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-4" />
    <path d="M17.6 3.9a1.9 1.9 0 0 1 2.7 2.7L13 13.9l-3.4.8.8-3.4z" />
  </Line>
)

export const SearchGlyph = () => (
  <Line size={16}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </Line>
)

export const AutomationsGlyph = () => (
  <Line size={16}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4.5v3.8h-3.8" />
    <path d="M12 8.5V12l2.5 1.8" />
  </Line>
)

export const OncallGlyph = (props: { size?: number }) => (
  <Line size={props.size ?? 16}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M6.5 12h2.6l1.6-3.2 2.8 6.4 1.6-3.2h2.4" />
  </Line>
)

/** Computer use (Commands 176), 12 px on a Live row. */
export const HandsGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M6.25 10.4167V4.79167C6.25 4.10131 6.80964 3.54167 7.5 3.54167C8.19036 3.54167 8.75 4.10131 8.75 4.79167V9.375M8.75 9.375V3.33333C8.75 2.64298 9.30964 2.08333 10 2.08333C10.6904 2.08333 11.25 2.64298 11.25 3.33333V9.375M11.25 9.375V4.375C11.25 3.68464 11.8096 3.125 12.5 3.125C13.1904 3.125 13.75 3.68464 13.75 4.375V11.0417M6.25 10.4167L5.06548 9.0625C4.60869 8.54045 3.81466 8.48795 3.29261 8.94474C2.81015 9.36689 2.73068 10.0886 3.10988 10.6061L6.0418 14.6074C6.98377 15.8929 8.48125 16.6667 10.0751 16.6667H11.25M13.3333 12.9167L17.9167 14.5833L15.8333 15.4167L15 17.5L13.3333 12.9167Z" />
  </svg>
)

export const VectorscopeGlyph = (props: { size?: number }) => (
  <Line size={props.size ?? 16}>
    <circle cx="12" cy="12" r="7.5" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
  </Line>
)

export const MoreGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="none" aria-hidden="true">
    <circle cx="6" cy="12" r="1.4" fill="currentColor" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    <circle cx="18" cy="12" r="1.4" fill="currentColor" />
  </svg>
)

export const CloudGlyph = (props: { size?: number }) => (
  <Line size={props.size ?? 12}>
    <path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z" />
    <rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8" />
  </Line>
)

export const ChevronDownGlyph = () => (
  <Line size={14}>
    <path d="M6 9.5l6 6 6-6" />
  </Line>
)

/** The needs-you diamond (12 box), at 10 or 12 px. */
export const DiamondGlyph = (props: { size?: number }) => (
  <svg width={props.size ?? 12} height={props.size ?? 12} viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)

/** The running orbit (12 box): a faint ring and a dot that goes round it. */
export const OrbitGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <g data-vxs-orbit>
      <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
    </g>
  </svg>
)

export const DashboardGlyph = () => (
  <Line size={16} box={16} stroke={1.25}>
    <rect x="2.3" y="2.6" width="4.7" height="4.7" rx="1.1" />
    <rect x="9" y="2.6" width="4.7" height="4.7" rx="1.1" />
    <rect x="2.3" y="8.7" width="4.7" height="4.7" rx="1.1" />
    <rect x="9" y="8.7" width="4.7" height="4.7" rx="1.1" />
  </Line>
)

export const RunsGlyph = () => (
  <Line size={16} box={16} stroke={1.25}>
    <circle cx="8" cy="3.4" r="1.6" />
    <circle cx="3.6" cy="12.4" r="1.6" />
    <circle cx="12.4" cy="12.4" r="1.6" />
    <path d="M7.2 4.8 4.4 11M8.8 4.8l2.8 6.2M5.2 12.4h5.6" />
  </Line>
)

export const McpGlyph = () => (
  <Line size={16} box={16} stroke={1.25}>
    <path d="M3.25 5.25a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm9.5 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 14.75a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM4.95 4.3l1.8 6.5M11.05 4.3l-1.8 6.5M5.1 3.25h5.8" />
  </Line>
)

export const PluginGlyph = () => (
  <Line size={16} box={16} stroke={1.25}>
    <path d="M6.1 1.6v2.7M9.9 1.6v2.7M4.6 4.3h6.8v1.7a3.4 3.4 0 0 1-6.8 0V4.3ZM8 9.4v.9c0 1.5-3.2.9-3.2 2.4 0 1.4 2.7 1.6 4.6.9" />
  </Line>
)

export const ConnectedGlyph = () => (
  <Line size={16}>
    <circle cx="6" cy="12" r="2.5" />
    <circle cx="18" cy="6" r="2.5" />
    <circle cx="18" cy="18" r="2.5" />
    <path d="M8.3 11l7.4-3.8M8.3 13l7.4 3.8" />
  </Line>
)

/** The 14 px progress ring: a faint track and an accent arc for the share done. */
export const ProgressRingGlyph = (props: { share: number }) => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <circle cx="7" cy="7" r="5.5" fill="none" stroke="var(--vxs-hairline-strong)" stroke-width="2" />
    <circle
      cx="7"
      cy="7"
      r="5.5"
      fill="none"
      stroke="var(--vxs-accent)"
      stroke-width="2"
      stroke-dasharray={ringDash(props.share)}
      transform="rotate(-90 7 7)"
    />
  </svg>
)

export const HelpGlyph = () => (
  <Line size={14} box={16} stroke={1.25}>
    <circle cx="8" cy="8" r="6.1" />
    <path d="M6.2 6.25a1.85 1.85 0 0 1 3.6.55c0 1.15-1.8 1.35-1.8 2.4" />
    <circle cx="8" cy="11.35" r="0.7" fill="currentColor" stroke="none" />
  </Line>
)

export const SettingsGlyph = () => (
  <Line size={14} box={16} stroke={1.25}>
    <path d="M8 10.35A2.35 2.35 0 1 0 8 5.65a2.35 2.35 0 0 0 0 4.7Zm4.72-1.35a4.8 4.8 0 0 0 0-2l1.2-.92-1.2-2.08-1.42.58a5.1 5.1 0 0 0-1.72-1L9.4 2H6.6l-.18 1.58a5.1 5.1 0 0 0-1.72 1L3.28 4l-1.2 2.08 1.2.92a4.8 4.8 0 0 0 0 2l-1.2.92L3.28 12l1.42-.58a5.1 5.1 0 0 0 1.72 1L6.6 14h2.8l.18-1.58a5.1 5.1 0 0 0 1.72-1l1.42.58 1.2-2.08-1.2-.92Z" />
  </Line>
)

export const UpdateGlyph = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    stroke="currentColor"
    stroke-width="1.3"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M7 11V3M3.5 7.63L7 11L10.5 7.63" />
  </svg>
)

/** The Update button's 12 px spinner (FRAME 3.9), with today's hook. */
export const SpinnerGlyph = () => (
  <svg data-vxs-spin data-vector-update-spinner width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <path d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)
