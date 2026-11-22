export * as PlaybookCodiumRole from "./codium-role"

import type { CodiumModelSelection } from "../codium-model-selection"

// A playbook runs on the plan of whoever installs it, so it names a model only as a Codium role, which the engine
// resolves for that plan. This is the one pattern for that name: the playbook check (check.ts) refuses any other model,
// and the engine's workflow runner (packages/engine/src/orchestration/runs.ts) reads the role from it. It imports
// nothing at run time.

/** A model named as a Codium role: `codium:floor`, `codium:default` or `codium:ceiling`. Group 1 is the role. */
export const CODIUM_ROLE = /^codium:(floor|default|ceiling)$/

/** The role a `codium:` model names. */
export type CodiumRole = CodiumModelSelection.Role
