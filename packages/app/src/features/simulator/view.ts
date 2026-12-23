// What the simulator pane shows, from the desktop's snapshot and what this session is doing (simulator.md 3).
import type { Device, LogLine, Snapshot } from "./types"

export type View =
  | "loading"
  | "problem"
  | "permission"
  | "building"
  | "failed"
  | "off"
  | "starting"
  | "noapp"
  | "driving"
  | "control"
  | "idle"
  | "running"
  | "other"

/** The first that fits wins. `busy`: this session's turn is running; `asking`: a `simulator` ask waits in it. */
export function simulatorView(
  snapshot: Snapshot | undefined,
  session: { sessionID: string; busy: boolean; asking: boolean },
): View {
  if (!snapshot) return "loading"
  if (snapshot.problem || snapshot.devices.length === 0) return "problem"
  if (session.asking) return "permission"
  if (snapshot.lease && snapshot.lease.sessionID !== session.sessionID) return "other"
  if (snapshot.build?.phase === "building") return "building"
  if (snapshot.build?.phase === "failed") return "failed"
  const device = selectedDevice(snapshot)
  if (device?.state === "starting") return "starting"
  if (device?.state !== "on") return "off"
  if (snapshot.lease?.control === "person") return "control"
  if (snapshot.lease && session.busy) return "driving"
  if (snapshot.app) return "running"
  if (snapshot.targets.length === 0) return "noapp"
  return "idle"
}

export function selectedDevice(snapshot: Snapshot): Device | undefined {
  return snapshot.devices.find((device) => device.udid === snapshot.selected) ?? snapshot.devices[0]
}

export function selectedTarget(snapshot: Snapshot) {
  return snapshot.targets.find((target) => target.id === snapshot.target) ?? snapshot.targets[0]
}

/** How much of the device's points the pane draws at full size. */
export const SCREEN_SCALE = 0.72
const BEZEL = 9

/** Room the stage keeps around the device: 24 above, the caption's line and its gaps below. */
const STAGE = { x: 25, y: 62 }

/**
 * The device's drawing: its screen at 72% of its points inside a 9 px bezel, scaled down to the stage and never below
 * 0.4. Below that the stage scrolls.
 */
export function deviceLayout(
  device: Pick<Device, "width" | "height" | "family">,
  landscape: boolean,
  stage: { width: number; height: number },
) {
  const long = Math.max(device.width, device.height)
  const short = Math.min(device.width, device.height)
  // 402 points give the board's 290 px, 874 its 630: whole pixels, rounded up to even ones.
  const px = (points: number) => 2 * Math.round((points * SCREEN_SCALE) / 2)
  const screen = landscape ? { width: px(long), height: px(short) } : { width: px(short), height: px(long) }
  const outer = { width: screen.width + BEZEL * 2, height: screen.height + BEZEL * 2 }
  const fit = Math.min(1, (stage.height - STAGE.y) / outer.height, (stage.width - STAGE.x) / outer.width)
  const scale = Math.round(Math.max(0.4, fit) * 1000) / 1000
  return {
    screen,
    outer,
    scale,
    box: { width: Math.round(outer.width * scale), height: Math.round(outer.height * scale) },
    percent: Math.round(72 * scale),
    points: landscape ? { width: long, height: short } : { width: short, height: long },
    // Every iPhone with a Dynamic Island is a little taller for its width than the notched ones (390 x 844, 428 x 926).
    island: device.family === "iPhone" && long / short > 2.166,
    // The ones with a Home button, and iPads, have squarer corners.
    round: device.family === "iPhone" && long / short > 2,
  }
}

const KEPT = 2000

/** The device's log with one more line. A build starts it again (types.ts `onLog`). */
export function appendLog(lines: readonly LogLine[], line: LogLine): LogLine[] {
  const last = lines.at(-1)
  if (last && line.seq <= last.seq) return [line]
  return [...lines.slice(Math.max(0, lines.length + 1 - KEPT)), line]
}

export function filterLogs(lines: readonly LogLine[], filter: { errors: boolean; text: string }) {
  const query = filter.text.trim().toLowerCase()
  return lines.filter(
    (line) =>
      (!filter.errors || line.level === "error") &&
      (!query || `${line.text} ${line.source}`.toLowerCase().includes(query)),
  )
}
