import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { InstanceState } from "@/effect/instance-state"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { Deferred, Effect, Layer, Context } from "effect"
import os from "os"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { PermissionV2 } from "@vectordevai/core/permission"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { EventV2Bridge } from "@/event-v2-bridge"
import { ShellID } from "@/tool/shell/id"
import { UNREAD } from "@/tool/shell/unread"
import { TaskPlace } from "@/task/place"

export const Event = PermissionV1.Event

/** How the person answered an ask: "once" or "always". A rule that allows without a prompt has no answer. */
export type Answer = "once" | "always"
/** The feedback a permission request no one answered in time is declined with (`sizing.subagents.ask_timeout`). */
export const TIMED_OUT =
  "No one answered this permission request in time, so it was declined. Do not retry it or work around it; continue without it and say so in your report."

export interface Interface {
  /**
   * Resolves with the person's answer, or `undefined` when a rule allowed the request without a prompt. `written` are
   * the rules of the settings, the agent and the session where `ruleset` holds more than those: in Manual it also has a
   * question for each file, which names no file the person named.
   */
  readonly ask: (
    input: PermissionV1.AskInput & { readonly written?: PermissionV1.Ruleset },
  ) => Effect.Effect<Answer | undefined, PermissionV1.Error>
  readonly reply: (
    input: PermissionV1.ReplyInput,
  ) => Effect.Effect<void, PermissionV1.NotFoundError | PermissionV2.ConfirmationRequiredError>
  /**
   * Declines one unanswered request that timed out with `CorrectedError({ feedback: message })`. Unlike a rejection it
   * leaves the session's other requests pending. Returns whether it was still pending.
   */
  readonly expire: (requestID: string, message: string) => Effect.Effect<boolean>
  readonly list: () => Effect.Effect<ReadonlyArray<PermissionV1.Request>>
  /** Nonstarting preflight for internal unattended work; an absent implementation always refuses that work. */
  readonly canAllow?: (input: PermissionV1.AskInput) => Effect.Effect<boolean>
  /**
   * The allow rules "always" replies added for this instance's folder since Vector started. A computer permission's
   * reply is never among them.
   */
  readonly approved: () => Effect.Effect<ReadonlyArray<PermissionV1.Rule>>
  /** Forgets this folder's "always" answer for one permission and pattern, so it asks again. Returns whether it held. */
  readonly forget: (rule: { permission: string; pattern: string }) => Effect.Effect<boolean>
  /**
   * Takes over what the person's settings say about single sites, all of it in the file's order, for every folder. One
   * that asks or refuses holds at once, also in a run that keeps its earlier rules until it ends. Those in `named` were
   * just chosen, and take back the "always" answers given for the site.
   */
  readonly settle: (
    rules: ReadonlyArray<PermissionV1.Rule>,
    named: ReadonlyArray<PermissionV1.Rule>,
  ) => Effect.Effect<void>
}

interface PendingEntry {
  info: PermissionV1.Request
  deferred: Deferred.Deferred<Answer, PermissionV1.RejectedError | PermissionV1.CorrectedError>
}

interface State {
  pending: Map<PermissionV1.ID, PendingEntry>
  approved: PermissionV1.Rule[]
}

export function evaluate(permission: string, pattern: string, ...rulesets: PermissionV1.Ruleset[]): PermissionV1.Rule {
  const command = PermissionPolicy.commandPattern(permission, pattern)
  const rule = rulesets
    .flat()
    .findLast((rule) => Wildcard.match(permission, rule.permission) && Wildcard.match(command, rule.pattern)) ?? {
    action: "ask" as const,
    permission,
    pattern: "*",
  }
  // A shell statement the scan cannot fully read is allowed only by a rule written for it, never by a wildcard such as
  // "*" or "*--version", whether configured or approved with "always".
  if (rule.action === "allow" && command.startsWith(UNREAD) && !rule.pattern.startsWith(UNREAD.trim()))
    return { ...rule, action: "ask" }
  return rule
}

// The whole line of a command that is of more than plain words, runs in another folder or may read past this one
// (metadata.exact, shell.ts). Only an "always" for the same line answers it, and the question shows that line.
function whole(request: Pick<PermissionV1.Request, "permission" | "metadata">) {
  const line = request.permission === ShellID.ToolID ? request.metadata?.exact : undefined
  return typeof line === "string" ? line : undefined
}

// Which patterns of one permission the folder's "always" answers allow. A search asks for thousands of files, and an
// answer may have saved as many, so a name saved as it stands is looked up rather than compared with each. A command
// line that gives input to one of its commands (metadata.fed, shell.ts) is answered by none: they were for the command
// without it.
function answered(request: Pick<PermissionV1.Request, "permission" | "metadata">, approved: PermissionV1.Ruleset) {
  if (request.metadata?.fed) return () => false
  const rules = approved.filter((rule) => Wildcard.match(request.permission, rule.permission))
  const line = whole(request)
  // In a saved rule `*` and `?` stand for any characters, so none is the text of a line that has one.
  if (line) return () => !/[*?]/.test(line) && rules.some((rule) => rule.pattern === line)
  // Spelled as Wildcard.match compares them, but for a command, where a backslash is no slash.
  const spelled = (text: string) => {
    if (request.permission === ShellID.ToolID) return text
    const name = text.replaceAll("\\", "/")
    return process.platform === "win32" ? name.toLowerCase() : name
  }
  const names = new Set(rules.filter((rule) => !/[*?]/.test(rule.pattern)).map((rule) => spelled(rule.pattern)))
  const wide = rules.filter((rule) => /[*?]/.test(rule.pattern))
  return (pattern: string) =>
    names.has(spelled(pattern)) || evaluate(request.permission, pattern, wide).action === "allow"
}

export class Service extends Context.Service<Service, Interface>()("@vector/Permission") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    // "Allow always" lasts until Vector quits. The rules are kept here by folder rather than in the instance state, so
    // a folder that reloads (a settings change, a trust or prompt-file approval) keeps them.
    const approvals = new Map<string, PermissionV1.Rule[]>()
    // What the person's own config says about single sites, in its order.
    const settled: { rules: ReadonlyArray<PermissionV1.Rule> } = { rules: [] }
    // What the rules in force say. A settled one only tightens them: a site it allows is left to the run's own rules.
    const current = (permission: string, pattern: string, ruleset: PermissionV1.Ruleset) => {
      const own = evaluate(permission, pattern, ruleset)
      const latest = settled.rules.findLast(
        (rule) => rule.permission === permission && Wildcard.match(pattern, rule.pattern),
      )
      return latest && latest.action !== "allow" && own.action !== "deny" ? latest : own
    }
    const state = yield* InstanceState.make<State>(
      Effect.fn("Permission.state")(function* (ctx) {
        const approved = approvals.get(ctx.directory) ?? []
        approvals.set(ctx.directory, approved)
        const state = {
          pending: new Map<PermissionV1.ID, PendingEntry>(),
          approved,
        }

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            for (const item of state.pending.values()) {
              yield* Deferred.fail(item.deferred, new PermissionV1.RejectedError())
            }
            state.pending.clear()
          }),
        )

        return state
      }),
    )

    const ask = Effect.fn("Permission.ask")(
      function* (input: Parameters<Interface["ask"]>[0]) {
        const { approved, pending } = yield* InstanceState.get(state)
        const { ruleset, written, ...request } = input
        const line = whole(request)
        let needsAsk = PermissionPolicy.requiresApproval(request.permission, request.always, request.patterns)
        const asking: { pattern: string; named: boolean }[] = []
        const allowed = answered(request, approved)
        // The rules for a file by name, which count here also where a later one asks for every file.
        const names = (written ?? ruleset).filter((rule) => rule.pattern !== "*")

        for (const pattern of request.patterns) {
          // Approvals are shared by every session in the instance and come last, so on their own they would override a
          // session's deny (plan mode, a review session). They may only turn an ask into an allow.
          const own = current(request.permission, pattern, ruleset)
          const rule = own.action === "ask" && allowed(pattern) ? { ...own, action: "allow" as const } : own
          yield* Effect.logInfo("evaluated", { permission: request.permission, pattern, action: rule })
          if (rule.action === "deny") {
            return yield* new PermissionV1.DeniedError({
              ruleset: ruleset.filter((rule) => Wildcard.match(request.permission, rule.permission)),
              permission: request.permission,
              pattern,
            })
          }
          if (rule.action === "allow") continue
          needsAsk = true
          const name = evaluate(request.permission, pattern, names)
          asking.push({ pattern, named: name.action === "ask" && name.pattern !== "*" })
        }

        if (!needsAsk) return undefined

        const id = request.id ?? PermissionV1.ID.ascending()
        const info: PermissionV1.Request = {
          id,
          sessionID: request.sessionID,
          permission: request.permission,
          // A search reads many files at once: the question names those that need an answer, not the ones a rule allows.
          // The rules were asked about each command of a line, but one that is answered as a whole is shown as a whole.
          patterns: line
            ? [
                line,
                ...request.patterns.filter((item) => item.startsWith(PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX)),
              ]
            : request.permission === "read" && asking.length > 0
              ? asking.map((item) => item.pattern)
              : request.patterns,
          // The list of waiting requests is JSON, and one field a tool left undefined fails the whole answer: a window
          // that loads then would show no request of the folder, and the agent would wait for good.
          metadata: JSON.parse(JSON.stringify(request.metadata ?? {})),
          // Where a rule asks for one of the files by name (`.env`, a folder in the user's config), "Allow always" is
          // for the files of this question and not for any file (`*`). Such a file is saved only when the question is
          // about it alone, and a name with a wildcard of its own never is.
          always: asking.some((item) => item.named)
            ? request.always.flatMap((item) =>
                item === "*"
                  ? asking
                      .filter((file) => (asking.length === 1 || !file.named) && !/[*?]/.test(file.pattern))
                      .map((file) => file.pattern)
                  : [item],
              )
            : request.always,
          tool: request.tool,
        }
        yield* Effect.logInfo("asking", { id, permission: info.permission, patterns: info.patterns })

        const deferred = yield* Deferred.make<Answer, PermissionV1.RejectedError | PermissionV1.CorrectedError>()
        pending.set(id, { info, deferred })
        yield* events.publish(Event.Asked, info)
        return yield* Deferred.await(deferred).pipe(
          // A stopped asker withdraws its request so clients do not show a stale prompt.
          Effect.onInterrupt(() =>
            pending.has(id)
              ? events.publish(Event.Replied, { sessionID: info.sessionID, requestID: id, reply: "reject" })
              : Effect.void,
          ),
          Effect.ensuring(
            Effect.sync(() => {
              pending.delete(id)
            }),
          ),
        )
      },
      (effect, input) => TaskPlace.atHome(input.sessionID)(effect),
    )

    const reply = Effect.fn("Permission.reply")(function* (input: PermissionV1.ReplyInput) {
      const { approved, pending } = yield* InstanceState.get(state)
      const existing = pending.get(input.requestID)
      if (!existing) return yield* new PermissionV1.NotFoundError({ requestID: input.requestID })
      if (
        PermissionPolicy.requiresConnectConfirmation(existing.info.permission) &&
        input.reply !== "reject" &&
        (input.reply !== "once" || input.confirm !== true)
      )
        return yield* new PermissionV2.ConfirmationRequiredError({ requestID: input.requestID })
      const reply =
        input.reply === "always" &&
        !PermissionV2.canAlwaysApprove(existing.info.permission, existing.info.always, existing.info.patterns)
          ? "once"
          : input.reply

      pending.delete(input.requestID)
      yield* events.publish(Event.Replied, {
        sessionID: existing.info.sessionID,
        requestID: existing.info.id,
        reply,
      })

      if (reply === "reject") {
        yield* Deferred.fail(
          existing.deferred,
          input.message
            ? new PermissionV1.CorrectedError({ feedback: input.message })
            : new PermissionV1.RejectedError(),
        )

        for (const [id, item] of pending.entries()) {
          if (item.info.sessionID !== existing.info.sessionID) continue
          pending.delete(id)
          yield* events.publish(Event.Replied, {
            sessionID: item.info.sessionID,
            requestID: item.info.id,
            reply: "reject",
          })
          yield* Deferred.fail(item.deferred, new PermissionV1.RejectedError())
        }
        return
      }

      yield* Deferred.succeed(existing.deferred, reply)
      if (reply === "once") return
      // The desktop keeps a computer grant in its own sealed store, so a revoke in Settings takes effect at once. The
      // engine never remembers one: an "always" reply to a computer permission answers only this ask.
      if (existing.info.permission.startsWith("computer_")) return

      for (const pattern of existing.info.always) {
        approved.push({
          permission: existing.info.permission,
          pattern,
          action: "allow",
        })
      }

      for (const [id, item] of pending.entries()) {
        if (item.info.sessionID !== existing.info.sessionID) continue
        if (PermissionPolicy.requiresApproval(item.info.permission, item.info.always, item.info.patterns)) continue
        if (!item.info.patterns.every(answered(item.info, approved))) continue
        pending.delete(id)
        yield* events.publish(Event.Replied, {
          sessionID: item.info.sessionID,
          requestID: item.info.id,
          reply: "always",
        })
        yield* Deferred.succeed(item.deferred, "always")
      }
    })

    const expire = Effect.fn("Permission.expire")(function* (requestID: string, message: string) {
      const { pending } = yield* InstanceState.get(state)
      const existing = pending.get(requestID as PermissionV1.ID)
      if (!existing) return false
      pending.delete(existing.info.id)
      yield* Effect.logInfo("expired", { requestID })
      yield* events.publish(Event.Replied, {
        sessionID: existing.info.sessionID,
        requestID: existing.info.id,
        reply: "reject",
      })
      yield* Deferred.fail(existing.deferred, new PermissionV1.CorrectedError({ feedback: message }))
      return true
    })

    const list = Effect.fn("Permission.list")(function* () {
      const pending = (yield* InstanceState.get(state)).pending
      return Array.from(pending.values(), (item) => item.info)
    })

    const canAllow = Effect.fn("Permission.canAllow")(
      function* (input: PermissionV1.AskInput) {
        if (PermissionPolicy.requiresApproval(input.permission, input.always, input.patterns)) return false
        const data = yield* InstanceState.get(state)
        const allowed = answered(input, data.approved)
        return input.patterns.every((pattern) => {
          const own = current(input.permission, pattern, input.ruleset)
          return own.action === "allow" || (own.action === "ask" && allowed(pattern))
        })
      },
      (effect, input) => TaskPlace.atHome(input.sessionID)(effect),
    )

    const approvedRules = Effect.fn("Permission.approved")(function* () {
      return [...(yield* InstanceState.get(state)).approved]
    })

    const forget = Effect.fn("Permission.forget")(function* (rule: { permission: string; pattern: string }) {
      const approved = (yield* InstanceState.get(state)).approved
      const kept = approved.filter((item) => item.permission !== rule.permission || item.pattern !== rule.pattern)
      if (kept.length === approved.length) return false
      // The array is the folder's entry in `approvals`, so it is changed in place.
      approved.splice(0, approved.length, ...kept)
      return true
    })

    const settle = Effect.fn("Permission.settle")(function* (
      rules: ReadonlyArray<PermissionV1.Rule>,
      named: ReadonlyArray<PermissionV1.Rule>,
    ) {
      settled.rules = rules
      const tighter = named.filter((rule) => rule.action !== "allow")
      // Each array is changed in place: a loaded folder's state holds the same one.
      for (const approved of approvals.values())
        approved.splice(
          0,
          approved.length,
          ...approved.filter(
            (item) =>
              !tighter.some(
                (rule) => rule.permission === item.permission && Wildcard.match(item.pattern, rule.pattern),
              ),
          ),
        )
    })

    return Service.of({ ask, reply, expire, list, canAllow, approved: approvedRules, forget, settle })
  }),
)

function expand(pattern: string): string {
  if (pattern.startsWith("~/")) return os.homedir() + pattern.slice(1)
  if (pattern === "~") return os.homedir()
  if (pattern.startsWith("$HOME/")) return os.homedir() + pattern.slice(5)
  if (pattern.startsWith("$HOME")) return os.homedir() + pattern.slice(5)
  return pattern
}

export function fromConfig(permission: ConfigPermissionV1.Info) {
  const ruleset: PermissionV1.Rule[] = []
  for (const [key, value] of Object.entries(permission)) {
    if (typeof value === "string") {
      ruleset.push({ permission: key, action: value, pattern: "*" })
      continue
    }
    ruleset.push(
      ...Object.entries(value).map(([pattern, action]) => ({ permission: key, pattern: expand(pattern), action })),
    )
  }
  return ruleset
}

export function merge(...rulesets: PermissionV1.Ruleset[]): PermissionV1.Rule[] {
  return rulesets.flat()
}

export function disabled(tools: string[], ruleset: PermissionV1.Ruleset): Set<string> {
  const edits = ["edit", "write", "apply_patch"]
  const reads = ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]
  return new Set(
    tools.filter((tool) => {
      const permission = edits.includes(tool) ? "edit" : reads.includes(tool) ? "read" : tool
      const rule = ruleset.findLast((rule) => Wildcard.match(permission, rule.permission))
      return rule?.pattern === "*" && rule.action === "deny"
    }),
  )
}

export const node = LayerNode.make({ service: Service, layer: layer, deps: [EventV2Bridge.node] })

export * as Permission from "."
