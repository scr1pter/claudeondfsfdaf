export * as Manual from "./manual"

import { createHash } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import { Effect, Schema } from "effect"
import type { Database } from "@vectordevai/core/database/database"
import type { EventV2 } from "@vectordevai/core/event"
import { SessionMode } from "@vectordevai/core/session/mode"
import { MessageTable, SessionMessageTable } from "@vectordevai/core/session/sql"
import { SessionV1 } from "@vectordevai/core/v1/session"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import type { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { Permission } from "@/permission"
import { ShellID } from "@/tool/shell/id"
import { PlanFile } from "./plan-file"
import type { Session } from "./session"
import type { SessionID } from "./schema"

/*
 * Manual asks before every change to a file and every command.
 *
 * Where the mode is kept: one mark in the conversation's metadata (PermissionMode.KEY), so it is in the database, is
 * there after a reload or a restart, and reaches every window with the session. A conversation without a mark never had
 * a person at a message box (an automation, `vector run`, the SDK, an old conversation) and runs as it always did.
 *
 * When it is read: at every question (`rules`), from the database, so a change counts from the next edit or command,
 * also in the middle of a turn. Planning steps do not come here: PlanGuard's rules stay the last word there.
 *
 * Helpers follow the conversation they work for (SessionMode.effective), so they also follow a change, and a mode chosen
 * in a helper's own view is set there (`conversation`): the latest choice in the family wins. A mark a helper has of its
 * own counts only while nothing above it has one.
 * A fork has nothing above it, so Session.fork copies the mark in force. Vector's own runs (`internal`: reviews,
 * connected tools) have none.
 *
 * Who sets it: only `set`, behind the owner-only route POST /session/:id/mode, which the message box calls before it
 * sends. The window shows a key it keeps to itself, and the mark holds that key's hash: Manual can be loosened only
 * with the key that set it, so an agent, a phone, a guest or another program with the server's password cannot. Every
 * other write of the metadata leaves the mark as it is (SessionMode.normalize).
 *
 * A conversation a paired phone starts has no window. The desktop, which holds the owner's rights, sets it to Manual
 * with no key (PermissionMode.STARTED) once it is made, and again before every message it lets through, so that one
 * whose first try was lost never runs unasked. Without a key only Manual can be set, and only where no mode is in force
 * and no agent has answered yet: an automation, or a conversation from before, stays as it is. The first window that
 * says a mode, also the same one, takes such a conversation over with its key. Until then Full access is open to any
 * key, as in a conversation without a mark: whoever holds the server's password can choose it.
 *
 * What may still go unasked in Manual: what the person's own global settings allow, what they answered with "Always
 * allow", and the plan agent's own plan file, as Plan is another mode of the message box. An allow from anywhere else
 * (Vector's defaults, a repository, the session's own rules) becomes a question, and a deny or an ask stays.
 */

/** The permissions every change to a file and every command is asked under, whichever tool makes it. */
export const ACTS = ["edit", ShellID.ToolID]

/**
 * The mode in force for a session now. One that is not stored (a tool run outside any conversation) is read as given.
 * One whose lineage cannot be read (a failed database read is a defect) is in Manual, so the edit or the command asks
 * instead of failing. An interrupted turn stays interrupted.
 */
export const mode = Effect.fn("Manual.mode")(function* (
  sessions: Pick<Session.Interface, "get">,
  session: Pick<Session.Info, "id" | "parentID" | "metadata" | "internal">,
) {
  const mark = yield* SessionMode.effective(
    (id) =>
      sessions
        .get(id as SessionID)
        .pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(id === session.id ? session : undefined))),
    session.id,
  ).pipe(
    Effect.catchDefect((defect) =>
      Effect.logError("mode of the conversation could not be read; asking", { sessionID: session.id, defect }).pipe(
        Effect.as(PermissionMode.LOCKED),
      ),
    ),
  )
  return mark?.mode
})

/** The rules a change or a command is asked under: those it had and, in Manual, a question for each unasked allow. */
export const rules = Effect.fn("Manual.rules")(function* (input: {
  sessions: Pick<Session.Interface, "get">
  config: Pick<Config.Interface, "getGlobal">
  session: Pick<Session.Info, "id" | "parentID" | "metadata" | "internal">
  agent: string
  request: Pick<PermissionV1.Request, "permission" | "patterns" | "metadata">
  ruleset: PermissionV1.Ruleset
}) {
  const permission = input.request.permission
  const answer = (pattern: string) => Permission.evaluate(permission, pattern, input.ruleset).action
  // One that is refused, or the whole line, refuses them all. A question about another (`rm *`) could cover it.
  if (Permission.counted(input.request, input.ruleset).some((pattern) => answer(pattern) === "deny"))
    return input.ruleset
  const allowed = input.request.patterns.filter((pattern) => answer(pattern) === "allow")
  if (allowed.length === 0 || (yield* mode(input.sessions, input.session)) !== "manual") return input.ruleset
  const global = yield* input.config.getGlobal()
  const own = Permission.fromConfig({ ...global.permission })
  const agent = Permission.fromConfig({ ...global.agent?.[input.agent]?.permission })
  // Plan mode's own agent writes its plan down, wherever it plans without the Plan pane's rules (PlanGuard).
  const plans =
    input.agent === "plan" && permission === "edit" ? PlanFile.patterns((yield* InstanceState.context).worktree) : []
  return [
    ...input.ruleset,
    ...allowed
      .filter((pattern) => !plans.some((file) => Wildcard.match(pattern, file)))
      .filter((pattern) => Permission.evaluate(permission, pattern, own, agent).action !== "allow")
      .map((pattern) => ({
        permission,
        pattern: PermissionPolicy.commandPattern(permission, pattern),
        action: "ask" as const,
      })),
  ]
})

const KEYLESS = "Full access can be chosen only in a window of Vector."

export const REFUSED =
  "This conversation was set to Manual in another window. Change the mode there, or start a new conversation."

export class RefusedError extends Schema.TaggedErrorClass<RefusedError>()("Manual.RefusedError", {
  message: Schema.String,
}) {}

/** The conversation a session works for: the topmost above it, or itself where one of Vector's own runs is above. */
const conversation = (
  sessions: Pick<Session.Interface, "get">,
  sessionID: SessionID,
  below: readonly SessionID[] = [],
): ReturnType<Session.Interface["get"]> =>
  Effect.gen(function* () {
    const session = yield* sessions.get(sessionID)
    const parentID = session.parentID
    if (!parentID || session.internal !== undefined || below.includes(parentID)) return session
    const above = yield* conversation(sessions, parentID, [...below, sessionID]).pipe(
      Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)),
    )
    return above && above.internal === undefined ? above : session
  })

/** Whether an agent has answered in a conversation. What a plugin writes into a new one is no answer. */
const answered = Effect.fnUntraced(function* (db: Database.Interface["db"], sessionID: SessionID) {
  const message = yield* db
    .select({ id: MessageTable.id })
    .from(MessageTable)
    .where(and(eq(MessageTable.session_id, sessionID), sql`json_extract(${MessageTable.data}, '$.role') = 'assistant'`))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  if (message) return true
  const step = yield* db
    .select({ id: SessionMessageTable.id })
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, sessionID), eq(SessionMessageTable.type, "assistant")))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return step !== undefined
})

/**
 * Sets the mode, for the window whose `key` this is, or starts a conversation in Manual where there is no window. In one
 * transaction, so nothing changes the mark in between.
 */
export const set = Effect.fn("Manual.set")(function* (
  input: {
    db: Database.Interface["db"]
    events: Pick<EventV2.Interface, "publish">
    sessions: Pick<Session.Interface, "get">
  },
  sessionID: SessionID,
  next: { mode: PermissionMode.Mode; key?: string },
) {
  if (next.key === undefined && next.mode !== "manual") return yield* new RefusedError({ message: KEYLESS })
  const by = next.key === undefined ? PermissionMode.STARTED : createHash("sha256").update(next.key).digest("hex")
  return yield* input.db
    .transaction(
      () =>
        Effect.gen(function* () {
          const session = yield* conversation(input.sessions, sessionID)
          const current = yield* SessionMode.stored(input.db, session.id)
          if (next.key === undefined) {
            // A helper or a run of Vector's own is no conversation that starts here.
            if (current || session.parentID || session.internal !== undefined) return session
            if (yield* answered(input.db, session.id)) return session
          }
          const taken = current !== undefined && current.by !== PermissionMode.STARTED
          if (taken && current.mode === "manual" && next.mode === "full" && current.by !== by)
            return yield* new RefusedError({ message: REFUSED })
          if (taken && current.mode === next.mode) return session
          const info = {
            ...session,
            metadata: { ...session.metadata, [PermissionMode.KEY]: { mode: next.mode, by } },
          }
          yield* input.events
            .publish(SessionV1.Event.Updated, { sessionID: session.id, info })
            .pipe(Effect.provideService(SessionMode.Setting, true))
          return info
        }),
      { behavior: "immediate" },
    )
    .pipe(Effect.catchTag("SqlError", Effect.die))
})
