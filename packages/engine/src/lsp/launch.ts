import type { ChildProcessWithoutNullStreams } from "child_process"
import os from "node:os"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { Sandbox } from "@/tool/shell/sandbox"
import { Process } from "@/util/process"

type Child = Process.Child & ChildProcessWithoutNullStreams

const sandboxed = new WeakSet<object>()

export function spawn(cmd: string, args: string[], opts?: Process.Options): Child
export function spawn(cmd: string, opts?: Process.Options): Child
export function spawn(cmd: string, argsOrOpts?: string[] | Process.Options, opts?: Process.Options) {
  const args = Array.isArray(argsOrOpts) ? [...argsOrOpts] : []
  const cfg = Array.isArray(argsOrOpts) ? opts : argsOrOpts
  const env = untrustedChildEnvironment(process.env, cfg?.env ?? undefined)
  // With Web access None in Vector Local the server runs in the shell tool's offline sandbox, and where there is none
  // it does not start: the throw is the server failing to start. A probe with no folder of its own may write only in
  // the temporary folder.
  const offline = webNone()
    ? Sandbox.offlineProgram({
        program: "this language server",
        command: cmd,
        args,
        cwd: cfg?.cwd ?? os.tmpdir(),
        workspaceRoot: cfg?.cwd ?? os.tmpdir(),
        env,
      })
    : undefined
  if (offline?.type === "refused") throw new Error(offline.message)
  const proc = Process.spawn(offline ? [offline.wrapped.command, ...offline.wrapped.args] : [cmd, ...args], {
    ...cfg,
    env: offline ? offline.wrapped.env : env,
    exactEnv: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  }) as Child

  if (!proc.stdin || !proc.stdout || !proc.stderr) throw new Error("Process output not available")
  if (offline) sandboxed.add(proc)

  return proc
}

/**
 * The process id a server is told to stop with, or null for none. In the offline sandbox a server cannot see this one:
 * bubblewrap gives it process ids of its own, and seatbelt lets it signal only itself. A server that watches it (every
 * one built on vscode-languageserver) would take Vector for gone and stop within seconds. Vector's end still closes
 * the server's input, and bubblewrap stops it then too.
 */
export function watchedProcess(proc: Pick<Child, "pid">) {
  return sandboxed.has(proc) ? null : proc.pid
}

/**
 * Why no language server can start with Web access None on this computer, which has no sandbox to start one in, or
 * undefined.
 */
export function refusal() {
  return webNone() ? Sandbox.offlineRefusal(process.platform, "a language server") : undefined
}

function webNone() {
  const policy = Egress.policy()
  return policy.enabled && policy.web === "none"
}

export * as LSPLaunch from "./launch"
