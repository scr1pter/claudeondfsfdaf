// The 16 px tool glyphs, the 12 px place glyphs and the small marks of the Connections board, at its strokes.
import { Match, Switch, type JSX } from "solid-js"
import type { ToolGlyph, ToolPlace, ToolState } from "./connections-model"

const TOOL: Record<ToolGlyph, { box: number; stroke: number; draw: () => JSX.Element }> = {
  lens: {
    box: 24,
    stroke: 1.75,
    draw: () => (
      <>
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="12" cy="12" r="2.5" />
        <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
      </>
    ),
  },
  task: {
    box: 20,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M10 2.08V17.92M7.08 3.75H2.08V16.25H7.08M12.92 16.25H17.92V3.75H12.92" />
      </>
    ),
  },
  window: {
    box: 16,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M2.25 4.25A1.25 1.25 0 0 1 3.5 3h9A1.25 1.25 0 0 1 13.75 4.25v6.5A1.25 1.25 0 0 1 12.5 12h-9a1.25 1.25 0 0 1-1.25-1.25v-6.5Z M2.75 5.5h10.5" />
      </>
    ),
  },
  hands: {
    box: 20,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M6.25 10.4167V4.79167C6.25 4.10131 6.80964 3.54167 7.5 3.54167C8.19036 3.54167 8.75 4.10131 8.75 4.79167V9.375M8.75 9.375V3.33333C8.75 2.64298 9.30964 2.08333 10 2.08333C10.6904 2.08333 11.25 2.64298 11.25 3.33333V9.375M11.25 9.375V4.375C11.25 3.68464 11.8096 3.125 12.5 3.125C13.1904 3.125 13.75 3.68464 13.75 4.375V11.0417M6.25 10.4167L5.06548 9.0625C4.60869 8.54045 3.81466 8.48795 3.29261 8.94474C2.81015 9.36689 2.73068 10.0886 3.10988 10.6061L6.0418 14.6074C6.98377 15.8929 8.48125 16.6667 10.0751 16.6667H11.25M13.3333 12.9167L17.9167 14.5833L15.8333 15.4167L15 17.5L13.3333 12.9167Z" />
      </>
    ),
  },
  globe: {
    box: 24,
    stroke: 1.75,
    draw: () => (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M3.5 12h17M12 3.5c2.5 2.6 3.7 5.4 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.4-3.7-8.5S9.5 6.1 12 3.5Z" />
      </>
    ),
  },
  monitor: {
    box: 16,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M2.5 4.25A1.25 1.25 0 0 1 3.75 3h8.5a1.25 1.25 0 0 1 1.25 1.25v5.5A1.25 1.25 0 0 1 12.25 11h-8.5A1.25 1.25 0 0 1 2.5 9.75v-5.5ZM6 13.5h4M8 11v2.5" />
      </>
    ),
  },
  pull: {
    box: 16,
    stroke: 1.25,
    draw: () => (
      <>
        <circle cx="4.2" cy="3.6" r="1.5" />
        <circle cx="4.2" cy="12.4" r="1.5" />
        <circle cx="11.8" cy="12.4" r="1.5" />
        <path d="M4.2 5.1v5.8M11.8 10.9V6.4a2 2 0 0 0-2-2H7.4m0 0 1.6-1.5M7.4 4.4 9 5.9" />
      </>
    ),
  },
  mcp: {
    box: 16,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M3.25 5.25a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm9.5 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 14.75a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM4.95 4.3l1.8 6.5M11.05 4.3l-1.8 6.5M5.1 3.25h5.8" />
      </>
    ),
  },
  plugin: {
    box: 16,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M6.1 1.6v2.7M9.9 1.6v2.7M4.6 4.3h6.8v1.7a3.4 3.4 0 0 1-6.8 0V4.3ZM8 9.4v.9c0 1.5-3.2.9-3.2 2.4 0 1.4 2.7 1.6 4.6.9" />
      </>
    ),
  },
  brain: {
    box: 20,
    stroke: 1.25,
    draw: () => (
      <>
        <path d="M13.332 8.7487C11.4911 8.7487 9.9987 7.25631 9.9987 5.41536M6.66536 11.2487C8.50631 11.2487 9.9987 12.7411 9.9987 14.582M9.9987 2.78209L9.9987 17.0658M16.004 15.0475C17.1255 14.5876 17.9154 13.4849 17.9154 12.1978C17.9154 11.3363 17.5615 10.5575 16.9913 9.9987C17.5615 9.43991 17.9154 8.66108 17.9154 7.79962C17.9154 6.21199 16.7136 4.90504 15.1702 4.73878C14.7858 3.21216 13.4039 2.08203 11.758 2.08203C11.1171 2.08203 10.5162 2.25337 9.9987 2.55275C9.48117 2.25337 8.88032 2.08203 8.23944 2.08203C6.59353 2.08203 5.21157 3.21216 4.82722 4.73878C3.28377 4.90504 2.08203 6.21199 2.08203 7.79962C2.08203 8.66108 2.43585 9.43991 3.00609 9.9987C2.43585 10.5575 2.08203 11.3363 2.08203 12.1978C2.08203 13.4849 2.87191 14.5876 3.99339 15.0475C4.46688 16.7033 5.9917 17.9154 7.79962 17.9154C8.61335 17.9154 9.36972 17.6698 9.9987 17.2488C10.6277 17.6698 11.384 17.9154 12.1978 17.9154C14.0057 17.9154 15.5305 16.7033 16.004 15.0475Z" />
      </>
    ),
  },
}

export function Drawing(props: { box: number; size: number; stroke: number; children: JSX.Element }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${props.box} ${props.box}`}
      fill="none"
      stroke="currentColor"
      stroke-width={props.stroke}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  )
}

export function ToolMark(props: { glyph: ToolGlyph; size?: number; stroke?: number }) {
  const glyph = () => TOOL[props.glyph]
  return (
    <Drawing box={glyph().box} size={props.size ?? 16} stroke={props.stroke ?? glyph().stroke}>
      {glyph().draw()}
    </Drawing>
  )
}

export const CloudMark = () => (
  <Drawing box={24} size={12} stroke={1.75}>
    <path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z" />
    <rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8" />
  </Drawing>
)

export function PlaceMark(props: { place: ToolPlace }) {
  return (
    <Switch fallback={<ToolMark glyph="globe" size={12} />}>
      <Match when={props.place === "computer"}>
        <Drawing box={24} size={12} stroke={1.75}>
          <rect x="5" y="5" width="14" height="10" rx="2" />
          <path d="M3 19h18" />
        </Drawing>
      </Match>
      <Match when={props.place === "vectorcloud"}>
        <CloudMark />
      </Match>
    </Switch>
  )
}

export function StateMark(props: { state: ToolState }) {
  return (
    <Switch fallback={<span data-part="ring" />}>
      <Match when={props.state === "ready"}>
        <span data-part="dot" />
      </Match>
      <Match when={props.state === "busy"}>
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
          <g data-part="orbit">
            <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
          </g>
        </svg>
      </Match>
      <Match when={props.state === "needs"}>
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
        </svg>
      </Match>
      <Match when={props.state === "unavailable"}>
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
          <path
            d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      </Match>
    </Switch>
  )
}

export const LockMark = () => (
  <Drawing box={16} size={12} stroke={1.3}>
    <path d="M5 7V5.2a3 3 0 0 1 6 0V7M4.2 7h7.6v6H4.2z" />
  </Drawing>
)

export const CloseMark = () => (
  <Drawing box={24} size={14} stroke={1.75}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Drawing>
)

export const ChevronRight = () => (
  <Drawing box={20} size={12} stroke={1.75}>
    <path d="M8 15L13 10L8 5" />
  </Drawing>
)

export const ChevronDown = () => (
  <Drawing box={20} size={12} stroke={1.75}>
    <path d="M6.67 8.33L10 11.67L13.33 8.33" />
  </Drawing>
)

// The Plugins dialog's marks, one per kind of plugin: no brand's own logo is drawn (they are in today's catalog).
export type PluginMarkKind = "issue" | "docs" | "pulse" | "pen" | "plugin"

export function PluginMark(props: { kind: PluginMarkKind }) {
  return (
    <Switch fallback={<ToolMark glyph="plugin" size={14} />}>
      <Match when={props.kind === "issue"}>
        <Drawing box={24} size={14} stroke={1.75}>
          <circle cx="12" cy="12" r="7.5" />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
        </Drawing>
      </Match>
      <Match when={props.kind === "docs"}>
        <Drawing box={24} size={14} stroke={1.75}>
          <path d="M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18" />
        </Drawing>
      </Match>
      <Match when={props.kind === "pulse"}>
        <Drawing box={24} size={14} stroke={1.75}>
          <path d="M3.5 12h4l2.5-6 4 12 2.5-6h4" />
        </Drawing>
      </Match>
      <Match when={props.kind === "pen"}>
        <Drawing box={24} size={14} stroke={1.75}>
          <path d="M5 19l3.6-.8 9.8-9.8a1.9 1.9 0 0 0-2.7-2.7l-9.8 9.8zM14.5 7l2.5 2.5" />
        </Drawing>
      </Match>
    </Switch>
  )
}
