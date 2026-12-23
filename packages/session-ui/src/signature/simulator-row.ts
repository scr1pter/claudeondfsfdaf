import type { ToolPart } from "@vectordevai/sdk/v2"
import { simulatorAction } from "../components/message-part-group"
import { vxsCopy, vxsDuration, vxsErrors, vxsSimulatorSteps } from "./copy"

export type SimulatorRowState = "running" | "paused" | "done" | "failed" | "stopped"

/**
 * What one call of the engine's `simulator` tool says in the transcript. Its metadata is
 * `{ action, target, device, label, thumb }`, with `paused: true` while the person has the simulator and `errors` on
 * a failed build. All of it comes from the project and its app, so it is only ever drawn as text.
 */
export function simulatorRow(part: ToolPart): { state: SimulatorRowState; text: string; result?: string } {
  const state = part.state
  const metadata = "metadata" in state ? state.metadata : undefined
  const action = simulatorAction(part)
  const title = "title" in state ? line(state.title) : ""
  const active = state.status === "pending" || state.status === "running"
  if (active && metadata?.paused === true) return { state: "paused", text: vxsCopy.simulatorPaused }

  const time = action === "run" && "time" in state && "end" in state.time ? state.time : undefined
  const result = time && vxsDuration(time.end - time.start)
  const errors = typeof metadata?.errors === "number" && metadata.errors > 0 ? Math.floor(metadata.errors) : 0
  if (state.status === "error" && metadata?.interrupted === true)
    return { state: "stopped", text: vxsCopy.simulatorStopped }
  if (!active && action === "run" && (errors > 0 || title.startsWith(vxsCopy.simulatorBuildFailed)))
    return {
      state: "failed",
      text: errors > 0 ? `${vxsCopy.simulatorBuildFailed} · ${vxsErrors(errors)}` : title,
      result,
    }
  if (state.status === "error")
    return { state: "failed", text: line(state.error).replace(/^Error:\s*/, "") || vxsCopy.simulatorFailed, result }

  const device = line(metadata?.device)
  const text = title || plain(action, active, line(metadata?.label), line(metadata?.target))
  return {
    state: active ? "running" : "done",
    // A build names its device; a step's device is the one the build opened.
    text: action === "run" && device && !text.includes(device) ? `${text} · ${device}` : text,
    result,
  }
}

const MAX_THUMB = 64_000

/** A step's small picture as a data URL. Only a base64 JPEG passes: anything else could be an address to load. */
export function simulatorThumb(part: ToolPart) {
  const value = "metadata" in part.state ? part.state.metadata?.thumb : undefined
  if (typeof value !== "string" || value.length > MAX_THUMB) return
  const data = value.replace(/^data:image\/jpeg;base64,/, "")
  // Every JPEG starts with the bytes FF D8 FF, "/9j/" in base64.
  return /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data) ? `data:image/jpeg;base64,${data}` : undefined
}

function plain(action: string | undefined, active: boolean, label: string, target: string) {
  const words = action && Object.hasOwn(vxsSimulatorSteps, action) ? vxsSimulatorSteps[action] : undefined
  if (!words) return ""
  const text = words[active ? 0 : 1]
  if (action === "run") return target ? `${text} ${target}` : text
  return label && (action === "tap" || action === "double_tap") ? `${text} “${label}”` : text
}

function line(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 300) : ""
}
