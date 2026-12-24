import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import {
  capabilitiesChanged,
  predatesCapabilities,
  readEngineCapabilities,
} from "@/features/background-tasks/engine-capabilities"
import { guestPolicy, holdOf, isGuest, isStatus, readPolicy, type ZdrPolicy } from "./zdr-hold"

// Zero data retention as the app reads it: GET /zdr, only from an engine that reports zeroDataRetention or could not say
// what it reports, read again when the engine reloads its settings (a change through these routes or by hand reloads it)
// or the app reconnects. The engine asked is the one these contexts are for, which is the conversation's and not always
// the selected server's. The routes are the owner's, so an invited guest gets 401 or 403. The policy is the engine
// process's, so the server's own client reads it; `directory` only says whose providers the models are read for. The
// engine asks each model server on this computer before it answers, so an answer can take seconds: until then everything
// here reads as not known.

// Longer than the engine waits for a model server on this computer that accepts a connection and then says nothing
// (core/src/local-mode/probe.ts: 3 seconds to say what it is, 5 for each list), and as long as its flags may take.
const DEADLINE_MS = 30_000

export function useZdrStatus(
  options: {
    directory?: () => string | undefined
    /** Whether anything here needs the answer; without it the engine is asked only once somebody waits for it. */
    when?: () => boolean
    /** How long GET /zdr may take, in milliseconds. */
    deadline?: number
  } = {},
) {
  const sdk = useServerSDK()
  const serverSync = useServerSync()
  const [version, setVersion] = createSignal(0)
  const refresh = () => setVersion((value) => value + 1)

  const reported = createMemo(() => serverSync().capabilities().zeroDataRetention)
  // An engine that said what it supports without naming zero data retention has none. One whose flags could not be read
  // may still have it, so it is asked all the same.
  const without = createMemo(
    () => !reported() && serverSync().capabilities().answered === true && serverSync().capabilitiesState() !== "failed",
  )
  const [awaited, setAwaited] = createSignal(false)
  const asks = createMemo(
    () =>
      (options.when?.() !== false || awaited()) && (reported() || serverSync().capabilitiesState() === "failed"),
  )

  const [read, { mutate }] = createResource(
    () =>
      asks() && {
        client: sdk().client,
        reported: reported(),
        directory: options.directory?.(),
        version: version(),
      },
    async (input) => {
      const deadline = AbortSignal.timeout(options.deadline ?? DEADLINE_MS)
      const result = await input.client.zdr
        .get(input.directory ? { directory: input.directory } : undefined, {
          throwOnError: false,
          signal: deadline,
        })
        .catch((cause: unknown) => ({ data: undefined, response: undefined, error: cause }))
      const status = result.response?.status
      if (isStatus(result.data)) return answered(input.client, result.data)
      return {
        client: input.client,
        data: undefined,
        status,
        error: result.error as unknown,
        policy: isGuest(status)
          ? await guestPolicy(input.client)
          : input.reported || deadline.aborted
            ? ("unknown" as const)
            : await withoutRoute(input.client),
      }
    },
  )

  // `latest` before the first answer holds the nearest Suspense, which is the whole page: a conversation would open only
  // once every model server on this computer had answered or run out of time. Another server's answer is never this one's.
  const latest = () => {
    if (!asks() || read.state === "unresolved" || read.state === "pending") return undefined
    return read.latest?.client === sdk().client ? read.latest : undefined
  }

  createEffect(() =>
    onCleanup(
      sdk().event.listen((event) => {
        if (capabilitiesChanged(event.details.type, true)) refresh()
      }),
    ),
  )

  /** Whether the app has read what zero data retention says: read, refused or failed, or the engine has none. */
  const settled = () => without() || latest() !== undefined
  const shown = (): ZdrPolicy => (without() ? "off" : (latest()?.policy ?? "unknown"))

  /**
   * Whether a message may be checked now: "known" once the engine said on or off, or has no zero data retention;
   * "reading" while an answer is on its way, whatever the last one said, since it is read again when it may have
   * changed; "failed" when the last one did not say.
   */
  const answer = () => {
    if (without() && serverSync().capabilitiesState() === "answered") return "known"
    if (!asks() || read.loading || !latest()) return "reading"
    return shown() === "unknown" ? "failed" : "known"
  }
  const waiting: ((known: boolean) => void)[] = []
  const settle = (known: boolean) => {
    for (const resolve of waiting.splice(0)) resolve(known)
  }
  createEffect(() => {
    const now = answer()
    if (now === "reading") return
    setAwaited(false)
    settle(now === "known")
  })
  // Nothing here hears an answer any more, so whatever still waits, or asks later, is told that it is not known.
  let closed = false
  onCleanup(() => {
    closed = true
    settle(false)
  })

  return {
    /** Zero data retention as the engine holds it, or undefined while unread, unsupported or refused. */
    status: () => latest()?.data,
    answer,
    /**
     * Waits for `answer`, asking again after a failure: true once it is known, false when asking failed or what waits
     * went away.
     */
    known: () =>
      new Promise<boolean>((resolve) => {
        if (closed) return resolve(false)
        if (answer() === "known") return resolve(true)
        waiting.push(resolve)
        if (answer() === "failed") refresh()
        setAwaited(true)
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
      holdOf(await readPolicy(sdk().client), started()),
    guest: () => isGuest(latest()?.status),
    /** What went wrong reading it, when the engine answered something other than a status or a guest's refusal. */
    failure: () => {
      const answer = latest()
      if (!answer || answer.data || isGuest(answer.status)) return undefined
      const outcome = outcomeOf({ error: answer.error })
      return "error" in outcome ? outcome.error : undefined
    },
    refresh,
    set: (status: ZdrStatus) => mutate(answered(sdk().client, status)),
    client: (): VectorClient => sdk().client,
  }
}

function answered(client: VectorClient, data: ZdrStatus) {
  return {
    client,
    data,
    status: 200,
    error: undefined as unknown,
    policy: data.enabled ? ("on" as const) : ("off" as const),
  }
}

/**
 * The policy of an engine whose flags were not read and which answered GET /zdr with no status: off only when it now
 * reports its flags without zero data retention, or says it is a release from before it could report any.
 */
async function withoutRoute(client: VectorClient): Promise<ZdrPolicy> {
  const flags = await readEngineCapabilities(client).catch(() => undefined)
  if (flags?.answered) return flags.zeroDataRetention ? "unknown" : "off"
  const health = await client.global
    .health({ throwOnError: false, signal: AbortSignal.timeout(DEADLINE_MS) })
    .catch(() => undefined)
  return predatesCapabilities(health?.data?.version) ? "off" : "unknown"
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
