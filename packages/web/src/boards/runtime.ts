import type { Attribute, Board, BoardLogic, BoardNode, Part, Values } from "./types"

// Draws a compiled board (scripts/boards/compile.ts) inside its own shadow root and keeps it up to date.
//
// The tree is walked once to make the elements. Everything that has a lookup in it leaves behind a small function that
// looks again and writes only when the value is new, so a state change touches the few nodes it is about and focus, the
// caret and scroll positions stay where they are. Styles go through the CSSOM and nothing is evaluated from text, so a
// board also runs under a strict Content-Security-Policy.

export type MountedBoard = {
  board: Board
  root: ShadowRoot
  /** The app window inside the artboard. */
  window: HTMLElement
  logic: BoardLogic
  /** Starts the board again with these tweaks and this state, keeping the elements that stay the same. */
  restart(props?: Values, state?: Values): void
  setState(state: Values): void
  /** Draws what is waiting now instead of in a moment. */
  flush(): void
  /** Puts the board's controls into the page's tab order, or takes them out. */
  tabbable(on: boolean): void
  destroy(): void
}

export type MountOptions = {
  props?: Values
  state?: Values
  /** Called when a state change took away the element that had the focus. */
  onFocusLost?: () => void
}

type Block = { start: Text; scope: Values; update: (() => void)[] }

const SVG = "http://www.w3.org/2000/svg"
const FIELD = /^(?:input|textarea|select)$/
const SWITCH = /^(?:disabled|checked|hidden|readonly|required|multiple|selected|open)$/

// A demo looks the same on every system, so scrollbars never take room, and the areas inside it only take the wheel
// once a person has pressed inside (the `data-hands` attribute, set by the player). Until then the page scrolls on.
// Nothing moves while the demo is off the screen (`data-away`).
const BASE = `:host{all:initial;display:block;position:absolute;user-select:none;-webkit-user-select:none}
input,textarea{user-select:text;-webkit-user-select:text}
*{scrollbar-width:none!important}
*::-webkit-scrollbar{display:none!important}
:host(:not([data-hands])) [data-scrolls]{overflow:hidden!important}
:host([data-away]) *,:host([data-away]) *::before,:host([data-away]) *::after{animation-play-state:paused!important}
[data-window]:focus{outline:none}
`

export function mountBoard(host: HTMLElement, board: Board, options: MountOptions = {}): MountedBoard {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" })
  root.replaceChildren()
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(BASE + board.css)
  root.adoptedStyleSheets = [sheet]
  host.style.width = `${board.width}px`
  host.style.height = `${board.height}px`

  const paths = board.paths.map((path) => path.split("."))
  const timers = new Set<number>()
  /** Event names the shadow root listens for, see `listen`. */
  const heard = new Set<string>()
  /** Elements the board itself keeps out of the tab order. */
  const skipped = new WeakSet<Element>()
  let inTabOrder = false
  let inEvent = false
  let waiting = false
  let gone = false
  let logic: BoardLogic
  let before: Values = {}
  let done: (() => void)[] = []

  const read = (scope: Values, path: number) => {
    let value: unknown = scope
    for (const key of paths[path]!) {
      if (value == null) return undefined
      value = (value as Values)[key]
    }
    return value
  }
  const text = (parts: Part[], scope: Values) =>
    parts.map((part) => (typeof part === "string" ? part : shown(read(scope, part)))).join("")

  /** Makes `nodes` before `end` and returns the block that keeps them up to date. */
  const open = (nodes: BoardNode[], scope: Values, parent: Node, end: Node | null, svg: boolean) => {
    const block: Block = { start: document.createTextNode(""), scope, update: [] }
    parent.insertBefore(block.start, end)
    for (const node of nodes) draw(node, block, parent, end, svg)
    return block
  }
  const refresh = (block: Block, scope: Values) => {
    block.scope = scope
    for (const update of block.update) update()
  }
  const close = (block: Block, end: Node) => {
    while (block.start.nextSibling && block.start.nextSibling !== end) block.start.nextSibling.remove()
    block.start.remove()
  }
  /** Runs `write` now and again on every change, but only when what it writes is new. */
  const keep = <T>(block: Block, look: () => T, write: (value: T) => void) => {
    let last = look()
    write(last)
    block.update.push(() => {
      const next = look()
      if (next === last) return
      last = next
      write(next)
    })
  }

  const draw = (node: BoardNode, block: Block, parent: Node, end: Node | null, svg: boolean) => {
    if (typeof node === "string") {
      parent.insertBefore(document.createTextNode(node), end)
      return
    }
    if (node[0] === 0) {
      const item = parent.insertBefore(document.createTextNode(""), end)
      const parts = node.slice(1) as Part[]
      keep(
        block,
        () => text(parts, block.scope),
        (value) => (item.data = value),
      )
      return
    }
    if (node[0] === 1) {
      const children = node.slice(2) as BoardNode[]
      const anchor = parent.insertBefore(document.createTextNode(""), end)
      let child: Block | undefined
      const update = () => {
        const on = !!read(block.scope, node[1])
        if (child && on) return refresh(child, block.scope)
        if (child) close(child, anchor)
        child = on ? open(children, block.scope, parent, anchor, svg) : undefined
      }
      update()
      block.update.push(update)
      return
    }
    if (node[0] === 2) {
      const children = node.slice(3) as BoardNode[]
      const anchor = parent.insertBefore(document.createTextNode(""), end)
      const rows: Block[] = []
      const update = () => {
        const list = Array.from((read(block.scope, node[1]) as Iterable<unknown> | undefined) ?? [])
        list.forEach((item, index) => {
          const scope: Values = Object.create(block.scope)
          scope[node[2]] = item
          const row = rows[index]
          if (row) refresh(row, scope)
          else rows.push(open(children, scope, parent, anchor, svg))
        })
        while (rows.length > list.length) close(rows.pop()!, anchor)
      }
      update()
      block.update.push(update)
      return
    }
    const inSvg = svg || node[0] === "svg"
    const element = (inSvg ? document.createElementNS(SVG, node[0]) : document.createElement(node[0])) as HTMLElement
    const attributes = Object.entries(node[1] || {})
    for (const child of node.slice(2) as BoardNode[]) draw(child, block, element, null, inSvg)
    // A field takes its value last: a range drops one its limits do not allow yet.
    for (const [name, value] of attributes) if (name !== "value") attribute(element, name, value, block)
    for (const [name, value] of attributes) if (name === "value") attribute(element, name, value, block)
    if (element.getAttribute("tabindex") === "-1") skipped.add(element)
    else if (element.matches(FOCUSABLE)) element.tabIndex = inTabOrder ? 0 : -1
    parent.insertBefore(element, end)
  }

  const attribute = (element: HTMLElement, name: string, value: Attribute, block: Block) => {
    if (name[0] === "@") {
      listen(element, name.slice(1), value as number, block)
      return
    }
    const look = () =>
      typeof value === "string"
        ? value
        : typeof value === "number"
          ? read(block.scope, value)
          : text(value, block.scope)
    if (name === "value" && FIELD.test(element.localName)) {
      const field = element as HTMLInputElement
      // Compared with the field itself, not with the last value: typing changes the field before the board hears of it,
      // and a board that says nothing back keeps what it had. An equal value is left alone, so the caret stays.
      const write = () => {
        const next = shown(look())
        if (field.value !== next) field.value = next
      }
      write()
      block.update.push(write)
      return
    }
    if (name === "checked") {
      const field = element as HTMLInputElement
      const write = () => {
        field.checked = !!look()
      }
      write()
      block.update.push(write)
      return
    }
    const write = (next: unknown) => {
      if (name === "style") {
        element.style.cssText = shown(next)
        element.toggleAttribute("data-scrolls", /auto|scroll/.test(element.style.overflowX + element.style.overflowY))
        return
      }
      if (SWITCH.test(name)) return element.toggleAttribute(name, next === "" || !!next)
      const said = typeof next === "boolean" && /^(?:aria|data)-/.test(name) ? String(next) : next
      if (said == null || typeof said === "boolean") return element.removeAttribute(name)
      element.setAttribute(name, String(said))
    }
    if (typeof value === "string") write(value)
    else keep(block, look, write)
  }

  const listen = (element: HTMLElement, name: string, path: number, block: Block) => {
    // React's onChange, which the boards are written for, is every keystroke in a text box.
    const typed =
      name === "change" &&
      FIELD.test(element.localName) &&
      !/^(?:checkbox|radio)$/.test((element as HTMLInputElement).type)
    const type = typed ? "input" : name
    element.addEventListener(type, (event) => {
      const handler = read(block.scope, path)
      inEvent = true
      if (typeof handler === "function") handler(event)
      if (type === "input" || type === "change") plan()
      inEvent = false
    })
    // Every handler an event passes on its way up belongs to the same picture, so the board is drawn again when the
    // event reaches the shadow root rather than between two of them.
    if (heard.has(type)) return
    heard.add(type)
    root.addEventListener(type, () => flush())
  }

  const plan = () => {
    if (waiting || gone) return
    waiting = true
    if (inEvent) window.setTimeout(flush)
    else queueMicrotask(flush)
  }
  const flush = () => {
    if (!waiting || gone) return
    waiting = false
    const focused = root.activeElement
    const old = before
    const after = done
    before = logic.state
    done = []
    refresh(top, logic.renderVals())
    logic.componentDidUpdate?.(logic.props, old)
    for (const run of after) run()
    if (focused && !focused.isConnected) options.onFocusLost?.()
  }

  class DCLogic implements BoardLogic {
    props: Values
    state: Values = {}
    constructor(props: Values) {
      this.props = props
    }
    setState(update: Values | ((state: Values, props: Values) => Values | null) | null, then?: () => void) {
      const next = typeof update === "function" ? update(this.state, this.props) : update
      this.state = { ...this.state, ...next }
      this.forceUpdate(then)
    }
    forceUpdate(then?: () => void) {
      if (then) done.push(then)
      plan()
    }
    renderVals(): Values {
      return {}
    }
  }

  const later = (run: () => void, wait?: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id)
      run()
    }, wait)
    timers.add(id)
    return id
  }
  const cancel = (id?: number) => {
    window.clearTimeout(id)
    if (id !== undefined) timers.delete(id)
  }
  const quiet = () => {
    logic?.componentWillUnmount?.()
    for (const id of timers) window.clearTimeout(id)
    timers.clear()
  }
  // A demo has no network: a request simply never answers.
  const Component = board.logic(DCLogic, root, later, cancel, () => new Promise<never>(() => {}))
  const begin = (props: Values = {}, state: Values = {}) => {
    logic = new Component({ ...board.props, ...props })
    logic.state = before = { ...logic.state, ...state }
    return logic.renderVals()
  }

  const top = open(board.tree, begin(options.props, options.state), root, null, false)
  const appWindow = findWindow(root)
  appWindow.dataset.window = ""
  appWindow.tabIndex = -1
  skipped.add(appWindow)
  logic!.componentDidMount?.()

  return {
    board,
    root,
    window: appWindow,
    get logic() {
      return logic
    },
    restart(props, state) {
      quiet()
      waiting = false
      done = []
      const focused = root.activeElement
      refresh(top, begin(props, state))
      logic.componentDidMount?.()
      if (focused && !focused.isConnected) options.onFocusLost?.()
    },
    setState: (state) => logic.setState(state),
    flush,
    tabbable(on) {
      inTabOrder = on
      for (const element of root.querySelectorAll<HTMLElement>(FOCUSABLE))
        if (!skipped.has(element)) element.tabIndex = on ? 0 : -1
    },
    destroy() {
      gone = true
      quiet()
      root.replaceChildren()
      root.adoptedStyleSheets = []
    },
  }
}

const FOCUSABLE = "a,button,input,textarea,select,[tabindex]"

function shown(value: unknown) {
  return value == null || typeof value === "boolean" ? "" : String(value)
}

/** The one rounded box with a max-width, a min-height and a z-index of 1: every board draws its app window that way. */
function findWindow(root: ShadowRoot) {
  const found = Array.from(root.querySelectorAll<HTMLElement>("div")).find(
    (item) =>
      item.style.zIndex === "1" && item.style.maxWidth && item.style.minHeight && item.style.borderRadius === "12px",
  )
  if (!found) throw new Error("The board has no app window")
  return found
}
