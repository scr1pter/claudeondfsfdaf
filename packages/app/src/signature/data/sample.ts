// Dev builds only: the boards' sample values for the parts whose real feed a web build does not have (the desktop
// account bridge, the updater, coordinated runs) or that a later unit feeds (Vectorscope reviews, cloud sessions, the
// verb counts). The gate tools seed them through localStorage (e2e/tools/signature-states). A production build never
// reads them: there `signatureSample()` is always empty.
import { Option, Schema } from "effect"
import type { UpdaterState } from "@/updater"
import type { SidebarFacts } from "./sidebar-facts"

export const SAMPLE_KEY = "vector.signature.sample.v1"
/** The per-tweak key the board states write, for example `{ "founding": true }`. */
export const TWEAKS_KEY = "vector.signature.tweaks.v1"

export type SampleLiveItem = {
  title: string
  state: "needs" | "running"
  kind?: "scope" | "cloud"
  /** The `id` of the tree session below that it stands for: while Live draws it, the tree leaves that row out. */
  session?: string
  /** Minutes since it started, and since its last activity. */
  age: number
  ago: number
}

export type SignatureSample = {
  /** `plan` is the plan's own name, as the account bridge gives it ("Max"). */
  account?: {
    name: string
    plan?: string
    founding?: boolean
    /** The whole percent of this month's Codium usage left (the model picker's Codium section). */
    left?: number
  }
  /** Signed out of Vector, on an app that can sign in (the model picker's "Sign in" row). */
  signedOut?: boolean
  update?: { version: string; installing?: boolean }
  live?: SampleLiveItem[]
  verbs?: {
    automations?: string
    oncall?: SidebarFacts["oncall"]
    vectorscope?: number
  }
  more?: { runs?: { total: number; running: number }; connected?: boolean }
  /** The Tasks pane: a review's name and phases by card key, and the cloud computer's answers (see screens/tasks). */
  tasks?: {
    cards?: Record<
      string,
      { title: string; description: string; phases: { name: string; note?: string; agents: string[] }[] }
    >
    /** `links` names the conversation a cloud session came from, by id; `delay` (ms) holds each answer back. */
    hosted?: {
      status: Record<string, unknown>
      jobs: Record<string, unknown>
      links?: Record<string, string>
      delay?: number
    }
  }
  /** Hosts the tree lists beside the connected one (the Cloud computer's own sessions, another server). */
  tree?: {
    hosts?: {
      name: string
      kind: "cloud" | "server"
      offline?: boolean
      groups?: {
        name: string
        /** A label group ("Morning queue") instead of a repository. */
        label?: boolean
        branch?: string
        sessions: {
          id?: string
          title: string
          state: "running" | "queued" | "ready" | "done"
          ago?: number
          time?: string
        }[]
      }[]
    }[]
  }
  /** The Agent Dashboard's cloud computer sessions; `age` is minutes since one started, `progress` 0 to 100. */
  agents?: { cloud?: { title: string; activity: string; progress: number; age: number }[] }
  /** Settings: the version and the kind of build in the navigation's foot, rows shown or left out, and row counts. */
  settings?: {
    version?: string
    desktop?: boolean
    pages?: Record<string, boolean>
    counts?: Record<string, number>
    /** General: show the usage counts switch as the desktop does (U37A). */
    usageSharing?: boolean
    /** Draws the rows of Settings › Browser that only the desktop app has. */
    desktopBrowser?: boolean
  }
  /** Settings › Roadmap vote: the answer vectordev.ai gives, which a web build has no way to ask for. */
  roadmap?: unknown
  /** Settings › Updates & about: the running version and the updater's state. */
  updater?: { version: string; state: UpdaterState }
  /** The cheapest Codium plan that includes a model, by model id: the engine names one only for a model left out. */
  codiumPlans?: Record<string, string>
}

const decode = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)

function read(key: string): Record<string, unknown> {
  const value = Option.getOrUndefined(decode(globalThis.localStorage?.getItem(key) ?? ""))
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

/** The seeded sample, or an empty object. */
export function signatureSample(): SignatureSample {
  if (!import.meta.env.DEV) return {}
  const sample: SignatureSample = read(SAMPLE_KEY)
  if (!sample.account || read(TWEAKS_KEY).founding !== true) return sample
  return { ...sample, account: { ...sample.account, founding: true } }
}

/**
 * Stands in for vectordev.ai behind the sample roadmap (development builds only, like the sample itself): a vote or a
 * nomination is kept until the page is left.
 */
export function sampleRoadmapAsk(sample: unknown) {
  const roadmap = structuredClone(sample) as {
    ballot?: { choice?: string }
    nominate?: { allowed: boolean; nomination?: { title: string; at: number } }
  }
  return async (request: { kind: string; choice?: string; title?: string }) => {
    if (request.kind === "vote" && roadmap.ballot) roadmap.ballot.choice = request.choice
    if (request.kind === "nominate") roadmap.nominate = { allowed: false, nomination: { title: request.title!, at: 1 } }
    return { ok: true as const, roadmap: structuredClone(roadmap) }
  }
}
