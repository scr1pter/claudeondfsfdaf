export * as PublicSessionShare from "./public-session-share"

import { createHash, randomBytes } from "node:crypto"
import { and, eq, isNull, or, sql } from "drizzle-orm"
import { Context, DateTime, Effect, Fiber, Layer, Option, Schema, Scope, Semaphore } from "effect"
import { PublicSession } from "@vectordevai/schema/public-session"
import { Database } from "./database/database"
import { makeGlobalNode } from "./effect/app-node"
import { FreeModels } from "./free-models"
import { ReviewMemoryFence } from "./review/memory-fence"
import { ReviewSessionAdmission } from "./review/session-admission"
import { EventV2 } from "./event"
import { SessionEvent } from "./session/event"
import { SessionSchema } from "./session/schema"
import { SessionTable } from "./session/sql"
import { SessionAudience } from "./session/audience"
import { PublicSessionShareTable, PublicSessionConsentTable } from "./share/public.sql"
import { SessionArchive } from "./share/archive"
import { accountOwner, encodedBody, makeShareTransport, refusedShare, shareID } from "./share/transport"
import { ComputerScreenshots } from "./util/computer-screenshots"
import { ZdrCopy } from "./zdr/copy"

export { refusedShare, shareID }
export interface Interface extends SessionArchive.Interface {
  readonly publish: (
    input: SessionArchive.PublicSelection & PublicSession.Publish,
  ) => Effect.Effect<PublicSession.Info, PublicSession.Error>
  // The share dialog's review. Unlike `preview`, which local export also uses, it refuses an opted-in copy that is
  // too large to publish instead of returning every screenshot.
  readonly review: (input: SessionArchive.PublicSelection) => Effect.Effect<PublicSession.Archive, PublicSession.Error>
  readonly flush: (sessionID: SessionSchema.ID) => Effect.Effect<PublicSession.Info, PublicSession.Error>
  readonly unshare: (sessionID: SessionSchema.ID) => Effect.Effect<void, PublicSession.Error>
  readonly removeTree: (sessionID: SessionSchema.ID) => Effect.Effect<void, PublicSession.Error>
  readonly auto: (input: SessionArchive.Selection) => Effect.Effect<PublicSession.Info | undefined, PublicSession.Error>
  /** Whether the signed-in account agreed to `auto`. */
  readonly automatic: () => Effect.Effect<PublicSession.Automatic>
  /**
   * Takes that consent back. Copies that are public already stay until they are removed, and the automatic ones no
   * longer follow their conversations; an automatic copy that never went through is withdrawn.
   */
  readonly stopAutomatic: () => Effect.Effect<PublicSession.Automatic, PublicSession.Error>
  readonly read: (url: string) => Effect.Effect<PublicSession.Archive, PublicSession.Error>
}
export class Service extends Context.Service<Service, Interface>()("@vector/PublicSessionShare") {}
// The app counts 30 days by its own computer's clock: a little over the limit is the limit.
const CLOCK_DIFFERENCE_MS = 5 * 60_000
const unavailable = (error: unknown) =>
  error instanceof PublicSession.Error
    ? error
    : new PublicSession.Error({
        code: "UNAVAILABLE",
        message: "Vector could not update the public session. Try again; your local conversation is safe.",
      })

export const layerWith = (options?: { fetch?: typeof fetch }) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      const audience = SessionAudience.make({ db })
      const privateShare = () =>
        new PublicSession.Error({
          code: "INVALID",
          message: "Private conversations cannot be published or publicly exported.",
        })
      const archive = yield* SessionArchive.Service
      const zdrRefusal = (sessionID: string) => {
        refusedShare(sessionID)
        return new PublicSession.Error({ code: "INVALID", message: ZdrCopy.SHARE })
      }
      // The local export reads the history and its privacy flag in one read snapshot, with no write lock. A fence only
      // adds rows and comes before any private bytes, so a snapshot that does not show it holds none of them. Building,
      // encoding and scanning the public archive run after that snapshot is released: a live share captures about once
      // a second, and must neither hold back another engine's writes nor wait on them.
      const captureArchive = (input: SessionArchive.PublicSelection) =>
        Effect.gen(function* () {
          const local = yield* archive.export(input)
          if (local.privacy === "owner-only") return yield* privateShare()
          const snapshot = yield* Effect.try({
            try: () => SessionArchive.publicArchive(local, input),
            catch: unavailable,
          })
          const body = yield* Effect.try({ try: () => encodedBody(snapshot), catch: unavailable })
          if (yield* audience.containsPrivateText(body)) return yield* privateShare()
          return snapshot
        })
      const memory = ReviewMemoryFence.make(db)
      // A one-time copy goes out as it was reviewed and stored. The conversation may have grown since: what came later
      // is not read here, so it neither goes out nor makes a copy it is not part of too large to send.
      const reviewedCopy = (sessionID: SessionSchema.ID, copy: PublicSession.Archive | null) =>
        Effect.gen(function* () {
          if (!copy)
            return yield* new PublicSession.Error({
              code: "CONFLICT",
              message:
                "The reviewed copy is no longer stored. Unshare it, then review the conversation and share again.",
            })
          if (yield* audience.isPrivate(sessionID)) return yield* privateShare()
          if (yield* memory.requiresLease(sessionID).pipe(Effect.orElseSucceed(() => true)))
            return yield* privateShare()
          const body = yield* Effect.try({ try: () => encodedBody(copy), catch: unavailable })
          if (yield* audience.containsPrivateText(body)) return yield* privateShare()
          return copy
        })
      const credentials = yield* FreeModels.CredentialsService
      const events = yield* EventV2.Service
      const scope = yield* Scope.Scope
      const locks = new Map<string, Semaphore.Semaphore>()
      const pending = new Map<string, Fiber.Fiber<void>>()
      const dirty = new Set<SessionSchema.ID>()
      const touched = new Set<SessionSchema.ID>()
      const lock = (id: string) => {
        const prior = locks.get(id)
        if (prior) return prior
        const semaphore = Semaphore.makeUnsafe(1)
        locks.set(id, semaphore)
        return semaphore
      }
      const stored = (sessionID: SessionSchema.ID) =>
        db
          .select()
          .from(PublicSessionShareTable)
          .where(eq(PublicSessionShareTable.session_id, sessionID))
          .get()
          .pipe(Effect.orDie)
      const token = credentials
        .get("vector")
        .pipe(
          Effect.flatMap((value) =>
            Effect.try({ try: () => ({ token: value!, owner: accountOwner(value) }), catch: unavailable }),
          ),
        )
      const info = (row: typeof PublicSessionShareTable.$inferSelect): PublicSession.Info => ({
        id: row.id,
        url: `https://vectordev.ai/s/${row.id}`,
        expiresAt: row.expires_at,
        updatedAt: row.updated_at,
        revision: row.revision,
        updates: row.updates,
      })
      const changed = (sessionID: SessionSchema.ID, value: PublicSession.Info | null) =>
        events
          .publish(SessionEvent.ShareChanged, { sessionID, timestamp: DateTime.nowUnsafe(), share: value })
          .pipe(Effect.asVoid)
      const conflict = () =>
        new PublicSession.Error({
          code: "CONFLICT",
          message: "This share changed in another Vector process. Refresh before trying again.",
        })
      const same = (row: typeof PublicSessionShareTable.$inferSelect) =>
        and(
          eq(PublicSessionShareTable.session_id, row.session_id),
          eq(PublicSessionShareTable.id, row.id),
          eq(PublicSessionShareTable.owner, row.owner),
        )
      const refreshDirty = (row: typeof PublicSessionShareTable.$inferSelect) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              // A one-time copy never falls behind the conversation, whatever that holds by now.
              if (!row.updates) return
              // A remote write may have captured public history immediately before the family was fenced.
              // Its acknowledgement can commit without producing another public snapshot of this private session.
              if (yield* audience.isPrivate(SessionSchema.ID.make(row.session_id))) return
              const latest = yield* archive.preview({
                sessionID: SessionSchema.ID.make(row.session_id),
                engine: row.engine,
              })
              yield* db
                .update(PublicSessionShareTable)
                .set({
                  dirty:
                    row.updates && createHash("sha256").update(encodedBody(latest)).digest("hex") !== liveBaseline(row),
                })
                .where(
                  and(
                    same(row),
                    eq(PublicSessionShareTable.state, "active"),
                    eq(PublicSessionShareTable.revision, row.revision),
                  ),
                )
                .run()
                .pipe(Effect.orDie)
            }),
          )
          .pipe(Effect.mapError(unavailable))
      const persist = (row: typeof PublicSessionShareTable.$inferSelect, answer: PublicSession.Info, hash: string) => {
        return db
          .transaction(
            () =>
              Effect.gen(function* () {
                const current = yield* db
                  .select()
                  .from(PublicSessionShareTable)
                  .where(
                    and(
                      same(row),
                      eq(PublicSessionShareTable.state, row.state),
                      eq(PublicSessionShareTable.revision, row.revision),
                    ),
                  )
                  .get()
                  .pipe(Effect.orDie)
                if (!current) return yield* conflict()
                // Only the person's own consent makes a share follow the conversation, never the service's answer, and
                // they may have taken it back while the request was under way.
                const value = { ...answer, updates: current.updates && answer.updates }
                const updated = yield* db
                  .update(PublicSessionShareTable)
                  .set({
                    state: "active",
                    // A prune may have removed screenshots while the remote request was pending. Preserve only the
                    // current stored snapshot, never the copy captured before that request.
                    initial_archive:
                      current.state === "creating" && current.updates && hasScreenshots(current.initial_archive)
                        ? current.initial_archive
                        : null,
                    content_hash: hash,
                    expires_at: value.expiresAt,
                    updated_at: value.updatedAt,
                    revision: value.revision,
                    updates: value.updates,
                  })
                  .where(
                    and(
                      same(row),
                      eq(PublicSessionShareTable.state, row.state),
                      eq(PublicSessionShareTable.revision, row.revision),
                    ),
                  )
                  .returning()
                  .get()
                  .pipe(Effect.orDie)
                if (!updated) return yield* conflict()
                yield* changed(SessionSchema.ID.make(row.session_id), value)
                yield* refreshDirty(updated)
                return updated
              }),
            { behavior: "immediate" },
          )
          .pipe(Effect.mapError(unavailable))
      }
      const write = Effect.fn("PublicSessionShare.write")(function* (
        row: typeof PublicSessionShareTable.$inferSelect,
        auth: { token: string; owner: string },
      ) {
        if (row.owner !== auth.owner)
          return yield* new PublicSession.Error({
            code: "SIGN_IN_REQUIRED",
            message: "Sign in to the Vector account that owns this share.",
          })
        if (row.state === "deleting")
          return yield* new PublicSession.Error({
            code: "CONFLICT",
            message: "This share is being removed. Retry Unshare before publishing again.",
          })
        if (row.expires_at <= Date.now())
          return yield* new PublicSession.Error({
            code: "NOT_FOUND",
            message: "This public session has expired. Unshare it before creating a new link.",
          })
        if (row.state === "active" && !row.updates) return info(row)
        if (yield* zdrHeld(db, SessionSchema.ID.make(row.session_id))) return yield* zdrRefusal(row.session_id)
        // The network sends only these captured bytes, which a later fence cannot reach.
        const snapshot = row.updates
          ? yield* captureArchive({ sessionID: SessionSchema.ID.make(row.session_id), engine: row.engine })
          : yield* reviewedCopy(SessionSchema.ID.make(row.session_id), row.initial_archive)
        const hash = createHash("sha256").update(encodedBody(snapshot)).digest("hex")
        touched.add(SessionSchema.ID.make(row.session_id))
        if (row.state === "active" && liveBaseline(row) === hash) {
          yield* refreshDirty(row)
          return info(row)
        }
        const remote = makeShareTransport({ fetch: options?.fetch, token: async () => auth.token })
        const initial = row.initial_archive ?? snapshot
        const response = yield* Effect.tryPromise({
          try: () =>
            row.state === "creating"
              ? remote.create({
                  id: row.id,
                  secret: row.secret,
                  consent: { version: 1, public: true, updates: row.updates },
                  expiresAt: row.expires_at,
                  archive: initial,
                  includeScreenshots: hasScreenshots(initial),
                })
              : remote.update(row.id, { secret: row.secret, revision: row.revision, archive: snapshot }),
          catch: unavailable,
        })
        if (response.id !== row.id)
          return yield* new PublicSession.Error({
            code: "INVALID",
            message: "Vector returned a different share identity.",
          })
        const initialHash =
          row.state === "creating" ? createHash("sha256").update(encodedBody(initial)).digest("hex") : hash
        const saved = yield* persist(row, response, initialHash)
        const reviewedHash = createHash("sha256")
          .update(encodedBody(ComputerScreenshots.stripPublic(initial)))
          .digest("hex")
        if (row.state === "creating" && row.updates && reviewedHash !== hash) {
          const latest = yield* Effect.tryPromise({
            try: () => remote.update(row.id, { secret: row.secret, revision: response.revision, archive: snapshot }),
            catch: unavailable,
          })
          return info(yield* persist(saved, latest, hash))
        }
        return info(saved)
      })
      // Removes an attempt the service never confirmed, so its link was never shown. Removal leaves a tombstone, so
      // neither a copy whose acknowledgement was lost nor a delayed create stays public. As in Unshare, the removal
      // intent is stored before the request: a removal whose answer was lost must not leave a `creating` row that the
      // live-update queue keeps re-creating against the tombstone. A row already being removed (an interrupted
      // withdrawal or Unshare) resumes its removal. The guarded mark never withdraws a share another process confirmed
      // after this row was read, and that process's confirmation of a row already marked fails instead.
      const withdraw = Effect.fn("PublicSessionShare.withdraw")(function* (
        row: typeof PublicSessionShareTable.$inferSelect,
        auth: { token: string; owner: string },
      ) {
        const marked =
          row.state === "deleting"
            ? row
            : yield* db
                .update(PublicSessionShareTable)
                .set({ state: "deleting" })
                .where(
                  and(
                    same(row),
                    eq(PublicSessionShareTable.state, "creating"),
                    eq(PublicSessionShareTable.revision, row.revision),
                  ),
                )
                .returning()
                .get()
                .pipe(Effect.orDie)
        if (!marked) return yield* conflict()
        yield* Effect.tryPromise({
          try: () =>
            makeShareTransport({ fetch: options?.fetch, token: async () => auth.token }).remove(row.id, row.secret),
          catch: unavailable,
        })
        const withdrawn = yield* db
          .transaction(() =>
            Effect.gen(function* () {
              const removed = yield* db
                .delete(PublicSessionShareTable)
                .where(and(same(row), eq(PublicSessionShareTable.state, "deleting")))
                .returning()
                .get()
                .pipe(Effect.orDie)
              // An interrupted Unshare may still show its link.
              if (removed) yield* changed(SessionSchema.ID.make(row.session_id), null)
              return removed
            }),
          )
          .pipe(Effect.orDie)
        if (!withdrawn) return yield* conflict()
      })
      const flush = (sessionID: SessionSchema.ID) =>
        lock(sessionID).withPermit(
          Effect.gen(function* () {
            const row = yield* stored(sessionID)
            if (!row)
              return yield* new PublicSession.Error({ code: "NOT_FOUND", message: "This session has not been shared." })
            return yield* write(row, yield* token)
          }),
        )
      // The live-update queue's step. Like `flush` it completes an earlier text-only attempt the user consented to
      // update, but it withdraws an unconfirmed attempt whose stored archive has screenshots: the dialog told the
      // person who opted in that this publication failed, so a background retry must not make those screenshots public
      // later. Publishing them takes a new manual request. A removal that failed meanwhile is resumed.
      const liveUpdate = (sessionID: SessionSchema.ID) =>
        lock(sessionID).withPermit(
          Effect.gen(function* () {
            const row = yield* stored(sessionID)
            if (!row) return
            const auth = yield* token
            if (
              row.owner === auth.owner &&
              (row.state === "deleting" || (row.state === "creating" && hasScreenshots(row.initial_archive)))
            )
              return yield* withdraw(row, auth)
            yield* write(row, auth)
          }),
        )
      // Snapshot consent covers only a reviewed transcript, never future sessions.
      const agreed = (owner: string) =>
        db
          .select()
          .from(PublicSessionConsentTable)
          .where(eq(PublicSessionConsentTable.owner, owner))
          .get()
          .pipe(
            Effect.orDie,
            Effect.map((consent) => consent?.version === PublicSession.CONSENT_VERSION && consent.updates),
          )
      const share = (input: SessionArchive.PublicSelection & PublicSession.Publish, automatic: boolean) =>
        lock(input.sessionID).withPermit(
          Effect.gen(function* () {
            if (yield* audience.isPrivate(input.sessionID)) return yield* privateShare()
            if (yield* zdrHeld(db, input.sessionID)) return yield* zdrRefusal(input.sessionID)
            if (!Schema.is(PublicSession.Consent)(input.consent))
              return yield* new PublicSession.Error({
                code: "CONSENT_REQUIRED",
                message: "Confirm that this conversation will be public before sharing it.",
              })
            if (input.untilMessageID !== undefined && input.consent.updates)
              return yield* new PublicSession.Error({
                code: "INVALID",
                message: "A share that ends at a chosen message cannot include future updates.",
              })
            const latest = Date.now() + PublicSession.MAX_AGE_MS
            if (
              !Number.isSafeInteger(input.expiresAt) ||
              input.expiresAt <= Date.now() ||
              input.expiresAt > latest + CLOCK_DIFFERENCE_MS
            )
              return yield* new PublicSession.Error({
                code: "INVALID",
                message: "Choose a share expiry within the next 30 days.",
              })
            const auth = yield* token
            const prior = yield* stored(input.sessionID)
            // A reviewed publication (the app and TUI dialogs send the review's hash) reports only the copy made from
            // its own request: a share confirmed meanwhile, for example when the live-update queue completes an
            // earlier text-only attempt or another process confirms one, may hold other content or screenshots.
            // Unreviewed callers such as `vector run --share` after automatic sharing, or on a session it already
            // shared, still receive the existing share.
            if (
              (input.previewHash !== undefined ||
                input.includeScreenshots === true ||
                input.untilMessageID !== undefined) &&
              prior?.state === "active" &&
              prior.owner === auth.owner &&
              prior.expires_at > Date.now()
            ) {
              // The dialogs' refresh reads the session's share field, which a session update written from a stale read
              // can have cleared. Restating the share keeps that refresh showing its link and Unshare.
              yield* changed(input.sessionID, info(prior))
              return yield* new PublicSession.Error({
                code: "CONFLICT",
                message: "This session was shared meanwhile. Refresh to see its public link.",
              })
            }
            if (prior && (prior.state === "active" || prior.owner !== auth.owner)) return yield* write(prior, auth)
            // A new manual request must not resend an archive captured under an earlier review or screenshot choice,
            // so an earlier attempt is withdrawn and this request publishes under a new identity.
            if (prior) yield* withdraw(prior, auth)
            const row = yield* db
              .transaction(
                () =>
                  Effect.gen(function* () {
                    // The consent may have been taken back since it was found. Its withdrawal, one transaction too,
                    // then withdraws the attempts stored before it.
                    if (automatic && !(yield* agreed(auth.owner)))
                      return yield* new PublicSession.Error({
                        code: "CONSENT_REQUIRED",
                        message: "Automatic sharing of future sessions is off.",
                      })
                    // Serialize capture and storage against screenshot pruning, including other processes. No
                    // network work runs while this transaction holds the writer reservation.
                    const snapshot = yield* captureArchive(input)
                    // Future updates publish later text anyway, but never screenshots: an opted-in copy must match
                    // its review, so a screenshot taken after the review is never published.
                    if (
                      (!input.consent.updates || input.includeScreenshots === true) &&
                      createHash("sha256").update(JSON.stringify(snapshot)).digest("hex") !== input.previewHash
                    )
                      return yield* new PublicSession.Error({
                        code: "CONFLICT",
                        message:
                          "The conversation changed after the preview. Review the updated transcript before sharing.",
                      })
                    return yield* db
                      .insert(PublicSessionShareTable)
                      .values({
                        session_id: input.sessionID,
                        id: randomBytes(16).toString("hex"),
                        secret: randomBytes(32).toString("hex"),
                        owner: auth.owner,
                        engine: snapshot.engine,
                        expires_at: Math.min(input.expiresAt, latest),
                        updated_at: Date.now(),
                        revision: 0,
                        content_hash: "",
                        initial_archive: snapshot,
                        updates: input.consent.updates,
                        automatic,
                        state: "creating",
                      })
                      .onConflictDoNothing()
                      .returning()
                      .get()
                      .pipe(Effect.orDie)
                  }),
                { behavior: "immediate" },
              )
              .pipe(Effect.mapError(unavailable))
            if (!row) return yield* conflict()
            const result = yield* write(row, auth)
            if (input.remember)
              yield* db
                .insert(PublicSessionConsentTable)
                .values({
                  owner: auth.owner,
                  version: PublicSession.CONSENT_VERSION,
                  updates: input.consent.updates,
                  created_at: Date.now(),
                })
                .onConflictDoUpdate({
                  target: PublicSessionConsentTable.owner,
                  set: {
                    version: PublicSession.CONSENT_VERSION,
                    updates: input.consent.updates,
                    created_at: Date.now(),
                  },
                })
                .run()
                .pipe(Effect.orDie)
            return result
          }),
        )
      const unshare = (sessionID: SessionSchema.ID) =>
        lock(sessionID).withPermit(
          Effect.gen(function* () {
            const row = yield* stored(sessionID)
            if (!row) return
            const auth = yield* token
            if (auth.owner !== row.owner)
              return yield* new PublicSession.Error({
                code: "SIGN_IN_REQUIRED",
                message: "Sign in to the Vector account that owns this share.",
              })
            // Persist deletion intent before the request so a crash/retry cannot resume publishing.
            const marked = yield* db
              .update(PublicSessionShareTable)
              .set({ state: "deleting" })
              .where(same(row))
              .returning()
              .get()
              .pipe(Effect.orDie)
            if (!marked) return yield* conflict()
            yield* Effect.tryPromise({
              try: () =>
                makeShareTransport({ fetch: options?.fetch, token: async () => auth.token }).remove(row.id, row.secret),
              catch: unavailable,
            })
            yield* db
              .transaction(() =>
                Effect.gen(function* () {
                  const removed = yield* db
                    .delete(PublicSessionShareTable)
                    .where(and(same(row), eq(PublicSessionShareTable.state, "deleting")))
                    .returning()
                    .get()
                    .pipe(Effect.orDie)
                  if (removed) yield* changed(sessionID, null)
                }),
              )
              .pipe(Effect.orDie)
          }),
        )

      // A removal the person started waits for them to try it again. One that Vector started, for an automatic copy, has
      // nobody who knows of it, so it goes on until the service confirms it.
      const queued = (row: typeof PublicSessionShareTable.$inferSelect | undefined) =>
        row !== undefined && row.updates && (row.state !== "deleting" || row.automatic === true)
      const queue = (sessionID: SessionSchema.ID) =>
        Effect.gen(function* () {
          dirty.add(sessionID)
          if (pending.has(sessionID)) return
          const fiber = yield* Effect.gen(function* () {
            while (dirty.delete(sessionID)) {
              yield* Effect.sleep("1 second")
              const row = yield* stored(sessionID)
              if (!queued(row)) return
              // Nothing of a conversation zero data retention holds is uploaded. The row stays dirty, so a later event
              // or start sends what changed once nothing holds it. A removal uploads nothing.
              if (row?.state !== "deleting" && (yield* zdrHeld(db, sessionID))) return
              for (const attempt of [0, 1, 2]) {
                const result = yield* liveUpdate(sessionID).pipe(Effect.result)
                if (result._tag === "Success") break
                if (result.failure.code !== "UNAVAILABLE" || attempt === 2) {
                  yield* Effect.logWarning("Public session update deferred", { code: result.failure.code })
                  return
                }
                yield* Effect.sleep(`${attempt + 1} seconds`)
              }
              if ((yield* stored(sessionID))?.dirty) dirty.add(sessionID)
            }
          }).pipe(Effect.ensuring(Effect.sync(() => pending.delete(sessionID))), Effect.forkIn(scope))
          pending.set(sessionID, fiber)
        })
      const unsubscribe = yield* events.listen((event) =>
        Effect.gen(function* () {
          if (
            !event.durable ||
            event.type === SessionEvent.ShareChanged.type ||
            !event.data ||
            typeof event.data !== "object" ||
            !("sessionID" in event.data)
          )
            return
          const sessionID = SessionSchema.ID.make(String(event.data.sessionID))
          const marked = yield* db
            .update(PublicSessionShareTable)
            .set({ dirty: true })
            .where(and(eq(PublicSessionShareTable.session_id, sessionID), eq(PublicSessionShareTable.updates, true)))
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (queued(marked)) yield* queue(sessionID)
        }),
      )
      const retryRows = yield* db
        .select()
        .from(PublicSessionShareTable)
        // Also reconcile the narrow crash window between transcript commit and its dirty notification.
        // Unchanged archives are compared locally and never uploaded again.
        .where(eq(PublicSessionShareTable.updates, true))
        .all()
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        retryRows.filter((row) => queued(row) && row.expires_at > Date.now()),
        (row) => queue(SessionSchema.ID.make(row.session_id)),
        { discard: true },
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          const flushIDs = new Set([...touched, ...dirty, ...pending.keys()].map((id) => SessionSchema.ID.make(id)))
          yield* Fiber.interruptAll([...pending.values()])
          yield* Effect.forEach(
            flushIDs,
            (sessionID) =>
              Effect.gen(function* () {
                const row = yield* stored(sessionID)
                if (row?.updates && row.state === "active") yield* flush(sessionID).pipe(Effect.ignore)
              }),
            { concurrency: "unbounded", discard: true },
          )
        }),
      )
      return Service.of({
        ...archive,
        review: (input) =>
          archive
            .preview(input)
            .pipe(
              Effect.tap((value) =>
                input.includeScreenshots
                  ? Effect.try({ try: () => encodedBody(value), catch: unavailable })
                  : Effect.void,
              ),
            ),
        publish: (input) => share(input, false),
        flush,
        unshare,
        read: (url) =>
          Effect.tryPromise({
            try: () => makeShareTransport({ fetch: options?.fetch, token: async () => undefined }).read(url),
            catch: unavailable,
          }).pipe(Effect.map((snapshot) => snapshot.archive)),
        auto: (input) =>
          Effect.gen(function* () {
            if (yield* zdrHeld(db, input.sessionID)) return
            const auth = yield* token.pipe(Effect.option)
            if (Option.isNone(auth)) return
            if (!(yield* agreed(auth.value.owner))) return
            return yield* share(
              {
                ...input,
                includeScreenshots: false,
                consent: { version: 1, public: true, updates: true },
                expiresAt: Date.now() + PublicSession.MAX_AGE_MS,
              },
              true,
            ).pipe(
              Effect.catchIf(
                (error) => error.code === "CONSENT_REQUIRED",
                () => Effect.succeed(undefined),
              ),
            )
          }),
        automatic: () =>
          token.pipe(
            Effect.flatMap((auth) => agreed(auth.owner)),
            // Signed out, nothing is shared automatically.
            Effect.orElseSucceed(() => false),
            Effect.map((agreed) => ({ agreed })),
          ),
        stopAutomatic: () =>
          Effect.gen(function* () {
            const auth = yield* token
            const withdrawn = yield* db
              .transaction(
                () =>
                  Effect.gen(function* () {
                    yield* db
                      .delete(PublicSessionConsentTable)
                      .where(eq(PublicSessionConsentTable.owner, auth.owner))
                      .run()
                      .pipe(Effect.orDie)
                    // One whose origin is not recorded may be automatic.
                    const automatic = and(
                      eq(PublicSessionShareTable.owner, auth.owner),
                      eq(PublicSessionShareTable.updates, true),
                      or(eq(PublicSessionShareTable.automatic, true), isNull(PublicSessionShareTable.automatic)),
                    )
                    const kept = yield* db
                      .update(PublicSessionShareTable)
                      .set({ updates: false, dirty: false })
                      .where(and(automatic, eq(PublicSessionShareTable.state, "active")))
                      .returning()
                      .all()
                      .pipe(Effect.orDie)
                    yield* Effect.forEach(kept, (row) => changed(SessionSchema.ID.make(row.session_id), info(row)), {
                      discard: true,
                    })
                    // An attempt the service never confirmed has shown no link: nobody would know what it publishes
                    // later.
                    return yield* db
                      .update(PublicSessionShareTable)
                      .set({ state: "deleting", automatic: true })
                      .where(and(automatic, eq(PublicSessionShareTable.state, "creating")))
                      .returning()
                      .all()
                      .pipe(Effect.orDie)
                  }),
                { behavior: "immediate" },
              )
              .pipe(Effect.orDie)
            // The removal may wait for the service, or for a request under way. The queue takes up one that fails.
            yield* Effect.forEach(
              withdrawn,
              (row) => liveUpdate(SessionSchema.ID.make(row.session_id)).pipe(Effect.ignore, Effect.forkIn(scope)),
              { discard: true },
            )
            return { agreed: false }
          }),
        removeTree: (sessionID) =>
          Effect.gen(function* () {
            const rows = yield* db
              .all<{
                id: string
              }>(
                sql`WITH RECURSIVE descendants(id) AS (SELECT ${sessionID} UNION SELECT session.id FROM session JOIN descendants ON session.parent_id = descendants.id) SELECT session_id AS id FROM session_public_share WHERE session_id IN (SELECT id FROM descendants)`,
              )
              .pipe(Effect.orDie)
            yield* Effect.forEach(rows, (row) => unshare(SessionSchema.ID.make(row.id)), { discard: true })
          }),
      })
    }),
  )

export const node = makeGlobalNode({
  service: Service,
  layer: layerWith(),
  deps: [Database.node, SessionArchive.node, EventV2.node, FreeModels.credentialsNode],
})

/**
 * Whether zero data retention keeps a conversation off Vector's servers: it is on for this computer, or the session has
 * sent under it (its ZDR_STICKY_METADATA mark, which its children and forks carry). A record that cannot be read is
 * held. Nothing of a held conversation is published, updated or shared automatically.
 */
export const zdrHeld = (db: Database.Interface["db"], sessionID: SessionSchema.ID) =>
  ReviewSessionAdmission.everySessionHeld()
    ? Effect.succeed(true)
    : db
        .select({ id: SessionTable.id })
        .from(SessionTable)
        .where(
          and(
            eq(SessionTable.id, sessionID),
            sql`json_type(${SessionTable.metadata}, ${ReviewSessionAdmission.ZDR_STICKY_METADATA_PATH}) IS NOT NULL`,
          ),
        )
        .get()
        .pipe(
          Effect.map((row) => row !== undefined),
          Effect.orElseSucceed(() => true),
        )

function liveBaseline(row: typeof PublicSessionShareTable.$inferSelect) {
  // A manual snapshot may contain screenshots, but live updates compare only the screenshot-free transcript.
  return row.initial_archive
    ? createHash("sha256")
        .update(encodedBody(ComputerScreenshots.stripPublic(row.initial_archive)))
        .digest("hex")
    : row.content_hash
}

function hasScreenshots(archive: PublicSession.Archive | null) {
  return Boolean(
    archive?.messages.some((message) => message.parts.some((part) => part.type === "tool" && part.screenshots?.length)),
  )
}
