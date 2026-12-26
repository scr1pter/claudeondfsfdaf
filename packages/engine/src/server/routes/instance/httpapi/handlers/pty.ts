import * as InstanceState from "@/effect/instance-state"
import { registerDisposer } from "@/effect/instance-registry"
import { InstanceRef, WorkspaceRef } from "@/effect/instance-ref"
import { Plugin } from "@/plugin"
import { Pty } from "@vectordevai/core/pty"
import { PtyProtocol } from "@vectordevai/core/pty/protocol"
import { PtyID } from "@vectordevai/core/pty/schema"
import { PtyTicket } from "@vectordevai/core/pty/ticket"
import { LocationServiceMap, locationServiceMapLayer } from "@vectordevai/core/location-services"
import { PtyHold } from "@vectordevai/core/pty/hold"
import { Location } from "@vectordevai/core/location"
import { AbsolutePath } from "@vectordevai/core/schema"
import { Shell } from "@vectordevai/core/shell"
import { CorsConfig, isAllowedRequestOrigin, type CorsOptions } from "@vectordevai/server/cors"
import { PTY_CONNECT_TOKEN_HEADER, PTY_CONNECT_TOKEN_HEADER_VALUE } from "@/server/shared/pty-ticket"
import { Effect, Layer, Option, Queue, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import * as Socket from "effect/unstable/socket/Socket"
import { InstanceHttpApi } from "../api"
import * as ApiError from "../errors"
import { CursorQuery, PtyConnectApi } from "../groups/pty"
import { WebSocketTracker } from "@vectordevai/server/websocket-tracker"

function validOrigin(request: HttpServerRequest.HttpServerRequest, opts: CorsOptions | undefined) {
  return isAllowedRequestOrigin(request.headers.origin, request.headers.host, opts)
}

const ticketScope = Effect.gen(function* () {
  const instance = yield* InstanceRef
  const workspaceID = yield* WorkspaceRef
  return { directory: instance?.directory, workspaceID }
})

// The legacy surface hides exited sessions, as it did before retention, except an agent's: its tab stays in the
// panel, read-only, until the user closes it. The canonical /api/pty surface exposes every session until removal.
const visible = (info: Pty.Info) => info.status === "running" || info.owner !== undefined

export const ptyHandlers = HttpApiBuilder.group(InstanceHttpApi, "pty", (handlers) =>
  Effect.gen(function* () {
    const tickets = yield* PtyTicket.Service
    const cors = yield* CorsConfig
    const plugin = yield* Plugin.Service
    const locations = yield* LocationServiceMap.Service
    const unregister = registerDisposer((directory) =>
      Effect.runPromise(locations.invalidate(Location.Ref.make({ directory: AbsolutePath.make(directory) }))),
    )
    yield* Effect.addFinalizer(() => Effect.sync(unregister))

    // The folder's terminals, those that outlived a reload included.
    const pty = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
      const ref = Location.Ref.make({ directory: AbsolutePath.make((yield* InstanceState.context).directory) })
      return yield* Effect.gen(function* () {
        const terminals = PtyHold.over(locations, ref, yield* Pty.Service)
        return yield* effect.pipe(Effect.provideService(Pty.Service, terminals))
      }).pipe(Effect.provide(locations.get(ref)))
    })

    const shells = Effect.fn("PtyHttpApi.shells")(function* () {
      return yield* Effect.promise(() => Shell.list())
    })

    const list = Effect.fn("PtyHttpApi.list")(function* () {
      const sessions = yield* pty(Pty.Service.use((service) => service.list()))
      return sessions.filter(visible)
    })

    const create = Effect.fn("PtyHttpApi.create")(function* (ctx: { payload: typeof Pty.CreateInput.Type }) {
      const cwd = ctx.payload.cwd || (yield* InstanceState.context).directory
      const shell = yield* plugin.trigger("shell.env", { cwd }, { env: {} as Record<string, string> })
      const ref = Location.Ref.make({ directory: AbsolutePath.make((yield* InstanceState.context).directory) })
      return yield* Effect.gen(function* () {
        const service = yield* Pty.Service
        const info = yield* service.create({
          ...ctx.payload,
          args: ctx.payload.args ? [...ctx.payload.args] : undefined,
          cwd,
          env: { ...ctx.payload.env, ...shell.env },
        })
        // The user's terminal keeps its location's services, and so itself, alive while it runs (PtyHold).
        yield* PtyHold.whileRunning(locations, ref, info.id)
        return info
      }).pipe(Effect.provide(locations.get(ref)))
    })

    const get = Effect.fn("PtyHttpApi.get")(function* (ctx: { params: { ptyID: PtyID } }) {
      return yield* pty(Pty.Service.use((service) => service.get(ctx.params.ptyID))).pipe(
        Effect.catchTag(
          "Pty.NotFoundError",
          (error) =>
            new ApiError.PtyNotFoundError({
              ptyID: error.ptyID,
              message: `PTY session not found: ${error.ptyID}`,
            }),
        ),
        Effect.flatMap((info) =>
          visible(info)
            ? Effect.succeed(info)
            : new ApiError.PtyNotFoundError({
                ptyID: ctx.params.ptyID,
                message: `PTY session not found: ${ctx.params.ptyID}`,
              }),
        ),
      )
    })

    const update = Effect.fn("PtyHttpApi.update")(function* (ctx: {
      params: { ptyID: PtyID }
      payload: typeof Pty.UpdateInput.Type
    }) {
      yield* get(ctx)
      return yield* pty(
        Pty.Service.use((service) =>
          service.update(ctx.params.ptyID, {
            ...ctx.payload,
            size: ctx.payload.size ? { ...ctx.payload.size } : undefined,
          }),
        ),
      ).pipe(
        Effect.catchTag(
          "Pty.NotFoundError",
          (error) =>
            new ApiError.PtyNotFoundError({
              ptyID: error.ptyID,
              message: `PTY session not found: ${error.ptyID}`,
            }),
        ),
      )
    })

    const failure = Effect.fn("PtyHttpApi.failure")(function* (ctx: { params: { ptyID: PtyID } }) {
      yield* get(ctx)
      return yield* pty(Pty.Service.use((service) => service.failure(ctx.params.ptyID))).pipe(
        Effect.catchTag(
          "Pty.NotFoundError",
          (error) =>
            new ApiError.PtyNotFoundError({
              ptyID: error.ptyID,
              message: `PTY session not found: ${error.ptyID}`,
            }),
        ),
        Effect.catchTag(
          "Pty.NoFailureError",
          (error) =>
            new ApiError.PtyNotFoundError({
              ptyID: error.ptyID,
              message: `PTY session has no failed command: ${error.ptyID}`,
            }),
        ),
      )
    })

    const remove = Effect.fn("PtyHttpApi.remove")(function* (ctx: { params: { ptyID: PtyID } }) {
      yield* get(ctx)
      yield* pty(Pty.Service.use((service) => service.remove(ctx.params.ptyID))).pipe(
        Effect.catchTag(
          "Pty.NotFoundError",
          (error) =>
            new ApiError.PtyNotFoundError({
              ptyID: error.ptyID,
              message: `PTY session not found: ${error.ptyID}`,
            }),
        ),
      )
      return true
    })

    const connectToken = Effect.fn("PtyHttpApi.connectToken")(function* (ctx: { params: { ptyID: PtyID } }) {
      const request = yield* HttpServerRequest.HttpServerRequest
      if (request.headers[PTY_CONNECT_TOKEN_HEADER] !== PTY_CONNECT_TOKEN_HEADER_VALUE || !validOrigin(request, cors))
        return yield* new ApiError.PtyForbiddenError({ message: "Invalid PTY connect token request" })
      yield* get(ctx)
      return yield* tickets.issue({ ptyID: ctx.params.ptyID, ...(yield* ticketScope) })
    })

    return handlers
      .handle("shells", shells)
      .handle("list", list)
      .handle("create", create)
      .handle("get", get)
      .handle("update", update)
      .handle("remove", remove)
      .handle("failure", failure)
      .handle("connectToken", connectToken)
  }),
).pipe(Layer.provide(locationServiceMapLayer))

export const ptyConnectHandlers = HttpApiBuilder.group(PtyConnectApi, "pty-connect", (handlers) =>
  Effect.gen(function* () {
    const tickets = yield* PtyTicket.Service
    const cors = yield* CorsConfig
    const locations = yield* LocationServiceMap.Service
    const unregister = registerDisposer((directory) =>
      Effect.runPromise(locations.invalidate(Location.Ref.make({ directory: AbsolutePath.make(directory) }))),
    )
    yield* Effect.addFinalizer(() => Effect.sync(unregister))

    // The folder's terminals, those that outlived a reload included.
    const pty = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
      const ref = Location.Ref.make({ directory: AbsolutePath.make((yield* InstanceState.context).directory) })
      return yield* Effect.gen(function* () {
        const terminals = PtyHold.over(locations, ref, yield* Pty.Service)
        return yield* effect.pipe(Effect.provideService(Pty.Service, terminals))
      }).pipe(Effect.provide(locations.get(ref)))
    })

    return handlers.handleRaw(
      "connect",
      Effect.fn("PtyHttpApi.connect")(function* (ctx: {
        params: { ptyID: PtyID }
        request: HttpServerRequest.HttpServerRequest
      }) {
        if (!validOrigin(ctx.request, cors)) return HttpServerResponse.empty({ status: 403 })
        const info = yield* pty(Pty.Service.use((service) => service.get(ctx.params.ptyID))).pipe(
          Effect.catchTag("Pty.NotFoundError", () => Effect.succeed(undefined)),
        )
        if (!info || !visible(info)) return HttpServerResponse.empty({ status: 404 })

        const query = Schema.decodeUnknownOption(CursorQuery)(yield* HttpServerRequest.ParsedSearchParams)
        if (Option.isNone(query)) return HttpServerResponse.empty({ status: 400 })
        const parsedCursor = query.value.cursor === undefined ? undefined : Number(query.value.cursor)
        const cursor =
          parsedCursor !== undefined && Number.isSafeInteger(parsedCursor) && parsedCursor >= -1
            ? parsedCursor
            : undefined
        const socket = yield* Effect.orDie(ctx.request.upgrade)
        const write = yield* socket.writer
        const closeAccepted = (event: Socket.CloseEvent) =>
          socket
            .runRaw(() => Effect.void, { onOpen: write(event).pipe(Effect.catch(() => Effect.void)) })
            .pipe(
              Effect.timeout("1 second"),
              Effect.catchReason("SocketError", "SocketCloseError", () => Effect.void),
              Effect.catch(() => Effect.void),
            )
        const registered = yield* WebSocketTracker.register(write(WebSocketTracker.SERVER_CLOSING_EVENT()))
        if (!registered) {
          yield* closeAccepted(WebSocketTracker.SERVER_CLOSING_EVENT())
          return HttpServerResponse.empty()
        }

        // Outbound frames flow through one queue drained by a single writer so replay, live
        // output, and the close frame keep their order.
        const outbox = yield* Queue.unbounded<string | Uint8Array | Socket.CloseEvent>()
        const notFound = () =>
          closeAccepted(new Socket.CloseEvent(4404, "session not found")).pipe(Effect.as(undefined))
        // An exited agent terminal has no process left to attach to: replay what it kept, then close normally. Input
        // frames go nowhere. A cursor past the end (-1 tails) replays nothing and reports the end.
        const attachment =
          info.status === "exited"
            ? yield* pty(
                Pty.Service.use((service) =>
                  service.read(ctx.params.ptyID, { cursor: cursor === -1 ? Number.MAX_SAFE_INTEGER : (cursor ?? 0) }),
                ),
              ).pipe(
                Effect.map(
                  (read): Pty.Attachment => ({
                    replay: read.output,
                    cursor: read.cursor,
                    write: () => {},
                    activate: () => Queue.offerUnsafe(outbox, new Socket.CloseEvent(1000)),
                    detach: () => {},
                  }),
                ),
                Effect.catchTag("Pty.NotFoundError", notFound),
              )
            : yield* pty(
                Pty.Service.use((service) =>
                  service.attach(ctx.params.ptyID, {
                    cursor,
                    onData: (chunk) => Queue.offerUnsafe(outbox, chunk),
                    onEnd: () => Queue.offerUnsafe(outbox, new Socket.CloseEvent(1000)),
                  }),
                ),
              ).pipe(Effect.catchTags({ "Pty.NotFoundError": notFound, "Pty.ExitedError": notFound }))
        if (!attachment) return HttpServerResponse.empty()

        for (const chunk of PtyProtocol.chunks(attachment.replay)) Queue.offerUnsafe(outbox, chunk)
        Queue.offerUnsafe(outbox, PtyProtocol.metaFrame(attachment.cursor))
        attachment.activate()

        const drain = Effect.gen(function* () {
          while (true) {
            const item = yield* Queue.take(outbox)
            yield* write(item)
            if (item instanceof Socket.CloseEvent) return
          }
        })

        // The reader runs concurrently with the writer; whichever finishes first ends the
        // connection and the attachment is always released.
        yield* Effect.race(
          drain,
          socket.runRaw((message) => {
            const decoded = PtyProtocol.decodeInput(message)
            if (decoded !== undefined) attachment.write(decoded)
          }),
        ).pipe(
          Effect.catchReason("SocketError", "SocketCloseError", () => Effect.void),
          Effect.ensuring(Effect.sync(() => attachment.detach())),
          Effect.orDie,
        )
        return HttpServerResponse.empty()
      }),
    )
  }),
).pipe(Layer.provide(locationServiceMapLayer))
