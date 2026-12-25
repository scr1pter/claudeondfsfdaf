import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { InstanceState } from "@/effect/instance-state"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { Deferred, Effect, Layer, Context } from "effect"
import os from "os"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { PermissionV2 } from "@vectordevai/core/permission"
import { holdbackSpelling } from "@vectordevai/core/review/permission"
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
  /** The line of more than one command that a rule asks about, beside its commands (counted). */
  line?: string
  deferred: Deferred.Deferred<Answer, PermissionV1.RejectedError | PermissionV1.CorrectedError>
}

interface State {
  pending: Map<PermissionV1.ID, PendingEntry>
  approved: PermissionV1.Rule[]
}

export function evaluate(permission: string, pattern: string, ...rulesets: PermissionV1.Ruleset[]): PermissionV1.Rule {
  const command = PermissionPolicy.commandPattern(permission, pattern)
  // A rule that asks before a file is read, or refuses it, means the file in any case: `.ENV` is `.env` on some disks.
  const folded = permission === "read" ? holdbackSpelling(command) : command
  const rule = rulesets
    .flat()
    .findLast(
      (rule) =>
        Wildcard.match(permission, rule.permission) &&
        (Wildcard.match(command, rule.pattern) ||
          (rule.action !== "allow" && Wildcard.match(folded, rule.pattern)) ||
          (rule.action === "deny" && PermissionV2.holdsFolder(permission, command, rule.pattern))),
    ) ?? {
    action: "ask" as const,
    permission,
    pattern: "*",
  }
  // A shell statement the scan cannot fully read is allowed only by a rule written for it, never by a wildcard such as
  // "*" or "*--version", whether configured or approved with "always".
  if (rule.action === "allow" && command.startsWith(UNREAD) && !unread(rule.pattern)) return { ...rule, action: "ask" }
  return rule
}

const unread = (pattern: string) => pattern.startsWith(UNREAD.trim())

// Which patterns of one permission the folder's "always" answers allow. A search asks for thousands of files, and an
// answer may have saved as many, so a name saved as it stands is looked up rather than compared with each. A command
// line that gives input to one of its commands, or that a changed shell reads (metadata.fed, shell.ts), is answered by
// none: they were for the command without it.
function answered(
  request: Pick<PermissionV1.Request, "permission" | "patterns" | "metadata">,
  approved: PermissionV1.Ruleset,
) {
  if (request.metadata?.fed) return () => false
  const rules = approved.filter((rule) => Wildcard.match(request.permission, rule.permission))
  const line = request.permission === ShellID.ToolID ? PermissionPolicy.whole(request) : undefined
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

// Whether an "always" was for this very line of more than one command. One for a command in it says nothing of the line.
const remembered = (line: string, approved: PermissionV1.Ruleset) =>
  approved.some((rule) => rule.permission === ShellID.ToolID && rule.pattern === line)

/**
 * What a request is answered for: its patterns, and a line of more than one command where a rule is about such a line,
 * though none of its commands fits that rule alone.
 */
export function counted(
  request: Pick<PermissionV1.Request, "permission" | "patterns" | "metadata">,
  ruleset: PermissionV1.Ruleset,
) {
  const line = request.permission === ShellID.ToolID ? request.metadata?.command : undefined
  const whole =
    typeof line === "string" &&
    ruleset.some(
      (rule) =>
        rule.action !== "allow" &&
        /[|&;\n]/.test(rule.pattern) &&
        Wildcard.match(request.permission, rule.permission) &&
        Wildcard.match(line, rule.pattern),
    )
  return whole ? [...request.patterns, line] : request.patterns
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
        let needsAsk = PermissionPolicy.requiresApproval(request.permission, request.always, request.patterns)
        const asking: { pattern: string; named: boolean }[] = []
        const known = answered(request, approved)
        // A question about a search can name tens of thousands of files.
        const requested = new Set(request.patterns)
        const allowed = (pattern: string) =>
          requested.has(pattern) ? known(pattern) : !request.metadata?.fed && remembered(pattern, approved)
        // The rules for a file by name, which count here also where a later one asks for every file.
        const names = (written ?? ruleset).filter((rule) => rule.pattern !== "*")

        for (const pattern of counted(request, ruleset)) {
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
        const line = asking.find((item) => !requested.has(item.pattern))?.pattern
        const info: PermissionV1.Request = {
          id,
          sessionID: request.sessionID,
          permission: request.permission,
          // A search reads many files at once: the question names those that need an answer, not the ones a rule allows.
          // One about a link names the link too, which is the name the person knows.
          patterns:
            request.permission === "read" && asking.length > 0 && !PermissionPolicy.readLink(request)
              ? asking.map((item) => item.pattern)
              : request.patterns,
          // The list of waiting requests is JSON, and one field a tool left undefined fails the whole answer: a window
          // that loads then would show no request of the folder, and the agent would wait for good.
          metadata: JSON.parse(JSON.stringify(request.metadata ?? {})),
          // Where a rule asks for one of the files by name (`.env`, a folder in the user's config), "Allow always" is
          // for the files of this question and not for any file (`*`). Such a file is saved only when the question is
          // about it alone, and a name with a wildcard of its own never is.
          always: [
            ...(asking.some((item) => item.named)
              ? request.always.flatMap((item) =>
                  item === "*"
                    ? asking
                        .filter((file) => (asking.length === 1 || !file.named) && !/[*?]/.test(file.pattern))
                        .map((file) => file.pattern)
                    : [item],
                )
              : request.always),
            // A question about a line is about that very line as well. A wildcard saved with it would be any text.
            ...(line !== undefined && request.always.length > 0 && !request.always.includes(line) && !/[*?]/.test(line)
              ? [line]
              : []),
          ],
          tool: request.tool,
        }
        yield* Effect.logInfo("asking", { id, permission: info.permission, patterns: info.patterns })

        const deferred = yield* Deferred.make<Answer, PermissionV1.RejectedError | PermissionV1.CorrectedError>()
        pending.set(id, { info, deferred, line })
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
        if (item.line !== undefined && !remembered(item.line, approved)) continue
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
  if (pattern.startsWith("~/") || (process.platform === "win32" && pattern.startsWith("~\\")))
    return os.homedir() + pattern.slice(1)
  if (pattern === "~") return os.homedir()
  if (pattern.startsWith("$HOME/")) return os.homedir() + pattern.slice(5)
  if (pattern.startsWith("$HOME")) return os.homedir() + pattern.slice(5)
  return pattern
}

// A folder in the one spelling folders are asked about: `~/private/`, `~//private` and `~/./private` are `~/private`.
// Behind a wildcard the slash counts: `~/clients/*/` is what lies in each folder there, and `~/clients/*` all of it.
// Behind `**` it does not, as that takes in the folder before it: `~/clients/**/` is all of `~/clients`.
function folder(pattern: string) {
  const slash = process.platform === "win32" ? "[\\\\/]" : "/"
  const single = pattern.replace(new RegExp(`(?<=.)(${slash})(?:\\.?${slash})+`, "g"), "$1")
  if (new RegExp(`${slash}\\*\\*${slash}$`).test(single)) return single.slice(0, -1)
  if (new RegExp(`[*?][^\\\\/]*${slash}$`).test(single)) return `${single}*`
  return /^(?:\w:)?[\\/]?$/.test(single) ? single : single.replace(new RegExp(`${slash}$`), "")
}

export function fromConfig(permission: ConfigPermissionV1.Info) {
  const ruleset: PermissionV1.Rule[] = []
  for (const [key, value] of Object.entries(permission)) {
    if (typeof value === "string") {
      ruleset.push({ permission: key, action: value, pattern: "*" })
      continue
    }
    ruleset.push(
      ...Object.entries(value).map(([pattern, action]) => ({
        permission: key,
        pattern: key === "external_directory" ? folder(expand(pattern)) : expand(pattern),
        action,
      })),
    )
  }
  return ruleset
}

export function merge(...rulesets: PermissionV1.Ruleset[]): PermissionV1.Rule[] {
  return rulesets.flat()
}

// What a company says beside an agent's rules, by a rule that stands in that agent's list alone.
const companies = new WeakMap<PermissionV1.Rule, PermissionV1.Ruleset>()

/** An agent's rules, held in `company` already, which `joined` holds in it behind a session's own rules as well. */
export function keep(rules: PermissionV1.Ruleset, company: PermissionV1.Ruleset): PermissionV1.Rule[] {
  const last = rules.at(-1)
  if (!last || company.every((rule) => rule.action !== "deny")) return merge(rules)
  const mark = { ...last }
  companies.set(mark, company)
  return [...rules.slice(0, -1), mark]
}

/** The rules of a session: its agent's, then its own, none of which lifts what the company refuses (`keep`). */
export function joined(rules: PermissionV1.Ruleset, session: PermissionV1.Ruleset = []): PermissionV1.Rule[] {
  const own = session.filter((rule) => rule.action !== "deny")
  const mark = own.length > 0 ? rules.findLast((rule) => companies.has(rule)) : undefined
  const company = mark ? companies.get(mark)! : []
  const refused = company.flatMap((rule) =>
    rule.action === "deny" ? reach(rule).map((pattern) => ({ rule, pattern: holdbackSpelling(pattern) })) : [],
  )
  const sharing = Wildcard.sharing(refused.map((item) => item.pattern))
  const lifts = own.some((rule) =>
    sharing(holdbackSpelling(rule.pattern)).some(
      (at) =>
        Wildcard.overlap(refused[at]!.rule.permission, rule.permission)?.length !== 0 &&
        Wildcard.overlap(refused[at]!.pattern, holdbackSpelling(rule.pattern))?.length !== 0,
    ),
  )
  return lifts ? hold(merge(rules, session), company) : merge(rules, session)
}

/**
 * An agent's rules with what a company denies after them, so no rule of theirs lifts it. What the company leaves out of
 * a deny again is decided by the agent's rules, as it was: they are repeated there for that part alone.
 */
export function hold(rules: PermissionV1.Ruleset, company: PermissionV1.Ruleset): PermissionV1.Rule[] {
  const first = company.findIndex((rule) => rule.action === "deny")
  if (first === -1) return merge(rules)
  // What the agent refuses with no later rule of its own on the same is refused, whatever the company says: once at the
  // end does for all parts.
  const refused = lasting(rules)
  const needed = finder(rules.filter((rule) => !refused.has(rule)))
  const decided = covering([...refused])
  const listed = inList(rules, refused, company)
  // The parts of the company's list that stand behind the agent's rules so far.
  const behind = new Set<number>()
  const reached = company.flatMap((rule, at) =>
    reach(rule).map((pattern) => ({ at, pattern: holdbackSpelling(pattern) })),
  )
  const sharing = Wildcard.sharing(reached.map((item) => item.pattern))
  const covered = (pattern: string) =>
    sharing(pattern).some(
      (place) => behind.has(reached[place]!.at) && Wildcard.overlap(reached[place]!.pattern, pattern)?.length !== 0,
    )
  return merge(
    rules,
    company.flatMap((part, at) => {
      if (at < first) return []
      if (part.action !== "deny" && decided(part)) return []
      const own = part.action === "deny" ? undefined : listed(part, at)
      // With nothing of the company's behind them on the same, the agent's rules answer for this part as they are.
      if (own && !covered(holdbackSpelling(part.pattern))) return []
      behind.add(at)
      if (part.action === "deny") return [part]
      if (own) return [part, ...own.flatMap((rule) => within(rule, part, () => company.slice(0, at)))]
      // What the agent refuses first is refused before this part already. Repeated, a folder would take in what is in it.
      const said = needed(part)
      const lifted = said.findIndex((rule) => rule.action !== "deny")
      if (lifted === -1) return []
      const known = parts.get(part) ?? new WeakMap<PermissionV1.Rule, PermissionV1.Rule[]>()
      parts.set(part, known)
      return said.slice(lifted).flatMap((rule) => {
        const left = known.get(rule) ?? within(rule, part, () => company.slice(0, at))
        known.set(rule, left)
        return left
      })
    }),
    [...refused],
  )
}

// An agent's rules hold the company's list already. What came before a part of it there is decided by that part, and
// the parts after it come in their turn, so with the part only the agent's own rules after it are repeated, from the
// first that says something else. A file means more than one spelling where the company's rules have capitals: there
// this finds none.
function inList(rules: PermissionV1.Ruleset, refused: Set<PermissionV1.Rule>, company: PermissionV1.Ruleset) {
  const same = (rule: PermissionV1.Rule) => JSON.stringify([rule.permission, rule.pattern, rule.action])
  const places = new Map(rules.map((rule, at) => [same(rule), at]))
  const list = new Map(company.map((rule, at) => [same(rule), at]))
  const own = rules.flatMap((rule, at) => (refused.has(rule) ? [] : [{ rule, at, listed: list.get(same(rule)) ?? -1 }]))
  const reads = (rule: PermissionV1.Rule) => Wildcard.match("read", rule.permission)
  const capitals = company.some((rule) => reads(rule) && holdbackSpelling(rule.pattern) !== rule.pattern)
  return (part: PermissionV1.Rule, at: number) => {
    const place = places.get(same(part))
    if (place === undefined || (capitals && reads(part))) return undefined
    const next = own.filter((item) => item.at > place && item.listed < at)
    const other = next.findIndex(
      // Two allows say the same, but for a statement that cannot be read (evaluate).
      (item) => item.rule.action !== part.action || unread(item.rule.pattern) || unread(part.pattern),
    )
    return other === -1 ? [] : next.slice(other).map((item) => item.rule)
  }
}

// Whether one of some refusals is for all that another rule names, such as a site of a company's list.
function covering(refused: PermissionV1.Ruleset) {
  const sharing = Wildcard.sharing(refused.map((rule) => rule.pattern))
  return (part: PermissionV1.Rule) =>
    sharing(part.pattern).some(
      (at) =>
        Wildcard.covers(refused[at]!.pattern, part.pattern) &&
        Wildcard.covers(refused[at]!.permission, part.permission),
    )
}

/**
 * A folder outside that is refused by its name alone is refused with what is in it (PermissionV2.holdsFolder). A pattern
 * that ends in "*" names that already.
 */
export const reach = (rule: PermissionV1.Rule) =>
  rule.action === "deny" && !rule.pattern.endsWith("*") && Wildcard.match("external_directory", rule.permission)
    ? [rule.pattern, `${rule.pattern.replace(/[\\/]+$/, "")}/*`]
    : [rule.pattern]

// The refusals that no later rule of the same list lifts for any call, in any letter case. A list of sites has hundreds
// that have next to nothing in common, such as "https://*.one.example/*" and "https://*.two.example/*": there only a
// rule for part of the same site or for more than it lifts one.
function lasting(rules: PermissionV1.Ruleset) {
  const others = rules.flatMap((rule, at) =>
    rule.action === "deny" ? [] : [{ at, permission: rule.permission, pattern: holdbackSpelling(rule.pattern) }],
  )
  const sharing = Wildcard.sharing(others.map((other) => other.pattern))
  const last = others.at(-1)?.at ?? -1
  return new Set(
    rules.filter((rule, at) => {
      if (rule.action !== "deny") return false
      if (at > last) return true
      return reach(rule).every((pattern) => {
        const own = holdbackSpelling(pattern)
        const near = sharing(own)
          .map((place) => others[place]!)
          .filter((other) => Wildcard.overlap(rule.permission, other.permission)?.length !== 0)
        return near.every(
          (other) =>
            other.at < at ||
            (near.length > 50 && own.includes("://") && other.pattern.includes("://")
              ? !Wildcard.covers(own, other.pattern) && !Wildcard.covers(other.pattern, own)
              : Wildcard.overlap(own, other.pattern)?.length === 0),
        )
      })
    }),
  )
}

// Finds the rules that say something for one part: from the last one for all of it, and no allow while all of it is
// allowed. An agent's rules hold the company's list too, so a list of sites would repeat itself for each of its sites,
// and each would be looked for among all others. A part with capitals keeps all, since a file means more than one
// spelling there.
function finder(rules: PermissionV1.Ruleset) {
  const key = (rule: PermissionV1.Rule) =>
    JSON.stringify([Wildcard.spelled(rule.permission), Wildcard.spelled(rule.pattern)])
  const places = new Map(rules.map((rule, at) => [key(rule), at]))
  const others = rules.flatMap((rule, at) => (rule.action !== "allow" || unread(rule.pattern) ? [{ rule, at }] : []))
  const covers = (rule: PermissionV1.Rule, part: PermissionV1.Rule) =>
    Wildcard.covers(rule.pattern, part.pattern) && Wildcard.covers(rule.permission, part.permission)
  const reached = rules.flatMap((rule, at) =>
    reach(rule).map((pattern) => ({ at, pattern: holdbackSpelling(pattern) })),
  )
  const sharing = Wildcard.sharing(reached.map((item) => item.pattern))
  return (part: PermissionV1.Rule) => {
    if (holdbackSpelling(part.pattern) !== part.pattern) return rules
    const same = places.get(key(part))
    const whole =
      same === undefined
        ? rules.findLastIndex((rule) => covers(rule, part))
        : (others.findLast((item) => item.at > same && covers(item.rule, part))?.at ?? same)
    if (whole === -1) return rules
    const next = others.find((item) => item.at >= whole)?.at
    if (next === undefined) return [rules[whole]!]
    const near = new Set(sharing(part.pattern).map((place) => reached[place]!.at))
    return [...(next > whole ? [rules[whole]!] : []), ...[...near].filter((at) => at >= next).map((at) => rules[at]!)]
  }
}

// Agents share most of their rules, and a list of sites holds thousands, so each is worked out once.
const parts = new WeakMap<PermissionV1.Rule, WeakMap<PermissionV1.Rule, PermissionV1.Rule[]>>()

// What is left of a rule in the part another one names, which the company's `earlier` rules come before. Where two
// patterns have too many wildcards to work that out, the part keeps the company's deny.
function within(
  rule: PermissionV1.Rule,
  part: PermissionV1.Rule,
  earlier: () => PermissionV1.Ruleset,
): PermissionV1.Rule[] {
  const permissions = Wildcard.overlap(rule.permission, part.permission)
  if (permissions?.length === 0) return []
  const patterns = Wildcard.overlap(rule.pattern, part.pattern)
  const outside = permissions?.some((permission) => Wildcard.match("external_directory", permission))
  const inside = outside
    ? reach(rule)
        .slice(1)
        .map((pattern) => Wildcard.overlap(pattern, part.pattern))
    : []
  if (!permissions || !patterns || inside.includes(undefined))
    return rule.action === "allow" ? [] : [{ ...part, action: "deny" }]
  // A rule that refuses a file or asks for it means it in any case (evaluate), so also where the part has capitals. The
  // part does not name it in small letters, so what the company refuses of it before holds there.
  const folded = holdbackSpelling(part.pattern)
  const reads = permissions.some((permission) => Wildcard.match("read", permission))
  const files = reads && folded !== part.pattern && rule.action !== "allow"
  // A part in small letters that asks for a file means it in any case too, so also one the agent's rule spells with
  // capitals: that rule is repeated as it is. Where the part has only some of its files, a refusal is repeated for those.
  const own = holdbackSpelling(rule.pattern)
  const whole = Wildcard.covers(folded, own)
  const capitals =
    reads &&
    part.action === "ask" &&
    folded === part.pattern &&
    own !== rule.pattern &&
    (whole || rule.action === "deny")
  return [
    ...(capitals
      ? (whole ? [rule.pattern] : (Wildcard.overlap(own, folded) ?? [folded])).map((pattern) => ({
          permission: "read",
          pattern,
          action: rule.action,
        }))
      : []),
    ...(files
      ? (Wildcard.overlap(rule.pattern, folded) ?? [folded]).flatMap((small) => [
          { permission: "read", pattern: small, action: rule.action },
          ...earlier()
            .filter((other) => other.action === "deny" && Wildcard.match("read", other.permission))
            .flatMap((other) => Wildcard.overlap(holdbackSpelling(other.pattern), small) ?? [small])
            .map((pattern) => ({ permission: "read", pattern, action: "deny" as const })),
        ])
      : []),
    ...inside.flatMap((found) =>
      (found ?? []).map((pattern) => ({ permission: "external_directory", pattern, action: rule.action })),
    ),
    ...permissions.flatMap((permission) =>
      patterns.map((pattern) => ({
        permission,
        pattern,
        // An allow not written for a statement that cannot be read asks there (evaluate), however the part spells it.
        action: rule.action === "allow" && unread(pattern) && !unread(rule.pattern) ? ("ask" as const) : rule.action,
      })),
    ),
  ]
}

/** The tools no call of which would be allowed or asked for, so the model is not offered them. */
/** Every rule that denies this permission, or that asks about something it names. */
export function held(ruleset: PermissionV1.Ruleset, permission: string) {
  return ruleset.filter(
    (rule) =>
      Wildcard.match(permission, rule.permission) &&
      (rule.action === "deny" || (rule.action === "ask" && rule.pattern !== "*")),
  )
}

export function disabled(tools: string[], ruleset: PermissionV1.Ruleset): Set<string> {
  const edits = ["edit", "write", "apply_patch"]
  const reads = ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]
  return new Set(
    tools.filter((tool) => {
      const permission = edits.includes(tool) ? "edit" : reads.includes(tool) ? "read" : tool
      const rules = ruleset.filter((rule) => Wildcard.match(permission, rule.permission))
      const whole = rules.findLastIndex((rule) => rule.pattern === "*")
      if (rules[whole]?.action !== "deny") return false
      return rules
        .slice(whole + 1)
        .every(
          (rule, at, later) =>
            rule.action === "deny" ||
            later.slice(at + 1).some((deny) => deny.action === "deny" && Wildcard.covers(deny.pattern, rule.pattern)),
        )
    }),
  )
}

export const node = LayerNode.make({ service: Service, layer: layer, deps: [EventV2Bridge.node] })

export * as Permission from "."
