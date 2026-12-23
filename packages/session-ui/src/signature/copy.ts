/**
 * English copy for the Signature transcript pieces that live below the app (session-ui has its own small
 * i18n and cannot read the app's `vxs.*` keys). Move these into i18n when the locale files are filled.
 */
export const vxsCopy = {
  shellPassed: "passed",
  shellFailed: "failed",
  simulator: "Simulator",
  simulatorPaused: "Vector is paused",
  simulatorStopped: "Stopped by you",
  simulatorBuildFailed: "Build failed",
  simulatorFailed: "That didn't work",
}

/** "1 step", "3 steps": how many simulator steps a row stands for. */
export function vxsSteps(count: number) {
  return count === 1 ? "1 step" : `${count} steps`
}

/** "Step 2 · Tapped “Done”": the name of a step's picture. */
export function vxsStepLabel(step: number, text: string) {
  return text ? `Step ${step} · ${text}` : `Step ${step}`
}

/** "1 error", "2 errors". */
export function vxsErrors(count: number) {
  return count === 1 ? "1 error" : `${count} errors`
}

/** What a simulator step says when the engine gave it no title: while it runs, then once it is done. */
export const vxsSimulatorSteps: Record<string, readonly [running: string, done: string]> = {
  list: ["Looking for simulators", "Looked for simulators"],
  run: ["Building", "Built and opened"],
  open_url: ["Opening a page", "Opened a page"],
  observe: ["Looking at the screen", "Looked at the screen"],
  tap: ["Tapping", "Tapped"],
  double_tap: ["Tapping", "Tapped"],
  long_press: ["Pressing the screen", "Pressed the screen"],
  swipe: ["Swiping", "Swiped"],
  type: ["Typing", "Typed"],
  key: ["Pressing a key", "Pressed a key"],
  home: ["Going Home", "Went Home"],
  rotate: ["Rotating", "Rotated"],
  appearance: ["Changing the appearance", "Changed the appearance"],
  logs: ["Reading the logs", "Read the logs"],
  wait: ["Waiting", "Waited"],
  close: ["Closing the simulator", "Closed the simulator"],
}

/** "41s", "1m 12s": the elapsed or total time of a call. */
export function vxsDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m ${total % 60}s`
}

/** The result a shell row shows on the right: "passed · 41s" or "failed · 3s". */
export function vxsShellResult(input: { exit?: unknown; status?: string; ms?: number }) {
  const failed = input.status === "error" || (typeof input.exit === "number" && input.exit !== 0)
  const word = failed ? vxsCopy.shellFailed : vxsCopy.shellPassed
  return typeof input.ms === "number" && input.ms >= 0 ? `${word} · ${vxsDuration(input.ms)}` : word
}
