import { Effect, Exit, Fiber, Option, Stream } from "effect"
import os from "os"
import { accessSync, constants, createWriteStream, lstatSync, statSync } from "node:fs"
import * as Tool from "./tool"
import path from "path"
import { containsPath, type InstanceContext } from "../project/instance-context"
import { InstanceState } from "@/effect/instance-state"
import { lazy } from "@/util/lazy"
import { TreeSitter } from "@/util/tree-sitter"
import { Language, type Node } from "web-tree-sitter"

import { AgentV2 } from "@vectordevai/core/agent"
import { FSUtil } from "@vectordevai/core/fs-util"
import { NetworkPath } from "@vectordevai/core/network-path"
import { PermissionV2 } from "@vectordevai/core/permission"
import { ASKED_FILES, ASKED_WORDS, ENV_FILES } from "@vectordevai/core/review/permission"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Shell } from "@vectordevai/core/shell"
import { AGENT_MARKER, untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { ShellID } from "./shell/id"
import { Sandbox } from "./shell/sandbox"
import { UnattendedSeccomp } from "./shell/unattended-seccomp"
import { CloudCli } from "./shell/cloud-cli"
import { GitMutation } from "./shell/git-mutation"
import { CommandScan } from "@vectordevai/core/tool/command-scan"
import { TaskClaims } from "@/task/claims"
import { ShellJobs } from "@/task/shells"
import type { TaskPromptOps } from "./task"
import { FileLock } from "./file-lock"
import { editPatterns } from "./external-directory"
import { uncertain } from "./shell/uncertain"
import { UNREAD } from "./shell/unread"
import { NetworkWord } from "./shell/network-word"
import { plainOptions } from "./shell/plain-options"
import { ShellQuiet } from "./shell/quiet"

import * as Truncate from "./truncate"
import { Plugin } from "@/plugin"
import { ChildProcess } from "effect/unstable/process"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { ShellPrompt, type Parameters } from "./shell/prompt"
import { BashArity } from "@/permission/arity"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { LocalCommand } from "@vectordevai/core/local-mode/command"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { ComputerCommand } from "@vectordevai/core/util/computer-command"
import { which } from "@vectordevai/core/util/which"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { Hands } from "@vectordevai/schema/hands"
import { ComputerSession } from "@/computer/session"
import { Agent } from "@/agent/agent"
import { PlanShell } from "@/session/plan-shell"
import { Session } from "@/session/session"
import { UnattendedShell } from "@/session/unattended-shell"

export { Parameters } from "./shell/prompt"

const MAX_METADATA_LENGTH = 30_000
const CWD = new Set(["cd", "chdir", "popd", "pushd", "push-location", "set-location"])
const FILES = new Set([
  ...CWD,
  "rm",
  "cp",
  "mv",
  "mkdir",
  "touch",
  "chmod",
  "chown",
  "cat",
  "get-content",
  "set-content",
  "add-content",
  "clear-content",
  "get-item",
  "set-item",
  "copy-item",
  "move-item",
  "remove-item",
  "new-item",
  "rename-item",
])
// PowerShell's built-in aliases for the cmdlets above that do not share a name with the bash entries, so `gc`, `sc`
// or `gi` is checked as the cmdlet it runs. The scan maps a command name through this once, where it lowercases it.
const PS_ALIASES = new Map([
  ["ac", "add-content"],
  ["clc", "clear-content"],
  ["copy", "copy-item"],
  ["cpi", "copy-item"],
  ["del", "remove-item"],
  ["erase", "remove-item"],
  ["gc", "get-content"],
  ["gi", "get-item"],
  ["md", "new-item"],
  ["mi", "move-item"],
  ["move", "move-item"],
  ["ni", "new-item"],
  ["rd", "remove-item"],
  ["ren", "rename-item"],
  ["ri", "remove-item"],
  ["rm", "remove-item"],
  ["rmdir", "remove-item"],
  ["rni", "rename-item"],
  ["sc", "set-content"],
  ["si", "set-item"],
  ["sl", "set-location"],
  ["type", "get-content"],
])
// Commands whose words are only text, and those that take a text saying what to do.
const TEXTS = new Set(["echo", "printf", "tr"])
const SCRIPTS = new Set(["awk", "gawk", "jq", "mawk", "nawk", "perl", "sed", "yq"])
// Programs that go through all that lies in a folder they are given, however deep.
const THROUGH = new Set([
  "ack",
  "ag",
  "cp",
  "diff",
  "du",
  "egrep",
  "fd",
  "fgrep",
  "find",
  "findstr",
  "get-childitem",
  "grep",
  "move",
  "move-item",
  "mv",
  "ren",
  "rename-item",
  "rg",
  "robocopy",
  "rsync",
  "scp",
  "select-string",
  "tar",
  "tree",
  "xcopy",
  "zip",
])
// The options with which any other program does (`chmod -R`, `ls -lR`), and those that say it for one program alone.
const DEEP = /^(?:-\w*R|--rec)/
const DEEP_IN = new Map([
  ...["egrep", "fgrep", "grep"].map((name) => [name, /^(?:-\w*r|--dereference-r)/] as const),
  ["rm", /^(?:-\w*r|--r)/i],
  ["remove-item", /^-(?:r|[dfiv]{1,3}r)/i],
  ...["dir", "gci", "get-childitem", "ls"].map((name) => ["ps " + name, /^-(?:r|s$|de)/i] as const),
  ...["del", "dir", "erase", "rd", "rmdir"].map((name) => ["cmd " + name, /\/s(?:\/|$)/i] as const),
])
// Those that go through the folder the line is in where none is named: always, or with such an option.
const HERE = new Set(["ack", "ag", "du", "fd", "find", "rg", "tree"])
const HERE_DEEP = new Set(["dir", "egrep", "fgrep", "gci", "get-childitem", "grep", "ls", "rm"])
// Those of them that take the text to look for before a folder, and after which options a word may be no folder.
const TEXT_FIRST = new Set(["ack", "ag", "egrep", "fd", "fgrep", "grep", "rg"])
const HERE_VALUED = new Map([
  ...[...TEXT_FIRST].map((name) => [name, /^-/] as const),
  ["du", /^-\w*[dtBX]$/],
  ["tree", /^-\w*[LPIo]$/],
])
// Variable qualifiers that name plain variables or environment variables rather than an item of another provider.
const PS_SCOPES = new Set(["env", "variable", "global", "local", "script", "private", "using", "workflow"])
// The built-in drives whose items are not files. Any other drive of more than one letter (`Temp:`, or one a profile
// creates with New-PSDrive) may map a folder anywhere on disk.
const PS_ITEM_DRIVES = new Set(["alias", "cert", "function", "hkcu", "hklm", "wsman"])
const CMD_FILES = new Set([
  "copy",
  "del",
  "dir",
  "erase",
  "md",
  "mkdir",
  "move",
  "rd",
  "ren",
  "rename",
  "rmdir",
  "type",
])
const FLAGS = new Set(["-destination", "-literalpath", "-path"])
const SWITCHES = new Set(["-confirm", "-debug", "-force", "-nonewline", "-recurse", "-verbose", "-whatif"])

type Part = {
  type: string
  text: string
  /** What of it stands outside quotes, where bash makes words of a list in braces. */
  open?: string
}

type OutsideName = CommandScan.Line["names"][number]
/**
 * The folders a shell may be in, `last` the likeliest. `lost`: a change of folder led where only a run of it tells.
 * `cut`: there are more than are kept. Either way it may be in any folder. `inside`: those of the folders where only a
 * program that a line starts may read the next ones. `open`: what was typed since the last whole line, where the shell
 * waits for the rest of it. `held`: a part of a line that may go on to another folder waits for input of its own, and
 * where it does so with the line editor, it looks as the shell does at its prompt. `busy`: another shell may be above this
 * one, or a line may have started something else that reads the next ones or takes a folder away.
 */
export type Standing = {
  readonly folders: readonly string[]
  readonly last: string
  readonly lost: boolean
  readonly cut?: boolean
  readonly inside?: readonly string[]
  readonly open?: string
  readonly held?: "reads" | "edits"
  readonly busy?: boolean
}
/** Each line is read once for each of them, so no more are kept. */
export const MOST_STANDING = 16
/**
 * What the lines before one, or the line that starts its shell, leave for it. `values`: those of variables as they are
 * written. `links`: each link they make and where it leads. `renamed`: they may have given a name of the shell, such as
 * `cd`, another meaning. More than that may have changed (Scan.lasting).
 */
export type Earlier = {
  readonly values: ReadonlyMap<string, readonly string[]>
  readonly links: readonly (readonly [link: string, to: string])[]
  readonly renamed: boolean
}
const NOTHING: Earlier = { values: new Map(), links: [], renamed: true }
/** No more of a line that is not whole is kept: one as long stays so. */
const MOST_OPEN = 20_000
/** `unknown`: a word may name any folder, as only a run of the line tells what it is. */
type OutsideNames = { readonly names: readonly OutsideName[]; readonly unknown: boolean }

type Scan = {
  dirs: Set<string>
  /** The folders outside that a wildcard leads to, beside the one it starts in. */
  spread: Set<string>
  patterns: Set<string>
  always: Set<string>
  writes: Set<string>
  /** Resolved ownership targets; permission patterns above retain their existing spelling. */
  written: Set<string>
  mutates: Set<string>
  recursive: Set<string>
  git: GitMutation.Result[]
  /** Files a command reads that the read tool's rules apply to, relative to the worktree. */
  reads: Set<string>
  /** What the words of the line name outside, looked up only where a rule holds a folder. */
  names: Effect.Effect<OutsideNames>
  /**
   * One of the commands gets input from another part of the line, or an earlier line may have changed the shell that
   * reads this one, so no "always" answers or is saved for the line.
   */
  fed?: boolean
  /** One of the commands is a folder's name alone, which a shell may take for a change to it. */
  enters?: boolean
  /** The shell that read the line may not be as it was before it, for the lines typed into it next. */
  lasting?: boolean
  /** The names of the functions it may define there. */
  defines?: readonly string[]
  /**
   * A command that is saved with any arguments may read past the folder, or be a file in it, or the line hands text to
   * a shell.
   */
  reaches?: boolean
  /** The folders the line may be in by the time a command of it runs. */
  from?: (node: Node) => Effect.Effect<readonly string[]>
  /** The folders it is in by what starts it, such as `env -C src`. None where no such program names one that is there. */
  sent?: (node: Node) => readonly string[]
  /** What `$0`, `$1` and `$@` are in the line it gives to a shell. */
  given?: (node: Node) => Given
  /**
   * Where the line may leave its shell. `made`: those of the folders that a command before the change may make. `reads`:
   * where a program it starts may read the lines typed next.
   */
  leaves?: Standing & {
    readonly made?: ReadonlySet<string>
    readonly reads?: readonly string[]
  }
  /** What the lines after this one get from it and from those before it. */
  earlier: Earlier
  /** The whole line, where "always" is saved and answered only by that, with the folder (ShellPermission.ask). */
  exact?: string
  /** Vercel and Supabase CLI calls that act on a cloud account, by permission pattern. */
  cloud: Map<string, CloudCli.Request & { command: string }>
  /** Every git invocation the scan recognizes, read-only ones included, for the guest Git guard. */
  gitReads: { cwd: string; args: string[]; env: Record<string, string> }[]
  /** Whether a path lies on another computer, which nothing may look for before the line is allowed. */
  away: (file: string) => boolean
  /** Rechecked after asynchronous setup and immediately before this line may execute. */
  beforeRun?: Effect.Effect<void>
}

/** The folders a line is read against, and whether git keeps them. */
type ScanPlace = Pick<InstanceContext, "directory" | "worktree"> & {
  readonly project: Pick<InstanceContext["project"], "vcs">
  /** The files that rules of the person's own hold, as those name them. */
  readonly files?: readonly string[]
}

type Chunk = {
  text: string
  size: number
}

// A command's name and arguments. Numbers and expansions are arguments too:
// without them `timeout 60 vercel` would read as `timeout vercel`, and the
// word after a wrapper's duration would be taken for the duration.
const ARGUMENTS = new Set([
  "command_name",
  "command_name_expr",
  "word",
  "string",
  "raw_string",
  "concatenation",
  "number",
  "simple_expansion",
  "expansion",
  "command_substitution",
  "arithmetic_expansion",
  "ansi_c_string",
  "translated_string",
  "process_substitution",
])

// Whether a part of a bash command is one its words are read from (see parts), or none of them.
function isWord(node: Node) {
  return ARGUMENTS.has(node.type) || node.type === "variable_assignment" || node.type.endsWith("_redirect")
}

// `whole`: an argument of PowerShell that is a list stays as it is written.
function parts(node: Node, whole = false): Part[] {
  const out: Part[] = []
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i)
    if (!child) continue
    if (child.type === "command_elements") {
      for (let j = 0; j < child.childCount; j++) {
        const item = child.child(j)
        if (!item || item.type === "command_argument_sep" || item.type === "redirection") continue
        out.push(...(whole ? [{ type: item.type, text: item.text }] : listed(item)))
      }
      continue
    }
    if (!ARGUMENTS.has(child.type)) continue
    out.push({ type: child.type, text: child.text, open: unquoted(child) })
  }
  // bash passes the words after a redirect's file to the command (`cat 2>/dev/null .env` reads `.env`), but the grammar
  // keeps them with the redirect.
  const heredocs = node.parent?.type === "redirected_statement" ? node.parent.children : []
  return [
    ...out,
    ...redirectsOf(node).flatMap((item) => bashRedirect(item)?.rest ?? []),
    ...heredocs.flatMap((item) =>
      item?.type === "heredoc_redirect"
        ? item.childrenForFieldName("argument").flatMap((word) => (word ? [{ type: word.type, text: word.text }] : []))
        : [],
    ),
  ]
}

// What only holds a list or one word of PowerShell.
const HOLDS = new Set([
  "array_expression",
  "parenthesized_expression",
  "sub_expression",
  "statement_list",
  "pipeline",
  "pipeline_chain",
  "logical_expression",
  "bitwise_expression",
  "comparison_expression",
  "additive_expression",
  "multiplicative_expression",
  "format_expression",
  "range_expression",
  "array_literal_expression",
  "unary_expression",
])
// The words of an argument of PowerShell: each of a list is one of its own (`gc 'a', '.env'`, `gc ('a', '.env')`). The
// grammar leaves the comma on one that has no quotes or a blank before it. Brackets that hold more than plain words stay
// as they are written, beside those words.
function listed(item: Node): Part[] {
  const inner = item.namedChildren.filter((child): child is Node => child !== null)
  const text = item.text.replace(/^,\s*/, "")
  // `--file=".env"`, which the tree has as one string (see psLine), is `'--file=.env'`.
  const joined = item.type === "string_literal" && /^[^'"@]/.test(text)
  const whole = {
    type: item.type,
    text: joined ? `'${text.replace(/'([^']*)'|"([^"]*)"/g, "$1$2").replaceAll("'", "''")}'` : text,
  }
  if (item.type === "array_literal_expression") return inner.flatMap(listed)
  const holds =
    (HOLDS.has(item.type) && (inner.length === 1 || item.type === "statement_list")) ||
    (item.type === "expression_with_unary_operator" && item.text.startsWith(","))
  if (!holds) return [whole]
  const words = inner.flatMap(listed)
  const plain = words.filter((word) => ["string_literal", "variable", "integer_literal"].includes(word.type))
  return plain.length === words.length && plain.length > 0 ? plain : [whole, ...plain]
}

// What of a bash word stands outside its quotes. What runs in it is read as a command of its own.
function unquoted(node: Node): string {
  if (/(?:string|substitution)$/.test(node.type)) return ""
  if (node.type !== "concatenation") return bare(node.text)
  return node.children.map((child) => (child ? unquoted(child) : "")).join("")
}

function source(node: Node) {
  if (node.parent?.type === "redirected_statement") return node.parent.text.trim()
  const redirected = redirectsOf(node)
  return (redirected.length ? [node.text, ...redirected.map((item) => item.text)].join(" ") : node.text).trim()
}

// The redirects of a command. bash binds a redirect after `a && b`, `a | b` or `! b` to `b`, but the grammar attaches
// it to the whole statement.
function redirectsOf(node: Node): Node[] {
  const parent = node.parent
  if (!parent) return []
  if (parent.type === "redirected_statement")
    return parent.children.filter((child): child is Node => child?.type === "file_redirect")
  if (!["list", "pipeline", "negated_command"].includes(parent.type) || parent.lastNamedChild?.id !== node.id) return []
  return redirectsOf(parent)
}

function commands(node: Node) {
  return node.descendantsOfType("command").filter((child): child is Node => Boolean(child))
}

// Bash statements that change the shell instead of running a program. None of
// them is a `command` node, so without these `export GIT_EXTERNAL_DIFF=/bin/sh;
// git diff` would be checked only as `git diff`.
const STATEMENTS = [
  "declaration_command",
  "unset_command",
  "function_definition",
  "variable_assignment",
  "variable_assignments",
]
const ASSIGNMENTS = new Set(["variable_assignment", "variable_assignments"])
// An assignment inside one of these (`A=1 git diff`, `export A=1`) is already
// part of that statement's pattern.
const OWNERS = new Set(["command", "declaration_command", "variable_assignments"])

// What bash reads as a statement of its own and cmd as something else.
const BASH_ONLY = [
  "while_statement",
  "for_statement",
  "c_style_for_statement",
  "if_statement",
  "case_statement",
  "compound_statement",
  "negated_command",
  "function_definition",
]

// The shell's own words that change what the rest of a line does: its keywords, and commands that change the folder, a
// variable, a name or an option, or go on in another PowerShell. `...` and `-` are names people give to a folder change.
const CHANGES = new Set(
  [
    "if then elif else fi case esac for foreach select while until repeat do done end in function time coproc",
    ". source eval exec command builtin enable disable hash trap alias unalias autoload emulate zmodload",
    "export declare typeset local readonly let read mapfile readarray getopts print printf vared unset set shopt setopt",
    "unsetopt return using iex invoke-expression ipmo import-module sal set-alias nal new-alias sv set-variable sl",
    "noglob nocorrect overlay wait integer float private bind complete compopt functions unfunction rehash unhash",
    "zle bindkey zparseopts fc r path assoc ftype call nv new-variable clv clear-variable rv remove-variable",
    "ipal import-alias remove-alias ipsn import-pssession rmo remove-module etsn enter-pssession exsn exit-pssession",
    "enter-pshostprocess exit-pshostprocess pop-location prevd nextd cdh begin switch and or not z zi ... .... -",
    ...CWD,
  ].flatMap((words) => words.split(" ")),
)

// A first word that is a command and its argument: PowerShell has functions named `cd..`, `cd\` and `cd~`, and cmd ends
// the name of a command of its own at such a character (`cd..`, `cd/d x`, `rd/s/q x`).
function glued(word: string, kind: ShellID.Kind) {
  if (kind === "bash") return
  // A drive's name alone goes to the folder it stands in.
  if (/^[a-z]:$/i.test(word)) return { name: "cd", rest: word }
  if (kind !== "cmd") return /^cd(?:\.\.|[\\/~])$/i.test(word) ? { name: "cd", rest: word.slice(2) } : undefined
  const match = /^([a-z]+)([^\w-].*)$/is.exec(cmdWord(unquote(word)))
  const name = match?.[1].toLowerCase()
  // `copy.cmd` is a program.
  if (!match || !name || !(CWD.has(name) || CMD_FILES.has(name)) || /^\.(?:exe|com|bat|cmd)$/i.test(match[2])) return
  return { name, rest: match[2] }
}

// A statement the scan cannot fully read is approved only as written, behind a prefix no allow rule matches (see
// shell/unread.ts), so the read-only agents refuse it and anyone else is asked.
function unread(scan: Scan, text: string) {
  scan.patterns.add(UNREAD + text.trim())
  asWritten(scan, UNREAD + text.trim())
}

// "Always" for a statement that is approved only as written. In a rule `*` and `?` stand for any characters, so nothing
// is saved for a statement that has one, and it asks each time.
function asWritten(scan: Scan, text: string) {
  if (!/[*?]/.test(text)) scan.always.add(text)
}

// Whether a line is only commands of plain words, with `|`, `&&`, `||` or `;` between them. It is read as text, not as
// the grammar reads it, and takes nothing that a shell could make another word, file or command of. A saved "always"
// counts for the commands of such a line; any other line is answered only by its own.
function plain(line: string, kind: ShellID.Kind = "bash") {
  if (/[^ -~]|[$`\\]/.test(line)) return false
  if (kind === "cmd" ? /['%;]/.test(line) : kind !== "bash" && /[@%:]/.test(line)) return false
  const name = (part: string) => {
    const word = part.split(" ")[0]
    return glued(word, kind)?.name ?? (kind === "cmd" ? word.split(/[./]/)[0] : word).toLowerCase()
  }
  return line
    .replace(kind === "bash" || kind === "cmd" ? /'[^']*'|"[^"!]*"/g : STRINGS, ",")
    .split(/\|\||&&|[|;]/)
    .map((part) => part.trim())
    .every((part) => /^[\w./:+-]+(?: [\w./:=,@%+ -]*)?$/.test(part) && !CHANGES.has(name(part)))
}

// PowerShell joins a string to the text around it, and shellWord does not, so there only a string that is a whole word
// is plain.
const STRINGS = /(?<=^| )(?:'[^']*'|"[^"!]*")(?= |$)/g

// Whether a line may leave its shell in another folder, or with other variables, names or options, for the lines typed
// after it: by a statement that does so, one of the shell's own words, or a command whose name is not a plain word. In
// a grammar the scan does not read (`unread`), any line of more than plain words may.
function lasting(root: Node, line: string, kind: ShellID.Kind, unread = false) {
  if (plain(line, kind)) return false
  if (unread || kind !== "bash" || root.hasError) return true
  if (root.descendantsOfType([...STATEMENTS, "for_statement"]).length > 0) return true
  return commands(root).some((node) => {
    const name = node.text.split(/\s/)[0]
    return !/^[\w./:+-]+$/.test(name) || CHANGES.has(name.toLowerCase())
  })
}

// The input that parts of a line get from each other or from a file. `joined`: there is some, so the parts belong
// together and each is approved only as written. `fed`: this command may get it, being behind a pipe or in a `>(...)`,
// or in a line with an input redirect, which counts for what follows it too (`exec < file`).
function inputs(root: Node, ps: boolean) {
  const pipe = ps ? "pipeline_chain" : "pipeline"
  const redirected = root
    .descendantsOfType(["heredoc_redirect", "herestring_redirect", "file_redirect"])
    // `$(<file)` is the file's text, not a command's input.
    .filter((node) => node?.type !== "file_redirect" || node.parent?.type !== "command_substitution")
    .some((node) => node?.type !== "file_redirect" || /^(?:\d+|\{\w+\})?</.test(node.text))
  const pipes = root.descendantsOfType(pipe)
  const later = [
    ...pipes.flatMap((node) => node?.namedChildren.slice(1) ?? []),
    // The grammar keeps what follows `cat <<EOF |` with the heredoc.
    ...root.descendantsOfType("heredoc_redirect"),
    ...root.descendantsOfType("process_substitution").filter((node) => node?.text.startsWith(">")),
  ].flatMap((node) => (node ? [{ start: node.startIndex, end: node.endIndex }] : []))
  const behind = (node: Node) => {
    const [start, end] = [node.startIndex, node.endIndex]
    return later.some((item) => item.start <= start && end <= item.end)
  }
  return {
    behind,
    joined: redirected || pipes.some((node) => node && node.namedChildCount > 1),
    fed: (node: Node) => redirected || behind(node),
  }
}

// Programs that are given a pattern or brackets of their own.
const PATTERNED = new Set(["find", "grep", "egrep", "fgrep", "rg"])
const WORKED = ["command_substitution", "process_substitution", "arithmetic_expansion", "expansion"]
// Programs and words of the shell that may read the text of a line, or of what it prints, as a line once more.
const READERS = new Set([
  "alias",
  "ash",
  "autoload",
  "bash",
  "bindkey",
  "dash",
  "emulate",
  "eval",
  "fish",
  "functions",
  "ksh",
  "mksh",
  "parallel",
  "print",
  "read",
  "sched",
  "set",
  "setopt",
  "sh",
  "source",
  "trap",
  "vared",
  "xargs",
  "zle",
  "zmodload",
  "zmv",
  "zsh",
])
const readsAgain = (root: Node) =>
  commands(root).some((node) => {
    const words = parts(node).map((word) => path.basename(bashWord(word.text)))
    return (
      words.some((word) => READERS.has(word)) ||
      /^(?:(?:command|builtin) )*\. /.test(`${words.join(" ")} `) ||
      // It may be a script that the line has just written.
      bashWord(parts(node)[0]?.text ?? "").includes("/")
    )
  })

// Whether bash or zsh would run a command substitution the grammar keeps as plain text: a backtick or `$(` in an
// unquoted heredoc body, in a `${VAR#...}` operand or on the right of `[[ x =~ ... ]]`. Single quotes, `$'...'` and a
// heredoc whose delimiter is quoted keep them literal, and so does a backslash, except that inside backticks an escaped
// backtick opens a nested substitution. A position the parse cannot place counts as hidden.
function hiddenSubstitution(root: Node, zsh: boolean) {
  const text = root.text
  // bash and zsh remove a backslash-newline before they read a word, so `$\` then a newline then `(` opens a
  // substitution the grammar never sees.
  const openers = (value: string) => value.match(/`|\$\(/g)?.length ?? 0
  if (/\\\r?\n/.test(text) && openers(text.replace(/\\\r?\n/g, "")) > openers(text)) return true
  const at = (node: Node) => {
    const start = node.startIndex - root.startIndex
    return text.slice(start, start + node.text.length) === node.text ? start : undefined
  }
  const literal: [number, number][] = []
  for (const node of root.descendantsOfType(["raw_string", "ansi_c_string", "heredoc_redirect"])) {
    if (!node) continue
    const bodies =
      node.type !== "heredoc_redirect"
        ? [node]
        : node.descendantsOfType("heredoc_start").some((start) => start && /['"\\]/.test(start.text))
          ? node.descendantsOfType("heredoc_body")
          : []
    for (const body of bodies) {
      if (!body) continue
      const start = at(body)
      if (start === undefined) return true
      literal.push([start, start + body.text.length])
    }
  }
  const opened = new Set<number>()
  const backticks: [number, number][] = []
  for (const node of root.descendantsOfType(["command_substitution", "process_substitution", "arithmetic_expansion"])) {
    if (!node) continue
    const start = at(node)
    if (start === undefined) return true
    opened.add(start)
    if (!node.text.startsWith("`")) continue
    opened.add(start + node.text.length - 1)
    backticks.push([start, start + node.text.length])
  }
  const within = (ranges: [number, number][], index: number) =>
    ranges.some(([start, end]) => index >= start && index < end)
  const escaped = (index: number) => {
    let slashes = 0
    while (text[index - 1 - slashes] === "\\") slashes++
    return slashes % 2 === 1
  }
  // zsh runs code through syntax the bash grammar does not model: parameter flags (`${(e)X}`) and glob qualifiers
  // (`*(e:...:)`, `*(+fn)`). Outside quotes, a parenthesised group stuck to a word is read as one; inside double
  // quotes only the flags are live.
  if (zsh) {
    const ranges = (nodes: (Node | null)[]) =>
      nodes.flatMap((node): [number, number][] => {
        const start = node ? at(node) : undefined
        return node && start !== undefined ? [[start, start + node.text.length]] : []
      })
    const strings = root.descendantsOfType("string")
    const quoted = ranges(strings)
    if (quoted.length < strings.length) return true
    // A here-document is text too, but for what the shell works out in it, and so is a bracket behind a backslash in the
    // words of a search. Where the line may have such text read again, both count as any other.
    const again = readsAgain(root)
    const documents = again ? [] : root.descendantsOfType("heredoc_body")
    const worked = documents.flatMap((node) => ranges(node?.descendantsOfType(WORKED) ?? []))
    const written = ranges(documents)
    const searched = again
      ? []
      : root
          .descendantsOfType("command")
          .filter((node) => PATTERNED.has(node?.childForFieldName("name")?.text ?? ""))
          .flatMap((node) => ranges(node?.namedChildren.filter((child) => child?.type === "word") ?? []))
    const plain = (index: number) =>
      (within(written, index) && !within(worked, index)) ||
      (within(searched, index) && !within(backticks, index) && escaped(index))
    for (let index = 0; index < text.length; index++) {
      if (text[index] !== "(" || within(literal, index)) continue
      if (text.slice(index - 2, index) === "${") return true
      if (within(quoted, index) || text[index + 1] === ")" || plain(index)) continue
      if (index > 0 && !/[\s$<>=(|&;]/.test(text[index - 1])) return true
    }
  }
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== "`" && !(text[index] === "$" && text[index + 1] === "(")) continue
    if (opened.has(index) || within(literal, index)) continue
    if (escaped(index) && !(text[index] === "`" && within(backticks, index))) continue
    return true
  }
  return false
}

// Whether the shell reads part of the line otherwise than the grammar, which knows bash. `[` is a command like any other,
// so `[ a > b ]` writes b and `[ a || b ]` runs b. A plain sh may know neither `[[`, `((` nor `&>`, and then those do the
// same and `a &> b c` runs c. On macOS sh is bash.
function readsOtherwise(root: Node, shell: string) {
  const plain = shell === "dash" || (shell === "sh" && process.platform !== "darwin")
  const redirects = plain
    ? root.descendantsOfType("file_redirect").flatMap((item) => (item && bashRedirect(item)) || [])
    : []
  if (redirects.some((item) => item.operator.startsWith("&>")) && redirects.some((item) => item.rest.length > 0))
    return true
  return root.descendantsOfType("binary_expression").some((node) => {
    if (!node?.children.some((child) => child && !child.isNamed && /^[<>|&]/.test(child.text))) return false
    let outer = node.parent
    while (outer?.type.endsWith("_expression")) outer = outer.parent
    return /^\[(?!\[)/.test(outer?.text ?? "") || (plain && /^(?:\[\[|\(\(|\$\[)/.test(outer?.text ?? ""))
  })
}

function statements(node: Node) {
  return node
    .descendantsOfType(STATEMENTS)
    .filter((child): child is Node => Boolean(child))
    .filter((child) => !ASSIGNMENTS.has(child.type) || !OWNERS.has(child.parent?.type ?? ""))
}

// Output redirects that write a file. `>&` and `<&` only duplicate a descriptor unless their target is a file name.
const WRITES = new Set([">", ">>", "&>", "&>>", ">|", ">&"])
const STREAMS = ["/dev/null", "/dev/stdout", "/dev/stderr", "/dev/tty"]
const DEVICES = new Set([...STREAMS, "$null", "nul"])
// Devices a command may read from without reading a file.
const INPUTS = new Set(["/dev/stdin", "/dev/zero", "/dev/random", "/dev/urandom"])

// The files a statement's redirects write. A redirect target is never one of the command's arguments, so without
// this `git status > src/index.ts` would be checked only as `git status`. `<>` opens its file for writing too.
// zsh's `>!` writes over a file as `>|` does, but the grammar takes the `!` for the name or its first letter.
function redirects(node: Node, ps: boolean, zsh = false) {
  const targets = ps
    ? psRedirects(node, false).map((text) => ({ text, node: undefined }))
    : node.descendantsOfType("file_redirect").flatMap((item) => {
        const redirect = item && bashRedirect(item)
        if (!redirect || !(WRITES.has(redirect.operator) || redirect.operator === "<>")) return []
        if (redirect.operator === ">&" && /^(\d+|-)$/.test(redirect.target)) return []
        const text =
          zsh && redirect.target.startsWith("!")
            ? redirect.target.slice(1) || (redirect.rest[0]?.text ?? "")
            : redirect.target
        return [{ text, node: redirected(item) }]
      })
  return targets.filter((target) => target.text && !DEVICES.has(target.text.toLowerCase()))
}

// Marks what a shell expands in a word, so that it still shows in the text the word becomes.
const EXPANDED = "\uE000"

// What a shell expands to a word without a blank, a quote or an operator in it.
const PLAIN_OUTPUT =
  /^\$\((?:pwd|nproc|whoami|date \+(?:%[YmdHMSsFTN]|[:_-])+|id -(?:un?|gn?)|uname(?: -\w+)?|mktemp(?: -d)?|git rev-parse (?:--show-toplevel|--git-dir|(?:--short )?HEAD))\)/
const KNOWN = ["HOME", "PWD", "SHELL", "BASH"]

// A word with what its shell expands in it marked, apart from what is known: the home folder, the folder the line is
// in, the shell itself, numbers of its own, and the variables the line sets (see settled).
function marked(word: string, kind: ShellID.Kind, variables: ReadonlyMap<string, string>) {
  if (kind === "cmd") return word.replace(/%[^%\s]+%/g, `${EXPANDED}$&`)
  if (kind !== "bash")
    return word.startsWith("'")
      ? word
      : word.replace(/`[\s\S]|\$(?!env:|(?:HOME|PWD|PSHOME|true|false|null)\b)(?=[\w({:])/gi, (item) =>
          item.startsWith("`") ? item : EXPANDED + item,
        )
  const mark = (text: string) =>
    text.replace(
      /\\[\s\S]|\$(?:(\w+)|\{(\w+)\})|\$(?=[({@*-])|`/g,
      (item: string, bare: string | undefined, braced: string | undefined, at: number) => {
        const name = bare ?? braced
        if (item.startsWith("\\") || (name && KNOWN.includes(name)) || PLAIN_OUTPUT.test(text.slice(at))) return item
        return (name && variables.get(name)) ?? EXPANDED + item
      },
    )
  return word
    .split(/(\\[\s\S]|\$'(?:\\[\s\S]|[^'\\])*'|'[^']*'|"(?:\\[\s\S]|[^"\\])*")/)
    .map((part, index) => (index % 2 === 1 && !part.startsWith('"') ? part : mark(part)))
    .join("")
}

// The variables a bash line sets once, in a statement of its own and to a plain word, before it uses them, where
// nothing else in it may set them.
function settled(root: Node) {
  const found = new Map<string, string>()
  const lines = commands(root).map((node) => {
    const words = parts(node).map((item) => bashWord(item.text))
    return words.slice(words.findIndex((word) => !["builtin", "command"].includes(word)))
  })
  if (lines.some((words) => ["source", ".", "eval"].includes(words[0]))) return found
  const setters = lines.filter(
    (words) => SETTERS.has(words[0]) || (words[0] === "printf" && /^-v/.test(words[1] ?? "")),
  )
  if (setters.some((words) => words.some((word) => word.includes("$") || word.includes("`")))) return found
  const declared = root.descendantsOfType(["declaration_command", "unset_command"])
  if (declared.some((node) => /^[^=\n]*["'\\$`]/.test(node?.text ?? ""))) return found
  for (const node of root.descendantsOfType("variable_assignment")) {
    const [, name, value] = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(node?.text ?? "") ?? []
    if (!name || node?.parent?.type !== "program" || node.nextSibling?.type === "&") continue
    if (setters.some((words) => words.slice(1).some((word) => word.endsWith(name)))) continue
    // The name stands alone where it is set, and only there.
    if (root.text.match(new RegExp(`(?<![\\w./-]|\\$\\{?)${name}\\b`, "g"))?.length !== 1) continue
    if (new RegExp(`\\$\\{?${name}\\b`).test(root.text.slice(0, node.startIndex - root.startIndex))) continue
    if (new RegExp(`\\$\\{${name}:?=`).test(root.text)) continue
    const word = bashWord(marked(value, "bash", found))
    if (/^[\w./:@%+,-]*$/.test(word)) found.set(name, word)
  }
  return found
}
const SETTERS = new Set(["read", "mapfile", "readarray", "getopts", "let", "set", "unset", "wait", "vared"])

// The line a command hands to a shell as text (`sh -c "..."`, `eval ...`, `bash <<'EOF'`), and the shell that reads it.
// `open`: what the text holds is known only once the line runs. `word`: which word of the command it is, if one alone.
function handed(
  node: Node,
  cwd: string,
  ps: boolean,
  shell: string,
  variables: ReadonlyMap<string, string>,
  behind: (node: Node) => boolean,
) {
  const kind = ShellID.toKind(Shell.name(shell))
  // What another command prints into the line is no file of its own.
  const own = parts(node, true)
  const words = own.flatMap((item) =>
    item.type === "process_substitution" ? [] : [marked(item.text, kind, variables)],
  )
  const read = CloudCli.filled(words.map((word) => shellWord(word, cwd, ps, shell)))
  const plain = CloudCli.nested(read)
  // The shells that come with Git read their words themselves where cmd starts them.
  const unix = plain && kind === "cmd" && !["cmd", "powershell", "pwsh"].includes(plain.shell ?? "cmd")
  const given = unix ? [read[0], ...unixWords(words.slice(1).join(" "))] : read
  const found = unix ? CloudCli.nested(given) : plain
  if (!found) return
  const same = !found.shell || (found.shell === "powershell" && ps) || found.shell === Shell.name(shell)
  const line = (text: string, word = -1) => ({
    text: text.replaceAll(EXPANDED, ""),
    open: text.includes(EXPANDED),
    shell: same ? shell : (found.shell ?? shell),
    // `eval` and `iex` run it in the shell itself, so its changes of folder stay.
    stays: !found.shell || (found.shell === "powershell" && ps),
    word,
  })
  if (found.script !== undefined) {
    const at = given.indexOf(found.script)
    // Where it stands among all words of the command, each of a list counted.
    const word = ps ? parts(node).findIndex((item) => item.text === own[at]?.text) : at
    return found.script.trim() ? line(found.script, word) : undefined
  }
  if (!found.input || kind !== "bash") return
  const input = inputOf(node)
  if (input) return line(textOf(input, (word) => bashWord(marked(word, kind, variables))))
  // What another command prints (`curl ... | sh`, `sh <(curl ...)`).
  const printed = behind(node) || node.children.some((child) => child?.type === "process_substitution")
  return printed ? { ...line(""), open: true } : undefined
}

// The text a line gives a command as its input, found as redirectsOf finds the command's redirects.
function inputOf(node: Node): Node | undefined {
  const parent = node.parent
  const kinds = ["heredoc_redirect", "herestring_redirect"]
  const own = node.children.findLast((child) => child !== null && kinds.includes(child.type))
  if (own || !parent) return own ?? undefined
  if (parent.type === "redirected_statement")
    return parent.children.findLast((child) => child !== null && kinds.includes(child.type)) ?? undefined
  if (!["list", "pipeline", "negated_command"].includes(parent.type) || parent.lastNamedChild?.id !== node.id) return
  return inputOf(parent)
}

// What a program gets of such a text. `read`: what a word of the line comes to.
function textOf(input: Node, read: (word: string) => string) {
  if (input.type === "herestring_redirect") return read(input.lastNamedChild?.text ?? "")
  const body = input.descendantsOfType("heredoc_body").find((item) => item !== null)?.text ?? ""
  const start = input.descendantsOfType("heredoc_start").find((item) => item !== null)?.text ?? ""
  return /['"\\]/.test(start) ? body : read(`"${body.replaceAll('"', '\\"')}"`)
}

// The text a line gives a command, as far as the line has it: in PowerShell the strings before it in its pipeline.
function codeInput(node: Node, ps: boolean) {
  const input = ps ? undefined : inputOf(node)
  if (input) return textOf(input, bashWord)
  const before = ps && node.parent?.type === "pipeline_chain" ? node.previousNamedSibling : null
  if (!before || before.type === "command") return ""
  return before
    .descendantsOfType("string_literal")
    .flatMap((item) => (item ? [psCode(item.text)] : []))
    .join("\n")
}

// The command a redirect belongs to: the last one of what the grammar attaches it to (see redirectsOf).
function redirected(node: Node) {
  const last = (item: Node): Node =>
    ["list", "pipeline", "negated_command"].includes(item.type) && item.lastNamedChild
      ? last(item.lastNamedChild)
      : item
  const body = node.parent?.type === "redirected_statement" ? node.parent.firstNamedChild : undefined
  return body ? last(body) : node
}

// The changes of folder made by the time a command of a bash line runs, in order. Undefined where the line leaves it
// open whether one of them was: only what stands before `&&` has surely succeeded, and a loop comes back to what is
// written after a command. One in brackets of its own ends with them, which `apart` tells.
function madeBefore(root: Node, changes: readonly Node[]) {
  type Place = { id: number; type: string; and: boolean; first?: Place; last?: Place; parent?: Place }
  // Read once from the top: the grammar looks for a node's parent from there each time.
  const places = new Map<number, Place>()
  const read = (node: Node, parent?: Place): Place => {
    const place: Place = {
      id: node.id,
      type: node.type,
      and: node.type === "list" && node.children.some((child) => child?.type === "&&"),
      parent,
    }
    places.set(node.id, place)
    const inner = node.namedChildren.flatMap((child) => (child ? [read(child, place)] : []))
    place.first = inner[0]
    place.last = inner.at(-1)
    return place
  }
  if (changes.length > 0) read(root)
  const within = (id: number) => {
    const found: Place[] = []
    for (let place = places.get(id); place; place = place.parent) found.push(place)
    return found
  }
  const own = changes.map((node) => ({
    node,
    start: node.startIndex,
    brackets: within(node.id).filter((place) =>
      ["subshell", "command_substitution", "process_substitution"].includes(place.type),
    ),
  }))
  const succeeded = (place: Place | undefined, done: Set<number>) => {
    if (place?.type === "command") done.add(place.id)
    if (place?.type === "redirected_statement") succeeded(place.first, done)
    if (!place?.and) return
    succeeded(place.first, done)
    succeeded(place.last, done)
  }
  const apart = new Set(own.flatMap((item) => (item.brackets.length > 0 ? [item.node.id] : [])))
  // Those before a command in the text and in no other brackets, whether they surely were or not.
  const earlier = (node: Node, around = within(node.id)) =>
    own.filter((item) => item.start < node.startIndex && item.brackets.every((place) => around.includes(place)))
  const before = (node: Node) => {
    if (changes.length === 0) return []
    const around = within(node.id)
    if (around.length === 0) return
    if (around.some((place) => ["while_statement", "c_style_for_statement"].includes(place.type))) return
    const done = new Set<number>()
    for (const place of around)
      if (place.parent?.and && place.parent.first?.id !== place.id) succeeded(place.parent.first, done)
    const found = earlier(node, around)
    return found.every((item) => done.has(item.node.id)) ? found.map((item) => item.node) : undefined
  }
  return { before, earlier: (node: Node) => earlier(node).map((item) => item.node), apart }
}

// Input redirects (`< .env`, and `<>`, which reads as well as writes).
function inputRedirects(node: Node, ps: boolean) {
  if (ps) return psRedirects(node, true)
  return node.descendantsOfType("file_redirect").flatMap((item) => {
    const redirect = item && bashRedirect(item)
    return redirect && (redirect.operator === "<" || redirect.operator === "<>") ? [redirect.target] : []
  })
}

// A bash redirect's operator, the file it names, and the words after that file, which bash passes to the command
// although the grammar keeps them with the redirect (`cat < a b`). The grammar splits `<>` around an error node.
function bashRedirect(item: Node) {
  const children = item.children.filter((child): child is Node => child !== null && child.type !== "file_descriptor")
  const index = children.findIndex((child) => child.isNamed && child.type !== "ERROR")
  if (index === -1) return
  return {
    operator: children
      .slice(0, index)
      .map((child) => child.text)
      .join(""),
    target: children[index].text,
    rest: children.slice(index + 1).map((child) => ({ type: child.type, text: child.text })),
  }
}

// PowerShell's redirect targets, either the ones `<` reads from or the ones every other file operator writes.
// PowerShell reserves `<` and refuses to parse a script that uses it, so its target is never written, but it still
// names the file the way bash's `< .env` does.
function psRedirects(node: Node, input: boolean) {
  return node.descendantsOfType("redirection").flatMap((item) => {
    const operator = item?.children.find((child) => child?.type === "file_redirection_operator")?.text
    const target = item?.children.find((child) => child?.type === "redirected_file_name")?.text.trim()
    if (!operator || !target || (operator === "<") !== input) return []
    return [target]
  })
}

// Public halves and certificates, which a command may name without a question also in a folder such as `.ssh`.
const PUBLIC = /\.(?:pub|crt|cer)$/i
// A property of an expression, not a file with the ending of a key: `jq .key`, `jq 'to_entries[].key'`.
const PROPERTY = /(?:^|[\s\])}])\.(?:[\w-]+\.)*key$/i
// The names a wildcard is tested against when the scan cannot list the folder it would match in.
const ENV_NAMES = [".env", ".env.local", ".env.development", ".env.production", ".env.test"]
const OTHER_NAMES = ASKED_FILES.flatMap((asked) => asked.patterns).filter(
  (pattern) => !pattern.includes("/") && !ENV_FILES.includes(pattern),
)
// What PowerShell (`$name`, `${name}`, `$(...)`) and cmd (`%NAME%`, `!NAME!`) expand inside a word.
const PS_EXPANSION = /\$\([^)]*\)?|\$\{[^}]*\}?|\$[\w:?]+/g
const CMD_EXPANSION = /%[^%]*%|![^!]*!/g
// What bash expands inside a word once its quotes are gone: `$name`, `${...}`, `$(...)` and `` `...` ``.
const BASH_EXPANSION = /\$\([^)]*\)?|\$\{[^}]*\}?|\$(?:[A-Za-z_]\w*|[0-9?!#@*$-])|`[^`]*`?/g

// A wildcard as a regular expression over names, lower-case ones for PowerShell and cmd. There `?` may also match
// nothing, as cmd lets a trailing one do. A `[...]` set stands for any one character, so the test can only match more.
// bash matches a leading dot only when the name spells it (`.en?`, not `*` or `?env`), which `hidden` says.
// A run of stars is one: each more would multiply the ways to try.
function wildcard(glob: string, win: boolean, hidden = win || !/^[*?[]/.test(glob)) {
  const source = (win ? glob.toLowerCase() : glob)
    .replace(/\*+/g, "*")
    .replace(/\[[^\]]*\]|[*?]|[^*?[]+|\[/g, (part) => {
      if (part === "*") return ".*"
      if (part === "?") return win ? ".?" : "."
      if (part.length > 1 && part.startsWith("[")) return "."
      return part.replace(/[.+^${}()|[\]\\]/g, "\\$&")
    })
  return new RegExp(`^${hidden ? "" : "(?!\\.)"}${source}$`, "s")
}

// The text with what `group` makes of each pair of brackets, those in one another from the inside out.
function grouped(text: string, [open, close]: "()" | "{}", group: (inner: string) => string) {
  const parts = [""]
  for (const piece of text.split(open === "(" ? /([()])/ : /([{}])/)) {
    if (piece === open) {
      parts.push("")
      continue
    }
    const inner = piece === close && parts.length > 1 ? parts.pop() : undefined
    parts[parts.length - 1] += inner === undefined ? piece : group(inner)
  }
  return parts.join(open)
}

// The options of a search that take no value and those that take one, each as letters and as words, from the help of each
// program. Where another one stands before it, the text a search looks for is not told from that one's value.
const GREP = [
  "basic-regexp binary byte-offset color colour count dereference-recursive extended-regexp files-with-matches",
  "files-without-match fixed-strings ignore-case no-ignore-case initial-tab invert-match line-buffered line-number",
  "line-regexp no-filename no-group-separator no-messages null null-data only-matching perl-regexp quiet recursive",
  "silent text with-filename word-regexp",
].join(" ")
// Some versions of grep read `--context` without a number.
const GREP_VALUED =
  "after-context before-context max-count include exclude exclude-dir label binary-files directories devices"
const SEARCHES = new Map(
  [
    ["grep", "abcEFGhHiIlLnoPqRrsTuUvVwxyzZ", GREP, "ABCmdD", GREP_VALUED],
    ["egrep", "abchHiIlLnoqRrsTuUvVwxyzZ", GREP, "ABCmdD", GREP_VALUED],
    ["fgrep", "abchHiIlLnoqRrsTuUvVwxyzZ", GREP, "ABCmdD", GREP_VALUED],
    [
      "rg",
      "0abcFHiIlLnNopPqsSuUvwxz.",
      [
        "auto-hybrid-regex binary no-binary block-buffered no-block-buffered byte-offset no-byte-offset case-sensitive",
        "column no-column no-config no-context-separator count count-matches crlf no-crlf debug no-encoding",
        "files-with-matches files-without-match fixed-strings no-fixed-strings follow no-follow",
        "glob-case-insensitive no-glob-case-insensitive heading no-heading hidden no-hidden ignore-case",
        "ignore-file-case-insensitive no-ignore no-ignore-dot no-ignore-exclude no-ignore-files no-ignore-global",
        "no-ignore-messages no-ignore-parent no-ignore-vcs include-zero invert-match no-invert-match json no-json",
        "line-buffered no-line-buffered line-number no-line-number line-regexp max-columns-preview no-messages mmap",
        "no-mmap multiline no-multiline multiline-dotall no-multiline-dotall no-unicode null null-data",
        "one-file-system no-one-file-system only-matching passthru pcre2 no-pcre2 no-pcre2-unicode no-pre pretty quiet",
        "no-require-git search-zip no-search-zip smart-case sort-files no-sort-files stats no-stats stop-on-nonmatch",
        "text no-text trace trim no-trim unrestricted vimgrep with-filename no-filename word-regexp",
      ].join(" "),
      "ABCdEgjmMrtT",
      [
        "after-context before-context context color colors context-separator encoding engine glob iglob max-columns",
        "max-count max-depth max-filesize replace sort sortr threads type type-not type-add type-clear",
      ].join(" "),
    ],
    [
      "git grep",
      "acEFGhHiIlLnopPqrvwWz",
      [
        "all-match basic-regexp break no-break cached color no-color column no-column count exclude-standard",
        "no-exclude-standard extended-regexp files-with-matches files-without-match fixed-strings full-name",
        "no-full-name function-context heading no-heading ignore-case no-ignore-case index no-index invert-match",
        "line-number no-line-number name-only null only-matching perl-regexp quiet recurse-submodules",
        "no-recurse-submodules recursive no-recursive show-function text textconv no-textconv untracked no-untracked",
        "word-regexp",
      ].join(" "),
      "ABCm",
      "after-context before-context context max-count max-depth threads",
    ],
  ].map(([name, letters, long, valued, longValued]) => [
    name,
    {
      letters,
      long: new Set(long.split(" ").map((word) => `--${word}`)),
      valued,
      longValued: new Set(longValued.split(" ").map((word) => `--${word}`)),
    },
  ]),
)

// What is left of a bash word without its quoted and escaped text.
function bare(word: string) {
  return word.replace(/\\[\s\S]|'[^']*'|"(?:[^"$`\\]|\\[\s\S])*"/g, "")
}

// The programs that print names they are given and open no file by them.
const PRINTS = new Set(["head", "tail", "wc", "sort", "uniq", "cut", "tr", "grep", "rg", "cat", "less"])

// Whether a search reads what another command prints, and hands what it finds to a command that may open it
// (`ls -a | grep .env | xargs cat`, `cat $(ls -a | grep .env)`).
function handsOn(node: Node, fed = false, on = false): boolean {
  const parent = node.parent
  if (!parent) return fed && on
  if (["command_substitution", "process_substitution"].includes(parent.type)) return handsOn(parent, fed, true)
  if (parent.type !== "pipeline") return handsOn(parent, fed, on)
  const stages = parent.namedChildren.filter((item) => item !== null)
  const at = stages.findIndex((item) => item.id === node.id)
  const later = stages.slice(at + 1).some((item) => {
    const command = item.type === "redirected_statement" ? item.namedChild(0) : item
    if (command?.type !== "command") return true
    const name = bashWord(command.childForFieldName("name")?.text ?? "")
    // `sort --files0-from=-` opens the files it is told of, and `cat $(cat)` those the inner one reads.
    const words = parts(command).map((part) => bashWord(part.text))
    const told = ShellQuiet.lists(words)
    // These put what they get in a file, whose lines another command may take for names.
    const puts =
      (name === "sort" && words.some((word) => /^(?:-\w*o|--o)/.test(word))) ||
      (name === "uniq" &&
        (words.filter((word) => !/^-./.test(word)).length > 2 || words.some((word) => /[*?[{$]/.test(word))))
    const reads =
      /`|[$<>]\(/.test(item.text) &&
      item
        .descendantsOfType(["command_substitution", "process_substitution"])
        .some((part) => !/^\$\((?:expr|nproc|tput)\b[^<>`$()|&;]*\)$/.test(part?.text ?? ""))
    return !PRINTS.has(name) || told || puts || reads
  })
  return handsOn(parent, fed || at > 0, on || later)
}

// The programs of a line that writes text to a file and opens no file by what stands in it.
const WRITES_ONLY = new Set([
  "cd",
  "echo",
  "git",
  "head",
  "ls",
  "mkdir",
  "printf",
  "sort",
  "tail",
  "touch",
  "true",
  "wc",
])

// Which words of a command are the message of a commit.
function messages(tokens: readonly string[]) {
  if (tokens[0] !== "git" || tokens[1] !== "commit") return []
  return tokens.flatMap((word, index) =>
    /^(?:-\w*m|--message)$/.test(tokens[index - 1]) || /^(?:--message=|-\w*m["'])/.test(word) ? [index] : [],
  )
}

// Which words of a bash command are text: the message of a commit, and what echo or printf print, unless another command
// gets it. `listing`: where the last command stands that takes names from a file.
function spoken(node: Node, tokens: readonly string[], root: Node, handed: boolean, listing: number | undefined) {
  const all = tokens.map((_, index) => index).slice(1)
  const listed = listing !== undefined && node.startIndex < listing
  if (tokens[0] === "git" && tokens[1] === "commit") return listed ? [] : messages(tokens)
  if (!["echo", "printf"].includes(tokens[0]) || /^-v/.test(tokens[1] ?? "") || handsOn(node, true, handed)) return []
  if (redirectsOf(node).length === 0) return all
  // Names put in a file of what to leave out open nothing (`grep -qxF .env .gitignore || echo .env >> .gitignore`), where
  // no command takes names from a file. In another file they may be a line that git runs, and behind a `!` git takes one in.
  const names =
    listing === undefined &&
    tokens.slice(1).every((word) => /^(?:\\n|[\w.*/\n-])+$/.test(bashWord(word))) &&
    redirectsOf(node).every((item) =>
      /(?:^|\/)(?:\.\w*ignore|\.git\/info\/exclude)$|^\/dev\/null$/.test(bashWord(bashRedirect(item)?.target ?? "")),
    )
  const only = commands(root).every((item) => {
    const name = item.childForFieldName("name")?.text ?? ""
    // What shows a file, and to no other command, before names are put in one.
    const shows = names && /^(?:cat|grep)$/.test(name) && item.startIndex < node.startIndex && !pipeline(item)
    return shows || WRITES_ONLY.has(name)
  })
  return only && !listed && !/[<`]|[$>]\(/.test(root.text) ? all : []
}

// Programs that take nothing typed next for a line of their own, so that none of it is read in the folder they are in.
const QUIET = new Set([
  ...FILES,
  ...TEXTS,
  ...(
    "[ basename cksum cmp comm cut date df diff dirname du egrep env exit export false fgrep file find grep head " +
    "hostname id kill ln local ls md5sum nproc paste printenv ps pwd readlink realpath return rg rmdir seq set sha1sum " +
    "sha256sum sleep sort stat tail tee test tree true uname uniq unset wait wc which whoami"
  ).split(" "),
])
// Those that would, but for what they are given here: a version to print, or what git shows without a pager.
const VERSIONED = new Set(
  "bash bun cargo docker gcc git go java make node npm npx pip pip3 pnpm python python3 ruby rustc tsc yarn".split(" "),
)
function shows([name = "", ...rest]: readonly string[]) {
  const program = path.basename(name)
  if (rest.length === 1 && VERSIONED.has(program) && /^(?:--version|-[vV])$/.test(rest[0]))
    return rest[0] !== "-v" || !/^(?:bash|python3?)$/.test(program)
  if (program !== "git") return false
  if (rest[0] === "add") return rest.every((word) => /^(?:[^-]|-[Aufv]+$|--(?:all)?$)/.test(word))
  return /^(?:status|rev-parse|ls-files|version)$/.test(rest[0] ?? "")
}
// Programs that read nothing that is typed, whatever they are given, and take no folder away, so that the shell itself
// reads the next line.
const STILL = new Set(
  (
    "[ basename cd chdir df dir dirname echo export false gci get-childitem get-location id ls mkdir nproc printf ps pwd " +
    "readlink realpath set-location sl stat test touch true uname whoami write-host write-output"
  ).split(" "),
)
// Words before a group or a loop, behind which the grammar reads neither.
const BEFORE_GROUPS = /(?<=^|[\s;&|(){}])(?:!|time(?:\s+-p)?|coproc(?:\s+\w+(?=\s*[{(]))?)(?=\s)/g
// Whether a command of a line waits for one typed next, while the rest of the line has yet to run, and whether it does so
// with the line editor. Where the grammar does not read the line, or a command of it runs a text, its words tell.
function pauses(root: Node, line: string, kind: ShellID.Kind): "reads" | "edits" | undefined {
  if (kind !== "bash" || root.hasError || runsText(line)) {
    if (!/(?:^|[\s;&|({"'`])(?:read|select|vared|mapfile|readarray)(?=$|[\s;&|)}"'`])/.test(line)) return
    return /(?:^|\s)-\w*e|\b(?:select|vared)\s/.test(line) ? "edits" : "reads"
  }
  if (root.descendantsOfType("for_statement").some((node) => node?.text.startsWith("select"))) return "edits"
  const { behind } = inputs(root, false)
  const waits = commands(root)
    .filter((node) => !behind(node))
    .map((node) => parts(node).map((part) => part.text.replace(/["'\\]/g, "")))
    .map((words) =>
      words.slice(
        words.findIndex((word) => !/^(?:-.*|\w+=.*|!|time|coproc|builtin|command|noglob|nocorrect)$/.test(word)),
      ),
    )
    .filter((words) => /^(?:read|vared|mapfile|readarray)$/.test(words[0]))
  if (waits.length === 0) return
  return waits.some((words) => words[0] === "vared" || words.some((word) => /^-\w*e/.test(word))) ? "edits" : "reads"
}

// Whether a line may give a text to its own shell or to another one, to run as a line.
function runsText(line: string) {
  return /\b(?:eval|iex|invoke-expression)\b/i.test(line) || (/\b\w*sh\b/.test(line) && /\s-\w*c\s/.test(line))
}

// The names of the functions a line may define. Where the grammar does not read the line, or a command of it runs a text,
// each name before `()` or behind `function` counts.
function defines(root: Node, line: string, kind: ShellID.Kind, unread = false) {
  if (unread || kind === "cmd" || root.hasError || runsText(line))
    return [
      ...line.matchAll(/\b(?:function|filter)\s+(?:global:)?([\w:.+-]+)|(?<![\w:.+-])([\w:.+-]+)\s*\(\s*\)/gi),
    ].map(([, word, name = word]) => name)
  return root
    .descendantsOfType(["function_definition", "function_statement"])
    .flatMap(
      (node) => node?.namedChildren.find((child) => /^(?:word|function_name)$/.test(child?.type ?? ""))?.text ?? [],
    )
    .map((name) => name.replace(/^global:/i, ""))
}

// Where what a line prints goes: to the screen, or, where another line hands it to a shell, to a command that may open what
// it gets, or also from one that prints names (`ls | sh -c "grep x" | xargs cat`). `line`: to the screen, and its shell
// reads no other line, so none can name what this one only says.
type Outlet = "line" | "screen" | "command" | "names"

// What a search's pattern says as names, each side of a choice on its own (`\.(env|pem)$`), at most so many.
function choices(pattern: string) {
  return Array.from({ length: 6 })
    .reduce<string[]>(
      (list) =>
        list
          .flatMap((text) => {
            const group = /\((?:\?[:=!])?([^()]*)\)/.exec(text)
            if (!group) return [text]
            const rest = text.slice(group.index + group[0].length)
            return group[1].split("|").map((part) => text.slice(0, group.index) + part + rest)
          })
          .slice(0, MOST_BRACES),
      [pattern.replace(/[\\^$]/g, "")],
    )
    .flatMap((text) => text.split("|"))
}

// Which words of a bash command name what it leaves out, and so no file it opens (`tar --exclude='.env*'`,
// `find . ! -name .env`, `zip -r a.zip . -x .env`, `git add . ':!.env'`).
const LEAVES_OUT = new Set([
  "bsdtar",
  "du",
  "egrep",
  "eslint",
  "fgrep",
  "grep",
  "gtar",
  "restic",
  "rsync",
  "tar",
  "zip",
])
function leftOut(tokens: readonly string[]) {
  const cut = tokens[0] === "zip" ? tokens.findIndex((word) => word === "-x" || word === "--exclude") : -1
  const end = cut === -1 ? -1 : tokens.findIndex((word, index) => index > cut && /^(?:-|@$)/.test(word))
  const not = (index: number) => tokens[index] === "!" || tokens[index] === "-not"
  return tokens.flatMap((word, index) => {
    if (/^--(?:exclude|exclude-dir|ignore-pattern)=/.test(word)) return [index]
    if (tokens[0] === "git" && /^:(?:[!^]|\(exclude\))/.test(word)) return [index]
    if (cut !== -1 && index > cut && (end === -1 || index < end)) return [index]
    if (/^--(?:exclude|exclude-dir|ignore-pattern)$/.test(tokens[index - 1]))
      return LEAVES_OUT.has(tokens[0]) ? [index] : []
    return tokens[0] === "find" && /^-i?(?:name|path)$/.test(tokens[index - 1]) && not(index - 2) && !not(index - 3)
      ? [index]
      : []
  })
}

// The strings in the code a command gives its program (`node -e "read('.env')"`), each of which may be a file it opens.
// One with a space in it is text.
const RUNS_CODE = /^(?:.*[\\/])?(?:bun|deno|node|perl|php|py|python[\d.]*|ruby)(?:\.exe)?$/i
function coded(words: readonly string[]) {
  return words
    .filter((_, index) => /^(?:-[a-zA-Z]*[ecErp]|--eval|--print|eval)$/.test(words[index - 1]))
    .flatMap(quoted)
}
function quoted(code: string) {
  return between(code, "\"'`").filter(
    (text) => /^[^\s'"$`\\]*[a-z]{2}[^\s'"$`\\]*$/i.test(text) && !/\b(?:process|import\.meta)\.env\b/.test(text),
  )
}
// What stands between two of the `quotes`. A quote without a second one begins no string, and none of its kind does
// behind it, so that the code is read once for each kind and not once for each quote.
function between(code: string, quotes: string): string[] {
  const found = [...code.matchAll(new RegExp(`([${quotes}])((?:\\\\[^]?|(?!\\1)[^\\\\])*)(\\1?)`, "g"))]
  const open = found.findIndex((match) => !match[3])
  if (open === -1) return found.map((match) => match[2])
  return [
    ...found.slice(0, open).map((match) => match[2]),
    ...between(code.slice(found[open].index + 1), quotes.replace(found[open][1], "")),
  ]
}
// The same for code of many lines that a program gets as its input. A string ends on its line there, as the sign in
// `# don't` begins none, and one between three quotes that goes on for lines is text.
function quotedLines(code: string) {
  return code
    .replace(/("""|''')[\s\S]*?\1/g, (text) => (text.includes("\n") ? "" : text))
    .split("\n")
    .flatMap(quoted)
}

// The words a bash line gives its variables, which any command of it may open. One set for a single command
// (`NAME=.env node index.js`) is not read by the line.
function values(root: Node) {
  return root.descendantsOfType(["variable_assignment", "for_statement"]).flatMap((node) => {
    const given = node?.parent?.type === "command" ? [] : (node?.childrenForFieldName("value") ?? [])
    return given
      .flatMap((item) => (item?.type === "array" ? item.namedChildren : [item]))
      .flatMap((item) => (item && !/\$\(|`|<\(/.test(item.text) && /\w/.test(item.text) ? [item.text] : []))
  })
}

// The strings a PowerShell line hands on or keeps in a variable: those that stand alone in a pipeline, or in a list there
// (`'.env' | gc`, `$f = '.env'; gc $f`).
function strings(root: Node) {
  const alone = (node: Node): boolean => {
    const parent = node.parent
    if (!parent || parent.type === "command_elements") return false
    if (parent.type === "pipeline_chain") return true
    return (parent.namedChildCount === 1 || parent.type === "array_literal_expression") && alone(parent)
  }
  return root.descendantsOfType("string_literal").flatMap((node) => (node && alone(node) ? [node.text] : []))
}

// Which word of a bash command is the text a search looks for, and so no file (`grep -rn process.env src`): the first
// one that is no option, and only where no option names the text or a file of texts instead, wherever it stands, and
// where the shell makes no option of a word (`$X`, `{-e,x}`, or `*` in a folder with a file of such a name).
function searched(words: readonly string[]) {
  const start = words[0] === "git" ? 2 : 1
  const flags = SEARCHES.get(words.slice(0, start).join(" "))
  if (!flags) return
  const rest = words.slice(start)
  const options = rest.map(bashWord)
  // How many words an option takes, none where it is not known.
  const size = (word: string) => {
    if (/^--[\w-]+=/.test(word) || flags.long.has(word)) return 1
    if (flags.longValued.has(word)) return 2
    const letters = /^-[^-]/.test(word) ? word.slice(1).split("") : []
    const other = letters.findIndex((letter) => !flags.letters.includes(letter))
    if (other === -1) return letters.length > 0 ? 1 : 0
    if (!flags.valued.includes(letters[other])) return 0
    return other === letters.length - 1 ? 2 : 1
  }
  const after = (at: number): number => {
    if (at >= options.length) return -1
    const words = size(options[at])
    return words === 0 ? at : after(at + words)
  }
  const first = after(0)
  const index = options[first] === "--" ? first + 1 : first
  if (first === -1 || rest[index] === undefined || (index === first && options[index].startsWith("-"))) return
  // After `--` every word is the text or a file.
  const open = index === first ? rest : rest.slice(0, first)
  if (open.some((word) => /[$`{"']/.test(bare(word)))) return
  if (open.some((word) => /[*?[]/.test(bare(word)) && !/^(?:[\w./~]|--[\w-]+=)/.test(word))) return
  const names = (word: string) => {
    if (!word.startsWith("--")) return /^-.*[ef]/.test(word)
    const name = word.replace(/=.*$/s, "")
    return name.length > 2 && ["--regexp", "--files"].some((option) => option.startsWith(name))
  }
  if (options.slice(0, open.length).some(names)) return
  return /[*?[\]{}$`"']/.test(bare(rest[index])) ? undefined : start + index
}

// Whether a bash line may make something else of a program's name: by a function, a variable, or one of the shell's own
// words other than a change of folder.
function renames(root: Node, settings = false) {
  if (root.hasError) return true
  if (root.descendantsOfType([...STATEMENTS, "for_statement"]).some((node) => node && !(settings && harmless(node))))
    return true
  return commands(root).some((node) => {
    const text = settings ? node.text.replace(/^time\s+(?=\w)/, "") : node.text
    const name = text.split(/\s/)[0]
    if (settings && /^printf\s+(?![\s"'\\]*-|\s)/.test(text)) return false
    return !/^[\w./:+-]+$/.test(name) || (CHANGES.has(name.toLowerCase()) && !CWD.has(name.toLowerCase()))
  })
}

// Whether a statement only sets variables that leave a search the program it is, and its options as written.
function harmless(node: Node) {
  if (node.type === "variable_assignments") return true
  if (node.type === "for_statement") return !STEERS.test(node.childForFieldName("variable")?.text ?? "PATH")
  if (node.type === "declaration_command")
    return (
      /^(?:export|readonly)\s+(?!-)/.test(node.text) &&
      node.namedChildren.every(
        (item) => item?.type === "variable_assignment" || (item?.type === "variable_name" && !STEERS.test(item.text)),
      )
    )
  const [, name, value] = /^(\w+)\+?=([\s\S]*)$/.exec(node.text) ?? []
  if (node.type !== "variable_assignment" || !name) return false
  if (name === "PATH")
    return bashWord(value)
      .split(":")
      .every((part) => /^(?:[/~]|\$\{?(?:PATH|HOME)\b)/.test(part))
  return !STEERS.test(name)
}

// The variables that decide what a search or its shell does.
const STEERS = /^(?:PATH|GREP|RIPGREP|GIT|LD|DYLD|BASH|ENV|ZDOTDIR|IFS|SHELLOPTS|FPATH|fpath|path)(?:_|$)/

// The same for a wildcard: a name's ending (`*.pem`) stands for a file with the wildcard's own stem. One that spells less
// than two letters of a name or an ending (`*`, `index.*`) is tested against the environment files alone, and one that
// spells no more than a word in the ending of these (`*test*`) looks for other files.
function examples(glob: string) {
  const dot = glob.lastIndexOf(".")
  const spelled = glob.split(/\[[^\]]*\]|[*?]/).filter((piece) => /[a-z]/i.test(piece))
  const env = ENV_NAMES.filter(
    (name) =>
      spelled.length === 0 ||
      spelled.some((piece) => name.toLowerCase().lastIndexOf(piece.toLowerCase(), ".env".length) !== -1),
  )
  if (glob.slice(dot + 1).replace(/\[[^\]]*\]|\W/g, "").length < 2) return env
  return [
    ...env,
    ...OTHER_NAMES.flatMap((name) => {
      if (!name.startsWith("*")) return [name]
      return dot < 0 ? [] : [glob.slice(0, dot) + name.slice(1)]
    }),
  ]
}

// A word as a path, and what follows an option, a revision or a command in it (`--netrc-file=.netrc`, `HEAD:id_rsa`,
// `sh -c "cat id_rsa"`, `-i.netrc`).
function spellings(word: string) {
  // The colon of a drive on Windows parts nothing (`C:/work/a.txt`, `--file=C:/work/a.txt`).
  const drive = process.platform === "win32" ? /(?:^|[=:@\s])([a-z]:[\\/][^=:@\s]*)$/i.exec(word)?.[1] : undefined
  return [...new Set([word, drive ?? word.replace(/^.*[=:@\s]|^-[A-Za-z]/s, "")])]
}

// Whether the read tool asks for a file by its name before any rule of the person's own (AgentV2.readDefaults), so a
// shell command that names one asks the same way. Only the name counts, and the folders from one that starts with a dot
// (`.ssh/config`): the rest of a word need not be a path (`s/process.env.A/b/`). "word" is a name that is not always a
// file's: see ASKED_WORDS and PROPERTY.
function asked(file: string) {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1)
  const hidden = /(?:^|[\\/])(\.[^.\\/][^\\/]*[\\/].*)$/s.exec(file)?.[1]
  // A long line names a file of one name in thousands of folders, and the rules are many.
  const key = `${name}\0${hidden ?? ""}`
  if (!ASKED.has(key)) {
    if (ASKED.size >= 1_000) ASKED.clear()
    ASKED.set(key, askedAs(name, hidden))
  }
  return ASKED.get(key)
}

const ASKED = new Map<string, "file" | "word" | undefined>()
function askedAs(name: string, hidden?: string) {
  const asks = (rules: typeof AgentV2.readDefaults) =>
    [name, hidden].some((part) => {
      const rule = part && PermissionV2.evaluate("read", part, rules)
      return rule && rule.effect === "ask" && (ENV_FILES.includes(rule.resource) || !PUBLIC.test(name))
    })
  if (!asks(AgentV2.readDefaults)) return
  const plain = (resource: string) => ASKED_WORDS.includes(resource) || (resource === "*.key" && PROPERTY.test(name))
  return asks(AgentV2.readDefaults.filter((rule) => !plain(rule.resource))) ? "file" : "word"
}

function unquote(text: string) {
  if (text.length < 2) return text
  const first = text[0]
  const last = text[text.length - 1]
  if ((first === '"' || first === "'") && first === last) return text.slice(1, -1)
  return text
}

// The word a program gets from cmd: `^` escapes the next character outside double quotes, and the quotes themselves
// are dropped, so `.e^nv` and `".e"nv` both open `.env`.
function cmdWord(text: string) {
  return text.replace(
    /"([^"]*)"?|\^([\s\S]?)/g,
    (_, quoted: string | undefined, escaped: string | undefined) => quoted ?? escaped ?? "",
  )
}

// The words a Unix program on Windows, such as the `sh` and `cat` that come with Git, makes of what cmd passes it. It
// gets one line, not words, and splits that nearly as bash does: a single quote quotes, and an open quote runs to the end.
function unixWords(text: string) {
  return (text.match(/(?:'[^']*'?|"(?:[^"\\]|\\[\s\S])*"?|[^\s'"])+/g) ?? []).map(bashWord)
}

// The code a PowerShell string holds.
function psCode(text: string) {
  const here = /^@["'][ \t]*\r?\n([\s\S]*)\n["']@$/.exec(text)?.[1]
  const single = /^@?'/.test(text)
  const code = here ?? unquote(text).replaceAll(single ? "''" : '""', single ? "'" : '"')
  return single ? code : code.replace(/`([\s\S])/g, "$1")
}

// The word a program gets from bash once bash removes quotes and escapes: `.e""nv`, `.e\nv`, `$'.env'` and
// `$'\x2eenv'` all open `.env`. An expansion is kept as written, so a word that holds one stays unknown.
function bashWord(text: string) {
  return text.replace(
    /\\([\s\S]?)|'([^']*)'?|\$'((?:\\[\s\S]|[^'\\])*)'?|\$?"((?:\\[\s\S]|[^"\\])*)"?|\$\([^)]*\)?|\$\{[^}]*\}?|`[^`]*`?/g,
    (match, escaped?: string, single?: string, ansi?: string, double?: string) => {
      if (escaped !== undefined) return escaped === "\n" ? "" : escaped
      if (single !== undefined) return single
      if (ansi !== undefined) return ansiC(ansi)
      if (double !== undefined) return double.replace(/\\\n/g, "").replace(/\\([$`"\\])/g, "$1")
      return match
    },
  )
}

// The text of a bash `$'...'` string, with its escapes decoded as bash decodes them.
function ansiC(text: string) {
  return text.replace(
    /\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|c([\s\S])|([\s\S]))/g,
    (match, hex?: string, short?: string, long?: string, octal?: string, control?: string, other?: string) => {
      if (hex) return String.fromCharCode(parseInt(hex, 16))
      const point = short ?? long
      if (point) return parseInt(point, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(point, 16)) : match
      if (octal) return String.fromCharCode(parseInt(octal, 8) & 0xff)
      if (control !== undefined) return String.fromCharCode(control.charCodeAt(0) & 0x1f)
      return ANSI_ESCAPES[other ?? ""] ?? match
    },
  )
}

const ANSI_ESCAPES: Record<string, string> = {
  a: "\x07",
  b: "\b",
  e: "\x1b",
  E: "\x1b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?",
}

function home(text: string) {
  if (text === "~") return os.homedir()
  if (text.startsWith("~/") || text.startsWith("~\\")) return path.join(os.homedir(), text.slice(2))
  return text
}

function envValue(key: string) {
  if (process.platform !== "win32") return process.env[key]
  const name = Object.keys(process.env).find((item) => item.toLowerCase() === key.toLowerCase())
  return name ? process.env[name] : undefined
}

function auto(key: string, cwd: string, shell: string) {
  const name = key.toUpperCase()
  if (name === "HOME") return os.homedir()
  if (name === "PWD") return cwd
  if (name === "PSHOME") return path.dirname(shell)
}

function expand(text: string, cwd: string, shell: string) {
  const out = unquote(text)
    .replace(/\$\{env:([^}]+)\}/gi, (_, key: string) => envValue(key) || "")
    .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, (_, key: string) => envValue(key) || "")
    .replace(/\$(HOME|PWD|PSHOME)(?=$|[\\/])/gi, (_, key: string) => auto(key, cwd, shell) || "")
  return home(out)
}

// A word as the program it is passed to gets it: unquoted, with PowerShell's `$env:`, `$HOME` and `$PWD` expanded,
// PowerShell's backtick escapes, cmd's `^` escapes and double quotes, and bash's quotes and escapes removed, so a path
// rule tests the file the program opens.
function shellWord(arg: string, cwd: string, ps: boolean, shell: string) {
  if (ps) return expand(arg, cwd, shell).replace(/`([\s\S])/g, "$1")
  if (Shell.name(shell) === "cmd") return home(cmdWord(unquote(arg)))
  return home(bashWord(arg))
}

// A word a command writes to, read as shellWord reads it, except that bash and zsh also expand a leading $HOME or
// $XDG_CONFIG_HOME (see posixHome).
function targetWord(arg: string, cwd: string, ps: boolean, shell: string) {
  if (ps || Shell.name(shell) === "cmd") return shellWord(arg, cwd, ps, shell)
  return home(posixHome(arg, bashWord(arg)))
}

// Whether a command removes or overrides the agent marker: it names the marker at all (`unset`, `env -u`, an assignment,
// PowerShell's `Env:`), or starts a program with an emptied environment (`env -i`, `env -`, bash's `exec -c`,
// PowerShell's `-UseNewEnvironment`).
export function dropsMarker(command: string) {
  // What a search looks for and the message of a commit are text. Quoted text is passed over as a whole, so no separator
  // in it begins a search.
  const said = command
    .replace(/\\\r?\n/g, "")
    .replace(/\bgit\s+commit\b(?:[^;&|\n"'`$()]|"(?:[^"$`\\]|\\[\s\S])*"|'[^']*')*/g, (text) =>
      text.replace(/(\s-\w*m|\s--message)[=\s]*(?:"(?:[^"$`\\]|\\[\s\S])*"|'[^']*')/g, "$1"),
    )
    .replace(
      /\\[\s\S]|'[^']*'|"(?:[^"$`\\]|\\[\s\S])*"|(^|[;&|(\n`])[ \t]*(?:grep|egrep|fgrep|rg|git[ \t]+grep|find)\s(?:[^;&|\n(`"'\\]|\\[\s\S]|'[^']*'|"(?:[^"$`\\]|\\[\s\S])*")*/g,
      (text, start?: string) => (start === undefined || /\s-(?:exec|ok)/.test(text) ? text : start),
    )
  // The ways to read each option exclude one another, so a long line of them is read once.
  return (
    command.includes(AGENT_MARKER) ||
    /(?:^|[\s;&|(`/"'])env["']?(?:\s+["']?(?:(?:-[uCa]|--(?:unset|chdir|argv0))\s+[^-\s]\S*|-(?!(?:[uCa]|-(?:unset|chdir|argv0))\s)\S+|\w+=\S*))*?\s+["']?(?:-[0v]*i\w*|--ignore-environment|-)(?=[\s"']|$)/.test(
      said,
    ) ||
    /(?:^|[;&|(){}`\n"'!]|\b(?:then|do|else|elif|if|while|until|time|coproc|command|builtin)\s)[ \t]*(?:-p\s+)?(?:(?:\w+=\S*|\d*[<>]>?\s*[^\s<>&|]\S*)\s+)*\\?exec["']?(?:\s+(?:-[cl]*a\s+[^-\s]\S*|-(?![cl]*a\s)\S+))*?\s+["']?-l*c[^\s'"]*(?=\s|$)/.test(
      said,
    ) ||
    /-UseNewEnvironment\b/i.test(command)
  )
}

// bash and zsh expand a word that starts with `$HOME`, `${HOME}`, `$XDG_CONFIG_HOME` or `${XDG_CONFIG_HOME}`, bare or
// in double quotes, before the program sees it: the commonest spelling of a global prompt file
// (`cp x $HOME/.config/vector/AGENTS.md`), which the scan would otherwise ask for as written, inside the worktree. The
// shell Vector starts inherits this process's environment. Single quotes and a backslash keep the text as written.
// Only write targets are read this way (section 8.2), so the edit rules and the prompt guard see the file a write lands
// on. Reads, git diff paths and input redirects keep `$HOME` unknown, as the shell decides where it points, so the
// read-only agents still refuse them.
function posixHome(raw: string, word: string) {
  if (!/^"?\$\{?(?:HOME|XDG_CONFIG_HOME)\b/.test(raw)) return word
  return word.replace(/^\$(?:\{(HOME|XDG_CONFIG_HOME)\}|(HOME|XDG_CONFIG_HOME))(?=$|\/)/, (match, braced, bare) => {
    if ((braced ?? bare) === "HOME") return os.homedir()
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config")
  })
}

// A word split into its folder and the name of the file it opens. Windows opens a name whatever its case and without its
// trailing spaces and dots: `.ENV` and `'.env '` are `.env`. NTFS ends a file name at its first colon: `.env::$DATA` is
// the file's own content and `.env:notes` one of its alternate streams. A colon inside an expansion (`%X:~0,0%`) is not
// part of the name. These rules hold for PowerShell and cmd on any system, so the scan does not depend on where it runs.
function fileName(text: string, win: boolean, expansion: RegExp) {
  const word = text.replace(win ? /(?<=[^\\/])[\\/]+$/ : /(?<=[^/])\/+$/, "")
  const base = win ? path.win32.basename(word) : path.basename(word)
  const dir = word.slice(0, word.length - base.length)
  if (!win) return { dir, name: base }
  const colon = base.replace(expansion, (text) => "*".repeat(text.length)).indexOf(":")
  return { dir, name: (colon === -1 ? base : base.slice(0, colon)).replace(/[ .]+$/, "") }
}

// The name behind the last colon of a word without a blank, but for that of a drive or a variable (`$script:a`).
// `:!.env` leaves the file out.
const BEHIND = /^(?!(?:[a-z]|\$\w+):)(?:[^\s"'`(){}]|[$@]\{[^\s{}]*\})*:([^\s:\\/!^(][^\s:\\/]*)$/i

// A provider may be named with its module (`Microsoft.PowerShell.Core\FileSystem::C:\x`).
function provider(text: string) {
  const match = text.match(/^(?:[\w.]+\\)?([A-Za-z]+)::(.*)$/s)
  if (match) {
    if (match[1].toLowerCase() !== "filesystem") return
    return match[2]
  }
  const prefix = text.match(/^([A-Za-z]+):(.*)$/)
  if (!prefix) return text
  if (prefix[1].length === 1) return text
  return
}

// The item a PowerShell variable reaches through a provider: `${C:\x}`, `$c:x` and `${FileSystem::C:\x}` read and
// write a file, `${function:git}` a function. `file` is the file system path, when there is one, and `folder` marks a
// drive that may map a folder the scan cannot place. Environment variables (`$env:A`) and scoped variables
// (`$global:a`) are plain variables.
function providerItem(text: string) {
  const name = text.startsWith("${") ? text.slice(2, -1).replace(/`([\s\S])/g, "$1") : text.slice(1)
  const qualified = name.match(/^(?:[\w.]+\\)?(\w+)::(.*)$/s)
  if (qualified) {
    const kind = qualified[1].toLowerCase()
    if (kind === "environment" || kind === "variable") return
    return { name, file: kind === "filesystem" ? qualified[2] : undefined, folder: false }
  }
  const drive = name.match(/^(\w+):/)
  if (!drive || PS_SCOPES.has(drive[1].toLowerCase())) return
  if (drive[1].length === 1) return { name, file: name, folder: false }
  return { name, file: undefined, folder: !PS_ITEM_DRIVES.has(drive[1].toLowerCase()) }
}

// How a statement uses a variable: `${C:\x} = 'v'` and a foreach loop only write it, `+=`, `++` and `--` read and
// write it, and anywhere else it is read.
function variableUse(node: Node) {
  if (node.parent?.type === "foreach_statement") return { read: false, write: true }
  for (let item = node.parent; item && item.type !== "statement_list"; item = item.parent) {
    if (/^(pre|post)_(increment|decrement)_expression$/.test(item.type)) return { read: true, write: true }
    // Reached from the value side of an assignment.
    if (item.type === "assignment_expression") break
    if (item.type !== "left_assignment_expression") continue
    const operator = item.parent?.children.find((child) => child?.type === "assignement_operator")?.text
    return { read: operator !== "=" || item.text.trim() !== node.text, write: true }
  }
  return { read: true, write: false }
}

function dynamic(text: string, ps: boolean, shell: string) {
  if (text.startsWith("(") || text.startsWith("@(")) return true
  if (text.includes("$(") || text.includes("${") || text.includes("`")) return true
  if (ps) return /\$(?!env:)/i.test(text)
  // cmd expands `%USERPROFILE%` (and `!NAME!` under delayed expansion) before the program sees the word, so
  // `%USERPROFILE%\.ssh\id_rsa` would otherwise pass for a path inside the project. Its `^` escapes are already gone.
  if (/[%!]/.test(text) && Shell.name(shell) === "cmd") return true
  // Left over from home(): bash expands `~root`, `~+` and `~-` to directories the scan does not know.
  return text.includes("$") || text.startsWith("~")
}

function prefix(text: string) {
  const match = /[?*[]/.exec(text)
  if (!match) return text
  if (match.index === 0) return
  return text.slice(0, match.index)
}

function pathArgs(list: Part[], ps: boolean, cmd = false) {
  if (!ps) {
    return list
      .slice(1)
      .filter(
        (item) =>
          !item.text.startsWith("-") &&
          !(cmd && item.text.startsWith("/")) &&
          !(list[0]?.text === "chmod" && item.text.startsWith("+")),
      )
      .map((item) => item.text)
  }

  const out: string[] = []
  let want = false
  for (const item of list.slice(1)) {
    if (want) {
      out.push(item.text)
      want = false
      continue
    }
    if (item.type === "command_parameter") {
      const flag = item.text.toLowerCase()
      if (SWITCHES.has(flag)) continue
      want = FLAGS.has(flag)
      continue
    }
    out.push(item.text)
  }
  return out
}

// Options of cp, mv, install and ln whose value is the next word.
const VALUED = new Set(["-t", "--target-directory", "-m", "--mode", "-o", "--owner", "-g", "--group", "-S", "--suffix"])

type Write = { target: string; sources: string[]; folder: boolean }
// The commands writes() reads.
const WRITERS = new Set(["cp", "mv", "install", "ln", "tee", "sed", "dd", "git"])

// The files a bash command writes by name rather than through a redirect (section 8.2), best effort: the last operand of
// cp, mv, install and ln, or the folder -t names, every file of tee and of sed -i, dd's of=, and the file git's --output
// names. Interpreters, git apply and patch write files this does not see. PowerShell's and cmd's forms of these are
// psWrites and cmdWrites.
function writes(cmd: string, words: readonly string[]): Write[] {
  const file = (target: string) => ({ target, sources: [], folder: false })
  if (cmd === "dd") return words.flatMap((word) => (word.startsWith("of=") ? [file(word.slice(3))] : []))
  if (cmd === "tee") return words.filter((word) => !word.startsWith("-") && !STREAMS.includes(bashWord(word))).map(file)
  if (cmd === "sed") return edited(words).map(file)
  if (cmd === "git") return gitOutput(words).map(file)
  if (!["cp", "mv", "install", "ln"].includes(cmd)) return []
  // `install -d` only makes folders.
  if (cmd === "install" && words.some((word) => /^-[A-Za-z]*d/.test(word) || word === "--directory")) return []
  const operands = words.filter((word, index) => !word.startsWith("-") && !VALUED.has(words[index - 1] ?? ""))
  const named = words.findIndex((word) => word === "-t" || word === "--target-directory")
  const folder =
    words.find((word) => word.startsWith("--target-directory="))?.slice("--target-directory=".length) ??
    (named === -1 ? undefined : words[named + 1])
  if (folder) return [{ target: folder, sources: operands, folder: true }]
  if (operands.length < 2) return []
  return [{ target: operands[operands.length - 1], sources: operands.slice(0, -1), folder: false }]
}

// A word, and the words in it where it is a line for a shell, as that shell reads them and without all their quotes. A
// path joined to the letter of an option is a word of its own (`-fsrc/a.txt`).
function wordsIn(raw: string) {
  const text = bashWord(raw)
  const words = text.match(/(?:\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|[^\s;&|()<>="'\\])+/g) ?? []
  const found = [text, ...words.map(bashWord), ...text.replace(/["']/g, "").split(/[\s;&|()<>=]+/)]
  return [...new Set(found.flatMap((word) => (/^-\w[^/]*\//.test(word) ? [word, word.slice(2)] : [word])))]
}

// How many names of a line are looked up, and how many words from each folder it may stand in.
const MOST_LOOKS = 40_000
// What stands in a word for what only a run of the line tells.
const UNKNOWN = "\0"
// The same for names a command lists, which lie in the folder it stands in or are written on the line.
const LISTED = "\x01"
// What find may find below the folder it starts in: a name that is not there, so nothing is taken for it.
const BELOW = "\x02"
// A folder made for the line alone.
const TEMPORARY = path.join(os.tmpdir(), "tmp")
const OPEN = /[?*[$`\0]/
// A path that goes on behind a descriptor, or from the folder of another process.
const DESCRIPTOR = /^\/(?:dev|proc\/[^/]*)\/fd\/[^/]+\/+/
const FOLLOWED = new RegExp(`${DESCRIPTOR.source}|^/proc/(?!self/|thread-self/)[^/]+/(?:cwd|root)(?:/|$)`)
const COMPLETED = /[$`\0]/
// `/$X/a` in Git Bash, where X may be a drive.
const DRIVE = /^\/+[^/]?\0/

// The values the line itself gives the variables of bash, as they are written: what is assigned, and the words of a
// `for`. UNKNOWN where a command gives the value.
function assigned(root: Node) {
  const found = new Map<string, string[]>()
  const add = (name: string | undefined, values: string[]) => {
    if (name) found.set(name, [...(found.get(name) ?? []), ...values])
  }
  // Also as a word of a command (`env HOME=/x sh`) or of a text that a shell gets.
  for (const [, name, value] of root.text.matchAll(
    /\b(HOME|CDPATH)=("[^"]*"|'[^']*'|[^\s;&|<>"'`()]*(?=[\s;&|<>"'`)]|$))/g,
  ))
    add(name, [value])
  for (const node of root.descendantsOfType(["variable_assignment", "for_statement", "command"])) {
    if (!node) continue
    if (node.type === "variable_assignment") {
      const value = node.childForFieldName("value")
      add(
        node.childForFieldName("name")?.text.replace(/\[[\s\S]*$/, ""),
        /^[^=]*\+=/.test(node.text)
          ? [UNKNOWN]
          : value?.type === "array"
            ? value.namedChildren.flatMap((item) => (item ? [item.text] : []))
            : [value?.text ?? ""],
      )
      continue
    }
    if (node.type === "for_statement") {
      add(
        node.childForFieldName("variable")?.text,
        node.childrenForFieldName("value").flatMap((item) => (item ? [item.text] : [])),
      )
      continue
    }
    const [name, ...words] = parts(node).map((item) => bashWord(item.text))
    if (!["read", "mapfile", "readarray", "getopts", "printf"].includes(name)) continue
    if (name === "printf" && words[0] !== "-v") continue
    for (const word of ["REPLY", "MAPFILE", ...words]) if (/^[A-Za-z_]\w*$/.test(word)) add(word, [UNKNOWN])
  }
  return found
}

// The words that a function or a line for a shell is given, each with all it can be, from `$0` on. `more`: what xargs puts
// behind them. `found`: what `{}` is in the line, by xargs or find.
type Given = {
  readonly words: readonly (readonly string[])[]
  readonly more?: readonly string[]
  readonly found?: readonly string[]
}

// What `$0` to `$9` and `$@` stand for by all that is given. `shift` moves each one up.
function numbered(all: readonly Given[], shifts: boolean) {
  return ["@", "*", ...Array(10).keys()].flatMap((name): [string, string[]][] => {
    const [from, to] = typeof name === "string" ? [1] : [name, shifts ? undefined : name + 1]
    const values = all.flatMap((item) => [...item.words.slice(from, to).flat(), ...(item.more ?? [])])
    return values.length ? [[String(name), values]] : []
  })
}

const distinct = (links: Earlier["links"]) => [...new Map(links.map((link) => [link.join("\0"), link])).values()]

const MOST_VALUES = 32
// What a line leaves for the next: the values and links it finds, with its own.
function passedOn(
  earlier: Earlier,
  own: ReadonlyMap<string, readonly string[]>,
  links: Earlier["links"],
  renamed: boolean,
): Earlier {
  return {
    renamed,
    values: new Map([
      ...earlier.values,
      ...[...own].map(([name, values]) => {
        const all = [...new Set([...(earlier.values.get(name) ?? []), ...values])]
        return [name, all.length > MOST_VALUES ? [UNKNOWN, ...all.slice(-MOST_VALUES)] : all] as const
      }),
    ]),
    links: distinct([...earlier.links, ...links]).slice(-200),
  }
}

// Windows tells no letter from its capital.
const folded = (name: string) => (process.platform === "win32" ? name.toLowerCase() : name)

const LOOPS = ["while_statement", "for_statement", "c_style_for_statement", "foreach_statement", "do_statement"]
// So many folders that the changes of one loop lead to.
const MOST_ROUNDS = 64
const MOST_LINKED = 64
// Where a path leads over links that are not there yet, by their names: up to four in one another, and so many each time.
function overLinks(links: ReadonlyMap<string, Earlier["links"]>, text: string, from: string) {
  if (links.size === 0) return []
  const step = (name: string) => {
    const parts = (path.isAbsolute(name) ? FSUtil.windowsPath(name) : `${from}/${name}`).split(
      process.platform === "win32" ? /[\\/]/ : "/",
    )
    return parts.flatMap((part, index) => {
      const open = /[*?[]/.test(part) && wildcard(folded(part), false)
      const named = open
        ? [...links].flatMap(([key, all]) => (open.test(key) ? all : []))
        : (links.get(folded(part)) ?? [])
      const folder = named.length > 0 && path.resolve(`${parts.slice(0, index).join("/")}/`)
      return named.flatMap(([link, to]) =>
        folder && folded(path.dirname(link)) === folded(folder) ? [[to, ...parts.slice(index + 1)].join("/")] : [],
      )
    })
  }
  const found = new Set<string>()
  Array.from({ length: 4 }).reduce<string[]>(
    (names) => {
      const next = [...new Set(names.flatMap(step))].filter((name) => !found.has(name)).slice(0, MOST_LINKED)
      for (const name of next) found.add(name)
      return next
    },
    [text],
  )
  return [...found]
}

// The words bash can make of one by its variables and `$( )`, at most so many of them.
const MOST_WORDS = 64
const COMPLETES =
  /\\[\s\S]|'[^']*'|\$\(\([^)]*\)\)|\$\((?:[^()]|\([^()]*\))*\)|`[^`]*`|\$\{(?:[^{}]|\{[^{}]*\})*\}|\$\w+|\$[@*#?$!-]/g
type Values = {
  readonly values: ReadonlyMap<string, readonly string[]>
  /** Those of the lines before, which something else may have changed since. */
  readonly before: Earlier["values"]
  /** What a variable was completed to, by how deep it stood in others: many may name one another. */
  readonly known: Map<string, string[]>
  readonly cwd: string
  readonly worktree: string
  /** Set where each path counts that a command such as `dirname` or `find` prints: whether find finds its start too. */
  readonly itself?: (start: string, tests: readonly string[]) => boolean
}
function completions(written: string, input: Values, depth = 0): string[] {
  // The home folder is the one the variable names.
  const homes = [...(input.before.get("HOME") ?? []), ...(input.values.get("HOME") ?? [])]
  const text = homes.length > 0 ? written.replace(/^~(?=\/|$)/, "$HOME") : written
  if (!/[$`]/.test(text)) return [text]
  if (depth > 4) return [UNKNOWN]
  const cooked = (raw: string) =>
    completions(raw, input, depth + 1).flatMap((item) => {
      const word = home(bashWord(item))
      return /\s/.test(word) ? [word, ...word.split(/\s+/)] : [word]
    })
  const variable = (name: string): string[] => {
    if (name === "HOME") {
      // One that names it again means one set before it, or the usual one.
      const found =
        input.known.get(name) ??
        [1, 2].reduce<string[]>(
          (before) => {
            const known = new Map([[name, before]])
            const set = homes.flatMap((value) => completions(value, { ...input, known }, 1))
            return [...new Set([...set.map((value) => home(bashWord(value))), os.homedir()])].slice(-MOST_WORDS)
          },
          [os.homedir()],
        )
      input.known.set(name, found)
      return found
    }
    const own = input.values.get(name)
    const values = [...(own ?? []), ...(input.before.get(name) ?? []).filter((value) => value !== UNKNOWN)]
    const key = `${depth} ${name}`
    // The words of a function may be missing, and one that calls itself tells nothing new after a while.
    const told =
      own && /^(?:\d|[@*])$/.test(name)
        ? [...(depth < 2 ? [""] : []), ...values.filter((value) => depth < 3 || !/[$`]/.test(value))]
        : values
    const found =
      input.known.get(key) ??
      told.flatMap((value) => (value === UNKNOWN ? [UNKNOWN] : cooked(value))).slice(0, MOST_WORDS)
    input.known.set(key, found)
    if (own) return found
    if (name === "PWD" || name === "OLDPWD") return [...found, input.cwd]
    if (/^\d+$|^\W$/.test(name)) return [...found, ""]
    // A profile the shell reads may set one that is not known here.
    return [...found, process.env[name] ?? UNKNOWN]
  }
  const printed = (command: string) => {
    if (command === "pwd") return [input.cwd]
    if (/^git rev-parse --show-(?:toplevel|cdup)$/.test(command)) return [input.worktree]
    const [name, ...words] = command.split(/\s+/)
    if (name === "mktemp") return [TEMPORARY]
    const paths = input.itself && prints(command, cooked, input.itself)
    if (paths) return paths
    if (["dirname", "echo", "realpath", "readlink"].includes(name) && !/[|;&<>]/.test(command))
      return words.flatMap((word) => (word.startsWith("-") ? [] : cooked(word)))
    // These print names of what they are given or of what lies there, or no path at all.
    return /^(?:git|find|fd|ls|rg|grep|basename|date|which|seq|nproc|uname|whoami|hostname|wc)\b/.test(command)
      ? [LISTED]
      : [UNKNOWN]
  }
  const stands = (piece: string) => {
    if (piece.startsWith("$((")) return ["0"]
    if (piece.startsWith("$(")) return printed(piece.slice(2, -1).trim())
    if (piece.startsWith("`")) return printed(piece.slice(1, -1).trim())
    if (piece.startsWith("${#")) return ["0"]
    if (!piece.startsWith("${")) return piece.startsWith("$") ? variable(piece.slice(1)) : [piece]
    const [, name, rest] = /^\$\{!?(\w+|[@*?$!-])(?:\[[^\]]*\])?([\s\S]*)\}$/.exec(piece) ?? []
    if (name === undefined) return [UNKNOWN]
    const other = /^:?[-=]([\s\S]*)$/.exec(rest)?.[1]
    return [...variable(name), ...(other === undefined ? [] : cooked(other))]
  }
  const pieces = [...text.matchAll(COMPLETES)]
  return [
    ...new Set(
      pieces.reduce<string[]>(
        (list, piece, index) => {
          const after = text.slice(piece.index + piece[0].length, pieces[index + 1]?.index)
          // The word is read as bash reads it after this, where a Windows path would lose its backslashes.
          const values = stands(piece[0]).map((value) =>
            process.platform === "win32" && value !== piece[0] ? value.replaceAll("\\", "/") : value,
          )
          return list.flatMap((item) => values.map((value) => item + value + after)).slice(0, MOST_WORDS)
        },
        [text.slice(0, pieces[0]?.index)],
      ),
    ),
  ]
}

// The words of a command, each with all of the `$( )` in it, and what ends the command.
const COMMAND_WORDS =
  /(?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|\$\((?:[^()]|\([^()]*\))*\)|\$(?!\()|[^"\\$])*"|\$\((?:[^()]|\([^()]*\))*\)|\$(?!\()|`[^`]*`|[^\s|;&<>"'\\$`])+|[|;&<>]/g
// The paths that a command prints of what it is given. Undefined where it prints anything else.
function prints(
  command: string,
  complete: (word: string) => string[],
  itself: (start: string, tests: readonly string[]) => boolean,
) {
  const all = command.match(COMMAND_WORDS) ?? []
  const end = all.findIndex((word) => /^[|;&<>]$/.test(word))
  const [name, ...words] = all.slice(0, end === -1 ? undefined : end)
  const given = (words: string[]) => words.flatMap((word) => (word.startsWith("-") ? [] : complete(word)))
  // Under a folder that only a run tells, they list what lies there as for any other.
  const known = (words: string[]) => given(words).filter((word) => !word.startsWith(UNKNOWN))
  if (name === "ls") return words.some((word) => /^-\w*d/.test(word)) ? [LISTED, ...known(words)] : undefined
  if (name === "find") {
    const first = words.findIndex((word) => /^(?:-[^HLPO]|\\?[(!])/.test(word))
    const tests = first === -1 ? [] : words.slice(first).map((word) => word.replace(/["']/g, ""))
    return [
      LISTED,
      ...known(words.slice(0, first === -1 ? undefined : first)).flatMap((start) => [
        ...(itself(start, tests) ? [start] : []),
        `${start}/${BELOW}`,
      ]),
    ]
  }
  if (end !== -1) return
  if (name === "dirname")
    return given(words).map((word) => (/^[\0\x01][^/]*$/.test(word) ? word[0] : path.dirname(word)))
  if (name === "printf") return [UNKNOWN, ...given(words)]
  return ["echo", "realpath", "readlink"].includes(name) ? given(words) : undefined
}

// Whether this person may go into a folder.
function enterable(folder: string) {
  try {
    accessSync(folder, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// Where Git Bash has a path, and one more line where a place of its own lies below that one or where it cannot tell.
const CYGPATH = [
  'place=$(cygpath -w -- "$1") && printf "%s\\n" "$place" || exit',
  'shopt -s nocasematch && while read -r _ at _; do case $at in "$1"/*) echo below;; esac; done < /proc/mounts || echo below',
].join("\n")

// Whether only folders, and then nothing, stand under these names, each in the one before. Git Bash follows links that
// Windows takes for files, and finds `x.exe` and `x.lnk` as `x`.
function unmoved(folder: string, names: readonly string[]): boolean {
  if (names.length === 0) return true
  const file = path.join(folder, names[0])
  try {
    const found = lstatSync(file, { throwIfNoEntry: false })
    if (found) return found.isDirectory() && unmoved(file, names.slice(1))
    return !["exe", "lnk"].some((end) => lstatSync(`${file}.${end}`, { throwIfNoEntry: false }))
  } catch {
    return false
  }
}

// What is there under a name, links followed.
function kindOf(file: string) {
  try {
    const found = statSync(file, { throwIfNoEntry: false })
    return found && (found.isDirectory() ? "folder" : "file")
  } catch {
    // A folder on the way may not be opened, or links lead in a circle.
    return undefined
  }
}

// What lies under a name as a command has it, from the folder that command is in.
type Lies = (name: string) => ReturnType<ReturnType<typeof lookups>["kind"]>

// What the scan of a line looks up on the disk. A name on another computer is never looked for: Windows would sign in
// there before anyone allowed the line.
function lookups(instance: Pick<ScanPlace, "directory" | "worktree">) {
  const found = NetworkPath.lookups([instance.directory, instance.worktree])
  const away = (file: string) => found.away(file) !== undefined
  const lands = found.lands
  const names = new Map<string, string>()
  const named = (file: string): string => {
    const before = names.get(file)
    if (before !== undefined) return before
    const above = path.dirname(file)
    const own = found.link(file) || !found.there(file) ? file : FSUtil.normalizePath(file)
    const name = above === file ? file : path.join(named(above), path.basename(own))
    names.set(file, name)
    return name
  }
  // A long line names the same few folders over and over, and Windows is slow to say that nothing is there.
  const spellings = new Map<string, string>()
  const spelled = (file: string) => {
    const before = spellings.get(file)
    if (before !== undefined) return before
    const name =
      process.platform !== "win32" || !found.there(path.dirname(file))
        ? file
        : found.there(file)
          ? FSUtil.normalizePath(file)
          : path.resolve(FSUtil.windowsPath(file))
    spellings.set(file, name)
    return name
  }
  // As a program opens it: `..` goes up from where the link before it leads.
  const reached = (text: string, from: string) => {
    if (!text.includes("/..")) return path.resolve(from, text)
    return text.split("/").reduce(
      (at, part) => {
        if (part !== "..") return path.join(at, part)
        const parent = path.dirname(at)
        const target = lands(at)
        // Another link further up stays in the name.
        return target && target !== path.join(lands(parent) ?? parent, path.basename(at))
          ? path.dirname(target)
          : parent
      },
      path.isAbsolute(text) ? path.parse(text).root : from,
    )
  }
  return {
    lands,
    away,
    reached,
    // What is there under a name, links followed.
    kind: (file: string) => (away(file) ? "away" : found.there(file) ? kindOf(file) : undefined),
    // A path as Windows spells what is there. One that a link leads to another computer is its place there, by its name
    // alone, as the link itself may lie in the project.
    spelled: (file: string) => found.away(file) ?? spelled(file),
    // The same, but for a link on the way, which keeps its own name.
    named: (file: string) => (process.platform === "win32" && !away(file) ? named(file) : file),
  }
}

// The project's folders by where they really are, and `own`: a file as the project names it where another name of one of
// those folders leads to it (`/tmp/app` for `/private/tmp/app` on macOS). A link to a folder in the project is no such
// name.
function belongings(instance: ScanPlace, lands: (file: string) => string | undefined) {
  const folder = {
    ...instance,
    directory: lands(instance.directory) ?? instance.directory,
    // The "/" of a project without git is no folder (`containsPath`), and Windows would make it a drive.
    worktree: (instance.worktree !== "/" && lands(instance.worktree)) || instance.worktree,
  }
  const rebased = (file: string, at: string): string => {
    const target = lands(at)
    if (target === folder.directory) return path.join(instance.directory, file.slice(at.length))
    if (target === folder.worktree) return path.join(instance.worktree, file.slice(at.length))
    const parent = path.dirname(at)
    return parent === at ? file : rebased(file, parent)
  }
  const names = new Map<string, string>()
  const own = (file: string) => {
    const before = names.get(file)
    if (before !== undefined) return before
    const target = containsPath(file, instance) ? undefined : lands(file)
    const name = target !== undefined && containsPath(target, folder) ? rebased(file, file) : file
    names.set(file, name)
    return name
  }
  return { folder, own }
}

// Folders that count only for a rule that names them.
const onlyNamed = (folders: ReadonlySet<string>): Scan["names"] =>
  Effect.sync(() => ({
    names: [...folders].map((folder) => ({ path: folder, folder, through: false, all: false })),
    unknown: false,
  }))

// The commands whose output one reads, with that one: the whole row of `a | b | c`.
function pipeline(node: Node): Node | undefined {
  if (node.type === "pipeline" || !node.parent) return node.type === "pipeline" ? node : undefined
  return pipeline(node.parent)
}

// The words of a change of folder, also of one the shell is told to run as its own command (`command cd src`) or to time.
const BEFORE_CHANGE = new Set(["command", "builtin", "time", "noglob", "nocorrect"])
function change(item: { readonly cmd?: string; readonly command: Part[] }) {
  if (item.cmd && CWD.has(item.cmd)) return item.command
  if (!item.cmd || !BEFORE_CHANGE.has(item.cmd)) return
  const start = item.command.findIndex((word) => !word.text.startsWith("-") && !BEFORE_CHANGE.has(bashWord(word.text)))
  return start > 0 && CWD.has(bashWord(item.command[start].text)) ? item.command.slice(start) : undefined
}

const MOST_BRACES = 64
// The words bash makes of one with lists in braces (`~/{a,b}/x`), at most so many. No path is longer than this.
function braces(text: string) {
  if (text.length > 4096) return []
  // A row (`{a..c}`) is read as a wildcard.
  const words = text.replace(/\{[^{},]*\.\.[^{},]*\}/g, "*")
  return Array.from({ length: 6 }).reduce<string[]>(
    (list) =>
      list
        .flatMap((item) => {
          const match = [...item.matchAll(/\{([^{}]*)\}/g)].find((group) => group[1].includes(","))
          if (!match) return [item]
          const rest = item.slice(match.index + match[0].length)
          return match[1].split(",").map((part) => item.slice(0, match.index) + part + rest)
        })
        .slice(0, MOST_BRACES),
    [words],
  )
}

// The file `git log`, `diff` or `show` writes what it prints to: `--output=a` or `--output a`, among the options.
function gitOutput(words: readonly string[]) {
  const end = words.indexOf("--")
  return (end === -1 ? words : words.slice(0, end)).flatMap((word, index) => {
    if (bashWord(word) === "--output") return words.slice(index + 1, index + 2)
    if (word.startsWith("--output=")) return [word.slice("--output=".length)]
    return bashWord(word).startsWith("--output=") ? [bashWord(word).slice("--output=".length)] : []
  })
}

// The files `sed -i` edits in place: every operand but the script, which is the first one unless -e or -f gave it.
// BSD sed takes the backup suffix of a bare -i as the next word, often ''.
function edited(words: readonly string[]) {
  if (!words.some((word) => /^-[A-Za-z]*i/.test(word) || word.startsWith("--in-place"))) return []
  const scripts = (word: string | undefined) =>
    !!word && (/^-[A-Za-z]*[ef]$/.test(word) || /^--(expression|file)$/.test(word))
  const operands = words.filter(
    (word, index) =>
      !word.startsWith("-") && !scripts(words[index - 1]) && !(words[index - 1] === "-i" && bashWord(word) === ""),
  )
  const scripted = words.some((word) => scripts(word) || /^--(expression|file)=/.test(word))
  return scripted ? operands : operands.slice(1)
}

// PowerShell's common parameters, which every cmdlet takes.
const PS_COMMON = [
  "-verbose",
  "-debug",
  "-erroraction",
  "-warningaction",
  "-informationaction",
  "-progressaction",
  "-errorvariable",
  "-warningvariable",
  "-informationvariable",
  "-outvariable",
  "-outbuffer",
  "-pipelinevariable",
]
// The switches among the parameters below, which take a value only after a colon (`-Recurse:$false`).
const PS_SWITCHES = new Set([
  "-verbose",
  "-debug",
  "-container",
  "-force",
  "-recurse",
  "-passthru",
  "-whatif",
  "-confirm",
  "-append",
])
// The aliases PowerShell gives these parameters.
const PS_PARAMETER_ALIASES = new Map([
  ["-lp", "-literalpath"],
  ["-pspath", "-literalpath"],
  ["-ea", "-erroraction"],
  ["-wa", "-warningaction"],
  ["-infa", "-informationaction"],
  ["-proga", "-progressaction"],
  ["-ev", "-errorvariable"],
  ["-wv", "-warningvariable"],
  ["-iv", "-informationvariable"],
  ["-ov", "-outvariable"],
  ["-ob", "-outbuffer"],
  ["-pv", "-pipelinevariable"],
  ["-vb", "-verbose"],
  ["-db", "-debug"],
  ["-wi", "-whatif"],
  ["-cf", "-confirm"],
])
// The parameters of Copy-Item and Move-Item (`cp`, `mv`, `copy`, `cpi`, `move`, `mi`), and of Tee-Object (`tee`).
const PS_COPY = [
  "-path",
  "-literalpath",
  "-destination",
  "-container",
  "-force",
  "-filter",
  "-include",
  "-exclude",
  "-recurse",
  "-passthru",
  "-credential",
  "-fromsession",
  "-tosession",
  "-whatif",
  "-confirm",
  ...PS_COMMON,
]
const PS_TEE = ["-inputobject", "-filepath", "-literalpath", "-append", "-encoding", "-variable", ...PS_COMMON]

// The parameter a PowerShell parameter word names: its alias, or the one parameter whose name it begins, as PowerShell
// accepts `-Dest` for `-Destination`. An ambiguous prefix (`-d`) names none, and PowerShell refuses the command.
function psParameter(text: string, names: readonly string[]) {
  const flag = text.toLowerCase().replace(/:.*$/s, "")
  const name = PS_PARAMETER_ALIASES.get(flag) ?? flag
  if (names.includes(name)) return name
  const found = names.filter((item) => item.startsWith(name))
  return found.length === 1 ? found[0] : undefined
}

type PsArgument = { type: string; text: string; colon: boolean }

// A PowerShell command's arguments as written, each parameter marked when a colon joins it to its value
// (`-Destination:x`, `-Recurse:$false`), which parts() drops, and all but the first of a list with its comma.
function psArguments(node: Node) {
  const out: PsArgument[] = []
  for (const child of node.children) {
    if (child?.type !== "command_elements") continue
    for (const item of child.children) {
      if (!item || item.type === "redirection") continue
      const last = out[out.length - 1]
      if (item.type === "command_argument_sep") {
        if (item.text === ":" && last?.type === "command_parameter") last.colon = true
        continue
      }
      const list = item.text.startsWith(",")
      out.push(
        ...listed(item).map((word, index) => ({
          type: word.type,
          text: list || index > 0 ? `,${word.text}` : word.text,
          colon: false,
        })),
      )
    }
  }
  return out
}

// The files a PowerShell command writes by name (section 8.2), as writes() finds them for bash: the destination of
// Copy-Item and Move-Item, named or second by position (first when the source is named), or the current location when
// none is given, and Tee-Object's file. `cmd` is the command's name through PS_ALIASES, so `copy`, `cpi`, `move` and
// `mi` arrive as the cmdlets they run. `cp`, `mv` and `tee` are the cmdlets' aliases only on Windows: elsewhere they
// run the native tools, as install, ln, dd and sed do everywhere, and writes() reads their words as under bash, `-t`
// included. An array argument (`a.txt,b.txt`), which the grammar splits before each comma, reaches them word by word.
function psWrites(cmd: string, args: readonly PsArgument[]): Write[] {
  if (WRITERS.has(cmd) && (process.platform !== "win32" || !["cp", "mv", "tee"].includes(cmd)))
    return writes(
      cmd,
      args.map((arg) => (arg.type !== "command_parameter" && arg.text.startsWith(",") ? arg.text.slice(1) : arg.text)),
    )
  const copy = ["cp", "mv", "copy-item", "move-item"].includes(cmd)
  if (!copy && cmd !== "tee" && cmd !== "tee-object") return []
  const names = copy ? PS_COPY : PS_TEE
  const named = new Map<string, string[]>()
  const positional: string[][] = []
  let want: string | undefined
  let last: string[] | undefined
  for (const arg of args) {
    // `a.txt,b.txt` is one array argument, which the grammar splits before each comma.
    if (arg.type !== "command_parameter" && arg.text.startsWith(",") && last) {
      last.push(arg.text.slice(1))
      continue
    }
    if (want !== undefined) {
      last = named.get(want) ?? []
      named.set(want, last)
      last.push(arg.text)
      want = undefined
      continue
    }
    if (arg.type === "command_parameter") {
      const name = psParameter(arg.text, names)
      const inline = arg.text.includes(":") ? arg.text.slice(arg.text.indexOf(":") + 1) : ""
      last = undefined
      // A switch takes a value only after a colon (`-Recurse:$false`), and that value names no file.
      if (!name || PS_SWITCHES.has(name)) {
        if (arg.colon) want = ""
        continue
      }
      if (inline) named.set(name, [...(named.get(name) ?? []), inline])
      else want = name
      continue
    }
    last = [arg.text]
    positional.push(last)
  }
  if (!copy) {
    if (named.has("-variable")) return []
    const target = named.get("-filepath")?.[0] ?? named.get("-literalpath")?.[0] ?? positional[0]?.[0]
    return target ? [{ target, sources: [], folder: false }] : []
  }
  const given = named.get("-path") ?? named.get("-literalpath")
  const sources = given ?? positional[0] ?? []
  const target = named.get("-destination")?.[0] ?? positional[given ? 0 : 1]?.[0]
  if (target) return [{ target, sources, folder: false }]
  // Without a destination the cmdlets copy or move into the current location, which the bash tool's workdir may set.
  return sources.length > 0 ? [{ target: ".", sources, folder: true }] : []
}

// The files cmd's copy and move write: the last operand, when there are two or more, as writes() reads cp and mv, and
// for a copy of one source, that source's name in the current folder, where copy puts it without a destination.
// Switches (`/Y`) may stand anywhere. `words` are as written, so the operands are read as cmd reads them later.
function cmdWrites(cmd: string, words: readonly string[]): Write[] {
  if (cmd !== "copy" && cmd !== "move") return []
  const operands = words.filter((word) => !cmdWord(unquote(word)).startsWith("/"))
  if (cmd === "copy" && operands.length === 1) return [{ target: ".", sources: operands, folder: true }]
  if (operands.length < 2) return []
  return [{ target: operands[operands.length - 1], sources: operands.slice(0, -1), folder: false }]
}

/** Removal and metadata writes detected beside permission scanning; unresolved words stay out of ownership checks. */
function mutationTargets(cmd: string, words: readonly string[]) {
  if (cmd === "mv") return writes(cmd, words).flatMap((write) => write.sources)
  if (!["rm", "rmdir", "unlink", "touch", "truncate"].includes(cmd)) return []
  const valued =
    cmd === "touch"
      ? new Set(["-d", "--date", "-t", "-r", "--reference"])
      : cmd === "truncate"
        ? new Set(["-s", "--size", "-r", "--reference"])
        : new Set<string>()
  const paths: string[] = []
  let after = false
  let skip = false
  for (const word of words) {
    if (skip) {
      skip = false
      continue
    }
    if (!after && word === "--") {
      after = true
      continue
    }
    if (!after && word.startsWith("-")) {
      skip = valued.has(word)
      continue
    }
    paths.push(word)
  }
  return paths
}

function psMutationTargets(cmd: string, args: readonly PsArgument[]) {
  if (["mv", "move-item"].includes(cmd)) return psWrites(cmd, args).flatMap((write) => write.sources)
  if (cmd !== "remove-item")
    return mutationTargets(
      cmd,
      args.map((arg) => arg.text),
    )
  const names = [
    "-path",
    "-literalpath",
    "-filter",
    "-include",
    "-exclude",
    "-recurse",
    "-force",
    "-credential",
    "-stream",
    "-whatif",
    "-confirm",
    ...PS_COMMON,
  ]
  const paths: string[] = []
  let want: string | undefined
  let array = false
  for (const arg of args) {
    if (want !== undefined) {
      array = want === "-path" || want === "-literalpath"
      if (array) paths.push(arg.text)
      want = undefined
      continue
    }
    if (arg.type === "command_parameter") {
      array = false
      const name = psParameter(arg.text, names)
      if (!name) continue
      const inline = arg.text.includes(":") ? arg.text.slice(arg.text.indexOf(":") + 1) : ""
      if (PS_SWITCHES.has(name)) {
        if (arg.colon && !inline) want = ""
        continue
      }
      if (inline) {
        if (name === "-path" || name === "-literalpath") {
          paths.push(inline)
          array = true
        }
      } else want = name
      continue
    }
    if (arg.text.startsWith(",")) {
      if (array) paths.push(arg.text.slice(1))
      continue
    }
    paths.push(arg.text)
    array = true
  }
  return paths
}

function cmdMutationTargets(cmd: string, words: readonly string[]) {
  if (cmd === "move") return cmdWrites(cmd, words).flatMap((write) => write.sources)
  if (!["del", "erase", "rd", "rmdir"].includes(cmd)) return []
  return words.filter((word) => !cmdWord(unquote(word)).startsWith("/"))
}

function preview(text: string) {
  if (text.length <= MAX_METADATA_LENGTH) return text
  return "...\n\n" + text.slice(-MAX_METADATA_LENGTH)
}

// What a command's output costs the model: unless tool_output.max_bytes is configured, a shell result keeps 30KB, close
// to what Claude Code sends, rather than the 50KB generic cap. Builds and test runs print the cause of a failure at
// the start and the summary at the end, so both ends are kept.
const SHELL_OUTPUT_BYTES = 30_000

function shellBudget(cfg: { tool_output?: { max_bytes?: number } }, limits: { maxLines: number; maxBytes: number }) {
  return {
    maxLines: limits.maxLines,
    maxBytes: cfg.tool_output?.max_bytes ?? Math.min(limits.maxBytes, SHELL_OUTPUT_BYTES),
  }
}

// The first 40% of the budget from the start of the output and the rest from its end, with what was left out between.
function headAndTail(input: {
  head: string
  rest: string
  total: number
  cut: boolean
  maxLines: number
  maxBytes: number
}) {
  if (!input.cut && input.rest.split("\n").length <= input.maxLines && input.total <= input.maxBytes)
    return { text: input.rest, cut: false }
  const start = head(input.head, Math.floor(input.maxLines * 0.4), Math.floor(input.maxBytes * 0.4))
  const end = tail(input.rest, Math.ceil(input.maxLines * 0.6), Math.ceil(input.maxBytes * 0.6)).text
  const omitted = Math.max(0, input.total - Buffer.byteLength(start, "utf-8") - Buffer.byteLength(end, "utf-8"))
  return { text: `${start}\n\n...${omitted} bytes omitted...\n\n${end}`, cut: true }
}

function head(text: string, maxLines: number, maxBytes: number) {
  const out: string[] = []
  let bytes = 0
  for (const line of text.split("\n")) {
    const size = Buffer.byteLength(line, "utf-8") + (out.length > 0 ? 1 : 0)
    if (out.length >= maxLines || bytes + size > maxBytes) break
    out.push(line)
    bytes += size
  }
  return out.join("\n")
}

function tail(text: string, maxLines: number, maxBytes: number) {
  const lines = text.split("\n")
  if (lines.length <= maxLines && Buffer.byteLength(text, "utf-8") <= maxBytes) {
    return {
      text,
      cut: false,
    }
  }

  const out: string[] = []
  let bytes = 0
  for (let i = lines.length - 1; i >= 0 && out.length < maxLines; i--) {
    const size = Buffer.byteLength(lines[i], "utf-8") + (out.length > 0 ? 1 : 0)
    if (bytes + size > maxBytes) {
      if (out.length === 0) {
        const buf = Buffer.from(lines[i], "utf-8")
        let start = buf.length - maxBytes
        if (start < 0) start = 0
        while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++
        out.unshift(buf.subarray(start).toString("utf-8"))
      }
      break
    }
    out.unshift(lines[i])
    bytes += size
  }
  return {
    text: out.join("\n"),
    cut: true,
  }
}

const parse = Effect.fn("ShellTool.parse")(function* (
  command: string,
  ps: boolean,
  cmd = false,
  // What the grammar reads in its place, one letter for each.
  text = cmd ? cmdLine(command) : command,
) {
  const tree = yield* parsed(command, ps, text)
  if (!ps || !tree.rootNode.hasError) return tree
  const line = psLine(command)
  if (line.words.length === 0) return tree
  const second = yield* parsed(command, ps, line.text)
  const sound =
    !second.rootNode.hasError &&
    line.words.every((word) => argument(second.rootNode, word)) &&
    // What a program behind another one does with its words is known for bash alone.
    !commands(second.rootNode)
      .flatMap((node) => [parts(node), parts(node, true)].map((words) => words.map((item) => item.text)))
      .flatMap((words) => [words, words.map((word) => word.replace(/['"]/g, ""))])
      .some((words) => CloudCli.started(words).length > 0 || CloudCli.nested(words))
  const [kept, other] = sound ? [second, tree] : [tree, second]
  other.delete()
  return kept
})

const parsed = Effect.fnUntraced(function* (command: string, ps: boolean, text: string) {
  // The tree reads its text again for each node's `text`, which is the command as written.
  const read = { text }
  // A poisoned runtime (TreeSitter.poison) may misread the command without failing, so it is not parsed at all.
  const tree = TreeSitter.poisoned()
    ? null
    : yield* Effect.promise(() =>
        (ps ? psParser() : bashParser()).then((parser) => parser.parse((index) => read.text.slice(index))),
      )
  if (!tree) throw new Error("Failed to parse command")
  read.text = command
  return tree
})

// PowerShell takes `*.ts, *.tsx`, `--` and `--format=%s` for plain words of a command, and its grammar for errors. The
// line with a string of the same length in the place of each, and where they stand.
type PsWord = { readonly at: number; readonly end: number }
function psLine(command: string) {
  const words: PsWord[] = []
  // What stands behind `--%` is not PowerShell's, and what a variable holds or another program runs is not in the line.
  if (/--%|[$`]|(?<=^|[\s,;|&(){}])@\w/.test(command) || PS_RUNS.test(command)) return { text: command, words }
  const text = command.replace(PS_WORD, (word, at: number) => {
    const end = at + word.length
    if (word.length < 2 || /^(?:['"]|-(?!-))/.test(word)) return word
    const listed = command.slice(0, at).trimEnd().endsWith(",") || command.slice(end).trimStart().startsWith(",")
    if (word !== "--" && !listed && !/^--[\w-]+=/.test(word)) return word
    words.push({ at, end })
    return `'${"_".repeat(word.length - 2)}'`
  })
  return { text, words }
}
const PS_RUNS =
  /(?<![\w.-])(?:bash|cmd|icm|iex|invoke-\w+|parallel|powershell|pwsh|saps|sh|start-\w+|wsl|xargs|zsh)\b|(?:^|[;|{(&\n])[ \t]*start\b/i
// Letters that mean nothing to PowerShell in the middle of a word, and quoted text in it without a variable. It takes
// curly quotes for straight ones.
const PS_WORD =
  /'[^']*'|"[^"]*"|(?<=[\s,])(?:[\w.\\/:*?%=~+^-]|(?<=\w)@|'[^'\r\n\u2018-\u201e]*'|"[^"$`\r\n\u2018-\u201e]*")+(?=[\s,;|]|$)/g

// Whether such a word is by itself an argument of a command. For a command of PowerShell's own a `--` changes what follows.
function argument(root: Node, word: PsWord) {
  const node = root.descendantForIndex(word.at, word.end - 1)
  const item = [node, node?.parent, node?.parent?.parent].find((item) => item?.type === "string_literal")
  if (item?.startIndex !== word.at || item.endIndex !== word.end) return false
  const list = item.parent?.type === "unary_expression" ? item.parent.parent : undefined
  const elements = list?.type === "array_literal_expression" ? list.parent : undefined
  const command = elements?.type === "command_elements" ? elements.parent : undefined
  if (command?.type !== "command") return false
  return word.end - word.at > 2 || OWN_OPTIONS.test(command.childForFieldName("command_name")?.text ?? "")
}
// Programs that get a `--` as any other word.
const OWN_OPTIONS =
  /^(?:bun|cargo|deno|docker|dotnet|gh|git|go|kubectl|node|npm|npx|pnpm|python\d?|rg|uv|yarn)(?:\.(?:cmd|exe))?$/i

// cmd is read with the bash grammar, so what only bash gives a meaning becomes a plain character, one for one: cmd has
// no `#` comment, single quote, backtick, `$` expansion, backslash escape, `[[ ]]` test or heredoc, `^"` opens no quote,
// and an open quote ends with its line. Otherwise the scan would miss a command cmd runs (`echo a # b & del c`).
function cmdLine(command: string) {
  return command
    .replace(/"[^"\r\n]*"|\^?"/g, (text) => (/^".*"$/.test(text) ? text : "_".repeat(text.length)))
    .replace(/[#'`$\\[]|<(?=<)/g, "_")
}

// The line as a shell reads it to which a `#` is a letter like any other. None where the line has no comment.
const uncommented = Effect.fnUntraced(function* (command: string, root: Node) {
  if (root.descendantsOfType("comment").length === 0) return []
  const text = command.replace(/(?<=^|[\s;&|()<>`])#/g, "_")
  const tree = yield* Effect.acquireRelease(parse(command, false, false, text), (tree) =>
    Effect.sync(() => tree.delete()),
  )
  return [tree.rootNode]
})

// The Vercel and Supabase CLI calls a command makes, including those in a
// command line it runs from a string (`sh -c "vercel --prod"`, `eval ...`),
// which is parsed as bash and checked command by command. Each level is a
// strictly shorter string; the depth limit only bounds pathological nesting.
const cloudRequests = Effect.fn("ShellTool.cloudRequests")(function* (
  tokens: string[],
  depth: number,
): Effect.fn.Return<CloudCli.Request[]> {
  const found = CloudCli.request(tokens)
  if (found) return [found]
  const inner = CloudCli.script(tokens)
  if (!inner?.trim() || depth >= 8) return []
  const nested = yield* Effect.scoped(
    Effect.acquireRelease(parse(inner, false), (tree) => Effect.sync(() => tree.delete())).pipe(
      Effect.flatMap((tree) =>
        Effect.forEach(commands(tree.rootNode), (node) =>
          cloudRequests(
            parts(node).map((item) => item.text),
            depth + 1,
          ),
        ),
      ),
    ),
  )
  return nested.flat()
})

function afterScreenPatterns(patterns: readonly string[], command: string) {
  return [
    ...patterns,
    ...(patterns.length ? patterns : [command]).map(
      (pattern) => PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX + pattern,
    ),
  ]
}
// The ownership check over every line a call hands to a shell: the shell tool's one command, or each line a terminal
// call submits.
const assertOwnership = (ctx: Tool.Context, scans: readonly Scan[], asked = true) => {
  // What lies on another computer is looked for only once the line is allowed.
  const near = (scan: Scan) => (file: string | undefined) => asked || !file || !scan.away(file)
  return (
    ctx.assertWritable?.({
      files: scans.flatMap((scan) => [...scan.written, ...scan.mutates].filter(near(scan))),
      recursive: scans.flatMap((scan) => [...scan.written, ...scan.recursive].filter(near(scan))),
      git: scans.flatMap((scan) =>
        scan.git.filter((item) => [item.directory, item.gitDirectory, item.indexFile, ...item.paths].every(near(scan))),
      ),
      via: "shell",
    }) ?? Effect.void
  )
}

/**
 * What a command's question says of it beside the command (PermissionPolicy.asked): the folder it runs in where that is
 * not the conversation's own, and what an "always" for it is compared with.
 */
const described = (scan: Scan, cwd: string, directory: string) => {
  const relative = path.relative(directory, cwd)
  const outside = relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)
  return {
    ...(relative ? { workdir: outside ? cwd : relative } : {}),
    ...(scan.fed ? { fed: true } : {}),
    ...(scan.exact === undefined ? {} : { exact: scan.exact }),
  }
}

// What a line does as well: a part of it, or another way to read it.
function does(scan: Scan, inner: Scan) {
  for (const key of ["writes", "reads", "dirs", "spread", "patterns", "written", "mutates", "recursive"] as const)
    for (const item of inner[key]) scan[key].add(item)
  scan.git.push(...inner.git)
  scan.gitReads.push(...inner.gitReads)
  scan.fed ||= inner.fed
}

// Where it may leave its shell as well.
function leads(scan: Scan, inner: Scan, from: string) {
  if (!scan.leaves || !inner.leaves) return
  const reads = [...(scan.leaves.reads ?? []), ...(inner.leaves.reads ?? [])]
  scan.leaves = {
    ...scan.leaves,
    folders: [...new Set([...scan.leaves.folders, ...inner.leaves.folders])],
    last: inner.leaves.last === from ? scan.leaves.last : inner.leaves.last,
    lost: scan.leaves.lost || inner.leaves.lost,
    made: new Set([...(scan.leaves.made ?? []), ...(inner.leaves.made ?? [])]),
    ...(reads.length > 0 ? { reads: [...new Set(reads)] } : {}),
  }
}

const both = (one: Scan["names"], other: Scan["names"]): Scan["names"] =>
  Effect.zipWith(one, other, (a, b) => ({ names: [...a.names, ...b.names], unknown: a.unknown || b.unknown }))

// What the rules that hold a folder say of all that the line names outside.
const heldOutside = Effect.fnUntraced(function* (ctx: Tool.Context, names: Scan["names"]) {
  const rules = ctx.heldRules ? yield* ctx.heldRules("external_directory") : []
  if (rules.length === 0) return { patterns: [], unknown: false }
  const held = [...new Set(rules.map((rule) => rule.pattern))]
  const denied = rules.flatMap((rule) => (rule.action === "deny" ? [rule.pattern] : []))
  const found = yield* names
  return {
    patterns: found.names.flatMap((name) => CommandScan.namesAsked(name, held, denied)),
    unknown: found.unknown,
  }
})

const ask = Effect.fn("ShellTool.ask")(function* (
  ctx: Tool.Context,
  scan: Scan,
  input: {
    readonly command: string
    readonly cwd: string
    readonly afterScreen: Effect.Effect<boolean>
    readonly unread?: boolean
    readonly recalled?: boolean
    readonly first?: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">
  },
) {
  yield* assertOwnership(ctx, [scan], false)
  if (input.first) yield* ctx.ask(input.first)
  const held = yield* heldOutside(ctx, scan.names)
  if (held.unknown) unread(scan, input.command)
  if (scan.dirs.size + scan.spread.size + held.patterns.length > 0) {
    const pattern = (dir: string) => {
      if (process.platform === "win32" && !scan.away(dir)) return FSUtil.normalizePathPattern(path.join(dir, "*"))
      return path.join(dir, "*")
    }
    // Of many folders a wildcard leads to, the question names those a rule denies.
    const spread = [...scan.spread].filter((dir) => !scan.dirs.has(dir))
    const denied =
      spread.length > 20 && ctx.deniedResources
        ? new Set(yield* ctx.deniedResources({ permission: "external_directory", patterns: spread.map(pattern) }))
        : undefined
    const directories = [...scan.dirs, ...spread.filter((dir) => !denied || denied.has(pattern(dir)))]
    // A folder is named once, though Windows has two ways to write it.
    const named = (glob: string) => (process.platform === "win32" ? glob.replaceAll("\\", "/") : glob)
    const globs = [...directories.map(pattern), ...held.patterns].filter(
      (glob, index, all) => all.findIndex((other) => named(other) === named(glob)) === index,
    )
    yield* ctx.ask({
      permission: "external_directory",
      patterns: globs,
      always: globs,
      metadata: {
        command: input.command,
        directories: globs.map((glob) => glob.replace(/[\\/]\*$/, "")),
        patterns: globs,
      },
    })
  }

  // The same permission the edit tool asks for, so an agent that may not edit files cannot write one through a redirect.
  if (scan.writes.size > 0) {
    const instance = yield* InstanceState.context
    const written = yield* Effect.forEach(scan.written, (file) => editPatterns(ctx, instance, file))
    yield* ctx.ask({
      permission: "edit",
      patterns: [...new Set([...scan.writes, ...written.flat()])],
      always: ["*"],
      metadata: {
        command: input.command,
        files: Array.from(scan.writes),
      },
    })
  }

  // Owner-only commands refuse the agent marker. Dropping it requires a fresh explicit answer.
  if (dropsMarker(input.command)) {
    yield* ctx.ask({
      permission: PermissionPolicy.AGENT_MARKER,
      patterns: [input.command],
      always: [],
      metadata: { command: input.command, reason: PermissionPolicy.AGENT_MARKER_REASON },
    })
  }

  const afterScreen = yield* input.afterScreen
  // A command with no pattern of its own (a comment, `cd` alone) asks only in Manual, where every command does.
  const bare = scan.patterns.size === 0 && input.command.trim() !== "" && ctx.manual ? yield* ctx.manual() : false
  if (scan.patterns.size > 0 || afterScreen || bare) {
    const patterns = bare ? [PermissionPolicy.trimmed(input.command)] : Array.from(scan.patterns)
    const answer = yield* ctx.ask({
      permission: ShellID.ToolID,
      patterns: afterScreen ? afterScreenPatterns(patterns, input.command) : patterns,
      always: afterScreen ? [] : Array.from(scan.always),
      metadata: {
        command: input.command,
        ...described(scan, input.cwd, (yield* InstanceState.context).directory),
        ...(afterScreen ? { reason: PermissionPolicy.AFTER_SCREEN_COMMAND_REASON } : {}),
      },
    })
    if (afterScreen && answer !== "once")
      return yield* Effect.die(
        new Error(`This shell command needs a fresh Allow once answer after ${Hands.NAME} was used.`),
      )
  }

  // With Vector Local on, a command that may reach the network asks first, with the command shown: one whose output is
  // not this computer's own (LocalCommand.local: a fetch, a push, a publish, a program Vector does not know, commands a
  // shell reads from its input), a package install, a build that fetches dependencies, or a web address opened in the
  // default browser. Vector does not see where such a command connects, so it asks every time: no saved approval, rule
  // or auto-accept answers it (PermissionPolicy.requiresApproval). A terminal line Vector cannot read asks too, whatever
  // its typed text says: the shell may run a recalled or completed line instead, so it counts as a program Vector does
  // not know.
  if (scan.patterns.size > 0 && Egress.policy().enabled && (input.unread || LocalCommand.networked(input.command))) {
    yield* ctx.ask({
      permission: PermissionPolicy.NETWORK_COMMAND,
      patterns: [input.unread ? UNREAD + input.command.trim() : input.command],
      always: [],
      metadata: {
        command: input.command,
        reason: input.unread ? UNREAD_NETWORK_REASON : PermissionPolicy.NETWORK_COMMAND_REASON,
      },
    })
  }

  // The read tool's permission and patterns, so the read rules that ask for
  // `.env` and key files (and a session that may not read them) apply to the shell too.
  // Asked even when the command has no shell pattern: a statement whose only
  // command changes directory (`cd ${C:\proj\.env}`, `cd "$(<.env)"`) adds none,
  // yet still reads the file and prints it in the error.
  if (scan.reads.size > 0) {
    yield* ctx.ask({
      permission: "read",
      patterns: Array.from(scan.reads),
      // A name with a wildcard (`*.env`) would allow every file it matches from then on, so it asks each time.
      always: Array.from(scan.reads).filter((file) => !/[*?]/.test(file)),
      metadata: {
        command: input.command,
        files: Array.from(scan.reads),
      },
    })
  }

  if (scan.patterns.size === 0) return afterScreen
  // A line recalled or completed by the terminal must also ask for any cloud operation it may hide.
  if (input.recalled) {
    yield* ctx.ask({
      permission: PermissionPolicy.CLOUD_UNREAD,
      patterns: [UNREAD + input.command.trim()],
      always: [],
      metadata: { command: input.command, summary: RECALLED_SUMMARY },
    })
  }
  // After the shell's own permission, so a session that may not run the command
  // is refused without a cloud prompt. These ask every time: auto-accept and allow rules never answer them.
  for (const [pattern, item] of scan.cloud) {
    yield* ctx.ask({
      permission: item.permission,
      patterns: [pattern],
      always: [],
      metadata: {
        command: input.command,
        provider: item.provider,
        environment: item.environment,
        action: item.action,
        summary: `Run \`${item.command}\` in the shell. It would ${item.summary} with the ${item.provider} command-line tool's own login.`,
      },
    })
  }
  return afterScreen
})

const UNREAD_NETWORK_REASON =
  "Vector Local is on, and Vector cannot read what this terminal line runs: the shell recalled, completed or edited part of it. It may connect to the network."

const RECALLED_SUMMARY =
  "Run a terminal line Vector cannot read: the shell may have recalled it from its history or completed part of it. It may run a Vercel or Supabase command with the command-line tool's own login."

// The sandbox a command must run in, decided before the command is announced or run: an unattended session's, or the one
// Vector Local requires (Sandbox.vectorLocal). Undefined where none is required; the user's own sandbox is cmd's.
// `trusted` is how Vector Local's sandbox tells root's own bubblewrap (Sandbox.TrustedBubblewrap).
function requiredSandbox(
  input: {
    shell: string
    command: string
    cwd: string
    env: NodeJS.ProcessEnv
    workspaceRoot: string
    unattended: boolean
    reads?: boolean
  },
  trusted: typeof Sandbox.rootOnly,
) {
  return input.unattended ? Sandbox.unattended(input) : Sandbox.vectorLocal(input, trusted)
}

const cmd = Effect.fn("ShellTool.cmd")(function* (
  shell: string,
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  workspaceRoot: string,
  ctx: Tool.Context,
  offline: Sandbox.Offline | undefined,
  shown = command,
  reads = false,
) {
  // With Vector Local's Web access None the command runs in the sandbox with no network but this computer's, whatever
  // VECTOR_SHELL_SANDBOX says, and is never run unwrapped (Sandbox.offline), so on Windows, which has no sandbox, it is
  // refused. While Vector Local is on at another Web access, where this computer has a sandbox, the command runs in it
  // with the network open, and one it cannot wrap is refused too (Sandbox.local). An unattended session's command
  // arrives here as Sandbox.unattended decided it.
  if (offline?.type === "refused") return yield* Effect.die(new Error(offline.message))
  if (offline?.type === "sandboxed") {
    yield* Effect.logInfo("shell tool sandbox", {
      sandboxed: true,
      mechanism: offline.wrapped.mechanism,
      network: Object.values(Sandbox.LOCAL_NOTICE).includes(offline.notice) ? "open" : "none",
      workspaceRoot,
      cwd,
    })
    return ChildProcess.make(offline.wrapped.command, offline.wrapped.args, {
      shell: false,
      cwd,
      env: offline.wrapped.env,
      stdin: "ignore",
      ...(offline.wrapped.seccomp ? UnattendedSeccomp.options(offline.wrapped.seccomp) : {}),
      detached: true,
    })
  }

  // The user's own shell sandbox asks before it runs a command it could not wrap. Without it, where Vector Local has no
  // sandbox to require, a command runs as before, and the engine notices a deleted saved copy of the confirmed block
  // instead (Config).
  if (Sandbox.sandboxEnabled() && !ProcessIsolation.required()) {
    const wrapped = Sandbox.wrapCommand({ shell, command, cwd, env, workspaceRoot, reads })
    yield* Effect.logInfo("shell tool sandbox", {
      sandboxed: wrapped.sandboxed,
      mechanism: wrapped.mechanism,
      workspaceRoot,
      cwd,
      ...(wrapped.reason ? { reason: wrapped.reason } : {}),
    })
    if (!wrapped.sandboxed) {
      yield* ctx.ask({
        permission: "unsandboxed_shell",
        patterns: [process.platform],
        always: [process.platform],
        metadata: {
          command: shown,
          platform: process.platform,
          reason: wrapped.reason ?? "Vector could not apply the shell sandbox.",
        },
      })
    }
    return ChildProcess.make(wrapped.command, wrapped.args, {
      shell: wrapped.shell,
      cwd,
      env: wrapped.env,
      stdin: "ignore",
      detached: process.platform !== "win32",
    })
  }

  if (!ProcessIsolation.required()) yield* Effect.logWarning("shell tool sandbox disabled", { workspaceRoot, cwd })

  if (process.platform === "win32" && Shell.ps(shell)) {
    return ChildProcess.make(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
      cwd,
      env,
      stdin: "ignore",
      detached: false,
    })
  }

  return ChildProcess.make(command, [], {
    shell,
    cwd,
    env,
    stdin: "ignore",
    detached: process.platform !== "win32",
  })
})
// Each grammar loads on the first command in its language. The PowerShell grammar alone adds about 15 MiB, and a
// session whose shell is not PowerShell never parses with it.
const grammar = (wasm: () => Promise<{ default: string }>) =>
  lazy(async () => {
    const Parser = await TreeSitter.runtime()
    const { default: asset } = await wasm()
    const parser = new Parser()
    parser.setLanguage(await Language.load(TreeSitter.resolveWasm(asset)))
    return parser
  })
const bashParser = grammar(
  () =>
    import("tree-sitter-bash/tree-sitter-bash.wasm" as string, {
      with: { type: "wasm" },
    }),
)
const psParser = grammar(
  () =>
    import("tree-sitter-powershell/tree-sitter-powershell.wasm" as string, {
      with: { type: "wasm" },
    }),
)

// Where a path of Git Bash lies on another computer, by its text alone. It may start with either slash, `..` leads out of
// a share too (`//host/a/../b`), and `//host` is all that computer shares, which stands as `\\host\*\`.
function onShare(text: string, root: string) {
  const starts = /^[\\/]{2}[^\\/]/
  const whole = starts.test(root) && !path.isAbsolute(FSUtil.windowsPath(text)) ? `${root}/${text}` : text
  if (!starts.test(whole) || !NetworkPath.elsewhere(whole, [])) return
  const file = NetworkPath.short(whole)
    .replaceAll("\\", "/")
    .replace(/^(\/\/[^/]+)\/\*(?=\/|$)/, "$1")
  const [host, ...rest] = path.posix.normalize(file.slice(1)).split("/").filter(Boolean)
  if (!host) return
  return rest.length > 0 ? path.resolve(`//${host}/${rest.join("/")}`) : `\\\\${host}\\*\\`
}

// What a word of cmd may be with its variables filled in, with UNKNOWN for one that only a run tells. Where the line sets
// variables, each may have its own value or another one.
function cmdFilled(text: string, sets: boolean, cwd: string) {
  const filled = (known: boolean) =>
    text.replace(/%([^%\s]+)%|![^!\s]+!/g, (_, name?: string) =>
      name?.toLowerCase() === "cd" ? cwd : (known && name && envValue(name)) || UNKNOWN,
    )
  return [...new Set([filled(true), ...(sets ? [filled(false)] : [])])]
}

/**
 * The permission scan of a command line. It reads with the child process spawner (git check-ignore, cygpath) and FSUtil,
 * as the shell does, and asks nothing.
 */
const scanner = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner
  const fs = yield* FSUtil.Service

  // Where Git Bash has a path of its own (`/usr/x`), and whether it says that another place lies below that. Each one
  // starts a shell, and a line names the same one often.
  const mounted = new Map<string, { readonly file: string; readonly whole: boolean }>()
  const mount = Effect.fnUntraced(function* (shell: string, text: string) {
    const key = JSON.stringify([shell, text])
    const known = mounted.get(key)
    if (known) return known
    // A shell that is not there tells nothing, and Windows takes long to say so.
    if (path.isAbsolute(shell) && !(yield* fs.existsSafe(shell)) && !which(shell)) return
    const [file, ...others] = yield* spawner
      .lines(ChildProcess.make(shell, ["-lc", CYGPATH, "_", text]))
      .pipe(Effect.catch(() => Effect.succeed([] as string[])))
    if (!file?.trim()) return
    if (mounted.size >= 1_000) mounted.clear()
    const found = { file: file.trim(), whole: others.length === 0 }
    mounted.set(key, found)
    return found
  })
  // A text may name a thousand paths in one folder (`/api/users`), so only the folder at the top is asked about where all
  // that a path names below it lies there too. Where a link on the way leads to another computer, nothing looks further,
  // Git Bash neither.
  const cygpath = Effect.fn("ShellTool.cygpath")(function* (shell: string, text: string) {
    const [, top, rest] = /^(\/(?!(?:dev|proc)\/)[\w@+-]+)(\/.*)$/is.exec(text) ?? []
    const folder = top === undefined ? undefined : yield* mount(shell, top)
    const far = (file: string) => NetworkPath.away(file, []) !== undefined
    if (folder && rest !== undefined) {
      const below = folder.file + rest
      if ([below.split(/\/\.\.(?=\/|$)/)[0], below].some(far)) return path.resolve(below)
      const names = rest.split("/").filter(Boolean)
      if (folder.whole && !/[\\]|\/\.{1,2}(?:\/|$)/.test(rest) && unmoved(folder.file, names))
        return FSUtil.normalizePath(below)
    }
    const own = yield* mount(shell, text)
    return own && (far(own.file) ? path.resolve(own.file) : FSUtil.normalizePath(own.file))
  })

  // A path as it is named: a link on its way is not followed.
  const namedPath = Effect.fnUntraced(function* (text: string, root: string, shell: string) {
    if (process.platform !== "win32") return path.resolve(root, text)
    if (Shell.posix(shell)) {
      const shared = onShare(text, root)
      if (shared) return shared
      // Two slashes are never handed to a program, which would look for a computer. More of them are one.
      const own = text.replace(/^[\\/]{3,}|^[\\/]{2}$/, "/")
      if (own.startsWith("/") && !/^[\\/]{2}/.test(own) && FSUtil.windowsPath(own) === own) {
        const file = yield* cygpath(shell, own)
        if (file) return file
      }
    }
    return path.resolve(root, NetworkPath.short(FSUtil.windowsPath(text)))
  })

  // The same as Windows spells what is there.
  const resolvePath = Effect.fnUntraced(function* (
    text: string,
    root: string,
    shell: string,
    instance: Pick<ScanPlace, "directory" | "worktree">,
  ) {
    return lookups(instance).spelled(yield* namedPath(text, root, shell))
  })

  const argPath: typeof wordPath = (arg, cwd, ps, shell, resolve) =>
    wordPath(shellWord(arg, cwd, ps, shell), cwd, ps, shell, resolve)

  // The path a command writes to, with bash's and zsh's leading `$HOME` expanded (see targetWord).
  const targetPath: typeof wordPath = (arg, cwd, ps, shell, resolve) =>
    wordPath(targetWord(arg, cwd, ps, shell), cwd, ps, shell, resolve)

  // The path a word names once its shell has read it (see shellWord), or nothing when the scan cannot know it.
  const wordPath = Effect.fnUntraced(function* (
    text: string,
    cwd: string,
    ps: boolean,
    shell: string,
    resolve: typeof namedPath,
  ) {
    // The `?` of Windows' long form (`\\?\UNC\host\share`) is no wildcard.
    const file = text && prefix(NetworkPath.short(text))
    if (!file || dynamic(file, ps, shell)) return
    const next = ps ? provider(file) : file
    if (!next) return
    return yield* resolve(next, cwd, shell)
  })

  // Whether git, started in cwd, finds a work tree that holds every path. check-ignore refuses a path outside the
  // work tree, and a start with none, by the same test git diff uses before it compares two whole files. A path the
  // scan could not resolve may point anywhere, and with none at all there is nothing to show inside. Nothing the
  // repository configures runs before the command is approved.
  const inWorkTree = Effect.fn("ShellTool.inWorkTree")(function* (paths: (string | undefined)[], cwd: string) {
    const known = paths.filter((item): item is string => item !== undefined)
    if (known.length === 0 || known.length < paths.length) return false
    const code = yield* spawner
      .exitCode(
        ChildProcess.make("git", ["-c", "core.fsmonitor=false", "check-ignore", "--", ...known], {
          cwd,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Effect.catch(() => Effect.succeed(128)))
    return code === 0 || code === 1
  })

  // What the line names outside the folder, in whatever command, option, assignment or text for another shell: a rule
  // that holds a folder counts for all of it. Nothing else is asked by these names. A whole word counts for a rule about
  // every folder too, where what it names is there. One that is only part of a longer text (a here-document, a message),
  // or that a link leads outside, counts for the rules that name its folder.
  const outside = Effect.fn("ShellTool.outside")(function* (input: {
    line: string
    /** The line without the paths that `words` has with the folder they are surely read in. */
    loose: string
    /** What the line says to a command, it may do in a folder that the line names. */
    within: boolean
    /** `from`: the folder the word is surely read in. Without one it may be any of the places. */
    // `script`: text for the command itself, such as what sed and awk do, which names a file only where it is spelled out.
    // `lists`: the program goes by folders, so a word is one rather than an option of Windows (`//c`), which one of
    // `windows` takes all the same.
    // `beside`: a word that find reads where it found something, which counts only for what is there.
    // `moves`: a word of a change of folder, for which the shell goes up by the way it came, and not from where a link
    // leads.
    words: {
      text: string
      from?: string
      through: boolean
      opens: boolean
      links: boolean
      lists: boolean
      windows: boolean
      script: boolean
      beside?: boolean
      moves?: boolean
    }[]
    places: string[]
    /** A change of folder leads where only a run of the line tells. */
    lost: boolean
    instance: ScanPlace
    folder: ScanPlace
    win: boolean
    /** `/c/x` is a file on drive C: there. */
    drives: boolean
    links: Earlier["links"]
    complete: (text: string) => string[]
    read: (text: string) => string
    path: (text: string, from: string, moves?: boolean) => Effect.Effect<string>
    lookup: ReturnType<typeof lookups>
    entries: (folder: string) => Effect.Effect<FSUtil.DirEntry[]>
  }) {
    const found = new Map<string, OutsideName>()
    const visited = new Set<string>()
    const seen = new Map<string, { target?: string; folder: boolean; there: boolean }>()
    const read = (file: string): { target?: string; folder: boolean; there: boolean } => {
      const before = seen.get(file)
      if (before) return before
      const parent = path.dirname(file)
      const kind = parent === file || read(parent).folder ? input.lookup.kind(file) : undefined
      // A name that is not there yet can still lie under a link, and one on another computer may be a folder.
      const state = {
        target: input.lookup.lands(file),
        folder: kind === "folder" || kind === "away",
        there: kind !== undefined,
      }
      seen.set(file, state)
      return state
    }
    const listed = { count: 0, links: 0, looks: 0 }
    const look: (
      text: string,
      from: string,
      word: {
        whole: boolean
        through: boolean
        links?: boolean
        lists?: boolean
        script?: boolean
        opens?: boolean
        windows?: boolean
        beside?: boolean
        moves?: boolean
      },
      start?: number,
    ) => Effect.Effect<void> = Effect.fnUntraced(function* (text, from, word, start = 0) {
      if (++listed.looks > MOST_LOOKS) return
      const special = text.slice(start).search(OPEN)
      const open = special === -1 ? -1 : start + special
      const known = open === -1 ? text : text.slice(0, open).replace(/[^\\/]*$/, "")
      if (known.startsWith("~")) return
      // What follows a colon is a name of its own (`$HOME/bin:$PATH`).
      if (!input.win && text[open - 1] === ":") return
      const part = open === -1 ? "" : text.slice(known.length).split(/[\\/]/)[0]
      // Mostly no path: `/^$/d`, `/* a comment */`, `/word/ {print $1}`, `/\*\*`.
      const loose = open !== -1 && (!word.whole || word.script || /\s/.test(part))
      const top = /^[\\/]+$/.test(known) || (known && known === path.parse(known).root)
      if (loose && (/^(?:\.\/)*\*+(?:\/|$)/.test(text) || top)) return
      // A wildcard names what is there, as the shell completes it. In the folder only a link can lead outside.
      const place = known ? yield* input.path(known, from, word.moves) : from
      if (part && !COMPLETED.test(part) && !input.lookup.away(place)) {
        const within = containsPath(read(place).target ?? place, input.folder)
        const rest = text.slice(known.length + part.length)
        const match = wildcard(part, input.win)
        const entries = (yield* input.entries(place)).filter(
          (entry) =>
            match.test(input.win ? entry.name.toLowerCase() : entry.name) &&
            (!within || entry.type === "symlink" || (rest !== "" && entry.type === "directory")),
        )
        if (listed.count + entries.length <= 500 && (within || !part.includes("**"))) {
          listed.count += entries.length
          // From the folder itself, which does not have to be found again for each name.
          const under = known && path.join(place, path.sep)
          for (const entry of entries)
            yield* look(under + entry.name + rest, from, word, under.length + entry.name.length)
          return
        }
        if (within) return
      }
      // What only the shell completes may be anything from there on, and so may what lies on another computer.
      if (!known && !input.lookup.away(place)) return
      const named = place
      if (word.beside && !read(named).there) return
      // Nothing lies in a folder that is not there, so no link leads out from it.
      if (containsPath(named, input.instance) && !read(from).there) return
      if (loose && (named === path.parse(named).root || !read(named).there)) return
      const target = read(named).target
      // Another spelling of the folder itself (`/tmp` on macOS).
      if (target && containsPath(target, input.folder)) return word.links ? yield* follow(target) : undefined
      for (const file of new Set([named, ...(target ? [target] : [])])) {
        if (containsPath(file, file === named ? input.instance : input.folder)) continue
        if (/^\/(?:dev|proc)(?:\/|$)/.test(file)) continue
        const state = read(file)
        const isFolder = open !== -1 || state.folder
        const parent = path.dirname(file)
        // `cmd //c dir`, `findstr //S x`: Git Bash gives a program of Windows `//c` alone as its option `/c`.
        const option =
          /^\\\\[^\\]+\\\*\\$/.test(file) && (word.windows || (!word.opens && !word.through && !word.lists))
        // No computer has such a name (`//%h`, `// a comment`), and no path such a colon (`//c/a:/b`). A link's name is
        // no such text.
        const text =
          /^\\\\/.test(file) &&
          input.lookup.away(file) &&
          (word.script || option || !/^\\\\(?:\?|[\p{L}\p{N}._@-]+)\\/u.test(file) || /:[\\/]/.test(file))
        const all =
          word.whole &&
          file === named &&
          !text &&
          (state.there || (parent !== path.dirname(parent) && read(parent).folder))
        const before = found.get(file)
        if (isFolder) visited.add(file)
        // Under a folder that is not there, nothing can be meant.
        const through = (open !== -1 && state.there) || (word.through && isFolder)
        found.set(file, {
          path: file,
          ...(before?.through && !through
            ? { folder: before.folder, through: true }
            : { folder: isFolder ? file : parent, through }),
          all: all || before?.all === true,
          file: state.there && !state.folder,
        })
      }
    })
    // The links in a folder that a search follows, in the first 5,000 names and not in what a package manager or git keeps.
    const follow: (folder: string) => Effect.Effect<void> = Effect.fnUntraced(function* (folder) {
      const names = yield* input.entries(folder)
      listed.links += names.length
      for (const entry of names) {
        if (listed.links > 5_000) return
        const file = path.join(folder, entry.name)
        if (entry.type === "symlink") yield* look(file, folder, { whole: false, through: true })
        if (entry.type === "directory" && entry.name !== "node_modules" && entry.name !== ".git") yield* follow(file)
      }
    })
    const spelled = (text: string) =>
      home(
        text
          .replace(/\$HOME\b|\$\{HOME\b[^}]*\}|\$env:USERPROFILE\b|%USERPROFILE%/gi, () => os.homedir())
          .replace(/^(?:~\+|\$PWD\b|\$\{PWD\})/, ".")
          .replace(/^\/proc\/(?:self|thread-self|)\/(?:cwd|root(?=\/))/, (link) => (link.endsWith("cwd") ? "." : ""))
          // Behind a descriptor: in the folder it was opened for.
          .replace(DESCRIPTOR, "./")
          // The value of an option or an assignment: `--chdir=/x`, `-C/x`, `if=/x`, `@/x`, `file:///x`.
          .replace(/^(?:-{1,2}[\w-]*|[\w-]+=|--[\w-]+=|@|file:\/\/)(?=[~/.\\]|\w:[\\/])/, "")
          .replace(/^[\\/]{2}[?.][\\/].*/s, (file) => NetworkPath.short(file)),
      )
    // Each is looked up at least once.
    const completed = { count: 0 }
    const whole = input.words.flatMap((word) => {
      if (completed.count > MOST_LOOKS) return []
      const texts = input.complete(word.text).flatMap(braces)
      completed.count += texts.length
      return texts.flatMap((text) => {
        // `xargs -I{} cat ~/{}` opens what it is given there.
        const named = spelled(input.read(text))
        const read = /[\\/]/.test(named) ? named.replaceAll("{}", "*") : named
        const from = FOLLOWED.test(input.read(text)) ? [{ ...word, text: `${UNKNOWN}/${read}` }] : []
        // Alone, `/` is mostly where a text is split (`cut -d/`).
        return read && !read.startsWith("-") && (read !== "/" || word.through) ? [{ ...word, text: read }, ...from] : []
      })
    })
    // A word that starts with what only a run tells, where a command opens it or it goes on as a path, may name any
    // folder. So may one in the home folder of somebody else, and one that names a drive so in Git Bash.
    const unknown =
      input.lost ||
      whole.some(
        (word) =>
          !word.script &&
          ((word.opens ? /^(?:\0|~[\w-])/ : /^(?:\0|~[\w-]+)[\\/]/).test(word.text) ||
            (input.drives && (word.opens ? DRIVE : new RegExp(DRIVE.source + "[^/]*/")).test(word.text))),
      )
    // The rest as text: as written, without its quotes, and without what is escaped. In bash a `\` that is left alone
    // escaped what the text is split at (`\;`).
    const partial = (line: string) => {
      const texts = [line, line.replace(/["'\\]/g, ""), ...(input.win ? [] : [line.replace(/\\[\s\S]/g, " ")])]
      return [...new Set(texts.flatMap((text) => text.split(/[\s'"`;&|()<>]+/)))]
        .flatMap(braces)
        .flatMap((text) => [text, ...text.split(/[=,:]/)])
        .flatMap(input.complete)
        .map(spelled)
        .filter((item) => /[\\/]/.test(item) && item !== "/" && (input.win || item !== "\\"))
    }
    const absolute = [...new Set(partial(input.line))].filter((text) => path.isAbsolute(text))
    const relative = [...new Set(partial(input.loose))].filter((text) => !path.isAbsolute(text))
    const links = Map.groupBy(input.links, ([link]) => folded(path.basename(link)))
    // Git Bash has folders of its own (`/tmp`), which the links are not named by.
    const over = Effect.fnUntraced(function* (text: string, from: string) {
      const own = input.drives && links.size > 0 && path.isAbsolute(text) && !OPEN.test(text)
      return overLinks(links, own ? yield* input.path(text, from, true) : text, from)
    })
    const moves = input.words.some((word) => word.moves && !word.beside)
    for (const [index, from] of input.places.entries()) {
      for (const word of whole)
        if (index === 0 || (!word.from && !path.isAbsolute(word.text)))
          for (const text of [word.text, ...(yield* over(word.text, word.from ?? from))])
            yield* look(text, word.from ?? from, { ...word, whole: !word.beside })
      for (const name of index === 0 ? [...absolute, ...relative] : relative)
        for (const text of [name, ...(yield* over(name, from))]) {
          // Some programs go up by the name as the shell does (`git add`), others as they open it.
          yield* look(text, from, { whole: false, through: false, moves: true })
          if (!moves && text.includes("/..")) yield* look(text, from, { whole: false, through: false })
        }
    }
    // A name can also start from a folder the line names elsewhere: `git -C ~ -C private`, `CDPATH=~ cd private`.
    const said = input.within ? relative.map((text) => ({ text, through: false, moves: false })) : []
    const each = new Map([...whole, ...said].map((word) => [`${word.through} ${word.moves} ${word.text}`, word]))
    for (const from of [...visited].slice(0, 16))
      for (const word of each.values())
        if (
          !path.isAbsolute(word.text) &&
          !/^[./\\]+$/.test(word.text) &&
          !word.text.includes(UNKNOWN) &&
          input.lookup.kind(path.join(from, word.text)) !== undefined
        )
          yield* look(word.text, from, { whole: false, through: word.through, moves: word.moves })
    // A line that names more than can be looked up may name any folder.
    return { names: [...found.values()], unknown: unknown || Math.max(listed.looks, completed.count) > MOST_LOOKS }
  })

  // Where find starts, how far below that the first of what it finds lies, and whether `-execdir` stays there for it, as it
  // does for `.` itself.
  const searches = (program: { rest: string[]; exec: number }, lies?: Lies) => {
    const given = program.rest.slice(0, program.exec).filter((word) => !/^-(?:[HLP]|O\d)$/.test(word))
    const end = given.findIndex((word) => /^(?:-|\\?[(!])/.test(word))
    const starts = given.slice(0, end === -1 ? undefined : end)
    const tests = end === -1 ? [] : given.slice(end)
    const least = Number(program.rest.find((_, index, all) => all[index - 1] === "-mindepth")) || 0
    return (starts.length ? starts : ["."]).map((start) => {
      const depth = Math.max(least, foundItself(start, tests, lies) ? 0 : 1)
      return { start, depth, stays: depth === 0 && /^\.\.?$/.test(path.basename(start)) }
    })
  }

  // What a command that find starts names above the folder find searches: `find a -exec cat {}/../b +`, and each word of
  // `find a -execdir cat b ;`, which runs in the folder of what was found. What lies below find goes through itself.
  const besides = (
    program: { name: string; rest: string[]; raw: readonly string[]; exec: number; dir: boolean },
    started: readonly { says: boolean }[],
    // It goes through the folder it is in, which it does not name.
    here: boolean,
    lies?: Lies,
  ) => {
    if (program.name !== "find" || program.exec === -1) return []
    const words = [...new Set([...program.raw.slice(program.exec + 1).flatMap(wordsIn), ...(here ? ["."] : [])])]
    // Only a program that goes through what it is given reaches all that lies there, and not find for it.
    const through =
      started.some((item) => item.says) ||
      words.some((word) => THROUGH.has(path.basename(word)) || DEEP.test(word)) ||
      words.some((name) => words.some((word) => DEEP_IN.get(name)?.test(word)))
    return searches(program, lies).flatMap(({ start, depth, stays }) =>
      words.flatMap((word) => {
        const own = /^\{\}[\\/]+/.exec(word)?.[0]
        if (!own && (!program.dir || /^(?:$|[-~$+/\\]|\{\}$)/.test(word))) return []
        const text = word.slice(own?.length ?? 0)
        const up = /^(?:\.\.?(?:[\\/]+|$))*/.exec(text)?.[0] ?? ""
        const name = text.slice(up.length)
        const most = up.split(/[\\/]+/).filter((part) => part === "..").length - depth + (own || stays ? 0 : 1)
        // A name that is not there yet counts by the folder it is put in.
        const names = /[^\\/][\\/]+[^\\/]/.test(name) ? [name, path.dirname(name)] : [name]
        // The folder a link is in is not where the link leads.
        const ways = own ? [false] : [false, true]
        return Array.from({ length: Math.max(0, most) }, (_, index) =>
          names.flatMap((item) =>
            ways.map((moves) => ({ text: `${start}/${"../".repeat(index + 1)}${item}`, through, moves })),
          ),
        ).flat()
      }),
    )
  }

  // Whether find can find the folder it starts in as well, by those of its tests that say so before it runs.
  const foundItself = (start: string, tests: readonly string[], lies?: Lies) => {
    if (
      /[*?[\]{}$`~\\]/.test(start) ||
      tests.some((word, index) => /^(?:\\?!|-not)$/.test(word) && /^\\?\($/.test(tests[index + 1] ?? ""))
    )
      return true
    const name = path.basename(start)
    const kind = lies?.(start)
    const fails = (test: string, value = "") => {
      if (test === "-type" && kind && kind !== "away") return !(kind === "folder" ? /[dl]/ : /[^d]/).test(value)
      if (/[$`]/.test(value)) return false
      const glob = value.replaceAll("\\", "")
      if (test === "-name") return !wildcard(glob, false, true).test(name)
      if (test === "-iname") return !wildcard(glob, true).test(name.toLowerCase())
      return ["-path", "-wholename"].includes(test) && !wildcard(glob, false, true).test(start)
    }
    // Each `-o` begins another way to be found, whatever the brackets around it.
    return tests
      .join("\0")
      .split(/\0(?:-o|-or|,)\0/)
      .map((way) => way.split("\0"))
      .some((way) =>
        way.every((word, index) => /^(?:\\?!|-not)$/.test(way[index - 1] ?? "") || !fails(word, way[index + 1])),
      )
  }

  const collect = Effect.fn("ShellTool.collect")(function* (
    root: Node,
    cwd: string,
    ps: boolean,
    shell: string,
    instance: ScanPlace,
    left: { steps: number; rounds: number },
    changed = false,
    earlier = NOTHING,
    given?: Given,
    outlet: Outlet = "screen",
  ) {
    const lookup = lookups(instance)
    const { lands, away, kind, spelled, reached } = lookup
    const scan: Scan = {
      dirs: new Set<string>(),
      spread: new Set<string>(),
      patterns: new Set<string>(),
      always: new Set<string>(),
      writes: new Set<string>(),
      written: new Set<string>(),
      mutates: new Set<string>(),
      recursive: new Set<string>(),
      git: [],
      reads: new Set<string>(),
      names: Effect.succeed({ names: [], unknown: false }),
      cloud: new Map(),
      gitReads: [],
      away,
      earlier,
    }
    const shellKind = ShellID.toKind(Shell.name(shell))
    const win = ps || shellKind === "cmd"
    // cmd's `@` only keeps a command from being shown.
    const shown = (text: string) => (shellKind === "cmd" ? text.replace(/^@[@\s]*/, "") : text)
    const read = commands(root).map((node) => {
      const words = parts(node).flatMap((item, index) => {
        const text = index === 0 ? shown(item.text) : item.text
        return text || !item.text ? [{ ...item, text }] : []
      })
      const tokens = words.map((item) => item.text)
      const joined = tokens[0] === undefined ? undefined : glued(tokens[0], shellKind)
      const command: Part[] = joined
        ? [joined.name, joined.rest].map((text): Part => ({ type: "word", text })).concat(words.slice(1))
        : words
      // PowerShell runs `Microsoft.PowerShell.Management\Get-Content` and its alias `gc` as Get-Content, cmd runs
      // `ty^pe` as `type`, and bash runs `c''at` as `cat`.
      const name = ps ? tokens[0]?.toLowerCase().replace(/^[\w.]+\\/, "") : tokens[0]
      return {
        node,
        command,
        tokens,
        // A list of PowerShell stands here as it is written: what an "always" and the rules about a command go by.
        written: ps ? parts(node, true).map((item) => item.text) : tokens,
        joined: joined !== undefined,
        cmd:
          joined?.name ??
          (ps
            ? name && (PS_ALIASES.get(name) ?? name)
            : name === undefined
              ? name
              : shellKind === "cmd"
                ? cmdWord(unquote(name)).toLowerCase()
                : bashWord(name)),
      }
    })
    // Which program a name starts is not known, so a command of cmd with a single quote is read a second time, as Git's
    // own Unix programs read it. cmd's own commands never do.
    const list = read.flatMap((item) => {
      if (shellKind !== "cmd" || !item.cmd || CWD.has(item.cmd) || CMD_FILES.has(item.cmd)) return [item]
      const rest = item.tokens.slice(1).join(" ")
      if (!rest.includes("'")) return [item]
      const words = unixWords(rest)
      const tokens = [...item.tokens.slice(0, 1), ...words]
      return [
        item,
        {
          ...item,
          command: [...item.command.slice(0, 1), ...words.map((text): Part => ({ type: "word", text }))],
          tokens,
          written: tokens,
        },
      ]
    })
    // `cat .env`, `ssh -i server.pem` or `source .env` name the same files the read tool asks for, so they ask under
    // read too, whatever the command does with them. A name the scan cannot resolve (`"$HOME/.env"`,
    // `%USERPROFILE%\.env`) is asked for as written.
    // The name is tested as the program gets it, so cmd's `type .e^nv` asks as `type .env` does.
    const expansion = ps ? PS_EXPANSION : win ? CMD_EXPANSION : BASH_EXPANSION
    const fold = (item: string) => (win ? item.toLowerCase() : item)
    // `c:id_rsa` is a file in the folder drive C: stands in.
    const known = (file: string) => asked(win ? fold(file).replace(/^[a-z]:/, "$&/") : file)
    // Whether a rule of the person's own holds a file, given by its real path.
    const ruled = (file: string) => {
      const place = own(file)
      // A file outside may be named by its whole path too (wholePaths).
      const names = [FSUtil.relativePath(instance.worktree, place), ...(containsPath(place, instance) ? [] : [place])]
      return names.some((name) => instance.files?.some((rule) => Wildcard.match(name.replaceAll("\\", "/"), rule)))
    }
    // Where a plain word is looked for: the command's folder and each one it changes to, from there and from the last.
    const places = {
      all: new Set([cwd]),
      last: cwd,
      lost: false,
      unknown: false,
      untold: false,
      works: false,
      made: new Set<string>(),
      // Where the line may leave the shell, and the last of them.
      left: new Set([cwd]),
      end: cwd,
    }
    // A folder a command can be in: one that is there, or one on another computer, which nothing looks for.
    const mayEnter = (file: string) => ["folder", "away"].includes(kind(file) ?? "")
    const liesFrom = (at: string | undefined): Lies | undefined =>
      at === undefined ? undefined : (name) => kind(path.resolve(at, name))
    // fish changes to a folder whose name stands alone, and so do zsh and bash where they are set to, unless a program
    // has that name.
    const enters = Effect.fnUntraced(function* (tokens: readonly string[]) {
      if (win || tokens.length !== 1) return undefined
      const folder = yield* argPath(tokens[0], cwd, ps, shell, spelledPath)
      return folder && mayEnter(folder) ? folder : undefined
    })
    const meant = !(changed && earlier.renamed) && !renames(root)
    const renamed = win || !meant
    // Variables that leave a search the program it is may stand beside it.
    const steered = win || changed || renames(root, true)
    const handedTo = outlet === "command" || outlet === "names"
    // The last word of a command is a name for the next one there.
    const repeats = /\$(?:_(?!\w)|\{_(?!\w))/.test(root.text)
    const settings = shellKind === "bash" ? settled(root) : new Map<string, string>()
    const assigns = win ? new Map<string, string[]>() : assigned(root)
    const variables = win
      ? undefined
      : { values: assigns, before: earlier.values, known: new Map(), cwd, worktree: instance.worktree }
    const drives = !win && process.platform === "win32"
    // Read here, as the names outside are worked out once the tree is freed.
    const sets = shellKind === "cmd" && /(?:^|[\s&|("@])set\b/i.test(root.text)
    const complete = (text: string, input: Values | undefined = variables) =>
      input
        ? completions(text, input).map((word) =>
            // What another command lists may be a drive, too.
            (drives ? word.replace(/^(\/+[^/]?)\x01/, `$1${UNKNOWN}`) : word)
              .replace(/(?<=\/)\x01|\x01(?=\/)/g, "*")
              .replaceAll(LISTED, ""),
          )
        : shellKind === "cmd"
          ? cmdFilled(text, sets, cwd)
          : [text]
    // The same for what counts only for a rule: with each path that a command in the line prints for another one.
    const itself = (start: string, tests: readonly string[]) =>
      !(Number(tests[tests.indexOf("-mindepth") + 1]) > 0) &&
      [...places.all].some((at) => foundItself(start, tests, liesFrom(at)))
    // And with the words that the functions of the line are called with, those of `set`, and those the line is given.
    const functions = new Set(
      root.descendantsOfType("function_definition").flatMap((node) => node?.childForFieldName("name")?.text ?? []),
    )
    const calls = list.flatMap((item) => {
      const words = item.tokens.slice(1)
      if (item.cmd !== undefined && functions.has(item.cmd)) return [{ words, stay: false }]
      if (item.cmd !== "set" || (/^[-+]/.test(words[0]) && !words.includes("--"))) return []
      return [{ words: words.slice(words.indexOf("--") + 1), stay: true }]
    })
    const named = (all: typeof calls) => all.map(({ words }) => ({ words: [[], ...words.map((word) => [word])] }))
    const shifts = list.some((item) => item.cmd === "shift")
    const forRules = variables && {
      ...variables,
      values: new Map([...variables.values, ...numbered([...(given ? [given] : []), ...named(calls)], shifts)]),
      known: new Map(),
      itself,
    }
    const handedOn = (text: string) => {
      // An xargs in the line has a `{}` of its own.
      const found = text.includes("{}") ? (given?.found ?? []) : []
      return [text, ...found.map((name) => text.replaceAll("{}", () => name))].flatMap((item) =>
        complete(item, forRules),
      )
    }
    // `cd` looks for a folder in these as well. zsh has them as a list too. Windows writes them with `\`, which bash would
    // take for an escape, and with `;` between them.
    const slashed = (text: string) => (drives ? text.replaceAll("\\", "/") : text)
    const cdpath = [
      ...new Set(
        ["CDPATH", "cdpath"]
          .flatMap((name) => [
            ...(assigns.get(name) ?? []),
            ...(earlier.values.get(name) ?? []),
            slashed(process.env[name] ?? ""),
          ])
          .flatMap((text) => complete(text))
          .flatMap((text) => bashWord(text).split(drives ? /;|(?<!(?:^|[;:])[A-Za-z]):|:(?![\\/])/ : ":"))
          .map(slashed)
          .filter((text) => text !== "" && text !== "."),
      ),
    ]
    const links: (readonly [string, string])[] = []
    const real = (item: string | undefined) => item && (lands(item) ?? item)
    const { folder, own } = belongings(instance, lands)
    // Windows spells a file behind a link by where that leads. The name the line gives it counts for a rule as well.
    const aliases = new Map<string, Set<string>>()
    const noted = (file: string) => {
      const found = spelled(file)
      const name = lookup.named(file)
      if (folded(name) !== folded(found)) aliases.set(found, (aliases.get(found) ?? new Set()).add(name))
      return found
    }
    // The names the line has for a file, or for a folder it is in, other than that.
    const typed = (file: string, at = file): string[] => {
      if (aliases.size === 0) return []
      const above = path.dirname(at)
      return [
        ...[...(aliases.get(at) ?? [])].map((name) => path.join(name, file.slice(at.length))),
        ...(above === at ? [] : typed(file, above)),
      ]
    }
    // Asks about the folder of a file outside. By another name of the project's own folder it counts only for a rule
    // that names it so.
    const others = new Set<string>()
    const opens = (file: string, folder = path.dirname(file), into = scan.dirs) => {
      for (const name of typed(file))
        if (!containsPath(name, instance) && containsPath(own(name), instance))
          others.add(folder === file ? name : path.dirname(name))
      if (containsPath(file, instance)) return
      const asked = containsPath(own(file), instance) ? others : into
      asked.add(folder)
    }
    // What the edit rules may call a file: its name in the project, and that of the file a link on its way leads to.
    const editNames = (file: string) => {
      const target = lands(file)
      const names = [
        ...[...typed(file), file].map((name) => FSUtil.relativePath(instance.worktree, own(name))),
        ...(target !== undefined && containsPath(target, folder) ? [path.relative(folder.worktree, target)] : []),
      ]
      return names.filter((name, index) => names.findIndex((other) => folded(other) === folded(name)) === index)
    }
    // Where a command stands once the line is in `at`: a link that leads outside is the folder it leads to.
    const led = (at: string) => {
      const target = lands(at)
      return target && !containsPath(target, folder) ? target : noted(at)
    }
    // As the shell names it: `cd ..` goes back over a link by the way it came.
    const towards = (to: string, from: string) => wordPath(shellWord(to, from, ps, shell), from, ps, shell, namedPath)
    // As resolvePath, for the many names of a long line, which says the same one in the same folder over and over.
    const spelledNames = new Map<string, string>()
    const spelledPath: typeof namedPath = (text, root, shell) => {
      const key = `${root}\0${text}`
      const before = spelledNames.get(key)
      if (before !== undefined) return Effect.succeed(before)
      return namedPath(text, root, shell).pipe(
        Effect.map((file) => {
          const found = noted(file)
          spelledNames.set(key, found)
          return found
        }),
      )
    }
    const reachedPath: typeof namedPath = (text, root, shell) =>
      process.platform === "win32" ? namedPath(text, root, shell) : Effect.succeed(reached(text, root))
    const directories = new Map<string, FSUtil.DirEntry[]>()
    const entries = Effect.fnUntraced(function* (folder: string) {
      const before = directories.get(folder)
      if (before) return before
      const found =
        kind(folder) === "folder"
          ? yield* fs.readDirectoryEntries(folder).pipe(Effect.catch(() => Effect.succeed([] as FSUtil.DirEntry[])))
          : []
      directories.set(folder, found)
      return found
    })
    // The folder a command surely stands in, where the line's changes of folder leave no doubt of it.
    const changes = list.flatMap((item) => (change(item) ? [item] : []))
    const made = madeBefore(
      root,
      changes.map((item) => item.node),
    )
    const stood = new Map<number, string | undefined>()
    const stands: (node: Node) => Effect.Effect<string | undefined> = Effect.fnUntraced(function* (node) {
      if (renamed || scan.enters || cdpath.length > 0) return undefined
      if (stood.has(node.id)) return stood.get(node.id)
      const before = made.before(node)
      const last = changes.find((item) => item.node.id === before?.at(-1)?.id)
      const from = last ? yield* stands(last.node) : before && cwd
      const [to, ...others] =
        !last || !from
          ? []
          : last.command.length === 1 && last.command[0].text === "cd"
            ? complete("~")
            : last.command.length === 2 && !/^-|[*?[]/.test(last.command[1].text)
              ? complete(last.command[1].text)
              : []
      const at = !last
        ? from
        : from && to && others.length === 0 && !to.includes(UNKNOWN)
          ? yield* towards(to, from)
          : undefined
      stood.set(node.id, at)
      return at
    })
    // The files a word names, one for each folder the line may be in by then. None where the scan cannot place the word.
    const placed = Effect.fnUntraced(function* (text: string, at: typeof wordPath, node?: Node, resolve = spelledPath) {
      const folder = node && (yield* stands(node))
      const files = yield* Effect.forEach(folder ? [led(folder)] : places.all, (visited) =>
        at(text, visited, ps, shell, resolve),
      )
      return [...new Set(files.filter((file) => file !== undefined))]
    })
    // The folders outside that a word with a wildcard opens (`~/priv*/a.txt`), beside the one before the wildcard. Where
    // it leads to more names than can be listed, a rule for any folder below that one counts (`outside`).
    const listed = { names: 0 }
    const spread = Effect.fnUntraced(function* (text: string, node?: Node) {
      const word = shellWord(text, cwd, ps, shell)
      const start = word.search(/[*?[]/)
      if (start === -1) return []
      const base = word.slice(0, start).replace(win ? /[^\\/]*$/ : /[^/]*$/, "")
      const steps = word.slice(base.length).split(win ? /[\\/]+/ : /\/+/)
      const from = yield* placed(base || ".", wordPath, node)
      if (!steps.includes("..") && from.every((folder) => containsPath(folder, instance))) return []
      // `**` leads to every folder below in some shells.
      const deep = !win && steps.includes("**") && (renamed || !["bash", "sh", "dash"].includes(Shell.name(shell)))
      const found = yield* steps.reduce<Effect.Effect<string[]>>(
        (folders, step) =>
          Effect.flatMap(folders, (all) => {
            if (!/[*?[]/.test(step)) return Effect.succeed(all.map((folder) => path.join(folder, step)))
            const match = wildcard(step, win, win || renamed || !/^[*?[]/.test(step))
            return Effect.forEach(all, (folder) =>
              listed.names > 20_000
                ? Effect.succeed([])
                : entries(folder).pipe(
                    Effect.map((names) => {
                      listed.names += names.length
                      return names.flatMap((entry) =>
                        match.test(fold(entry.name)) ? [path.join(folder, entry.name)] : [],
                      )
                    }),
                  ),
            ).pipe(Effect.map((names) => names.flat()))
          }),
        Effect.succeed(deep ? [] : from),
      )
      // A wildcard leads only to what is there.
      const opened = yield* Effect.filter([...new Set(found)], (file) =>
        away(file) ? Effect.succeed(true) : fs.existsSafe(file),
      )
      const folders = yield* Effect.forEach(opened, (file) =>
        Effect.sync(() => (kind(file) === "folder" ? file : path.dirname(file))),
      )
      return [...new Set(folders)].filter((folder) => !containsPath(folder, instance))
    })
    for (const item of list) {
      const entered = yield* enters(item.tokens)
      if (entered) {
        scan.enters = true
        places.all.add(entered)
        places.last = entered
        places.left.add(entered)
        places.end = entered
        opens(entered, entered)
      }
      // The links it makes, for what comes after them. One that is moved or copied leads where it did.
      for (const run of win ? [] : CloudCli.chain(item.tokens, shellKind === "bash")) {
        const name = path.basename(run[0])
        if (!["ln", "mv", "cp"].includes(name)) continue
        const words = run
          .slice(1)
          .flatMap(handedOn)
          .map((text) => shellWord(text, cwd, ps, shell))
        const operands = words.filter((word) => !word.startsWith("-"))
        const [made] =
          operands.length === 1
            ? [{ target: ".", sources: operands }]
            : writes(
                name,
                words.map((word) => word.replace(/^-\w+t$/, "-t")),
              )
        if (!made) continue
        const at = yield* stands(item.node)
        for (const from of at ? [at] : places.all) {
          const target = yield* namedPath(made.target, from, shell)
          for (const source of made.sources)
            for (const link of new Set([target, path.join(target, path.basename(source))])) {
              const relative = name === "ln" && !words.some((word) => /^(?:-\w*r|--relative$)/.test(word))
              const to = yield* namedPath(source, relative ? path.dirname(link) : from, shell)
              if (to !== link && (name === "ln" || [...earlier.links, ...links].some(([other]) => other === to)))
                links.push([link, to])
            }
        }
      }
      const moved = change(item)
      places.works ||= !moved
      if (!moved) continue
      const goes = win ? item.cmd : bashWord(moved[0].text)
      if (moved.length === 1 && goes !== "popd") places.lost = true
      // On its own it goes to the home folder, but for cmd's, which prints where it is and has one option, `/d`.
      const args =
        moved.length === 1 && goes === "cd" && shellKind !== "cmd"
          ? ["~"]
          : pathArgs(shellKind === "cmd" ? moved.filter((item) => !/^\/d$/i.test(item.text)) : moved, ps)
      for (const written of args) {
        for (const arg of complete(written)) {
          if (arg.startsWith(UNKNOWN) || (drives && DRIVE.test(arg))) places.unknown = true
          if (arg.includes(UNKNOWN)) places.lost = true
          if (arg.includes(UNKNOWN)) places.untold = true
          if (arg.includes(UNKNOWN)) continue
          // An empty variable leaves `cd` on its own.
          const to = arg || (written.startsWith('"') ? "." : "~")
          const stood = yield* stands(item.node)
          // The brackets of bash, zsh and sh are a shell of their own. Other shells change their folder in them too.
          const apart = ["bash", "sh", "zsh", "dash", "ksh"].includes(Shell.name(shell)) && made.apart.has(item.node.id)
          const froms = stood ? [stood] : [cwd, apart ? places.last : places.end]
          const beside =
            /^(?:\.{0,2}(?:\/|$)|~)/.test(to) || path.isAbsolute(to)
              ? []
              : froms.flatMap((from) => cdpath.map((part) => ({ from, part })))
          const next = [
            ...(yield* Effect.forEach(froms, (from) => towards(to, from))),
            ...(yield* Effect.filter(
              yield* Effect.forEach(beside, (item) => towards(`${item.part}/${to}`, item.from)),
              (folder) => Effect.sync(() => folder !== undefined && mayEnter(folder)),
            )),
          ]
          if (FOLLOWED.test(`${to}/`) || beside.some((item) => item.part.includes(UNKNOWN))) {
            places.unknown = true
            places.lost = true
            places.untold = true
          }
          for (const folder of next) if (folder) places.all.add(led(folder))
          if (places.works) for (const folder of next) if (folder) places.made.add(led(folder))
          const spreads = yield* spread(to, item.node)
          for (const folder of spreads) places.all.add(folder)
          places.last = spreads[0] ?? next.at(-1) ?? places.last
          if (!apart) {
            for (const folder of [...next.flatMap((folder) => (folder ? [led(folder)] : [])), ...spreads])
              places.left.add(folder)
            places.end = places.last
          }
          places.lost ||= !next.at(-1) || spreads.length > 1 || to.includes("**")
        }
      }
    }
    for (const visited of places.all) if (visited !== TEMPORARY) opens(visited, visited)
    const starts = yield* Effect.forEach(list, (item) =>
      stands(item.node).pipe(Effect.map((at) => at && (change(item) ? at : led(at)))),
    )
    // The other folders a command may be in by what the line hands on. They count only for a rule.
    const leads = new Map(
      changes.map((item) => {
        const words = change(item) ?? []
        const args = words.length === 1 ? ["~"] : pathArgs(words, ps)
        return [
          item.node.id,
          args.flatMap((written) => {
            const plain = complete(written)
            return handedOn(written).flatMap((to) =>
              to && !to.includes(UNKNOWN) ? [{ to, told: !plain.includes(to) }] : [],
            )
          }),
        ]
      }),
    )
    const hands = [...leads.values()].some((words) => words.some((word) => word.told))
    type Place = { readonly at: string; readonly told: boolean }
    const walked = new Map<string, readonly Place[]>()
    // `sure`: each of the changes was made. The changes before one are the same for every command behind it.
    const walk: (nodes: readonly Node[], sure: boolean) => Effect.Effect<readonly Place[]> = Effect.fnUntraced(
      function* (nodes, sure) {
        const last = nodes.at(-1)
        if (!last) return [{ at: cwd, told: false }]
        const known = walked.get(`${sure} ${last.id}`)
        if (known) return known
        const words = leads.get(last.id) ?? []
        // `cd -` may lead to any folder before it.
        const moves = sure && words.length > 0
        const before = yield* walk(nodes.slice(0, -1), moves)
        left.steps -= before.length * words.length
        const next = yield* Effect.forEach(
          left.steps < 0 ? [] : before.flatMap((from) => words.map((word) => ({ from, word }))),
          ({ from, word }) =>
            towards(word.to, from.at).pipe(Effect.map((at) => (at ? [{ at, told: from.told || word.told }] : []))),
        )
        const all = [...(moves ? [] : before), ...next.flat()]
        const found = [...new Map(all.map((place) => [`${place.told} ${place.at}`, place])).values()]
        walked.set(`${sure} ${last.id}`, found)
        return found
      },
    )
    const told = yield* Effect.forEach(hands ? list : [], (item) => {
      // Behind too many steps the line counts as one that may be anywhere.
      if (left.steps < 0) return Effect.succeed([])
      const sure = made.before(item.node)
      return walk(sure ?? made.earlier(item.node), sure !== undefined).pipe(
        Effect.map((all) => [...new Set(all.flatMap((place) => (place.told ? [place.at] : [])))]),
      )
    })
    // A loop makes its relative changes again from where they led, each time round. Those folders count only for a rule
    // too, as most loops come back to where they began.
    const loops = (changes.length > 0 ? root.descendantsOfType(LOOPS) : [])
      .flatMap((node) => (node ? [node] : []))
      .filter((node, index, all) => !all.slice(0, index).some((other) => node.endIndex <= other.endIndex))
    const rounds = yield* Effect.forEach(loops, (loop) =>
      Effect.gen(function* () {
        const within = (outer: Node | null, node: Node) =>
          !!outer && outer.startIndex <= node.startIndex && node.endIndex <= outer.endIndex
        const brackets = loop.descendantsOfType(["subshell", "command_substitution", "process_substitution"])
        const inner = changes.filter(
          (item) => within(loop, item.node) && !brackets.some((outer) => within(outer, item.node)),
        )
        const words = inner
          .flatMap((item) => leads.get(item.node.id) ?? [])
          .flatMap((word) => (/^[~/]/.test(word.to) || path.isAbsolute(word.to) ? [] : [word.to]))
        const found = new Set<string>()
        const again: (from: readonly string[]) => Effect.Effect<void> = Effect.fnUntraced(function* (from) {
          left.rounds -= from.length * words.length
          if (from.length === 0 || left.rounds < 0 || found.size > MOST_ROUNDS) return
          const next = yield* Effect.forEach(from, (at) => Effect.forEach(words, (to) => towards(to, at)))
          const reached = [...new Set(next.flat())].filter(
            (at) => at !== undefined && !found.has(at) && !places.all.has(at) && mayEnter(at),
          )
          for (const at of reached) if (at) found.add(at)
          yield* again(reached.flatMap((at) => at ?? []))
        })
        if (words.length > 0) yield* again([...places.all].filter(mayEnter))
        if (left.rounds < 0 || found.size > MOST_ROUNDS) {
          places.unknown = true
          places.untold = true
        }
        if (inner.some((item) => !made.apart.has(item.node.id))) for (const at of found) places.left.add(led(at))
        // On another computer any name may be a folder, so there the first of them stand for the rest, which count as
        // unknown above.
        return { loop, found: [...found].filter((at, index) => index < MOST_ROUNDS || !away(at)).map(led) }
      }),
    )
    // Where the line leaves open which of the folders a command runs in, its words are looked up from each. A line with
    // too many of both is approved as written.
    const loose = list.filter((_, index) => !starts[index])
    const room = Math.min(
      200,
      Math.max(1, Math.floor(15_000 / loose.reduce((sum, item) => sum + item.tokens.length, 1))),
    )
    if (places.all.size > room) {
      unread(scan, root.text)
      places.all = new Set([...places.all].slice(0, room))
      places.lost = true
      places.untold = true
    }
    // Whether a word names a file on another computer, by its text or behind a link. Such a name is asked about where a
    // line only leaves it out or tells it too.
    const foreign = Effect.fnUntraced(function* (text: string, node: Node) {
      if (process.platform !== "win32") return false
      const word = shellWord(text, cwd, ps, shell)
      const at = { word, posix: Shell.posix(shell), folders: [instance.directory, instance.worktree] }
      if (NetworkWord.within(at)) return true
      const names = spellings(word).filter((item) => !NetworkWord.kind({ ...at, item }))
      const files = yield* Effect.forEach(names, (name) => placed(name, wordPath, node))
      return files.flat().some(away)
    })
    const still = outlet === "line" && !steered ? ShellQuiet.read(root) : new Map<number, ShellQuiet.Quiet>()
    const there = still.size > 0 ? list.flatMap((item) => item.command.map((arg) => foreign(arg.text, item.node))) : []
    const quiet = (yield* Effect.all(there)).includes(true) ? new Map<number, ShellQuiet.Quiet>() : still
    // The folders a command runs in where what starts it changes to one: `env -C src cat a.ts`.
    const entered = list.map((item) => (shellKind === "bash" ? CloudCli.moved(item.tokens) : []))
    const sent = yield* Effect.forEach(entered, (names, index) => {
      if (names.length === 0) return Effect.succeed([])
      const start = starts[index]
      return names.reduce<Effect.Effect<readonly string[]>>(
        (folders, name) =>
          Effect.flatMap(folders, (all) =>
            Effect.forEach(
              all.flatMap((from) => handedOn(name).flatMap((to) => (to.includes(UNKNOWN) ? [] : [{ from, to }]))),
              (item) => wordPath(shellWord(item.to, item.from, ps, shell), item.from, ps, shell, reachedPath),
            ),
          ).pipe(Effect.map((all) => all.flatMap((at) => (at && mayEnter(at) ? [led(at)] : [])))),
        Effect.succeed(start ? [start] : [...places.all]),
      )
    })
    // `find x -exec cat {} +` goes through x as `find x` does, and `timeout 5 grep -r a` as grep does.
    const programsOf = list.map((item) => {
      // A function or a line for a shell can run the words it is given (`run() { "$@"; }`).
      const words =
        shellKind !== "bash"
          ? []
          : item.cmd !== undefined && functions.has(item.cmd)
            ? item.tokens.slice(1)
            : CloudCli.given(item.tokens).slice(1)
      return [
        ...CloudCli.chain(item.tokens, shellKind === "bash"),
        ...(item.written.length < item.tokens.length ? CloudCli.chain(item.written).slice(1) : []),
        ...(words.length ? CloudCli.chain([bashWord(words[0]), ...words.slice(1)], true) : []),
      ].map((written, index) => {
        // `git grep --no-index` goes through a folder as `grep -r` does.
        const grep = written[0] === "git" && written.includes("--no-index") ? written.indexOf("grep") : -1
        const run =
          grep > 0 ? ["grep", "-r", ...written.slice(grep + 1).filter((word) => word !== "--no-index")] : written
        const name = path.basename(index === 0 && grep < 1 ? (item.cmd ?? "") : run[0]).replace(/\.exe$/i, "")
        const rest = run.slice(1).map((word) => word.replace(/["']/g, ""))
        const exec = name === "find" ? rest.findIndex((word) => CloudCli.FIND_EXEC.has(word)) : -1
        const deep = DEEP_IN.get(name) ?? DEEP_IN.get(`${ps ? "ps" : shellKind} ${name}`)
        return {
          name,
          rest,
          raw: run.slice(1),
          exec,
          // Whether what it starts runs in the folder of what was found.
          dir: name === "find" && rest.some((word) => /^-(?:exec|ok)dir$/.test(word)),
          sought: searched(run),
          says: rest.some((word) => DEEP.test(word) || deep?.test(word)),
          // `find . -exec rm -Rf {} +` follows no link.
          links:
            THROUGH.has(name) &&
            rest
              .slice(0, exec === -1 ? undefined : exec)
              .some((word) => /^(?:-\w*[LR]\w*|--follow|-follow|--dereference.*)$/.test(word)),
        }
      })
    })
    // `-execdir` runs its command in the folder of what was found: the one find starts in, or the one that is in.
    const ran = yield* Effect.forEach(programsOf, (programs, position) => {
      const find = shellKind === "bash" ? programs.find((program) => program.dir) : undefined
      if (!find) return Effect.succeed(sent[position])
      const start = starts[position]
      const from = sent[position].length ? sent[position] : start ? [start] : [...places.all]
      return Effect.forEach(
        from.flatMap((at) =>
          searches(find, liesFrom(at)).flatMap((search) =>
            complete(search.start).flatMap((name) => (name.includes(UNKNOWN) ? [] : [{ ...search, at, name }])),
          ),
        ),
        (item) =>
          wordPath(shellWord(item.name, item.at, ps, shell), item.at, ps, shell, reachedPath).pipe(
            Effect.map((file) =>
              file ? [file, ...(item.depth === 0 && !item.stays ? [path.dirname(file)] : [])] : [],
            ),
          ),
      ).pipe(Effect.map((files) => [...new Set(files.flat().filter(mayEnter).map(led))]))
    })
    const askedWord = Effect.fnUntraced(function* (text: string, node?: Node) {
      const whole = shellWord(text, cwd, ps, shell)
      // Code names the environment (`node -e "log(process.env.A)"`). Any other word may be a file of that name.
      const word = /[(){}=;]/.test(whole)
        ? whole.replace(/(?<![\w\\/"'`])(process|import\.meta)\.env(?:(?=\.(?:[A-Z]|npm_))|\b(?!\.\w))/g, "$1")
        : whole
      const file = fileName(word, win, expansion)
      // PowerShell reads an unquoted `$_.Key` as a property, and `${C:\x}` is read as the variable it is, further down.
      if (ps && /^\$[\w:?]+(?:\.\w+)*\.key$/i.test(text)) return
      if (ps && /^("?)\$\{[^}]*\}\1$/.test(text) && providerItem(text.replaceAll('"', ""))) return
      const words = spellings(file.dir + file.name)
      const named = words.find((item) => known(item) === "file")
      if (named) {
        yield* readTarget(named)
        // An exact rule for a file holds behind an option or a revision too (`--env-file=.env`, `HEAD:.env`).
        const last = words.findLast((item) => known(item) === "file")
        if (last && last !== named && !/^\w:/.test(named)) yield* readTarget(last)
        return
      }
      // A wildcard (`.en?`, `.e*`) or an expansion inside the name (`.e%X:~0,0%nv`, `.e"$X"nv`) asks for each such file
      // it would open in its folder or, when the scan cannot list that folder, for one it could open. A name that is
      // only an expansion (`$file`) may be anything, as `cat $file` may be in bash.
      // bash's brace expansion (`.e{n,}v`) and zsh's glob syntax (`.e(n|x)v`, `.env(N)`) open names a plain wildcard
      // would, so each group counts as one.
      // Git's own Unix programs open bash's braces themselves where cmd starts them. A group with a space or a double
      // quote in it is mostly text (`{ a: 1, b: 2 }`, `{"a":1,"b":2}`), so there one of its words has to be in the name.
      const texts: string[][] = []
      const braces = ps
        ? file.name
        : grouped(file.name, "{}", (inner) => {
            if (!/,|\.\./.test(inner)) return `{${inner}}`
            if (/[\s"]/.test(inner)) texts.push(inner.split(","))
            return "*"
          })
      // Round brackets in quotes are text.
      const name = win || !bare(text).includes("(") ? braces : grouped(braces, "()", () => "*")
      const glob = name.replace(expansion, "*")
      if (!name.replace(expansion, "") || !/[*?[]/.test(glob)) return yield* openedRead(words, node)
      const folders = /[*?[]/.test(file.dir) ? [] : yield* placed(file.dir || ".", wordPath, node)
      const listed = (yield* Effect.forEach(folders, entries))
        .flat()
        .flatMap((entry) => (entry.type === "directory" && known(entry.name) !== "file" ? [] : [entry.name]))
      // An expansion may begin with the dot a wildcard would not match.
      // A program that is given a wildcard in quotes looks with it in other folders too (`find . -name '.env*'`).
      const looked = name.replace(/^.*=/s, "")
      const quoted =
        !win &&
        !/[*?[]/.test(bare(text)) &&
        name.replace(expansion, "") === name &&
        looked.replace(/\[[^\]]*\]|[^a-z]/gi, "").length > 1
      const match = wildcard(quoted ? looked : glob, win, win || quoted || !/^[*?[]/.test(file.name))
      const fits = (item: string) =>
        match.test(fold(item)) &&
        (known(file.dir + item) || folders.some((folder) => ruled(path.join(folder, item)))) &&
        texts.every((group) =>
          group.some((part) =>
            fold(part)
              .replace(expansion, "*")
              .split(/\[[^\]]*\]|[*?]/)
              .every((piece) => fold(item).includes(piece)),
          ),
        )
      const found = new Set(listed.filter(fits))
      // Where the line may be in a folder the scan cannot place, it may be one of these there.
      const elsewhere = quoted || folders.length === 0 || places.lost ? examples(glob).filter(fits).slice(0, 1) : []
      for (const item of found.size > 0 ? found : elsewhere) yield* readTarget(file.dir + item)
      // A link of another name may lead to such a file.
      for (const entry of win || /[*?[]/.test(bare(text)) ? (yield* Effect.forEach(folders, entries)).flat() : [])
        if (entry.type === "symlink" && !found.has(entry.name) && match.test(fold(entry.name)))
          yield* openedRead([file.dir + entry.name], node)
    })
    // A list in braces names each of its files (`{src/a.ts,.env}`, `{a,b}/.env*`). A row alone is numbers or single
    // letters (`{1..5}`).
    const askedRead = Effect.fnUntraced(function* (text: string, node?: Node, open = bare(text)) {
      if (!win && /^\{[^{},]*\.\.[^{},]*\}$/.test(text)) return
      const names = !win && /\{.*[,/]|\/.*\}/s.test(open) ? braces(text) : [text]
      // One that names more than are looked at leaves the line to be approved as written.
      if (names.length === 0 || names.length >= MOST_BRACES) unread(scan, root.text)
      yield* Effect.forEach(names, (item) => askedWord(item, node), { discard: true })
    })
    // An input redirect opens its file whatever the file is called, and bash's `$(<file)` prints it without running
    // any command. So every file a redirect reads asks under read, as the read tool asks for it, and for its folder
    // when that lies outside the project, as `cat` of the same file does. A wildcard opens the one file it matches.
    const redirectRead = Effect.fnUntraced(function* (text: string) {
      yield* askedRead(text)
      const word = shellWord(text, cwd, ps, shell)
      if (DEVICES.has(word.toLowerCase()) || INPUTS.has(word)) return
      // A target the scan cannot place (`< "$IN"`, `< ~other/x`, `< ~+/x`) may be any file, so it is approved only as
      // written.
      if (!win && (new RegExp(BASH_EXPANSION.source).test(word) || /^~[^/]/.test(word))) unread(scan, `< ${text}`)
      for (const folder of yield* spread(text)) opens(folder, folder, scan.spread)
      const file = fileName(word, win, expansion)
      const match = wildcard(file.name, win)
      const opened = yield* Effect.forEach(places.all, (visited) =>
        Effect.gen(function* () {
          // Inside or outside is decided on the file's real path, as the read tool decides it, so a link in the
          // repository to a file outside it asks for that folder.
          const folder = real(yield* wordPath(file.dir || ".", visited, ps, shell, spelledPath))
          if (folder) opens(folder, folder)
          const resolved = real(
            /[*?[]/.test(file.name)
              ? undefined
              : yield* wordPath(file.dir + file.name, visited, ps, shell, spelledPath),
          )
          if (resolved) opens(resolved)
          if (resolved) return [resolved]
          if (!folder) return []
          return (yield* entries(folder))
            .filter((entry) => match.test(fold(entry.name)))
            .flatMap((entry) => real(path.join(folder, entry.name)) ?? [])
        }),
      )
      // A name the scan cannot resolve (`< "$IN"`), or a wildcard that matches nothing, is asked for as written.
      if (opened.flat().length === 0) scan.reads.add(file.dir + file.name)
      for (const item of opened.flat()) scan.reads.add(FSUtil.relativePath(instance.worktree, own(item)))
    })
    // A link to such a file, or on Windows its 8.3 short name (`ENV~1`), opens it under another name, so the name it
    // really has is tested too, as the read tool tests both. A plain word (`credentials`) asks where it is a file, and
    // as written where the scan cannot know.
    const openedRead = Effect.fnUntraced(function* (spelled: string[], node?: Node) {
      const kinds = spelled.map((item) =>
        NetworkWord.kind({
          item,
          word: spelled[0]!,
          posix: Shell.posix(shell),
          folders: [instance.directory, instance.worktree],
        }),
      )
      for (const [index, item] of spelled.entries()) if (kinds[index] === "file") scan.reads.add(item)
      const words = spelled.filter((_, index) => kinds[index] === undefined)
      const word = words.find((item) => ASKED_WORDS.some((name) => Wildcard.match(item.toLowerCase(), name)))
      if (word && (places.lost || /[*?[]/.test(word) || !(yield* wordPath(word, cwd, ps, shell, spelledPath))))
        return yield* readTarget(word)
      for (const item of words) {
        const named = yield* placed(item, wordPath, node)
        // Where a link before `..` leads, a rule of the person's own holds the file as well.
        const others = item.includes("/..") ? yield* placed(item, wordPath, node, reachedPath) : []
        for (const resolved of new Set([...named, ...others.filter((file) => ruled(real(file) ?? file))])) {
          const opened = lands(resolved)
          if (!opened) continue
          const target = [...new Set([resolved, ...typed(resolved), opened])]
            .map((file) => FSUtil.relativePath(instance.worktree, own(file)))
            .find((file) => known(file) || ruled(path.join(instance.worktree, file)))
          if (target && (known(target) === "file" || ["file", "away"].includes(kind(opened) ?? "")))
            scan.reads.add(target)
        }
      }
    })
    // A name with a wildcard (`*.env`) is asked for as written, not as the folder it starts in.
    const readTarget = Effect.fnUntraced(function* (word: string) {
      const files = /[*?[]/.test(word) ? [] : yield* placed(word, wordPath)
      if (files.length === 0) scan.reads.add(word)
      for (const [index, file] of files.entries())
        if (index === 0 || ["file", "away"].includes(kind(file) ?? ""))
          scan.reads.add(FSUtil.relativePath(instance.worktree, own(file)))
    })
    const input = inputs(root, ps)
    // A directory change anywhere in the command leaves unknown where git diff starts looking for its work tree.
    const moved = scan.enters || list.some((item) => change(item) !== undefined)
    // Whether all that a command of a plain line prints is known to lie in the folder, links followed. A word the scan
    // cannot place counts as not known, and so does an option with a value joined to it or one that may read a whole
    // tree or name a file (by its first letters, as options can be cut short). A value on its own is a word.
    const inside = Effect.fnUntraced(function* (item: (typeof list)[number]) {
      const name = BashArity.always(item.written, ps)?.slice(0, -2).toLowerCase()
      // cmd runs a file of such a name in the current folder before the program, and only `echo` is its own command.
      if (shellKind === "cmd" && name && name !== "echo") return false
      if (!name || BashArity.NAMES_NO_FILE.has(name)) return true
      const args = ps ? item.written.slice(1) : item.command.slice(1).map((arg) => arg.text)
      const words = args.map((arg) => shellWord(arg, cwd, ps, shell))
      const flags = words.filter((word) => word.startsWith("-"))
      const others = words.filter((word) => !word.startsWith("-"))
      const known = (flag: string) => {
        if (ps) return /^-(?![dfrs])\w+$/i.test(flag)
        const reaches = name === "grep" ? /^-(?!-).*[defrR]/ : /^-(?!-).*R/
        return /^-(?!-$|-[defr])[\w:,+ -]*$/.test(flag) && !reaches.test(flag)
      }
      if (!flags.every(known)) return false
      // The first word is the text to look for, unless an option may take it.
      const text =
        name === "grep" ? !flags.some((flag) => flag.startsWith("--")) : name === "select-string" && !flags[0]
      const files = text ? others.slice(1) : others
      if (files.some((word) => /[*?[\](){}~$`,%!]|\.\.|^=/.test(word))) return false
      const found = yield* Effect.forEach([".", ...files], (word) =>
        wordPath(word, cwd, ps, shell, spelledPath).pipe(Effect.map(real)),
      )
      return found.every((file) => file !== undefined && containsPath(file, folder))
    })
    scan.reaches = (yield* Effect.forEach(list, inside)).includes(false)
    // What a command prints names files once another one takes it for its words.
    const handing = list.some((item) => !!item.cmd && ["xargs", "parallel"].includes(path.basename(item.cmd)))
    // What each command prints for an xargs behind it, as far as the line tells.
    const output =
      shellKind === "bash" && programsOf.some((programs) => programs.some((program) => program.name === "xargs"))
        ? list.map((item) => {
            const texts = handedOn(`$(${item.node.text})`)
            return texts.length < MOST_WORDS ? texts.filter((text) => text && !/^\$\(|\0/.test(text)) : [UNKNOWN]
          })
        : []
    // Those before it in its row, but for what only a `$( )` there reads.
    const printedFor = (position: number) => {
      const pipe = pipeline(list[position].node)
      if (!pipe) return []
      const aside = pipe.descendantsOfType("command_substitution")
      return output.slice(0, position).flatMap((texts, index) => {
        const node = list[index].node
        const inside = aside.some((part) => part && part.startIndex < node.startIndex && node.endIndex < part.endIndex)
        return node.startIndex < pipe.startIndex || inside ? [] : texts
      })
    }
    const fed = { words: 0 }
    const settledWords = list.flatMap((item, index) =>
      starts[index] && !change(item)
        ? item.node.namedChildren.filter(
            (word) => word?.type === "word" && /^[\w.@%+-]+(?:\/[\w.@%+-]+)+$/.test(word.text),
          )
        : [],
    )
    const mentioned = outside({
      line: root.text,
      // `make -C a -f -` and `make -C a --eval ...`.
      within: programsOf.some((programs) =>
        programs.some(
          (program) =>
            /^g?make$/.test(program.name) && program.rest.some((word) => /^(?:-\w*C|--directory(?:=|$))/.test(word)),
        ),
      ),
      loose: settledWords.reduce(
        (text, word) =>
          word
            ? text.slice(0, word.startIndex - root.startIndex) +
              " ".repeat(word.text.length) +
              text.slice(word.endIndex - root.startIndex)
            : text,
        root.text,
      ),
      words: list.flatMap((item, position) => {
        const programs = programsOf[position]
        const known = quiet.get(item.node.id)
        const whole = programs.some((program) => THROUGH.has(program.name)) && !known?.shallow
        const says = programs.some((program) => program.says)
        const text = renamed ? undefined : searched(item.tokens)
        const opens = !!item.cmd && FILES.has(item.cmd)
        const links = programs.some((program) => program.links)
        const program = item.cmd && path.basename(item.cmd)
        // `sed -es/a/b/ file` has its text in the option, so its first word is a file.
        const attached =
          !!program &&
          !/^[jy]q$/.test(program) &&
          item.tokens.some((word) => /^["']?(?:-\w*[ef].|--(?:expression|file|source)=)/.test(word))
        const first = attached ? -1 : item.tokens.findIndex((word, index) => index > 0 && !/^["']?-/.test(word))
        const lists = programs.some((program) => HERE.has(program.name) || HERE_DEEP.has(program.name))
        const windows = programs.some((program) => ["findstr", "robocopy", "tree", "xcopy"].includes(program.name))
        const at = {
          from: starts[position],
          through: whole || says,
          opens,
          links,
          lists,
          windows,
          moves: change(item) !== undefined,
        }
        const words = CloudCli.filled(item.tokens).flatMap((word, index) => {
          if (index === 0 || index === text) return []
          const script =
            !!program &&
            ((TEXTS.has(program) && !handing) ||
              (SCRIPTS.has(program) && (index === first || /^(?:-\w*e|--expression)$/.test(item.tokens[index - 1]))))
          return known?.puts.length && index === item.tokens.length - 1
            ? [
                { ...at, through: false, text: word, script },
                ...known.puts.map((name) => ({ ...at, text: `~/${name}`, script })),
              ]
            : [{ ...at, text: word, script }]
        })
        const named = words.filter((word) => !word.text.startsWith("-")).length - (text === undefined ? 1 : 0)
        // Without a folder such a program goes through the one the line is in. The word after an option may be its value.
        const goes = ({ name, rest, sought, says }: (typeof programs)[number]) => {
          const paths = (
            name === "find" ? rest.filter((word) => !/^-(?:[HLP]|O\d)$/.test(word)).slice(0, 1) : rest
          ).filter(
            (word, index, all) =>
              !/^(?:-|\/\w(?:[/:]|$))/.test(word) &&
              index + 1 !== sought &&
              !HERE_VALUED.get(name)?.test(all[index - 1]),
          ).length
          if (paths >= (sought === undefined && TEXT_FIRST.has(name) ? 2 : 1)) return false
          return HERE_DEEP.has(name)
            ? says
            : HERE.has(name) && !(["ack", "ag", "rg"].includes(name) && input.fed(item.node))
        }
        const all =
          (links && named < 1) || programs.some(goes) ? [...words, { ...at, text: ".", script: false }] : words
        const beside = programs.flatMap((program, index) => {
          const after = programs.slice(index + 1)
          return besides(program, after, after.some(goes), liesFrom(at.from))
        })
        // What xargs gives its command, by itself or where a word names it.
        const printed = programs.some((program) => program.name === "xargs") ? printedFor(position) : []
        const slots = printed.length ? CloudCli.filled(item.tokens).flatMap(wordsIn) : []
        const open = slots.filter((word) => word.includes("{}"))
        fed.words += printed.length * Math.max(1, open.length)
        const passed =
          fed.words > 2_000
            ? [UNKNOWN]
            : open.length
              ? printed.flatMap((text) => open.map((word) => word.replaceAll("{}", () => text)))
              : printed
        // The folder `env -C` names is read from where the line is, and the rest from there.
        const folders = entered[position]
        const own = new Set(folders.map((text) => all.findIndex((word) => word.text.endsWith(text))))
        const rest = all.filter((_, index) => !own.has(index))
        return [
          ...all,
          ...[
            ...sent[position],
            ...(told[position] ?? []),
            ...rounds.flatMap(({ loop, found }) => (loop.startIndex <= item.node.startIndex ? found : [])),
          ].flatMap((from) => rest.map((word) => ({ ...word, from }))),
          ...folders.map((text) => ({ ...at, text, opens: true, script: false })),
          ...beside.map((word) => ({ ...at, ...word, script: false, beside: true })),
          ...passed.map((text) => ({ ...at, text, opens: opens || text === UNKNOWN, script: false })),
        ]
      }),
      places: [...places.all],
      lost: places.unknown || left.steps < 0,
      instance,
      folder,
      win,
      drives,
      links: [...earlier.links, ...links],
      complete: handedOn,
      read: (text) => shellWord(text, cwd, ps, shell),
      path: (text, from, moves) => (moves ? namedPath : reachedPath)(text, from, shell),
      lookup,
      entries,
    })
    scan.names = both(mentioned, onlyNamed(others))

    // Where the last command stands that takes names of files from a file, or may put them in one for others.
    const listing = list.findLast((item) =>
      [item.tokens, ...CloudCli.started(item.written, true)].some((run) => ShellQuiet.lists(run.map(bashWord))),
    )?.node.startIndex

    for (const item of list) {
      const tokens = item.tokens
      const args = item.command.slice(1).map((arg) => arg.text)
      const cmd = item.cmd
      // `git diff` prints any two files once one of them lies outside the work tree (`git diff /dev/null ~/.ssh/id_rsa`),
      // --no-index or not, so its arguments are paths as much as cat's. A revision resolves inside the workspace.
      const diff = cmd === "git" && tokens[1] === "diff"
      const paths: (string | undefined)[] = []

      if (cmd && (FILES.has(cmd) || diff || (shellKind === "cmd" && CMD_FILES.has(cmd)))) {
        for (const arg of pathArgs(diff ? item.command.slice(1) : item.command, ps, shellKind === "cmd")) {
          const resolved = yield* argPath(arg, cwd, ps, shell, spelledPath)
          yield* Effect.logInfo("resolved path", { arg, resolved })
          paths.push(resolved)
          if (!CWD.has(cmd)) for (const folder of yield* spread(arg, item.node)) opens(folder, folder, scan.spread)
          // Where a change of folder leads is known from above.
          for (const file of CWD.has(cmd) ? [] : yield* placed(arg, argPath, item.node))
            opens(file, kind(file) === "folder" ? file : path.dirname(file))
        }
      }

      const started = CloudCli.started(item.written, shellKind === "bash")
      // A file named as such a word would run in its place, so that one is asked for as a command too.
      if (tokens.length && (item.joined || !cmd || !CWD.has(cmd))) {
        scan.patterns.add(shown(source(item.node)))
        // `A=1 git push` runs `git push`.
        const start = item.node.childForFieldName("name")?.startIndex ?? item.node.startIndex
        const set = root.text.slice(item.node.startIndex - root.startIndex, start - root.startIndex)
        if (shellKind === "bash" && /^\w+\+?=/.test(set)) scan.patterns.add(source(item.node).replace(set, () => ""))
        const always = input.joined ? undefined : BashArity.always(item.written, ps)
        if (always) scan.always.add(always)
        else asWritten(scan, shown(source(item.node)))
        // `timeout 60 git push` runs `git push`.
        for (const run of started) {
          scan.patterns.add(run.join(" "))
          asWritten(scan, run.join(" "))
        }
      }
      // Outside a git work tree, or once one of its paths lies outside the work tree, `git diff a b` is
      // `git diff --no-index a b` and prints both whole files, directories included, so it answers to the rules
      // written for --no-index, such as the read-only specialists' deny. A path inside the project is not enough: a
      // nested repository or submodule ends the work tree at its own root, and a .git directory has none.
      // Without a path (`git diff`, `git diff --stat`) git only shows the work tree's own changes.
      if (
        diff &&
        !tokens.includes("--no-index") &&
        (instance.project.vcs !== "git" ||
          ((paths.length > 0 || tokens.includes("--")) &&
            (moved || [cwd, ...paths].some((file) => file && away(file)) || !(yield* inWorkTree(paths, cwd)))))
      )
        scan.patterns.add(["git", "diff", "--no-index", ...item.written.slice(2)].join(" "))

      // Neither the text a search looks for nor a line for a shell, which is read on its own, names a file.
      const timed = tokens[0] === "time" ? 1 : 0
      const sought =
        steered || item.node.children.some((node) => node && !isWord(node))
          ? undefined
          : searched(item.command.slice(timed).map((arg) => arg.text))
      const search = sought === undefined ? undefined : sought + timed
      const spared = item.command.some((arg) => /^(?:-[A-Za-z]*v[A-Za-z]*|--invert-match)$/.test(bashWord(arg.text)))
      if (search !== undefined && !spared && handsOn(item.node, outlet === "names", handedTo))
        yield* Effect.forEach(new Set(choices(bashWord(item.command[search].text))), (text) =>
          askedWord(text, item.node),
        )
      const codes = (started.length ? started : [tokens]).filter((run) =>
        RUNS_CODE.test(shellWord(run[0] ?? "", cwd, ps, shell)),
      )
      // Windows PowerShell hands on a double quote only behind a backslash.
      const code = (word: string) => (ps ? psCode(word).replaceAll('\\"', '"') : bashWord(word))
      yield* Effect.forEach(
        new Set([
          ...codes.flatMap((run) => coded(run.map(code))),
          ...(codes.length > 0 ? quotedLines(codeInput(item.node, ps)) : []),
        ]),
        // To cmd a single quote is a letter.
        (text) => askedWord(shellKind === "cmd" ? text : `'${text}'`, item.node),
      )
      const said = [
        ...(shellKind === "bash" ? leftOut(tokens.map(bashWord)) : []),
        ...(steered ? [] : spoken(item.node, tokens, root, handedTo, listing)),
        search,
      ]
      const texts = new Set([
        ...(yield* Effect.filter(
          said.flatMap((index) =>
            index === undefined || (repeats && index === item.command.length - 1) ? [] : [index],
          ),
          (index) => foreign(item.command[index].text, item.node).pipe(Effect.map((there) => !there)),
        )),
        ...(quiet.get(item.node.id)?.texts ?? []),
        handed(item.node, cwd, ps, shell, settings, input.behind)?.word,
      ])
      // The stars of an editor's text (`sed 's/.*env.*//'`) are no wildcard.
      const script = SCRIPTS.has(path.basename(cmd ?? ""))
        ? item.command.findIndex((arg, index) => index > 0 && !arg.text.startsWith("-"))
        : -1
      // A program takes `HEAD:.env` and `host:.env` for the file behind the colon, where the commands of PowerShell and cmd
      // see a stream of another one.
      const parted = win && !!cmd && !(ps ? FILES : CMD_FILES).has(cmd) && !BashArity.NAMES_NO_FILE.has(cmd)
      const message = messages(tokens)
      for (const [index, arg] of item.command.entries()) {
        if (index === 0 || texts.has(index)) continue
        if (index !== script || !/[*?[]/.test(arg.text) || bare(arg.text) !== "")
          yield* askedRead(arg.text, item.node, arg.open)
        else
          yield* Effect.forEach(
            bashWord(arg.text)
              .split(/[\s;{}]+/)
              .filter((text) => text && !/[*?[]/.test(text)),
            (text) => askedRead(text, item.node),
          )
        const behind =
          parted && !message.includes(index) ? BEHIND.exec(shellWord(arg.text, cwd, ps, shell))?.[1] : undefined
        if (behind) yield* askedWord(behind, item.node)
      }

      // A file a command writes by name asks what the edit tool asks, as a redirect's does, so the edit rules and the
      // prompt guard see it, under PowerShell and cmd as under bash. A copy into a folder writes each source's name
      // inside it.
      for (const behind of shellKind === "bash" && started.length ? started : [undefined]) {
        const run = behind?.[0] ?? cmd
        const program = run && (win ? path.win32.basename(run) : path.basename(run)).replace(/\.exe$/i, "")
        // Unix programs read what cmd passes them themselves (see `list`), so of their two readings only that one counts.
        const unix = shellKind === "cmd" && program && !CMD_FILES.has(program)
        const operands = unix
          ? unixWords(
              parts(item.node)
                .slice(1)
                .map((arg) => arg.text)
                .join(" "),
            )
          : (behind ?? tokens).slice(1)
        if (program) {
          const found = ps
            ? psWrites(program, psArguments(item.node))
            : shellKind === "cmd" && !unix
              ? cmdWrites(program, args)
              : writes(program, operands)
          for (const write of found) {
            // `tee >(cat) x` writes to another command there.
            if (/^[<>]\(/.test(write.target)) continue
            const targets = yield* placed(write.target, targetPath, item.node)
            for (const folder of yield* spread(write.target, item.node)) opens(folder, folder, scan.spread)
            if (targets.length === 0) scan.writes.add(write.target)
            for (const target of targets) {
              const into =
                write.sources.length > 0 &&
                (write.folder ||
                  (win ? /[\\/]$/ : /\/$/).test(targetWord(write.target, cwd, ps, shell)) ||
                  kind(target) === "folder")
              const name = (source: string) =>
                win ? path.win32.basename(shellWord(source, cwd, ps, shell)) : path.basename(bashWord(source))
              // A name on another computer may be a folder or not.
              for (const file of [
                ...(into ? [] : [target]),
                ...(into || away(target) ? write.sources.map((source) => path.join(target, name(source))) : []),
              ]) {
                scan.written.add(own(file))
                for (const name of editNames(file)) scan.writes.add(name)
                opens(file)
              }
            }
          }
        }

        if (program) {
          const mutates = ps
            ? psMutationTargets(program, psArguments(item.node))
            : shellKind === "cmd" && !unix
              ? cmdMutationTargets(program, args)
              : mutationTargets(program, operands)
          for (const target of mutates) {
            for (const file of yield* placed(target, targetPath, item.node)) {
              scan.mutates.add(file)
              scan.recursive.add(file)
            }
          }
        }
      }
      const leading = item.node.children
        .filter((node): node is Node => node?.type === "variable_assignment")
        .map((node) => shellWord(node.text, cwd, ps, shell))
      // A program that PowerShell starts gets a list as one word (`taskset -c 0,1 vercel`), a function each name of it.
      for (const way of item.written.length < tokens.length ? [item.written, tokens] : [tokens]) {
        const words = [...leading, ...way.map((word) => shellWord(word, cwd, ps, shell))]
        if (cmd && /^git(?:\.exe)?$/i.test(win ? path.win32.basename(cmd) : path.basename(cmd)))
          scan.gitReads.push({
            cwd,
            args: way.map((word) => shellWord(word, cwd, ps, shell)),
            env: Object.fromEntries(
              leading.flatMap((word) => {
                const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(word)
                return match ? [[match[1], match[2]]] : []
              }),
            ),
          })
        const variables = {
          GIT_DIR: process.env.GIT_DIR,
          GIT_WORK_TREE: process.env.GIT_WORK_TREE,
          GIT_INDEX_FILE: process.env.GIT_INDEX_FILE,
        }
        const trees = [
          ...new Set([instance.project.vcs === "git" ? instance.worktree : instance.directory, ...TaskClaims.trees()]),
        ]
        const options: GitMutation.Options = {
          cwd,
          env: variables,
          trees,
          canonicalize: (file) => (away(file) ? file.toLowerCase() : FileLock.key(file)),
          gitDirectories: TaskClaims.gitDirectories(),
        }
        const classified = GitMutation.classify(words, options)
        if (classified) {
          let mutation = classified
          // Git would look for its settings on the other computer, so there the alias stays one that may do anything.
          const remote =
            [cwd, classified.directory, classified.gitDirectory].some((file) => file && away(file)) ||
            (process.platform === "win32" && [...classified.gitArgs, ...leading].some((word) => /[\\/]{2}/.test(word)))
          if (classified.alias && !remote) {
            const env = Object.fromEntries(
              leading.flatMap((word) => {
                const match = /^(GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE)=(.*)$/s.exec(word)
                return match ? [[match[1], match[2]]] : []
              }),
            )
            const alias = yield* spawner
              .string(
                ChildProcess.make(
                  "git",
                  [...classified.gitArgs, "-c", "core.fsmonitor=false", "config", "--get", `alias.${classified.alias}`],
                  { cwd, env, extendEnv: true, stdin: "ignore", stderr: "ignore" },
                ),
              )
              .pipe(Effect.catch(() => Effect.succeed("")))
            mutation =
              GitMutation.classify(words, { ...options, aliases: { [classified.alias]: alias.trim() || undefined } }) ??
              classified
          }
          scan.git.push(mutation)
          mutation.paths.forEach((file) => scan.mutates.add(file))
        }

        for (const cloud of yield* cloudRequests(way, 0)) {
          const text = source(item.node)
          scan.cloud.set(
            [cloud.provider.toLowerCase(), path.basename(cwd), cloud.environment, `shell ${cloud.action}`].join("/"),
            { ...cloud, command: text.length > 200 ? `${text.slice(0, 200)}…` : text },
          )
        }
      }
    }

    // `while read line; do ...; done < .env`. PowerShell refuses to parse `<`, so its file is never opened.
    if (ps || !win) yield* Effect.forEach(new Set(ps ? strings(root) : values(root)), (text) => askedRead(text))
    for (const source of inputRedirects(root, ps))
      yield* ps ? askedRead(source) : redirectRead(marked(source, shellKind, settings).replaceAll(EXPANDED, ""))
    // `$(<file)` prints a file without running a command, so it is checked like one, approved only as written.
    if (!ps) {
      for (const node of root.descendantsOfType("command_substitution")) {
        if (!node || node.descendantsOfType("command").length > 0) continue
        if (node.descendantsOfType("file_redirect").length === 0) continue
        scan.patterns.add(node.text)
      }
    }

    // A .NET method call runs code without being a command (`[IO.File]::ReadAllText('.env')`), so without this a
    // statement made only of calls would run with no permission asked at all. Each chain of calls is checked like
    // a bash statement: approved only as written, and asking under read for a file it names as one does.
    if (ps) {
      for (const node of root.descendantsOfType("invokation_expression")) {
        if (!node || node.parent?.type === "invokation_expression") continue
        scan.patterns.add(node.text)
        asWritten(scan, node.text)
        for (const text of node.descendantsOfType("string_literal")) if (text) yield* askedRead(text.text)
      }

      // A PowerShell statement need not run a command to act: `${C:\x}` reads a file and `$env:A = 1` changes what a
      // later command does. So a statement without a command, as well as every assignment and function definition,
      // is checked like bash's are, approved only as written. One nested in another is part of that one's text.
      const exact = [
        ...root
          .descendantsOfType("statement_list")
          .flatMap((list) => list?.namedChildren ?? [])
          .filter((node): node is Node => node !== null && node.type !== "comment" && node.type !== "empty_statement")
          .filter((node) => node.descendantsOfType("command").length === 0),
        ...root
          .descendantsOfType(["assignment_expression", "function_statement"])
          .filter((node): node is Node => Boolean(node)),
      ]
      // A command the grammar cannot parse (`Get-Content $dir/.en?`) may do anything the scan did not see. It parses no
      // blank line either (a terminal opened with no command), and that runs nothing.
      if (root.hasError && root.text.trim()) unread(scan, root.text)
      const ids = new Set(exact.map((node) => node.id))
      for (const node of exact) {
        let outer = node.parent
        while (outer && !ids.has(outer.id)) outer = outer.parent
        if (outer) continue
        scan.patterns.add(node.text.trim())
        asWritten(scan, node.text.trim())
      }

      // A provider variable is a file read or write without a command (`$k = ${C:\Users\me\.ssh\id_rsa}`,
      // `${C:\Users\me\.bashrc} = 'evil'`), so it asks what the read and edit tools ask for that file, outside
      // the project too. An item of another provider (`${function:git} = { ... }`) is asked for as written.
      for (const node of root.descendantsOfType("variable")) {
        const item = node && providerItem(node.text)
        if (!node || !item) continue
        const use = variableUse(node)
        const resolved = item.file ? yield* spelledPath(item.file, cwd, shell) : undefined
        if (use.read) scan.reads.add(resolved ? FSUtil.relativePath(instance.worktree, own(resolved)) : item.name)
        // The provider globs the path and reads a stream by its file's name, so `${C:\proj\.en?}` and
        // `${C:\proj\.env::$DATA}` read `.env` the way `Get-Content .en?` does.
        if (use.read && item.file) yield* askedRead(item.file)
        if (use.write) {
          for (const name of resolved ? editNames(resolved) : [item.name]) scan.writes.add(name)
          if (resolved) scan.written.add(own(resolved))
        }
        if (resolved) opens(resolved)
        // A drive the scan cannot place (`${Temp:\x}`) is outside the project as far as it knows.
        if (item.folder) scan.dirs.add(path.win32.dirname(item.name))
      }

      // `switch -File .env { ... }` reads the file line by line.
      for (const node of root.descendantsOfType("switch_filename")) {
        if (!node) continue
        yield* askedRead(node.text)
        const resolved = yield* argPath(node.text, cwd, ps, shell, spelledPath)
        if (resolved) opens(resolved)
      }
    }

    // A target that cannot be resolved (`> "$OUT"`) is asked for as written, so a rule that denies edits denies it.
    for (const target of redirects(root, ps, Shell.name(shell) === "zsh")) {
      const files = yield* placed(target.text, targetPath, target.node)
      for (const folder of yield* spread(target.text)) opens(folder, folder, scan.spread)
      if (files.length === 0) scan.writes.add(target.text)
      for (const file of files) {
        scan.written.add(own(file))
        for (const name of editNames(file)) scan.writes.add(name)
        opens(file)
      }
    }

    // PowerShell's grammar has none of these node types. "Always" approves
    // only the exact statement, since a changed environment or a redefined
    // name alters what an already-allowed command does.
    if (!ps) {
      for (const node of statements(root)) scan.patterns.add(source(node))
      // bash works out the names and numbers of a test and of `((...))`, which can set a variable or run a command.
      for (const node of root.descendantsOfType(["test_command", "c_style_for_statement"])) {
        if (!node) continue
        const words = node.text.replace(/^\[{1,2} (?:! )?(.*) \]{1,2}$/, "test $1")
        if (!plain(words) || / -(?:[vR]|eq|ne|[gl][et]) /.test(words)) scan.patterns.add(node.text)
      }
      if (scan.patterns.size === 0 && root.descendantsOfType(["arithmetic_expansion", "expansion"]).some(Boolean))
        scan.patterns.add(root.text.trim())
    }

    // bash and zsh: a command the grammar cannot parse, or one that hides a command substitution from it, may run
    // anything the scan did not see. A statement made only of redirects runs a program too (zsh's READNULLCMD).
    if (!ps && shellKind !== "cmd") {
      if (
        root.hasError ||
        hiddenSubstitution(root, Shell.name(shell) === "zsh") ||
        readsOtherwise(root, Shell.name(shell))
      )
        unread(scan, root.text)
      for (const node of root.descendantsOfType("redirected_statement")) {
        if (!node) continue
        if (node.namedChildren.every((child) => child?.type === "file_redirect" || child?.type === "heredoc_redirect"))
          unread(scan, node.text)
      }
    }

    // cmd is read with the bash grammar, which does not know cmd's syntax: in `for /f %a in (.env) do echo %a`, which
    // reads .env line by line, bash sees `.env` as a command in a subshell. So any cmd word may name such a file,
    // and a command the grammar cannot parse is approved only as written.
    if (shellKind === "cmd") {
      for (const node of root.descendantsOfType(["word", "string", "raw_string", "concatenation"])) {
        if (node) yield* askedRead(node.text)
      }
      // Nor does cmd know bash's loops and groups: it takes `while`, `case`, `{` or `!` for the name of a program.
      if (root.hasError || root.descendantsOfType(BASH_ONLY).length > 0) unread(scan, root.text)
    }

    // What a command does with input that is not part of its text is known only for those that print whatever they get.
    // With any other, nothing of the line is saved. bash's `coproc` takes its input from the rest of the line.
    scan.leaves = { folders: [...places.left], last: places.end, lost: places.untold, made: places.made }
    const kept = numbered(named(calls.filter((call) => call.stay)), shifts)
    scan.earlier = passedOn(earlier, new Map([...assigns, ...kept]), links, !meant)
    scan.from = (node) => stands(node).pipe(Effect.map((folder) => (folder ? [folder] : [...places.all])))
    scan.given = (node) => {
      const position = list.findIndex((item) => item.node.id === node.id)
      const words = position === -1 || !forRules ? [] : CloudCli.given(CloudCli.filled(list[position].tokens))
      const programs = programsOf[position]
      if (!forRules || !programs) return { words: [] }
      // The names xargs is given, or what find finds.
      const found = programs.some((program) => program.name === "xargs")
        ? [LISTED, ...printedFor(position)]
        : programs
            .filter((program) => program.name === "find" && program.exec !== -1)
            .flatMap((find) =>
              searches(find, liesFrom(starts[position])).flatMap((search) => {
                const at = find.dir ? "." : search.start
                const own = find.dir ? `./${path.basename(search.start)}` : search.start
                return [...(search.depth === 0 ? [own] : []), `${at}/${BELOW}`]
              }),
            )
      const plain = (text: string) => `'${text.replaceAll("'", "'\\''")}'`
      return {
        words: words.map((word) =>
          (word.includes("{}") && found.length ? found.map((name) => word.replaceAll("{}", () => name)) : [word])
            .flatMap((text) => completions(text, forRules))
            .map((text) => plain(home(bashWord(text)))),
        ),
        more: found[0] === LISTED && !words.some((word) => word.includes("{}")) ? found.map(plain) : [],
        found,
      }
    }
    scan.sent = (node) => ran[list.findIndex((item) => item.node.id === node.id)] ?? []
    const open = (item: (typeof list)[number]) => item.cmd === "coproc" || input.fed(item.node)
    if (!list.some((item) => open(item) && !BashArity.always(item.written, ps))) return scan
    scan.always.clear()
    return { ...scan, fed: true }
  })

  // What a line does, with each line it hands to a shell as text read as one of its own, from every folder it may be in.
  const read = Effect.fn("ShellTool.read")(function* (
    root: Node,
    cwd: string,
    ps: boolean,
    shell: string,
    instance: ScanPlace,
    changed = false,
    earlier = NOTHING,
    // How many lines may still be read, so that lines in one another come to an end, how many times 200 letters of them in
    // the folders they are sent to, and how many steps are followed for the folders they may be in by what is handed on and
    // by what a loop does again.
    left = { lines: 100, sent: 100, steps: 1_000, rounds: 10_000 },
    given?: Given,
    outlet: Outlet = "screen",
  ): Effect.fn.Return<Scan, Effect.Error<ReturnType<typeof collect>>> {
    const scan = yield* collect(root, cwd, ps, shell, instance, left, changed, earlier, given, outlet)
    const kind = ShellID.toKind(Shell.name(shell))
    const settings = kind === "bash" ? settled(root) : new Map<string, string>()
    const input = inputs(root, ps)
    const handedTo = outlet === "command" || outlet === "names"
    const reads = (folders: readonly string[], lost: boolean) => {
      if (scan.leaves)
        scan.leaves = {
          ...scan.leaves,
          reads: [...new Set([...(scan.leaves.reads ?? []), ...folders])],
          lost: scan.leaves.lost || lost,
        }
    }
    for (const node of commands(root)) {
      const line = handed(node, cwd, ps, shell, settings, input.behind)
      const starts = scan.from ? yield* scan.from(node) : [cwd]
      // A rule holds what the line names in the folder it is sent to, and the rest is asked as from where it is handed on.
      const named = scan.sent?.(node) ?? []
      if (!line) {
        const words = parts(node).map((item) => shellWord(item.text, cwd, ps, shell))
        const runs = CloudCli.started(words, true)
        const quiet = (runs.length > 0 ? runs : [words]).every(
          (run) =>
            QUIET.has(path.basename(run[0] ?? "true")) ||
            shows(run) ||
            // Lines of a file, by their numbers.
            /^sed -n (?:(?:\d+|\$)(?:,(?:\d+|\$))?)?p(?: |$)/.test(run.join(" ")),
        )
        if (kind === "bash" && !quiet) reads([...starts, ...named], false)
        continue
      }
      scan.reaches = true
      left.lines -= starts.length
      left.sent -= named.length * Math.ceil(line.text.length / 200)
      const sent = left.sent < 0 ? [] : named
      if (sent.length < named.length) scan.names = both(scan.names, Effect.succeed({ names: [], unknown: true }))
      if (line.open || left.lines < 0) unread(scan, source(node))
      if (!line.text.trim() || left.lines < 0) continue
      const words = line.stays ? given : scan.given?.(node)
      for (const [index, folder] of [...starts, ...sent].entries()) {
        const inner = yield* Effect.scoped(
          Effect.acquireRelease(parse(line.text, Shell.ps(line.shell), Shell.name(line.shell) === "cmd"), (tree) =>
            Effect.sync(() => tree.delete()),
          ).pipe(
            Effect.flatMap((tree) =>
              read(
                tree.rootNode,
                folder,
                Shell.ps(line.shell),
                line.shell,
                instance,
                changed || renames(root),
                scan.earlier,
                left,
                words,
                handsOn(node, outlet === "names", handedTo)
                  ? "names"
                  : handsOn(node, true, handedTo)
                    ? "command"
                    : "screen",
              ),
            ),
          ),
        )
        if (index >= starts.length || sent.length === 0) scan.names = both(scan.names, inner.names)
        for (const key of ["writes", "reads"] as const) for (const item of inner[key]) scan[key].add(item)
        if (inner.leaves?.reads) reads(inner.leaves.reads, inner.leaves.lost)
        scan.earlier = inner.earlier
        if (index >= starts.length) continue
        does(scan, inner)
        if (line.stays) leads(scan, inner, folder)
      }
    }
    return scan
  })

  return { resolvePath, read }
})

/**
 * What a line does, for core's bash tool (shell/command-scan.ts): the scan the shell tool itself asks by. `unread`: the
 * scan could not read all of the line.
 */
export const ShellScan = Effect.gen(function* () {
  const lines = yield* scanner
  return Effect.fn("ShellScan.read")(function* (input: {
    readonly command: string
    readonly cwd: string
    readonly shell: string
    readonly instance: ScanPlace
  }) {
    const ps = Shell.ps(input.shell)
    const scan = yield* Effect.scoped(
      Effect.acquireRelease(parse(input.command, ps, Shell.name(input.shell) === "cmd"), (tree) =>
        Effect.sync(() => tree.delete()),
      ).pipe(
        Effect.flatMap((tree) =>
          lines.read(
            tree.rootNode,
            input.cwd,
            ps,
            input.shell,
            input.instance,
            false,
            undefined,
            undefined,
            undefined,
            "line",
          ),
        ),
      ),
    )
    return { ...scan, unread: [...scan.patterns].some((pattern) => pattern.startsWith(UNREAD)) }
  })
})

/**
 * The shell tool's permission scan, asks and admission, for a command line another tool hands to a shell (the terminal
 * tool's submitted lines).
 */
export const ShellPermission = Effect.gen(function* () {
  const lines = yield* scanner
  const computer = yield* ComputerSession.Service
  const sessions = yield* Session.Service

  // The command's conversation ancestry, read once per command: its root, whose history and computer the gate checks,
  // and whether it or a session above it carries the unattended shell mark (UnattendedShell.marked over the same
  // reads). A session that is not stored is judged by the tool context's parent. A failed read is refused with
  // UnattendedShell.LINEAGE, never taken as unmarked.
  const lineage = Effect.fn("ShellPermission.lineage")(function* (ctx: Tool.Context) {
    const unreadable = () => Effect.die(new Error(UnattendedShell.LINEAGE))
    const session = yield* sessions.get(ctx.sessionID).pipe(
      Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)),
      Effect.catchDefect(unreadable),
    )
    let rootID = ctx.sessionID
    let parentID = session ? session.parentID : ctx.parentID
    let unattended = UnattendedShell.carries(session)
    const seen = new Set([rootID])
    while (parentID) {
      if (seen.has(parentID) || seen.size >= 64)
        return yield* Effect.die(new Error("The shell's conversation ancestry could not be verified."))
      seen.add(parentID)
      const parent = yield* sessions.get(parentID).pipe(Effect.catchDefect(unreadable), Effect.orDie)
      unattended ||= UnattendedShell.carries(parent)
      rootID = parent.id
      parentID = parent.parentID
    }
    return { rootID, unattended }
  })

  return {
    resolvePath: lines.resolvePath,
    lineage,
    ask: Effect.fn("ShellPermission.ask")(function* (
      ctx: Tool.Context,
      input: {
        readonly command: string
        readonly cwd: string
        readonly shell: string
        // Vector could not tell exactly what runs: ask for the line only as written, behind the unread prefix. With
        // Vector Local on it also asks as a network command, since what runs may be any program.
        readonly unread?: boolean
        // The shell may have filled the line from its history, its kill ring or a completion, so it may run any command,
        // a cloud CLI among them: it also asks under PermissionPolicy.CLOUD_UNREAD, every time.
        readonly recalled?: boolean
        // An earlier line may have changed the shell that reads this one (Scan.lasting): every "always" was for the
        // shell as it started.
        readonly changed?: boolean
        // To the shell that reads the line a `#` starts no comment, unless it is set to know them: an interactive zsh.
        // The line counts by both readings.
        readonly uncommented?: boolean
        // Where the shell that reads the line may be by now, if not in `cwd`: what the line names there counts for the
        // rules that hold a folder.
        readonly standing?: Standing
        // What the lines before it in the same shell leave for it (Scan.earlier).
        readonly earlier?: Earlier
        // The caller's own ask, made after every refusal (the guest guards above and the ownership check) and before
        // the shell's asks, so a refused line asks nothing: the terminal's ask to run outside the shell sandbox.
        readonly first?: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">
        // The line is all that its shell reads (Outlet).
        readonly alone?: boolean
        // The ancestry the caller already read with lineage for this command, so it is not read again.
        readonly lineage?: { readonly rootID: Tool.Context["sessionID"] }
      },
    ) {
      const instance = yield* InstanceState.context
      const ps = Shell.ps(input.shell)
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const kind = ShellID.toKind(Shell.name(input.shell))
          const tree = yield* Effect.acquireRelease(parse(input.command, ps, kind === "cmd"), (tree) =>
            Effect.sync(() => tree.delete()),
          )
          const rootID = (input.lineage ?? (yield* lineage(ctx))).rootID
          const history = () =>
            rootID === ctx.sessionID
              ? ctx.history
                ? ctx.history()
                : Effect.succeed(ctx.messages)
              : sessions.messages({ sessionID: rootID }).pipe(Effect.orDie)
          const readings = [
            tree.rootNode,
            ...(input.uncommented ? yield* uncommented(input.command, tree.rootNode) : []),
          ]
          const said = readings.flatMap((root) =>
            commands(root).map((node) => parts(node, true).map((item) => item.text)),
          )
          const controlsDesktop =
            ComputerCommand.controls(input.command) || said.some((words) => ComputerCommand.controlsTokens(words))
          const checkComputer = Effect.gen(function* () {
            if (controlsDesktop && (yield* computer.held(rootID)))
              return yield* Effect.die(
                new Error(
                  `Use the computer tool for desktop input and screenshots while ${Hands.NAME} holds the computer.`,
                ),
              )
          })
          yield* checkComputer
          const held = ctx.heldRules ? yield* ctx.heldRules("read") : []
          const place = { ...instance, files: held.flatMap((rule) => (rule.pattern === "*" ? [] : [rule.pattern])) }
          const readIn = Effect.fnUntraced(function* (folder: string, place: ScanPlace) {
            const [scan, ...others] = yield* Effect.forEach(readings, (root) =>
              lines.read(
                root,
                folder,
                ps,
                input.shell,
                place,
                input.changed,
                input.earlier,
                undefined,
                undefined,
                input.alone ? "line" : "screen",
              ),
            )
            for (const other of others) {
              does(scan, other)
              leads(scan, other, folder)
              scan.names = both(scan.names, other.names)
              scan.earlier = passedOn(
                scan.earlier,
                other.earlier.values,
                other.earlier.links,
                scan.earlier.renamed || other.earlier.renamed,
              )
              scan.enters ||= other.enters
              for (const [pattern, request] of other.cloud) scan.cloud.set(pattern, request)
            }
            return scan
          })
          const scan = yield* readIn(input.cwd, place)
          if (!containsPath(input.cwd, instance)) {
            const inside = containsPath(belongings(instance, lookups(instance).lands).own(input.cwd), instance)
            if (inside) scan.names = both(scan.names, onlyNamed(new Set([input.cwd])))
            if (!inside) scan.dirs.add(input.cwd)
          }
          if (input.standing) {
            const { standing } = input
            const reads = yield* Effect.forEach(standing.folders, (folder) =>
              folder === input.cwd ? Effect.succeed(scan) : readIn(folder, instance),
            )
            scan.earlier = {
              ...scan.earlier,
              links: distinct(reads.flatMap((read) => read.earlier.links)),
            }
            const opened = reads.flatMap((read) =>
              read === scan
                ? []
                : [...read.dirs].map((dir) => ({ path: dir, folder: dir, through: false, all: false })),
            )
            const names = reads.map((read) =>
              read === scan
                ? read.names
                : read.names.pipe(
                    Effect.map((found) => ({ ...found, names: found.names.map((name) => ({ ...name, all: false })) })),
                  ),
            )
            scan.names = names.reduce(
              both,
              Effect.succeed({ names: opened, unknown: standing.lost || standing.cut === true }),
            )
            const left = reads.flatMap((read, index) =>
              read.leaves ? [{ ...read.leaves, from: standing.folders[index] }] : [],
            )
            const last = reads[standing.folders.indexOf(standing.last)]?.leaves?.last ?? standing.last
            // The ones that matter most first: where the line leads, then the folders that are there, the ones outside
            // before the others and the ones reached last before those before, then those that this line or an earlier
            // one may make. No change leads to any other. One on another computer counts as there.
            const reached = [
              ...new Set(left.flatMap((item) => [item.last, ...(item.reads ?? []), ...item.folders.toReversed()])),
            ]
            const there = reached.filter((folder) => scan.away(folder) || kindOf(folder) === "folder")
            const made = reached.filter(
              (folder) => standing.folders.includes(folder) || left.some((item) => item.made?.has(folder)),
            )
            const beyond = there.filter((folder) => !containsPath(folder, instance))
            const own = new Set(
              left.flatMap((item) => (standing.inside?.includes(item.from) ? [] : [item.last, ...item.folders])),
            )
            const lost = standing.lost || left.some((item) => item.lost)
            // Read with what the shell still waits to have the rest of.
            const text = standing.open === undefined ? input.command : `${standing.open}\n${input.command}`
            const whole = yield* Effect.scoped(
              Effect.acquireRelease(
                parse(text.slice(0, MOST_OPEN).replace(BEFORE_GROUPS, " "), ps, kind === "cmd"),
                (tree) => Effect.sync(() => tree.delete()),
              ).pipe(Effect.map((tree) => !tree.rootNode.hasError)),
            )
            // A line that only goes to a folder that is there leaves none of those before it in doubt.
            const to = /^\s*(?:cd|chdir|set-location|sl)\s+(?:\/d\s+)?(["']?)([^"'`$*?;&|<>(){}]+?)\1\s*$/i.exec(
              input.command,
            )
            const goes =
              whole &&
              to !== null &&
              (kind !== "cmd" || /\s\/d\s/i.test(to[0])) &&
              path.isAbsolute(to[2]) &&
              !scan.away(to[2]) &&
              kindOf(to[2]) === "folder"
            // The shell itself reads that line, and is there next.
            const alone =
              goes &&
              !input.unread &&
              !standing.busy &&
              !standing.lost &&
              standing.open === undefined &&
              standing.held === undefined &&
              enterable(to[2])
            const folders = alone ? [last] : [...new Set([last, ...beyond, ...there, ...made])]
            const waits =
              lost || left.some((item) => item.folders.length > 1 || item.reads?.some((folder) => folder !== item.from))
                ? readings.map((root) => pauses(root, input.command, kind))
                : []
            scan.leaves = {
              folders: folders.slice(0, MOST_STANDING),
              last,
              // It may have been read by a line that still waits for one.
              lost: lost && !(goes && standing.held === undefined),
              cut: !goes && (standing.cut || folders.length > MOST_STANDING),
              inside: folders.slice(0, MOST_STANDING).filter((folder) => !own.has(folder)),
              open: whole ? undefined : text.slice(0, MOST_OPEN),
              busy:
                standing.busy ||
                input.unread ||
                scan.written.size > 0 ||
                scan.mutates.size > 0 ||
                readings.some(
                  (root) =>
                    root.hasError ||
                    root.descendantsOfType(LOOPS).length > 0 ||
                    commands(root).some((node) => {
                      const words = parts(node).map((part) => part.text)
                      return !STILL.has(words[0]?.toLowerCase() ?? "echo") && !shows(words)
                    }),
                ),
              held: [standing.held, ...waits].find((held) => held === "edits") ?? waits.find(Boolean) ?? standing.held,
            }
          }
          const line = PermissionPolicy.trimmed(input.command)
          // `cd` to the folder the line starts in changes nothing, by any of the names Windows has for it: bash reads
          // `/c/x` as `C:/x` there, and to PowerShell and cmd a `\` parts folders too.
          const [start = "", to = ""] =
            (kind === "bash"
              ? /^cd (\.|(?:[A-Za-z]:)?\/[\w./-]*) *(?:&&|;) */
              : /^cd (\.|(?:[A-Za-z]:)?[\\/][\w.\\/-]*) *(?:&&|;) */
            ).exec(line) ?? []
          const goes =
            kind === "bash"
              ? yield* lines.resolvePath(to, input.cwd, input.shell, instance)
              : lookups(instance).spelled(path.resolve(input.cwd, to))
          const stays = goes === lookups(instance).spelled(path.resolve(input.cwd))
          const words = !scan.enters && plain(stays ? line.slice(start.length) : line, kind)
          // Manual promises a question before every command, so there the person's own settings, too, allow a line that
          // may run one the scan does not see only by a rule written for it. This is about what asks. Whether a saved
          // "always" counts is decided below, the same in every mode.
          const guessed =
            !words && !ps && kind !== "cmd" && readings.some(uncertain) && ctx.manual ? yield* ctx.manual() : false
          // The rules of the read-only agents read the text of a command, so its options have to be written as they run.
          const hidden =
            Agent.readOnly(ctx.agent) &&
            !readings.every((root) =>
              plainOptions(
                root,
                commands(root).map((node) => parts(node, true).map((item) => item.text)),
              ),
            )
          const commented = readings.slice(1).some((root) => root.descendantsOfType("comment").length > 0)
          if (input.unread || guessed || hidden || commented) unread(scan, input.command)
          if (scan.reaches || input.unread || !words) scan.exact = `${input.unread ? UNREAD : ""}${line}`
          // An "always" for the whole line is saved with the text its question shows, so with the folder it runs in.
          const [shown] = PermissionPolicy.asked({
            permission: ShellID.ToolID,
            patterns: [],
            metadata: { command: line, ...described(scan, input.cwd, instance.directory) },
          })
          // A terminal that only opens has no line.
          if (shown && (scan.exact !== undefined || path.relative(instance.directory, input.cwd))) {
            scan.always.clear()
            // The mark of what the scan could not read is the scan's own, so a comment that starts with it is not saved.
            if (!scan.fed && (input.unread || !line.startsWith(UNREAD.trim()))) asWritten(scan, shown)
          }
          if (input.changed) {
            scan.fed = true
            scan.always.clear()
          }
          scan.lasting = scan.enters === true || readings.some((root) => lasting(root, line, kind, input.unread))
          scan.defines = readings.flatMap((root) =>
            defines(root, input.command, kind, input.unread || input.standing?.open !== undefined),
          )
          // A guest family may not start a command in, or name, a private task folder, nor run git against a
          // repository whose history a private task shares. The outside folders the scan resolved count too: a
          // private folder reached through `~`, a wildcard or `..` appears only there, and must be refused before the
          // owner is asked about it. These cover what the scan detects; a program can still reach files the scan
          // never sees, so this is not a filesystem sandbox.
          // What lies on another computer is looked for only once the line is allowed.
          const readable = Effect.fnUntraced(function* (asked: boolean) {
            const now = (file: string) => scan.away(file) === asked
            const files = [
              input.cwd,
              ...scan.dirs,
              ...scan.spread,
              ...[...scan.reads].map((file) => path.resolve(instance.worktree, file)),
            ].filter(now)
            if (ctx.assertReadable && files.length > 0) yield* ctx.assertReadable({ files, recursive: true })
            if (!ctx.assertGitReadable) return
            for (const read of scan.gitReads) {
              const words = [".", ...read.args, ...Object.values(read.env)]
              const away = words.some((word) =>
                scan.away(path.resolve(read.cwd, word.replace(/^(?:-C|--[\w-]+=)/, ""))),
              )
              if (away === asked) yield* ctx.assertGitReadable(read)
            }
          })
          yield* readable(false)
          let confirmed = yield* ask(ctx, scan, {
            ...input,
            afterScreen: history().pipe(Effect.flatMap((messages) => computer.completedThisTurn(rootID, messages))),
          })
          yield* readable(true)
          scan.beforeRun = Effect.gen(function* () {
            yield* checkComputer
            if (!confirmed && (yield* computer.completedThisTurn(rootID, yield* history()))) {
              const answer = yield* ctx.ask({
                permission: ShellID.ToolID,
                patterns: afterScreenPatterns(Array.from(scan.patterns), input.command),
                always: [],
                metadata: {
                  command: input.command,
                  ...described(scan, input.cwd, instance.directory),
                  reason: PermissionPolicy.AFTER_SCREEN_COMMAND_REASON,
                },
              })
              if (answer !== "once")
                return yield* Effect.die(
                  new Error(`This shell command needs a fresh Allow once answer after ${Hands.NAME} was used.`),
                )
              confirmed = true
            }
            yield* checkComputer
          })
          return scan
        }),
      )
    }),
    // Admission, after every ask of the call and right before its lines start or are typed. It is brief and takes the
    // same file locks as edit, write and apply_patch: the ownership check repeats inside them, so another writer that
    // claimed a file while the asks waited is refused here, and only then do the files become this session's changes.
    // One admission for all of a call's lines, so a refused line leaves no claim on a file an earlier line names.
    beforeRun: (scans: readonly Scan[]) =>
      Effect.forEach(scans, (scan) => scan.beforeRun ?? Effect.void, { discard: true }),
    admit: Effect.fn("ShellPermission.admit")(function* (ctx: Tool.Context, scans: readonly Scan[]) {
      yield* Effect.forEach(scans, (scan) => scan.beforeRun ?? Effect.void, { discard: true })
      const files = [...new Set(scans.flatMap((scan) => [...scan.written, ...scan.mutates]))]
      yield* FileLock.withFiles(files)(
        Effect.gen(function* () {
          yield* assertOwnership(ctx, scans)
          for (const file of files) TaskClaims.touch(ctx.sessionID, file)
        }),
      )
    }),
  }
})

export const ShellTool = Tool.define(
  ShellID.ToolID,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const spawner = yield* ChildProcessSpawner
    const trunc = yield* Truncate.Service
    const plugin = yield* Plugin.Service
    const flags = yield* RuntimeFlags.Service
    const permission = yield* ShellPermission
    // Background commands (5.H). A build that leaves them out refuses them.
    const jobs = yield* Effect.serviceOption(ShellJobs.Service)
    const trusted = yield* Sandbox.TrustedBubblewrap
    const defaultTimeoutMs = flags.bashDefaultTimeoutMs ?? 2 * 60 * 1000

    const shellEnv = Effect.fn("ShellTool.shellEnv")(function* (ctx: Tool.Context, cwd: string) {
      const extra = yield* plugin.trigger(
        "shell.env",
        { cwd, sessionID: ctx.sessionID, callID: ctx.callID },
        { env: {} },
      )
      return untrustedChildEnvironment(process.env, extra.env)
    })

    // The sessions already told, on their first command in a sandbox Vector Local requires, what the sandbox limits.
    const told = new Set<string>()

    const run = Effect.fn("ShellTool.run")(function* (
      input: {
        shell: string
        command: string
        cwd: string
        env: NodeJS.ProcessEnv
        timeout: number
        workspaceRoot: string
        unattended: boolean
        /** The command as it is started, where that has more to it than the one asked for and shown. */
        runs?: string
        /** A planning step's, which only reads (Sandbox). */
        reads?: boolean
      },
      ctx: Tool.Context,
      beforeSpawn: Effect.Effect<void>,
    ) {
      const limits = shellBudget(yield* config.get(), yield* trunc.limits())
      const keep = limits.maxBytes * 2
      // The start of the output, kept for the head of a long result; the ring buffer below keeps only the end.
      let start = ""
      let tail = ""
      let total = 0
      let full = ""
      let last = ""
      const list: Chunk[] = []
      let used = 0
      let file = ""
      let sink: ReturnType<typeof createWriteStream> | undefined
      let cut = false
      let expired = false
      let aborted = false

      const closeSink = Effect.fnUntraced(function* () {
        const stream = sink
        if (!stream) return
        sink = undefined
        if (stream.destroyed || stream.closed) return
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              let settled = false
              const done = () => {
                if (settled) return
                settled = true
                stream.off("close", done)
                stream.off("error", done)
                stream.off("finish", done)
                resolve()
              }
              stream.once("close", done)
              stream.once("error", done)
              stream.once("finish", done)
              stream.end(done)
            }),
        ).pipe(Effect.catch(() => Effect.void))
      })

      const offline = requiredSandbox(input, trusted)
      const before = Sandbox.madeRepositories([input.cwd, input.workspaceRoot])
      const notice = offline?.type === "sandboxed" ? offline.notice : undefined
      // The first command of a session in Vector Local's sandbox says what it limits, before its own output. A command
      // the sandbox refused says nothing of it, so the session's next command still does.
      const first = notice !== undefined && !told.has(ctx.sessionID)
      if (first) told.add(ctx.sessionID)

      yield* ctx.metadata({
        metadata: {
          output: "",
          ...(notice ? { sandbox: notice } : {}),
        },
      })

      const code: number | null = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(closeSink)
          const command = yield* cmd(
            input.shell,
            input.runs ?? input.command,
            input.cwd,
            input.env,
            input.workspaceRoot,
            ctx,
            offline,
            input.command,
            input.reads,
          )
          // Permission and environment hooks can wait while computer activity changes. Check after those waits.
          yield* beforeSpawn
          const handle = yield* spawner.spawn(command)

          const output = yield* Effect.forkScoped(
            Stream.runForEach(Stream.decodeText(handle.all), (chunk) =>
              // A guest family's private text is refused before any of it is buffered, saved to a file or shown. The
              // window keeps the end of the last chunk so a path split across two chunks is still seen.
              (ctx.assertOutput ? ctx.assertOutput(tail + chunk) : Effect.void).pipe(
                Effect.andThen(() => {
                  tail = (tail + chunk).slice(-4096)
                  const size = Buffer.byteLength(chunk, "utf-8")
                  if (total < limits.maxBytes) start += chunk
                  total += size
                  list.push({ text: chunk, size })
                  used += size
                  while (used > keep) {
                    const item = list[0]
                    if (!item) break
                    cut = true
                    const excess = used - keep
                    if (item.size <= excess) {
                      list.shift()
                      used -= item.size
                      continue
                    }
                    // Trim only the excess: dropping a whole large chunk can discard the entire tail
                    // when a pipe delivers a command's final newline in a separate chunk.
                    const bytes = Buffer.from(item.text, "utf-8")
                    let offset = excess
                    while (offset < bytes.length && (bytes[offset] & 0xc0) === 0x80) offset++
                    list[0] = { text: bytes.subarray(offset).toString("utf-8"), size: bytes.length - offset }
                    used -= offset
                  }

                  last = preview(last + chunk)

                  if (file) {
                    sink?.write(chunk)
                  } else {
                    full += chunk
                    if (Buffer.byteLength(full, "utf-8") > limits.maxBytes) {
                      return trunc.write(full).pipe(
                        Effect.andThen((next) =>
                          Effect.sync(() => {
                            file = next
                            cut = true
                            sink = createWriteStream(next, { flags: "a" })
                            full = ""
                          }),
                        ),
                        Effect.andThen(
                          ctx.metadata({
                            metadata: {
                              output: last,
                            },
                          }),
                        ),
                      )
                    }
                  }

                  return ctx.metadata({
                    metadata: {
                      output: last,
                    },
                  })
                }),
              ),
            ),
          )

          const abort = Effect.callback<void>((resume) => {
            if (ctx.abort.aborted) return resume(Effect.void)
            const handler = () => resume(Effect.void)
            ctx.abort.addEventListener("abort", handler, { once: true })
            return Effect.sync(() => ctx.abort.removeEventListener("abort", handler))
          })

          const timeout = Effect.sleep(`${input.timeout + 100} millis`)

          const exit = yield* Effect.raceAll([
            // Process close can precede the output consumer's final metadata write.
            // Keep draining inside the race so abort and timeout still bound it.
            Effect.all([handle.exitCode, Fiber.join(output)], { concurrency: 2 }).pipe(
              Effect.map((result) => result[0]),
              // raceAll selects the first success; preserve output failures too.
              Effect.exit,
              Effect.map((result) => ({ kind: "exit" as const, result })),
            ),
            abort.pipe(Effect.map(() => ({ kind: "abort" as const, code: null }))),
            timeout.pipe(Effect.map(() => ({ kind: "timeout" as const, code: null }))),
          ])

          if (exit.kind === "abort") {
            aborted = true
          }
          if (exit.kind === "timeout") {
            expired = true
          }
          if ((exit.kind !== "exit" || Exit.isFailure(exit.result)) && (yield* handle.isRunning)) {
            yield* handle.kill({ forceKillAfter: "3 seconds" }).pipe(Effect.orDie)
          }

          return exit.kind === "exit" ? yield* exit.result : null
        }),
      ).pipe(Effect.orDie)

      const meta: string[] = []
      if (expired) {
        meta.push(
          `shell tool terminated command after exceeding timeout ${input.timeout} ms. If this command is expected to take longer and is not waiting for interactive input, retry with a larger timeout value in milliseconds.`,
        )
      }
      if (aborted) meta.push("User aborted the command")
      // Only `output` reaches the model; `metadata` does not. Without this a
      // failure that writes nothing to stdout or stderr — `grep -q`, `git diff
      // --quiet`, a build that logs to a file — reads as a clean run.
      if (code !== null && code !== 0) meta.push(`Command exited with code ${code}`)
      const raw = list.map((item) => item.text).join("")
      // The opt-in sandbox and Vector Local's, at any Web access, keep a linked worktree's shared git stores read-only,
      // and every checkout's Git config and hooks, so say why a command that writes them failed and what lifts it. An
      // unattended run's own notice says it writes no Git metadata.
      const local = offline?.type === "sandboxed" && offline.notice !== Sandbox.UNATTENDED_NOTICE
      const opted = !offline && Sandbox.sandboxEnabled() && !ProcessIsolation.required()
      const failed = { output: start + raw, code, sandbox: local ? ("local" as const) : ("shell" as const) }
      const linked =
        local || opted
          ? (Sandbox.linkedWorktreeNotice({
              ...failed,
              command: input.command,
              workspaceRoot: input.workspaceRoot,
            }) ?? Sandbox.checkoutSettingsNotice({ ...failed, folders: [input.cwd, input.workspaceRoot] }))
          : undefined
      if (linked) meta.push(linked)
      const made = local && Sandbox.madeRepositoryNotice({ before, folders: [input.cwd, input.workspaceRoot] })
      if (made) meta.push(made)
      const end = headAndTail({ head: start, rest: raw, total, cut, ...limits })
      if (end.cut) cut = true
      if (!file && end.cut) {
        file = yield* trunc.write(raw)
      }

      let output = end.text
      if (!output) output = "(no output)"

      if (cut && file) {
        output = `...output truncated...\n\nFull output saved to: ${file}\n\n` + output
      }
      if (first) output = `${notice}\n\n${output}`

      if (meta.length > 0) {
        output += "\n\n<shell_metadata>\n" + meta.join("\n") + "\n</shell_metadata>"
      }
      return {
        title: input.command,
        metadata: {
          output: last || preview(output),
          exit: code,
          // Why there is no exit code; the words in the output are for the model.
          ...(expired ? { timedOut: true } : {}),
          ...(aborted ? { stopped: true } : {}),
          truncated: cut,
          ...(cut && file ? { outputPath: file } : {}),
          ...(notice ? { sandbox: notice } : {}),
        },
        output,
      }
    })

    // A command started in the background (5.H): spawned as a foreground command would be, sandbox included, then
    // handed to ShellJobs, which tells the session when it exits.
    const background = Effect.fn("ShellTool.background")(function* (
      input: {
        shell: string
        command: string
        cwd: string
        env: NodeJS.ProcessEnv
        timeout?: number
        workspaceRoot: string
        unattended: boolean
        ops: TaskPromptOps
        beforeSpawn: Effect.Effect<void>
      },
      ctx: Tool.Context,
      shells: ShellJobs.Interface,
    ) {
      const offline = requiredSandbox(input, trusted)
      const notice = offline?.type === "sandboxed" ? offline.notice : undefined
      const first = notice !== undefined && !told.has(ctx.sessionID)
      if (first) told.add(ctx.sessionID)
      const spawned = yield* cmd(input.shell, input.command, input.cwd, input.env, input.workspaceRoot, ctx, offline)
      const shell = yield* shells.start({
        sessionID: ctx.sessionID,
        command: input.command,
        process: spawned,
        beforeSpawn: input.beforeSpawn,
        ...(input.timeout === undefined ? {} : { timeout: input.timeout }),
        ops: input.ops,
        agent: ctx.agent,
        messageID: ctx.messageID,
        ...(ctx.callID ? { callID: ctx.callID } : {}),
        ...(ctx.assertOutput ? { output: ctx.assertOutput } : {}),
      })
      const output = ShellJobs.started(shell)
      return {
        title: input.command,
        metadata: {
          output: "",
          exit: null,
          truncated: false,
          background: true,
          shellID: shell.id,
          ...(shell.outputPath ? { outputPath: shell.outputPath } : {}),
          ...(notice ? { sandbox: notice } : {}),
        },
        output: first ? `${notice}\n\n${output}` : output,
      }
    })

    return () =>
      Effect.gen(function* () {
        const cfg = yield* config.get()
        const configured = Shell.acceptable(cfg.shell)
        const name = Shell.name(configured)
        const limits = shellBudget(cfg, yield* trunc.limits())
        const prompt = ShellPrompt.render(name, process.platform, limits, defaultTimeoutMs)
        yield* Effect.logInfo("shell tool using shell", { shell: configured })

        return {
          description: prompt.description,
          parameters: prompt.parameters,
          execute: (params: Parameters, ctx: Tool.Context) =>
            Effect.gen(function* () {
              const instanceCtx = yield* InstanceState.context
              const global = yield* config.getGlobal()
              const shell = ctx.extra?.[PlanShell.EXTRA]
                ? PlanShell.own(global)
                : ctx.manual && (yield* ctx.manual())
                  ? PlanShell.computers(cfg, global)
                  : configured
              const cwd = params.workdir
                ? yield* permission.resolvePath(params.workdir, instanceCtx.directory, shell, instanceCtx)
                : instanceCtx.directory
              if (params.timeout !== undefined && params.timeout < 0) {
                throw new Error(`Invalid timeout value: ${params.timeout}. Timeout must be a positive number.`)
              }
              // A background command is refused before anything is asked when this session may not start one, its
              // timeout is out of range, or its conversation already runs the most it may (5.H). Start reserves the
              // place, so the limit is checked there again.
              const ops = ctx.extra?.promptOps as TaskPromptOps | undefined
              if (params.background) {
                const refused =
                  ShellJobs.refusal({ subagent: ctx.parentID !== undefined, enabled: flags.backgroundSubagents }) ??
                  (Option.isNone(jobs) || !ops ? ShellJobs.UNAVAILABLE_REFUSAL : undefined) ??
                  ShellJobs.timeoutRefusal(params.timeout) ??
                  (Option.isSome(jobs) && (yield* jobs.value.full(ctx.sessionID)) ? ShellJobs.LIMIT_REFUSAL : undefined)
                if (refused) return yield* Effect.die(new Error(refused))
              }
              const timeout = params.timeout ?? defaultTimeoutMs
              // Refused before anything is asked: with Web access None a command runs only in the sandbox, and this
              // computer has none to run it in. An unattended session's commands run only in the offline sandbox,
              // whatever Vector Local and VECTOR_SHELL_SANDBOX say, and nowhere it cannot be applied (R-M2).
              // A conversation ancestry that cannot be read is refused with its own message, never run as unmarked. The
              // permission check below uses the same reads, so the ancestry is read once.
              const lineage = yield* permission.lineage(ctx)
              const unattended = lineage.unattended
              const refused = unattended
                ? yield* UnattendedShell.refusal(
                    spawner,
                    process.platform,
                    Sandbox.writableFolders({ cwd, workspaceRoot: instanceCtx.worktree }),
                  )
                : Sandbox.webNone()
                  ? Sandbox.offlineRefusal()
                  : undefined
              if (refused) return yield* Effect.die(new Error(refused))
              const scan = yield* permission.ask(ctx, { command: params.command, cwd, shell, alone: true, lineage })
              // Reserve resolved targets only after every permission, before any process starts.
              yield* permission.admit(ctx, [scan])
              // Stop may have come since the answer, while the ownership check or the environment took its time.
              const beforeSpawn = Effect.suspend(() =>
                ctx.abort.aborted ? Effect.interrupt : permission.beforeRun([scan]),
              )
              if (params.background && Option.isSome(jobs) && ops)
                return yield* background(
                  {
                    shell,
                    command: params.command,
                    cwd,
                    env: yield* shellEnv(ctx, cwd),
                    ...(params.timeout === undefined ? {} : { timeout: params.timeout }),
                    workspaceRoot: instanceCtx.worktree,
                    unattended,
                    ops,
                    beforeSpawn,
                  },
                  ctx,
                  jobs.value,
                )

              const env = yield* shellEnv(ctx, cwd)
              // A planning step's command runs without the programs the repository's own settings would start.
              const guarded = ctx.extra?.[PlanShell.EXTRA]
                ? yield* PlanShell.hardened({
                    command: params.command,
                    cwd,
                    env,
                    shell,
                    folders: instanceCtx,
                  })
                : { command: params.command, env }
              if (!guarded) return yield* Effect.die(new Error(PlanShell.unprepared(cwd, env)))
              return yield* run(
                {
                  shell,
                  command: params.command,
                  runs: guarded.command,
                  reads: !!ctx.extra?.[PlanShell.EXTRA],
                  env: guarded.env,
                  cwd,
                  timeout,
                  // The worktree, not the working directory: a command run from
                  // a subdirectory still has to be able to write anywhere in the
                  // project it belongs to.
                  workspaceRoot: instanceCtx.worktree,
                  unattended,
                },
                ctx,
                beforeSpawn,
              )
            }),
        }
      })
  }),
)
