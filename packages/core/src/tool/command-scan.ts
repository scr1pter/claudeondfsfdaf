export * as CommandScan from "./command-scan"

import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "../effect/app-node"

/**
 * What a command line does, taken apart so that the rules for commands, folders and files are asked about each of them.
 * Core knows no shell's grammar: the program around it gives the scan (the engine, the one its own shell tool asks by),
 * and where none is given no line can be told apart.
 */

export type Input = {
  readonly command: string
  readonly cwd: string
  readonly shell: string
  /** The folder the session works in and the checkout around it, by real path. What lies in neither is outside. */
  readonly directory: string
  readonly worktree: string
  readonly git: boolean
}

export type Line = {
  /** Why it is not certain that the rest is all the line does. Undefined where it is. */
  readonly unread?: string
  /** Each command, as written. A line that only changes the folder has none. */
  readonly commands: readonly string[]
  /** The folders outside that its commands and redirects name. */
  readonly directories: readonly string[]
  /** The files it writes, and those it reads whose name says they hold secrets, relative to the checkout. */
  readonly writes: readonly string[]
  readonly reads: readonly string[]
  /** What Vector asks about every time, whatever the rules say, such as a deploy by another service's own tool. */
  readonly asks: readonly { readonly action: string; readonly resource: string }[]
}

export interface Interface {
  readonly read: (input: Input) => Effect.Effect<Line>
}

export class Service extends Context.Service<Service, Interface>()("@vector/CommandScan") {}

export const UNAVAILABLE =
  "Vector did not run this command. Your settings have rules about commands, files or folders, and nothing here can check a command against them."

/** A line taken as a whole. */
export const whole = (command: string, unread: string): Line => ({
  unread,
  commands: [command],
  directories: [],
  writes: [],
  reads: [],
  asks: [],
})

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(Service, Service.of({ read: (input) => Effect.succeed(whole(input.command, UNAVAILABLE)) })),
  deps: [],
})
