// The Models board's own drawings where they differ from the icon set's: 14 px, viewBox 24, round caps.
import type { JSX } from "solid-js"

const Glyph = (props: { size?: number; stroke?: number; children: JSX.Element }) => (
  <svg
    width={props.size ?? 14}
    height={props.size ?? 14}
    viewBox="0 0 24 24"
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

export const SearchGlyph = () => (
  <Glyph>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </Glyph>
)
export const ClearGlyph = () => (
  <Glyph size={12}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Glyph>
)
export const ChevronGlyph = () => (
  <Glyph size={12}>
    <path d="M6 9.5l6 6 6-6" />
  </Glyph>
)
export const CheckGlyph = () => (
  <Glyph stroke={2}>
    <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
  </Glyph>
)
export const PlusGlyph = () => (
  <Glyph>
    <path d="M12 5.5v13M5.5 12h13" />
  </Glyph>
)
export const SlidersGlyph = () => (
  <Glyph>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </Glyph>
)
export const NoticeGlyph = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)
