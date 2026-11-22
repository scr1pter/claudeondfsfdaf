export * as PlaybookCommands from "./commands"

import { check, helper } from "../brain/skill-commands"

// The skill command allowlist (WP A36): which commands a Vector playbook may name. These are the learned skills' own
// rules (BrainSkill's `simple`, `helper` and `check`, its section 2.3), re-exported so there is one list (B01; Codium
// finish R36). They live in brain/skill-commands.ts, which BrainSkill re-exports too, and which loads no Brain
// database: importing this module never opens brain.db, loads global.ts or creates Vector's folders.
//
// A command is either a read-only helper or one check. Anything else would run unasked under the shell's defaults.

export { TARGETS, DENY_WORDS, CHECK_ENV, simple, helper, check } from "../brain/skill-commands"

/** Whether a playbook may name `command`: a read-only helper or a check. */
export function allowed(command: string) {
  return helper(command) || check(command)
}
