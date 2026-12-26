export * as PlanGuard from "./plan-guard"

import { Effect } from "effect"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { PlanHold } from "@vectordevai/core/session/plan-hold"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { Agent } from "@/agent/agent"
import { Permission } from "@/permission"
import type { InstanceContext } from "@/project/instance-context"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { isRecord } from "@/util/record"
import { PlanShell } from "./plan-shell"
import type { Session } from "./session"
import { SessionID } from "./schema"

/**
 * What keeps a planning conversation from changing anything: one strict ruleset, final after the user's rules, the
 * session's and any earlier approval, and a check of every tool call just before it runs. Both are allow-lists, so a
 * tool nobody thought of is out.
 */

/** The built-in helpers a planning conversation may start. None of them can write, and their runs are held to it. */
export const HELPERS: readonly string[] = ["explore", "review", "security"]
/** A rule in a helper's session that keeps it read-only for good, whichever agent or mode continues it. */
export const HELD: PermissionV1.Rule = PlanHold.RULE

// The tools a helper keeps. Everything else, MCP and plugin tools among them, is out, and so are language servers: they
// run the project's own programs and build files into it.
const READING = ["read", "grep", "glob", "list", "webfetch", "websearch", "skill", "bash"]
const TOOLS = {
  plan: [...READING, "question", "browser", "computer", "task", "plan_write"],
  helper: READING,
} as const
// Asked about from inside those tools. The two that act on a page or an app are denied below.
const INSIDE = [
  "external_directory",
  "doom_loop",
  "learned_skill",
  "private_network",
  "network_command",
  "unsandboxed_shell",
  "browser_external",
  // Reading an outside page asks under this one. Acting on a page is refused by `refusal`.
  "browser_interact",
  "computer_app",
  "computer_observe",
]
const COMMANDS = [
  "git diff*",
  "git status*",
  "git show*",
  "git log*",
  "gh pr view*",
  "gh pr diff*",
  "ls",
  "ls *",
  "pwd",
]
const BROWSER = new Set([
  "observe",
  "read",
  "links",
  "find",
  "open_url",
  "open_tab",
  "list_tabs",
  "switch_tab",
  "close_tab",
  "scroll",
  "wait",
  "wait_for_selector",
  "wait_for_text",
  "screenshot",
  "reload",
  "back",
  "forward",
  "read_console",
  "read_network",
  "read_html",
  "inspect_styles",
  "current_url",
  "close",
])

export type Kind = keyof typeof TOOLS

/** Whether a session's own rules hold it read-only: a helper a planning conversation started. */
export const held = PlanHold.held

/** Whether a tool may be offered or run at all. */
export function allows(kind: Kind, tool: string) {
  const tools: readonly string[] = TOOLS[kind]
  // `invalid` answers a call to a tool that is not offered; StructuredOutput is the answer itself.
  return tools.includes(tool) || tool === "invalid" || tool === "StructuredOutput"
}

/**
 * The rules one planning step runs under, from the rules it would have had, in the order they apply. Every rule about
 * an allowed tool is kept as it is, so nothing here allows what the user denied. Commands and helpers are narrowed to
 * those that only read, and everything else is denied.
 */
export function rules(kind: Kind, input: PermissionV1.Ruleset): PermissionV1.Ruleset {
  const kept = [...TOOLS[kind], ...INSIDE].filter((tool) => tool !== "bash" && tool !== "task")
  const helpers = TOOLS[kind].some((tool) => tool === "task") ? HELPERS : []
  const narrowed = input.flatMap((rule, index) => [
    ...kept
      .filter((permission) => Wildcard.match(permission, rule.permission))
      .flatMap((permission) => [
        { ...rule, permission },
        ...(permission === "read" && rule.action === "allow" && blanket(rule.pattern)
          ? named(input.slice(0, index))
          : []),
      ]),
    ...helpers
      .filter((helper) => Wildcard.match("task", rule.permission) && Wildcard.match(helper, rule.pattern))
      .map((helper) => ({ ...rule, permission: "task", pattern: helper })),
    ...(Wildcard.match("bash", rule.permission) ? commands(rule) : []),
  ])
  const base = { permission: "*", pattern: "*", action: "deny" } as const
  const shell = narrowed.filter((rule) => rule.permission === "bash")
  const runs = shell
    .slice(shell.findLastIndex((rule) => rule.pattern === "*" && rule.action === "deny") + 1)
    .some((rule) => rule.action !== "deny")
  const starts = helpers.some((helper) => Permission.evaluate("task", helper, [base], narrowed).action !== "deny")
  return [
    base,
    // The answer to a call for a tool that is not offered. It does nothing itself.
    { permission: "invalid", pattern: "*", action: "allow" },
    // A tool left with no way to run ends on the denial above, which also takes it out of the request.
    ...narrowed.filter((rule) => (rule.permission === "bash" ? runs : rule.permission === "task" ? starts : true)),
    ...(runs ? Permission.fromConfig({ bash: Agent.READONLY_BASH_DENIES }) : []),
    ...Permission.fromConfig({ browser_sensitive: "deny", computer_interact: "deny", computer_sensitive: "deny" }),
  ]
}

/** The rules of a planning step that come from someone: without its own base, the only one that names no permission. */
export function own(rules: PermissionV1.Ruleset): PermissionV1.Ruleset {
  return rules.filter((rule) => rule.permission !== "*")
}

/** Why a planning step may not make this call, or undefined when it may. */
export const refusal = Effect.fnUntraced(function* (input: {
  kind: Kind
  tool: string
  args: unknown
  sessions: Pick<Session.Interface, "get">
  instance: InstanceContext
  /** The shell the shell tool runs commands in. */
  shell: string
}) {
  const args = isRecord(input.args) ? input.args : {}
  if (!allows(input.kind, input.tool)) return `Planning only reads, so ${input.tool} is not available. Nothing was run.`
  if (input.tool === "bash") return PlanShell.refusal(args, input.instance, input.shell)
  if (input.tool === "browser")
    return BROWSER.has(String(args.action))
      ? undefined
      : "Planning only looks at pages: it opens, reads and scrolls them, and never clicks, types or hands one over."
  if (input.tool !== "task") return undefined
  const briefs = Array.isArray(args.tasks) ? args.tasks.map((item) => (isRecord(item) ? item : {})) : [args]
  const only = `Planning can start only helpers that read: ${HELPERS.join(", ")}. No helper was started.`
  if (briefs.length === 0 || briefs.some((brief) => !HELPERS.includes(String(brief.subagent_type)))) return only
  if (briefs.some((brief) => brief.fork || brief.isolation))
    return "Planning cannot fork this conversation or give a helper its own worktree. No helper was started."
  const resumed = yield* Effect.forEach(
    briefs.flatMap((brief) => (typeof brief.task_id === "string" ? [brief.task_id] : [])),
    (id) => input.sessions.get(SessionID.make(id)).pipe(Effect.option),
  )
  // An ID the task tool does not know is its own to refuse.
  return resumed.some(
    (item) => item._tag === "Some" && !HELPERS.includes(SubagentLifecycle.read(item.value)?.agent ?? ""),
  )
    ? only
    : undefined
})

const blanket = (pattern: string) => /^[*/]*$/.test(pattern)

// A blanket "read anything" comes after the rules for secret files and would silence them, so those follow it again.
function named(earlier: PermissionV1.Ruleset) {
  return earlier.flatMap((rule) =>
    Wildcard.match("read", rule.permission) && !blanket(rule.pattern) ? [{ ...rule, permission: "read" }] : [],
  )
}

// A rule about commands, kept to the part of it that only reads. A denial stays whole, and an allow counts only where it
// names the command.
function commands(rule: PermissionV1.Rule): PermissionV1.Rule[] {
  if (rule.action === "deny") return [{ ...rule, permission: "bash" }]
  return COMMANDS.flatMap((command) => {
    const start = command.replace(/ ?\*$/, "")
    const named = Wildcard.match(start, rule.pattern) || rule.pattern.split(/[*?]/)[0].startsWith(`${start} `)
    if (rule.action === "allow" && !named) return []
    // Where that part has too many wildcards to work out, a question is for all of the command and an allow for none.
    const parts = Wildcard.overlap(command, rule.pattern) ?? (rule.action === "ask" ? [command] : [])
    return parts.map((pattern) => ({ ...rule, permission: "bash", pattern }))
  })
}
