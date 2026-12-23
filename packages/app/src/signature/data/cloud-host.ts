// The person's cloud computer as a host of the sidebar: whether they have one, whether it can work, and how many jobs it
// runs. Status only: no address, link, key or title. It needs no chat, and it joins the reading the composer and the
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

export type CloudHostState = "ready" | "starting" | "off"

/** The jobs at work. A computer that starts, saves its disk or only packs files for download does no job. */
export const cloudJobs = (status: HostedStatus | undefined) =>
  (status?.sessions ?? []).filter(
    (session) => session.mode !== "download" && ["running", "takeover", "wrapping"].includes(session.state),
  ).length

/**
 * `ready`: it works, or takes a job now. `starting`: its first job is on the way. `off`: it takes none (the plan or the
 * service says no), or it never answered. Undefined until the first answer.
 */
export function cloudHostState(status: HostedStatus | undefined, failed: boolean): CloudHostState | undefined {
  if (!status) return failed ? "off" : undefined
  if (cloudJobs(status) > 0) return "ready"
  if (status.sessions.some((session) => session.mode !== "download" && session.state === "starting")) return "starting"
  return canStart(status) ? "ready" : "off"
}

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
  return {
    signedIn: createMemo(() => known().signedIn),
    /** The plan has a cloud computer: the row shows. */
    setUp,
    name: () => language.t("vxs.tree.host.cloud"),
    state: createMemo(() => cloudHostState(status(), reading.failure() !== undefined)),
    running: createMemo(() => cloudJobs(status())),
  }
}
