import type { SimulatorApi } from "./types"

/** The desktop's simulator, or a test's fake. Absent on the web, and wherever the desktop does not offer it. */
export function simulatorApi(): SimulatorApi | undefined {
  const api = globalThis.window?.api as unknown as { simulator?: SimulatorApi } | undefined
  return api?.simulator
}
