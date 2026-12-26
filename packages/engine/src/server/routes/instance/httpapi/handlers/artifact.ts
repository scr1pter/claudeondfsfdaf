import { InstanceState } from "@/effect/instance-state"
import { Git } from "@/git"
import { Session } from "@/session/session"
import type { SessionID } from "@/session/schema"
import { PrivateAccess } from "@/tool/private-access"
import { Database } from "@vectordevai/core/database/database"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Identifier } from "@vectordevai/core/id/id"
import { NonNegativeInt } from "@vectordevai/core/schema"
import { SessionArtifacts } from "@vectordevai/core/session/artifacts"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { SessionTable } from "@vectordevai/core/session/sql"
import { ForbiddenError } from "@vectordevai/protocol/errors"
import { RequestPrincipal } from "@vectordevai/protocol/middleware/authorization"
import type { Artifact } from "@vectordevai/schema/artifact"
import { RequestOwner } from "@vectordevai/server/request-owner"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { Effect, Option, Schema } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import path from "path"
import { InstanceHttpApi } from "../api"
import { notFound } from "../errors"
import type { ArtifactListQuery } from "../groups/artifact"
import { allowsSessionID } from "./session-access"
import { mapStorageNotFound } from "./session-errors"

const MAX_SESSIONS = 50
const MAX_ITEMS = 200

export const artifactHandlers = HttpApiBuilder.group(InstanceHttpApi, "artifact", (handlers) =>
  Effect.gen(function* () {
    const session = yield* Session.Service
    const database = yield* Database.Service
    const audience = yield* SessionAudience.Service
    const git = yield* Git.Service
    const fs = yield* FSUtil.Service

    const one = Effect.fnUntraced(function* (sessionID: SessionID) {
      if (!(yield* allowsSessionID(session, yield* RequestPrincipal, sessionID)))
        return yield* new ForbiddenError({ message: "This session is outside your authorized sessions" })
      const instance = yield* InstanceState.context
      const info = yield* mapStorageNotFound(session.get(sessionID))
      if (info.projectID !== instance.project.id || info.directory !== instance.directory)
        return yield* notFound(`Session not found in this directory: ${sessionID}`)
      return [{ id: info.id, title: info.title, updated: info.time.updated }]
    })

    // One more than the limit, which tells the caller that there are others. Artifact paths are relative to the
    // directory, so only its own sessions count.
    const recent = Effect.fnUntraced(function* () {
      if (!(yield* RequestOwner.owner))
        return yield* new ForbiddenError({ message: "Only the server owner can list a whole project's artifacts" })
      const instance = yield* InstanceState.context
      const principal = yield* RequestPrincipal
      const rows = yield* database.db
        .select({ id: SessionTable.id, title: SessionTable.title, updated: SessionTable.time_updated })
        .from(SessionTable)
        .where(
          and(
            eq(SessionTable.project_id, instance.project.id),
            eq(SessionTable.directory, instance.directory),
            isNull(SessionTable.parent_id),
            isNull(SessionTable.internal),
            isNull(SessionTable.time_archived),
          ),
        )
        .orderBy(desc(SessionTable.time_updated), desc(SessionTable.id))
        .limit(MAX_SESSIONS + 1)
        .all()
        .pipe(Effect.orDie)
      return yield* Effect.filter(rows, (row) => allowsSessionID(session, principal, row.id))
    })

    // The sessions and every helper below them, each with the session it is listed under, its pending undo, and the
    // message and call its parent last started it with (SubagentRecord): `started` is null once that message is gone,
    // `call` once that call is.
    const families = Effect.fnUntraced(function* (roots: readonly string[]) {
      const instance = yield* InstanceState.context
      const principal = yield* RequestPrincipal
      const rows = yield* database.db
        .all<Member>(
          sql`WITH RECURSIVE family(id, root) AS (
            SELECT value, value FROM json_each(${JSON.stringify(roots)})
            UNION SELECT session.id, family.root FROM family JOIN session ON session.parent_id = family.id
          ), launch(id, message, call) AS (
            SELECT session.id, json_extract(session.metadata, '$.subagent.parentMessageID'),
              json_extract(session.metadata, '$.subagent.callID')
            FROM family JOIN session ON session.id = family.id WHERE json_valid(session.metadata)
          )
          SELECT session.id AS id, family.root AS root, session.parent_id AS parent,
            launch.message AS launch, launch.call AS callID,
            (SELECT message.time_created FROM message
              WHERE message.id = launch.message AND message.session_id = session.parent_id) AS started,
            (SELECT part.id FROM part WHERE part.message_id = launch.message
              AND launch.call IN (part.id, CASE WHEN json_valid(part.data) THEN json_extract(part.data, '$.callID') END)
              LIMIT 1) AS call,
            CASE WHEN json_valid(session.revert) THEN json_extract(session.revert, '$.messageID') END AS messageID,
            (SELECT message.time_created FROM message WHERE message.id =
              CASE WHEN json_valid(session.revert) THEN json_extract(session.revert, '$.messageID') END) AS undoneAt,
            CASE WHEN json_valid(session.revert) THEN json_extract(session.revert, '$.partID') END AS partID
          FROM family JOIN session ON session.id = family.id LEFT JOIN launch ON launch.id = session.id
          WHERE session.project_id = ${instance.project.id}`,
        )
        .pipe(Effect.orDie)
      return yield* Effect.filter(rows, (row) => allowsSessionID(session, principal, row.id))
    })

    // The size without the content, under the rules /file/content reads by. A file that may not be read is left out,
    // name included; one that is gone stays, marked as missing.
    const inspect = Effect.fnUntraced(function* (item: Artifact.Info) {
      if (item.source.type !== "file") return Option.some(item)
      const instance = yield* InstanceState.context
      const source = item.source
      const file = path.resolve(instance.directory, source.path)
      const allowed = yield* PrivateAccess.make({
        guest: !(yield* RequestOwner.owner),
        audience,
        git,
        instance,
      })
        .read([file])
        .pipe(Effect.option)
      if (Option.isNone(allowed) || !FSUtil.contains(instance.directory, file)) return Option.none<Artifact.Info>()
      const real = yield* Effect.try({
        try: () => ({ root: FSUtil.realpath(instance.directory), file: FSUtil.realpath(file) }),
        catch: () => "unresolved" as const,
      }).pipe(Effect.option)
      if (Option.isNone(real) || !FSUtil.contains(real.value.root, real.value.file)) return Option.none<Artifact.Info>()
      const info = yield* fs.stat(real.value.file).pipe(Effect.option)
      if (Option.isNone(info) || info.value.type !== "File")
        return Option.some<Artifact.Info>({ ...item, source: { ...source, exists: false } })
      return Option.some<Artifact.Info>({
        ...item,
        source: { ...source, exists: true, size: NonNegativeInt.make(Number(info.value.size)) },
      })
    })

    const list = Effect.fn("ArtifactHttpApi.list")(function* (ctx: { query: typeof ArtifactListQuery.Type }) {
      const instance = yield* InstanceState.context
      const found = yield* ctx.query.sessionID ? one(ctx.query.sessionID) : recent()
      const roots = found.slice(0, MAX_SESSIONS)
      const members = yield* families(roots.map((item) => item.id))
      const parents = new Map(members.map((member) => [member.id, member]))
      // One session at a time, with a pause in between: SQLite reads on the main thread, and a busy project can hold a
      // gigabyte of parts.
      const rows = yield* Effect.forEach(members, (member) =>
        database.db.all(partsQuery(member.id)).pipe(
          Effect.orDie,
          Effect.map((parts) => parts.flatMap(toPartRow).filter((row) => !undone(row, member, parents))),
          Effect.tap(() => Effect.yieldNow),
        ),
      )
      const items = SessionArtifacts.collect(
        rows.flat().toSorted((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)),
        {
          root: instance.directory,
          parent: Object.fromEntries(
            members.flatMap((member) => (member.id === member.root ? [] : [[member.id, member.root]])),
          ),
        },
      ).toSorted((a, b) => b.updated - a.updated || (a.id < b.id ? 1 : -1))
      const kept = (yield* Effect.forEach(items.slice(0, MAX_ITEMS), inspect, { concurrency: 8 })).flatMap(
        Option.toArray,
      )
      const listed = new Set(kept.map((item) => item.sessionID))
      return {
        items: kept,
        sessions: roots.filter((item) => listed.has(item.id)),
        more: found.length > MAX_SESSIONS || items.length > MAX_ITEMS,
      }
    })

    return handlers.handle("list", list)
  }),
)

// Named fields only: a part can hold a whole file or a screenshot's bytes, and neither may leave the database. CASE
// keeps SQLite from reading into a row that is not JSON, which would fail the whole query. json_extract with several
// paths answers one JSON array, so booleans stay booleans.
function partsQuery(sessionID: string) {
  return sql`SELECT part.id AS id, part.message_id AS messageID, part.session_id AS sessionID,
      (SELECT message.time_created FROM message WHERE message.id = part.message_id) AS created,
      json_extract(part.data, '$.tool', '$.state.title', '$.state.time.end', '$.state.input.action',
        '$.state.metadata.filepath', '$.state.metadata.exists', '$.state.metadata.filediff.file',
        '$.state.metadata.url', '$.state.metadata.runID', '$.state.metadata.version',
        '$.state.metadata.refused') AS fields,
      CASE WHEN json_type(part.data, '$.state.metadata.files') = 'array' THEN (
        SELECT json_group_array(json_object(
          'type', json_extract(file.value, '$.type'),
          'filePath', json_extract(file.value, '$.filePath'),
          'movePath', json_extract(file.value, '$.movePath')))
        FROM json_each(part.data, '$.state.metadata.files') AS file
        WHERE file.type = 'object' AND file.key < ${MAX_ITEMS}
      ) END AS files,
      coalesce(json_array_length(part.data, '$.state.attachments'), 0) AS attachments
    FROM part
    WHERE part.session_id = ${sessionID}
      AND CASE WHEN json_valid(part.data) THEN json_extract(part.data, '$.type') = 'tool'
        AND json_extract(part.data, '$.tool') IN (SELECT value FROM json_each(${JSON.stringify(SessionArtifacts.TOOLS)}))
        AND json_extract(part.data, '$.state.status') = 'completed' ELSE 0 END`
}

const decodeRow = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    messageID: Schema.String,
    sessionID: Schema.String,
    created: Schema.NullOr(Schema.Number),
    fields: Schema.fromJsonString(
      Schema.Tuple([
        Schema.String,
        Schema.NullOr(Schema.String),
        NonNegativeInt,
        Schema.Unknown,
        Schema.Unknown,
        Schema.Unknown,
        Schema.Unknown,
        Schema.Unknown,
        Schema.Unknown,
        Schema.Unknown,
        Schema.Unknown,
      ]),
    ),
    files: Schema.NullOr(Schema.fromJsonString(Schema.Array(Schema.Unknown))),
    attachments: Schema.Number,
  }),
)

function toPartRow(value: unknown): (SessionArtifacts.PartRow & Place)[] {
  const row = Option.getOrUndefined(decodeRow(value))
  if (!row) return []
  const [tool, title, at, action, filepath, exists, file, url, runID, version, refused] = row.fields
  return [
    {
      id: row.id,
      messageID: row.messageID,
      sessionID: row.sessionID,
      created: row.created,
      tool,
      input: { action },
      metadata: { filepath, exists, filediff: { file }, url, runID, version, refused, files: row.files },
      title: title ?? "",
      at,
      image: row.attachments > 0,
    },
  ]
}

type Member = {
  id: SessionID
  root: string
  parent: string | null
  launch: string | null
  callID: string | null
  started: number | null
  call: string | null
  messageID: string | null
  undoneAt: number | null
  partID: string | null
}

/** A part, its message, and when that was stored: null once the message is gone. */
type Place = { readonly id: string; readonly messageID: string; readonly created: number | null }

// An undo hides its messages at once and deletes them at the next prompt (SessionRevert.cleanup). The same rule here:
// everything after the named message, and that message itself, from the named part on when there is one. What a helper
// did since its last start goes with the call that started it.
function undone(row: Place, member: Member, members: ReadonlyMap<string, Member>): boolean {
  const place = member.messageID ? to(row, member.messageID, member.undoneAt) : -1
  if (place > 0) return true
  if (place === 0 && (!member.partID || Identifier.compare(row.id, member.partID) >= 0)) return true
  const parent = member.parent && members.get(member.parent)
  if (!parent || !member.launch || to(row, member.launch, member.started) < 0) return false
  if (member.started === null || (member.callID && !member.call)) return true
  return undone({ id: member.call ?? "", messageID: member.launch, created: member.started }, parent, members)
}

/** Where a part's message stands to another one (MessageOrder.compare), by their ids alone once one of them is gone. */
function to(row: Place, id: string, created: number | null) {
  if (row.created === null || created === null) return Identifier.compare(row.messageID, id)
  return MessageOrder.compare({ id: row.messageID, time: { created: row.created } }, { id, time: { created } })
}
