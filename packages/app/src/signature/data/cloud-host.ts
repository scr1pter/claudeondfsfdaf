// The person's cloud computer as a host of the sidebar: whether they have one, whether it can work, and how many jobs it
// runs. Status only: no address, link, key or title. It needs no chat, and it joins the reading the composer and the
// pane already share, so it asks no more often than they do. Pure helpers are exported for tests.
import { createMemo, createSignal, onCleanup } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { canStart, computerShown, type HostedStatus } from "@/features/cloud/hosted/hosted-model"
import { useHostedReading } from "@/features/cloud/hosted/hosted-reading"
import { codiumStatus, newestRead, onCodiumChange, SUBSCRIBED_FOR_MS } from "@/vector-account"

export type CloudHostState = "ready" | "starting" | "off"

/** The jobs at work. A computer that starts, saves its disk or only packs files for download does no job. */
export const cloudJobs = (status: HostedStatus | undefined) =>
  (status?.sessions ?? []).filter(
    (session) => session.mode !== "download" && ["running", "takeover", "wrapping"].includes(session.state),
  ).length

/**
 * `ready`: it works, or takes a job now. `starting`: its first job is on the way. `off`: it takes none (the plan or the
 * service says no), or it could not be asked. Undefined until the first answer.
 */
export function cloudHostState(status: HostedStatus | undefined, failed: boolean): CloudHostState | undefined {
  if (failed) return "off"
  if (!status) return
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
  const last = { at: 0 }
  const read = async () => {
    if (!account) return
    const newest = reads()
    last.at = Date.now()
    const person = await account.status().catch(() => undefined)
    if (!person || !newest()) return
    // Someone else's computer goes at once; the same person keeps theirs until the answer is here, or none came.
    const same = person.authenticated && known().signedIn && person.email === known().email
    if (!same) setKnown({ email: person.email, signedIn: person.authenticated, setUp: false })
    if (!person.authenticated) return
    const plan = await codiumStatus(account)
    if (plan && newest()) setKnown((now) => ({ ...now, setUp: computerShown(plan) }))
  }
  // An app opened offline finds the computer once its window is looked at again.
  const retry = () => {
    if (known().signedIn && !known().setUp && Date.now() - last.at >= SUBSCRIBED_FOR_MS) void read()
  }
  onCleanup(account?.onChange(() => void read()) ?? (() => {}))
  onCleanup(onCodiumChange(() => void read()))
  window.addEventListener("focus", retry)
  onCleanup(() => window.removeEventListener("focus", retry))
  void read()

  const setUp = createMemo(() => known().setUp)
  const reading = useHostedReading(() => (setUp() ? "computer" : undefined))
  const failed = () => reading.failure() !== undefined
  return {
    signedIn: createMemo(() => known().signedIn),
    /** The plan has a cloud computer: the row shows. */
    setUp,
    name: () => language.t("vxs.tree.host.cloud"),
    state: createMemo(() => cloudHostState(reading.status(), failed())),
    /** The jobs at work now; none while it cannot be asked. */
    running: createMemo(() => (failed() ? 0 : cloudJobs(reading.status()))),
  }
}
