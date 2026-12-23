// What the cloud computer's pane shows (U49; cloud-computer.md section 3): the screen, or a sentence in its place. The
// screen itself is a native view over the page; this decides only what is behind it. Pure TypeScript like
// hosted-model.ts, whose words it reuses.
import type { HostedActionResultLike, HostedPanePhase } from "@/context/platform"
import { compactAge } from "@/signature/data/live-order"
import { hostedErrorText, reasonLine, stateLabel, type HostedSession, type HostedStatus } from "./hosted-model"

/** The pane's id in the panel registry. Here, where nothing imports a screen: the bar and the panel both need it. */
export const CLOUD_PANE = "cloud-computer"

export type HostedFailure = Omit<Extract<HostedActionResultLike, { ok: false }>, "ok">

export type PaneView =
  | { kind: "screen"; mode: "view" | "control" }
  | { kind: "message"; title: string; detail?: string; retry?: boolean }

export const CONNECTING = "Connecting…"
export const STOPPED_TITLE = "The cloud computer stopped"
export const VIEW_CLOSED = "The live view closed. The computer is still working."

const RETRIES_MS = [1_000, 2_000, 5_000]

/** The wait before the view is asked for again, after `tries` quiet retries; undefined once the person decides. */
export const retryDelay = (tries: number): number | undefined => RETRIES_MS[tries]

/** The phases in which the view is gone and may be asked for again. */
export const viewClosed = (phase: HostedPanePhase | undefined) => phase === "lost" || phase === "expired"

/** A refusal only the person can lift: asking again answers the same. */
export const settled = (failure: HostedFailure | undefined) =>
  failure?.code === "SIGN_IN" || failure?.code === "LOCAL_OFF"

export function paneContent(input: {
  session?: HostedSession
  /** A status was read and the run is not in it. */
  gone?: boolean
  phase?: HostedPanePhase
  /** The status read's failure. Offline, a live view stays: it does not need the status. */
  unread?: HostedFailure
  /** The view's own refusal. */
  refused?: HostedFailure
  tries: number
}): PaneView {
  const session = input.session
  // Signed out, or Vector Local on: nothing of the computer stays on show, a live screen least of all.
  if (input.unread && settled(input.unread)) return { kind: "message", title: hostedErrorText(input.unread) }
  if (input.gone || session?.state === "ended" || input.phase === "ended") {
    const detail = session ? reasonLine(session) : undefined
    return { kind: "message", title: STOPPED_TITLE, ...(detail ? { detail } : {}) }
  }
  if (session?.state === "stopping") return { kind: "message", title: stateLabel(session) }
  if (session && input.phase === "live")
    return { kind: "screen", mode: session.state === "takeover" ? "control" : "view" }
  const failure = input.unread ?? (settled(input.refused) ? input.refused : undefined)
  if (failure) return { kind: "message", title: hostedErrorText(failure), ...(settled(failure) ? {} : { retry: true }) }
  if (session?.state === "starting" || session?.state === "wrapping")
    return { kind: "message", title: stateLabel(session) }
  if (session && viewClosed(input.phase) && retryDelay(input.tries) === undefined)
    return {
      kind: "message",
      title: VIEW_CLOSED,
      ...(input.refused ? { detail: hostedErrorText(input.refused) } : {}),
      retry: true,
    }
  return { kind: "message", title: CONNECTING }
}

type Box = { left: number; top: number; right: number; bottom: number }

/** Whether anything drawn over the page overlaps the frame. A native view paints over all of it, so it must hide. */
export const covered = (frame: Box, layers: readonly Box[]) =>
  layers.some(
    (layer) =>
      layer.right > layer.left &&
      layer.bottom > layer.top &&
      layer.left < frame.right &&
      layer.right > frame.left &&
      layer.top < frame.bottom &&
      layer.bottom > frame.top,
  )

export function hoursUsedLine(status: HostedStatus | undefined) {
  if (status?.hoursUsed === undefined) return undefined
  return `${Math.round(status.hoursUsed * 100)}% of this month’s cloud computer hours used`
}

/** How long the run has gone on, or went on for once it ended ("4m"). */
export const runAge = (session: Pick<HostedSession, "createdAt" | "runningAt" | "endedAt">, now: number) =>
  compactAge(session.runningAt ?? session.createdAt, session.endedAt ?? now)
