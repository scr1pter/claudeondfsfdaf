import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { useGlobal } from "@/context/global"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { capabilitiesChanged } from "@/features/background-tasks/engine-capabilities"
import { guestPolicy, holdOf, isGuest, isStatus, readPolicy, type ZdrPolicy } from "./zdr-hold"

// Zero data retention as the app reads it: GET /zdr, only from an engine that reports zeroDataRetention, read again when
// the engine reloads its settings (a change through these routes or by hand reloads it) or the app reconnects. The
// routes are the owner's, so an invited guest gets 401 or 403. The policy is the engine process's, so the server's own
// client reads it; `directory` only says whose providers the models are read for. The engine asks each model server on
// this computer before it answers, so an answer can take seconds: until then everything here reads as not known.

export function useZdrStatus(options: { directory?: () => string | undefined } = {}) {
  const global = useGlobal()
  const server = useServer()
  const serverSync = useServerSync()
  const sdk = createMemo(() => (server.current ? global.ensureServerCtx(server.current).sdk : undefined))
  const [version, setVersion] = createSignal(0)
  const refresh = () => setVersion((value) => value + 1)

  const [read, { mutate }] = createResource(
    () => {
      const current = sdk()
      if (!current || !serverSync().capabilities().zeroDataRetention) return false
      return { client: current.client, directory: options.directory?.(), version: version() }
    },
    (input) =>
      input.client.zdr
        .get(input.directory ? { directory: input.directory } : undefined, { throwOnError: false })
        .then(async (result) => ({
          data: isStatus(result.data) ? result.data : undefined,
          status: result.response?.status,
          error: result.error as unknown,
          guest: isGuest(result.response?.status) ? await guestPolicy(input.client) : undefined,
        }))
        .catch((cause: unknown) => ({ data: undefined, status: undefined, error: cause, guest: undefined })),
  )

  // `latest` before the first answer holds the nearest Suspense, which is the whole page: a conversation would open only
  // once every model server on this computer had answered or run out of time.
  const latest = () => (read.state === "unresolved" || read.state === "pending" ? undefined : read.latest)

  createEffect(() => {
    const current = sdk()
    if (!current) return
    onCleanup(
      current.event.listen((event) => {
        if (capabilitiesChanged(event.details.type, true)) refresh()
      }),
    )
  })

  /** Whether the app knows what zero data retention says: read, refused or failed, or the engine has none. */
  const settled = () =>
    serverSync().capabilitiesRead() && (!serverSync().capabilities().zeroDataRetention || latest() !== undefined)
  const shown = (): ZdrPolicy => {
    const answer = latest()
    if (answer?.data) return answer.data.enabled ? "on" : "off"
    if (answer?.guest) return answer.guest
    return settled() && !serverSync().capabilities().zeroDataRetention ? "off" : "unknown"
  }

  /**
   * Whether a message may be checked now: "known" once the engine said on or off, or has no zero data retention;
   * "reading" while an answer that could say so is on its way; "failed" when the last one did not say.
   */
  const answer = () => {
    if (shown() !== "unknown") return "known"
    return !settled() || read.loading ? "reading" : "failed"
  }
  // The effect ends with its composer, so a message waiting in one that closes is not sent.
  const waiting: ((known: boolean) => void)[] = []
  createEffect(() => {
    const now = answer()
    if (now === "reading") return
    for (const resolve of waiting.splice(0)) resolve(now === "known")
  })

  return {
    /** Zero data retention as the engine holds it, or undefined while unread, unsupported or refused. */
    status: () => latest()?.data,
    answer,
    /** Waits for `answer`, asking again after a failure: true once it is known, false when asking failed. */
    known: () =>
      new Promise<boolean>((resolve) => {
        if (answer() === "known") return resolve(true)
        waiting.push(resolve)
        if (answer() === "failed") refresh()
      }),
    loading: () => read.loading,
    settled,
    /**
     * Why a service no agreement covers is off, from what the app last read: what a button shows. `started` says whether
     * the conversation started under zero data retention, undefined while that is not known.
     */
    hold: (started: boolean | undefined = false) => holdOf(shown(), started),
    /** The same, asked of the engine now: what decides at the moment something would be sent. */
    holdNow: async (started: () => boolean | undefined = () => false) =>
      holdOf(await readPolicy(sdk()?.client), started()),
    guest: () => isGuest(latest()?.status),
    /** What went wrong reading it, when the engine answered something other than a status or a guest's refusal. */
    failure: () => {
      const answer = latest()
      if (!answer || answer.data || isGuest(answer.status)) return undefined
      const outcome = outcomeOf({ error: answer.error })
      return "error" in outcome ? outcome.error : undefined
    },
    refresh,
    set: (status: ZdrStatus) => mutate({ data: status, status: 200, error: undefined, guest: undefined }),
    client: (): VectorClient | undefined => sdk()?.client,
  }
}

export type ZdrReader = ReturnType<typeof useZdrStatus>

/** A change's answer: the status after it, what it would loosen (it needs the owner's confirm), or what went wrong. */
export type ZdrOutcome = { status: ZdrStatus } | { confirm: string[] } | { error: string }

/** Reads a zdr route's answer, which never throws: the explicit errors (ZdrError, ZdrConfirmError, ZdrLockedError). */
export function outcomeOf(result: { data?: unknown; error?: unknown }): ZdrOutcome {
  if (isStatus(result.data)) return { status: result.data }
  const body = (result.error instanceof Error ? result.error.cause : result.error) as
    | { body?: unknown; name?: unknown; data?: { message?: unknown; changes?: unknown } }
    | undefined
  const error = (body && typeof body === "object" && "body" in body ? body.body : body) as typeof body
  if (error?.name === "ZdrConfirmError" && Array.isArray(error.data?.changes))
    return { confirm: error.data.changes.filter((change): change is string => typeof change === "string") }
  if (typeof error?.data?.message === "string") return { error: error.data.message }
  if (result.error instanceof Error) return { error: result.error.message }
  return { error: "Vector could not read or change zero data retention. Try again." }
}

/** Sends one change and reads its answer. */
export async function zdrChange(run: () => Promise<{ data?: unknown; error?: unknown }>) {
  return outcomeOf(await run().catch((error: unknown) => ({ data: undefined, error })))
}
