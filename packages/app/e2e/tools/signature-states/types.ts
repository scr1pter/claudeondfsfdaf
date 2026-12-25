// What one board state is, and how a board's tweaks expand into states.
//
// A board file (signature-states/<Board>.ts) default-exports a `BoardStates`: the tweaks the board has, the value
// each one has by default, and for each value to check a patch that says how the app is put into that state (route,
// scenario, storage, actions, masks). `stateFor` builds one state from a set of tweak values; `expandStates` lists
// the gate's states: the default, every other value of every tweak on its own, and the dependent pairs.

export type Viewport = { width: number; height: number }

/**
 * A rectangle in window pixels (the cropped shot's own coordinates) that the comparison ignores. With `words` only the
 * copy check ignores it: its pixels are still compared.
 */
export type Mask = { x: number; y: number; width: number; height: number; note?: string; words?: boolean }

/** A step run in the app after it has loaded and before the shot. */
export type Action =
  | { do: "click"; selector: string }
  | { do: "hover"; selector: string }
  | { do: "press"; key: string }
  | { do: "type"; selector: string; text: string }
  | { do: "wait"; selector: string }

/** `home`, `session` and `new-session` are the scenario's own paths; anything starting with `/` is used as given. */
export type Route = "home" | "session" | "new-session" | (string & {})

export type StatePatch = {
  route?: Route
  /** A file in signature-scenarios, without the extension. Default `base`. */
  scenario?: string
  /** Options the scenario file reads, for example `{ status: "busy" }`. Merged across patches. */
  scenarioOptions?: Record<string, unknown>
  /** localStorage entries written before the app loads. Merged across patches. */
  storage?: Record<string, string>
  /** Merged (deeply) into settings.v3 next to the flag. */
  settings?: Record<string, unknown>
  /** Steps run after load, in order. Patches add to the list. */
  actions?: Action[]
  /** Regions the comparison ignores, in window pixels. Patches add to the list. */
  masks?: Mask[]
  /** The page's words are text again here, so the masks of other tweaks that leave words out are dropped. */
  allWords?: boolean
  /** The state is the page's own launch screen (features/launch), so the shot does not wait for it to leave. */
  launching?: boolean
  /** The other tweaks' patches are left out: this state starts from `base`, not from what the default view sets up. */
  alone?: boolean
}

export type BoardStates = {
  board: string
  /** The window size the board is cropped to and the app is shot at. */
  viewport: Viewport
  /** Every tweak's default value, as the board's data-props gives it (strings). */
  defaults: Record<string, string>
  /** Values the board always gets, where the version the app follows is not the board's own default. */
  always?: Record<string, string>
  /** Applied to every state first. */
  base: StatePatch
  /** tweak -> value -> patch, for the values the gate checks. A value missing here is not part of the gate. */
  tweaks: Record<string, Record<string, StatePatch>>
  /** Tweaks the board reads only next to another one's value. The gate checks their values through `pairs` alone. */
  dependent?: string[]
  /** Dependent combinations the board defines (one pair of tweak values per entry), checked as one state each. */
  pairs?: Record<string, string>[]
}

export type State = {
  /** `Chat:default`, or `Chat:sidebar=rail,view=new` (tweaks sorted, defaults left out). */
  id: string
  board: string
  /** The tweak values that differ from the default. */
  props: Record<string, string>
  /** What the board is shot with: `props`, and the values it always gets. */
  drawn: Record<string, string>
  viewport: Viewport
  route: Route
  scenario: string
  scenarioOptions: Record<string, unknown>
  storage: Record<string, string>
  settings: Record<string, unknown>
  actions: Action[]
  masks: Mask[]
  launching: boolean
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

/** Deep merge for plain objects; arrays and scalars are replaced. */
export function merge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key]
    out[key] = isObject(current) && isObject(value) ? merge(current, value) : value
  }
  return out
}

export function stateId(board: string, props: Record<string, string>) {
  const keys = Object.keys(props).sort()
  return `${board}:${keys.length ? keys.map((key) => `${key}=${props[key]}`).join(",") : "default"}`
}

/** `Chat:view=new,sidebar=rail` or `Chat:default` or just `Chat`. */
export function parseStateId(text: string): { board: string; props: Record<string, string> } {
  const at = text.indexOf(":")
  const board = at < 0 ? text : text.slice(0, at)
  const rest = at < 0 ? "" : text.slice(at + 1)
  const props: Record<string, string> = {}
  if (rest && rest !== "default") {
    for (const pair of rest.split(",")) {
      const eq = pair.indexOf("=")
      if (eq < 1) throw new Error(`bad state "${text}": "${pair}" is not tweak=value`)
      props[pair.slice(0, eq)] = pair.slice(eq + 1)
    }
  }
  return { board, props }
}

/** One state from tweak values. Values equal to the default are dropped, and the rest must be tweaks of the board. */
export function stateFor(def: BoardStates, wanted: Record<string, string> = {}): State {
  const props: Record<string, string> = {}
  for (const [key, value] of Object.entries(wanted)) {
    if (!(key in def.defaults)) throw new Error(`${def.board} has no tweak "${key}" (has: ${Object.keys(def.defaults).join(", ")})`)
    if (def.defaults[key] !== value) props[key] = value
  }
  const state: State = {
    id: stateId(def.board, props),
    board: def.board,
    props,
    drawn: { ...def.always, ...props },
    viewport: def.viewport,
    route: "session",
    scenario: "base",
    scenarioOptions: {},
    storage: {},
    settings: {},
    actions: [],
    masks: [],
    launching: false,
  }
  const apply = (patch: StatePatch | undefined) => {
    if (!patch) return
    if (patch.route) state.route = patch.route
    if (patch.scenario) state.scenario = patch.scenario
    if (patch.scenarioOptions) state.scenarioOptions = merge(state.scenarioOptions, patch.scenarioOptions)
    if (patch.storage) state.storage = { ...state.storage, ...patch.storage }
    if (patch.settings) state.settings = merge(state.settings, patch.settings)
    if (patch.actions) state.actions = [...state.actions, ...patch.actions]
    if (patch.allWords) state.masks = state.masks.filter((mask) => !mask.words)
    if (patch.masks) state.masks = [...state.masks, ...patch.masks]
    if (patch.launching !== undefined) state.launching = patch.launching
  }
  apply(def.base)
  // The board's own tweak order decides which patch wins when two touch the same field.
  const patches = Object.keys(def.defaults).map((key) => def.tweaks[key]?.[props[key] ?? def.defaults[key]!])
  const alone = patches.find((patch) => patch?.alone)
  for (const patch of alone ? [alone] : patches) apply(patch)
  return state
}

/** The gate's states: the default, each other value of each tweak alone, then the dependent pairs. */
export function expandStates(def: BoardStates): State[] {
  const seen = new Set<string>()
  const out: State[] = []
  const add = (wanted: Record<string, string>) => {
    const state = stateFor(def, wanted)
    if (seen.has(state.id)) return
    seen.add(state.id)
    out.push(state)
  }
  add({})
  for (const [tweak, values] of Object.entries(def.tweaks)) {
    if (def.dependent?.includes(tweak)) continue
    for (const value of Object.keys(values)) add({ [tweak]: value })
  }
  for (const pair of def.pairs ?? []) add(pair)
  return out
}

/** Loads a board's states file. */
export async function loadBoardStates(board: string): Promise<BoardStates> {
  const mod = (await import(`./${board}.ts`)) as { default: BoardStates }
  if (!mod.default) throw new Error(`signature-states/${board}.ts has no default export`)
  return mod.default
}

/** The frame's sidebar store (signature/frame/stores.tsx), as the web build keeps it in localStorage. */
export const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

/**
 * The state with its seeded sidebar width replaced by the width the board drew. A board's sidebar follows its text, so
 * its width differs between machines with different fonts; the app is given the board's number. States that do not
 * seed an expanded sidebar, and boards that draw none, come back unchanged.
 */
export function withSidebarWidth(state: State, width: number | undefined): State {
  const seeded = state.storage[SIDEBAR_KEY]
  if (!seeded || width === undefined) return state
  const stored = JSON.parse(seeded) as { mode?: string }
  if (stored.mode && stored.mode !== "expanded") return state
  return { ...state, storage: { ...state.storage, [SIDEBAR_KEY]: JSON.stringify({ ...stored, width }) } }
}

/**
 * Masks that cover everything except `region`, so a comparison looks at that rectangle alone. They reach far past the
 * window's edges so text that is clipped or scrolled out of the window is left out of the copy check too.
 */
export function outsideRegion(region: Mask): Mask[] {
  const far = 1_000_000
  const right = region.x + region.width
  const bottom = region.y + region.height
  return [
    { x: -far, y: -far, width: 2 * far, height: far + region.y },
    { x: -far, y: bottom, width: 2 * far, height: far },
    { x: -far, y: region.y, width: far + region.x, height: region.height },
    { x: right, y: region.y, width: far, height: region.height },
  ]
}
