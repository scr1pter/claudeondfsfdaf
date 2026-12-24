import { ComputerPrivacy } from "@vectordevai/server/computer-privacy"
import { Config } from "@/config/config"
import { GlobalBus, type GlobalEvent as GlobalBusEvent } from "@/bus/global"
import { EffectBridge } from "@/effect/bridge"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { EventV2 } from "@vectordevai/core/event"
import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { Installation } from "@/installation"
import { BrowserSites } from "@/server/browser-sites"
import { disposeAllInstancesAndEmitGlobalDisposed } from "@/server/global-lifecycle"
import { InstallationVersion } from "@vectordevai/core/installation/version"
import { Redaction } from "@vectordevai/core/redaction"
import { Permission } from "@/permission"
import { Effect, Option, Queue, Schema } from "effect"
import { omit } from "remeda"
import * as Stream from "effect/Stream"
import { HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import * as Sse from "effect/unstable/encoding/Sse"
import { RootHttpApi } from "../api"
import { type Principal, RequestPrincipal } from "@vectordevai/protocol/middleware/authorization"
import { GlobalForgetInput, GlobalUpgradeInput } from "../groups/global"
import { configLocked } from "./config"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { RequestOwner } from "@vectordevai/server/request-owner"
import { SessionAudienceHttp } from "@vectordevai/server/session-audience"
import { ZdrState } from "@/zdr/state"
import { SessionV2 } from "@vectordevai/core/session"

function eventData(data: unknown): Sse.Event {
  return {
    _tag: "Event",
    event: "message",
    id: undefined,
    data: JSON.stringify(data),
  }
}

function parseBody(body: string) {
  try {
    return JSON.parse(body || "{}") as unknown
  } catch {
    return undefined
  }
}

// What a config says about single sites in Vector's browser, in the file's order, without a rule that a later, wider one
// undoes.
const siteRules = (config: { readonly permission?: ConfigPermissionV1.Info }) =>
  SiteRules.PERMISSIONS.flatMap((permission) => {
    const rules = SiteRules.read([config.permission ?? {}], permission)
    return rules.list
      .filter((rule) => rule.own && rule.pattern !== "*" && rules.decided(rule.pattern) === rule.action)
      .map((rule) => ({ permission, pattern: rule.pattern, action: rule.action }))
  })

export function globalEventResponse(principal: Principal) {
  return Effect.gen(function* () {
    const project = yield* ComputerPrivacy.projector
    yield* Effect.logInfo("global event connected")
    const request = yield* HttpServerRequest.HttpServerRequest
    const replication = RequestOwner.replication(request)
    const sync = request.headers[ComputerPrivacy.WORKSPACE_SYNC_HEADER] === "1"
    // The owner's own control plane relays this stream into its app: it is screened like a guest's, except that
    // unscoped events (terminals, toasts) still pass the same checks.
    const relay = principal.kind === "owner" && (yield* RequestOwner.owner) && replication
    const owner = (yield* RequestOwner.owner) && !replication
    const audience = yield* SessionAudience.Service
    // An invited guest needs this stream to load the app, but only for the workspace it was invited to: the owner's
    // other projects must not reach it.
    const visible = (event: GlobalBusEvent) => {
      if (principal.kind === "owner") return true
      if (principal.kind !== "guest" || event.directory === undefined) return false
      if (![...principal.workspaceDirectories.values()].includes(event.directory)) return false
      return event.workspace === undefined || principal.workspaceIDs.has(event.workspace)
    }
    // Register before server.connected is emitted; a consumer may publish its next change as soon as it sees readiness.
    const queue = yield* Queue.unbounded<GlobalBusEvent>()
    const handler = (event: GlobalBusEvent) => {
      if (visible(event)) Queue.offerUnsafe(queue, event)
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => GlobalBus.on("event", handler)),
      () => Effect.sync(() => GlobalBus.off("event", handler)),
    )
    const events = Stream.fromQueue(queue)
    const heartbeat = Stream.tick("10 seconds").pipe(
      Stream.drop(1),
      Stream.map(() => ({ payload: { id: EventV2.ID.create(), type: "server.heartbeat", properties: {} } })),
    )

    return HttpServerResponse.stream(
      Stream.make({ payload: { id: EventV2.ID.create(), type: "server.connected", properties: {} } }).pipe(
        Stream.concat(events.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }))),
        Stream.filterEffect((event) =>
          SessionAudienceHttp.envelope(event, owner, replication, relay).pipe(
            Effect.provideService(SessionAudience.Service, audience),
            Effect.map(
              (allowed) =>
                allowed &&
                (event.payload.type === "server.connected" ||
                  event.payload.type === "server.heartbeat" ||
                  visible(event)),
            ),
          ),
        ),
        Stream.mapEffect((event) =>
          principal.kind === "owner" && !sync && !replication && event.payload.type !== "sync"
            ? Effect.succeed(event)
            : project(event),
        ),
        Stream.map(eventData),
        Stream.pipeThroughChannel(Sse.encode()),
        Stream.encodeText,
        Stream.ensuring(Effect.logInfo("global event disconnected")),
      ),
      {
        contentType: "text/event-stream",
        headers: {
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
          "X-Content-Type-Options": "nosniff",
        },
      },
    )
  })
}

export const globalHandlers = HttpApiBuilder.group(RootHttpApi, "global", (handlers) =>
  Effect.gen(function* () {
    const config = yield* Config.Service
    const installation = yield* Installation.Service
    const bridge = yield* EffectBridge.make()
    // The server's routes give the V2 sessions; a host of these routes alone runs none.
    const sessions = yield* Effect.serviceOption(SessionV2.Service)
    const permissions = yield* Effect.serviceOption(Permission.Service)
    // The user's choices about sites hold from the start: a trusted repository or an agent's own rules may refuse such a
    // site, but not open it. An invalid config has no rules to hold, and says so where it is used.
    if (Option.isSome(permissions))
      yield* config.readGlobal().pipe(
        Effect.map(siteRules),
        Effect.flatMap((rules) => permissions.value.settle(rules, rules)),
        Effect.catchCause((cause) => Effect.logWarning("could not read the site rules", { cause })),
      )
    // A change to zero data retention, made here or by hand, reloads the idle instances, as a config update does, so
    // their providers, models and tools are built under the policy now in effect. A V2 session's drain sends through
    // @vectordevai/llm, which zero data retention cannot hold yet (F1), and a reload waits for it to finish, so while it
    // is on every drain already running is stopped first, before its next provider turn.
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        ZdrState.subscribe((policy) =>
          bridge.fork(
            Effect.gen(function* () {
              if (policy.enabled && Option.isSome(sessions))
                yield* Effect.forEach(yield* sessions.value.active, sessions.value.interrupt, { discard: true })
              yield* disposeAllInstancesAndEmitGlobalDisposed({ swallowErrors: true })
            }),
          ),
        ),
      ),
      (stop) => Effect.sync(stop),
    )
    // A change that only waits for the owner (a hand or agent edit that would loosen it) leaves the policy in effect
    // as it was, so no drain stops; the reload's events tell the app's settings and the terminal UI's badge to read it.
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        ZdrState.subscribeHeld(() => bridge.fork(disposeAllInstancesAndEmitGlobalDisposed({ swallowErrors: true }))),
      ),
      (stop) => Effect.sync(stop),
    )

    const health = Effect.fn("GlobalHttpApi.health")(function* () {
      return { healthy: true as const, version: InstallationVersion }
    })

    const event = Effect.fn("GlobalHttpApi.event")(function* () {
      return yield* globalEventResponse(yield* RequestPrincipal)
    })

    const configGet = Effect.fn("GlobalHttpApi.configGet")(function* () {
      const global = { ...Redaction.redactConfig(yield* config.getGlobal()), locked: Config.lockedKeys() }
      // Vector Local's block is the owner's: their model servers' addresses, identities and the services they allowed.
      // So is Vector everywhere's: this computer's project folders and limits. A guest loads the app from this route
      // but cannot change it, so it gets the rest.
      // Nor does it learn which sites the owner decided on in Vector's browser, those of imported sign-ins among them.
      if (!(yield* RequestOwner.owner)) return BrowserSites.hideFromGuest(omit(global, ["local", "everywhere"]))
      return global
    })

    // A choice about a site in Vector's browser holds from now on, also in a run that is already going: importing a
    // sign-in sets its site to ask, and nothing said before the import may answer for it.
    const settle = Effect.fnUntraced(function* (chosen: ConfigV1.Info) {
      if (Option.isNone(permissions)) return
      const named = siteRules(chosen)
      const rules = yield* config.readGlobal().pipe(
        Effect.map(siteRules),
        Effect.catchCause(() => Effect.succeed(named)),
      )
      yield* permissions.value.settle(rules, named)
    })

    // The global config as GET returns it after the save: every global file merged, not only the one the update
    // wrote, so a client can keep the response as its copy (the app's Settings switches do).
    const configUpdate = Effect.fn("GlobalHttpApi.configUpdate")(function* (ctx) {
      // A field the update carries as undefined is removed from the file.
      const patch = ctx.query.reset
        ? { ...ctx.payload, compaction: { ...ctx.payload.compaction, max_context: undefined } }
        : ctx.payload
      const locked = Config.lockedIn(patch, "global")
      if (locked.length > 0) return yield* configLocked(locked)
      const result = yield* config.updateGlobal(patch)
      yield* settle(ctx.payload)
      if (result.changed) bridge.fork(disposeAllInstancesAndEmitGlobalDisposed({ swallowErrors: true }))
      // An update that wrote nothing keeps the cached config, which may predate an edit made outside Vector.
      if (!result.changed) yield* config.invalidate()
      return yield* configGet()
    })

    const configForget = Effect.fn("GlobalHttpApi.configForget")(function* (ctx: {
      payload: typeof GlobalForgetInput.Type
    }) {
      const locked = Config.lockedIn(ctx.payload, "global")
      if (locked.length > 0) return yield* configLocked(locked)
      const result = yield* config.updateGlobal({}, ctx.payload.permission)
      if (!result.changed) return false
      yield* settle({})
      bridge.fork(disposeAllInstancesAndEmitGlobalDisposed({ swallowErrors: true }))
      return true
    })

    const dispose = Effect.fn("GlobalHttpApi.dispose")(function* () {
      yield* disposeAllInstancesAndEmitGlobalDisposed()
      return true
    })

    const upgrade = Effect.fn("GlobalHttpApi.upgrade")(function* (ctx: { payload: typeof GlobalUpgradeInput.Type }) {
      const method = yield* installation.method()
      if (method === "unknown") {
        return {
          status: 400,
          body: { success: false as const, error: "Unknown installation method" },
        }
      }
      const target = ctx.payload.target || (yield* installation.latest(method))
      const result = yield* installation.upgrade(method, target).pipe(
        Effect.map((result) =>
          result.status === "scheduled"
            ? {
                status: 202,
                body: {
                  success: false as const,
                  error: `Verified update is scheduled after this Vector process exits. Completion status: ${result.statusFile}`,
                },
              }
            : { status: 200, body: { success: true as const, version: target } },
        ),
        Effect.catch((err) =>
          Effect.succeed({
            status: 500,
            body: {
              success: false as const,
              error: err instanceof Error ? err.message : String(err),
            },
          }),
        ),
      )
      if (!result.body.success) return result
      GlobalBus.emit("event", {
        directory: "global",
        payload: {
          type: Installation.Event.Updated.type,
          properties: { version: target },
        },
      })
      return result
    })

    const upgradeRaw = Effect.fn("GlobalHttpApi.upgradeRaw")(function* (ctx: {
      request: HttpServerRequest.HttpServerRequest
    }) {
      const body = yield* Effect.orDie(ctx.request.text)
      const json = parseBody(body)
      if (json === undefined) {
        return HttpServerResponse.jsonUnsafe({ success: false, error: "Invalid request body" }, { status: 400 })
      }
      const payload = yield* Schema.decodeUnknownEffect(GlobalUpgradeInput)(json).pipe(
        Effect.map((payload) => ({ valid: true as const, payload })),
        Effect.catch(() => Effect.succeed({ valid: false as const })),
      )
      if (!payload.valid) {
        return HttpServerResponse.jsonUnsafe({ success: false, error: "Invalid request body" }, { status: 400 })
      }
      const result = yield* upgrade({ payload: payload.payload })
      return HttpServerResponse.jsonUnsafe(result.body, { status: result.status })
    })

    return handlers
      .handle("health", health)
      .handleRaw("event", event)
      .handle("configGet", configGet)
      .handle("configUpdate", configUpdate)
      .handle("configForget", configForget)
      .handle("dispose", dispose)
      .handleRaw("upgrade", upgradeRaw)
  }),
)
