// The chips row's glyphs, drawn as the Chat board draws them (FRAME 8.1-8.2). They differ from the sidebar's
// VxsIcon set (other stroke widths and shapes), so they live here.
import type { JSX } from "solid-js"

const Svg = (props: { size: number; box?: number; stroke?: number; children: JSX.Element }) => (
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

export const HostMacGlyph = (props: { size?: number }) => (
  <Svg size={props.size ?? 14}>
    <rect x="5" y="5" width="14" height="10" rx="2" />
    <path d="M3 19h18" />
  </Svg>
)

export const HostCloudGlyph = (props: { size?: number }) => (
  <Svg size={props.size ?? 14}>
    <path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z" />
    <rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8" />
  </Svg>
)

export const ModelGlyph = () => (
  <Svg size={14}>
    <rect x="4" y="4" width="16" height="7" rx="2" />
    <rect x="4" y="13" width="16" height="7" rx="2" />
    <path d="M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4" />
  </Svg>
)

export const BranchGlyph = (props: { size?: number }) => (
  <Svg size={props.size ?? 12}>
    <circle cx="7" cy="5.5" r="2" />
    <circle cx="7" cy="18.5" r="2" />
    <circle cx="17" cy="7.5" r="2" />
    <path d="M7 7.5v9M17 9.5c0 3.5-2.5 4.5-6 5L7 16" />
  </Svg>
)

export const CheckGlyph = () => (
  <Svg size={14}>
    <path d="M5.5 12.5l4 4 9-9" />
  </Svg>
)

export const FolderGlyph = () => (
  <Svg size={14}>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  </Svg>
)

export const CloneGlyph = () => (
  <Svg size={14}>
    <path d="M12 4v10M8 10.5l4 4 4-4M5 19.5h14" />
  </Svg>
)

/** The 12 px chevron every chip ends with (`span.vxs-cv`). */
export const Chevron = () => (
  <span class="vxs-cv" data-part="chevron" aria-hidden="true">
    <Svg size={12} box={20}>
      <path d="M6.67 8.33L10 11.67L13.33 8.33" />
    </Svg>
  </span>
)

/** The 6 px status dot of the Mode and Speed chips. */
export const Dot = (props: { color: string; size?: number }) => (
  <span
    data-part="dot"
    aria-hidden="true"
    style={{ width: `${props.size ?? 6}px`, height: `${props.size ?? 6}px`, background: props.color }}
  />
)
