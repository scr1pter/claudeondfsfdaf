// The sessions the tree read itself, by id: the app's own list (context/server-sync.tsx) leaves archived sessions out
// and keeps the recent ones only. "Show archived" and "Show N more" read them here. An answer can be older than an
// event that came in while it was on its way, so what an event said wins. Kept apart from the hook so the rules run
// without the app around them.
import type { Session } from "@vectordevai/sdk/v2/client"
import type { ServerSDK } from "@/context/server-sdk"
import { isInternalSession } from "@/utils/internal-sessions"
import { pathKey } from "@/utils/path-key"

export type ReadSessions = Readonly<Record<string, Session>>
/** What changes in the sessions kept: a session's new state, or undefined for one that is gone. */
export type ReadPatch = Record<string, Session | undefined>

export const READ_PAGE = 200

/**
 * An event's session as the tree keeps it. The session store keeps the event's own object and writes the next event
 * into it, so without a copy the tree would find a session archived before it was told.
 */
export const copySession = (session: Session): Session => ({ ...session, time: { ...session.time } })

const listed = (session: Session) => !session.parentID && !isInternalSession(session)

/** Reads every page, newest first. `page` answers up to `size` sessions updated before `cursor`. */
export async function readPages(
  page: (cursor?: number) => Promise<Session[]>,
  size = READ_PAGE,
  cursor?: number,
  found = new Map<string, Session>(),
): Promise<Session[]> {
  const rows = await page(cursor)
  const last = rows.at(-1)
  const fresh = rows.some((row) => !found.has(row.id))
  rows.forEach((row) => found.set(row.id, row))
  if (!last || rows.length < size) return [...found.values()]
  // The cursor leaves out every session updated in its own millisecond, so the next page starts one later and repeats
  // the last rows. Only a page of nothing but repeats goes past them.
  return readPages(page, size, last.time.updated + (fresh ? 1 : 0), found)
}

/** Every root session of a folder, with the archived ones or without. */
export const readRootSessions = (client: ServerSDK["client"], directory: string, archived: boolean) =>
  readPages((cursor) =>
    client.experimental.session.list({ directory, roots: true, archived, limit: READ_PAGE, cursor }).then((result) => {
      if (!Array.isArray(result.data)) throw new Error("No session list")
      return result.data
    }),
  )

/** A repository's folders: its main one, then its extra worktrees. */
export const foldersOf = (project: { worktree: string; sandboxes?: string[] }) => [
  project.worktree,
  ...(project.sandboxes ?? []),
]

/**
 * All root sessions of one folder came in, archived ones too. Keeps the archived ones, brings the others that are kept
 * up to date and drops what the server no longer has. `changed`: the sessions an event spoke of since the read began.
 */
export function mergeFolder(
  kept: ReadSessions,
  directory: string,
  rows: readonly Session[],
  changed: ReadonlySet<string>,
): ReadPatch {
  const ids = new Set(rows.map((row) => row.id))
  const main = pathKey(directory)
  return Object.fromEntries([
    ...Object.values(kept)
      .filter((session) => pathKey(session.directory) === main && !ids.has(session.id) && !changed.has(session.id))
      .map((session) => [session.id, undefined]),
    ...rows
      .filter((row) => listed(row) && !changed.has(row.id) && (row.time.archived || kept[row.id]))
      .map((row) => [row.id, row]),
  ])
}

/** "Show N more" read a repository's sessions that are not archived: these take the place of the ones kept. */
export function mergeOlder(
  kept: ReadSessions,
  directory: string,
  rows: readonly Session[],
  changed: ReadonlySet<string>,
): ReadPatch {
  const fresh = rows.filter((row) => listed(row) && !row.time.archived && !changed.has(row.id))
  return {
    ...dropActive(kept, (item) => pathKey(item) === pathKey(directory), changed),
    ...Object.fromEntries(fresh.map((row) => [row.id, row])),
  }
}

/** Lets go of the sessions kept that are not archived, in these folders. The app's own list and total stand for them. */
export function dropActive(
  kept: ReadSessions,
  folder: (directory: string) => boolean,
  changed: ReadonlySet<string> = new Set(),
): ReadPatch {
  return Object.fromEntries(
    Object.values(kept)
      .filter((session) => !session.time.archived && folder(session.directory) && !changed.has(session.id))
      .map((session) => [session.id, undefined]),
  )
}

/** Lets go of the archived ones, for when events may have been missed. */
export const dropArchived = (kept: ReadSessions): ReadPatch =>
  Object.fromEntries(
    Object.values(kept)
      .filter((session) => session.time.archived)
      .map((session) => [session.id, undefined]),
  )

/** A `session.updated` event, from this window or another one: archived, back from the archive, renamed. */
export function mergeUpdate(kept: ReadSessions, session: Session, unarchived?: boolean): ReadPatch {
  if (!listed(session)) return {}
  return session.time.archived || unarchived || kept[session.id] ? { [session.id]: copySession(session) } : {}
}
