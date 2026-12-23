// What Inspect keeps for one session while its panel is closed and opened again: the device, the drawer, and the rows
// the user cleared. Clearing hides rows here alone: the logs are also what Vector reads, so they stay in the desktop.
import { createStore } from "solid-js/store"
import type { DeviceId } from "./devices"

export type Tool = "console" | "network" | "server"
type Settings = {
  device: DeviceId
  rotated: boolean
  open: boolean
  tool: Tool
  cleared: Record<Exclude<Tool, "server">, readonly string[]>
}

const START: Settings = {
  device: "phone",
  rotated: false,
  open: true,
  tool: "console",
  cleared: { console: [], network: [] },
}
const [sessions, setSessions] = createStore<Record<string, Settings>>({})

export const inspectSettings = (key: string) => sessions[key] ?? START
export const setInspect = (key: string, change: Partial<Settings>) =>
  setSessions(key, (now) => ({ ...START, ...now, ...change }))
export const setCleared = (key: string, tool: Exclude<Tool, "server">, ids: readonly string[]) =>
  setInspect(key, { cleared: { ...inspectSettings(key).cleared, [tool]: ids } })
