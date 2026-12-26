// The Vectorscope boards' own drawings. The shared icon set has another drawing, or none, for each of these.
import type { JSX } from "solid-js"

const Line = (props: { size: number; box?: number; stroke?: number; children: JSX.Element }) => (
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

export const Lens = (props: { size: number; stroke?: number }) => (
  <Line size={props.size} stroke={props.stroke}>
    <circle cx="12" cy="12" r="7.5" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
  </Line>
)

export const Rows = () => (
  <Line size={16}>
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <circle cx="4.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="4.5" cy="17.5" r="1" fill="currentColor" stroke="none" />
  </Line>
)

export const Pull = (props: { size?: number }) => (
  <Line size={props.size ?? 16} box={16} stroke={1.25}>
    <circle cx="4.2" cy="3.6" r="1.5" />
    <circle cx="4.2" cy="12.4" r="1.5" />
    <circle cx="11.8" cy="12.4" r="1.5" />
    <path d="M4.2 5.1v5.8M11.8 10.9V6.4a2 2 0 0 0-2-2H7.4m0 0 1.6-1.5M7.4 4.4 9 5.9" />
  </Line>
)

export const Shield = () => (
  <Line size={12}>
    <path d="M12 3.5l7 2.6v5.4c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6.1z" />
  </Line>
)

export const Search = () => (
  <Line size={14}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </Line>
)

export const Cloud = () => (
  <Line size={12}>
    <path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z" />
    <rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8" />
  </Line>
)

export const ModelServer = (props: { size: number }) => (
  <Line size={props.size}>
    <rect x="4" y="4" width="16" height="7" rx="2" />
    <rect x="4" y="13" width="16" height="7" rx="2" />
    <path d="M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4" />
  </Line>
)

export const Computer = () => (
  <Line size={12}>
    <rect x="5" y="5" width="14" height="10" rx="2" />
    <path d="M3 19h18" />
  </Line>
)

export const FileIcon = () => (
  <Line size={14}>
    <path d="M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18" />
  </Line>
)

export const Cross = (props: { size: number }) => (
  <Line size={props.size}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Line>
)

export const Plus = () => (
  <Line size={12} stroke={2.25}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Line>
)

export const SignOut = () => (
  <Line size={12} box={16} stroke={1.4}>
    <path d="M6.5 2.75H4A1.25 1.25 0 0 0 2.75 4v8A1.25 1.25 0 0 0 4 13.25h2.5M10 5l3 3-3 3M13 8H6.5" />
  </Line>
)

export const Refresh = () => (
  <Line size={12} box={16} stroke={1.25}>
    <path d="M13 8a5 5 0 1 1-1.46-3.54M13 2.75v2.5h-2.5" />
  </Line>
)

export const Rules = (props: { size?: number }) => (
  <Line size={props.size ?? 12} box={16} stroke={1.25}>
    <path d="M4.5 2.5h7a1 1 0 0 1 1 1v10l-4.5-2.5-4.5 2.5v-10a1 1 0 0 1 1-1zM6 6h4M6 8.5h2.5" />
  </Line>
)

export const External = () => (
  <Line size={12}>
    <path d="M13.5 4.5h6v6M19.5 4.5l-8 8M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10" />
  </Line>
)

export const ChevronRight = () => (
  <Line size={12} box={20}>
    <path d="M8 15L13 10L8 5" />
  </Line>
)

export const ChevronDown = () => (
  <Line size={12} box={20}>
    <path d="M6.67 8.33L10 11.67L13.33 8.33" />
  </Line>
)

export const Check = (props: { size: number; stroke?: number }) => (
  <Line size={props.size} stroke={props.stroke}>
    <path d="M5.5 12.5l4 4 9-9" />
  </Line>
)

/** Something is running: the ring stands still and the dot goes round. */
export const Orbit = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <g class="vxs-orbit" style={{ "transform-origin": "6px 6px", animation: "vxs-orbit 1.6s linear infinite" }}>
      <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
    </g>
  </svg>
)

export const Diamond = (props: { size?: number }) => (
  <svg width={props.size ?? 12} height={props.size ?? 12} viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)

export const CrossRing = () => (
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

export const CheckRing = (props: { size?: number }) => (
  <svg width={props.size ?? 10} height={props.size ?? 10} viewBox="0 0 12 12" aria-hidden="true">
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

export const DashRing = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-dasharray="2 2" />
  </svg>
)

export const CheckMark = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M2.6 6.3l2.2 2.2 4.6-4.8"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
)

export const Wand = () => (
  <Line size={14} box={16} stroke={1.25}>
    <path d="m2.5 13.5 7.5-7.5M11.5 2v2M13.75 4.5h-2M13 3l-1 1M9 3.5l.75 1M12.75 7.25l-1-.75" />
  </Line>
)

export const Comment = () => (
  <Line size={14} box={20} stroke={1.4}>
    <path d="M16.25 3.75H3.75V16.25L6.875 14.4643H16.25V3.75Z" />
  </Line>
)

/** The two as the conversation's boards draw them. */
export const ChatWand = () => (
  <Line size={14}>
    <path d="M4.5 19.5l10-10M13 5v2.5M11.75 6.25h2.5M18.5 9v2M17.5 10h2M17 3.5v1.5M16.25 4.25h1.5" />
  </Line>
)

export const ChatComment = () => (
  <Line size={14}>
    <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H10l-4 3.5V16.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z" />
  </Line>
)

export const Workspace = () => (
  <Line size={14}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Line>
)

export const Merge = (props: { size: number }) => (
  <Line size={props.size} box={16} stroke={1.25}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="9" r="1.5" />
    <path d="M4.5 5v6M4.5 5c0 2.5 2 4 5.5 4" />
  </Line>
)
