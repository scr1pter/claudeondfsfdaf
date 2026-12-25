export * as ConfigSettled from "./settled"

import { Context, Effect, Layer, Schema } from "effect"
import type { Permission } from "@vectordevai/schema/permission"
import { makeGlobalNode } from "../effect/app-node"
import type { Location } from "../location"
import type { Policy } from "../policy"
import type { ConfigV1 } from "../v1/config/config"
import type { WorkspaceTrust } from "../workspace-trust/workspace-trust"

// In the app two engines answer in the same folders. The ordinary one reads the settings: every file in its order, the
// company's policy last, references filled in, a repository nobody trusted reduced to what only narrows, and what
// waits for the person's approval left out. Where it is there, it hands over what it settled for a folder, and Config
// reads no settings file of its own. A core on its own has nothing to ask, and Config reads the files itself.

/** The permission rules the ordinary engine reads from the settings: for every agent, and for the ones named. */
export interface Rules {
  readonly every: Permission.Ruleset
  readonly agents: Readonly<Record<string, Permission.Ruleset>>
}

/** What is known of a model that its entry in the catalog here does not say. */
export interface Model {
  readonly temperature: boolean
  readonly reasoning: boolean
  /** The effort levels it can be set to, and the options each one stands for, as the settings write options. */
  readonly levels: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** What a request says where the person's settings say nothing; `options` as the settings write options. */
  readonly defaults: {
    readonly temperature?: number
    readonly topP?: number
    readonly topK?: number
    readonly options: Readonly<Record<string, unknown>>
  }
}

export interface Settings {
  /** The merged settings, with absolute paths. Its rules, plugins and policies are the ones below. */
  readonly info: typeof ConfigV1.Info.Type
  readonly rules: Rules
  /**
   * The person's own rules from their first deny on, when a trusted repository allows or asks for anything: they hold
   * again after the repository's. Where they except something from a deny, what the company asks about is asked.
   */
  readonly ceiling?: Rules
  /** The company's own rules alone: what they deny holds over every other rule. */
  readonly company?: Rules
  /** The sites only a repository has research avoid. Those of the person and the company are in `info`. */
  readonly avoid?: readonly string[]
  readonly policies: readonly Policy.Info[]
  /** What each plugin is loaded from, and whether a trusted repository names it. */
  readonly plugins: readonly {
    readonly package: string
    readonly options?: Record<string, unknown>
    readonly project: boolean
  }[]
  readonly trust: WorkspaceTrust.Snapshot
  /** The files `trust` was taken of, and the workspace it was taken in. */
  readonly trustInputs: readonly string[]
  readonly trustInputWorkspace: string
  /** The settings of the repository are in use, under the person's approval. */
  readonly trusted: boolean
  /** Which approval that is (WorkspaceTrust.approvalID). */
  readonly approval: string | undefined
  /** Whether a saved key may be sent where these settings send it (Config.Interface.current). */
  readonly current: (input: {
    readonly providerID: string
    /** What the key is saved under. */
    readonly integrationID: string
    readonly key: string
  }) => Effect.Effect<boolean, InvalidError>
  readonly model: (input: {
    readonly providerID: string
    readonly id: string
    readonly api: { readonly id: string; readonly package: string }
    /** The most tokens it answers with. */
    readonly output: number
  }) => Effect.Effect<Model>
}

/** The settings cannot be used as they are. The message names the file and never quotes what is in it. */
export class InvalidError extends Schema.TaggedErrorClass<InvalidError>()("ConfigSettled.InvalidError", {
  message: Schema.String,
}) {}

export interface Interface {
  /** The settings of a folder as they are now, or undefined when nothing settles them for this core. */
  readonly load: (location: Location.Interface) => Effect.Effect<Settings | undefined, InvalidError>
  /** Whether a file read into prompts may be used: one of the person's own that changed waits for their approval. */
  readonly allowed: (file: string) => boolean
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/ConfigSettled") {}

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(Service, Service.of({ load: () => Effect.succeed(undefined), allowed: () => true })),
  deps: [],
})
