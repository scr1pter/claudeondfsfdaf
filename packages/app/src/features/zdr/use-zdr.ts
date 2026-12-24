import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createResource, createRoot, createSignal, onCleanup } from "solid-js"
import { useGlobal } from "@/context/global"
import { useServer, type ServerConnection } from "@/context/server"
import type { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { capabilitiesChanged } from "@/features/background-tasks/engine-capabilities"
import { held } from "@/utils/resource"

// Zero data retention as the app reads it: GET /zdr, only from an engine that reports zeroDataRetention, read again when
// the engine reloads its settings (a change through these routes or by hand reloads it) or the app reconnects. The
// routes are the owner's, so an invited guest gets 401 or 403. The policy is the engine process's, so the server's own
// client reads it; `directory` only says whose providers the models are read for.

/**
 * `sdk` is for a chat, whose server need not be the one selected in the app; `server` for anything else that names the
 * server it is about. Without them the selected one is asked.
 */
export function useZdrStatus(
  options: {
    directory?: () => string | undefined
    sdk?: ReturnType<typeof useServerSDK>
    server?: () => ServerConnection.Any | undefined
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

  const ask = (input: { client: VectorClient; directory?: string }) =>
    input.client.zdr
      .get(input.directory ? { directory: input.directory } : undefined, { throwOnError: false })
      .then((result) => ({
        data: isStatus(result.data) ? result.data : undefined,
        status: result.response?.status,
        error: result.error as unknown,
      }))
      .catch((cause: unknown) => ({ data: undefined, status: undefined, error: cause }))
  const [read, { mutate }] = createResource(() => {
    const current = sdk()
    if (!current || !sync().capabilities().zeroDataRetention) return false
    return { client: current.client, directory: options.directory?.(), version: version() }
  }, ask)
  // A dialog opened here can outlive the component (a question takes the message box's place), and nothing above reads
  // again after that. From then on `ensure` asks the engine itself, and `status` is what it said last.
  const [gone, setGone] = createSignal(false)
  const left: { answer?: Awaited<ReturnType<typeof ask>> } = {}
  onCleanup(() => setGone(true))

  createEffect(() => {
    const current = sdk()
    if (!current) return
    onCleanup(
      current.event.listen((event) => {
        if (capabilitiesChanged(event.details.type, true)) refresh()
      }),
    )
  })

  const latest = () => (gone() ? left.answer : held(read))
  /** "read" also for an engine that has none. While it is anything else, zero data retention counts as on. */
  const known = () => {
    const state = sync().capabilitiesState()
    if (state !== "read") return state
    if (!sync().capabilities().zeroDataRetention) return "read"
    if (gone() ? !left.answer : read.state !== "ready") return "unread"
    return latest()?.data ? "read" : "failed"
  }
  // The last wait ran out, so the next one asks the engine again instead of waiting for the same answer.
  let late = false

  return {
    known,
    /** Waits up to `ms` for what the engine says, reading again what failed. False when it is still not known. */
    ensure: async (ms: number) => {
      const reread = async () => {
        if (sync().capabilitiesState() !== "read") await sync().rereadCapabilities()
        refresh()
      }
      const settled = () =>
        new Promise<void>((resolve) =>
          createRoot((dispose) => {
            onCleanup(resolve)
            void limit.then(dispose)
            createEffect(() => {
              if (gone() || known() !== "unread") dispose()
            })
          }),
        )
      const limit = new Promise<void>((resolve) => setTimeout(resolve, ms))
      const direct = async () => {
        left.answer = undefined
        const answer = async () => {
          if (sync().capabilitiesState() !== "read") await sync().rereadCapabilities()
          const current = sdk()
          if (current && sync().capabilities().zeroDataRetention)
            return ask({ client: current.client, directory: options.directory?.() })
        }
        const over = new Promise<void>((resolve) => setTimeout(resolve, ms))
        left.answer = (await Promise.race([answer(), over])) ?? undefined
        return known() === "read"
      }
      if (gone()) return direct()
      if (known() === "read") return true
      if (late || known() === "failed") await Promise.race([reread(), limit])
      await settled()
      if (gone()) return direct()
      late = known() === "unread"
      return known() === "read"
    },
    /** Zero data retention as the engine holds it, or undefined while unread, unsupported or refused. */
    status: () => latest()?.data,
    loading: () => read.loading,
    /** Whether the app knows what zero data retention says: read, refused or failed, or the engine has none. */
    settled: () => sync().capabilitiesRead() && (!sync().capabilities().zeroDataRetention || latest() !== undefined),
    guest: () => latest()?.status === 401 || latest()?.status === 403,
    /** What went wrong reading it, when the engine answered something other than a status or a guest's refusal. */
    failure: () => {
      const answer = latest()
      if (!answer || answer.data || answer.status === 401 || answer.status === 403) return undefined
      const outcome = outcomeOf({ error: answer.error })
      return "error" in outcome ? outcome.error : undefined
    },
    refresh,
    set: (status: ZdrStatus) => mutate({ data: status, status: 200, error: undefined }),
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

function isStatus(value: unknown): value is ZdrStatus {
  if (!value || typeof value !== "object") return false
  const status = value as Partial<ZdrStatus>
  return typeof status.enabled === "boolean" && Array.isArray(status.models) && Array.isArray(status.held)
}
