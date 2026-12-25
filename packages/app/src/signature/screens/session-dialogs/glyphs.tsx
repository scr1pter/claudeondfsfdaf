// A run's state as the board's 12 px glyph; the word beside it says the same. The shapes the sidebar has are the
// sidebar's; paused and stopped are this board's own (1382-1383).
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { Match, Switch } from "solid-js"
import { LiveOrbit } from "../../header/live-popover"
import { DiamondGlyph } from "../../sidebar/glyphs"
import { FailedGlyph, ReadyGlyph } from "../../sidebar/tree/glyphs"

export type RunState = "working" | "running" | "needs" | "paused" | "done" | "failed" | "unconfirmed" | "stopped"

export function RunGlyph(props: { state: RunState }) {
  return (
    <Switch>
      <Match when={props.state === "working" || props.state === "running"}>
        <LiveOrbit size={12} spin />
      </Match>
      <Match when={props.state === "needs"}>
        <DiamondGlyph />
      </Match>
      <Match when={props.state === "done"}>
        <ReadyGlyph />
      </Match>
      <Match when={props.state === "failed"}>
        <FailedGlyph />
      </Match>
      <Match when={props.state === "unconfirmed"}>
        <VxsIcon name="dash-ring" size={12} />
      </Match>
      <Match when={props.state === "paused"}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4.25 3v6M7.75 3v6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.state === "stopped"}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="3" y="3" width="6" height="6" rx="1.25" fill="currentColor" />
        </svg>
      </Match>
    </Switch>
  )
}
