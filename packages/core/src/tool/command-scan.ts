export * as CommandScan from "./command-scan"

import path from "path"
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "../effect/app-node"
import { Wildcard } from "../util/wildcard"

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
  /** Whether to look up what its words name outside, which takes a rule that holds a folder. */
  readonly names?: boolean
  /** The files that rules of the person's own hold, as those name them. A command that names one reads it. */
  readonly files?: readonly string[]
}

export type OutsideName = {
  readonly path: string
  /** The folder itself where it is one, else the one it lies in. */
  readonly folder: string
  /** A plain file that is there, so nothing can lie in it. */
  readonly file?: boolean
  /** The command goes through all that is in it. */
  readonly through: boolean
  /** It counts for a rule about every folder too, not only for one that names its folder. */
  readonly all: boolean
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
  /** What all of its words name outside, where that was asked for. A question only where a rule holds it. */
  readonly names: readonly OutsideName[]
  /** What Vector asks about every time, whatever the rules say, such as a deploy by another service's own tool. */
  readonly asks: readonly { readonly action: string; readonly resource: string }[]
}

export interface Interface {
  readonly read: (input: Input) => Effect.Effect<Line>
}

export class Service extends Context.Service<Service, Interface>()("@vector/CommandScan") {}

export const UNAVAILABLE =
  "Vector did not run this command. Your settings have rules about commands, files or folders, and nothing here can check a command against them."

/**
 * What is asked about a name outside, given the folders the rules hold: its folder where a rule names that, and the
 * rule's own where it lies above, or in what the command goes through. A rule that denies a folder holds for each one
 * below by itself (PermissionV2.holdsFolder), so of those the folder is asked about: a later rule may allow it.
 */
export const namesAsked = (name: OutsideName, held: readonly string[], denied: readonly string[] = []) => {
  const folder = path.join(name.folder, "*").replaceAll("\\", "/")
  return held.flatMap((rule) => {
    if (!name.all && rule === "*") return []
    if (Wildcard.match(folder, rule)) return [folder]
    if (Wildcard.match(name.path, rule)) return [name.path.replaceAll("\\", "/")]
    if (denied.includes(rule) && Wildcard.match(folder, `${rule}/*`)) return [folder]
    const own =
      Wildcard.match(folder, `${rule}/*`) ||
      // The folder of a rule for all that is in it (`~/private/*`), named before it is there.
      (!name.file && Wildcard.match(`${name.path}/*`, rule)) ||
      (name.through && Wildcard.match(rule, folder))
    return own ? [rule] : []
  })
}

/** A line taken as a whole. */
export const whole = (command: string, unread: string): Line => ({
  unread,
  commands: [command],
  directories: [],
  writes: [],
  reads: [],
  names: [],
  asks: [],
})

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(Service, Service.of({ read: (input) => Effect.succeed(whole(input.command, UNAVAILABLE)) })),
  deps: [],
})
