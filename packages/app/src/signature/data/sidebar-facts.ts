// Small facts the sidebar's verbs and More rows show that live in other parts of the app: the next automation run,
// what On-call is doing, the open pull requests, whether the connected workspace is on. The owner of each fact
// provides it with provideSidebarFacts(); the verbs and the More row files read sidebarFacts(). Until a screen unit
// provides a count, its verb draws no meta (FRAME 3.2: the row hides an empty meta).
import { createSignal, onCleanup } from "solid-js"
import { signatureSample } from "./sample"

export type SidebarFacts = {
  /** The next automation run as the row shows it, for example "2:00". */
  automationsNext?: string
  /** There are automations and every one of them is paused: the row says so in place of a time. */
  automationsPaused?: boolean
  oncall?: {
    needs: number
    working: number
    /** On now: when it ends, for example "6:00 PM". */
    until?: string
    /** Outside its hours: the next start, for example "9:00 AM". The row leaves out AM and PM; the tooltip does not. */
    next?: string
    /** Not running at all: turned off, or never set up. */
    off?: "switch" | "setup"
  }
  /** Open pull requests in Vectorscope. */
  vectorscopeOpen?: number
  /** The connected workspace is on (the engine reports `connections`). */
  connected?: boolean
  /** This computer keeps a Vercel or Supabase account that an earlier version connected, or cannot tell. */
  accounts?: boolean
  /** Coordinated runs, when the shell bridge is not the source (dev sample). */
  runs?: { total: number; running: number }
}

const [provided, setProvided] = createSignal<(() => SidebarFacts)[]>([])

/** Adds facts for as long as the caller is mounted. Later providers win over earlier ones, key by key. */
export function provideSidebarFacts(read: () => SidebarFacts) {
  setProvided((list) => [...list, read])
  onCleanup(() => setProvided((list) => list.filter((item) => item !== read)))
}

const defined = (facts: SidebarFacts) =>
  Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as SidebarFacts

export function sidebarFacts(): SidebarFacts {
  const sample = signatureSample()
  return provided().reduce<SidebarFacts>(
    (facts, read) => ({ ...facts, ...defined(read()) }),
    defined({
      automationsNext: sample.verbs?.automations,
      oncall: sample.verbs?.oncall,
      vectorscopeOpen: sample.verbs?.vectorscope,
      connected: sample.more?.connected,
      runs: sample.more?.runs,
    }),
  )
}
