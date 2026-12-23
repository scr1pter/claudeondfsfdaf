import { createMemo, createResource, createSignal, onCleanup, type Accessor, type ResourceFetcherInfo } from "solid-js"
import { usePlatform } from "@/context/platform"
import { PHONE_ORIGIN, phonePath } from "@/phone/config"
import { onCodiumChange } from "@/vector-account"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import {
  decodeCardAnswer,
  decodeCards,
  decodeDomains,
  decodeIncidents,
  decodeMonitors,
  decodeReleases,
  opsErrorText,
  opsParts,
  opsSections,
  type OpsCard,
  type OpsPerk,
} from "./ops-model"
import type { OpsMergeRequest, OpsRequest } from "./ops-requests"

// Settings → Production's state and calls, for both of its looks (ops-settings.tsx and signature/settings). The main
// process holds the account token and asks vectordev.ai, which decides each action from the plan (S1). A merge is made
// with the person's own GitHub sign-in, never by Vector's server (S9). Each part shows only when listed (H1).

export type OpsSection = "incidents" | "releases" | "cards" | "checks"
export const PHONE_ALERTS_URL = `${PHONE_ORIGIN}${phonePath("notifications")}`

export type OpsCall = (request: OpsRequest) => Promise<Record<string, unknown>>
export type OpsAct = (request: OpsRequest, message: string, after: () => unknown) => Promise<void>
/** `refused` takes the words of a merge that was not made; without it they become the page's `problem`. */
export type OpsMerge = (
  target: OpsMergeRequest,
  after: () => unknown,
  refused?: (message: string) => void,
) => Promise<void>

type Answer =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status?: number; code?: string; message: string }

export const opsFailure = (error: unknown) =>
  opsErrorText(error as { status?: number; code?: string; message?: string })

const readable = (plan: ModelPlanStatus.Status | undefined) => Boolean(plan && !(plan.signedIn && plan.error))

export function useOps() {
  const platform = usePlatform()
  const [plan, { refetch: refetchPlan }] = createResource(
    () => Boolean(platform.vectorAccount?.codium),
    async (_, last: ResourceFetcherInfo<ModelPlanStatus.Status | undefined>) => {
      const next = await platform.vectorAccount?.codium?.().catch(() => undefined)
      // A plan that cannot be read again stays as it was. Signed out is an answer, and empties the page.
      return !readable(next) && last.value?.signedIn && readable(last.value) ? last.value : next
    },
  )
  onCleanup(onCodiumChange(() => void refetchPlan()))
  const parts = createMemo<OpsPerk[]>(() => opsParts(plan.latest))
  const shown = createMemo(() => opsSections(parts()))
  const sections = () =>
    (["incidents", "releases", "cards", "checks"] as const).filter((section) =>
      section === "checks" ? shown().domains || shown().monitors : shown()[section],
    )
  const [section, setSection] = createSignal<OpsSection>()
  const [problem, setProblem] = createSignal<string>()
  const [notice, setNotice] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)

  const call: OpsCall = async (request) => {
    const ops = platform.ops
    if (!ops) throw { message: "Production checks open in the Vector desktop app." }
    const answer: Answer = await ops.request(request).catch(() => ({ ok: false as const, message: "" }))
    if (!answer.ok) throw answer
    return answer.body
  }
  const act: OpsAct = async (request, message, after) => {
    if (busy()) return
    setBusy(true)
    setProblem(undefined)
    setNotice(undefined)
    try {
      await call(request)
      setNotice(message)
      after()
    } catch (cause) {
      setProblem(opsFailure(cause))
    } finally {
      setBusy(false)
    }
  }
  const merge: OpsMerge = async (target, after, refused = setProblem) => {
    const ops = platform.ops
    if (!ops || busy()) return
    setBusy(true)
    setProblem(undefined)
    setNotice(undefined)
    const answer = await ops.merge(target).catch(() => ({ ok: false as const, message: "GitHub did not merge it." }))
    setBusy(false)
    if (!answer.ok) return void refused(answer.message)
    setNotice(answer.message)
    after()
  }

  return {
    /** Only the desktop app has the checks. */
    available: () => Boolean(platform.ops),
    plan,
    refetchPlan,
    parts,
    shown,
    sections,
    current: () => section() ?? sections()[0],
    pick(next: OpsSection) {
      setSection(next)
      setProblem(undefined)
      setNotice(undefined)
    },
    /** The phone app can alert for these checks. */
    alerts: () => Boolean(plan.latest?.listed?.includes("alerts")),
    problem,
    notice,
    busy,
    call,
    act,
    merge,
  }
}

/** The incidents, open ones first and the newest on top. */
export function useIncidents(call: OpsCall) {
  const [incidents, { refetch }] = createResource(async () => decodeIncidents(await call({ kind: "incidents" })))
  const sorted = () =>
    [...(incidents.latest ?? [])].sort((left, right) =>
      left.state === right.state ? right.openedAt - left.openedAt : left.state === "open" ? -1 : 1,
    )
  return { incidents, sorted, refetch }
}

export function useReleases(call: OpsCall) {
  return createResource(async () => decodeReleases(await call({ kind: "releases" })))
}

export function useCards(call: OpsCall) {
  return createResource(async () => decodeCards(await call({ kind: "cards" })))
}

/** One card in full, with its screenshots by number. */
export function useCard(call: OpsCall, id: Accessor<string>) {
  const platform = usePlatform()
  const [card, { refetch }] = createResource(async () => decodeCardAnswer(await call({ kind: "card", id: id() })))
  // Reading a card that failed throws, and one still on its way suspends the page.
  const read = () => (card.state === "ready" ? card.latest : undefined)
  const [shots] = createResource(read, async (current: OpsCard) => {
    const ops = platform.ops
    if (!ops) return new Map<number, string>()
    const entries = await Promise.all(
      current.images.map(async (image) => {
        const answer = await ops.image({ card: current.id, n: image.n }).catch(() => undefined)
        return [image.n, answer?.ok ? answer.src : undefined] as const
      }),
    )
    return new Map(entries.filter((entry): entry is readonly [number, string] => entry[1] !== undefined))
  })
  return { card, shots, refetch }
}

export function useChecks(call: OpsCall, showMonitors: Accessor<boolean>) {
  const [domains, { refetch: refetchDomains }] = createResource(async () =>
    decodeDomains(await call({ kind: "domains" })),
  )
  const [monitors, { refetch: refetchMonitors }] = createResource(showMonitors, async () =>
    decodeMonitors(await call({ kind: "monitors" })),
  )
  const refresh = () => {
    void refetchDomains()
    if (showMonitors()) void refetchMonitors()
  }
  return { domains, monitors, refresh }
}
