// What Vector runs inside a page while the user picks an element on it in Preview. As in browser-page.ts, each export
// is a self-contained function: it goes into the page with toString(), so it reads nothing from module scope, and it
// takes the page's window as its first argument. All but componentOf run in an isolated JavaScript world, which shares
// the page's DOM but not its globals: a page cannot replace the functions they call or reach what they keep. Nothing
// here can call Vector. The desktop asks, and gets plain data back.
//
// The desktop takes the pointer and the keyboard from the page while picking (preview-picker.ts), so the page sees no
// click; the listeners here are a second stop for input the desktop's hooks do not cover, such as touch.
//
// A form's or a document's named elements shadow its own properties in every world (<img name="createElement">), so
// everything read of the page goes through the DOM's prototypes.

export type PageTarget = { label: string; width: number; height: number; secret: boolean }
export type PathStep = { kind: "frame" | "shadow" | "element"; selector: string }
export type PageElement = {
  page: string
  title: string
  label: string
  /** From the page's document to the element, through the frames and shadow roots around it. */
  path: PathStep[]
  box: { x: number; y: number; width: number; height: number }
  viewport: { width: number; height: number; scrollX: number; scrollY: number }
  attributes: { name: string; value: string }[]
  text: string
  styles: { name: string; value: string }[]
  html: string
}
export type PageComponent = { framework: string; name?: string; parents: string[]; file?: string; line?: number }
export type Clip = { x: number; y: number; width: number; height: number }

type Move = "parent" | "child" | "previous" | "next"
type Picker = {
  at(x: number, y: number): PageTarget | undefined
  move(way: Move): PageTarget | undefined
  /** What is outlined, which the pointer moving on no longer changes until it is told of again. */
  hold(): PageTarget | undefined
  read(): PageElement | undefined
  /** Hides Vector's outline and everything typed into fields, for a picture of the element. */
  cover(): Promise<Clip | undefined>
  uncover(): void
  stop(): void
}
type Field = {
  type?: string | null
  autocomplete?: string | null
  name?: string | null
  id?: string | null
  textSecurity?: string | null
}

/** Starts picking on this page. Starting again replaces what an earlier start left. */
export function installPicker(win: Window, isCredentialField: (field: Field) => boolean) {
  const holder = win as unknown as { __vectorPicker?: Picker }
  holder.__vectorPicker?.stop()

  const inherited = (owner: object, key: string): PropertyDescriptor =>
    Object.getOwnPropertyDescriptor(owner, key) ?? inherited(Object.getPrototypeOf(owner), key)
  const get = <T>(target: object, key: string) => inherited(Object.getPrototypeOf(target), key).get!.call(target) as T
  const call = <T>(target: object, key: string, ...input: unknown[]) =>
    (inherited(Object.getPrototypeOf(target), key).value as (...input: unknown[]) => unknown).apply(target, input) as T
  const attribute = (element: Element, name: string) => call<string | null>(element, "getAttribute", name)
  const tagOf = (element: Element) => get<string>(element, "localName")
  const rootOf = (node: Node) => call<Node>(node, "getRootNode")
  const viewOf = (node: Node) =>
    get<(Window & typeof globalThis) | null>(get<Document>(node, "ownerDocument"), "defaultView")
  const styleOf = (element: Element) => (viewOf(element) ?? win).getComputedStyle(element)
  const isElement = (node: unknown): node is Element =>
    typeof node === "object" && node !== null && get<number>(node as Node, "nodeType") === 1
  // A cut through a word leaves the whole word out: of a token, the desktop would not know a first part to mask it.
  const PART = /[\w.~+=-]+$/
  const cut = (value: string, most: number) => {
    if (value.length <= most) return value
    const kept = value.slice(0, most)
    return `${PART.test(value[most]!) ? kept.replace(PART, "") : kept}…`
  }

  const top = win.document
  const root = get<Element>(top, "documentElement")
  const make = (tag: string) => call<HTMLElement>(top, "createElement", tag)
  const paint = (element: HTMLElement, styles: Record<string, string>) =>
    Object.entries(styles).forEach(([name, value]) => element.style.setProperty(name, value, "important"))

  // The outline and its label live in a closed shadow root in the page's top layer, over its dialogs and menus. Styles
  // are set as properties, which every content security policy allows.
  const host = make("div")
  host.setAttribute("popover", "manual")
  host.setAttribute("aria-hidden", "true")
  paint(host, {
    all: "initial",
    position: "fixed",
    inset: "0 auto auto 0",
    width: "100vw",
    height: "100vh",
    "max-width": "none",
    "max-height": "none",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
    overflow: "hidden",
    display: "block",
    visibility: "visible",
    opacity: "1",
    "pointer-events": "none",
    "z-index": "2147483647",
  })
  const shadow = host.attachShadow({ mode: "closed" })
  const probe = make("div")
  paint(probe, { position: "absolute", left: "0", top: "0", width: "100px", height: "100px", visibility: "hidden" })
  const outline = make("div")
  paint(outline, {
    position: "absolute",
    "box-sizing": "border-box",
    border: "2px solid #8b6cf0",
    "border-radius": "2px",
    background: "rgba(139, 108, 240, 0.16)",
    "box-shadow": "0 0 0 1px rgba(255, 255, 255, 0.55)",
    display: "none",
  })
  const tip = make("div")
  paint(tip, {
    position: "absolute",
    "box-sizing": "border-box",
    "max-width": "min(420px, calc(100vw - 8px))",
    padding: "3px 7px",
    "border-radius": "5px",
    background: "#241c34",
    color: "#ffffff",
    "box-shadow": "0 1px 6px rgba(0, 0, 0, 0.4)",
    font: "500 12px/16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    "white-space": "nowrap",
    overflow: "hidden",
    "text-overflow": "ellipsis",
    display: "none",
  })
  shadow.append(probe, outline, tip)

  const raise = () => {
    // The page can take the outline away with the rest of its document; it goes back in with the next element.
    if (!host.isConnected) call(root, "appendChild", host)
    try {
      if (host.matches(":popover-open")) host.hidePopover()
      host.showPopover()
    } catch {
      // No top layer here: the outline still shows, over everything but the page's own dialogs.
    }
  }

  const state: {
    current?: Element
    pointer?: { x: number; y: number }
    /** The way down from the current element, back to where the parent key was first pressed. */
    trail: Element[]
    layer?: Element | null
    drawn: string
    frame: number
    covering: boolean
    undo: (() => void)[]
  } = { trail: [], drawn: "", frame: 0, covering: false, undo: [] }

  const frameDocument = (element: Element) => {
    if (tagOf(element) !== "iframe" && tagOf(element) !== "frame") return undefined
    try {
      return get<Document | null>(element, "contentDocument") ?? undefined
    } catch {
      return undefined
    }
  }
  const frameElement = (view: Window | null) => {
    try {
      return view && view !== win ? (view.frameElement ?? undefined) : undefined
    } catch {
      return undefined
    }
  }
  const rectOf = (element: Element) => call<DOMRect>(element, "getBoundingClientRect")
  // Where a frame's own viewport starts in the document around it, and how much that document scales it.
  const frameOrigin = (frame: Element) => {
    const rect = rectOf(frame)
    const wide = get<number>(frame, "offsetWidth")
    const high = get<number>(frame, "offsetHeight")
    const scaleX = wide > 0 ? rect.width / wide : 1
    const scaleY = high > 0 ? rect.height / high : 1
    const style = styleOf(frame)
    return {
      x: rect.left + (get<number>(frame, "clientLeft") + (parseFloat(style.paddingLeft) || 0)) * scaleX,
      y: rect.top + (get<number>(frame, "clientTop") + (parseFloat(style.paddingTop) || 0)) * scaleY,
      scaleX,
      scaleY,
    }
  }
  // An element's box in the top document's viewport, through every frame it is in.
  const boxOf = (element: Element) => {
    const rect = rectOf(element)
    const box = { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
    for (let frame = frameElement(viewOf(element)); frame; frame = frameElement(viewOf(frame))) {
      const origin = frameOrigin(frame)
      box.x = origin.x + box.x * origin.scaleX
      box.y = origin.y + box.y * origin.scaleY
      box.width *= origin.scaleX
      box.height *= origin.scaleY
    }
    return box
  }

  // The deepest element at a point: into open shadow roots and frames of the page's own origin. A frame of another
  // origin is picked as a frame, since nothing in it can be read.
  const hit = (x: number, y: number) => {
    const at = { x, y, root: top as Document | ShadowRoot }
    const found: { element?: Element } = {}
    for (let depth = 0; depth < 100; depth++) {
      const next = call<Element | null>(at.root, "elementFromPoint", at.x, at.y)
      if (!next || next === host || next === found.element || rootOf(next) !== at.root) break
      found.element = next
      const inside = get<ShadowRoot | null>(next, "shadowRoot")
      if (inside) {
        at.root = inside
        continue
      }
      const inner = frameDocument(next)
      if (!inner) break
      guard(get<Window | null>(inner, "defaultView"))
      const origin = frameOrigin(next)
      at.x = (at.x - origin.x) / origin.scaleX
      at.y = (at.y - origin.y) / origin.scaleY
      at.root = inner
    }
    return found.element
  }

  const UNSEEN = new Set([
    "base",
    "head",
    "link",
    "meta",
    "noscript",
    "param",
    "script",
    "source",
    "style",
    "template",
    "title",
    "track",
    "wbr",
  ])
  const childrenOf = (node: Element | ShadowRoot) => Array.from(get<HTMLCollection>(node, "children"))
  // The children the arrow keys reach: rendered ones, with a slot or a display: contents wrapper standing for its own.
  const stepsInto = (element: Element): Element[] => {
    const inner = frameDocument(element)
    if (inner) {
      const body = get<Element | null>(inner, "body")
      return body ? [body] : []
    }
    const inside = get<ShadowRoot | null>(element, "shadowRoot")
    const assigned = tagOf(element) === "slot" ? call<Element[]>(element, "assignedElements", { flatten: true }) : []
    return (assigned.length > 0 ? assigned : childrenOf(inside ?? element)).flatMap((child) => {
      if (child === host || UNSEEN.has(tagOf(child))) return []
      const style = styleOf(child)
      if (style.display === "none") return []
      if (style.display === "contents") return stepsInto(child)
      const rect = rectOf(child)
      return style.visibility !== "hidden" && (rect.width > 0 || rect.height > 0) ? [child] : []
    })
  }
  const parentOf = (element: Element): Element | undefined => {
    const parent = get<Element | null>(element, "parentElement")
    const above = parent ?? shadowHost(rootOf(element)) ?? frameElement(viewOf(element))
    if (!above) return undefined
    return styleOf(above).display === "contents" ? parentOf(above) : above
  }
  const shadowHost = (node: Node) =>
    get<number>(node, "nodeType") === 11 && "host" in node ? (node as ShadowRoot).host : undefined

  const classesOf = (element: Element) =>
    (attribute(element, "class") ?? "").split(/\s+/).filter((name) => /^-?[A-Za-z_][\w-]*$/.test(name))
  // Names a build writes, which change with the next one: hashes, and the counters of component libraries.
  const generated = (name: string) =>
    /^(?:css|sc|jsx|jss|emotion|svelte|astro|_ngcontent|data-v)-/.test(name) ||
    /^(?::r|«|_r_|radix-|headlessui-|react-aria|mui-|ember|downshift-|cdk-)/.test(name) ||
    /\d{4,}/.test(name) ||
    name
      .split(/[-_]+/)
      .some((word) => word.length >= 5 && /\d/.test(word) && /[A-Za-z]/.test(word) && !/^[A-Za-z]+\d{1,2}$/.test(word))
  const idOf = (element: Element) => attribute(element, "id") ?? ""
  const labelOf = (element: Element) => {
    const id = idOf(element)
    const name = classesOf(element).find((item) => !generated(item)) ?? classesOf(element)[0]
    const label = `${tagOf(element)}${id ? `#${id}` : name ? `.${name}` : ""}`.replace(/\s+/g, " ")
    return label.length > 60 ? `${label.slice(0, 60)}…` : label
  }

  const describeField = (element: Element) => ({
    type: attribute(element, "type"),
    autocomplete: attribute(element, "autocomplete"),
    name: attribute(element, "name"),
    id: attribute(element, "id"),
    textSecurity: styleOf(element).getPropertyValue("-webkit-text-security"),
  })
  const FIELDS = new Set(["input", "textarea", "select"])
  const secretField = (element: Element) => {
    const field = FIELDS.has(tagOf(element)) ? element : editorOf(element)
    return !!field && isCredentialField(describeField(field))
  }
  // Where a person types or chooses: editors, the fields a page builds itself, and code editors, which keep their text
  // beside the field that takes the keys.
  const EDITORS = [
    '[contenteditable]:not([contenteditable="false" i])',
    ...["textbox", "searchbox", "spinbutton", "combobox", "listbox"].map((role) => `[role~="${role}" i]`),
    ".monaco-editor",
    ".CodeMirror",
    ".ace_editor",
  ].join()
  // The editor an element is, or is in: what stands in one was typed, whichever of its elements holds it, and also in a
  // shadow root or a frame of its own.
  const editorOf = (element: Element): Element | undefined => {
    const found = call<Element | null>(element, "closest", EDITORS)
    if (found) return found
    const above = shadowHost(rootOf(element)) ?? frameElement(viewOf(element))
    return above && editorOf(above)
  }
  // A document in design mode is an editor as a whole, and so is what a style makes one; no attribute says so.
  const editable = (element: Element) =>
    editorOf(element) !== undefined ||
    get<string>(get<Document>(element, "ownerDocument"), "designMode") === "on" ||
    styleOf(element).getPropertyValue("-webkit-user-modify").startsWith("read-write")
  // In an editor or a list of choices, an element's names and addresses were typed or chosen as its text was.
  const entered = (element: Element) =>
    tagOf(element) === "option" ||
    tagOf(element) === "optgroup" ||
    call<boolean>(element, "matches", '[role~="option" i]') ||
    (editable(element) && editorOf(element) !== element)

  const target = (): PageTarget | undefined => {
    if (!state.current) return undefined
    const box = boxOf(state.current)
    return {
      label: labelOf(state.current),
      width: Math.round(box.width),
      height: Math.round(box.height),
      secret: secretField(state.current),
    }
  }

  const draw = () => {
    if (state.covering) return
    if (state.current && !state.current.isConnected) state.current = undefined
    const found = target()
    if (!state.current || !found) {
      if (state.drawn) [outline, tip].forEach((element) => paint(element, { display: "none" }))
      state.drawn = ""
      return
    }
    const box = boxOf(state.current)
    const layer = call<Element | null>(state.current, "closest", "dialog[open], [popover]")
    if (layer !== state.layer || !host.isConnected) raise()
    state.layer = layer
    // The page can zoom its root element, which scales this overlay with it: what 100px measures undoes that.
    const unit = probe.getBoundingClientRect()
    const scale = unit.width / 100 || 1
    const next = [box.x, box.y, box.width, box.height, scale, unit.left, unit.top, win.innerWidth, found.label].join()
    if (next === state.drawn) return
    state.drawn = next
    const place = (value: number) => `${value / scale}px`
    paint(outline, {
      display: "block",
      left: place(box.x - unit.left),
      top: place(box.y - unit.top),
      width: place(box.width),
      height: place(box.height),
    })
    tip.textContent = found.secret
      ? `${found.label} · Vector never reads this field`
      : `${found.label}  ${found.width} × ${found.height}`
    paint(tip, { display: "block", left: "0px", top: "0px", zoom: String(1 / scale) })
    const size = tip.getBoundingClientRect()
    const above = box.y - size.height - 6
    const below = box.y + box.height + 6
    const y = above >= 2 ? above : below + size.height <= win.innerHeight - 2 ? below : Math.max(2, box.y + 4)
    const x = Math.max(4, Math.min(box.x, win.innerWidth - size.width - 4))
    paint(tip, { left: `${x - unit.left}px`, top: `${y - unit.top}px` })
  }

  // The page scrolls, moves and rebuilds itself under the pointer; the outline follows on every frame it draws.
  const follow = () => {
    if (state.pointer && !state.covering) state.current = hit(state.pointer.x, state.pointer.y)
    draw()
    state.frame = win.requestAnimationFrame(follow)
  }

  const BLOCKED = [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "click",
    "dblclick",
    "auxclick",
    "contextmenu",
    "touchstart",
    "touchend",
    "dragstart",
    "submit",
  ]
  const block = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const guarded = new Set<Window>()
  const guard = (view: Window | null) => {
    if (!view || guarded.has(view)) return
    guarded.add(view)
    BLOCKED.forEach((type) => view.addEventListener(type, block, { capture: true, passive: false }))
  }

  const wide = (value: string) => value.replace(/\s+/g, " ").trim()
  const address = (value: string) => {
    if (/^javascript:/i.test(value.trim())) return "javascript:…"
    if (/^(?:data|blob):/i.test(value.trim()))
      return `${value
        .trim()
        .slice(0, value.trim().search(/[,;]|$/))
        .slice(0, 40)}…`
    return value.replace(/[?#].*$/s, "").replace(/^(\s*(?:[a-z][a-z0-9+.-]*:)?\/\/)[^/@]*@/i, "$1")
  }
  const ADDRESSES = new Set(["href", "src", "action", "formaction", "poster", "cite", "data"])
  const KEPT = new Set([
    "id",
    "class",
    "role",
    "type",
    "name",
    "alt",
    "title",
    "placeholder",
    "for",
    "target",
    "rel",
    "method",
    "tabindex",
    "disabled",
    "readonly",
    "required",
    "multiple",
    "hidden",
    "open",
    "lang",
    "dir",
    "colspan",
    "rowspan",
    "scope",
    "slot",
    "part",
    "popover",
    "popovertarget",
    "contenteditable",
    "loading",
    "viewBox",
  ])
  // Attributes that say what an element is. The rest stay on the page: values, handlers, styles and whatever data
  // a page keeps in attributes of its own.
  const attributesOf = (element: Element) => {
    const own = entered(element)
    return call<string[]>(element, "getAttributeNames").flatMap((name) => {
      const value = attribute(element, name) ?? ""
      if (own && !["id", "class", "role", "type"].includes(name)) return []
      if (ADDRESSES.has(name)) return [{ name, value: cut(address(value), 200) }]
      const kept =
        KEPT.has(name) ||
        /^data-(?:testid|test|test-id|cy|qa|state|slot|component|variant|size|side|align|orientation)$/.test(name) ||
        (name.startsWith("aria-") && name !== "aria-valuenow" && name !== "aria-valuetext")
      return kept ? [{ name, value: cut(wide(value), name === "class" ? 300 : 200) }] : []
    })
  }

  const SKIPPED = new Set([
    ...UNSEEN,
    "textarea",
    "select",
    "option",
    "datalist",
    "input",
    "iframe",
    "frame",
    "object",
    "embed",
  ])
  const INLINE = new Set([
    "a",
    "abbr",
    "b",
    "code",
    "em",
    "i",
    "kbd",
    "label",
    "mark",
    "s",
    "small",
    "span",
    "strong",
    "sub",
    "sup",
    "time",
    "u",
  ])
  const contentOf = (element: Element | ShadowRoot) => {
    if (!("host" in element) && tagOf(element as Element) === "slot") {
      const assigned = call<Node[]>(element, "assignedNodes", { flatten: true })
      if (assigned.length > 0) return assigned
    }
    return Array.from(get<NodeList>(element, "childNodes"))
  }
  // Whether the page draws an element. One that is only invisible counts: what is in it can be visible.
  const drawnAt = (element: Element): boolean => {
    const display = styleOf(element).display
    if (display !== "contents") return call<boolean>(element, "checkVisibility", { opacityProperty: true })
    const above = parentOf(element)
    return !above || drawnAt(above)
  }
  // Whether the user sees the words that stand in an element itself.
  const worded = (element: Element) => {
    const style = styleOf(element)
    return (
      style.visibility === "visible" &&
      style.getPropertyValue("content-visibility") !== "hidden" &&
      !(tagOf(element) === "details" && !call<boolean>(element, "hasAttribute", "open")) &&
      drawnAt(element)
    )
  }
  // What a reader sees in the element, without what anyone typed into it.
  const textOf = (element: Element) => {
    const out: string[] = []
    const budget = { left: 4_000 }
    const walk = (within: Element) => {
      const words = worded(within)
      for (const child of contentOf(get<ShadowRoot | null>(within, "shadowRoot") ?? within)) {
        if (budget.left <= 0) return
        if (get<number>(child, "nodeType") === 3) {
          if (!words) continue
          const value = get<string>(child, "nodeValue") ?? ""
          out.push(value)
          budget.left -= value.length
          continue
        }
        if (!isElement(child) || SKIPPED.has(tagOf(child)) || editable(child)) continue
        if (!drawnAt(child)) continue
        const apart = !styleOf(child).display.startsWith("inline")
        if (apart) out.push("\n")
        walk(child)
        if (apart) out.push("\n")
      }
    }
    if (!SKIPPED.has(tagOf(element)) && !editable(element)) walk(element)
    return cut(
      out
        .join("")
        .replace(/[^\S\n]+/g, " ")
        .replace(/ ?\n[\n ]*/g, "\n")
        .trim(),
      1_000,
    )
  }

  // Elements shown without what is in them: drawings, other pages, and fields, whose choices can be the user's own.
  const CLOSED = new Set([
    "svg",
    "iframe",
    "textarea",
    "select",
    "optgroup",
    "option",
    "datalist",
    "canvas",
    "video",
    "audio",
    "object",
  ])
  const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  // The element's HTML as an outline: the attributes above, visible structure and text, and nothing anyone typed.
  const htmlOf = (element: Element) => {
    const VOID = new Set(["area", "br", "col", "embed", "hr", "img", "input", "source", "track", "wbr"])
    const out: string[] = []
    const budget = { left: 5_000 }
    const add = (depth: number, value: string) => {
      out.push(`${"  ".repeat(Math.min(depth, 12))}${value}`)
      budget.left -= value.length + depth
    }
    const open = (node: Element) =>
      `<${tagOf(node)}${attributesOf(node)
        .map((item) =>
          item.value ? ` ${item.name}="${escaped(item.value).replace(/"/g, "&quot;")}"` : ` ${item.name}`,
        )
        .join("")}>`
    const walk = (node: Element, depth: number) => {
      if (budget.left <= 0) return
      const tag = tagOf(node)
      if (tag !== "template" && UNSEEN.has(tag)) return
      if (secretField(node)) return add(depth, "<!-- a password, code or card field, left out -->")
      if (VOID.has(tag)) return add(depth, open(node))
      // What the page hides, the user cannot see they are sending.
      if (!drawnAt(node)) return add(depth, `${open(node)}…</${tag}>`)
      if (CLOSED.has(tag) || editable(node))
        return add(
          depth,
          `${open(node)}${["svg", "select", "optgroup", "option", "datalist"].includes(tag) || editable(node) ? "…" : ""}</${tag}>`,
        )
      const inside = get<ShadowRoot | null>(node, "shadowRoot")
      const content = Array.from(get<NodeList>(node, "childNodes")).filter(
        (child) => get<number>(child, "nodeType") === 1 || wide(get<string | null>(child, "nodeValue") ?? "") !== "",
      )
      const seen = worded(node)
      // Beside a shadow root, only what one of its slots takes is drawn.
      const wordsOf = (child: Node) =>
        seen && (!inside || get<Element | null>(child, "assignedSlot"))
          ? escaped(cut(wide(get<string>(child, "nodeValue") ?? ""), 300))
          : "…"
      if (content.length === 0 && !inside) return add(depth, `${open(node)}</${tag}>`)
      if (content.every((child) => get<number>(child, "nodeType") === 3) && !inside)
        return add(
          depth,
          `${open(node)}${seen ? escaped(cut(wide(content.map((child) => get<string>(child, "nodeValue")).join(" ")), 300)) : "…"}</${tag}>`,
        )
      add(depth, open(node))
      if (inside) {
        add(depth + 1, `<template shadowrootmode="open">`)
        childrenOf(inside).forEach((child) => walk(child, depth + 2))
        add(depth + 1, `</template>`)
      }
      for (const [index, child] of content.entries()) {
        if (budget.left <= 0) {
          add(depth + 1, `<!-- ${content.length - index} more left out -->`)
          break
        }
        const type = get<number>(child, "nodeType")
        if (type === 3) add(depth + 1, wordsOf(child))
        if (type === 1) walk(child as Element, depth + 1)
      }
      add(depth, `</${tag}>`)
    }
    walk(element, 0)
    return cut(out.join("\n"), 6_000)
  }

  const CHILD_LAYOUT = new Set(["flex", "inline-flex", "grid", "inline-grid"])
  const styles = (element: Element) => {
    const style = styleOf(element)
    const parent = parentOf(element)
    // A picture's address goes as every other one does, without its query.
    const value = (name: string) =>
      cut(
        wide(style.getPropertyValue(name)).replace(
          /url\("((?:[^"\\]|\\.)*)"\)/g,
          (_, found: string) => `url("${address(found)}")`,
        ),
        160,
      )
    const same = (names: string[]) => new Set(names.map(value)).size === 1
    const layout = style.display
    const names = [
      "display",
      "position",
      ...(style.position === "static" ? [] : ["top", "right", "bottom", "left"]),
      "z-index",
      "float",
      "box-sizing",
      "min-width",
      "max-width",
      "min-height",
      "max-height",
      "margin",
      "padding",
      ...(layout.includes("flex") ? ["flex-direction", "flex-wrap"] : []),
      ...(layout.includes("grid") ? ["grid-template-columns", "grid-template-rows"] : []),
      ...(CHILD_LAYOUT.has(layout) ? ["justify-content", "align-items", "gap"] : []),
      ...(parent && CHILD_LAYOUT.has(styleOf(parent).display) ? ["flex", "align-self", "justify-self", "order"] : []),
      "overflow",
      "color",
      "background-color",
      "background-image",
      ...(same(["border-top", "border-right", "border-bottom", "border-left"])
        ? ["border-top"]
        : ["border-top", "border-right", "border-bottom", "border-left"]),
      "border-radius",
      "box-shadow",
      "opacity",
      "font-family",
      "font-size",
      "font-weight",
      "line-height",
      "letter-spacing",
      "text-align",
      "text-transform",
      "text-decoration-line",
      "white-space",
      "transform",
      "filter",
    ]
    // Values that say nothing about how the element looks, so the ones that do stand out.
    const PLAIN = new Set([
      "",
      "none",
      "normal",
      "auto",
      "0px",
      "static",
      "visible",
      "rgba(0, 0, 0, 0)",
      "0 1 auto",
      "content-box",
    ])
    const EXPECTED: Record<string, string> = {
      opacity: "1",
      "font-weight": "400",
      "text-align": "start",
      "white-space": "normal",
      order: "0",
    }
    return names.flatMap((name) => {
      const found = value(name)
      if (name !== "display" && (PLAIN.has(found) || EXPECTED[name] === found || /^0px none/.test(found))) return []
      const whole = name === "border-top" && !names.includes("border-right")
      return [{ name: whole ? "border" : name, value: found }]
    })
  }

  // A selector that finds this element alone in its document or shadow root, by names a person gave it where it can.
  const selectorIn = (element: Element): string => {
    const within = rootOf(element) as Document | ShadowRoot
    const css = (viewOf(element) ?? (win as Window & typeof globalThis)).CSS
    const alone = (selector: string) => {
      const found = call<NodeList>(within, "querySelectorAll", selector)
      return found.length === 1 && found[0] === element
    }
    const quoted = (value: string) => `"${value.replace(/["\\]/g, "\\$&")}"`
    const named = (node: Element) => {
      const tag = css.escape(tagOf(node))
      const id = idOf(node)
      const own = entered(node)
      // No address whose sign-in, query or script would be in the selector then.
      const plain = (name: string) => {
        const value = own ? null : attribute(node, name)
        return value && value.length <= 80 && !/[\n?#]/.test(value) && value === address(value) ? value : undefined
      }
      const classes = classesOf(node).filter((name) => !generated(name))
      return [
        ...(id && !generated(id) ? [`#${css.escape(id)}`] : []),
        ...["data-testid", "data-test", "data-test-id", "data-cy", "data-qa"].flatMap((name) => {
          const value = plain(name)
          return value ? [`[${name}=${quoted(value)}]`] : []
        }),
        ...["name", "aria-label", "href", "for", "alt"].flatMap((name) => {
          const value = plain(name)
          return value && !(name === "name" && generated(value)) ? [`${tag}[${name}=${quoted(value)}]`] : []
        }),
        ...classes.slice(0, 6).map((name) => `${tag}.${css.escape(name)}`),
        ...(classes.length > 1
          ? [
              `${tag}${classes
                .slice(0, 3)
                .map((name) => `.${css.escape(name)}`)
                .join("")}`,
            ]
          : []),
        ...(["main", "header", "footer", "nav", "form", "h1", "body", "html"].includes(tagOf(node)) ? [tag] : []),
      ]
    }
    const own = named(element).find(alone)
    if (own) return own
    // Otherwise the way down from the nearest ancestor that has such a name.
    const step = (node: Element) => {
      const tag = css.escape(tagOf(node))
      const parent = get<Element | null>(node, "parentElement") ?? shadowHost(rootOf(node))
      const siblings = (
        parent ? childrenOf((get<Element | null>(node, "parentElement") ?? rootOf(node)) as Element) : [node]
      ).filter((item) => tagOf(item) === tagOf(node))
      return siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag
    }
    const steps = [step(element)]
    for (
      let node = get<Element | null>(element, "parentElement");
      node && steps.length < 40;
      node = get<Element | null>(node, "parentElement")
    ) {
      const above = named(node).find((name) => alone(`${name} > ${steps.join(" > ")}`))
      if (above) return `${above} > ${steps.join(" > ")}`
      steps.unshift(step(node))
    }
    return steps.join(" > ")
  }
  const pathTo = (element: Element): PathStep[] => {
    const steps: PathStep[] = [{ kind: "element", selector: selectorIn(element) }]
    for (let node: Element | undefined = element; node && steps.length < 20; ) {
      const above: Element | undefined = shadowHost(rootOf(node))
      const frame: Element | undefined = above ? undefined : frameElement(viewOf(node))
      node = above ?? frame
      if (node) steps.unshift({ kind: above ? "shadow" : "frame", selector: selectorIn(node) })
    }
    return steps
  }

  const show = (element: Element) => {
    const box = boxOf(element)
    const out = box.x + box.width <= 0 || box.y + box.height <= 0 || box.x >= win.innerWidth || box.y >= win.innerHeight
    if (out) call(element, "scrollIntoView", { block: "nearest", inline: "nearest", behavior: "instant" })
  }

  const picker: Picker = {
    at(x, y) {
      state.trail = []
      state.pointer = x < 0 || y < 0 ? undefined : { x, y }
      state.current = state.pointer ? hit(x, y) : undefined
      draw()
      return target()
    },
    move(way) {
      state.pointer = undefined
      const from = state.current
      const next = () => {
        if (!from) {
          const focused = get<Element | null>(top, "activeElement")
          const body = get<Element | null>(top, "body")
          return (
            (focused !== body && focused !== root ? focused : undefined) ??
            call<Element | null>(top, "querySelector", "main") ??
            body
          )
        }
        if (way === "parent") {
          const above = parentOf(from)
          if (above) state.trail.push(from)
          return above
        }
        if (way === "child") {
          const back = state.trail.pop()
          return back && back.isConnected && parentOf(back) === from ? back : stepsInto(from)[0]
        }
        const above = parentOf(from)
        const siblings = above ? stepsInto(above) : []
        const sibling = siblings[siblings.indexOf(from) + (way === "next" ? 1 : -1)]
        if (sibling) state.trail = []
        return siblings.includes(from) ? sibling : undefined
      }
      state.current = next() ?? from
      if (state.current) show(state.current)
      draw()
      return target()
    },
    hold() {
      state.pointer = undefined
      return target()
    },
    read() {
      const element = state.current
      if (!element || !element.isConnected || secretField(element)) return undefined
      const box = boxOf(element)
      return {
        page: address(win.location.href),
        title: cut(wide(get<string>(top, "title")), 200),
        label: labelOf(element),
        path: pathTo(element),
        box: {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        },
        viewport: {
          width: win.innerWidth,
          height: win.innerHeight,
          scrollX: Math.round(win.scrollX),
          scrollY: Math.round(win.scrollY),
        },
        attributes: attributesOf(element),
        text: textOf(element),
        styles: styles(element),
        html: htmlOf(element),
      }
    },
    async cover() {
      const element = state.current
      if (!element || !element.isConnected) return undefined
      // A frame of another site is a page of its own, which the user did not open here: no picture of it.
      if (tagOf(element) === "iframe" && !frameDocument(element)) return undefined
      const box = boxOf(element)
      const left = Math.max(0, Math.floor(box.x) - 8)
      const above = Math.max(0, Math.floor(box.y) - 8)
      const clip = {
        x: left,
        y: above,
        width: Math.min(win.innerWidth, Math.ceil(box.x + box.width) + 8) - left,
        height: Math.min(win.innerHeight, Math.ceil(box.y + box.height) + 8) - above,
      }
      if (clip.width < 1 || clip.height < 1 || box.width < 1 || box.height < 1) return undefined
      state.covering = true
      paint(host, { display: "none" })
      const hide = (node: Element, styles: Record<string, string>) => {
        const own = (node as HTMLElement).style
        const had = call<boolean>(node, "hasAttribute", "style")
        const before = Object.keys(styles).map(
          (name) => [name, own.getPropertyValue(name), own.getPropertyPriority(name)] as const,
        )
        paint(node as HTMLElement, styles)
        state.undo.push(() => {
          // The transition goes back last, so nothing fades back in.
          before.toReversed().forEach(([name, value, priority]) => {
            if (name === "transition") void styleOf(node).color
            own.setProperty(name, value, priority)
            if (!value) own.removeProperty(name)
          })
          // Chromium writes the attribute only when it is read, and one not yet written is emptied, not removed.
          if (!had && attribute(node, "style") !== null) call(node, "removeAttribute", "style")
        })
      }
      const BUTTONS = new Set(["button", "submit", "reset", "image", "checkbox", "radio", "hidden", "range", "color"])
      const typed = (node: Element) => {
        const tag = tagOf(node)
        if (tag === "input")
          return !BUTTONS.has((attribute(node, "type") ?? "text").toLowerCase()) && get<string>(node, "value") !== ""
        if (tag === "textarea") return get<string>(node, "value") !== ""
        // What is in an editor hidden already takes this from it, unless it has a colour of its own.
        const plain = styleOf(node).getPropertyValue("-webkit-text-fill-color") !== "rgba(0, 0, 0, 0)"
        return (
          tag === "select" ||
          (editable(node) &&
            (plain || drawnByBackground(node)) &&
            ((get<string | null>(node, "textContent") ?? "") !== "" || get(node, "shadowRoot") !== null))
        )
      }
      const drawnByBackground = (node: Element) =>
        styleOf(node).getPropertyValue("-webkit-background-clip").includes("text")
      const PASTED = new Set(["img", "video", "canvas", "object", "embed"])
      // A component that shows no shadow root can keep one closed, and whether a field is in there cannot be seen.
      const sealed = (node: Element) =>
        tagOf(node).includes("-") && call<boolean>(node, "matches", ":defined") && !get(node, "shadowRoot")
      const cleared = new Set<Element>()
      const clear = (node: Element, within: Document | ShadowRoot) => {
        hide(node, {
          transition: "none",
          color: "transparent",
          "-webkit-text-fill-color": "transparent",
          "-webkit-text-stroke-color": "transparent",
          "text-shadow": "none",
          "caret-color": "transparent",
        })
        // A background cut to the text draws it whatever its colour, also from an element around it.
        for (let above: Element | undefined = node; above; above = parentOf(above)) {
          if (cleared.has(above)) break
          cleared.add(above)
          if (drawnByBackground(above))
            hide(above, { transition: "none", "background-image": "none", "background-color": "transparent" })
        }
        recolour(within, node)
      }
      // A page gives selected and highlighted text a colour of its own, which no style of the element takes from it.
      const recoloured = new Set<Document | ShadowRoot>()
      const recolour = (within: Document | ShadowRoot, node: Element) => {
        const view = viewOf(node)
        if (!view || recoloured.has(within)) return
        recoloured.add(within)
        const sheet = new view.CSSStyleSheet()
        const names = Array.from(view.CSS.highlights?.keys() ?? []).map(
          (name) => `::highlight(${view.CSS.escape(name)})`,
        )
        sheet.replaceSync(
          ["::selection", ...names]
            .map(
              (name) =>
                `:not(#v#v#v)${name}{color:transparent!important;-webkit-text-fill-color:transparent!important;-webkit-text-stroke-color:transparent!important;text-shadow:none!important}`,
            )
            .join(""),
        )
        const put = inherited(Object.getPrototypeOf(within), "adoptedStyleSheets").set!
        const sheets = () => Array.from(get<CSSStyleSheet[]>(within, "adoptedStyleSheets"))
        put.call(within, [...sheets(), sheet])
        state.undo.push(() =>
          put.call(
            within,
            sheets().filter((item) => item !== sheet),
          ),
        )
      }
      const touches = (node: Element) => {
        const at = boxOf(node)
        return (
          at.x < clip.x + clip.width &&
          at.y < clip.y + clip.height &&
          at.x + at.width > clip.x &&
          at.y + at.height > clip.y
        )
      }
      const walk = (within: Document | ShadowRoot) => {
        // Every element, however many: a page that takes too long over it gets no picture (ANSWER_MS).
        for (const node of Array.from(call<NodeListOf<Element>>(within, "querySelectorAll", "*"))) {
          const inside = get<ShadowRoot | null>(node, "shadowRoot")
          if (inside) walk(inside)
          const tag = tagOf(node)
          if (tag === "iframe" || tag === "frame") {
            const inner = frameDocument(node)
            if (inner) walk(inner)
            else if (touches(node)) hide(node, { transition: "none", visibility: "hidden" })
            continue
          }
          if (!touches(node)) continue
          if (typed(node)) clear(node, within)
          else if (PASTED.has(tag) && editable(node)) hide(node, { transition: "none", opacity: "0" })
          else if (sealed(node)) {
            // Empty, all that is seen of it is its own. Otherwise what the page put into it keeps its colour.
            const inner = childrenOf(node).map((child) => {
              const style = styleOf(child)
              const fill = style.getPropertyValue("-webkit-text-fill-color")
              return { child, fill: fill === style.color ? "currentcolor" : fill }
            })
            hide(node, {
              transition: "none",
              ...(call<boolean>(node, "matches", ":empty")
                ? { opacity: "0" }
                : { "-webkit-text-fill-color": "transparent", "text-shadow": "none" }),
            })
            inner.forEach((item) => hide(item.child, { transition: "none", "-webkit-text-fill-color": item.fill }))
          }
        }
      }
      walk(top)
      // Drawn before the desktop takes the picture. A page that draws nothing for a second still shows what is typed into
      // it, so there is no picture of it then.
      const drawn = await new Promise<boolean>((resolve) => {
        win.setTimeout(() => resolve(false), 1_000)
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve(true)))
      })
      return drawn ? clip : undefined
    },
    uncover() {
      state.undo.toReversed().forEach((undo) => undo())
      state.undo = []
      state.covering = false
      state.drawn = ""
      paint(host, { display: "block" })
    },
    stop() {
      picker.uncover()
      win.cancelAnimationFrame(state.frame)
      guarded.forEach((view) => BLOCKED.forEach((type) => view.removeEventListener(type, block, { capture: true })))
      host.remove()
      if (holder.__vectorPicker === picker) delete holder.__vectorPicker
    },
  }

  call(root, "appendChild", host)
  raise()
  guard(win)
  state.frame = win.requestAnimationFrame(follow)
  holder.__vectorPicker = picker
  return true
}

type Installed = { __vectorPicker?: Picker }

/** Points at what is under a point of the page's viewport, or at nothing when it is outside. */
export function pointAt(win: Window, x: number, y: number) {
  return (win as unknown as Installed).__vectorPicker?.at(x, y)
}

export function moveTo(win: Window, way: Move) {
  return (win as unknown as Installed).__vectorPicker?.move(way)
}

export function holdTarget(win: Window) {
  return (win as unknown as Installed).__vectorPicker?.hold()
}

export function readPicked(win: Window) {
  return (win as unknown as Installed).__vectorPicker?.read()
}

export function coverFields(win: Window) {
  return (win as unknown as Installed).__vectorPicker?.cover()
}

export function uncoverFields(win: Window) {
  ;(win as unknown as Installed).__vectorPicker?.uncover()
}

export function stopPicker(win: Window) {
  ;(win as unknown as Installed).__vectorPicker?.stop()
}

/**
 * The component that made the element and its source file, as the page's own framework keeps them on its elements in
 * development: React, Vue and Svelte do, Solid only where the app's build adds a source attribute. A production build
 * keeps neither, and then this finds nothing. This is the one function that runs in the page's own world, since that is
 * where those records are: it only reads, and what it returns is the page's word, which the desktop checks and cuts.
 */
export function componentOf(win: Window, path: PathStep[]): PageComponent | undefined {
  type Loose = Record<string, unknown> | null | undefined
  const loose = (value: unknown) =>
    typeof value === "object" || typeof value === "function" ? (value as Loose) : undefined
  const word = (value: unknown) => (typeof value === "string" && value ? value : undefined)
  const whole = (value: unknown) =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined
  try {
    const element = path.reduce<{ root?: Document | ShadowRoot | null; element?: Element | null }>(
      (at, step) => {
        const found = at.root?.querySelector(step.selector)
        return {
          element: found,
          root:
            step.kind === "shadow"
              ? found?.shadowRoot
              : step.kind === "frame"
                ? (found as HTMLIFrameElement | null)?.contentDocument
                : undefined,
        }
      },
      { root: win.document },
    ).element
    if (!element) return undefined

    const basename = (file: string | undefined) =>
      file
        ?.split(/[\\/]/)
        .at(-1)
        ?.replace(/\.\w+$/, "")
    // A stack names the file the development server served, not the line in the source, so only the file is kept.
    const served = (stack: unknown) =>
      (word(loose(stack)?.stack) ?? word(stack))?.split("\n").flatMap((line) => {
        const url = /\(?((?:https?|file|webpack-internal|turbopack|about):\/\/[^\s)]+?):\d+:\d+\)?$/.exec(
          line.trim(),
        )?.[1]
        if (!url || /node_modules|\/\.vite\/|\/_next\/|\/chunks\/|react_stack_bottom_frame/.test(line)) return []
        const file = decodeURIComponent(
          url
            .replace(/[?#].*$/, "")
            .replace(/^webpack-internal:\/\/\/(?:\([^)]*\)\/)?(?:\.\/)?/, "")
            .replace(/^turbopack:\/\/\/(?:\[project\]\/)?/, "")
            .replace(/^about:\/\/React\/[^/]*\//, "")
            .replace(/^file:\/\//, "")
            .replace(/^https?:\/\/[^/]+\/(?:@fs(?=\/))?/, ""),
        )
        return /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/.test(file) ? [file] : []
      })[0]

    const react = (node: Element): PageComponent | undefined => {
      const record = node as unknown as Record<string, unknown>
      const key = Object.keys(node).find(
        (name) => name.startsWith("__reactFiber$") || name.startsWith("__reactInternalInstance$"),
      )
      const fiber = key ? loose(record[key]) : undefined
      // Only a development build has these; a production build's component names are a minifier's.
      if (!fiber || !("_debugOwner" in fiber)) return undefined
      const nameOf = (type: unknown): string | undefined => {
        const value = loose(type)
        return value
          ? (word(value.displayName) ?? word(value.name) ?? nameOf(value.render) ?? nameOf(value.type))
          : undefined
      }
      // The components whose own code wrote the element, nearest first: a server component has no fiber, only its name.
      const names: string[] = []
      for (let owner = loose(fiber._debugOwner), depth = 0; owner && depth < 50 && names.length < 4; depth++) {
        const name = nameOf(owner.type) ?? word(owner.name)
        if (name) names.push(name)
        owner = loose(owner._debugOwner) ?? loose(owner.owner)
      }
      const source = loose(fiber._debugSource)
      return {
        framework: "React",
        name: names[0],
        parents: names.slice(1),
        file: word(source?.fileName) ?? served(fiber._debugStack),
        line: whole(source?.lineNumber),
      }
    }
    const vue = (node: Element): PageComponent | undefined => {
      const record = node as unknown as Record<string, unknown>
      const now = loose(record.__vueParentComponent)
      const old = loose(record.__vue__)
      const typeOf = (instance: Loose) => loose(now ? instance?.type : instance?.$options)
      const nameOf = (instance: Loose) => {
        const type = typeOf(instance)
        return word(type?.name) ?? word(type?.__name) ?? word(type?._componentTag) ?? basename(word(type?.__file))
      }
      const first = now ?? old
      if (!first || (!word(typeOf(first)?.__file) && !nameOf(first))) return undefined
      const names: string[] = []
      for (let instance: Loose = first, depth = 0; instance && depth < 50 && names.length < 4; depth++) {
        const name = nameOf(instance)
        if (name) names.push(name)
        instance = loose(now ? instance.parent : instance.$parent)
      }
      return { framework: "Vue", name: names[0], parents: names.slice(1), file: word(typeOf(first)?.__file) }
    }
    const svelte = (node: Element): PageComponent | undefined => {
      const at = loose(loose((node as unknown as Record<string, unknown>).__svelte_meta)?.loc)
      const file = word(at?.file)
      if (!file) return undefined
      const line = whole(at?.line)
      // Svelte 4 counts lines from zero, and is the one that also keeps a character offset.
      return {
        framework: "Svelte",
        name: basename(file),
        parents: [],
        file,
        line: line === undefined ? undefined : line + ("char" in at! ? 1 : 0),
      }
    }
    // The source attributes that development plugins write on elements (Solid's locator and others), when the app
    // itself has one.
    const marked = (node: Element): PageComponent | undefined => {
      const value = ["data-source-loc", "data-tsd-source", "data-locatorjs", "data-v-inspector"]
        .map((name) => node.getAttribute(name))
        .find((item) => item)
      const plain = value ? /^(.+?):(\d+)(?::\d+)?$/.exec(value) : undefined
      const file =
        plain?.[1] ?? node.getAttribute("data-astro-source-file") ?? node.getAttribute("data-inspector-relative-path")
      if (!file) return undefined
      const line =
        plain?.[2] ??
        node.getAttribute("data-astro-source-loc")?.split(":")[0] ??
        node.getAttribute("data-inspector-line")
      return {
        framework: "Solid$$" in win ? "Solid" : "source attribute",
        name: basename(file),
        parents: [],
        file,
        line: line ? whole(Number(line)) : undefined,
      }
    }

    // Markup a component sets as text has no record of its own; its nearest ancestor with one stands for it.
    for (let node: Element | null = element, depth = 0; node && depth < 100; depth++) {
      const found = react(node) ?? vue(node) ?? svelte(node) ?? marked(node)
      if (found && (found.name || found.file)) return found
      const inside = node.getRootNode()
      node = node.parentElement ?? (inside instanceof ShadowRoot ? inside.host : null)
    }
    return undefined
  } catch {
    return undefined
  }
}
