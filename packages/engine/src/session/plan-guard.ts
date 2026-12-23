export * as PlanGuard from "./plan-guard"

import path from "path"
import { Effect } from "effect"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { PlanHold } from "@vectordevai/core/session/plan-hold"
import { UntrustedGitEnvironment } from "@vectordevai/core/untrusted-git-environment"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { Agent } from "@/agent/agent"
import { Permission } from "@/permission"
import type { InstanceContext } from "@/project/instance-context"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { isRecord } from "@/util/record"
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
export const HELD: PermissionV1.Rule = { permission: PlanHold.PERMISSION, pattern: "*", action: "deny" }

/** ctx.extra flag for a call made while planning: the task tool then holds the helper it starts (`HELD`). */
export const EXTRA = "vector.planning"

// The tools a helper keeps. Everything else, MCP and plugin tools among them, is out.
const READING = ["read", "grep", "glob", "list", "webfetch", "websearch", "skill", "lsp", "bash"]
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
    // A tool left with no way to run ends on the denial above, which also takes it out of the request.
    ...narrowed.filter((rule) => (rule.permission === "bash" ? runs : rule.permission === "task" ? starts : true)),
    ...(runs ? Permission.fromConfig({ bash: Agent.READONLY_BASH_DENIES }) : []),
    ...Permission.fromConfig({ browser_sensitive: "deny", computer_interact: "deny", computer_sensitive: "deny" }),
  ]
}

/**
 * A command `shellRefusal` let through, as it has to run: without the programs the repository's Git settings name, which
 * git would start on a read. Undefined when that cannot be done, and the command must not run then.
 */
export const hardened = Effect.fnUntraced(function* (input: { command: string; cwd: string; env: NodeJS.ProcessEnv }) {
  const statements = split(input.command)
  if (!statements) return undefined
  const named = new Set(statements.map(({ words }) => words[0]))
  const env = yield* Effect.promise(() =>
    UntrustedGitEnvironment.make(
      input.cwd,
      ["git", "gh", "ls"].filter((name) => named.has(name)),
      input.env,
    ),
  )
  if (!env) return undefined
  const chars = [...input.command.trim()]
  const flags = new Map(
    statements.flatMap(({ words, ends }) => (words[0] === "git" ? [[ends[1], FLAGS[words[1]]] as const] : [])),
  )
  return {
    command: chars.map((char, index) => `${flags.get(index) ?? ""}${char}`).join("") + (flags.get(chars.length) ?? ""),
    env,
  }
})

// Put right after the subcommand. A submodule is a repository of its own, whose settings none of this reaches, so git
// is told not to look for changes inside one.
const FLAGS: Record<string, string> = {
  status: " --ignore-submodules=dirty",
  diff: " --no-ext-diff --no-textconv --ignore-submodules=dirty",
  show: " --no-ext-diff --no-textconv",
  log: " --no-ext-diff --no-textconv",
}

export const UNPREPARED =
  "Vector could not switch off the programs this repository's Git settings can start, so the command was not run."

/** Why a planning step may not make this call, or undefined when it may. */
export const refusal = Effect.fnUntraced(function* (input: {
  kind: Kind
  tool: string
  args: unknown
  sessions: Pick<Session.Interface, "get">
  instance: InstanceContext
}) {
  const args = isRecord(input.args) ? input.args : {}
  if (!allows(input.kind, input.tool)) return `Planning only reads, so ${input.tool} is not available. Nothing was run.`
  if (input.tool === "bash") return shellRefusal(args, input.instance)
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

// A rule about commands, kept to the ones that only read. A denial stays whole.
function commands(rule: PermissionV1.Rule): PermissionV1.Rule[] {
  if (rule.action === "deny") return [{ ...rule, permission: "bash" }]
  return COMMANDS.flatMap((pattern) => {
    const prefix = pattern.replace(/ ?\*$/, "")
    if (Wildcard.match(prefix, rule.pattern)) return [{ ...rule, permission: "bash", pattern }]
    if (rule.pattern.split(/[*?]/)[0].startsWith(`${prefix} `)) return [{ ...rule, permission: "bash" }]
    return []
  })
}

const READ_ONLY_SHELL =
  "Planning runs only commands that read: git diff, git status, git show, git log, gh pr view, gh pr diff, ls and pwd, each written plainly. Join them with && or ; and leave out pipes, redirects, variables, substitutions and backslashes. The command was not run."

/**
 * The permission rules read a command as text, so `git status` followed by anything a shell adds to it could pass.
 * This reads it the way a shell splits it and refuses whatever it cannot be sure of.
 */
export function shellRefusal(args: Record<string, unknown>, instance: InstanceContext) {
  if (args.background) return "Planning does not run commands in the background. The command was not run."
  const statements = typeof args.command === "string" ? split(args.command) : undefined
  if (!statements || statements.length === 0 || !statements.every((item) => reads(item.words))) return READ_ONLY_SHELL
  const cwd = typeof args.workdir === "string" ? path.resolve(instance.directory, args.workdir) : instance.directory
  // A folder inside a project can pose as a Git repository whose settings run a program.
  if (
    statements.some(({ words }) => words[0] !== "ls" && words[0] !== "pwd") &&
    ![instance.directory, instance.worktree].includes(cwd)
  )
    return "Planning runs git and gh only in the project folder; name the path in the command instead. The command was not run."
  return undefined
}

function reads(words: readonly string[]) {
  if (words[0] === "ls") return true
  if (words[0] === "pwd") return words.length === 1
  if (words[0] === "git")
    return ["diff", "status", "show", "log"].includes(words[1] ?? "") && !words.slice(2).some(writes)
  if (words[0] !== "gh" || words[1] !== "pr" || !["view", "diff"].includes(words[2] ?? "")) return false
  return !words.slice(3).some((word) => /^(-[a-z]*w|--w)/i.test(word))
}

// Options that write a file, or start a program the repository's settings name (`hardened` cannot switch these off):
// textconv and external diffs, signature checks, a diff inside a submodule, merge drivers, other repositories' refs.
const REFUSED = [
  "--output",
  "--no-index",
  "--ext-diff",
  "--extcmd",
  "--textconv",
  "--submodule",
  "--ignore-submodules",
  "--show-signature",
  "--remerge-diff",
  "--diff-merges",
  "--alternate-refs",
]

// Git takes any unambiguous beginning of a long option, so `--outp=f` writes a file too.
function writes(word: string) {
  const name = word.split("=")[0]
  if (name === "--") return false
  // %G in a format checks the signature.
  if (/^-o/.test(word) || word.includes("%G")) return true
  return name.startsWith("--") && REFUSED.some((option) => option.startsWith(name) || name.startsWith("--output"))
}

/** A statement's words, and where each ends in the command. */
type Statement = { words: string[]; ends: number[] }
type Scan = { statements: Statement[]; word?: string; quote?: string; failed?: true; joined?: true }

// Words of each statement with their quotes taken off, or undefined for anything but plain words joined by && or ;.
function split(command: string) {
  // cmd.exe does not know single quotes, so on Windows no quote makes one of these harmless.
  const windows = process.platform === "win32"
  // Control characters, and the quotes and dashes PowerShell takes for the plain ones.
  if (/[\u0000-\u001f\u007f\u00a0\u2010-\u201f\u2028\u2029]/.test(command)) return undefined
  if (windows && /[$`\\<>(){}|^%]/.test(command)) return undefined
  const chars = [...command.trim().replace(/;$/, "")]
  const end = chars.reduce<Scan>(
    (scan, char, index, all) => {
      if (scan.failed) return scan
      if (scan.joined) return { ...scan, joined: undefined }
      if (scan.quote) {
        if (char === scan.quote) return { ...scan, quote: undefined }
        if (windows && /[&;]/.test(char)) return { ...scan, failed: true }
        if (scan.quote === '"' && /[$`\\!]/.test(char)) return { ...scan, failed: true }
        return { ...scan, word: `${scan.word ?? ""}${char}` }
      }
      if (char === "'" || char === '"') return { ...scan, quote: char, word: scan.word ?? "" }
      if (char === " ") return close(scan, index)
      if (char === ";") return next(scan, index)
      if (char === "&" && all[index + 1] === "&") return { ...next(scan, index), joined: true }
      if (/[$`\\<>(){}|&#!]/.test(char)) return { ...scan, failed: true }
      // A name a glob finds could be an option, such as a file called `--output=x`.
      if (/[*?[]/.test(char) && (scan.word === undefined || /^-|^$/.test(scan.word))) return { ...scan, failed: true }
      return { ...scan, word: `${scan.word ?? ""}${char}` }
    },
    { statements: [{ words: [], ends: [] }] },
  )
  if (end.failed || end.quote) return undefined
  const statements = close(end, chars.length).statements
  return statements.some(({ words }) => words.length === 0) ? undefined : statements
}

function close(scan: Scan, index: number): Scan {
  const last = scan.statements.at(-1)
  if (scan.word === undefined || !last) return scan
  return {
    ...scan,
    word: undefined,
    statements: [...scan.statements.slice(0, -1), { words: [...last.words, scan.word], ends: [...last.ends, index] }],
  }
}

function next(scan: Scan, index: number): Scan {
  const closed = close(scan, index)
  return { ...closed, statements: [...closed.statements, { words: [], ends: [] }] }
}
