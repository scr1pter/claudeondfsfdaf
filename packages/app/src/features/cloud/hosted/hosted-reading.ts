// The window's one reading of the cloud computer's status (WP A56), shared by the composer, the pane beside the chat and
// the sidebar's host row (signature/data/cloud-host.ts). It knows no chat: the platform is all it needs.
import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js"
import { usePlatform, type HostedPlatform } from "@/context/platform"
import { useSignature } from "@/signature/flag"
import { decodeHostedStatus, isLive, type HostedSession, type HostedStatus } from "./hosted-model"
import type { HostedFailure } from "./hosted-pane-model"
import type { HostedRequest, HostedWords } from "./hosted-requests"

export type Answer = Awaited<ReturnType<HostedPlatform["request"]>>
export const UNREACHABLE: Answer = {
  ok: false,
  message: "Vector could not reach the cloud computer. Try again shortly.",
}
export const UNREADABLE = {
  ok: false,
  message: "Vector could not read the cloud computer's answer. Try again shortly.",
} as const

// One reader for every part of this window (the status route allows 600 reads an hour per account): every 15
// seconds while a session is live, every 60 seconds otherwise, every 10 minutes while the only reason to read is an
// ended plan's kept disks (H1c), and not while the window is hidden.
const LIVE_POLL_MS = 15_000
const IDLE_POLL_MS = 60_000
const KEPT_POLL_MS = 600_000

const [sharedStatus, setSharedStatus] = createSignal<HostedStatus>()
// Why the last status read failed, until one succeeds. The bar keeps the status it has; the pane says it.
const [sharedFailure, setSharedFailure] = createSignal<HostedFailure>()
export { sharedFailure, sharedStatus }
const readers = new Map<() => Promise<Answer>, "computer" | "kept">()
let polling: ReturnType<typeof setTimeout> | undefined
let reading: Promise<void> | undefined
// Counts the sessions an action's own answer put in the shared status: a read that began before says what was.
let answered = 0
// Whose account the shared status is of, as far as the Signature shell knows.
let person: string | undefined

/** Reads the status once with any part's reader; concurrent asks share one request. */
function readShared() {
  const read = readers.keys().next().value
  if (!read) return Promise.resolve()
  if (reading) return reading
  const began = answered
  const mine: Promise<void> = read()
    .then((answer) => {
      if (began !== answered) return
      if (!answer.ok) return void setSharedFailure(answer)
      const status = decodeHostedStatus(answer.body)
      setSharedStatus(status)
      setSharedFailure(status ? undefined : UNREADABLE)
    })
    .finally(() => {
      if (reading === mine) reading = undefined
    })
  reading = mine
  return mine
}

/** Drops what was read, and what is still on its way: it may be another account's. */
function forget() {
  answered++
  reading = undefined
  setSharedStatus(undefined)
  setSharedFailure(undefined)
}

function schedule() {
  if (polling !== undefined) clearTimeout(polling)
  polling = undefined
  if (readers.size === 0) return
  const live = (sharedStatus()?.sessions ?? []).some(isLive)
  const idle = [...readers.values()].includes("computer") ? IDLE_POLL_MS : KEPT_POLL_MS
  polling = setTimeout(
    () => {
      const hidden = globalThis.document?.visibilityState === "hidden"
      void (hidden ? Promise.resolve() : readShared()).finally(schedule)
    },
    live ? LIVE_POLL_MS : idle,
  )
}

/** Puts the session an action answered with in the shared status, ahead of the next read. */
export function putSession(session: HostedSession) {
  answered++
  setSharedStatus((now) => {
    if (!now) return now
    if (!now.sessions.some((item) => item.id === session.id)) return { ...now, sessions: [session, ...now.sessions] }
    return { ...now, sessions: now.sessions.map((item) => (item.id === session.id ? session : item)) }
  })
}

/** Reads the shared status for as long as `mode` says there is a reason to. While it says none, nothing is asked. */
export function useHostedReading(mode: Accessor<"computer" | "kept" | undefined>) {
  const platform = usePlatform()
  const signature = useSignature()
  /** Everything but a job, whose words are asked about first (`useHostedStart`). */
  const request = async (input: Exclude<HostedRequest, HostedWords>): Promise<Answer> =>
    platform.hosted ? platform.hosted.request(input).catch(() => UNREACHABLE) : UNREACHABLE

  const reader = () => request({ kind: "status" })
  const leave = () => {
    readers.delete(reader)
    if (readers.size === 0) {
      if (signature()) forget()
      setSharedStatus(undefined)
      setSharedFailure(undefined)
      schedule()
    }
  }
  createEffect(
    on(mode, (current, previous) => {
      if (!current) return leave()
      const first = readers.size === 0
      readers.set(reader, current)
      // A plan that changed while the app is open is read again now, at its own cadence from then on. In the Signature
      // shell the sidebar always reads, so a chat that opens is never the first: it reads all the same.
      if (first || previous || signature()) void readShared().finally(schedule)
    }),
  )
  onCleanup(leave)

  const status = () => (mode() ? sharedStatus() : undefined)
  // Called after an action: a read already in flight may have begun before the action and answer the status from
  // before it, so it is waited for and the status read again.
  const refresh = async () => {
    if (!mode()) return
    await reading
    await readShared()
    schedule()
  }
  // The Signature shell says signing in or out at once, and not at the next read of the status. Someone else's computer
  // goes before their own is read; news of the same person (the daily refresh) leaves it.
  createEffect(() => {
    const account = platform.vectorAccount
    if (!signature() || !account) return
    void account.status().then(
      (now) => {
        // The desktop answers with the new person a moment before it sends the news.
        if (person !== undefined && now.email !== person) {
          forget()
          void refresh()
        }
        person = now.email
      },
      () => undefined,
    )
    onCleanup(
      account.onChange((now) => {
        if (now.email !== person) forget()
        person = now.email
        void refresh()
      }),
    )
  })
  const live = createMemo(() => (status()?.sessions ?? []).filter(isLive))
  return {
    request,
    status,
    /** Why the status could not be read, while that lasts. */
    failure: () => (mode() ? sharedFailure() : undefined),
    live,
    refresh,
  }
}
