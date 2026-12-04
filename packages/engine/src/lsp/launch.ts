import type { ChildProcessWithoutNullStreams } from "child_process"
import os from "node:os"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { Sandbox } from "@/tool/shell/sandbox"
import { Process } from "@/util/process"

type Child = Process.Child & ChildProcessWithoutNullStreams

export function spawn(cmd: string, args: string[], opts?: Process.Options): Child
export function spawn(cmd: string, opts?: Process.Options): Child
export function spawn(cmd: string, argsOrOpts?: string[] | Process.Options, opts?: Process.Options) {
  const args = Array.isArray(argsOrOpts) ? [...argsOrOpts] : []
  const cfg = Array.isArray(argsOrOpts) ? opts : argsOrOpts
  const env = untrustedChildEnvironment(process.env, cfg?.env ?? undefined)
  // While Vector Local is on the server runs in the shell tool's sandbox (Sandbox.program): with Web access None the
  // offline one, and otherwise Vector Local's own where it is in effect. Where it cannot be applied the server does not
  // start: the throw is the server failing to start. A probe with no folder of its own may write only in the temporary
  // folder.
  const sandboxed = Sandbox.program({
    program: "this language server",
    command: cmd,
    args,
    cwd: cfg?.cwd ?? os.tmpdir(),
    workspaceRoot: cfg?.cwd ?? os.tmpdir(),
    env,
  })
  if (sandboxed?.type === "refused") throw new Error(sandboxed.message)
  const proc = Process.spawn(sandboxed ? [sandboxed.wrapped.command, ...sandboxed.wrapped.args] : [cmd, ...args], {
    ...cfg,
    env: sandboxed ? sandboxed.wrapped.env : env,
    exactEnv: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  }) as Child

  if (!proc.stdin || !proc.stdout || !proc.stderr) throw new Error("Process output not available")

  return proc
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
