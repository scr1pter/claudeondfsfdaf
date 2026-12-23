import type { Artifact } from "@vectordevai/schema/artifact"

// The board's 14 px drawings that packages/ui's icon list does not hold in this form.
const PATHS = {
  page: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M3.5 12h17M12 3.5c2.5 2.6 3.7 5.4 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.4-3.7-8.5S9.5 6.1 12 3.5Z",
  document: "M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18",
  diagram: "M4.5 4.5h6v6h-6z M13.5 13.5h6v6h-6z M10.5 7.5h3.5a2.5 2.5 0 0 1 2.5 2.5v3.5",
  report: "M6 3.5h12v17H6z M9 8h6M9 11.5h6M9 15h3.5",
  screenshot:
    "M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z M8.5 13a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0",
  link: "M10.5 13.5a4 4 0 0 0 5.66 0l2.83-2.83a4 4 0 0 0-5.66-5.66l-1.06 1.06M13.5 10.5a4 4 0 0 0-5.66 0l-2.83 2.83a4 4 0 0 0 5.66 5.66l1.06-1.06",
  download: "M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14",
  search: "M4.5 10.5a6 6 0 1 0 12 0a6 6 0 1 0-12 0M15 15l5 5",
  back: "M19 12H5.5M11 6l-6 6 6 6",
  external: "M13.5 4.5h6v6M19.5 4.5l-8 8M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10",
  check: "M5.5 12.5l4.2 4.2 8.8-9.4",
} as const satisfies Record<Artifact.Kind, string> & Record<string, string>

export function ArtifactGlyph(props: { name: keyof typeof PATHS; size?: number; stroke?: number }) {
  return (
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
      <path d={PATHS[props.name]} />
    </svg>
  )
}

export function Chevron(props: { size?: number; up?: boolean }) {
  return (
    <svg
      width={props.size ?? 12}
      height={props.size ?? 12}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={props.up ? "M6.67 11.67L10 8.33L13.33 11.67" : "M6.67 8.33L10 11.67L13.33 8.33"} />
    </svg>
  )
}
