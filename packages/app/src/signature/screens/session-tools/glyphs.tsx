// The SessionTools board's glyphs that the shared icon set does not have, or draws with another shape.
import type { JSX } from "solid-js"

const glyphs = {
  file: { box: 24, stroke: 1.75, size: 14, d: "M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18" },
  eye: {
    box: 24,
    stroke: 1.75,
    size: 14,
    d: "M2.5 12s3.6-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.6 6.5-9.5 6.5S2.5 12 2.5 12zM14.75 12a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0z",
  },
  "explorer-pane": { box: 20, stroke: 1.5, size: 14, d: "M2.08 3.75H17.92V16.25H2.08Z M7.5 3.75V16.25" },
  "agent-pane": { box: 20, stroke: 1.5, size: 14, d: "M2.08 3.75H17.92V16.25H2.08Z M12.5 3.75V16.25" },
  back: { box: 24, stroke: 2, size: 12, d: "M19 12H5.5M11 6l-6 6 6 6" },
  files: { box: 24, stroke: 1.75, size: 16, d: "M8 3.5h6l4 4v9.5H8zM14 3.5v4h4M5 7v13.5h10" },
  search: { box: 24, stroke: 1.75, size: 16, d: "M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l5 5" },
  problems: { box: 16, stroke: 1.4, size: 16, d: "M8 2.5 14.2 13.5H1.8Z M8 6.6v3.1 M8 11.7v.01" },
  chevron: { box: 20, stroke: 1.75, size: 12, d: "M6.67 8.33L10 11.67L13.33 8.33" },
  close: { box: 24, stroke: 2.5, size: 10, d: "M6.5 6.5l11 11M17.5 6.5l-11 11" },
  plus: { box: 24, stroke: 1.75, size: 14, d: "M12 5.5v13M5.5 12h13" },
  task: { box: 20, stroke: 1.6, size: 12, d: "M10 2.08V17.92M7.08 3.75H2.08V16.25H7.08M12.92 16.25H17.92V3.75H12.92" },
  clear: {
    box: 12,
    stroke: 1,
    size: 20,
    d: "M10.75 6a4.75 4.75 0 1 1-9.5 0 4.75 4.75 0 0 1 9.5 0zM3.9 6.1l1.4 1.4 2.8-2.9",
  },
} as const

export function Glyph(props: { name: keyof typeof glyphs } & JSX.SvgSVGAttributes<SVGSVGElement>) {
  const glyph = () => glyphs[props.name]
  return (
    <svg
      width={glyph().size}
      height={glyph().size}
      viewBox={`0 0 ${glyph().box} ${glyph().box}`}
      fill="none"
      stroke="currentColor"
      stroke-width={glyph().stroke}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={glyph().d} />
    </svg>
  )
}

/** The turning dot beside an agent at work. */
export function Orbit() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
      <g data-vxs-part="editor-orbit">
        <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
      </g>
    </svg>
  )
}
