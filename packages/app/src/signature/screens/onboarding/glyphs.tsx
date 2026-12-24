// The first run's own drawings, copied path for path from the Onboarding board. No brand marks: every provider has the
// same key.
import type { JSX } from "solid-js"

function Line(props: { size?: number; box?: number; stroke?: number; children: JSX.Element }) {
  return (
    <svg
      width={props.size ?? 14}
      height={props.size ?? 14}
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

export const FolderGlyph = () => (
  <Line>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  </Line>
)

export const DownloadGlyph = () => (
  <Line>
    <path d="M12 4v10M8 10.5l4 4 4-4M5 19.5h14" />
  </Line>
)

export const BackGlyph = () => (
  <Line>
    <path d="M19 12H5.5M11 6l-6 6 6 6" />
  </Line>
)

export const CloseGlyph = () => (
  <Line>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Line>
)

export const ChipGlyph = () => (
  <Line>
    <rect x="7" y="7" width="10" height="10" rx="2.5" />
    <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
  </Line>
)

export const KeyGlyph = () => (
  <Line>
    <circle cx="8" cy="15" r="3.5" />
    <path d="M10.5 12.5L19 4M16 7l2.5 2.5M13.5 9.5l2 2" />
  </Line>
)

export const ScreenGlyph = () => (
  <Line box={16} stroke={1.25}>
    <path d="M2.5 4.25A1.25 1.25 0 0 1 3.75 3h8.5a1.25 1.25 0 0 1 1.25 1.25v5.5A1.25 1.25 0 0 1 12.25 11h-8.5A1.25 1.25 0 0 1 2.5 9.75v-5.5ZM6 13.5h4M8 11v2.5" />
  </Line>
)

export const LinkGlyph = () => (
  <Line>
    <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
  </Line>
)

export const ShieldGlyph = () => (
  <Line size={16} box={16} stroke={1.25}>
    <path d="M8 1.9 3.1 3.7v3.9c0 3 2.05 5.45 4.9 6.5 2.85-1.05 4.9-3.5 4.9-6.5V3.7L8 1.9Zm-2.1 6.2 1.45 1.45L10.2 6.7" />
  </Line>
)

export const BinGlyph = () => (
  <Line>
    <path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" />
  </Line>
)

export const PlusGlyph = () => (
  <Line size={12}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Line>
)

/** The mark of the chosen row. */
export const PickedGlyph = () => (
  <Line stroke={2}>
    <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
  </Line>
)

/** The tick inside a checked box. */
export const TickGlyph = () => (
  <Line size={10} stroke={3}>
    <path d="M5.5 12.5l4 4 9-9" />
  </Line>
)
