import { Match, Switch } from "solid-js"

/**
 * The board's state glyphs, drawn to the edge of their box. The icon set's of the same names keep a margin (they stand
 * in 16 px boxes), so at 10 and 12 px they come out a third smaller than the board's.
 */
export function StateGlyph(props: { kind: "running" | "paused" | "needs" | "failed"; size: 10 | 12 }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <Switch>
        <Match when={props.kind === "running"}>
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
          <circle data-slot="orbit" cx="6" cy="1.75" r="1.5" fill="currentColor" />
        </Match>
        <Match when={props.kind === "paused"}>
          <path d="M4.25 3v6M7.75 3v6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </Match>
        <Match when={props.kind === "needs"}>
          <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
        </Match>
        <Match when={props.kind === "failed"}>
          <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
          <path
            d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </Match>
      </Switch>
    </svg>
  )
}
