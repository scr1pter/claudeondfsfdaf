import { homedir } from "node:os"
import { join } from "node:path"

// VECTOR_AGENT_CONFIG_DIR is the sidecar's authoritative Global.config path. XDG
// is only the fallback used when Vector runs outside the packaged desktop.
export function vectorConfigDir() {
  const explicit = process.env.VECTOR_AGENT_CONFIG_DIR?.trim()
  if (explicit) return explicit
  const root = process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config")
  return join(root, process.env.VECTOR_APP_NAMESPACE ?? "vector")
}

// The engine keeps its data in <XDG_DATA_HOME>/vector (Global.Path.data), which preferAppEnv points into userData for
// the desktop, so the main process and the sidecar agree on it.
export function vectorDataDir() {
  const root = process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share")
  return join(root, process.env.VECTOR_APP_NAMESPACE ?? "vector")
}

/**
 * The XDG folders the desktop's engine runs with. One set for the whole session counts, as it does for the terminal's
 * Vector. Beta runs beside the published app with chats, settings and sign-ins of its own, and both builds name their
 * database vector.db, so Beta keeps to its own userData whatever the session sets.
 */
export function engineHomes(userData: string) {
  const session: NodeJS.ProcessEnv = import.meta.env.VECTOR_CHANNEL === "beta" ? {} : process.env
  return {
    data: session.XDG_DATA_HOME ?? join(userData, "xdg-data"),
    config: session.XDG_CONFIG_HOME ?? join(userData, "xdg-config"),
    cache: session.XDG_CACHE_HOME ?? join(userData, "xdg-cache"),
    state: session.XDG_STATE_HOME ?? join(userData, "xdg-state"),
  }
}
