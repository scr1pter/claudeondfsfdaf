// The tree's and the rail's own glyphs, copied path for path from the boards (More 196-290 and 346-400, Chat 348-372).
// The shared ones (orbit, diamond, cloud) are in ../glyphs.tsx.
import { Match, Switch } from "solid-js"
import type { JSX } from "solid-js"
import { DiamondGlyph, OrbitGlyph } from "../glyphs"
import type { RowState } from "./model"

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

export const LaptopGlyph = () => (
  <Line size={14}>
    <rect x="5" y="5" width="14" height="10" rx="2" />
    <path d="M3 19h18" />
  </Line>
)

export const ServerGlyph = () => (
  <Line size={14}>
    <path d="M5.5 4.5h13A1.5 1.5 0 0 1 20 6v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 9V6a1.5 1.5 0 0 1 1.5-1.5zM5.5 13.5h13A1.5 1.5 0 0 1 20 15v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18v-3a1.5 1.5 0 0 1 1.5-1.5zM7.5 7.5h1M7.5 16.5h1" />
  </Line>
)

export const SwitchGlyph = () => (
  <Line size={12} box={20}>
    <path d="M6.67 8.33L10 11.67L13.33 8.33" />
  </Line>
)

export const FoldGlyph = () => (
  <Line size={12}>
    <path d="M6 9.5l6 6 6-6" />
  </Line>
)

export const PlusGlyph = () => (
  <Line size={14}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Line>
)

export const DotsGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2.2" y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
    <rect x="7.2" y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
    <rect x="12.2" y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
  </svg>
)

export const ArchiveGlyph = (props: { size?: number; stroke?: number }) => (
  <Line size={props.size ?? 14} stroke={props.stroke}>
    <path d="M4 5.5h16v3.5H4zM5.5 9v8.5A1.5 1.5 0 0 0 7 19h10a1.5 1.5 0 0 0 1.5-1.5V9M10 12.5h4" />
  </Line>
)

export const UnarchiveGlyph = () => (
  <Line size={14}>
    <path d="M4 5.5h16v3.5H4zM5.5 9v8.5A1.5 1.5 0 0 0 7 19h10a1.5 1.5 0 0 0 1.5-1.5V9M12 16.5v-5M9.8 13.4l2.2-2.2 2.2 2.2" />
  </Line>
)

export const FailedGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
    <path d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)

export const ReadyGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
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

export const QueuedGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-dasharray="2 2" />
  </svg>
)

export const PausedGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M4.5 3v6M7.5 3v6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)

export const StoppedGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.5" />
  </svg>
)

/** The running mark where it does not turn: a menu's count (10), the legend (12), a rail tile (14). */
export const RunningMark = (props: { size: number }) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
    <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
  </svg>
)

/** A session row's glyph by status. A done row has none: its 16 px slot stays empty. */
// Rows keep their component while their session changes state, so the glyph follows the state.
export const StateGlyph = (props: { state: RowState }) => (
  <Switch>
    <Match when={props.state === "running"}>
      <OrbitGlyph />
    </Match>
    <Match when={props.state === "needs"}>
      <DiamondGlyph />
    </Match>
    <Match when={props.state === "failed"}>
      <FailedGlyph />
    </Match>
    <Match when={props.state === "ready"}>
      <ReadyGlyph />
    </Match>
    <Match when={props.state === "queued"}>
      <QueuedGlyph />
    </Match>
    <Match when={props.state === "archived"}>
      <ArchiveGlyph size={12} stroke={2} />
    </Match>
  </Switch>
)

export const ShowSidebarGlyph = () => (
  <Line size={16}>
    <rect x="3" y="4.5" width="18" height="15" rx="3" />
    <path d="M9 4.5v15" />
    <path d="M13.5 10l2 2-2 2" />
  </Line>
)

export const LiveGlyph = () => (
  <Line size={16}>
    <circle cx="12" cy="12" r="2" />
    <path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.4 5.4a9.3 9.3 0 0 0 0 13.2M18.6 5.4a9.3 9.3 0 0 1 0 13.2" />
  </Line>
)

/** The Live popover's close (Chat 465). */
export const CloseGlyph = () => (
  <Line size={14}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Line>
)

export const GearGlyph = () => (
  <Line size={16} box={16} stroke={1.25}>
    <path d="M8 10.35A2.35 2.35 0 1 0 8 5.65a2.35 2.35 0 0 0 0 4.7Zm4.72-1.35a4.8 4.8 0 0 0 0-2l1.2-.92-1.2-2.08-1.42.58a5.1 5.1 0 0 0-1.72-1L9.4 2H6.6l-.18 1.58a5.1 5.1 0 0 0-1.72 1L3.28 4l-1.2 2.08 1.2.92a4.8 4.8 0 0 0 0 2l-1.2.92L3.28 12l1.42-.58a5.1 5.1 0 0 0 1.72 1L6.6 14h2.8l.18-1.58a5.1 5.1 0 0 0 1.72-1l1.42.58 1.2-2.08-1.2-.92Z" />
  </Line>
)
