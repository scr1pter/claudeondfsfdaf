import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { retry } from "@vectordevai/core/util/retry"
import { batch } from "solid-js"
import { isFolderGoneError } from "@/utils/server-errors"
import type { ServerSession } from "../server-session"
import type { RootLoadArgs } from "./types"
import { cmp } from "./utils"

/** The most rows the engine sends when a request names no limit. */
const ENGINE_LIMIT = 100

export async function loadRootSessionsWithFallback(input: RootLoadArgs) {
  const active = { archived: false } as const
  const query = { directory: input.directory, roots: true, ...(input.active ? active : {}) } as const
  try {
    const result = await input.list({ ...query, limit: input.limit })
    return {
      data: result.data,
      limit: input.limit,
      limited: true,
    } as const
  } catch (error) {
    if (isFolderGoneError(error)) throw error
    const result = await input.list(query)
    return {
      data: result.data,
      limit: input.limit,
      limited: false,
    } as const
  }
}

/** `count` sessions are listed out of the `rows` the engine sent: an older one sends archived sessions as well. */
type RootSessionsRead = { count: number; rows?: number; limit: number; limited: boolean }

/** Whether the engine may have more root sessions than it sent: it sent as many rows as it would at most. */
export function moreRootSessions(input: RootSessionsRead) {
  return (input.rows ?? input.count) >= (input.limited ? input.limit : ENGINE_LIMIT)
}

/** Today's sidebar's number (`sessionTotal`), as it always was: it does not know of the rows that were left out. */
export function estimateRootSessionTotal(input: RootSessionsRead) {
  if (!input.limited) return input.count
  if (input.count < input.limit) return input.count
  return input.count + 1
}

/** The new sidebar's number (`sessionCount`) until every session was counted. */
export function estimateRootSessionCount(input: RootSessionsRead) {
  return moreRootSessions(input) ? input.count + 1 : input.count
}

/**
 * What runs and what waits for an answer in one folder: a small part of its bootstrap (bootstrap.ts), for a folder
 * that only has rows in a list. What events have said in the meantime stays.
 */
export async function loadFolderActivity(input: { sdk: VectorClient; session: Pick<ServerSession, "data" | "set"> }) {
  const { data, set } = input.session
  const [status, permission, question] = await Promise.all([
    retry(() => input.sdk.session.status()),
    retry(() => input.sdk.permission.list()),
    retry(() => input.sdk.question.list()),
  ])
  const added = <T extends { id: string }>(held: readonly T[] | undefined, item: T) =>
    [...(held ?? []).filter((other) => other.id !== item.id), item].sort((a, b) => cmp(a.id, b.id))
  batch(() => {
    Object.entries(status.data ?? {})
      .filter(([id]) => !data.session_status[id])
      .forEach(([id, value]) => set("session_status", id, value))
    permission.data?.forEach((item) => set("permission", item.sessionID, (held) => added(held, item)))
    question.data?.forEach((item) => set("question", item.sessionID, (held) => added(held, item)))
  })
}
