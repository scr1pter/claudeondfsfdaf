export * as LocalIdentity from "./identity"

import { Schema } from "effect"
import type { LocalMode } from "@vectordevai/schema/local-mode"

// How a model server's identity is compared with the one it had when it was added. Apart from `probe`, which reads
// servers, so the app can compare what the engine read without loading what reads it.

export const Change = Schema.Literals(["kind", "version", "models", "spki"])
export type Change = typeof Change.Type

/** What differs between the identity a server was added with and the one it has now. */
export function changes(pin: LocalMode.Pin, now: LocalMode.Pin): readonly Change[] {
  const differs: Record<Change, boolean> = {
    kind: pin.kind !== now.kind,
    version: pin.version !== undefined && pin.version !== now.version,
    models: pin.models !== undefined && pin.models !== now.models,
    spki: (pin.spki ?? null) !== (now.spki ?? null),
  }
  return Change.literals.filter((change) => differs[change])
}
