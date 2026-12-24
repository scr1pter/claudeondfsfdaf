import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { useGlobal } from "@/context/global"
import { useServer, type ServerConnection } from "@/context/server"
import type { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { capabilitiesChanged } from "@/features/background-tasks/engine-capabilities"
import { held } from "@/utils/resource"
import { guestPolicy, holdOf, isGuest, isStatus, readPolicy, withoutRoute, type ZdrPolicy } from "./zdr-hold"

// Zero data retention as the app reads it: GET /zdr, only from an engine that reports zeroDataRetention or could not say
// what it reports, read again when the engine reloads its settings (a change through these routes or by hand reloads it)
// or the app reconnects. The routes are the owner's, so an invited guest gets 401 or 403. The policy is the engine
// process's, so the server's own client reads it; `directory` only says whose providers the models are read for. The
// engine asks each model server on this computer before it answers, so an answer can take seconds: until then everything
// here reads as not known, and what is not known counts as on.

// Longer than the engine waits for a model server on this computer that accepts a connection and then says nothing
// (core/src/local-mode/probe.ts: 3 seconds to say what it is, 5 for each list), and as long as its flags may take.
const DEADLINE_MS = 30_000

/**
 * `sdk` is for a chat, whose server need not be the one selected in the app; `server` for anything else that names the
 * server it is about. Without them the selected one is asked.
 */
export function useZdrStatus(
  options: {
    directory?: () => string | undefined
    sdk?: ReturnType<typeof useServerSDK>
    server?: () => ServerConnection.Any | undefined
    /** Whether anything here needs the answer; without it the engine is asked only once somebody waits for it. */
    when?: () => boolean
    /** How long GET /zdr may take, in milliseconds. */
    deadline?: number
  } = {},
) {
  const global = useGlobal()
  const server = useServer()
  const serverSync = useServerSync()
  const other = () => {
    const connection = options.server?.()
    return connection && global.ensureServerCtx(connection)
  }
  const sdk = createMemo(
    () => other()?.sdk ?? options.sdk?.() ?? (server.current ? global.ensureServerCtx(server.current).sdk : undefined),
  )
  const sync = () => other()?.sync ?? serverSync()
  const [version, setVersion] = createSignal(0)
  const refresh = () => setVersion((value) => value + 1)

  const reported = () => sync().capabilities().zeroDataRetention
  // An engine that said what it supports without naming zero data retention has none. One whose flags could not be read
  // may still have it, so it is asked all the same.
  const without = () =>
    !reported() && sync().capabilities().answered === true && sync().capabilitiesState() !== "failed"
  const [awaited, setAwaited] = createSignal(false)
  const asks = createMemo(
    () => (options.when?.() !== false || awaited()) && (reported() || sync().capabilitiesState() === "failed"),
  )

  const ask = async (input: { client: VectorClient; reported: boolean; directory?: string }) => {
    const deadline = AbortSignal.timeout(options.deadline ?? DEADLINE_MS)
    const result = await input.client.zdr
      .get(input.directory ? { directory: input.directory } : undefined, { throwOnError: false, signal: deadline })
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
          : await withoutRoute(input.client, DEADLINE_MS),
    }
  }
  // A memo, so flags that say the same again do not ask again.
  const flagged = createMemo(reported)
  const about = () => {
    const current = sdk()
    if (!current || !asks()) return false
    return { client: current.client, reported: flagged(), directory: options.directory?.(), version: version() }
  }
  const [read, { mutate }] = createResource(about, ask)
  // A dialog opened here can outlive the component (a question takes the message box's place), and nothing above reads
  // again after that. From then on `ensure` asks the engine itself, and what is known is what it said last.
  const [gone, setGone] = createSignal(false)
  const left: { answer?: Awaited<ReturnType<typeof ask>> } = {}

  createEffect(() => {
    const current = sdk()
    if (!current) return
    onCleanup(
      current.event.listen((event) => {
        if (capabilitiesChanged(event.details.type, true)) refresh()
      }),
    )
  })

  // Read any other way before the first answer it holds the nearest Suspense, which is the whole page: a conversation
  // would open only once every model server on this computer had answered or run out of time. Another server's answer is
  // never this one's.
  const latest = () => {
    if (gone()) return left.answer
    const answer = asks() ? held(read) : undefined
    return answer?.client === sdk()?.client ? answer : undefined
  }

  /** Whether the app has read what zero data retention says: read, refused or failed, or the engine has none. */
  const settled = () => without() || latest() !== undefined
  const shown = (): ZdrPolicy => (without() ? "off" : (latest()?.policy ?? "unknown"))

  /**
   * Whether a message may be checked now: "known" once the engine said on or off, or has no zero data retention;
   * "reading" while an answer is on its way, whatever the last one said, since it is read again when it may have
   * changed; "failed" when the last one did not say.
   */
  const answer = () => {
    if (without() && sync().capabilitiesState() === "answered") return "known"
    if (!gone() && (!asks() || read.loading)) return "reading"
    if (!latest()) return "reading"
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
  onCleanup(() => {
    setGone(true)
    settle(false)
  })
  const known = () =>
    new Promise<boolean>((resolve) => {
      if (gone()) return resolve(false)
      if (answer() === "known") return resolve(true)
      waiting.push(resolve)
      if (answer() === "failed") refresh()
      setAwaited(true)
    })

  // Asks the engine itself, for a dialog that outlived the component.
  const direct = async (ms: number) => {
    left.answer = undefined
    const said = async () => {
      if (sync().capabilitiesState() !== "answered") await sync().rereadCapabilities()
      const current = sdk()
      if (!current || without()) return undefined
      return ask({ client: current.client, reported: reported(), directory: options.directory?.() })
    }
    left.answer = await Promise.race([said(), new Promise<undefined>((resolve) => setTimeout(resolve, ms))])
    return answer() === "known"
  }
  // The last wait ran out, so the next one asks the engine again instead of waiting for the same answer.
  let late = false
  const ensure = async (ms: number) => {
    if (gone()) return direct(ms)
    if (late) refresh()
    const over = new Promise<false>((resolve) => setTimeout(() => resolve(false), ms))
    const outcome = await Promise.race([known(), over])
    if (gone()) return direct(ms)
    late = answer() === "reading"
    return outcome
  }

  return {
    /** Zero data retention as the engine holds it, or undefined while unread, unsupported or refused. */
    status: () => latest()?.data,
    answer,
    /**
     * Waits for `answer`, asking again after a failure: true once it is known, false when asking failed or what waits
     * went away.
     */
    known,
    /**
     * Waits up to `ms` for `answer`, asking again what failed, also once what it was opened from went away. False when it
     * is still not known.
     */
    ensure,
    loading: () => read.loading,
    settled,
    /**
     * Why a service no agreement covers is off, from what the app last read: what a button shows. `started` says whether
     * the conversation started under zero data retention, undefined while that is not known.
     */
    hold: (started: () => boolean | undefined = () => false) => holdOf(shown(), started()),
    /** The same, asked of the engine now: what decides at the moment something would be sent. */
    holdNow: async (started: () => boolean | undefined = () => false) =>
      holdOf(await readPolicy(sdk()?.client, options.directory?.()), started()),
    /**
     * The last question before a message goes to a model, which `status` refuses some of: asks the engine now, and reads
     * `status` again when that says something else. True once `status` is what the engine says, also after what asks went
     * away; false when nothing said it within `ms`.
     */
    confirm: async (ms: number) => {
      const policy = await readPolicy(sdk()?.client, options.directory?.())
      if (!gone() && answer() === "known" && shown() === policy) return true
      if (!gone()) refresh()
      return policy !== "unknown" && (await ensure(ms)) && shown() === policy
    },
    guest: () => isGuest(latest()?.status),
    /** What went wrong reading it, when the engine answered something other than a status or a guest's refusal. */
    failure: () => {
      const answer = latest()
      if (!answer || answer.data || isGuest(answer.status)) return undefined
      const outcome = outcomeOf({ error: answer.error })
      return "error" in outcome ? outcome.error : undefined
    },
    refresh,
    set: (status: ZdrStatus) => {
      const client = sdk()?.client
      if (client) mutate(answered(client, status))
    },
    client: (): VectorClient | undefined => sdk()?.client,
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
