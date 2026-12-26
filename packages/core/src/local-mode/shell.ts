export * as LocalShell from "./shell"

import { Context, Layer } from "effect"
import { makeGlobalNode } from "../effect/app-node"
import { Egress } from "./egress"

/**
 * The sandbox a shell command runs in while Vector Local is on. Core has none of its own: the program around it gives
 * one (the engine, the same its own shell tool uses), and where none is given no command runs while Vector Local is on.
 */

export type Input = {
  readonly shell: string
  readonly command: string
  readonly cwd: string
  /** The checkout the command works in, which it may write whole. */
  readonly workspaceRoot: string
}

export type Decision =
  | { readonly type: "refused"; readonly message: string }
  | {
      readonly type: "sandboxed"
      readonly command: string
      readonly args: readonly string[]
      readonly env: Readonly<Record<string, string | undefined>>
      /** What the sandbox limits, in words for the agent. */
      readonly notice: string
      /** Why a command failed, where the sandbox is what stopped it and the command's own error does not say so. */
      readonly explain: (result: { readonly output: string; readonly code: number }) => string | undefined
    }

export interface Interface {
  /** Why no command can run here now, before anything about it is asked. Undefined where one can. */
  readonly refusal: () => string | undefined
  /** How this command runs, decided just before it starts. Undefined where Vector Local requires no sandbox for it. */
  readonly decide: (input: Input) => Decision | undefined
}

export class Service extends Context.Service<Service, Interface>()("@vector/LocalShell") {}

export const UNAVAILABLE =
  "Vector did not run this command. While Vector Local is on, commands run only inside Vector's sandbox, and there is none here. Turn Vector Local off to run commands without the sandbox."

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(
    Service,
    Service.of({
      refusal: () => (Egress.policy().enabled ? UNAVAILABLE : undefined),
      decide: () => (Egress.policy().enabled ? { type: "refused", message: UNAVAILABLE } : undefined),
    }),
  ),
  deps: [],
})
