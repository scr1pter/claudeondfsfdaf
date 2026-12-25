export * as PermissionV2 from "./permission"

import { makeLocationNode } from "./effect/app-node"
import { LocationPending } from "./effect/location-pending"
import { Context, Deferred, Effect as EffectRuntime, Layer, Schema } from "effect"
import { Permission } from "@vectordevai/schema/permission"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { EventV2 } from "./event"
import { Location } from "./location"
import { AgentV2 } from "./agent"
import { Flag } from "./flag/flag"
import { SessionV2 } from "./session"
import { SessionStore } from "./session/store"
import { internalSessionPermissions } from "./session/permission"
import { holdbackSpelling } from "./review/permission"
import { SessionMode } from "./session/mode"
import { Database } from "./database/database"
import { Wildcard } from "./util/wildcard"
import { PermissionSaved } from "./permission/saved"

export { Effect, Rule, Ruleset } from "@vectordevai/schema/permission"
const missingAgentPermissions: Permission.Ruleset = [{ action: "*", resource: "*", effect: "deny" }]

// In Manual every edit and command asks a person, and no window shows this runner's questions, so it refuses them
// rather than wait for an answer or run unasked.
const manualPermissions: Permission.Ruleset = ["edit", "shell", "bash"].map((action) => ({
  action,
  resource: "*",
  effect: "deny",
}))

// No window of the desktop app shows this runner's questions yet: an agent in its own workspace, a scheduled run and a
// planner all work out of sight, so an answer would never come. There a question a rule asks is refused at once, and
// the agent's own question tool is off. Other clients of this runner, such as its TUI, show what it asks.
const unattended = () => Flag.VECTOR_CLIENT === "desktop"

/** What a session loses where nobody can answer: the question tool. Nothing elsewhere. */
export function unattendedPermissions(): Permission.Ruleset {
  return unattended() ? [{ action: "question", resource: "*", effect: "deny" }] : []
}

export const ID = Permission.ID
export type ID = typeof ID.Type

// An action whose approval must never be saved: true for every `computer_*` id (canAutoApprove is false for all of
// them), the Cloud writes, memory and research asks, and the other sensitive actions.
function isSensitiveAction(action: string) {
  return !PermissionPolicy.canAutoApprove(action, ["*"])
}

export function canAlwaysApprove(
  action: string,
  resources: readonly string[] | undefined,
  patterns?: readonly string[],
) {
  return PermissionPolicy.canAlwaysApprove(action, resources, patterns)
}

export const Source = Permission.Source
export type Source = typeof Source.Type

const RequestFields = {
  sessionID: Permission.Request.fields.sessionID,
  action: Permission.Request.fields.action,
  resources: Permission.Request.fields.resources,
  save: Permission.Request.fields.save,
  metadata: Permission.Request.fields.metadata,
  source: Permission.Request.fields.source,
}

export const Request = Permission.Request
export type Request = typeof Request.Type

export const Reply = Permission.Reply
export type Reply = typeof Reply.Type

export const AssertInput = Schema.Struct({
  id: ID.pipe(Schema.optional),
  ...RequestFields,
  agent: AgentV2.ID.pipe(Schema.optional),
}).annotate({ identifier: "PermissionV2.AssertInput" })
export type AssertInput = typeof AssertInput.Type

export const ReplyInput = Schema.Struct({
  requestID: ID,
  ...Permission.ReplyBody.fields,
}).annotate({ identifier: "PermissionV2.ReplyInput" })
export type ReplyInput = typeof ReplyInput.Type

export const AskResult = Schema.Struct({
  id: ID,
  effect: Permission.Effect,
}).annotate({ identifier: "PermissionV2.AskResult" })
export type AskResult = typeof AskResult.Type

export const Event = Permission.Event

export class RejectedError extends Schema.TaggedErrorClass<RejectedError>()("PermissionV2.RejectedError", {}) {}

export class CorrectedError extends Schema.TaggedErrorClass<CorrectedError>()("PermissionV2.CorrectedError", {
  feedback: Schema.String,
}) {}

// What a refusal is about, for the agent and the person who read it: the action, and those of its resources that a rule
// denies or asks about. Commands may be long, and are in the chat already.
const Refused = {
  action: Schema.String.pipe(Schema.optional),
  resources: Schema.Array(Schema.String).pipe(Schema.optional),
}

function refused(error: { readonly action?: string; readonly resources?: readonly string[] }) {
  if (error.action === undefined) return "this"
  const resources = error.resources?.map((item) => `"${item.length > 200 ? `${item.slice(0, 200)}…` : item}"`) ?? []
  return [error.action, resources.join(", ")].filter(Boolean).join(" ")
}

export class DeniedError extends Schema.TaggedErrorClass<DeniedError>()("PermissionV2.DeniedError", {
  rules: Permission.Ruleset,
  ...Refused,
}) {
  override get message() {
    return `A permission rule denies ${refused(this)}. Do not retry it.`
  }
}

/** Something a rule asks about, where nobody can be asked. The agent and the person both read the message. */
export class UnansweredError extends Schema.TaggedErrorClass<UnansweredError>()(
  "PermissionV2.UnansweredError",
  Refused,
) {
  override get message() {
    const who = PermissionPolicy.requiresApproval(this.action, undefined, this.resources)
      ? "Vector asks"
      : "Your settings ask"
    return `${who} before ${refused(this)}. An agent that works on its own cannot ask you, so it was not done.`
  }
}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("PermissionV2.NotFoundError", {
  requestID: ID,
}) {}

export class ConfirmationRequiredError extends Schema.TaggedErrorClass<ConfirmationRequiredError>()(
  "Permission.ConfirmationRequiredError",
  { requestID: Schema.String },
) {
  override get message() {
    return "This Connect request needs an explicit Allow once from an updated client."
  }
}

export type Error = DeniedError | RejectedError | CorrectedError | UnansweredError

/**
 * Whether a pattern that denies a folder by its name alone (`~/private`) holds a resource, which names what is in a
 * folder outside (`~/private/*`).
 */
export function holdsFolder(action: string, resource: string, pattern: string) {
  return action === "external_directory" && Wildcard.match(resource, `${pattern.replace(/[\\/]+$/, "")}/*`)
}

export function evaluate(action: string, resource: string, ...rulesets: Permission.Ruleset[]): Permission.Rule {
  const pattern = PermissionPolicy.commandPattern(action, resource)
  // A rule that asks before a file is read, or refuses it, means the file in any case: `.ENV` is `.env` on some disks.
  const folded = action === "read" ? holdbackSpelling(pattern) : pattern
  const fits = (rule: Permission.Rule) =>
    Wildcard.match(pattern, rule.resource) ||
    (rule.effect !== "allow" && Wildcard.match(folded, rule.resource)) ||
    (rule.effect === "deny" && holdsFolder(action, pattern, rule.resource))
  const effective = rulesets.flatMap((rules) => {
    const rule = rules.findLast((rule) => Wildcard.match(action, rule.action) && fits(rule))
    return rule ? [rule] : []
  })
  return (
    effective.find((rule) => rule.effect === "deny") ?? effective.at(-1) ?? { action, resource: "*", effect: "ask" }
  )
}

export function merge(...rulesets: Permission.Ruleset[]): Permission.Ruleset {
  return rulesets.flat()
}

export interface Interface {
  readonly deniedResources: (input: AssertInput) => EffectRuntime.Effect<ReadonlyArray<string>, SessionV2.NotFoundError>
  /** The resources that a rule or an earlier "always" lets through without a question. Never asks. */
  readonly allowedResources?: (
    input: AssertInput,
  ) => EffectRuntime.Effect<ReadonlyArray<string>, SessionV2.NotFoundError>
  readonly ask: (input: AssertInput) => EffectRuntime.Effect<AskResult, SessionV2.NotFoundError>
  readonly assert: (input: AssertInput) => EffectRuntime.Effect<void, Error | SessionV2.NotFoundError>
  readonly reply: (input: ReplyInput) => EffectRuntime.Effect<void, NotFoundError | ConfirmationRequiredError>
  readonly get: (id: ID) => EffectRuntime.Effect<Request | undefined>
  readonly forSession: (sessionID: SessionV2.ID) => EffectRuntime.Effect<ReadonlyArray<Request>>
  readonly list: () => EffectRuntime.Effect<ReadonlyArray<Request>>
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/Permission") {}

interface Pending {
  readonly request: Request
  readonly agent?: AgentV2.ID
  readonly deferred: Deferred.Deferred<void, Error>
  answering?: boolean
}

const layer = Layer.effect(
  Service,
  EffectRuntime.gen(function* () {
    const events = yield* EventV2.Service
    const location = yield* Location.Service
    const agents = yield* AgentV2.Service
    const sessions = yield* SessionStore.Service
    const saved = yield* PermissionSaved.Service
    const { db } = yield* Database.Service
    const waiting = yield* LocationPending.open<ID, Pending>("permission", (item) =>
      Deferred.fail(item.deferred, new RejectedError()),
    )
    const pending = waiting.items

    const savedRules = EffectRuntime.fnUntraced(function* () {
      const items = yield* saved.list({ projectID: location.project.id })
      const unsafe = items.filter((item) => isSensitiveAction(item.action))
      yield* EffectRuntime.forEach(unsafe, (item) => saved.remove(item.id), { discard: true })
      return items
        .filter((item) => !isSensitiveAction(item.action))
        .map((item): Permission.Rule => ({ action: item.action, resource: item.resource, effect: "allow" }))
    })

    const configured = EffectRuntime.fn("PermissionV2.configured")(function* (
      sessionID: SessionV2.ID,
      agentID?: AgentV2.ID,
    ) {
      const session = yield* sessions.get(sessionID)
      if (!session) return yield* new SessionV2.NotFoundError({ sessionID })
      const agent = yield* agents.resolve(agentID ?? session.agent, session.internal !== undefined)
      const mode = yield* SessionMode.stored(db, sessionID)
      return [
        ...(agent ? yield* agents.held(agent.id) : []),
        agent?.permissions ?? missingAgentPermissions,
        internalSessionPermissions(session.internal),
        unattendedPermissions(),
        ...(mode?.mode === "manual" ? [manualPermissions] : []),
      ]
    })

    const deniedResources = EffectRuntime.fn("PermissionV2.deniedResources")(function* (input: AssertInput) {
      const rules = yield* configured(input.sessionID, input.agent)
      return input.resources.filter((resource) => evaluate(input.action, resource, ...rules).effect === "deny")
    })

    function denied(input: AssertInput, rules: Permission.Ruleset[]) {
      return input.resources.some((resource) => evaluate(input.action, resource, ...rules).effect === "deny")
    }

    function relevant(input: AssertInput, rules: Permission.Ruleset[]) {
      return rules.flat().filter((rule) => Wildcard.match(input.action, rule.action))
    }

    // Where Vector asks whatever the rules say, no rule names one of the resources, so it is about all of them.
    function named(input: AssertInput, rules: Permission.Ruleset[], effect: Permission.Effect) {
      const resources = input.resources.filter(
        (resource) => evaluate(input.action, resource, ...rules).effect === effect,
      )
      return { action: input.action, resources: resources.length ? resources : input.resources }
    }

    const evaluateInput = EffectRuntime.fnUntraced(function* (input: AssertInput) {
      const rules = yield* configured(input.sessionID, input.agent)
      if (denied(input, rules)) return { effect: "deny" as const, rules }
      const remembered = yield* savedRules()
      const all = [...rules, remembered]
      const effects = input.resources.map((resource) => evaluate(input.action, resource, ...rules, remembered).effect)
      const effect: Permission.Effect = effects.includes("deny")
        ? "deny"
        : PermissionPolicy.requiresApproval(input.action, input.save, input.resources) || effects.includes("ask")
          ? "ask"
          : "allow"
      return { effect, rules: all }
    })

    const allowedResources = EffectRuntime.fn("PermissionV2.allowedResources")(function* (input: AssertInput) {
      return yield* EffectRuntime.filter(input.resources, (resource) =>
        evaluateInput({ ...input, resources: [resource], save: [resource] }).pipe(
          EffectRuntime.map((found) => found.effect === "allow"),
        ),
      )
    })

    function request(input: AssertInput): Request {
      return {
        id: input.id ?? ID.create(),
        sessionID: input.sessionID,
        action: input.action,
        resources: input.resources,
        save: input.save,
        // The list of waiting requests is JSON, and one field a tool left undefined fails the whole answer.
        metadata: input.metadata && JSON.parse(JSON.stringify(input.metadata)),
        source: input.source,
      }
    }

    const create = (request: Request, agent?: AgentV2.ID) =>
      EffectRuntime.uninterruptible(
        EffectRuntime.gen(function* () {
          const deferred = yield* Deferred.make<void, Error>()
          const item = { request, agent, deferred }
          if (pending.has(request.id)) return yield* EffectRuntime.die(`Duplicate pending permission ID: ${request.id}`)
          pending.set(request.id, item)
          waiting.own.add(item)
          yield* events
            .publish(Event.Asked, request)
            .pipe(EffectRuntime.onError(() => EffectRuntime.sync(() => pending.delete(request.id))))
          return item
        }),
      )

    const ask = EffectRuntime.fn("PermissionV2.ask")(function* (input: AssertInput) {
      const result = yield* evaluateInput(input)
      const value = request(input)
      if (result.effect === "ask") yield* create(value, input.agent)
      return { id: value.id, effect: result.effect }
    })

    const assert = EffectRuntime.fn("PermissionV2.assert")((input: AssertInput) =>
      EffectRuntime.uninterruptibleMask((restore) =>
        EffectRuntime.gen(function* () {
          const result = yield* evaluateInput(input)
          if (result.effect === "deny")
            return yield* new DeniedError({
              rules: relevant(input, result.rules),
              ...named(input, result.rules, "deny"),
            })
          if (result.effect === "allow") return
          if (unattended()) return yield* new UnansweredError(named(input, result.rules, "ask"))
          const item = yield* create(request(input), input.agent)
          return yield* restore(Deferred.await(item.deferred)).pipe(
            EffectRuntime.ensuring(
              EffectRuntime.sync(() => {
                pending.delete(item.request.id)
              }),
            ),
          )
        }),
      ),
    )

    const reply = EffectRuntime.fn("PermissionV2.reply")((input: ReplyInput) =>
      EffectRuntime.uninterruptible(
        EffectRuntime.gen(function* () {
          const existing = pending.get(input.requestID)
          if (!existing || existing.answering) return yield* new NotFoundError({ requestID: input.requestID })
          if (PermissionPolicy.requiresConnectConfirmation(existing.request.action)) {
            if (input.reply !== "reject" && (input.reply !== "once" || input.confirm !== true))
              return yield* new ConfirmationRequiredError({ requestID: input.requestID })
            // Claim the protected request before publishing an answer or looking up current rules.
            existing.answering = true
            yield* EffectRuntime.addFinalizer(() =>
              EffectRuntime.sync(() => {
                existing.answering = false
              }),
            )
          }
          const reply =
            input.reply === "always" &&
            !canAlwaysApprove(existing.request.action, existing.request.save, existing.request.resources)
              ? "once"
              : input.reply
          yield* events.publish(Event.Replied, {
            sessionID: existing.request.sessionID,
            requestID: existing.request.id,
            reply,
          })

          if (reply === "reject") {
            yield* Deferred.fail(
              existing.deferred,
              input.message ? new CorrectedError({ feedback: input.message }) : new RejectedError(),
            )
            pending.delete(input.requestID)
            for (const [id, item] of pending) {
              if (item.request.sessionID !== existing.request.sessionID) continue
              yield* events.publish(Event.Replied, {
                sessionID: item.request.sessionID,
                requestID: item.request.id,
                reply: "reject",
              })
              yield* Deferred.fail(item.deferred, new RejectedError())
              pending.delete(id)
            }
            return
          }

          const rules = yield* configured(existing.request.sessionID, existing.agent).pipe(
            EffectRuntime.catchTag("Session.NotFoundError", () => EffectRuntime.succeed([missingAgentPermissions])),
          )
          if (denied(existing.request, rules)) {
            yield* Deferred.fail(
              existing.deferred,
              new DeniedError({
                rules: relevant(existing.request, rules),
                ...named(existing.request, rules, "deny"),
              }),
            )
            pending.delete(input.requestID)
            return
          }

          // A computer_app "always" is published for the desktop, which keeps the grant in its own sealed store; it
          // is never saved here, so a revoke in Settings takes effect at once, and it answers only this ask.
          const save =
            reply === "always" && Boolean(existing.request.save?.length) && !isSensitiveAction(existing.request.action)
          if (save) {
            yield* saved.add({
              projectID: location.project.id,
              action: existing.request.action,
              resources: existing.request.save ?? [],
            })
          }
          yield* Deferred.succeed(existing.deferred, undefined)
          pending.delete(input.requestID)
          if (!save) return

          const rememberedRules = yield* savedRules()
          for (const [id, item] of pending) {
            const input = { ...item.request }
            const rules = yield* configured(item.request.sessionID, item.agent).pipe(
              EffectRuntime.catchTag("Session.NotFoundError", () => EffectRuntime.succeed(undefined)),
            )
            if (!rules) continue
            if (denied(input, rules) || PermissionPolicy.requiresApproval(input.action, input.save, input.resources))
              continue
            if (
              !item.request.resources.every(
                (resource) => evaluate(item.request.action, resource, ...rules, rememberedRules).effect === "allow",
              )
            )
              continue
            yield* events.publish(Event.Replied, {
              sessionID: item.request.sessionID,
              requestID: item.request.id,
              reply: "always",
            })
            yield* Deferred.succeed(item.deferred, undefined)
            pending.delete(id)
          }
        }).pipe(EffectRuntime.scoped),
      ),
    )

    const list = EffectRuntime.fn("PermissionV2.list")(function* () {
      return Array.from(pending.values(), (item) => item.request)
    })

    const get = EffectRuntime.fn("PermissionV2.get")(function* (id: ID) {
      return pending.get(id)?.request
    })

    const forSession = EffectRuntime.fn("PermissionV2.forSession")(function* (sessionID: SessionV2.ID) {
      return Array.from(pending.values(), (item) => item.request).filter((request) => request.sessionID === sessionID)
    })

    return Service.of({ deniedResources, allowedResources, ask, assert, reply, get, forSession, list })
  }),
)

export const locationLayer = layer.pipe(Layer.provideMerge(AgentV2.locationLayer))

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [EventV2.node, Location.node, AgentV2.node, SessionStore.node, PermissionSaved.node, Database.node],
})
