import { cpus, release, totalmem } from "node:os"
import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron"
import type { WindowDesign, WindowMaterial } from "../preload/types"
import { hasNativeView, onNativeView } from "./native-views"

// The see-through sidebar (docs/vector/design/signature/specs/1-concept.md 8.1): the system's own material behind a main
// window, which only the sidebar lets through. The page owns the switch for the new design, so a window opens with what
// its page last said and follows the page from then on. A window whose page has gone or says nothing is solid: nothing
// opaque may be painted over the wallpaper then. Without the new design nothing here touches a window.
//
// Electron is reached through `deps` (windows.ts), so tests need no Electron process.

type SystemLook = {
  readonly reducedTransparency: boolean | undefined
  readonly highContrast: boolean | undefined
  readonly forcedColors: boolean | undefined
}

export type MaterialInput = SystemLook & {
  readonly platform: string
  /** os.release(): "10.0.22631" on Windows. */
  readonly release: string
  readonly signature: boolean | undefined
  readonly translucent: boolean | undefined
  readonly lite: boolean | undefined
  /** The Browser's page, or another native view, shows in this window (native-views.ts). */
  readonly nativeView: boolean | undefined
}

/** The first Windows 11 whose windows can have Mica (22H2). */
const MICA_BUILD = 22_621

/** Only a plain yes or no counts: whatever could not be read means solid. */
export function resolveMaterial(input: MaterialInput): WindowMaterial {
  if (input.signature !== true || input.translucent !== true) return "solid"
  if (input.reducedTransparency !== false || input.highContrast !== false || input.forcedColors !== false)
    return "solid"
  if (input.lite !== false) return "solid"
  if (input.platform === "darwin") return input.nativeView === false ? "vibrancy" : "solid"
  if (input.platform === "win32") return Number(input.release.split(".")[2]) >= MICA_BUILD ? "mica" : "solid"
  return "solid"
}

/** The launch screen's lite tier (packages/app/src/features/launch/launch-host.ts). A machine that says nothing is lite. */
export function liteMachine(cores: number = cpus().length, memory: number = totalmem()) {
  return !(cores > 4 && memory > 4 * 1024 ** 3)
}

export function readDesign(value: unknown): WindowDesign | undefined {
  if (!value || typeof value !== "object") return undefined
  const design = value as Record<string, unknown>
  if (typeof design.signature !== "boolean" || typeof design.translucent !== "boolean") return undefined
  return { signature: design.signature, translucent: design.translucent }
}

const CLEAR = "#00000000"
/** --vxs-main, under the page while there is no material. */
const SOLID = { dark: "#1f182d", light: "#FFFFFF" }
/** The 12 px traffic lights centred in the header (44 px at the design's own zoom), and where they are in today's. */
const LIGHTS = { x: 16, y: 18 }
const TODAY_LIGHTS = { x: 12, y: 14 }
/** How long a window waits for its page before it goes solid: the time after which it shows without one (windows.ts). */
const SILENT_MS = 5_000
/** The Browser's page leaves the window for a moment between two sessions. The sidebar must not blink with it. */
const VIEW_GONE_MS = 200

type State = {
  design: WindowDesign
  /** "gone" is a page that crashed, reloads, failed to load or has not said its design in time. */
  page: "starting" | "speaking" | "gone"
  material: WindowMaterial
  /** Undefined without the new design: the window has the app's own background colour (windows.ts). */
  background: string | undefined
  /** Whether the window's own buttons stand where the new design has them. */
  signature: boolean
  /** A view has just gone. Until this runs out the window counts as having one, whatever else happens. */
  returning?: ReturnType<typeof setTimeout>
}

export function createWindowMaterials(deps: {
  readonly platform?: string
  readonly release?: string
  readonly lite?: boolean
  system(): SystemLook
  /** The mode of the window's page. The new design is dark until its page says otherwise, on a light system too. */
  dark(win?: BrowserWindow): boolean
  /** The background colour of a window without the new design. */
  background(): string
  /** Redraws the Windows caption buttons, whose size and colour follow `signature(win)`. */
  updateTitlebar(win: BrowserWindow): void
  /** The build opens in the new design until a page says otherwise (packages/app/src/signature/default.js). */
  readonly signatureByDefault?: boolean
  /** What a page last said, for the next window. */
  read(): unknown
  write(design: WindowDesign | undefined): void
}) {
  const windows = new Map<BrowserWindow, State>()
  const lite = deps.lite ?? liteMachine()
  const on = (platform: string) => (deps.platform ?? process.platform) === platform

  const resolve = (design: WindowDesign, nativeView: boolean) =>
    resolveMaterial({
      ...design,
      ...deps.system(),
      platform: deps.platform ?? process.platform,
      release: deps.release ?? release(),
      lite,
      nativeView,
    })

  const backgroundOf = (design: WindowDesign, material: WindowMaterial, dark: boolean) => {
    if (!design.signature) return undefined
    if (material !== "solid") return CLEAR
    return SOLID[dark ? "dark" : "light"]
  }

  const tell = (win: BrowserWindow, state: State) => {
    if (win.webContents.isDestroyed() || win.webContents.isCrashed()) return
    win.webContents.send("window-material", state.material)
  }

  // The page paints opaque until it is told of a material and see-through until it is told there is none, so the
  // window always changes first and nothing flashes in either direction. Returns whether the material changed.
  const apply = (win: BrowserWindow, state: State) => {
    const { design } = state
    const material =
      state.page === "gone" ? "solid" : resolve(design, state.returning !== undefined || hasNativeView(win))
    const background = backgroundOf(design, material, deps.dark(win))
    const changed = material !== state.material
    if (changed && on("darwin")) win.setVibrancy(material === "vibrancy" ? "sidebar" : null)
    if (changed && on("win32")) win.setBackgroundMaterial(material === "mica" ? "mica" : "none")
    if (background !== state.background) win.setBackgroundColor(background ?? deps.background())
    state.material = material
    state.background = background
    // Full screen has no traffic lights to move; leaving it applies this again.
    if (state.signature === design.signature || (on("darwin") && win.isFullScreen())) return changed
    state.signature = design.signature
    if (on("darwin")) win.setWindowButtonPosition(design.signature ? LIGHTS : TODAY_LIGHTS)
    deps.updateTitlebar(win)
    return changed
  }

  const refresh = (win: BrowserWindow) => {
    const state = windows.get(win)
    if (!state || win.isDestroyed()) return
    if (apply(win, state)) tell(win, state)
  }

  onNativeView((win) => {
    const state = windows.get(win)
    if (!state) return
    clearTimeout(state.returning)
    state.returning = undefined
    if (hasNativeView(win)) return refresh(win)
    state.returning = setTimeout(() => {
      state.returning = undefined
      refresh(win)
    }, VIEW_GONE_MS)
  })

  return {
    /** The look a new main window opens with. */
    opening() {
      const first = deps.signatureByDefault === true
      const design = readDesign(deps.read()) ?? { signature: first, translucent: first }
      const material = resolve(design, false)
      const background = backgroundOf(design, material, deps.dark())
      const options: BrowserWindowConstructorOptions = {
        backgroundColor: background ?? deps.background(),
        ...(material === "vibrancy"
          ? { vibrancy: "sidebar" as const, visualEffectState: "followWindow" as const }
          : {}),
        ...(material === "mica" ? { backgroundMaterial: "mica" as const } : {}),
        ...(on("darwin") ? { trafficLightPosition: design.signature ? LIGHTS : TODAY_LIGHTS } : {}),
      }
      return { design, material, background, options }
    },
    /** Follows a main window opened with `opening()` until it closes. */
    follow(
      win: BrowserWindow,
      look: { design: WindowDesign; material: WindowMaterial; background: string | undefined },
    ) {
      const state: State = { ...look, page: "starting", signature: look.design.signature }
      windows.set(win, state)
      const gone = () => {
        state.page = "gone"
        refresh(win)
      }
      const silent = setTimeout(() => state.page === "starting" && gone(), SILENT_MS)
      silent.unref()
      win.on("focus", () => refresh(win))
      win.on("leave-full-screen", () => refresh(win))
      win.once("closed", () => {
        clearTimeout(silent)
        clearTimeout(state.returning)
        windows.delete(win)
      })
      const contents = win.webContents
      contents.on("render-process-gone", gone)
      const failed = (_event: unknown, code: number, _description: string, _url: string, main: boolean) => {
        // -3 is a load that was given up, and the page before it stays.
        if (main && code !== -3) gone()
      }
      contents.on("did-fail-load", failed)
      contents.on("did-fail-provisional-load", failed)
      // The first page is the one the window waits for. Every later one is a reload, which starts opaque and silent.
      contents.once("did-navigate", () => contents.on("did-navigate", gone))
    },
    /** A page has said its design. It always gets an answer, since a reloaded page knows nothing yet. */
    set(win: BrowserWindow, design: WindowDesign) {
      const state = windows.get(win)
      if (!state || win.isDestroyed()) return
      state.design = design
      state.page = "speaking"
      apply(win, state)
      tell(win, state)
      // Last, because a full disk makes it throw.
      const stored = readDesign(deps.read())
      // Off is stored only where a window without a stored design opens in the new one.
      const next = design.signature || deps.signatureByDefault ? design : undefined
      if (stored?.signature !== next?.signature || stored?.translucent !== next?.translucent) deps.write(next)
    },
    refresh,
    refreshAll() {
      windows.forEach((_state, win) => refresh(win))
    },
    /** The colour this window must keep whatever theme colour the page sends; undefined without the new design. */
    background: (win: BrowserWindow) => windows.get(win)?.background,
    signature: (win: BrowserWindow) => windows.get(win)?.design.signature === true,
  }
}
