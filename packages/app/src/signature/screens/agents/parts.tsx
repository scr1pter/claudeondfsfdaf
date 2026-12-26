// Small pieces the cards, the rows and the review strip share.
import { VectorGlyph } from "@vectordevai/ui/signature/vector-logo"
import { Match, Show, Switch } from "solid-js"
import { DiamondGlyph } from "../../sidebar/glyphs"
import { whereOf, type Changes, type DashboardAgent, type Look } from "./model"

export function Orbit(props: { size: 10 | 12 }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
      <g data-vxs-agents-orbit>
        <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
      </g>
    </svg>
  )
}

export function Failed(props: { size: 10 | 12 }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
      <path
        d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </svg>
  )
}

const Finished = () => (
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

export function LookGlyph(props: { look: Look }) {
  return (
    <span data-slot="look" data-look={props.look} aria-hidden="true">
      <Switch fallback={<Finished />}>
        <Match when={props.look === "running"}>
          <Orbit size={12} />
        </Match>
        <Match when={props.look === "needs"}>
          <DiamondGlyph />
        </Match>
        <Match when={props.look === "failed"}>
          <Failed size={12} />
        </Match>
      </Switch>
    </span>
  )
}

/** A review, an agent of Vector's own, or one that is installed on the computer. */
export function KindGlyph(props: { agent: DashboardAgent; role?: string }) {
  return (
    <span data-slot="kind" aria-hidden="true">
      <Switch fallback={<VectorGlyph />}>
        <Match when={props.role === "review"}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18" />
            <path d="M9.8 14.2l1.8 1.8 3.2-3.4" />
          </svg>
        </Match>
        <Match when={whereOf(props.agent) === "installed"}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M6.5 8L8.64 10L6.5 12M10.93 12H13.5M2 18H18V2H2V18Z" />
          </svg>
        </Match>
      </Switch>
    </span>
  )
}

export function Lines(props: { stat: NonNullable<Changes["stat"]> }) {
  return (
    <>
      <span data-slot="add">+{props.stat.add}</span>
      <span data-slot="del">−{props.stat.del}</span>
    </>
  )
}

export const Dot = () => (
  <span data-slot="sep" aria-hidden="true">
    ·
  </span>
)

export function RoleTag(props: { role?: string }) {
  return (
    <Show when={props.role}>
      <span data-slot="role">{props.role}</span>
    </Show>
  )
}
