import { join } from "node:path"
import { GitState } from "@vectordevai/core/git-state"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalStartup } from "@vectordevai/core/local-mode/startup"

// Vector Local's policy in the desktop's main process. The backstop, this process's first import, holds every request
// but this computer's when anything it reads may turn Vector Local on, and it reads before the desktop's folders are
// set, so the CLI's own config folder counts there. Nothing in this process resolves it the way the engine's config
// does, so once preferAppEnv has set the desktop's folders, and before app.whenReady, it is resolved here from the
// sources the desktop's engine reads: company policy, read as the engine's config reads it (only what an administrator
// alone could have written), the global config folder prepareSidecarEnv (sidecar.ts) points the engine at, the
// desktop's own folder (VECTOR_AGENT_CONFIG_DIR), and the engine's state and data folders (LocalStartup.policy). While
// the app runs, local-mode.ts reads them again each time it compares with the engine (connectDesktopLocal).

/**
 * Resolves this process's Vector Local policy, and whether its network log lists every request because zero data
 * retention is on, from the desktop's own folders; preferAppEnv must have run. This process's git reads what the engine
 * notes for it in the same state folder (core git-state.ts).
 */
export function resolveDesktopLocal(userData: string) {
  GitState.setGlobal(desktopLocalFolders(userData))
  Egress.configureZdr(readDesktopZdr(userData))
  return Egress.configure(readDesktopLocal(userData))
}

/**
 * Zero data retention as the desktop's folders say it now, which is how its engine reads it (ZdrState): on when the
 * config or what the owner last confirmed says so. This process only lists its own requests while it is on.
 */
export function readDesktopZdr(userData: string) {
  return LocalStartup.zdr(desktopLocalFolders(userData))
}

/** Vector Local's policy as the desktop's folders say it now, without applying it. */
export function readDesktopLocal(userData: string) {
  return LocalStartup.policy(desktopLocalFolders(userData))
}

// What applies this process's own policy where it is stricter than the one in effect: connectDesktopLocal sets it.
const reader: { tighten?: () => void } = {}

/** Has `policyNow` call `tighten` first. Returns how to stop. */
export function readBeforeWrites(tighten: () => void) {
  reader.tighten = tighten
  return () => {
    if (reader.tighten === tighten) reader.tighten = undefined
  }
}

/**
 * The policy in effect, for a git that stages, commits or pushes: what the desktop's own folders say now applies first
 * where it is stricter. The engine says Vector Local was turned on, but one that is busy says it late or never.
 */
export function policyNow() {
  reader.tighten?.()
  return Egress.policy()
}

/**
 * The folders the desktop's engine reads Vector Local from: its global config folder, and its state and data folders,
 * where it keeps the block the owner last let apply.
 */
export function desktopLocalFolders(userData: string) {
  return {
    config: join(process.env.XDG_CONFIG_HOME ?? join(userData, "xdg-config"), "vector"),
    state: join(process.env.XDG_STATE_HOME ?? join(userData, "xdg-state"), "vector"),
    data: join(process.env.XDG_DATA_HOME ?? join(userData, "xdg-data"), "vector"),
  }
}
