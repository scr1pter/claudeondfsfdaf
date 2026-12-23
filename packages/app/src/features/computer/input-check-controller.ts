import { Option, Schema } from "effect"
import { Computer } from "@vectordevai/schema/computer"
import { ComputerSendGate } from "./send-gate"

export type InputCheckState = { mouse: boolean; keyboard: boolean; failed: boolean }

const POLL_MS = 500
const waiting: InputCheckState = { mouse: false, keyboard: false, failed: false }

/**
 * The mouse and keyboard check on its own: it starts at once, reads until both have been seen, and tells the opener
 * when it has passed. It never resumes a run, never sends a message, and after a failure starts again only on retry.
 */
export function createInputCheck(
  computer: Pick<Computer.ComputerPlatform, "inputSetup">,
  input: { onChange(state: InputCheckState): void; onReady(): void },
) {
  const state = { disposed: false, started: false, failed: false, busy: false }
  const ask = async (action: Computer.InputSetupAction) => {
    if (!computer.inputSetup) throw new Error("Input setup unavailable")
    return Option.getOrThrow(
      Schema.decodeUnknownOption(Computer.InputSetupStatus, { onExcessProperty: "error" })(
        await ComputerSendGate.bounded(computer.inputSetup(action)),
      ),
    )
  }
  const fail = () => {
    if (state.disposed) return
    state.failed = true
    input.onChange({ ...waiting, failed: true })
  }
  const accept = (value: Computer.InputSetupStatus) => {
    if (state.disposed) return
    if (Computer.inputSetupReady(value)) {
      dispose()
      input.onReady()
      return
    }
    if (value.state !== "calibrating" && state.started) return fail()
    input.onChange({ mouse: value.mouse, keyboard: value.keyboard, failed: false })
  }
  async function tick() {
    if (state.disposed || state.failed || state.busy) return
    state.busy = true
    await (state.started ? ask("status") : begin()).then(accept, fail)
    state.busy = false
  }
  // A check that already passed, or is already waiting for the person, is not started over. A helper that cannot
  // answer a status read may still answer a start, which may replace it.
  async function begin() {
    const current = await ask("status").catch(() => undefined)
    state.started = true
    if (current && (Computer.inputSetupReady(current) || current.state === "calibrating")) return current
    if (state.disposed) throw new Error("Input setup closed")
    return ask("start")
  }
  function dispose() {
    state.disposed = true
    clearInterval(timer)
  }
  const timer = setInterval(() => void tick(), POLL_MS)
  void tick()
  return {
    retry() {
      if (state.disposed || !state.failed) return
      state.failed = false
      state.started = false
      input.onChange(waiting)
      void tick()
    },
    dispose,
  }
}
