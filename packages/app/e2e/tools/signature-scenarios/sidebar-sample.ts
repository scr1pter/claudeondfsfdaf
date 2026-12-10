// The sidebar's sample data for board states (U08): what a web dev build has no source for (the desktop account
// bridge, Vectorscope reviews, Cloud computer sessions, coordinated runs, a waiting update, the verbs' live meta).
// The app reads it from localStorage in dev builds only (src/signature/data/dev-sample.ts). Times are minutes before
// the frozen clock; `started` orders the Live strip (base.ts sessions start 30 minutes before their last update).

export const SAMPLE_KEY = "vector.signature.sample.v1"

export type SidebarSample = {
  account?: { name: string; plan?: string; founding?: boolean }
  live?: { title: string; state: "needs" | "running"; kind?: "scope" | "cloud"; ago: number; started: number }[]
  verbs?: { automations?: string; oncall?: { needs: number; working: number; until?: string }; vectorscope?: number }
  runs?: { total: number; running: number }
  connections?: boolean
  update?: { version: string; installing?: boolean }
  codium?: { left: number; renews?: string }
}

/** The boards' sidebar: "You · Codium Max", Live's Vectorscope review and Cloud computer rows, verb meta. */
export const boardSample: SidebarSample = {
  account: { name: "You", plan: "Max" },
  live: [
    // After "Recheck keyboard focus across menu reads" (started 42 minutes ago) and before the Warn session (35).
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, started: 40 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, started: 38 },
  ],
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  runs: { total: 0, running: 0 },
  connections: false,
  codium: { left: 64, renews: "Dec 1" },
}

/** The storage entry for a sample, merged over the board sample. */
export function sampleStorage(patch: Partial<SidebarSample> = {}): Record<string, string> {
  return { [SAMPLE_KEY]: JSON.stringify({ ...boardSample, ...patch }) }
}
