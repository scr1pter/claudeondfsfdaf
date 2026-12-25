export * as BashTool from "./bash"

import path from "path"
import { ToolFailure } from "@vectordevai/llm"
import { Duration, Effect, Layer, Schema } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { Config } from "../config"
import { makeLocationNode } from "../effect/app-node"
import { FSUtil } from "../fs-util"
import { Location } from "../location"
import { LocationMutation } from "../location-mutation"
import { AppProcess } from "../process"
import { PermissionV2 } from "../permission"
import { holdbackSpelling } from "../review/permission"
import { PositiveInt } from "../schema"
import { Shell } from "../shell"
import { which } from "../util/which"
import { Wildcard } from "../util/wildcard"
import { WorkTree } from "../util/work-tree"
import { CommandScan } from "./command-scan"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"
import { Egress } from "../local-mode/egress"
import { LocalCommand } from "../local-mode/command"
import { LocalShell } from "../local-mode/shell"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"

export const name = "bash"
export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1_000
export const MAX_TIMEOUT_MS = 10 * 60 * 1_000
export const MAX_CAPTURE_BYTES = 1024 * 1024

export const Input = Schema.Struct({
  command: Schema.String.annotate({ description: "Shell command string to execute" }),
  workdir: Schema.String.pipe(Schema.optional).annotate({
    description: "Working directory. Defaults to the active Location; relative paths resolve from that Location.",
  }),
  timeout: PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_TIMEOUT_MS))
    .pipe(Schema.optional)
    .annotate({
      description: `Timeout in milliseconds. Defaults to ${DEFAULT_TIMEOUT_MS} and may not exceed ${MAX_TIMEOUT_MS}.`,
    }),
})

const StructuredOutput = Schema.Struct({
  exit: Schema.Number.pipe(Schema.optional),
  truncated: Schema.Boolean,
  timeout: Schema.Boolean.pipe(Schema.optional),
})

const Output = Schema.Struct({
  ...StructuredOutput.fields,
  output: Schema.String,
  warnings: Schema.Array(Schema.String).pipe(Schema.optional),
})

type Output = typeof Output.Type

const defaultShell = () =>
  process.platform === "win32" ? (process.env.COMSPEC ?? "cmd.exe") : (which("bash") ?? "/bin/sh")

const modelOutput = (output: Output) => {
  const warnings = output.warnings?.length
    ? `\n\nWarnings:\n${output.warnings.map((warning) => `- ${warning}`).join("\n")}`
    : ""
  if (output.timeout) return `${warnings.trimStart()}${warnings ? "\n\n" : ""}Command timed out before completion.`
  return `${warnings.trimStart()}${warnings ? "\n\n" : ""}Command exited with code ${output.exit}.`
}

const isTimeout = (error: AppProcess.AppProcessError) =>
  error.cause instanceof Error && error.cause.message === "Timed out"

/**
 * Minimal V2 core shell boundary. Keep parity debt visible without pulling the
 * legacy shell runtime into core.
 */
// TODO: Port tree-sitter bash / PowerShell parser-based approval reduction.
// TODO: Port BashArity reusable command-prefix approvals.
// TODO: Replace token-based command-argument external-directory advisories with parser-based detection.
// TODO: Restore PowerShell and cmd-specific invocation/path handling on Windows.
// TODO: Add plugin shell.env environment augmentation once V2 plugin hooks exist.
// TODO: Add durable/live progress metadata streaming for long-running commands once V2 tool invocation progress context is wired.
// TODO: Persist background job status and define restart recovery before exposing remote observation.
// TODO: Re-add model-facing background launch only with owner-bound get/wait/cancel tools and completion delivery.
// TODO: Add HTTP background-job observation only after durable status, restart recovery, and authorization are defined.
// TODO: Revisit process-group cleanup and platform coverage with shell-specific tests if current AppProcess semantics do not fully cover it.
// TODO: Revisit binary output handling if stdout/stderr decoding is text-only.
// TODO: Stream full shell output into managed storage while retaining only a bounded in-memory preview.

const shellTokens = (command: string) => command.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
const unquote = (value: string) => value.replace(/^(['"])(.*)\1$/, "$2")
const externalCommandDirectories = (command: string, cwd: string) => {
  const directories = new Set<string>()
  for (const token of shellTokens(command)) {
    const value = unquote(token).replace(/[;,|&]+$/, "")
    if (!path.isAbsolute(value)) continue
    const resolved = FSUtil.resolve(value)
    if (FSUtil.contains(cwd, resolved)) continue
    directories.add(FSUtil.resolve(path.dirname(resolved)))
  }
  return [...directories]
}

// The shell of the settings by its real path. Undefined where it is not installed or takes no command line of an agent's,
// and then the computer's own runs the command, as in the engine's shell tool.
const configuredShell = Effect.fnUntraced(
  function* (shell: string, cwd: string, fs: FSUtil.Interface) {
    const candidate = path.isAbsolute(shell)
      ? shell
      : shell.includes("/") || shell.includes("\\")
        ? path.resolve(cwd, shell)
        : which(shell)
    if (!candidate) return
    const canonical = yield* fs.realPath(candidate)
    return (yield* fs.stat(canonical)).type === "File" && Shell.ok(canonical) ? canonical : undefined
  },
  Effect.orElseSucceed(() => undefined),
)

// The rules of the settings that name a resource, and those that deny it or ask about it whatever they name. One that
// asks before a file is read, or denies it, means the file in any case (PermissionV2.evaluate).
const naming = (action: string, resource: string, rules: PermissionV2.Ruleset) =>
  rules.some(
    (rule) =>
      Wildcard.match(action, rule.action) &&
      (Wildcard.match(resource, rule.resource) ||
        (action === "read" && rule.effect !== "allow" && Wildcard.match(holdbackSpelling(resource), rule.resource))),
  )
const holding = (action: string, rules: PermissionV2.Ruleset) =>
  rules.flatMap((rule) => (rule.effect !== "allow" && Wildcard.match(action, rule.action) ? [rule.resource] : []))

// What is asked about a folder outside, given as `folder/*`: the folder where a rule names it, or holds something in it,
// and a rule's own folder (`~/private`) where that is the one or lies above it.
const foldersAsked = (folder: string, rules: PermissionV2.Ruleset) => {
  const held = holding("external_directory", rules)
  const denied = denying(rules)
  const above = held.filter((rule) => !Wildcard.match(folder, rule) && Wildcard.match(folder, `${rule}/*`))
  return [
    ...above.filter((rule) => !denied.includes(rule)),
    ...(naming("external_directory", folder, rules) ||
    held.some((rule) => Wildcard.match(rule, folder)) ||
    above.some((rule) => denied.includes(rule))
      ? [folder]
      : []),
  ]
}
// Such a rule holds for each folder below by itself, so a later one may allow that.
const denying = (rules: PermissionV2.Ruleset) =>
  rules.flatMap((rule) =>
    rule.effect === "deny" && Wildcard.match("external_directory", rule.action) ? [rule.resource] : [],
  )

// The same for a file a command reads. One whose name only the shell completes (`$PWD/.env`) may be any that fits, so it
// is asked about wherever a rule holds a file, together with the files of the rules it may be.
const EXPANSION = /\$\([^)]*\)?|\$\{[^}]*\}?|\$\w+|`[^`]*`?/g
const readsAsked = (file: string, rules: PermissionV2.Ruleset) => {
  const held = /[$`*?]/.test(file) ? holding("read", rules) : []
  const open = file.replace(EXPANSION, "*").replaceAll("*/", "*")
  return [
    ...held.filter((rule) => Wildcard.match(holdbackSpelling(rule), holdbackSpelling(open))),
    ...(naming("read", file, rules) || held.length > 0 ? [file] : []),
  ]
}

// A file of the checkout by its name there, also where the line reaches it through a link to the checkout.
const ownName = (worktree: string, file: string) => {
  if (/[$`*?]/.test(file)) return file
  try {
    const own = FSUtil.within([worktree], path.resolve(worktree, file))
    return own === undefined ? file : path.relative(worktree, own)
  } catch {
    // Links that lead in a circle name no file.
    return file
  }
}

// In a saved answer `*` and `?` stand for any text, so nothing is saved for a command or file that holds one.
const literal = (resources: readonly string[]) => resources.filter((resource) => !/[*?]/.test(resource))

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const mutation = yield* LocationMutation.Service
    const fs = yield* FSUtil.Service
    const appProcess = yield* AppProcess.Service
    const config = yield* Config.Service
    const permission = yield* PermissionV2.Service
    const local = yield* LocalShell.Service
    const scan = yield* CommandScan.Service
    const location = yield* Location.Service
    const directory = WorkTree.real(location.directory)
    // What a command in Vector Local's sandbox may write: the whole checkout, also for a session in a subfolder of it.
    // Read once, before any command runs, so none can widen it by removing the checkout's own `.git`.
    const workspaceRoot = WorkTree.root(directory) ?? directory
    // Edit rules name files from here, and a folder of the checkout is not outside.
    const checkout = location.vcs ? location.project.directory : location.directory
    // The sessions already told, on their first command in Vector Local's sandbox, what it limits.
    const told = new Set<string>()

    yield* tools
      .register({
        [name]: Tool.make({
          description: `Execute one shell command string with the host user's filesystem, process, and network authority. The active Location is the default working directory. Relative workdir values resolve from that Location. External workdir values require external_directory approval; best-effort command-argument path warnings are advisory only. Timeout values are milliseconds (default: ${DEFAULT_TIMEOUT_MS}; maximum: ${MAX_TIMEOUT_MS}). Uses the configured shell when set; otherwise uses bash on POSIX, or /bin/sh where there is none, and COMSPEC or cmd.exe on Windows.`,
          input: Input,
          output: Output,
          structured: StructuredOutput,
          toStructuredOutput: ({ output }) => ({
            truncated: output.truncated,
            ...(output.exit === undefined ? {} : { exit: output.exit }),
            ...(output.timeout === undefined ? {} : { timeout: output.timeout }),
          }),
          toModelOutput: ({ output }) => [
            { type: "text", text: output.output },
            { type: "text", text: modelOutput(output) },
          ],
          execute: (input, context) =>
            Effect.gen(function* () {
              const source = {
                type: "tool" as const,
                messageID: context.assistantMessageID,
                callID: context.toolCallID,
              }
              // Refused before anything is asked: this computer has no sandbox to run any command in.
              const refused = local.refusal()
              if (refused !== undefined) return yield* new ToolFailure({ message: refused })
              const target = yield* mutation.resolve({ path: input.workdir ?? ".", kind: "directory" })
              const external = target.externalDirectory
              if (external)
                yield* permission.assert({
                  ...LocationMutation.externalDirectoryPermission(external),
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source,
                })
              const documents = (yield* config.entries()).filter(
                (entry): entry is Config.Document => entry.type === "document" && config.executable?.(entry) !== false,
              )
              const selected = documents.findLast((document) => document.info.shell !== undefined)
              const configured = selected?.info.shell
                ? yield* configuredShell(selected.info.shell, target.canonical, fs)
                : undefined
              const shell = configured ?? defaultShell()
              // The person's own choice of a shell needs no answer. A repository's does.
              if (configured && selected && config.scope?.(selected) === "project")
                yield* permission.assert({
                  action: "shell",
                  resources: [configured],
                  save: [configured],
                  metadata: { configured: selected.info.shell },
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source,
                })
              // What the settings say, without what every agent starts with.
              const rules = [
                ...documents.flatMap((document) => document.info.permissions ?? []),
                ...documents.flatMap((document) => document.info.agents?.[context.agent]?.permissions ?? []),
                ...(config.ceiling?.(context.agent) ?? []),
                ...(config.company?.(context.agent) ?? []),
              ]
              const held = holding("external_directory", rules)
              const worktree = WorkTree.real(checkout)
              const line = yield* scan.read({
                command: input.command,
                cwd: target.canonical,
                shell,
                directory,
                worktree,
                git: location.vcs?.type === "git",
                names: held.length > 0,
              })
              // A question about every command is about this line too.
              const asks =
                rules.findLast(
                  (rule) => Wildcard.match(name, rule.action) && Wildcard.match(input.command, rule.resource),
                )?.effect === "ask"
              if (
                line.unread !== undefined &&
                rules.some(
                  (rule) =>
                    (rule.resource !== "*" || rule.effect === "deny" || (rule.effect === "ask" && !asks)) &&
                    [name, "edit", "external_directory", "read"].some((action) => Wildcard.match(action, rule.action)),
                )
              )
                return yield* new ToolFailure({ message: line.unread })
              const reads = line.reads.map((file) => ownName(worktree, file))
              // One spelling of a folder of the checkout may lead through a link (/tmp on macOS).
              const outside = line.directories
                .filter((folder) => ![location.directory, checkout].some((root) => FSUtil.contains(root, folder)))
                .map((folder) => path.join(folder, "*").replaceAll("\\", "/"))
              const names = line.names.filter(
                (item) => ![location.directory, checkout].some((root) => FSUtil.contains(root, item.path)),
              )
              // A rule about a line of more than one command counts too, though none of its commands fits it alone.
              const whole = rules.some(
                (rule) =>
                  rule.effect !== "allow" &&
                  /[|&;\n]/.test(rule.resource) &&
                  Wildcard.match(name, rule.action) &&
                  Wildcard.match(input.command, rule.resource),
              )
              const commands = [...new Set([...line.commands, ...(whole ? [input.command] : [])])]
              const opened = [...outside, ...names.map((item) => path.join(item.folder, "*").replaceAll("\\", "/"))]
              const folders = [
                ...new Set([
                  ...outside.flatMap((folder) => foldersAsked(folder, rules)),
                  ...names.flatMap((item) => CommandScan.namesAsked(item, held, denying(rules))),
                ]),
              ]
              yield* Effect.forEach(
                [
                  // Every agent starts with a question about the folders outside and the files that hold secrets. For a
                  // command only the person's own rules count there: the rest is told as a warning, as nobody may be
                  // there to answer.
                  {
                    action: "external_directory",
                    resources: folders,
                    save: folders.filter((folder) => opened.includes(folder) || literal([folder]).length > 0),
                  },
                  { action: "edit", resources: line.writes.map((file) => ownName(worktree, file)), save: ["*"] },
                  {
                    action: name,
                    resources: commands.length ? commands : [input.command],
                    // An "always" is for one command as it is written, never for the parts of a longer line.
                    save: commands.every((command) => command === input.command) ? literal([input.command]) : [],
                  },
                  { action: "read", resources: reads.flatMap((file) => readsAsked(file, rules)) },
                  ...line.asks.map((item) => ({ action: item.action, resources: [item.resource], save: [] })),
                ].filter((asked) => asked.resources.length > 0),
                (asked) =>
                  permission.assert({
                    save: literal(asked.resources),
                    ...asked,
                    metadata: { command: input.command },
                    sessionID: context.sessionID,
                    agent: context.agent,
                    source,
                  }),
                { discard: true },
              )
              // With Vector Local on, a command that may reach the network asks first, every time: Vector cannot see where
              // it connects, so no saved approval, rule or auto-accept answers it (PermissionPolicy.requiresApproval).
              if (Egress.policy().enabled && LocalCommand.networked(input.command))
                yield* permission.assert({
                  action: PermissionPolicy.NETWORK_COMMAND,
                  resources: [input.command],
                  save: [],
                  metadata: { command: input.command, reason: PermissionPolicy.NETWORK_COMMAND_REASON },
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source,
                })
              if ((yield* fs.stat(target.canonical)).type !== "Directory")
                return yield* Effect.fail(new Error(`Working directory is not a directory: ${target.canonical}`))
              // While Vector Local is on the command runs in its sandbox, or not at all, as the engine's shell tool runs
              // its own.
              const sandbox = local.decide({ shell, command: input.command, cwd: target.canonical, workspaceRoot })
              if (sandbox?.type === "refused") return yield* new ToolFailure({ message: sandbox.message })
              const warnings = externalCommandDirectories(input.command, target.canonical).map(
                (directory) =>
                  `Command argument references external directory ${path.join(directory, "*").replaceAll("\\", "/")}. ${sandbox ? "This" : "Bash runs with host-user filesystem, process, and network authority; this"} scan is advisory only.`,
              )
              if (sandbox && !told.has(context.sessionID)) {
                told.add(context.sessionID)
                warnings.unshift(sandbox.notice)
              }
              const options = {
                cwd: target.canonical,
                stdin: "ignore" as const,
                detached: process.platform !== "win32",
                forceKillAfter: Duration.seconds(3),
              }
              const command = sandbox
                ? ChildProcess.make(sandbox.command, sandbox.args, { ...options, shell: false, env: sandbox.env })
                : ChildProcess.make(input.command, [], { ...options, shell })
              const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS
              const result = yield* appProcess
                .run(command, {
                  combineOutput: true,
                  timeout: Duration.millis(timeout),
                  maxOutputBytes: MAX_CAPTURE_BYTES,
                })
                .pipe(
                  Effect.catchTag("AppProcessError", (error) =>
                    isTimeout(error) ? Effect.succeed(undefined) : Effect.fail(error),
                  ),
                )
              if (!result) {
                return {
                  output: `Command exceeded timeout of ${timeout} ms. Retry with a larger timeout if the command is expected to take longer.`,
                  truncated: false,
                  timeout: true,
                  ...(warnings.length ? { warnings } : {}),
                }
              }

              const output = result.output?.toString("utf8") || "(no output)"
              const stopped = sandbox?.explain({ output, code: result.exitCode })
              if (stopped !== undefined) warnings.push(stopped)
              const notice = result.outputTruncated
                ? "[output capture truncated at the in-memory safety limit]"
                : undefined
              return {
                exit: result.exitCode,
                output: notice ? `${output}\n\n${notice}` : output,
                truncated: result.outputTruncated === true,
                ...(warnings.length ? { warnings } : {}),
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure
                  ? error
                  : Tool.failure(`Unable to execute command: ${input.command}`)(error),
              ),
            ),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/bash",
  layer,
  deps: [
    ToolRegistry.node,
    Location.node,
    LocationMutation.node,
    FSUtil.node,
    AppProcess.node,
    Config.node,
    PermissionV2.node,
    LocalShell.node,
    CommandScan.node,
  ],
})
