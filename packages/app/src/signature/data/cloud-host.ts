// The person's cloud computer as a host of the sidebar: whether they have one, whether it can work, and how many jobs it
// runs. For Live, also those runs with their titles. No address, link or key. It needs no chat, and it joins the reading the composer and the
// pane already share, so it asks no more often than they do. Pure helpers are exported for tests.
import { createMemo, createSignal, onCleanup } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { canStart, computerShown, type HostedStatus } from "@/features/cloud/hosted/hosted-model"
import { settled } from "@/features/cloud/hosted/hosted-pane-model"
import { useHostedReading } from "@/features/cloud/hosted/hosted-reading"
import { codiumStatus, newestRead, onCodiumChange, SUBSCRIBED_FOR_MS } from "@/vector-account"

/** A plan that keeps failing is asked for ever less often, up to this wait. */
const LONGEST_WAIT_MS = 600_000

export type CloudHostState = "ready" | "starting" | "off" | "unreached"

/** The runs at work. A computer that starts, saves its disk or only packs files for download does no job. */
const atWork = (status: HostedStatus | undefined) =>
  (status?.sessions ?? []).filter(
    (session) => session.mode !== "download" && ["running", "takeover", "wrapping"].includes(session.state),
  )

/** How many jobs are at work. */
export const cloudJobs = (status: HostedStatus | undefined) => atWork(status).length

/** The jobs among them that wait for the person: a password, a card field, a check that they are human. */
export const cloudNeeds = (status: HostedStatus | undefined) =>
  (status?.sessions ?? []).filter((session) => session.handoff).length

/**
 * `ready`: it works, or takes a job now. `starting`: a job is on the way and none runs. `off`: it takes none, because
 * the plan, the service or Vector Local says no. `unreached`: it never answered. Undefined until the first answer.
 * `failure` is what a read that failed makes of it.
 */
export function cloudHostState(
  status: HostedStatus | undefined,
  failure?: "off" | "unreached",
): CloudHostState | undefined {
  if (!status) return failure
  if (cloudJobs(status) > 0) return "ready"
  if (status.sessions.some((session) => session.mode !== "download" && session.state === "starting")) return "starting"
  return canStart(status) ? "ready" : "off"
}

export type CloudHost = ReturnType<typeof useCloudHost>

/**
 * Asks nothing of the cloud computer's service while the person is signed out or has no cloud computer in their plan.
 * The plan itself comes from the one read a minute the whole window shares (codiumStatus).
 */
export function useCloudHost() {
  const platform = usePlatform()
  const language = useLanguage()
  const account = platform.hosted ? platform.vectorAccount : undefined
  const [known, setKnown] = createSignal<{ email?: string; signedIn: boolean; setUp: boolean }>({
    signedIn: false,
    setUp: false,
  })
  const reads = newestRead()
  const again: { timer?: ReturnType<typeof setTimeout>; wait: number } = { wait: SUBSCRIBED_FOR_MS }
  onCleanup(() => {
    // Whatever is still on its way answers nobody.
    reads()
    clearTimeout(again.timer)
  })
  const read = async () => {
    if (!account) return
    const newest = reads()
    clearTimeout(again.timer)
    const person = await account.status().catch(() => undefined)
    if (!person || !newest()) return
    // Someone else's computer goes at once; the same person keeps theirs until the answer is here, or none came.
    const same = person.authenticated && known().signedIn && person.email === known().email
    if (!same) setKnown({ email: person.email, signedIn: person.authenticated, setUp: false })
    if (!person.authenticated) return
    const plan = await codiumStatus(account)
    if (!newest()) return
    if (plan) {
      again.wait = SUBSCRIBED_FOR_MS
      return void setKnown((now) => ({ ...now, setUp: computerShown(plan) }))
    }
    // The plan could not be read. An app opened offline must not go without its computer for the rest of the day.
    again.timer = setTimeout(retry, again.wait)
    again.wait = Math.min(again.wait * 2, LONGEST_WAIT_MS)
  }
  const retry = () => {
    if (document.visibilityState !== "hidden") return void read()
    again.timer = setTimeout(retry, SUBSCRIBED_FOR_MS)
  }
  onCleanup(account?.onChange(() => void read()) ?? (() => {}))
  onCleanup(onCodiumChange(() => void read()))
  void read()

  const setUp = createMemo(() => known().setUp)
  const reading = useHostedReading(() => (setUp() ? "computer" : undefined))
  // One read that failed leaves what the last one said, as in the bar. Signed out, or with Vector Local on, nothing is
  // known any more.
  const status = () => (settled(reading.failure()) ? undefined : reading.status())
  const failure = () => {
    const now = reading.failure()
    if (!now) return
    return settled(now) ? "off" : "unreached"
  }
  return {
    signedIn: createMemo(() => known().signedIn),
    /** The plan has a cloud computer: the row shows. */
    setUp,
    name: () => language.t("vxs.tree.host.cloud"),
    state: createMemo(() => cloudHostState(status(), failure())),
    /** The jobs at work, without those that wait for the person. */
    running: createMemo(() => cloudJobs(status()) - cloudNeeds(status())),
    needs: createMemo(() => cloudNeeds(status())),
    /** The runs at work, for Live. */
    runs: () => atWork(status()),
  }
}
