// What Inspect keeps for one session while its panel is closed and opened again: the device, the drawer, and the rows
// the user cleared. Clearing hides rows here alone: the logs are also what Vector reads, so they stay in the desktop.
import { createStore } from "solid-js/store"
import type { DeviceId } from "./devices"

export type Tool = "console" | "network" | "server"
type Settings = {
  device: DeviceId
  rotated: boolean
  /** The page is told that the person likes light. */
  light: boolean
  open: boolean
  tool: Tool
  /** By the page's tab. */
  cleared: Record<Exclude<Tool, "server">, Readonly<Record<string, readonly string[]>>>
  /** The started server whose output was asked for, and the one the page in front belonged to then. */
  server?: { name: string; page?: string }
}

const START: Settings = {
  device: "phone",
  rotated: false,
  light: false,
  open: true,
  tool: "console",
  cleared: { console: {}, network: {} },
}
const [sessions, setSessions] = createStore<Record<string, Settings>>({})

export const inspectSettings = (key: string) => sessions[key] ?? START
export const setInspect = (key: string, change: Partial<Settings>) =>
  setSessions(key, (now) => ({ ...START, ...now, ...change }))
/** Picks whose chip was taken out of the message by hand, not sent with it. */
const removed = new Set<string>()
export const chipRemoved = (id: string) => void removed.add(id)
export const wasChipRemoved = (id: string) => removed.has(id)

export const setCleared = (key: string, tool: Exclude<Tool, "server">, tab: string, ids: readonly string[]) => {
  const cleared = inspectSettings(key).cleared
  setInspect(key, { cleared: { ...cleared, [tool]: { ...cleared[tool], [tab]: ids } } })
}
