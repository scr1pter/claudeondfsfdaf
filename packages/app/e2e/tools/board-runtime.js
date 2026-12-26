// A stand-in for the design canvas runtime (`support.js`), so a board renders on a machine that does not have the real
// one. board-shot.ts serves it when ~/.cache/vector-canvas-runtime/support.js is missing.
//
// It is written from the published board format (the `<x-dc>` template, `{{ path }}` holes, `<sc-if>`, `<sc-for>`,
// `<helmet>` and a `class Component extends DCLogic` with `renderVals()`), not from the canvas maker's code. It covers
// what the Signature boards use and nothing else: no `<dc-import>`, no refs, no editor. Tweak values come from each
// prop's `default` in `data-props`, which is how board-shot.ts sets a state.
//
// Where the two could differ, this file follows the browser: the template is the DOM the HTML parser built, an inline
// style is parsed by the browser, and a state change redraws the whole board.
;(function () {
  const HOLE = /\{\{\s*([^}]*?)\s*\}\}/g
  const WHOLE = /^\s*\{\{\s*([^}]*?)\s*\}\}\s*$/
  const BOOLEAN = new Set([
    "disabled",
    "checked",
    "hidden",
    "readonly",
    "selected",
    "open",
    "required",
    "multiple",
    "autofocus",
  ])
  const EVENTS = { doubleclick: "dblclick", focus: "focusin", blur: "focusout" }

  class DCLogic {
    constructor(props) {
      this.props = props || {}
      this.state = {}
    }
    setState(update, done) {
      const before = this.state
      const next = typeof update === "function" ? update(before, this.props) : update
      if (next != null) this.state = Object.assign({}, before, next)
      if (this.__redraw) this.__redraw(before, done)
    }
    forceUpdate(done) {
      if (this.__redraw) this.__redraw(this.state, done)
    }
    renderVals() {
      return {}
    }
  }
  window.DCLogic = DCLogic

  function lookup(scope, path) {
    if (path === "true") return true
    if (path === "false") return false
    if (path === "null") return null
    if (path === "undefined" || path === "") return undefined
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path)
    if (/^(['"]).*\1$/.test(path)) return path.slice(1, -1)
    let value = scope
    for (const key of path.split(".")) {
      if (value == null) return undefined
      value = value[key.trim()]
    }
    return value
  }

  const shown = (value) => (value == null || typeof value === "boolean" ? "" : String(value))
  const fill = (text, scope) => text.replace(HOLE, (_, path) => shown(lookup(scope, path)))

  function eventName(attribute, element) {
    const name = attribute.slice(2).toLowerCase()
    // React's onChange fires on every keystroke in a text box.
    if (name === "change") {
      const type = element.getAttribute("type")
      const toggles = element.localName === "select" || type === "checkbox" || type === "radio"
      return toggles ? "change" : "input"
    }
    return EVENTS[name] || name
  }

  function setAttribute(element, name, raw, scope) {
    const whole = raw.match(WHOLE)
    // The HTML parser lower-cases attribute names, so `onClick` arrives here as `onclick`.
    if (/^on[a-z]/i.test(name)) {
      element.removeAttribute(name)
      const handler = whole ? lookup(scope, whole[1]) : undefined
      if (typeof handler === "function") element.addEventListener(eventName(name, element), handler)
      return
    }
    if (!whole) {
      const text = raw.includes("{{") ? fill(raw, scope) : raw
      // Through cssText, so the attribute reads the way the browser writes a style set property by property.
      if (name === "style") {
        element.removeAttribute("style")
        element.style.cssText = text
        return
      }
      if (text !== raw) element.setAttribute(name, text)
      return
    }
    const value = lookup(scope, whole[1])
    const field = element.localName === "input" || element.localName === "textarea" || element.localName === "select"
    if (name === "value" && field) {
      element.removeAttribute(name)
      if (element.localName === "input") element.setAttribute("value", shown(value))
      element.value = shown(value)
      return
    }
    if (BOOLEAN.has(name)) {
      if (value) element.setAttribute(name, "")
      else element.removeAttribute(name)
      if (name === "checked") element.checked = Boolean(value)
      return
    }
    if (name === "style") {
      element.removeAttribute("style")
      if (typeof value === "string") element.style.cssText = value
      else if (value)
        for (const [key, item] of Object.entries(value))
          element.style.setProperty(
            key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()),
            String(item),
          )
      return
    }
    if (typeof value === "boolean" && (name.startsWith("aria-") || name.startsWith("data-")))
      return element.setAttribute(name, String(value))
    if (value == null || typeof value === "boolean" || typeof value === "function" || typeof value === "object")
      return element.removeAttribute(name)
    element.setAttribute(name, String(value))
  }

  function build(node, scope, out) {
    if (node.nodeType === Node.TEXT_NODE) {
      out.appendChild(document.createTextNode(node.data.includes("{{") ? fill(node.data, scope) : node.data))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const tag = node.localName
    if (tag === "helmet") return
    if (tag === "sc-if") {
      const raw = node.getAttribute("value") ?? ""
      const whole = raw.match(WHOLE)
      if (whole ? lookup(scope, whole[1]) : raw) for (const child of node.childNodes) build(child, scope, out)
      return
    }
    if (tag === "sc-for") {
      const whole = (node.getAttribute("list") ?? "").match(WHOLE)
      const list = whole ? lookup(scope, whole[1]) : undefined
      const as = node.getAttribute("as") || "item"
      if (!list || typeof list[Symbol.iterator] !== "function") return
      let index = 0
      for (const item of list) {
        const inner = Object.create(scope)
        inner[as] = item
        inner.$index = index++
        for (const child of node.childNodes) build(child, inner, out)
      }
      return
    }
    const element = node.cloneNode(false)
    for (const attribute of Array.from(node.attributes)) setAttribute(element, attribute.name, attribute.value, scope)
    if (tag === "textarea") {
      if (!node.hasAttribute("value")) element.value = fill(node.textContent, scope)
    } else for (const child of node.childNodes) build(child, scope, element)
    out.appendChild(element)
  }

  function start() {
    const root = document.querySelector("x-dc")
    const script = document.querySelector("script[data-dc-script]")
    if (!root || !script) return
    root.style.display = "contents"
    for (const helmet of root.querySelectorAll("helmet"))
      for (const child of Array.from(helmet.children)) document.head.appendChild(child)
    const template = document.createDocumentFragment()
    while (root.firstChild) template.appendChild(root.firstChild)

    const declared = JSON.parse(script.getAttribute("data-props") || "{}")
    const props = {}
    for (const [key, spec] of Object.entries(declared))
      if (!key.startsWith("$") && spec && "default" in spec) props[key] = spec.default
    const Component = new Function("DCLogic", script.textContent + "\n;return Component")(DCLogic)
    const instance = new Component(props)

    const draw = () => {
      const out = document.createDocumentFragment()
      const scope = instance.renderVals() || {}
      for (const child of template.childNodes) build(child, scope, out)
      root.replaceChildren(out)
    }
    let pending = false
    instance.__redraw = (before, done) => {
      if (!pending) {
        pending = true
        queueMicrotask(() => {
          pending = false
          draw()
          if (instance.componentDidUpdate) instance.componentDidUpdate(instance.props, before)
        })
      }
      if (done) queueMicrotask(done)
    }
    draw()
    if (instance.componentDidMount) instance.componentDidMount()
    window.addEventListener("pagehide", () => instance.componentWillUnmount && instance.componentWillUnmount())
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start)
  else start()
})()
