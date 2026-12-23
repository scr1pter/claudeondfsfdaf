import { For, Show, type ComponentProps, type JSX } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { statusSummary, type TaskAgent, type TaskStatus } from "@/features/background-tasks/subagent-model"

// The Tasks board's own shapes, which no other screen draws; the shared ones come from VxsIcon.
const shape = (size: number, children: JSX.Element) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
)

export const PopOutGlyph = () =>
  shape(
    14,
    <>
      <path d="M10.5 6H6.5a2 2 0 0 0-2 2v9.5a2 2 0 0 0 2 2H16a2 2 0 0 0 2-2v-4" />
      <path d="M14 4.5h5.5V10M19.5 4.5l-7 7" />
    </>,
  )
export const DockGlyph = () =>
  shape(
    14,
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
      <path d="M15 4.5v15" />
    </>,
  )
export const CloseGlyph = () => shape(14, <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />)
export const StopAllGlyph = () =>
  shape(
    14,
    <>
      <circle cx="12" cy="12" r="8.5" />
      <rect x="9" y="9" width="6" height="6" rx="1.2" fill="currentColor" stroke="none" />
    </>,
  )
export const TrashGlyph = () => shape(14, <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />)
export const AppGlyph = () =>
  shape(
    12,
    <>
      <rect x="7" y="7" width="10" height="10" rx="2.5" />
      <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
    </>,
  )

const STATUS: Record<TaskStatus, ComponentProps<typeof VxsIcon>["name"]> = {
  running: "orbit",
  pending: "dash-ring",
  waiting: "diamond",
  done: "check-ring",
  failed: "x-ring",
  stopped: "square-stop",
}

/** A task's state as a 12 px glyph; the word beside it says the same. */
export function StatusGlyph(props: { status: TaskStatus | "paused"; size?: number }) {
  return (
    <span class="vxs-tasks-glyph" data-status={props.status} aria-hidden="true">
      <VxsIcon name={props.status === "paused" ? "pause-bars" : STATUS[props.status]} size={props.size ?? 12} />
    </span>
  )
}

/** One 8 px mark per agent: a square for a subagent, a dot for a specialist. Read out as "2 done, 1 running". */
export function Marks(props: { agents: readonly TaskAgent[]; skipped?: boolean }) {
  return (
    <span
      class="vxs-tasks-marks"
      role={props.agents.length ? "img" : undefined}
      aria-label={props.agents.length ? statusSummary(props.agents.map((agent) => agent.status)) : undefined}
    >
      <Show when={props.skipped}>
        <span class="vxs-tasks-mark" data-status="stopped" data-kind="specialist" />
      </Show>
      <For each={props.agents}>
        {(agent) => <span class="vxs-tasks-mark" data-status={agent.status} data-kind={agent.kind} />}
      </For>
    </span>
  )
}

/** The dot between two facts, for the eye only. */
export const Dot = () => <span aria-hidden="true">·</span>
