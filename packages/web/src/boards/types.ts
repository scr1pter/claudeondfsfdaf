// The shape of a compiled board: what scripts/boards/compile.ts writes and src/boards/runtime.ts draws.

/** One piece of a text or an attribute: literal text, or the index of a lookup in `Board.paths`. */
export type Part = string | number

/** A string stays as it is, a number is one lookup whose value is used as it is, an array is joined into text. */
export type Attribute = string | number | Part[]

export type BoardNode =
  /** Text that never changes. */
  | string
  /** Text with lookups in it. */
  | [0, ...Part[]]
  /** Children drawn while the lookup is true. */
  | [1, number, ...BoardNode[]]
  /** Children drawn once for each item of the lookup, which they see under this name. */
  | [2, number, string, ...BoardNode[]]
  /** An element. Attributes that start with "@" are events: the DOM event's name and the lookup of its handler. */
  | [string, Record<string, Attribute> | 0, ...BoardNode[]]

export type Values = Record<string, unknown>

/** The class a board's script extends. */
export interface BoardLogic {
  props: Values
  state: Values
  setState(update: Values | ((state: Values, props: Values) => Values | null) | null, done?: () => void): void
  forceUpdate(done?: () => void): void
  renderVals(): Values
  componentDidMount?(): void
  componentDidUpdate?(props: Values, state: Values): void
  componentWillUnmount?(): void
}

export type BoardLogicClass = new (props: Values) => BoardLogic

export type Board = {
  name: string
  /** The artboard the board was drawn on. The app window is somewhere inside it. */
  width: number
  height: number
  /** The app window's own size. */
  window: { width: number; height: number }
  css: string
  /** Every tweak and its default. */
  props: Values
  paths: string[]
  tree: BoardNode[]
  /** Makes the board's class. The browser's own objects come in as arguments, so a board only reaches what it is given. */
  logic: (
    DCLogic: new (props: Values) => BoardLogic,
    document: ShadowRoot,
    setTimeout: (run: () => void, wait?: number) => number,
    clearTimeout: (id?: number) => void,
    fetch: () => Promise<never>,
  ) => BoardLogicClass
}
