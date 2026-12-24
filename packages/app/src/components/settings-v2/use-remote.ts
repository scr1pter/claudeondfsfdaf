import { createMemo, createResource, createSignal, onCleanup, onMount } from "solid-js"
import { usePlatform, type RemoteStatus } from "@/context/platform"
import { encodeQr, qrPath } from "@/utils/qr/encode"
import { onCodiumChange } from "@/vector-account"
import { secondsLeft } from "./remote-model"

/**
 * Vector Remote on this computer, for both Settings pages: the desktop's status as it changes, the account's plan, the
 * pairing with its code and countdown, and one action at a time with its answer. The main process keeps the keys.
 */
export function useRemote() {
  const platform = usePlatform()
  const remote = platform.remote
  const [status, setStatus] = createSignal<RemoteStatus>()
  const [unread, setUnread] = createSignal(false)
  const [problem, setProblem] = createSignal<string>()
  const [notice, setNotice] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [now, setNow] = createSignal(Date.now())
  const [plan, { refetch }] = createResource(
    () => (platform.vectorAccount?.codium ? true : false),
    () => platform.vectorAccount?.codium?.().catch(() => undefined),
  )

  const read = () => {
    if (!remote) return
    setUnread(false)
    void remote
      .status()
      .then(setStatus)
      .catch(() => setUnread(true))
  }
  onMount(() => {
    if (!remote) return
    read()
    onCleanup(remote.onChange(setStatus))
    const clock = setInterval(() => setNow(Date.now()), 1_000)
    onCleanup(() => clearInterval(clock))
  })
  onCleanup(onCodiumChange(() => void refetch()))

  const act = async (work: () => Promise<RemoteStatus | void>, done?: string) => {
    if (!remote || busy()) return
    setBusy(true)
    setProblem(undefined)
    setNotice(undefined)
    try {
      const next = await work()
      if (next) setStatus(next)
      if (done) setNotice(done)
    } catch (cause) {
      setProblem(remoteProblem(cause))
    } finally {
      setBusy(false)
    }
  }

  /** The switch. Off waits for no other action: this computer has to stop being reachable at once. */
  const turn = async (on: boolean) => {
    if (!remote) return
    if (on) return act(() => remote.setEnabled(true))
    setProblem(undefined)
    setNotice(undefined)
    await remote.setEnabled(false).then(setStatus, (cause: unknown) => setProblem(remoteProblem(cause)))
  }

  const pairing = (): RemoteStatus["pairing"] => status()?.pairing ?? { state: "idle" }
  const qr = createMemo(() => {
    const current = pairing()
    if (current.state !== "waiting") return undefined
    try {
      return qrPath(encodeQr(current.link))
    } catch {
      return undefined
    }
  })
  const left = () => {
    const current = pairing()
    return current.state === "waiting" || current.state === "confirm" ? secondsLeft(current.expiresAt, now()) : 0
  }

  return {
    remote,
    status,
    setStatus,
    /** The status could not be read, and nothing has arrived since. */
    unread: () => unread() && !status(),
    read,
    plan,
    problem,
    setProblem,
    notice,
    setNotice,
    busy,
    act,
    turn,
    /** Remote is off and something is on its way, so it cannot be turned on yet. */
    held: () => busy() && !status()?.enabled,
    pairing,
    qr,
    left,
  }
}

/** Why a Remote call failed, in the desktop's words when it has some. */
export function remoteProblem(cause: unknown) {
  return cause instanceof Error && cause.message ? cause.message : "Vector could not do that. Try again."
}
