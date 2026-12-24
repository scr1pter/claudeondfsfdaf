export const SETTINGS_STORE = "vector.settings"
export const DEFAULT_SERVER_URL_KEY = "defaultServerUrl"
export const WSL_SERVERS_KEY = "wslServers"
export const PINCH_ZOOM_ENABLED_KEY = "pinchZoomEnabled"
export const WINDOW_IDS_KEY = "windowIds"
/** What a main window's page last said of its design (window-material.ts), so the next window opens with it. */
export const WINDOW_DESIGN_KEY = "windowDesign"
export const ALONGSIDE_KEY = "computerAlongside"
export const GITHUB_CLONE_PARENT_KEY = "githubCloneParent"
// The sites whose sign-ins were imported from Chrome: names only.
export const IMPORTED_SIGNINS_KEY = "importedSignIns"
// Main-process store for the rules those imports added to the engine's config, which Remove takes back.
export const IMPORTED_SIGNINS_STORE = "imported-signins"
// Main-process store for the usage check-in: its random install ID, the last counts sent and the sharing switch.
export const USAGE_STORE = "usage"

// The renderer's own stores all end in .dat (default.dat, vector.global.dat, vector.workspace.*.dat, ...). Every other
// store belongs to the main process, including vector.settings and the encrypted sign-in tokens, and the store IPC must
// not let a renderer read or rewrite them.
export function isRendererStoreName(name: unknown): name is string {
  return typeof name === "string" && /^[A-Za-z0-9._-]+\.dat$/.test(name)
}
