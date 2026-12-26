import path from "path"
import { PublicShareRemovalError, publicShareWarning } from "@vectordevai/schema/public-share"
import { PublicSession } from "@vectordevai/schema/public-session"
import { PublicSessionShare } from "@vectordevai/core/public-session-share"
import { Config } from "@/config/config"
import { ShareNext } from "@/share/share-next"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Agent } from "@/agent/agent"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Command } from "@/command"
import { Permission } from "@/permission"
import { SessionShare } from "@/share/session"
import { Session } from "@/session/session"
import { SessionCompaction } from "@/session/compaction"
import { MessageV2 } from "@/session/message-v2"
import { SessionLive } from "@/session/live"
import { V2Transcript } from "@/session/v2-transcript"
import { NotFoundError } from "@/storage/storage"
import { PlanMessage } from "@/session/plan-message"
import { PlanSummary } from "@/session/plan-summary"
import { SessionPrompt } from "@/session/prompt"
import { Image } from "@/image/image"
import { SessionRevert } from "@/session/revert"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { SessionSummary } from "@/session/summary"
import { SessionContextBreakdown } from "@/session/context-breakdown"
import { Todo } from "@/session/todo"
import { UnattendedShell } from "@/session/unattended-shell"
import { ModelV2 } from "@vectordevai/core/model"
import { ModelCatalog } from "@vectordevai/core/model-catalog"
import { scopeOf } from "@vectordevai/core/review/prompt"
import { ReviewSessionAdmission } from "@vectordevai/core/review/session-admission"
import { Provider } from "@/provider/provider"
import { ReviewRoutes } from "@/review/route"
import { storedZdr } from "@/review/session-admission"
import { ZdrState } from "@/zdr/state"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { FreeModelGuests } from "@vectordevai/core/free-model-guests"
import { freeModelMayTrain, FREE_MODEL_TRAINING_OWNER_ONLY } from "@vectordevai/core/free-model-choice"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { NamedError } from "@vectordevai/core/util/error"
import { Database } from "@vectordevai/core/database/database"
import { PartTable } from "@vectordevai/core/session/sql"
import { eq } from "drizzle-orm"
import { isDeepStrictEqual } from "node:util"
import { Cause, Deferred, Effect, Option, Schema, Scope } from "effect"
import * as Stream from "effect/Stream"
import { InstanceRef } from "@/effect/instance-ref"
import { InstanceState } from "@/effect/instance-state"
import { InstanceStore } from "@/project/instance-store"
import { GlobalLifecycle } from "@/server/global-lifecycle"
import { isRecord } from "@/util/record"
import { HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import { HttpApiBuilder, HttpApiError, HttpApiSchema } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import {
  CommandPayload,
  DiffQuery,
  ForkPayload,
  InitPayload,
  ListQuery,
  MessagesQuery,
  ModePayload,
  PermissionResponsePayload,
  PromptPayload,
  RevertChangedQuery,
  RevertPayload,
  ShellPayload,
  SummarizePayload,
  UnrevertPayload,
  UpdatePayload,
} from "../groups/session"
import { ConflictError, InvalidRequestError, PermissionNotFoundError, notFound } from "../errors"
import { markInstanceForDisposal } from "../lifecycle"
import * as SessionError from "./session-errors"
import { RequestPrincipal } from "@vectordevai/protocol/middleware/authorization"
import { ForbiddenError } from "@vectordevai/protocol/errors"
import { isHelperName } from "@vectordevai/core/session/helper"
import { RequestOwner } from "@vectordevai/server/request-owner"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { Manual } from "@/session/manual"
import { SessionAudienceHttp } from "@vectordevai/server/session-audience"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { allowsSessionID, allowsSessionLocation } from "./session-access"

// The classic engine does not hold the work a launched agent or an automation did, so it refuses what needs that work.
const V2_FOLLOW_UP =
  "A launched agent or an automation wrote this chat, and Vector cannot continue it with its history yet. Start a new chat and say what to do next, or run the agent again."
const V2_FORK =
  "This part of the chat holds a launched agent's or an automation's work, which cannot be copied to a new chat. Start a new chat instead."
const V2_UNDO =
  "Undo does not cover a launched agent's or an automation's work, so nothing was changed. Discard the agent's changes, or undo them with Git."
const V2_DELETE =
  "A launched agent's or an automation's work cannot be deleted from a chat, so nothing was changed. Delete the whole chat instead."

// The session of an agent in a workspace of its own says which folder that is a copy of (parallelSessionCreateRequest).
const decodeCopy = Schema.decodeUnknownOption(
  Schema.Struct({
    vector: Schema.Struct({
      kind: Schema.Literal("parallel-agent"),
      sourcePath: Schema.String,
      openedPath: Schema.optional(Schema.String),
    }),
  }),
)

const tryParseJson = (text: string) =>
  Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: () => new HttpApiError.BadRequest({}),
  })

export const sessionHandlers = HttpApiBuilder.group(InstanceHttpApi, "session", (handlers) =>
  Effect.gen(function* () {
    const session = yield* Session.Service
    const shareSvc = yield* SessionShare.Service
    const publicSharing = yield* PublicSessionShare.Service
    const config = yield* Config.Service
    const database = yield* Database.Service
    const promptSvc = yield* SessionPrompt.Service
    const revertSvc = yield* SessionRevert.Service
    const compactSvc = yield* SessionCompaction.Service
    const runState = yield* SessionRunState.Service
    const agentSvc = yield* Agent.Service
    const permissionSvc = yield* Permission.Service
    const statusSvc = yield* SessionStatus.Service
    const todoSvc = yield* Todo.Service
    const breakdown = yield* SessionContextBreakdown.Service
    const summary = yield* SessionSummary.Service
    const events = yield* EventV2Bridge.Service
    const provider = yield* Provider.Service
    const guests = yield* FreeModelGuests.Service
    const scope = yield* Scope.Scope

    const list = Effect.fn("SessionHttpApi.list")(function* (ctx: { query: typeof ListQuery.Type }) {
      const directory = ctx.query.directory ? yield* InstanceState.directory : undefined
      const sessions = yield* session
        .list({
          directory: ctx.query.scope === "project" ? undefined : directory,
          scope: ctx.query.scope,
          path: ctx.query.path,
          roots: ctx.query.roots,
          internal: ctx.query.internal,
          archived: ctx.query.archived,
          start: ctx.query.start,
          search: ctx.query.search,
          limit: ctx.query.limit,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logError("session.list failed; returning an empty session list", {
              cause: Cause.pretty(cause),
              query: ctx.query,
            }).pipe(Effect.as([])),
          ),
        )
      const principal = yield* RequestPrincipal
      return yield* Effect.filter(sessions, (item) => allowsSessionLocation(principal, item))
    })

    const status = Effect.fn("SessionHttpApi.status")(function* () {
      const principal = yield* RequestPrincipal
      const statuses = yield* statusSvc.list()
      const allowed = yield* Effect.filter(statuses, ([sessionID]) => allowsSessionID(session, principal, sessionID))
      return Object.fromEntries(allowed)
    })

    const requireSession = Effect.fn("SessionHttpApi.requireSession")(function* (sessionID: SessionID) {
      yield* SessionAudienceHttp.assertSession(sessionID, yield* RequestOwner.owner)
      return yield* SessionError.mapStorageNotFound(session.get(sessionID))
    })

    // A session's own rules come last and win, so an allow or ask from a guest would let its session skip the
    // owner's approval for an outside directory, a guarded file or an unsandboxed shell. A guest may only take
    // tools away; switching one on, as rules or as a prompt's tools, stays with the owner.
    const requireOwnerToAllow = Effect.fn("SessionHttpApi.requireOwnerToAllow")(function* (input: {
      readonly permission?: readonly PermissionV1.Rule[]
      readonly tools?: Readonly<Record<string, boolean>>
    }) {
      if (yield* RequestOwner.owner) return
      if (!input.permission?.some((rule) => rule.action !== "deny") && !Object.values(input.tools ?? {}).includes(true))
        return
      return yield* new ForbiddenError({ message: "Only the server owner can allow tools in a session" })
    })

    // A prompt, command or shell command refused before anything was saved answers with why (SessionPrompt.Refusal),
    // and one zero data retention refused it for (ZdrState.Refused) with kind "ZeroDataRetention", so the app can offer
    // a model it allows; an image the engine could not read stays a plain bad request.
    const refused = (error: unknown) => {
      if (error instanceof ZdrState.Refused)
        return new InvalidRequestError({ message: error.message, kind: "ZeroDataRetention", field: "model" })
      return NamedError.Unknown.isInstance(error)
        ? new InvalidRequestError({ message: error.data.message })
        : new HttpApiError.BadRequest({})
    }

    // A session the V2 engine began, such as a launched agent's, has its history where the classic engine does not look, so
    // the classic engine would answer a message there as if it were the first.
    const requireClassicHistory = Effect.fn("SessionHttpApi.requireClassicHistory")(function* (sessionID: SessionID) {
      if (yield* V2Transcript.began(sessionID)) return yield* new InvalidRequestError({ message: V2_FOLLOW_UP })
    })

    const get = Effect.fn("SessionHttpApi.get")(function* (ctx: { params: { sessionID: SessionID } }) {
      return yield* requireSession(ctx.params.sessionID)
    })

    const children = Effect.fn("SessionHttpApi.children")(function* (ctx: { params: { sessionID: SessionID } }) {
      yield* requireSession(ctx.params.sessionID)
      const principal = yield* RequestPrincipal
      return yield* Effect.filter(yield* session.children(ctx.params.sessionID), (item) =>
        allowsSessionLocation(principal, item),
      )
    })

    const todo = Effect.fn("SessionHttpApi.todo")(function* (ctx: { params: { sessionID: SessionID } }) {
      yield* requireSession(ctx.params.sessionID)
      return yield* todoSvc.get(ctx.params.sessionID)
    })

    const context = Effect.fn("SessionHttpApi.context")(function* (ctx: { params: { sessionID: SessionID } }) {
      const info = yield* breakdown.get(yield* requireSession(ctx.params.sessionID))
      return (yield* RequestOwner.owner) ? info : SessionContextBreakdown.forGuest(info)
    })

    const diff = Effect.fn("SessionHttpApi.diff")(function* (ctx: {
      params: { sessionID: SessionID }
      query: typeof DiffQuery.Type
    }) {
      // The diff endpoint declares no not-found error, so only the privacy gate runs before the summary read.
      yield* SessionAudienceHttp.assertSession(ctx.params.sessionID, yield* RequestOwner.owner)
      return yield* summary.diff({ sessionID: ctx.params.sessionID, messageID: ctx.query.messageID })
    })

    const messages = Effect.fn("SessionHttpApi.messages")(function* (ctx: {
      params: { sessionID: SessionID }
      query: typeof MessagesQuery.Type
    }) {
      if (ctx.query.before && ctx.query.limit === undefined) return yield* new HttpApiError.BadRequest({})
      if (ctx.query.before) {
        const before = ctx.query.before
        yield* Effect.try({
          try: () => MessageV2.cursor.decode(before),
          catch: () => new HttpApiError.BadRequest({}),
        })
      }
      const info = yield* requireSession(ctx.params.sessionID)
      if (ctx.query.limit === undefined || ctx.query.limit === 0) {
        const classic = yield* SessionError.mapStorageNotFound(session.messages({ sessionID: ctx.params.sessionID }))
        return SessionLive.read(yield* V2Transcript.all(info, classic))
      }

      const page = yield* SessionError.mapStorageNotFound(
        V2Transcript.page({
          session: info,
          limit: ctx.query.limit,
          before: ctx.query.before,
        }),
      )
      const items = SessionLive.read(page.items)
      if (!page.cursor) return items

      const request = yield* HttpServerRequest.HttpServerRequest
      // toURL() honors the Host + x-forwarded-proto headers, so the Link
      // header echoes the real origin instead of a hard-coded localhost.
      const url = Option.getOrElse(HttpServerRequest.toURL(request), () => new URL(request.url, "http://localhost"))
      url.searchParams.set("limit", ctx.query.limit.toString())
      url.searchParams.set("before", page.cursor)
      return HttpServerResponse.jsonUnsafe(items, {
        headers: {
          "Access-Control-Expose-Headers": "Link, X-Next-Cursor",
          Link: `<${url.toString()}>; rel="next"`,
          "X-Next-Cursor": page.cursor,
        },
      })
    })

    const message = Effect.fn("SessionHttpApi.message")(function* (ctx: {
      params: { sessionID: SessionID; messageID: MessageID }
    }) {
      const info = yield* requireSession(ctx.params.sessionID)
      const found = yield* SessionError.mapStorageNotFound(
        MessageV2.get({ sessionID: ctx.params.sessionID, messageID: ctx.params.messageID }).pipe(
          Effect.catchIf(NotFoundError.isInstance, (error) =>
            V2Transcript.get(info, ctx.params.messageID).pipe(
              Effect.flatMap((found) => (found ? Effect.succeed(found) : Effect.fail(error))),
            ),
          ),
        ),
      )
      return SessionLive.read([found])[0]
    })

    const create = Effect.fn("SessionHttpApi.create")(function* (ctx: { payload?: Session.CreateInput }) {
      yield* requireOwnerToAllow({ permission: ctx.payload?.permission })
      yield* requireGuestParent({ parentID: ctx.payload?.parentID, internal: ctx.payload?.internal })
      // Every list leaves out a session whose `internal` is set, so a session may hide only under a helper's name.
      const internal = ctx.payload?.internal
      if (internal !== undefined && !isHelperName(internal))
        return yield* new InvalidRequestError({
          message: "internal must name one of Vector's helpers",
          field: "internal",
        })
      const owner = yield* RequestOwner.owner
      // Only the owner makes a session whose commands run only in the offline sandbox, with the one accepted value.
      const marked = UnattendedShell.admission(ctx.payload?.metadata, owner)
      if (marked === "owner") return yield* new ForbiddenError({ message: UnattendedShell.OWNER_ONLY })
      if (marked === "invalid")
        return yield* new InvalidRequestError({ message: UnattendedShell.INVALID, field: "metadata" })
      if (ctx.payload?.parentID) yield* SessionAudienceHttp.admit(ctx.payload.parentID, owner)
      // Only the message box sets the mode, through its own route: a session made with one could loosen its parent's.
      const { [PermissionMode.KEY]: _, ...metadata } = ctx.payload?.metadata ?? {}
      const created = yield* shareSvc
        .create(ctx.payload?.metadata ? { ...ctx.payload, metadata } : ctx.payload, owner ? "owner" : "guest")
        .pipe(
          Effect.catchDefect((error) =>
            error instanceof SessionAudience.Denied
              ? Effect.fail(new ForbiddenError({ message: error.message }))
              : Effect.die(error),
          ),
        )
      yield* SessionAudienceHttp.admit(created.id, owner)
      if (owner) yield* inheritTrust(metadata)
      if (owner && promptSvc.recordScreenedRecallJob && (yield* RequestOwner.authenticated))
        yield* promptSvc.recordScreenedRecallJob(created)
      return created
    })

    // An agent's workspace is a new copy of the repository it works on. While its settings are the ones the owner
    // approved there, the copy has that approval too, as an isolated task checkout does, or the agent would work
    // without the repository's rules. The copy is open already, so it loads them once nothing runs there.
    const inheritTrust = Effect.fn("SessionHttpApi.inheritTrust")(function* (metadata: Record<string, unknown>) {
      const copied = Option.getOrUndefined(decodeCopy(metadata))?.vector
      const ctx = yield* InstanceState.context
      if (!copied || path.resolve(copied.sourcePath) === ctx.directory) return
      const store = yield* InstanceStore.Service
      const inherits = (source: string) =>
        store.load({ directory: source }).pipe(
          Effect.flatMap((origin) =>
            config
              .inheritTrust(ctx.worktree === "/" ? ctx.directory : ctx.worktree)
              .pipe(Effect.provideService(InstanceRef, origin)),
          ),
          // A repository that cannot be opened any more leaves its copy without the approval.
          Effect.catchCause((cause) =>
            Effect.logWarning("could not take over the approval of the copied repository", { cause }).pipe(
              Effect.as(false),
            ),
          ),
        )
      // One approval stands for the whole repository, given in the folder that was open or at its top: each reads its own
      // settings files, so only the one it was given in knows which files it is for.
      const inherited =
        (copied.openedPath !== undefined && (yield* inherits(copied.openedPath))) ||
        (yield* inherits(copied.sourcePath))
      if (!inherited) return
      yield* GlobalLifecycle.reloadOutdatedLocations()
      yield* markInstanceForDisposal(ctx, { idle: true })
    })

    // A guest's session may hang only under a session the guest may open. A helper session is left out of every
    // list, so a guest's helper needs such a parent: its spend then shows in a session the owner sees.
    const requireGuestParent = Effect.fn("SessionHttpApi.requireGuestParent")(function* (input: {
      readonly parentID?: SessionID
      readonly internal?: string
    }) {
      const principal = yield* RequestPrincipal
      if (yield* RequestOwner.owner) return
      if (input.parentID === undefined && input.internal === undefined) return
      if (input.parentID === undefined)
        return yield* new ForbiddenError({ message: "A guest's helper session must belong to one of its sessions" })
      if (yield* allowsSessionID(session, principal, input.parentID)) return
      return yield* new ForbiddenError({ message: "The parent session is outside the guest's workspace" })
    })

    const createRaw = Effect.fn("SessionHttpApi.createRaw")(function* (ctx: {
      request: HttpServerRequest.HttpServerRequest
    }) {
      const body = yield* Effect.orDie(ctx.request.text)
      if (body.trim().length === 0) return yield* create({})

      const json = yield* tryParseJson(body)
      const decoded = yield* Schema.decodeUnknownEffect(Session.CreateInput)(json).pipe(
        Effect.mapError(() => new HttpApiError.BadRequest({})),
      )
      const payload = decoded
        ? {
            ...decoded,
            permission: decoded.permission ? [...decoded.permission] : undefined,
          }
        : decoded
      return yield* create({ payload })
    })

    const remove = Effect.fn("SessionHttpApi.remove")(function* (ctx: {
      params: { sessionID: SessionID }
      query: { acknowledgePublicShares?: boolean }
    }) {
      yield* requireSession(ctx.params.sessionID)
      const sharing = yield* ShareNext.Service
      const links = yield* sharing.publicLinks(ctx.params.sessionID)
      yield* session.remove(ctx.params.sessionID, ctx.query).pipe(
        Effect.catchTag("NotFoundError", (error) => Effect.fail(notFound(error.message))),
        Effect.catchTag("SessionBusyError", (error) => SessionError.mapBusy(Effect.fail(error))),
      )
      if (links.length) return { deleted: true as const, warnings: [publicShareWarning(links).message], links }
      return true
    })

    const update = Effect.fn("SessionHttpApi.update")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof UpdatePayload.Type
    }) {
      const current = yield* requireSession(ctx.params.sessionID)
      yield* requireOwnerToAllow({ permission: ctx.payload.permission })
      // The unattended marks are set at creation only. Before anything else changes, so a refused update changes nothing.
      if (ctx.payload.metadata !== undefined && UnattendedShell.changes(current.metadata, ctx.payload.metadata))
        return yield* new ForbiddenError({ message: UnattendedShell.FIXED })
      if (ctx.payload.title !== undefined) {
        yield* session.setTitle({ sessionID: ctx.params.sessionID, title: ctx.payload.title })
        // A title that comes alone is a person's. One that is the name of the agent the session was made for would give
        // way to the first message, so the mark lets go of it.
        const mark = current.metadata?.vector
        if (ctx.payload.metadata === undefined && isRecord(mark) && mark.kind === "agent-launch" && "name" in mark) {
          const { name: _, ...rest } = mark
          yield* SubagentLifecycle.setPublicMetadata(session, ctx.params.sessionID, {
            ...current.metadata,
            vector: rest,
          }).pipe(Effect.catchTag("NotFoundError", (error) => Effect.fail(notFound(error.message))))
        }
      }
      if (ctx.payload.metadata !== undefined) {
        yield* SubagentLifecycle.setPublicMetadata(session, ctx.params.sessionID, ctx.payload.metadata).pipe(
          Effect.catchTag("NotFoundError", (error) => Effect.fail(notFound(error.message))),
        )
      }
      if (ctx.payload.permission !== undefined) {
        yield* session.setPermission({
          sessionID: ctx.params.sessionID,
          permission: Permission.merge(current.permission ?? [], ctx.payload.permission),
        })
      }
      if (ctx.payload.time?.archived !== undefined) {
        yield* session.setArchived({ sessionID: ctx.params.sessionID, time: ctx.payload.time.archived })
      }
      return yield* requireSession(ctx.params.sessionID)
    })

    const fork = Effect.fn("SessionHttpApi.fork")(function* (ctx: {
      params: { sessionID: SessionID }
      payload?: typeof ForkPayload.Type
    }) {
      const until = ctx.payload?.messageID
      const source = yield* requireSession(ctx.params.sessionID)
      const missing = until
        ? (yield* V2Transcript.around(source, until)).some((place) => place < 0)
        : (yield* V2Transcript.ids(source)).length > 0
      if (missing) return yield* new InvalidRequestError({ message: V2_FORK })
      const forked = yield* SessionError.mapStorageNotFound(
        session.fork({
          sessionID: ctx.params.sessionID,
          messageID: until,
        }),
      )
      // A fork copies the history, a guest's messages included, so it keeps the source's guest mark (FreeModelGuests).
      if (yield* guests.marked(ctx.params.sessionID)) yield* guests.mark(forked.id)
      yield* SessionAudienceHttp.admit(forked.id, yield* RequestOwner.owner)
      yield* breakdown.copy({ from: ctx.params.sessionID, to: forked.id })
      return forked
    })

    const forkRaw = Effect.fn("SessionHttpApi.forkRaw")(function* (ctx: {
      params: { sessionID: SessionID }
      request: HttpServerRequest.HttpServerRequest
    }) {
      const body = yield* Effect.orDie(ctx.request.text)
      if (body.trim().length === 0) return yield* fork({ params: ctx.params })

      const json = yield* tryParseJson(body)
      const payload = yield* Schema.decodeUnknownEffect(ForkPayload)(json).pipe(
        Effect.mapError(() => new HttpApiError.BadRequest({})),
      )
      return yield* fork({ params: ctx.params, payload })
    })

    const abort = Effect.fn("SessionHttpApi.abort")(function* (ctx: { params: { sessionID: SessionID } }) {
      yield* promptSvc.cancel(ctx.params.sessionID)
      return true
    })

    const mode = Effect.fn("SessionHttpApi.mode")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof ModePayload.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      if (!(yield* RequestOwner.owner))
        return yield* new ForbiddenError({ message: "Only the server owner can set a conversation's mode." })
      return yield* Manual.set({ db: database.db, events, sessions: session }, ctx.params.sessionID, ctx.payload).pipe(
        Effect.catchTags({
          NotFoundError: (error) => Effect.fail(notFound(error.message)),
          "Manual.RefusedError": (error) => Effect.fail(new ForbiddenError({ message: error.message })),
        }),
      )
    })

    const init = Effect.fn("SessionHttpApi.init")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof InitPayload.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      yield* promptSvc
        .command({
          sessionID: ctx.params.sessionID,
          messageID: ctx.payload.messageID,
          model: `${ctx.payload.providerID}/${ctx.payload.modelID}`,
          command: Command.Default.INIT,
          arguments: "",
        })
        .pipe(Effect.mapError(refused))
      return true
    })

    const share = Effect.fn("SessionHttpApi.share")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: PublicSession.Publish
    }) {
      const info = yield* requireSession(ctx.params.sessionID)
      // A share link stores the conversation on Vector's servers, so none is made while zero data retention is on or
      // for a conversation that has sent under it.
      if (ReviewRoutes.held(info.id) || ZdrState.sticky(info.metadata)) {
        PublicSessionShare.refusedShare(info.id)
        return yield* new InvalidRequestError({ message: ZdrCopy.SHARE, kind: "SharingUnavailable" })
      }
      if (!ShareNext.enabled((yield* config.get()).share)) {
        return yield* new InvalidRequestError({ message: ShareNext.disabledReason(), kind: "SharingUnavailable" })
      }
      return yield* shareSvc.share(ctx.params.sessionID, ctx.payload)
    })

    // Sending a share's updates stores the conversation on Vector's servers too.
    const shareFlush = Effect.fn("SessionHttpApi.shareFlush")(function* (ctx: { params: { sessionID: SessionID } }) {
      const info = yield* session.get(ctx.params.sessionID).pipe(Effect.option)
      if (ReviewRoutes.held(ctx.params.sessionID) || (Option.isSome(info) && ZdrState.sticky(info.value.metadata))) {
        PublicSessionShare.refusedShare(ctx.params.sessionID)
        return yield* new PublicSession.Error({ code: "INVALID", message: ZdrCopy.SHARE })
      }
      return yield* publicSharing.flush(ctx.params.sessionID)
    })

    const shareAutomatic = Effect.fn("SessionHttpApi.shareAutomatic")(function* (ctx: {
      params: { sessionID: SessionID }
    }) {
      yield* requireSession(ctx.params.sessionID)
      return yield* publicSharing.automatic()
    })

    const shareAutomaticStop = Effect.fn("SessionHttpApi.shareAutomaticStop")(function* (ctx: {
      params: { sessionID: SessionID }
    }) {
      yield* requireSession(ctx.params.sessionID)
      return yield* publicSharing.stopAutomatic()
    })

    const unshare = Effect.fn("SessionHttpApi.unshare")(function* (ctx: { params: { sessionID: SessionID } }) {
      yield* requireSession(ctx.params.sessionID)
      yield* shareSvc
        .unshare(ctx.params.sessionID)
        .pipe(
          Effect.mapError((error) =>
            error instanceof PublicShareRemovalError || error instanceof PublicSession.Error
              ? error
              : new HttpApiError.InternalServerError({}),
          ),
        )
      return yield* requireSession(ctx.params.sessionID)
    })

    const summarize = Effect.fn("SessionHttpApi.summarize")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof SummarizePayload.Type
    }) {
      const info = yield* requireSession(ctx.params.sessionID)
      yield* requireClassicHistory(ctx.params.sessionID)
      yield* revertSvc.cleanup(info)
      // Compaction sends the whole history to the model it names, so a guest may not name one that may train: the
      // owner's acceptance is not the guest's. The request itself would be refused where it is sent (FreeModelGuests);
      // this refuses it before a compaction is recorded.
      if (!(yield* RequestOwner.owner)) {
        const chosen = yield* provider
          .getModel(ctx.payload.providerID, ctx.payload.modelID)
          .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
        if (chosen && freeModelMayTrain(chosen)) {
          yield* events.publish(Session.Event.Error, {
            sessionID: ctx.params.sessionID,
            error: new NamedError.Unknown({ message: FREE_MODEL_TRAINING_OWNER_ONLY }).toObject(),
          })
          return yield* new HttpApiError.BadRequest({})
        }
      }
      const messages = yield* SessionError.mapStorageNotFound(session.messages({ sessionID: ctx.params.sessionID }))
      const defaultAgent = yield* agentSvc.defaultAgent()
      const currentAgent = messages.findLast((message) => message.info.role === "user")?.info.agent ?? defaultAgent

      yield* compactSvc.create({
        sessionID: ctx.params.sessionID,
        agent: currentAgent,
        model: {
          providerID: ctx.payload.providerID,
          modelID: ctx.payload.modelID,
        },
        auto: ctx.payload.auto ?? false,
      })
      yield* promptSvc.loop({ sessionID: ctx.params.sessionID })
      return true
    })

    // The owner's files are theirs to attach from anywhere. A guest's go through the workspace boundary and read
    // permission, which only the owner can approve, and a guest's budget can only tighten the owner's run limits. Only
    // the owner changes or approves a plan. A
    // guest never accepted the free-model training notice, so the owner's acceptance does not carry a guest's prompt to
    // a model that may train. Where research searches is the owner's choice too.
    const promptOptions = Effect.gen(function* () {
      const screenedRecallOwner = yield* RequestOwner.authenticated
      return (yield* RequestOwner.owner)
        ? { userFile: () => true, planOwner: true, screenedRecallOwner }
        : { tightenBudget: true, refuseTrainingFreeModels: true, dropResearchOptions: true, screenedRecallOwner }
    })

    // An isolated task, or a descendant of a retired one, is refused here with a client error before anything is
    // stored, instead of failing inside the run. So is a message whose ID sorts before the last answer.
    const admitted = (sessionID: SessionID, messageID: MessageID | undefined) =>
      promptSvc.admit(sessionID).pipe(
        Effect.mapError(() => new HttpApiError.BadRequest({})),
        Effect.andThen(SessionPrompt.requireNewest(session, sessionID, messageID).pipe(Effect.mapError(refused))),
      )

    const recordReviewHold = (sessionID: SessionID) =>
      database.db
        .transaction(
          () =>
            Effect.gen(function* () {
              const { metadata } = yield* session.get(sessionID)
              if (metadata?.[ReviewSessionAdmission.ZDR_METADATA] === true) return
              yield* session.setMetadata({
                sessionID,
                metadata: { ...metadata, [ReviewSessionAdmission.ZDR_METADATA]: true },
              })
            }),
          { behavior: "immediate" },
        )
        .pipe(Effect.orDie)

    // VS-23d (SF-15): the desktop creates and prompts its review sessions over HTTP, so no Review.run holds them. The
    // prompt of a `vectorscope.*` session records a hold when the server's policy, the prompt's review scope, or a
    // prior prompt requires "zdr". It adopts a fresh hold using the user config's attestations alone, for the prompt's
    // agent and model. The transport and session runtime refuse an unattested route before anything is sent.
    const holdReview = Effect.fn("SessionHttpApi.holdReview")(function* (
      info: Session.Info,
      payload: typeof PromptPayload.Type,
    ) {
      if (!ReviewSessionAdmission.isReviewSession(info.internal)) return
      if (ReviewRoutes.zdr(info.id)) {
        yield* recordReviewHold(info.id)
        return
      }
      const server = ReviewRoutes.serverPolicy((yield* config.getGlobal()).review)
      const asked = payload.parts.some((part) => part.type === "text" && scopeOf(part.metadata)?.privacy === "zdr")
      if (server.privacy !== "zdr" && !asked && !(yield* storedZdr(database, info.id).pipe(Effect.orDie))) return
      yield* recordReviewHold(info.id)
      const model = payload.model
      // Where the catalog ships the provider, which an attestation of the provider ID covers, as model.ts reads it.
      // Without the catalog service it is unknown, so an attestation of the provider ID covers no host.
      const catalog = yield* Effect.serviceOption(ModelCatalog.Service)
      const catalogOrigins =
        model && Option.isSome(catalog)
          ? ReviewRoutes.shippedOrigins({
              catalog: yield* catalog.value.get(),
              configured: Object.hasOwn((yield* config.get()).provider ?? {}, model.providerID),
              providerID: model.providerID,
              modelID: model.modelID,
            })
          : undefined
      yield* ReviewRoutes.adopt(provider, {
        sessionID: info.id,
        policy: { privacy: "zdr", attested: server.attested },
        ...(payload.agent ? { agent: payload.agent } : {}),
        ...(model
          ? {
              subject: {
                providerID: model.providerID,
                modelID: model.modelID,
                ...(catalogOrigins ? { catalogOrigins } : {}),
              },
            }
          : {}),
      })
    })

    const prompt = Effect.fn("SessionHttpApi.prompt")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof PromptPayload.Type
    }) {
      const info = yield* requireSession(ctx.params.sessionID)
      yield* requireClassicHistory(ctx.params.sessionID)
      yield* requireOwnerToAllow({ tools: ctx.payload.tools })
      yield* admitted(ctx.params.sessionID, ctx.payload.messageID)
      yield* SessionAudienceHttp.admit(ctx.params.sessionID, yield* RequestOwner.owner)
      yield* holdReview(info, ctx.payload)
      const message = yield* promptSvc
        .prompt({ ...ctx.payload, sessionID: ctx.params.sessionID }, yield* promptOptions)
        .pipe(Effect.mapError(refused))
      return HttpServerResponse.stream(Stream.make(JSON.stringify(message)).pipe(Stream.encodeText), {
        contentType: "application/json",
      })
    })

    const promptAsync = Effect.fn("SessionHttpApi.promptAsync")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof PromptPayload.Type
    }) {
      const info = yield* requireSession(ctx.params.sessionID)
      yield* requireClassicHistory(ctx.params.sessionID)
      yield* requireOwnerToAllow({ tools: ctx.payload.tools })
      yield* admitted(ctx.params.sessionID, ctx.payload.messageID)
      yield* SessionAudienceHttp.admit(ctx.params.sessionID, yield* RequestOwner.owner)
      yield* holdReview(info, ctx.payload)
      // The reply waits until the prompt is past the checks that refuse one (SessionPrompt.Refusal), not for its parts,
      // whose reading may wait on a permission request. A refused prompt, such as one for an agent that does not exist,
      // fails this request, so the sender is not left waiting for a run that never starts.
      const acceptance = yield* Deferred.make<void, Image.Error | SessionPrompt.Refusal | ZdrState.Refused>()
      yield* promptSvc
        .prompt(
          { ...ctx.payload, sessionID: ctx.params.sessionID },
          { ...(yield* promptOptions), accepted: Deferred.succeed(acceptance, undefined) },
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              if (yield* Deferred.failCause(acceptance, cause)) return
              yield* Effect.logError("prompt_async failed", { sessionID: ctx.params.sessionID, cause })
              // The logs keep the stack; the session's error says only what went wrong.
              const error = Cause.squash(cause)
              const data = error instanceof NamedError ? error.toObject().data : undefined
              yield* events.publish(Session.Event.Error, {
                sessionID: ctx.params.sessionID,
                error: new NamedError.Unknown({
                  message:
                    isRecord(data) && typeof data.message === "string"
                      ? data.message
                      : error instanceof Error
                        ? error.message
                        : String(error),
                }).toObject(),
              })
            }),
          ),
          Effect.ensuring(Deferred.interrupt(acceptance)),
          Effect.forkIn(scope, { startImmediately: true }),
        )
      yield* Deferred.await(acceptance).pipe(Effect.mapError(refused))
      return HttpApiSchema.NoContent.make()
    })

    const resumeFreeModels = Effect.fn("SessionHttpApi.resumeFreeModels")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: { messageID: MessageID; modelID: ModelV2.ID }
    }) {
      yield* requireSession(ctx.params.sessionID)
      const owner = yield* RequestOwner.owner
      yield* promptSvc
        .admit(ctx.params.sessionID)
        .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message })))
      yield* SessionAudienceHttp.admit(ctx.params.sessionID, owner)
      yield* promptSvc
        .resumeFreeModels({ ...ctx.payload, sessionID: ctx.params.sessionID }, { refuseTrainingFreeModels: !owner })
        .pipe(
          Effect.catchTag("SessionBusyError", (error) => SessionError.mapBusy(Effect.fail(error))),
          Effect.catchTag("FreeModelsResumeError", (error) =>
            Effect.fail(new InvalidRequestError({ message: error.message })),
          ),
        )
      return true
    })

    const command = Effect.fn("SessionHttpApi.command")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof CommandPayload.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      yield* requireClassicHistory(ctx.params.sessionID)
      yield* admitted(ctx.params.sessionID, ctx.payload.messageID)
      yield* SessionAudienceHttp.admit(ctx.params.sessionID, yield* RequestOwner.owner)
      return yield* promptSvc.command({ ...ctx.payload, sessionID: ctx.params.sessionID }).pipe(
        Effect.mapError(refused),
        // A review the run cannot go on with (SessionPrompt.ReviewContextUnavailable), or a model call the route rules
        // refuse (ReviewRoutes.Refused), stops the run as a defect before anything is sent. This route answers 403 with
        // why, as the V2 session API does; any other defect is still a 500.
        Effect.catchDefect((error) =>
          error instanceof SessionPrompt.ReviewContextUnavailable || error instanceof ReviewRoutes.Refused
            ? Effect.fail(new ForbiddenError({ message: error.message }))
            : Effect.die(error),
        ),
      )
    })

    const shell = Effect.fn("SessionHttpApi.shell")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof ShellPayload.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      // This route runs a command outside the shell tool, so outside the offline sandbox too.
      const unattended = yield* UnattendedShell.marked(session, ctx.params.sessionID).pipe(
        Effect.catchTag("UnattendedShell.LineageError", (error) =>
          Effect.fail(new ForbiddenError({ message: error.message })),
        ),
      )
      if (unattended) return yield* new ForbiddenError({ message: UnattendedShell.USER_SHELL })
      yield* admitted(ctx.params.sessionID, ctx.payload.messageID)
      yield* SessionAudienceHttp.admit(ctx.params.sessionID, yield* RequestOwner.owner)
      return yield* promptSvc.shell({ ...ctx.payload, sessionID: ctx.params.sessionID }).pipe(
        Effect.catchTag("SessionBusyError", (error) => SessionError.mapBusy(Effect.fail(error))),
        Effect.catchIf(NamedError.Unknown.isInstance, (error) => Effect.fail(refused(error))),
      )
    })

    const revert = Effect.fn("SessionHttpApi.revert")(function* (ctx: {
      params: { sessionID: SessionID }
      payload: typeof RevertPayload.Type
    }) {
      // Undo takes back the message and all that follow it.
      const kept = yield* V2Transcript.around(yield* requireSession(ctx.params.sessionID), ctx.payload.messageID)
      if (kept.some((place) => place >= 0)) return yield* new InvalidRequestError({ message: V2_UNDO })
      return yield* SessionError.mapRevert(revertSvc.revert({ sessionID: ctx.params.sessionID, ...ctx.payload }))
    })

    const revertChanged = Effect.fn("SessionHttpApi.revertChanged")(function* (ctx: {
      params: { sessionID: SessionID }
      query: typeof RevertChangedQuery.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      return yield* SessionError.mapRevert(
        revertSvc.changed({ sessionID: ctx.params.sessionID, messageID: ctx.query.messageID }),
      )
    })

    const unrevertRaw = Effect.fn("SessionHttpApi.unrevertRaw")(function* (ctx: {
      params: { sessionID: SessionID }
      request: HttpServerRequest.HttpServerRequest
    }) {
      yield* requireSession(ctx.params.sessionID)
      const body = yield* Effect.orDie(ctx.request.text)
      const payload = body.trim().length
        ? yield* Schema.decodeUnknownEffect(UnrevertPayload)(yield* tryParseJson(body)).pipe(
            Effect.mapError(() => new HttpApiError.BadRequest({})),
          )
        : {}
      return yield* SessionError.mapRevert(revertSvc.unrevert({ sessionID: ctx.params.sessionID, ...payload }))
    })

    const permissionRespond = Effect.fn("SessionHttpApi.permissionRespond")(function* (ctx: {
      params: { sessionID: SessionID; permissionID: PermissionV1.ID }
      payload: typeof PermissionResponsePayload.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      yield* permissionSvc.reply({ requestID: ctx.params.permissionID, reply: ctx.payload.response }).pipe(
        Effect.catchTag(
          "Permission.ConfirmationRequiredError",
          (error) => new ConflictError({ resource: error.requestID, message: error.message }),
        ),
        Effect.catchTag("Permission.NotFoundError", (error) =>
          Effect.fail(
            new PermissionNotFoundError({
              requestID: String(error.requestID),
              message: `Permission request not found: ${error.requestID}`,
            }),
          ),
        ),
      )
      return true
    })

    const storedParts = Effect.fnUntraced(function* (messageID: MessageID) {
      const rows = yield* database.db
        .select()
        .from(PartTable)
        .where(eq(PartTable.message_id, messageID))
        .all()
        .pipe(Effect.orDie)
      return rows.map(
        (row) => ({ ...row.data, id: row.id, sessionID: row.session_id, messageID: row.message_id }) as SessionV1.Part,
      )
    })

    const requireDeletable = Effect.fn("SessionHttpApi.requireDeletable")(function* (input: {
      sessionID: SessionID
      messageID: MessageID
    }) {
      const kept = yield* V2Transcript.ids(yield* requireSession(input.sessionID))
      if (kept.includes(input.messageID)) return yield* new InvalidRequestError({ message: V2_DELETE })
    })

    const deleteMessage = Effect.fn("SessionHttpApi.deleteMessage")(function* (ctx: {
      params: { sessionID: SessionID; messageID: MessageID }
    }) {
      yield* requireDeletable(ctx.params)
      yield* SessionError.mapBusy(runState.assertNotBusy(ctx.params.sessionID))
      const planned = yield* storedParts(ctx.params.messageID).pipe(
        Effect.map((parts) => parts.some(PlanMessage.bears)),
      )
      if (planned && !(yield* RequestOwner.owner)) return yield* new HttpApiError.BadRequest({})
      yield* session.removeMessage(ctx.params)
      if (planned) yield* PlanSummary.sync(session, ctx.params.sessionID)
      return true
    })

    const deletePart = Effect.fn("SessionHttpApi.deletePart")(function* (ctx: {
      params: { sessionID: SessionID; messageID: MessageID; partID: PartID }
    }) {
      yield* requireDeletable(ctx.params)
      // A run writes its parts whole again as it goes, so one removed meanwhile would come back or lose its result.
      yield* SessionError.mapBusy(runState.assertNotBusy(ctx.params.sessionID))
      const planned = yield* storedParts(ctx.params.messageID).pipe(
        Effect.map((parts) => parts.some(PlanMessage.bears)),
      )
      if (planned && !(yield* RequestOwner.owner)) return yield* new HttpApiError.BadRequest({})
      yield* session.removePart(ctx.params)
      if (planned) yield* PlanSummary.sync(session, ctx.params.sessionID)
      return true
    })

    const updatePart = Effect.fn("SessionHttpApi.updatePart")(function* (ctx: {
      params: { sessionID: SessionID; messageID: MessageID; partID: PartID }
      payload: typeof SessionV1.Part.Type
    }) {
      yield* requireSession(ctx.params.sessionID)
      const payload = ctx.payload as SessionV1.Part
      if (
        payload.id !== ctx.params.partID ||
        payload.messageID !== ctx.params.messageID ||
        payload.sessionID !== ctx.params.sessionID
      ) {
        return yield* new HttpApiError.BadRequest({})
      }
      // Step usage and its Codium flag are the engine's record (its processor writes through Session.updatePart, not
      // this route). The projector keeps a stored part's message and session, so a part is edited where it is stored,
      // and an edit never moves a step's figures between the own and Codium totals or certifies Codium tokens as own.
      const row = yield* database.db
        .select()
        .from(PartTable)
        .where(eq(PartTable.id, payload.id))
        .get()
        .pipe(Effect.orDie)
      if (row && (row.session_id !== payload.sessionID || row.message_id !== payload.messageID)) {
        return yield* new HttpApiError.BadRequest({})
      }
      const stored =
        row && ({ ...row.data, id: row.id, sessionID: row.session_id, messageID: row.message_id } as SessionV1.Part)
      if (!isDeepStrictEqual(stepUsage(stored), stepUsage(payload))) return yield* new HttpApiError.BadRequest({})
      // A plan, its approval and its progress change only through a prompt, which checks who sends it.
      if (!PlanMessage.editable({ stored, payload, message: yield* storedParts(ctx.params.messageID) }))
        return yield* new HttpApiError.BadRequest({})
      return yield* session.updatePart(payload)
    })

    return handlers
      .handle("list", list)
      .handle("status", status)
      .handle("get", get)
      .handle("children", children)
      .handle("todo", todo)
      .handle("context", context)
      .handle("diff", diff)
      .handle("messages", messages)
      .handle("message", message)
      .handleRaw("create", createRaw)
      .handle("remove", remove)
      .handle("update", update)
      .handleRaw("fork", forkRaw)
      .handle("abort", abort)
      .handle("mode", mode)
      .handle("init", init)
      .handle("share", share)
      .handle("sharePreview", (ctx) =>
        publicSharing.review({
          sessionID: ctx.params.sessionID,
          includeScreenshots: ctx.query.includeScreenshots === "true",
          untilMessageID: ctx.query.untilMessageID,
        }),
      )
      .handle("shareFlush", shareFlush)
      .handle("shareAutomatic", shareAutomatic)
      .handle("shareAutomaticStop", shareAutomaticStop)
      .handle("unshare", unshare)
      .handle("summarize", summarize)
      .handle("prompt", prompt)
      .handle("promptAsync", promptAsync)
      .handle("resumeFreeModels", resumeFreeModels)
      .handle("command", command)
      .handle("shell", shell)
      .handle("revert", revert)
      .handle("revertChanged", revertChanged)
      .handleRaw("unrevert", unrevertRaw)
      .handle("permissionRespond", permissionRespond)
      .handle("deleteMessage", deleteMessage)
      .handle("deletePart", deletePart)
      .handle("updatePart", updatePart)
  }),
)

// The figures a step-finish part adds to the session's own or Codium totals; any other part adds none.
function stepUsage(part: SessionV1.Part | undefined) {
  if (part?.type !== "step-finish") return undefined
  return { billing: part.billing, cost: part.cost, unpriced: part.unpriced === true, tokens: part.tokens }
}
