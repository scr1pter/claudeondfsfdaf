// Dev builds only: sample data the board-state tools seed (e2e/tools/signature-states), for the parts whose real
// source is not on this machine in a web build (the desktop account bridge, coordinated runs, a waiting update,
// Vectorscope reviews and Cloud computer sessions). Production builds never read it: `devSample()` is undefined.
//
// `vector.signature.sample.v1` holds the sample; `vector.signature.tweaks.v1` holds board tweak values (founding).
import type { LiveKind, LiveState } from "./live-items"

export const SAMPLE_KEY = "vector.signature.sample.v1"
export const TWEAKS_KEY = "vector.signature.tweaks.v1"

export type DevSample = {
  account?: { name: string; plan?: string; founding?: boolean }
  /** Live items from sources a web build lacks (Vectorscope reviews, Cloud computer sessions). Times in minutes ago. */
  live?: { title: string; state: LiveState; kind?: LiveKind; ago: number; started: number }[]
  verbs?: {
    automations?: string
    oncall?: { needs: number; working: number; until?: string }
    vectorscope?: number
  }
  runs?: { total: number; running: number }
  connections?: boolean
  update?: { version: string; installing?: boolean }
  codium?: { left: number; renews?: string }
}

const read = (key: string): Record<string, unknown> | undefined => {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) return
    const value = JSON.parse(raw) as unknown
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return
  }
}

let cached: { sample?: DevSample } | undefined

/** The seeded sample, read once per page load, or undefined outside dev builds. */
export function devSample(): DevSample | undefined {
  if (!import.meta.env.DEV) return
  if (!cached) {
    const sample = read(SAMPLE_KEY) as DevSample | undefined
    const tweaks = read(TWEAKS_KEY)
    if (sample?.account && tweaks?.founding === true) sample.account = { ...sample.account, founding: true }
    cached = { sample }
  }
  return cached.sample
}
