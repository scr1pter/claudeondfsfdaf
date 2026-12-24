// The part of board-play.ts that runs inside a board's page. `installPlayer` is handed to the page as text, so it uses
// nothing from outside itself. What it does and why is told in board-play.ts; the words used here:
//
//   press    one use of one control: a click, a word typed into a field, a key, a scroll, a drag, or waiting
//   node     a state of the board the player has been in: its logic's state, its timers, and how it got there
//   sig      the words and boxes of the window as one number; two nodes with the same sig are the same screen
//   look     the sig plus colours, borders and turned-off marks: tells a moved highlight from a dead control
//   family   presses of one kind (another row of the same list, another option of the same menu) that change the
//            same thing and bring no word and no part of the board nobody has seen yet: kept once, with a count

export type Press = {
  do: "click" | "type" | "key" | "scroll" | "drag" | "wait" | "fill"
  /** The control: its place in the board's template, and which one of the elements drawn from that place. */
  tpl: string
  at: number
  /** The text typed, the key, the way dragged, or the milliseconds waited. */
  value?: string
  /** For `fill`: every field of the form with its text. */
  fields?: { tpl: string; at: number; value: string }[]
  /** What a person would call it, and the part of the window it is in. */
  name: string
  where: string
  /** Only shows under the pointer. */
  hover?: boolean
  /** Only the keyboard gets there: the board lays the invisible layer that closes a pop-up over the pop-up itself. */
  keyboard?: boolean
}

export type Known = {
  words: string[]
  parts: string[]
  sigs: [string, string][]
  looks: string[]
  families: string[]
  probed: string[]
  effects: string[]
  frame: string[]
}

export type Found = {
  id: string
  from: string | null
  press: Press | null
  sig: string
  words: string[]
  /** What is drawn on the desktop beside or over the window. */
  over: string[]
  /** Words this screen shows and the one before it did not. */
  added: string[]
  /** Words the one before it showed and this one does not (the first twelve). */
  gone: string[]
  /** Why it counts as a screen of its own. */
  why: "start" | "words" | "part" | "first of its kind"
  /** The names of the other presses of the same kind on the screen it was opened from. */
  more: string[]
}

export type Used = {
  /** Template place, event and the name: one line per control a person can tell apart. */
  key: string
  tpl: string
  event: string
  name: string
  where: string
  frame: boolean
  presses: number
  changed: number
  /** The screens it opened first. */
  opens: string[]
  /** All it ever does is go back to the screen before: a menu row that only closes its menu. */
  closes: boolean
  /** The most telling outcome when it never changed anything. */
  note: string
}

export type Played = {
  found: Found[]
  used: Used[]
  /** `tpl:event` of every handler that ran. */
  ran: string[]
  /** `tpl` of every element that was drawn and visible at least once. */
  drawn: string[]
  known: Known
  timers: string[]
  errors: string[]
  count: {
    nodes: number
    presses: number
    same: number
    look: number
    family: number
    frame: number
    queue: number
    probes: number
    putBack: number
    putBackOff: number
  }
  /** States that drew something else when they were put back (first dozen). */
  off: string[]
  cut: string[]
}

export function installPlayer(input: { window: string; shared: string[] | null; budget: number; stage: string[] }) {
  type Handler = (event: unknown) => unknown
  type Logic = { props: unknown; state: Record<string, unknown>; __host: { forceUpdate(): void } } & Record<
    string,
    unknown
  >
  type Timer = { id: number; run: () => void; ms: number }
  type Node_ = {
    id: string
    from: string | null
    press: Press | null
    state: Record<string, unknown>
    own: Record<string, unknown>
    timers: Timer[]
    /** What was typed or ticked in fields the board's state knows nothing of. */
    loose: { tpl: string; at: number; value: string; checked: boolean }[]
    sig: string
    look: string
    words: string[]
    over: string[]
    parts: Set<string>
  }
  /** `look` is only worked out when it is asked for, before anything else is drawn. */
  type Shot = { sig: string; look: () => string; words: string[]; over: string[]; parts: Set<string> }
  type Control = {
    el: HTMLElement
    tpl: string
    at: number
    events: string[]
    name: string
    where: string
    frame: boolean
    hover: boolean
    off: boolean
  }
  const page = window as unknown as {
    ReactDOM: { flushSync(run: () => void): void }
    __playTimers: { list: Timer[]; run(): number }
    __play: unknown
  }
  const root = document.querySelector<HTMLElement>(input.window)!
  /** The desktop the window stands on. A few boards draw more on it than the window: the bar that says Vector has the mouse. */
  const desk = (() => {
    let top = root
    for (let el = root.parentElement; el; el = el.parentElement) if (el.hasAttribute("data-dc-tpl")) top = el
    return top
  })()
  const beside = () => {
    const out: HTMLElement[] = []
    for (let el = root; el !== desk; el = el.parentElement!)
      out.push(
        ...Array.from(el.parentElement!.children).filter(
          (item): item is HTMLElement => item instanceof HTMLElement && item !== el,
        ),
      )
    return out
  }
  const errors: string[] = []
  addEventListener("error", (event) => errors.push(String((event as ErrorEvent).message)))
  // Links leave the board: the press counts, the page stays.
  addEventListener("click", (event) => (event.target as Element).closest?.("a[href]") && event.preventDefault())

  // What only shows under the pointer: the board's own :hover rules again, for a class the player sets.
  const style = document.createElement("style")
  style.textContent = Array.from(document.styleSheets)
    .flatMap((sheet) => {
      try {
        return Array.from(sheet.cssRules)
      } catch {
        return []
      }
    })
    .map((rule) => rule.cssText)
    .filter((text) => text.includes(":hover") && !text.startsWith("@"))
    .map((text) => text.replaceAll(":hover", ".play-hover"))
    .join("\n")
  document.head.appendChild(style)

  const internals = (el: Element, kind: string) => {
    for (const key in el) if (key.startsWith(kind)) return (el as unknown as Record<string, unknown>)[key]
    return undefined
  }
  const logic = (() => {
    type Fiber = { return: Fiber | null; stateNode: { logic?: Logic } | null }
    let fiber = internals(root, "__reactFiber$") as Fiber | null
    while (fiber && !fiber.stateNode?.logic) fiber = fiber.return
    if (!fiber) throw new Error("no live component behind the board's window")
    return fiber.stateNode!.logic!
  })()
  const EVENTS = [
    "onClick",
    "onDoubleClick",
    "onContextMenu",
    "onChange",
    "onInput",
    "onKeyDown",
    "onKeyUp",
    "onFocus",
    "onBlur",
    "onScroll",
    "onPointerDown",
    "onPointerMove",
    "onPointerUp",
    "onMouseDown",
    "onSubmit",
  ]
  const handlers = (el: Element) => {
    const props = internals(el, "__reactProps$") as Record<string, unknown> | undefined
    return props ? EVENTS.filter((name) => typeof props[name] === "function") : []
  }
  /** Runs what the board does when a handler is called, and remembers that it was. */
  const ran = new Set<string>()
  const watch = (el: Element) => {
    const props = internals(el, "__reactProps$") as Record<string, Handler | undefined> | undefined
    const tpl = el.getAttribute("data-dc-tpl")
    if (props && tpl) for (const name of EVENTS) if (typeof props[name] === "function") ran.add(`${tpl}:${name}`)
  }

  // ------------------------------------------------------------------ state

  /** Plain data is copied, everything else (functions, elements) is kept as it is. */
  const copy = <T>(value: T): T => {
    if (Array.isArray(value)) return value.map(copy) as T
    if (value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value)))
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) as T
    if (value instanceof Set) return new Set(value) as T
    if (value instanceof Map) return new Map(value) as T
    return value
  }
  // board-shot.ts puts the stage right the way the app lays it out (a pane beside the chat, the composer at the foot).
  const stage = input.stage.map((text) => new Function(`return (${text})`)() as (selector: string) => unknown)
  // Those steps write styles the board knows nothing of, so the last ones are taken back first.
  const bent: { el: HTMLElement; wrap: string; shrink: string }[] = []
  const arrange = () => {
    for (const item of bent.splice(0)) {
      item.el.style.flexWrap = item.wrap
      item.el.style.flexShrink = item.shrink
    }
    const rows = Array.from(root.querySelectorAll<HTMLElement>('[style*="wrap"],aside'), (el) => ({
      el,
      wrap: el.style.flexWrap,
      shrink: el.style.flexShrink,
    }))
    stage.forEach((step) => step(input.window))
    bent.push(
      ...rows.filter((item) => item.el.style.flexWrap !== item.wrap || item.el.style.flexShrink !== item.shrink),
    )
  }
  const draw = () => page.ReactDOM.flushSync(() => logic.__host.forceUpdate())
  /** React has drawn what a click, a key or typing changed once the pending promises have run; the rest it puts off. */
  const settle = async (late = false) => {
    await null
    await null
    if (!late) return
    draw()
    // The board's words are changed after they are drawn (board-shot.ts, sayRepository).
    await null
    await null
  }
  const own = () =>
    Object.fromEntries(Object.entries(logic).filter(([key]) => key !== "props" && key !== "state" && key !== "__host"))
  const scrollers = () =>
    Array.from(root.querySelectorAll<HTMLElement>('[style*="overflow"]')).filter(
      (el) => el.scrollTop !== 0 || el.scrollLeft !== 0,
    )
  const letGo = () => {
    const el = document.activeElement as HTMLElement | null
    if (el && el !== document.body) el.blur()
  }
  const loose = () => {
    const seen = new Map<string, number>()
    return Array.from(
      root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[data-dc-tpl],textarea[data-dc-tpl]"),
    ).flatMap((el) => {
      const tpl = el.getAttribute("data-dc-tpl")!
      const at = seen.get(tpl) ?? 0
      seen.set(tpl, at + 1)
      const props = internals(el, "__reactProps$") as Record<string, unknown> | undefined
      if (!props || "value" in props || "checked" in props) return []
      return [{ el, tpl, at, value: el.value, checked: (el as HTMLInputElement).checked }]
    })
  }
  let current = ""
  const rewind = () => {
    for (const el of scrollers()) {
      el.scrollTop = 0
      el.scrollLeft = 0
    }
  }
  const put = (node: Node_) => {
    letGo()
    logic.state = copy(node.state)
    for (const key of Object.keys(own())) if (!(key in node.own)) delete logic[key]
    Object.assign(logic, copy(node.own))
    page.__playTimers.list = [...node.timers]
    draw()
    for (const field of loose()) {
      const was = node.loose.find((item) => item.tpl === field.tpl && item.at === field.at)
      field.el.value = was?.value ?? field.el.defaultValue
      if (field.el instanceof HTMLInputElement) field.el.checked = was?.checked ?? field.el.defaultChecked
    }
    arrange()
    rewind()
    current = node.id
  }

  // ------------------------------------------------------------------ what a person sees

  const hash = (text: string) => {
    let a = 0xdeadbeef
    let b = 0x41c6ce57
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index)
      a = Math.imul(a ^ code, 2654435761)
      b = Math.imul(b ^ code, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
  }
  type Clip = { l: number; t: number; r: number; b: number }
  /** Places are counted from the top left of each scrolled area's content, so scrolling makes no new screen. */
  const see = (skip?: { tpl: string; at: number }): Shot => {
    arrange()
    const left = skip ? find(skip) : undefined
    const boxes: string[] = []
    const shown: { el: HTMLElement; css: CSSStyleDeclaration }[] = []
    const words: string[] = []
    const parts = new Set<string>()
    const origin = root.getBoundingClientRect()
    const range = document.createRange()
    const walk = (el: HTMLElement, clip: Clip, outer: Clip, dx: number, dy: number) => {
      const css = getComputedStyle(el)
      if (css.display === "none" || css.visibility === "hidden" || css.opacity === "0") return
      const box = el.getBoundingClientRect()
      const at = { l: box.left - dx, t: box.top - dy, r: box.right - dx, b: box.bottom - dy }
      const free = css.position === "absolute" || css.position === "fixed"
      const inside = free ? outer : clip
      const part = {
        l: Math.max(at.l, inside.l),
        t: Math.max(at.t, inside.t),
        r: Math.min(at.r, inside.r),
        b: Math.min(at.b, inside.b),
      }
      const seen = part.r - part.l >= 2 && part.b - part.t >= 1
      const tpl = el.getAttribute("data-dc-tpl") ?? el.tagName
      const place = `${Math.round(at.l)},${Math.round(at.t)},${Math.round(at.r - at.l)},${Math.round(at.b - at.t)}`
      if (seen && el !== left) {
        parts.add(tpl)
        boxes.push(`${tpl}|${place}`)
        shown.push({ el, css })
      }
      if (el instanceof SVGElement) {
        if (seen) {
          boxes.push(
            hash(
              Array.from(el.querySelectorAll("*"))
                .map(
                  (item) =>
                    item.tagName +
                    [
                      "d",
                      "x",
                      "y",
                      "cx",
                      "cy",
                      "r",
                      "width",
                      "height",
                      "points",
                      "stroke-dasharray",
                      "x1",
                      "x2",
                      "y1",
                      "y2",
                    ]
                      .map((name) => item.getAttribute(name) ?? "")
                      .join(),
                )
                .join(),
            ),
          )
          el.querySelectorAll("text").forEach((item) => item.textContent?.trim() && words.push(item.textContent.trim()))
        }
        return
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (!seen || el === left) return
        if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio"))
          return void boxes.push(el.checked ? "checked" : "unchecked")
        const text = el.value || el.placeholder
        boxes.push(text)
        if (text.trim()) words.push(text.trim())
        return
      }
      const scrolls = (value: string) => value === "auto" || value === "scroll"
      let next = free ? outer : clip
      let [x, y] = [dx, dy]
      if (
        css.display !== "contents" &&
        css.display !== "inline" &&
        (css.overflowX !== "visible" || css.overflowY !== "visible")
      ) {
        const inner = {
          l: at.l + el.clientLeft,
          t: at.t + el.clientTop,
          r:
            at.l + el.clientLeft + (scrolls(css.overflowX) ? Math.max(el.scrollWidth, el.clientWidth) : el.clientWidth),
          b:
            at.t +
            el.clientTop +
            (scrolls(css.overflowY) ? Math.max(el.scrollHeight, el.clientHeight) : el.clientHeight),
        }
        const deep = scrolls(css.overflowX) || scrolls(css.overflowY)
        next = {
          l: scrolls(css.overflowX) ? inner.l : Math.max(inner.l, next.l),
          r: scrolls(css.overflowX) ? inner.r : Math.min(inner.r, next.r),
          t: scrolls(css.overflowY) ? inner.t : Math.max(inner.t, next.t),
          b: scrolls(css.overflowY) ? inner.b : Math.min(inner.b, next.b),
        }
        if (deep && !seen) return
        // A column drawn from its end (flex-direction: column-reverse) counts its content from the end.
        const back = css.flexDirection === "column-reverse" ? el.scrollHeight - el.clientHeight : 0
        x -= el.scrollLeft
        y -= el.scrollTop + back
      }
      const frame = css.position === "static" && css.transform === "none" ? outer : next
      for (const child of Array.from(el.childNodes)) {
        if (child instanceof Text) {
          const text = child.data.replace(/\s+/g, " ").trim()
          if (!text) continue
          range.selectNodeContents(child)
          const line = range.getBoundingClientRect()
          const [l, t, r, b] = [line.left - x, line.top - y, line.right - x, line.bottom - y]
          if (Math.min(r, next.r) - Math.max(l, next.l) < 2 || Math.min(b, next.b) - Math.max(t, next.t) < 2) continue
          words.push(text)
          boxes.push(`${text}|${Math.round(l)},${Math.round(t)},${Math.round(r - l)}`)
          continue
        }
        if (child instanceof HTMLElement || child instanceof SVGElement) walk(child as HTMLElement, next, frame, x, y)
      }
    }
    const all = { l: origin.left, t: origin.top, r: origin.right, b: origin.bottom }
    walk(root, all, all, 0, 0)
    const wall = desk.getBoundingClientRect()
    const inside = words.length
    for (const el of beside())
      walk(
        el,
        { l: wall.left, t: wall.top, r: wall.right, b: wall.bottom },
        { l: wall.left, t: wall.top, r: wall.right, b: wall.bottom },
        0,
        0,
      )
    const over = words.splice(inside)
    const sig = hash(boxes.join("\n"))
    const look = () =>
      hash(
        sig +
          shown
            .map(({ el, css }) =>
              [
                css.backgroundColor,
                css.color,
                css.borderTopColor,
                css.borderBottomColor,
                css.borderLeftColor,
                css.boxShadow,
                css.opacity,
                css.fontWeight,
                css.transform,
                css.backgroundImage,
                css.textDecorationLine,
                (el as HTMLButtonElement).disabled,
                el instanceof SVGElement ? el.innerHTML : "",
              ].join("|"),
            )
            .join("\n"),
      )
    return { sig, look, words, over, parts }
  }

  // ------------------------------------------------------------------ controls

  const find = (ref: { tpl: string; at: number }): HTMLElement | undefined =>
    desk.querySelectorAll<HTMLElement>(`[data-dc-tpl="${ref.tpl}"]`)[ref.at] ??
    around.find((el) => el.getAttribute("data-dc-tpl") === ref.tpl)
  /** What listens for keys around the window (Escape closes what is open). */
  const around: HTMLElement[] = []
  for (let el = root.parentElement; el; el = el.parentElement) if (handlers(el).includes("onKeyDown")) around.push(el)
  const ROLES =
    /^(button|link|tab|menuitem|menuitemradio|menuitemcheckbox|option|switch|checkbox|radio|slider|combobox|textbox|treeitem|spinbutton)$/
  const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|range|file)$/.test(el.type))
  const isControl = (el: Element) =>
    /^(button|a|input|select|textarea|summary)$/.test(el.localName) ||
    ROLES.test(el.getAttribute("role") ?? "") ||
    handlers(el).some((name) => name !== "onScroll")
  const short = (text: string) => {
    const line = text.replace(/\s+/g, " ").trim()
    return line.length > 64 ? `${line.slice(0, 62)}…` : line
  }
  const nameOf = (el: HTMLElement): string => {
    const label = (el as HTMLInputElement).labels?.[0]
    const pointed = el
      .getAttribute("aria-labelledby")
      ?.split(" ")
      .map((id) => document.getElementById(id)?.innerText ?? "")
      .join(" ")
    const text = () => {
      const lines: string[] = []
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        if (node.nodeValue?.trim() && !node.parentElement?.closest(".vxs-tip,style")) lines.push(node.nodeValue.trim())
      return lines.join(" ")
    }
    if (
      !el.hasAttribute("aria-label") &&
      !/^(button|a|input|textarea|label)$/.test(el.localName) &&
      !ROLES.test(el.getAttribute("role") ?? "") &&
      el.offsetHeight > 120
    )
      return short(
        el.querySelector("h1,h2,h3,[aria-label]:not(button)")?.getAttribute("aria-label") ||
          el.querySelector("h1,h2,h3")?.textContent ||
          "",
      )
    return short(
      el.getAttribute("aria-label") ||
        pointed ||
        (isField(el) || el instanceof HTMLInputElement
          ? label?.innerText || el.getAttribute("placeholder") || ""
          : text()) ||
        el.getAttribute("title") ||
        "",
    )
  }
  const whereOf = (el: HTMLElement) => {
    const around = el.parentElement?.closest<HTMLElement>(
      "[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=group],section,aside,nav,header,[aria-label]",
    )
    if (!root.contains(el)) return "over the window"
    if (!around || !root.contains(around) || around === root) return ""
    return short(
      nameOf(around).length < 60 && around.hasAttribute("aria-label")
        ? nameOf(around)
        : around.querySelector("h1,h2,h3")?.textContent || (around.getAttribute("role") ?? around.localName),
    )
  }
  const visible = (el: HTMLElement) => {
    const box = el.getBoundingClientRect()
    return box.width >= 2 && box.height >= 2 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const under = (el: HTMLElement | null, on: boolean) => {
    for (let item = el; item && item !== root && item !== desk; item = item.parentElement)
      item.classList.toggle("play-hover", on)
  }
  /** The sidebar and the header, with the menus drawn inside them. */
  const inFrame = (el: Element) => {
    const header = el.closest("header")
    if (header && root.contains(header)) return true
    return Array.from(root.children).some((child) => child.localName === "nav" && child.contains(el))
  }
  const wide = (el: HTMLElement) => el.offsetWidth * el.offsetHeight > root.offsetWidth * root.offsetHeight * 0.4
  /** The label a checkbox or a switch is pressed by. */
  const labelOf = (el: HTMLElement) =>
    el.matches("input") && !isField(el) ? (el as HTMLInputElement).labels?.[0] : undefined
  const controls = () => {
    const seen = new Map<string, number>()
    const out: Control[] = around.map((el) => ({
      el,
      tpl: el.getAttribute("data-dc-tpl")!,
      at: 0,
      events: ["onKeyDown"],
      name: "the window",
      where: "",
      frame: false,
      hover: false,
      off: false,
    }))
    for (const el of Array.from(desk.querySelectorAll<HTMLElement>("[data-dc-tpl]"))) {
      if (el.contains(root) && el !== root) continue
      const tpl = el.getAttribute("data-dc-tpl")!
      const at = seen.get(tpl) ?? 0
      seen.set(tpl, at + 1)
      const events = handlers(el)
      if (!events.length && !isControl(el)) continue
      let hover = false
      // A checkbox drawn by its label: the box itself has no size, the label is what a person presses.
      const label = labelOf(el)
      if (!visible(el) && !(label && visible(label))) {
        under(el, true)
        hover = visible(el)
        under(el, false)
        if (!hover) continue
      }
      out.push({
        el,
        tpl,
        at,
        events,
        name: nameOf(el) || (wide(el) ? "the space around it" : "(no name)"),
        where: whereOf(el),
        frame: inFrame(el),
        hover,
        off: (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true",
      })
    }
    return out
  }

  /** A point where a press reaches this control and nothing above it. */
  /** Scrolls the list a control is in until the control is at this share of its height. Says whether that moved it. */
  const scrolled = (el: HTMLElement, share: number) => {
    let list = el.parentElement
    while (
      list &&
      list !== desk &&
      !(list.scrollHeight > list.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(list).overflowY))
    )
      list = list.parentElement
    if (!list || list === desk) return false
    const [box, view, was] = [el.getBoundingClientRect(), list.getBoundingClientRect(), list.scrollTop]
    list.scrollTop += box.top + box.height / 2 - view.top - view.height * share
    return Math.abs(list.scrollTop - was) > 1
  }
  /**
   * The point where a press lands on this control and not on something over it. Scrolling it just into view can leave it
   * under the composer, which lies over the end of the conversation: then it is tried in the middle too.
   */
  const reach = (el: HTMLElement) => {
    const target = (visible(el) ? undefined : labelOf(el)) ?? el
    const edge = (root.contains(el) ? root : desk).getBoundingClientRect()
    const steps = [0.5, 0.2, 0.8, 0.06, 0.94, 0.35, 0.65]
    target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
    for (const share of [undefined, 0.5, 0.2]) {
      if (share && !scrolled(target, share)) continue
      const box = target.getBoundingClientRect()
      const [l, t, r, b] = [
        Math.max(box.left, edge.left),
        Math.max(box.top, edge.top),
        Math.min(box.right, edge.right),
        Math.min(box.bottom, edge.bottom),
      ]
      if (r - l < 1 || b - t < 1) continue
      for (const y of steps)
        for (const x of steps) {
          const point = { x: l + (r - l) * x, y: t + (b - t) * y }
          const top = document.elementFromPoint(point.x, point.y)
          if (!top || !target.contains(top)) continue
          let owner: Element | null = top
          while (owner && owner !== target && !isControl(owner)) owner = owner.parentElement
          if (owner === target) return { ...point, top: top as HTMLElement }
        }
    }
    return undefined
  }

  // ------------------------------------------------------------------ using one

  const mouse = (type: string, target: Element, point: { x: number; y: number }, buttons: number) =>
    target.dispatchEvent(
      new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: point.x,
        clientY: point.y,
        button: 0,
        buttons,
        detail: 1,
        ...(type.startsWith("pointer") ? { pointerId: 1, isPrimary: true, pointerType: "mouse" } : {}),
      }),
    )
  const write = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    el.focus()
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, text)
    el.dispatchEvent(new InputEvent("input", { bubbles: true }))
    draw()
  }
  /** A control of the only pop-up on the screen, under a layer that shows nothing. */
  const veiled = (el: HTMLElement) => {
    const popups = Array.from(root.querySelectorAll<HTMLElement>("[role=dialog],[role=menu],[role=listbox]")).filter(
      visible,
    )
    if (popups.length !== 1 || !popups[0]!.contains(el)) return false
    const box = el.getBoundingClientRect()
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return !!top && !popups[0]!.contains(top) && top.getAttribute("aria-hidden") === "true" && !top.childNodes.length
  }
  /** Where a key press on this element lands: on itself, or on what has the focus inside it. */
  const keyed = (el: HTMLElement) => {
    if (el.matches("input,textarea,button,a[href],[tabindex]")) return el
    if (el.contains(document.activeElement)) return document.activeElement as HTMLElement
    return el.querySelector<HTMLElement>("input,textarea,button,[tabindex]") ?? el
  }
  const use = async (press: Press): Promise<"" | "gone" | "covered"> => {
    if (press.do === "wait") {
      page.__playTimers.run()
      await settle(true)
      return ""
    }
    if (press.do === "fill") {
      for (const field of press.fields!) {
        const el = find(field)
        if (el && isField(el)) write(el, field.value)
      }
      await settle()
      return ""
    }
    const el = find(press)
    if (!el) return "gone"
    watch(el)
    if (press.do === "scroll") {
      el.scrollTop = el.scrollHeight
      el.dispatchEvent(new Event("scroll"))
      await settle(true)
      return ""
    }
    if (press.do === "type") {
      if (!isField(el)) return "gone"
      if (!reach(el)) return "covered"
      write(el, press.value ?? "")
      await settle()
      return ""
    }
    if (press.do === "key") {
      const target = keyed(el)
      target.focus({ preventScroll: true })
      const parts = press.value!.split("+")
      const key = parts.at(-1)!
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          metaKey: parts.includes("Meta"),
          shiftKey: parts.includes("Shift"),
        }),
      )
      await settle()
      return ""
    }
    if (press.hover) under(el, true)
    const kept = scrollers().map((item) => ({ item, top: item.scrollTop, left: item.scrollLeft }))
    const point = reach(el)
    if (!point && press.do === "click" && veiled(el)) {
      press.keyboard = true
      mouse("click", el, { x: 0, y: 0 }, 0)
      await settle()
      letGo()
      await settle()
      return ""
    }
    if (!point) {
      under(el, false)
      return "covered"
    }
    if (press.do === "drag") {
      const [x, y] = press.value!.split(",").map(Number) as [number, number]
      const end = { x: point.x + x, y: point.y + y }
      mouse("pointerdown", point.top, point, 1)
      await settle(true)
      const held = find(press) ?? el
      mouse("pointermove", held, { x: point.x + x / 2, y: point.y + y / 2 }, 1)
      await settle(true)
      mouse("pointermove", held, end, 1)
      await settle(true)
      mouse("pointerup", held, end, 0)
      await settle(true)
      return ""
    }
    rewind()
    for (const entry of kept) {
      entry.item.scrollTop = entry.top
      entry.item.scrollLeft = entry.left
    }
    mouse("pointerdown", point.top, point, 1)
    mouse("mousedown", point.top, point, 1)
    const focus = point.top.closest<HTMLElement>("input,textarea,button,a[href],[tabindex]")
    if (focus && desk.contains(focus)) focus.focus({ preventScroll: true })
    mouse("pointerup", point.top, point, 0)
    mouse("mouseup", point.top, point, 0)
    mouse("click", point.top, point, 0)
    under(el, false)
    await settle()
    const active = document.activeElement
    if (active && !isField(active)) letGo()
    await settle()
    return ""
  }

  // ------------------------------------------------------------------ playing

  const nodes = new Map<string, Node_>()
  const found: Found[] = []
  const used = new Map<string, Used>()
  const drawn = new Set<string>()
  const timers = new Set<string>()
  const cut = new Set<string>()
  const known = {
    words: new Set<string>(),
    parts: new Set<string>(),
    sigs: new Map<string, string>(),
    looks: new Set<string>(),
    families: new Set<string>(),
    probed: new Set<string>(),
    /** What each control has done to the state so far. */
    effects: new Set<string>(),
    frame: new Set<string>(),
  }
  const shared = input.shared && new Set(input.shared)
  const familyOf = new Map<string, Found>()
  const count = {
    nodes: 0,
    presses: 0,
    same: 0,
    look: 0,
    family: 0,
    frame: 0,
    queue: 0,
    probes: 0,
    putBack: 0,
    putBackOff: 0,
  }
  const off: string[] = []
  const queue: { id: string; probe: boolean }[] = []
  /** Numbers count up and down all over the boards ("3 files", "0:07"): only the words around them make news. */
  const plain = (word: string) => word.replace(/\d+/g, "#")
  const isNews = (word: string) => /[a-z]/i.test(word)

  const isNone = (value: unknown) =>
    value === undefined ||
    value === null ||
    value === false ||
    value === "" ||
    (typeof value === "object" && !Object.keys(value).length)
  const isMap = (value: object) => {
    const kinds = new Set(Object.values(value).map((item) => typeof item))
    return kinds.size === 1 && (kinds.has("boolean") || kinds.has("number"))
  }
  /** Which parts of the state a press changed. `full` says to what, for telling two options of one menu apart. */
  const change = (a: unknown, b: unknown, path: string, depth: number, keys: Set<string>, full: Set<string>) => {
    if (a === b) return
    // Nothing there yet, or nothing there any more: `menu: undefined` and `menu: null` are one state to a person.
    if (isNone(a) && isNone(b))
      return void (JSON.stringify(a) !== JSON.stringify(b) && full.add(`${path}=${JSON.stringify(b)}`))
    const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object"
    if (object(b) && (object(a) || a === undefined || a === null)) {
      const before = object(a) ? a : {}
      const list = Array.isArray(b)
      const map = list || isMap(b)
      for (const key of new Set([...Object.keys(before), ...Object.keys(b)])) {
        const next = `${path}.${map ? "*" : key}`
        const inner = new Set<string>()
        change(before[key], b[key], next, depth + 1, inner, full)
        if (inner.size) for (const item of depth >= 2 ? [next] : inner) keys.add(item)
        if (inner.size && map && !list) full.add(`${path}.${key}`)
      }
      return
    }
    if (typeof a === "number" && typeof b === "number" && Math.abs(a - b) === 1) {
      keys.add(path)
      full.add(`${path}${b > a ? "+1" : "-1"}`)
      return
    }
    if (typeof a === "function" && typeof b === "function") return
    keys.add(path)
    full.add(`${path}=${String(JSON.stringify(b) ?? typeof b).slice(0, 60)}`)
  }

  const news = (shot: Shot) => {
    const words = shot.words.filter((word) => isNews(word) && !known.words.has(plain(word)))
    const parts = Array.from(shot.parts).filter((part) => !known.parts.has(part))
    return { words, parts }
  }
  const learn = (shot: Pick<Shot, "words" | "parts">) => {
    shot.words.forEach((word) => known.words.add(plain(word)))
    shot.parts.forEach((part) => {
      known.parts.add(part)
      drawn.add(part)
    })
  }
  const keep = (from: Node_ | null, press: Press | null, shot: Shot): Node_ => {
    const node: Node_ = {
      id: `n${nodes.size}`,
      from: from?.id ?? null,
      press,
      state: copy(logic.state),
      own: copy(own()),
      timers: [...page.__playTimers.list],
      loose: loose()
        .filter(
          (field) =>
            field.value !== field.el.defaultValue ||
            field.checked !== ((field.el as HTMLInputElement).defaultChecked ?? field.checked),
        )
        .map((field) => ({ tpl: field.tpl, at: field.at, value: field.value, checked: field.checked })),
      sig: shot.sig,
      look: "",
      words: shot.words,
      over: shot.over,
      parts: shot.parts,
    }
    nodes.set(node.id, node)
    count.nodes++
    return node
  }
  const record = (node: Node_, why: Found["why"]) => {
    const before = node.from ? nodes.get(node.from)! : null
    const rest = new Map<string, number>()
    before?.words.forEach((word) => rest.set(word, (rest.get(word) ?? 0) + 1))
    const added = node.words.filter((word) => {
      const left = rest.get(word) ?? 0
      if (left) rest.set(word, left - 1)
      return !left
    })
    const item: Found = {
      id: node.id,
      from: node.from,
      press: node.press,
      sig: node.sig,
      words: node.words,
      over: node.over,
      added,
      gone: Array.from(rest)
        .flatMap(([word, left]) => (left > 0 ? [word] : []))
        .slice(0, 12),
      why,
      more: [],
    }
    found.push(item)
    known.sigs.set(node.sig, node.id)
    learn(node)
    return item
  }

  const FIT: [RegExp, string][] = [
    [/e-?mail/i, "you@example.com"],
    [/url|address|link|website|page|domain|host|server|repository to clone|git@|http/i, "https://example.com/acme/web"],
    [/time|when|hour|at what/i, "7:30 am"],
    [/variable|secret|key|token/i, "MY_API_KEY"],
    [/model/i, "acme/model-1"],
    [/id\b/i, "acme"],
  ]
  const fit = (el: HTMLInputElement | HTMLTextAreaElement) => {
    const about = `${nameOf(el)} ${el.placeholder}`
    return FIT.find(([test]) => test.test(about))?.[1] ?? "demo"
  }
  /** Around the window the other keys are the browser's: Enter presses whatever has the focus. In a field a sign is text. */
  const keysFor = (control: Control) => {
    if (around.includes(control.el)) return ["Escape", "Meta+Enter", "Meta+k", "Meta+p"]
    return isField(control.el) ? KEYS.filter((key) => key.length > 1) : KEYS
  }
  const KEYS = [
    "Enter",
    "Escape",
    "ArrowDown",
    "ArrowUp",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "Tab",
    "Backspace",
    "Meta+Enter",
    "Meta+k",
    "Meta+p",
    "/",
    ",",
    ".",
  ]

  const effect = (press: Press, full: Set<string>) =>
    `${press.tpl}:${press.at}:${press.do}:${press.value ?? ""}|${Array.from(full).sort().join()}`
  /**
   * Presses without drawing: does this control do to the state of this look-alike what it has done elsewhere already?
   * Then the screen it leads to is one that is known with something else beside it, and it is not opened.
   */
  const usual = (node: Node_, press: Press) => {
    const el = find(press)
    if (!el) return true
    watch(el)
    if (press.do === "key") {
      const parts = press.value!.split("+")
      keyed(el).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: parts.at(-1)!,
          bubbles: true,
          cancelable: true,
          metaKey: parts.includes("Meta"),
        }),
      )
    }
    // Whether something lies over it is only asked when the press turns out to be worth a real try.
    if (press.do === "click") mouse("click", el, { x: 0, y: 0 }, 0)
    const full = moved(node)
    const waits = page.__playTimers.list.length > node.timers.length
    logic.state = copy(node.state)
    for (const key of Object.keys(own())) if (!(key in node.own)) delete logic[key]
    Object.assign(logic, copy(node.own))
    page.__playTimers.list = [...node.timers]
    return !waits && (!full.size || known.effects.has(effect(press, full)))
  }
  /** What a press has done to the board's state and to the fields it keeps beside it. */
  const moved = (node: Node_) => {
    const full = new Set<string>()
    change(node.state, logic.state, "", 0, new Set(), full)
    const plainly = (value: unknown) =>
      Array.isArray(value) ||
      (!!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    const now = own()
    for (const key of new Set([...Object.keys(node.own), ...Object.keys(now)])) {
      const [a, b] = [node.own[key], now[key]]
      if (a === b || (typeof a === "function" && typeof b === "function")) continue
      if (plainly(a) && plainly(b)) change(a, b, `this.${key}`, 0, new Set(), full)
      else full.add(`this.${key}`)
    }
    return full
  }
  /** Tries one press from `node`; says what came of it. */
  const attempt = async (
    node: Node_,
    control: Control | null,
    press: Press,
    event: string,
    probe: boolean,
    kind = "",
    bare?: string,
  ) => {
    if (current !== node.id) put(node)
    count.presses++
    const failed = await use(press)
    const mark = (note: string, changed: boolean) => {
      const key = `${press.tpl}:${event}:${press.name}`
      const line = used.get(key) ?? {
        key,
        tpl: press.tpl,
        event,
        name: press.name,
        where: press.where,
        frame: control?.frame ?? false,
        presses: 0,
        changed: 0,
        opens: [],
        closes: true,
        note: "",
      }
      used.set(key, line)
      if (!failed) line.presses++
      if (changed) line.changed++
      if (line.changed) line.note = ""
      else if (!failed || !line.presses) line.note = note
      return line
    }
    if (failed) {
      current = ""
      mark(failed, false)
      return undefined
    }
    const waits = page.__playTimers.list.length > node.timers.length
    // A click or a key that leaves the state as it was has drawn nothing, unless the browser itself answers it.
    const plainly =
      press.do === "key" || (press.do === "click" && !find(press)?.matches("input,textarea,select,label,summary"))
    if (plainly && !waits && !moved(node).size) {
      mark("nothing happens", false)
      letGo()
      rewind()
      return node
    }
    const shot = see()
    let looked: string | undefined
    const look = () => (looked ??= shot.look())
    if (waits) page.__playTimers.list.forEach((timer) => timers.add(`${press.name} starts a clock of ${timer.ms} ms`))
    current = ""
    if (shot.sig === node.sig && look() === node.look && !waits) {
      // Nothing to see. The state may still have moved (a value the board keeps and never draws).
      const full = moved(node)
      mark(full.size ? "changes something it does not draw" : "nothing happens", false)
      if (!full.size && press.do === "click") {
        letGo()
        rewind()
        current = node.id
      }
      return shot
    }
    const line = mark("", true)
    const before = node.from && nodes.get(node.from)
    if (!before || before.sig !== shot.sig) line.closes = false
    const keys = new Set<string>()
    const full = new Set<string>()
    change(node.state, logic.state, "", 0, keys, full)
    // A word in a field that changes nothing around it is one screen for all fields of the board.
    const written = bare !== undefined && see(control!).sig === bare
    const family = written ? "a word in a field" : `${press.tpl}:${event}${kind}|${Array.from(keys).sort().join()}`
    // A key does different things in different places; a button that has shown what it does is not news again.
    const acted = `${press.tpl}:${event}${kind}:${press.name.replace(/\d+/g, "#")}`
    const again = press.do !== "key" && !written && known.families.has(acted)
    known.families.add(acted)
    const member = effect(press, full)
    known.effects.add(member)
    if (known.sigs.has(shot.sig) && known.looks.has(look())) {
      known.families.add(family)
      count.same++
      return shot
    }
    const fresh = written ? { words: [], parts: [] } : news(shot)
    const same = known.sigs.has(shot.sig)
    // The sidebar and the header are the same on most boards: what Chat and More already show is not told again.
    if (control?.frame && shared && fresh.words.every((word) => shared.has(plain(word)))) {
      count.frame++
      learn(shot)
      if (!known.looks.has(look())) queue.push({ id: keep(node, press, shot).id, probe: true })
      known.looks.add(look())
      return shot
    }
    const first = !same && !again && !known.families.has(family)
    if (
      !same &&
      (fresh.words.length || fresh.parts.length || first) &&
      !(probe && !fresh.words.length && !fresh.parts.length)
    ) {
      known.families.add(family)
      known.looks.add(look())
      const next = keep(node, press, shot)
      const item = record(next, fresh.words.length ? "words" : fresh.parts.length ? "part" : "first of its kind")
      if (!familyOf.has(family)) familyOf.set(family, item)
      if (line.opens.length < 6) line.opens.push(next.id)
      queue.push({ id: next.id, probe: false })
      return shot
    }
    if (same) count.look++
    if (!same) {
      count.family++
      const item = familyOf.get(family)
      const byName = written || press.do === "click"
      const name = byName ? press.name : `${press.do} ${press.value ?? ""}`.trim()
      if (
        item?.press &&
        item.from === node.id &&
        (byName ? item.press.name !== press.name : item.press.value !== press.value) &&
        !item.more.includes(name)
      ) {
        item.more.push(name)
      }
    }
    if (same) known.looks.add(look())
    if (probe || known.probed.has(member) || press.do === "scroll") return shot
    known.probed.add(member)
    queue.push({ id: keep(node, press, shot).id, probe: true })
    return shot
  }

  /** What the state draws when it is put back: the same screen as the presses drew, but for the focus. */
  const baseline = (node: Node_) => {
    const shot = see()
    count.putBack++
    if (shot.sig !== node.sig) {
      count.putBackOff++
      if (off.length < 12)
        off.push(
          `${api
            .path(node.id)
            .map((press) => `${press.do} ${press.name}`)
            .join(" > ")}: ${
            shot.words
              .filter((word) => !node.words.includes(word))
              .slice(0, 3)
              .join(", ") || "boxes"
          }`,
        )
    }
    node.sig = shot.sig
    node.look = shot.look()
    known.looks.add(node.look)
  }
  /** One step further from a look-alike: only what does something there that it has not done anywhere else. */
  const glance = async (node: Node_) => {
    put(node)
    await settle()
    // The rows of a menu in the sidebar or the header run once here, also when Chat and More have the menu already.
    const list = controls().filter((control) => {
      const id = `${control.tpl}:${control.at}:${control.name}:glance`
      if (control.off || (control.frame && shared && known.frame.has(id))) return false
      if (control.frame) known.frame.add(id)
      return true
    })
    const strange: { control: Control; press: Press; event: string }[] = []
    for (const control of list) {
      const el = find(control)
      if (!el) continue
      const base = {
        tpl: control.tpl,
        at: control.at,
        name: control.name,
        where: control.where,
        ...(control.hover ? { hover: true } : {}),
      }
      const has = (event: string) => control.events.includes(event)
      const wanted: { press: Press; event: string }[] = [
        ...(!isField(el) && (has("onClick") || has("onChange"))
          ? [{ press: { do: "click" as const, ...base }, event: has("onClick") ? "onClick" : "onChange" }]
          : []),
        ...(has("onKeyDown")
          ? keysFor(control).map((value) => ({ press: { do: "key" as const, value, ...base }, event: "onKeyDown" }))
          : []),
      ]
      for (const item of wanted) if (!usual(node, item.press)) strange.push({ control, ...item })
    }
    count.presses += strange.length
    if (!strange.length) return
    put(node)
    await settle()
    baseline(node)
    for (const item of strange) await attempt(node, item.control, item.press, item.event, true)
  }

  /** Uses one control of a screen in every way it can be used; false while something lies over it. */
  const tryOut = async (node: Node_, control: Control, kinds: string[]) => {
    if (current !== node.id) put(node)
    const el = find(control)
    if (!el) return false
    const has = (event: string) => control.events.includes(event)
    const field = isField(el)
    const press = (step: Pick<Press, "do" | "value">, event: string) =>
      attempt(
        node,
        control,
        {
          ...step,
          tpl: control.tpl,
          at: control.at,
          name: control.name,
          where: control.where,
          ...(control.hover ? { hover: true } : {}),
        },
        event,
        false,
      )
    const went: unknown[] = []
    if (kinds.includes("click") && field && (has("onFocus") || has("onClick")))
      went.push(await press({ do: "click" }, "onFocus"))
    if (kinds.includes("click") && !field && isControl(el) && (has("onClick") || has("onChange") || !has("onKeyDown")))
      went.push(await press({ do: "click" }, has("onClick") ? "onClick" : has("onChange") ? "onChange" : "none"))
    if (kinds.includes("type") && field && !el.readOnly) went.push(await fieldPresses(node, control, el))
    if (kinds.includes("key") && has("onKeyDown"))
      for (const value of keysFor(control)) went.push(await press({ do: "key", value }, "onKeyDown"))
    if (kinds.includes("drag") && has("onPointerDown"))
      for (const value of ["0,-300", "0,300", "-300,0", "300,0"])
        went.push(await press({ do: "drag", value }, "onPointerDown"))
    if (kinds.includes("scroll") && has("onScroll") && el.scrollHeight > el.clientHeight + 4)
      went.push(await press({ do: "scroll" }, "onScroll"))
    return went.some(Boolean)
  }
  /** Every control of a screen, each from the screen as it opened. */
  const explore = async (node: Node_) => {
    put(node)
    await settle()
    const list = controls()
    baseline(node)
    const scope = list
      .find((item) => item.el.closest("[role=dialog],[role=alertdialog]"))
      ?.el.closest("[role=dialog],[role=alertdialog]")
    // Clicks first, so that the shortest way to a screen is the one a person would take.
    const turn: { control: Control; kinds: string[] }[] = [["click"], ["type"], ["key", "drag", "scroll"]].flatMap(
      (kinds) => list.map((control) => ({ control, kinds })),
    )
    for (const { control, kinds } of turn) {
      const id = `${control.tpl}:${control.at}:${control.name}`
      if (control.frame && shared && known.frame.has(`${id}:${kinds[0]}`)) continue
      if (control.off) {
        const key = `${control.tpl}:onClick:${control.name}`
        if (!used.has(key))
          used.set(key, {
            key,
            tpl: control.tpl,
            event: "onClick",
            name: control.name,
            where: control.where,
            frame: control.frame,
            presses: 0,
            changed: 0,
            opens: [],
            closes: false,
            note: "turned off",
          })
        continue
      }
      const worked = await tryOut(node, control, kinds)
      if (control.frame && worked) known.frame.add(`${id}:${kinds[0]}`)
    }
    if (node.timers.length)
      await attempt(
        node,
        null,
        { do: "wait", tpl: "", at: 0, name: "", where: "", value: String(node.timers[0]!.ms) },
        "wait",
        false,
      )
    const fields = list.filter(
      (item) => isField(item.el) && !item.off && !item.frame && (!scope || scope.contains(item.el)),
    )
    if (fields.length > 1) {
      put(node)
      const values = fields.flatMap((item) => {
        const el = find(item)
        return el && isField(el) && visible(el) ? [{ tpl: item.tpl, at: item.at, value: fit(el) }] : []
      })
      await attempt(
        node,
        null,
        {
          do: "fill",
          tpl: values.map((item) => item.tpl).join("+"),
          at: 0,
          name: "every field",
          where: fields[0]!.where,
          fields: values,
        },
        "fill",
        false,
      )
    }
  }

  /**
   * Looks for a place to use the handlers that never ran: where their control was drawn on a look-alike nobody opened,
   * and, for one that was turned off, on every other screen by the same last presses (Split view needs the panel widened
   * first).
   */
  const hunt = async (missing: string[]) => {
    for (const [tpl, event] of missing
      .filter((key) => !ran.has(key))
      .map((key) => key.split(":") as [string, string])) {
      const usable = () => controls().find((control) => control.tpl === tpl && !control.off && !!reach(control.el))
      const use_ = async (node: Node_) => {
        const control = usable()
        if (control)
          for (const kinds of [["click"], ["type"], ["key", "drag", "scroll"]]) await tryOut(node, control, kinds)
        return ran.has(`${tpl}:${event}`)
      }
      const holders = Array.from(nodes.values())
        .filter((node) => node.parts.has(tpl))
        .sort((a, b) => api.path(a.id).length - api.path(b.id).length)
        .slice(0, 4)
      let done = false
      for (const node of holders) {
        if (done) break
        put(node)
        await settle()
        baseline(node)
        done = await use_(node)
      }
      const steps = holders[0] ? api.path(holders[0].id) : []
      if (!steps.length) continue
      for (const screen of Array.from(found)) {
        if (done) break
        let node = nodes.get(screen.id)!
        put(node)
        for (const step of steps) if (find(step)) await use(step)
        await settle()
        if (!usable()) continue
        for (const step of steps) {
          put(node)
          const failed = !find(step) || (await use(step))
          if (!failed && moved(node).size) node = keep(node, step, see())
        }
        put(node)
        await settle()
        baseline(node)
        done = await use_(node)
      }
    }
    return queue.length
  }

  /** A field takes a word that is not there, one that is, what the board's menus listen for, and nothing at all. */
  const fieldPresses = async (node: Node_, control: Control, el: HTMLInputElement | HTMLTextAreaElement) => {
    const event = control.events.includes("onChange")
      ? "onChange"
      : control.events.includes("onInput")
        ? "onInput"
        : "none"
    const base = { do: "type" as const, tpl: control.tpl, at: control.at, name: control.name, where: control.where }
    const value = el.value
    const box = el.closest("[role=dialog],[role=menu],[role=listbox],aside,main,nav") ?? root
    const near: string[] = []
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    for (let item = walker.nextNode(); item && near.length < 400; item = walker.nextNode())
      if (el.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING && visible(item.parentElement!))
        near.push(...(item.nodeValue?.match(/[A-Za-z][\w-]{3,}/g) ?? []))
    const big = el instanceof HTMLTextAreaElement || /\/|message|ask/i.test(el.placeholder)
    if (current !== node.id) put(node)
    const bare = see(control).sig
    const type = (text: string, kind = "") => attempt(node, control, { ...base, value: text }, event, false, kind, bare)
    const nothing = await type("zzqq")
    if (!nothing) return undefined
    // Still drawn: what the field left on the page with a word nothing matches.
    const none = see(control).sig
    const tried = new Set<string>()
    let match: string | undefined
    for (const word of near) {
      if (tried.has(word.toLowerCase())) continue
      if (tried.size >= 8) break
      tried.add(word.toLowerCase())
      put(node)
      const failed = await use({ ...base, value: word })
      current = ""
      if (failed) break
      if (see(control).sig !== none) {
        match = word
        break
      }
    }
    if (match) await type(match, ":match")
    if (value) await type("")
    if (big) for (const text of ["/", "@", "!", "#"]) await type(text)
    if (fit(el) !== "demo") await type(fit(el))
    return nothing
  }

  /** What pinSidebar and pinPane are about to change for the picture. */
  const pinned: { el: HTMLElement; flex: string }[] = []
  const api = {
    /** Scrolls back to where the presses left it; `rest` says where that is. */
    back: () => {},
    /** The board as it opened, for the next screen to be replayed on the same page. */
    begin: () => {
      for (const item of pinned.splice(0)) item.el.style.flex = item.flex
      page.__play = api
      put(nodes.get("n0")!)
    },
    see: () => {
      const shot = see()
      return { sig: shot.sig, look: shot.look(), words: shot.words, parts: Array.from(shot.parts) }
    },
    seed: (from: Known) => {
      from.words.forEach((word) => known.words.add(word))
      from.parts.forEach((part) => known.parts.add(part))
      from.sigs.forEach(([sig, id]) => known.sigs.set(sig, id))
      from.looks.forEach((look) => known.looks.add(look))
      from.families.forEach((family) => known.families.add(family))
      from.probed.forEach((member) => known.probed.add(member))
      from.effects.forEach((effect) => known.effects.add(effect))
      from.frame.forEach((id) => known.frame.add(id))
    },
    start: () => {
      const node = keep(null, null, see())
      node.look = see().look()
      const twin = known.sigs.get(node.sig)
      if (twin && known.looks.has(node.look)) return { sig: node.sig, twin }
      if (twin) learn(node)
      else record(node, "start")
      queue.push({ id: node.id, probe: false })
      return { sig: node.sig, twin }
    },
    /** Plays for a while; says what is left to do. */
    run: async (ms: number) => {
      const end = performance.now() + ms
      while (queue.length && performance.now() < end) {
        const at = queue.findIndex((item) => !item.probe)
        const [item] = queue.splice(Math.max(at, 0), 1)
        const node = nodes.get(item!.id)!
        if (item!.probe && count.probes >= input.budget) {
          cut.add(`some look-alike states were not tried one step further (more than ${input.budget} of them)`)
          continue
        }
        if (item!.probe) count.probes++
        await (item!.probe ? glance(node) : explore(node))
      }
      count.queue = queue.length
      return { ...count, found: found.length }
    },
    hunt,
    result: (): Played => ({
      found,
      used: Array.from(used.values()),
      ran: Array.from(ran),
      drawn: Array.from(drawn),
      known: {
        words: Array.from(known.words),
        parts: Array.from(known.parts),
        sigs: Array.from(known.sigs),
        looks: Array.from(known.looks),
        families: Array.from(known.families),
        probed: Array.from(known.probed),
        effects: Array.from(known.effects),
        frame: Array.from(known.frame),
      },
      timers: Array.from(timers),
      errors,
      count,
      off,
      cut: Array.from(cut),
    }),
    /** The presses that lead to a node, first one first. */
    path: (id: string) => {
      const out: Press[] = []
      for (let node = nodes.get(id); node?.press; node = nodes.get(node.from!)) out.unshift(node.press)
      return out
    },
    /** For the replay with a real mouse: where to press, after bringing the control into view. */
    point: (ref: { tpl: string; at: number }) => {
      const el = find(ref)
      const at = el && reach(el)
      return at ? { x: at.x, y: at.y } : null
    },
    /** Something to put the pointer on first when a control only shows under it. */
    around: (ref: { tpl: string; at: number }) => {
      let el: HTMLElement | null | undefined = find(ref)
      while (el && !visible(el)) el = el.parentElement
      if (!el) return null
      el.scrollIntoView({ block: "nearest", behavior: "instant" })
      const box = el.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    },
    focus: (ref: { tpl: string; at: number }) => {
      const el = find(ref)
      if (el) keyed(el).focus({ preventScroll: true })
      return !!el
    },
    bottom: (ref: { tpl: string; at: number }) => {
      const el = find(ref)
      if (el) el.scrollTop = el.scrollHeight
      return !!el
    },
    unfocus: () => {
      const active = document.activeElement
      if (active && !isField(active)) letGo()
    },
    /** Scroll places, and back to them: a screen is measured at rest and pictured where the press left it. */
    rest: () => {
      pinned.push(...Array.from(root.querySelectorAll<HTMLElement>("nav,aside"), (el) => ({ el, flex: el.style.flex })))
      const places = scrollers().map((el) => ({ el, top: el.scrollTop, left: el.scrollLeft }))
      for (const place of places) {
        place.el.scrollTop = 0
        place.el.scrollLeft = 0
      }
      page.__play = {
        ...api,
        back: () => places.forEach((place) => ((place.el.scrollTop = place.top), (place.el.scrollLeft = place.left))),
      }
    },
    /** Every handler the board's template names, with what has to be true for it to be drawn. */
    template: () => {
      const text = window as unknown as { __dcAnnotatedTemplate(name: string): string; __dcRootName(): string }
      const html = new DOMParser().parseFromString(text.__dcAnnotatedTemplate(text.__dcRootName()), "text/html")
      return Array.from(html.querySelectorAll("[data-dc-tpl]")).flatMap((el) =>
        Array.from(el.attributes).flatMap((item) => {
          const event = item.name.match(/^(?:sc-camel-)?on-?([a-z-]+)$/)?.[1]
          if (!event || !item.value.includes("{{")) return []
          const inside: string[] = []
          for (let up = el.parentElement; up; up = up.parentElement)
            if (up.localName === "sc-if" || up.localName === "sc-for")
              inside.push((up.getAttribute("value") ?? up.getAttribute("list") ?? "").replace(/[{}\s]/g, ""))
          return [
            {
              tpl: el.getAttribute("data-dc-tpl")!,
              event: `on${event
                .split("-")
                .map((part) => part[0]!.toUpperCase() + part.slice(1))
                .join("")}`,
              does: item.value.replace(/[{}\s]/g, ""),
              name: short(
                el.getAttribute("aria-label") ||
                  el.textContent ||
                  el.getAttribute("title") ||
                  el.getAttribute("placeholder") ||
                  el.localName,
              ),
              inside,
            },
          ]
        }),
      )
    },
    parts: () =>
      Array.from(root.querySelectorAll<HTMLElement>("[data-dc-tpl]"), (el) => el.getAttribute("data-dc-tpl")!),
    /** Brings what the last press opened into view, and says how much of it the window cuts off. */
    show: (before: string[]) => {
      const old = new Set(before)
      const fresh = Array.from(root.querySelectorAll<HTMLElement>("[data-dc-tpl]")).filter(
        (el) => !old.has(el.getAttribute("data-dc-tpl")!) && visible(el),
      )
      const area = (el: HTMLElement) => el.getBoundingClientRect().width * el.getBoundingClientRect().height
      const opened = fresh.sort((a, b) => area(b) - area(a))[0]
      if (!opened) return 0
      const view = root.getBoundingClientRect()
      const lost = () => {
        const box = opened.getBoundingClientRect()
        return Math.round(
          Math.max(0, box.bottom - view.bottom, view.top - box.top, box.right - view.right, view.left - box.left),
        )
      }
      if (area(opened) < view.width * view.height * 0.5)
        opened.scrollIntoView({ block: "nearest", behavior: "instant" })
      return lost()
    },
  }
  page.__play = api
}

/** Runs before the board: its clocks do not run by themselves, the player lets time pass one step at a time. */
export function holdTimers() {
  const list: { id: number; run: () => void; ms: number }[] = []
  const timers = {
    list,
    run() {
      const due = timers.list
      timers.list = []
      due.forEach((timer) => timer.run())
      return due.length
    },
  }
  let next = 1_000_000
  const real = { set: window.setTimeout.bind(window), clear: window.clearTimeout.bind(window) }
  const hold = (run: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (typeof run !== "function" || (ms ?? 0) < 100) return real.set(run, ms, ...args)
    const id = next++
    timers.list.push({ id, run: () => run(...args), ms: ms! })
    return id
  }
  Object.assign(window, {
    __playTimers: timers,
    setTimeout: hold,
    clearTimeout: (id?: number) => {
      if (id === undefined || id < 1_000_000) return real.clear(id)
      timers.list = timers.list.filter((timer) => timer.id !== id)
    },
  })
}
