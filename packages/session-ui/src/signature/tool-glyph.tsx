import { Match, Switch } from "solid-js"

/** The transcript's 16 px lead glyphs (FRAME 6.3). Keys are the legacy `BasicTool` icon names. */
export type ToolGlyphName = "search" | "file" | "terminal" | "globe" | "plug" | "edit" | "task" | "think" | "generic"

const GLYPH: Record<string, ToolGlyphName> = {
  "magnifying-glass": "search",
  "magnifying-glass-menu": "search",
  glasses: "file",
  console: "terminal",
  "window-cursor": "globe",
  mcp: "plug",
  "code-lines": "edit",
  hands: "edit",
  task: "task",
  brain: "think",
}

export function toolGlyphName(icon: string | undefined): ToolGlyphName {
  return (icon && GLYPH[icon]) || "generic"
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "round" as const,
  "stroke-linejoin": "round" as const,
}

export function ToolGlyph(props: { name: ToolGlyphName }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" {...stroke}>
      <Switch
        fallback={
          <>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M8.5 12h7" />
          </>
        }
      >
        <Match when={props.name === "search"}>
          <circle cx="10.5" cy="10.5" r="6" />
          <path d="M15 15l5 5" />
        </Match>
        <Match when={props.name === "file"}>
          <path d="M13.5 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5z" />
          <path d="M13.5 3.5v5h5" />
        </Match>
        <Match when={props.name === "terminal"}>
          <g transform="translate(2 2) scale(1.1)" stroke-width="1.5">
            <path d="M6.5 8L8.64 10L6.5 12M10.93 12H13.5M2 18H18V2H2V18Z" />
          </g>
        </Match>
        <Match when={props.name === "globe"}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5s1.2-6.1 3.6-8.5z" />
        </Match>
        <Match when={props.name === "plug"}>
          <path d="M9 3.5v4M15 3.5v4M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0V7.5zM12 16.5v4" />
        </Match>
        <Match when={props.name === "edit"}>
          <path d="M4.5 19.5l1-4.2 9.8-9.8a1.8 1.8 0 0 1 2.5 0l.7.7a1.8 1.8 0 0 1 0 2.5l-9.8 9.8-4.2 1z" />
        </Match>
        <Match when={props.name === "task"}>
          <path d="M6.5 5.5h11v13h-11zM9.5 9.5h5M9.5 13h3" />
        </Match>
        <Match when={props.name === "think"}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M9 10.5c0-1.7 1.3-3 3-3s3 1.3 3 3c0 2-3 2.2-3 4.5M12 17.5v.1" />
        </Match>
      </Switch>
    </svg>
  )
}

/** The 12 px orbit for a running row (FRAME 6.7). The spin is CSS: `.vxs-orbit`. */
export function Orbit() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" data-slot="vxs-orbit">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
      <g class="vxs-orbit" style={{ "transform-origin": "6px 6px" }}>
        <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
      </g>
    </svg>
  )
}

/** The 12 px stop square of a call the user stopped (SessionTools, SnapCard). */
export function StoppedGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" data-slot="vxs-stopped">
      <rect x="3" y="3" width="6" height="6" rx="1.25" fill="currentColor" />
    </svg>
  )
}

/** The 12 px green check of questions that were answered (SessionTools). */
export function AnsweredGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden="true"
      data-slot="vxs-answered"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="6" cy="6" r="4.75" />
      <path d="M3.9 6.1l1.4 1.4 2.8-2.9" />
    </svg>
  )
}

/** The failed-row glyph (FRAME 6.3). */
export function FailedGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
    >
      <circle cx="8" cy="8" r="6" />
      <path d="M3.76 12.24 12.24 3.76" />
    </svg>
  )
}
