import { Effect, Layer } from "effect"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { makeGlobalNode } from "@vectordevai/core/effect/app-node"
import { LocalShell } from "@vectordevai/core/local-mode/shell"
import { Sandbox } from "./sandbox"

/**
 * The shell tool's sandbox for core's bash tool, which scheduled and parallel agents use: while Vector Local is on their
 * commands run in it, or not at all, by the shell tool's own rules (Sandbox.vectorLocal).
 */
export const node = makeGlobalNode({
  service: LocalShell.Service,
  layer: Layer.effect(
    LocalShell.Service,
    Effect.gen(function* () {
      const trusted = yield* Sandbox.TrustedBubblewrap
      return LocalShell.Service.of({
        refusal: () => (Sandbox.webNone() ? Sandbox.offlineRefusal() : undefined),
        decide: (input) => {
          const decided = Sandbox.vectorLocal({ ...input, env: untrustedChildEnvironment(process.env) }, trusted)
          if (decided?.type !== "sandboxed") return decided
          return {
            type: "sandboxed",
            command: decided.wrapped.command,
            args: decided.wrapped.args,
            env: decided.wrapped.env,
            notice: decided.notice,
            explain: (result) => {
              const failed = { ...result, sandbox: "local" as const }
              return (
                Sandbox.linkedWorktreeNotice({
                  ...failed,
                  command: input.command,
                  workspaceRoot: input.workspaceRoot,
                }) ??
                Sandbox.checkoutSettingsNotice({ ...failed, folders: [input.cwd, input.workspaceRoot] }) ??
                Sandbox.madeRepositoryNotice({
                  command: input.command,
                  output: result.output,
                  folders: [input.cwd, input.workspaceRoot],
                })
              )
            },
          }
        },
      })
    }),
  ),
  deps: [],
})

export * as EngineLocalShell from "./local-shell"
