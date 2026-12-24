import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5"
import type { Attribute, BoardNode, Part, Values } from "../../src/boards/types"

// Turns a design board (docs/vector/design/signature/canvas/<Name>.dc.html) into a small module for
// src/boards/runtime.ts. A board is an <x-dc> template (<sc-if value>, <sc-for list as>, {{dotted.lookups}} and event
// attributes) and a script with `class Component extends DCLogic`. The template becomes a tree of plain arrays and the
// script becomes an ordinary function, so nothing is parsed or evaluated in the browser. Anything a board uses that the
// runtime does not know stops the build here rather than drawing something else.

type ParsedNode = DefaultTreeAdapterMap["childNode"]
type ParsedElement = DefaultTreeAdapterMap["element"]

export type CompileOptions = {
  /** Changes the board's words before it is read: the site's sample names (words.ts). */
  words?: (source: string, name: string) => string
  /** The size to give the app window, for a board drawn with a smaller one. Every full-height part grows with it. */
  window?: { width: number; height: number }
}

export type CompiledBoard = {
  name: string
  width: number
  height: number
  window: { width: number; height: number }
  css: string
  props: Values
  paths: string[]
  tree: BoardNode[]
  /** The board's script, unchanged but for its words. */
  script: string
}

// The DOM event each attribute listens for. React's onChange, which the boards are written for, is every keystroke in
// a text box and the change itself on a checkbox; the runtime picks between the two.
const EVENTS: Record<string, string> = {
  onclick: "click",
  onchange: "change",
  oninput: "input",
  onkeydown: "keydown",
  onscroll: "scroll",
  onfocus: "focusin",
  onblur: "focusout",
  onpointerdown: "pointerdown",
  onpointermove: "pointermove",
  onpointerup: "pointerup",
  onpointercancel: "pointercancel",
}

const HOLE = /\{\{\s*([^{}]*?)\s*\}\}/
const PATH = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)*$/

export function compileBoard(name: string, original: string, options: CompileOptions = {}): CompiledBoard {
  const source = options.words ? options.words(original, name) : original
  const script = source.match(/<script type="text\/x-dc"[^>]*data-props='([^']*)'[^>]*>([\s\S]*?)<\/script>/)
  if (!script) throw new Error(`${name}: no board script`)
  const template = source.slice(source.indexOf("<x-dc>") + "<x-dc>".length, source.lastIndexOf("</x-dc>"))
  const declared = JSON.parse(decode(script[1]!)) as Record<string, { default?: unknown; height?: number }>
  const drawn = windowSize(name, template)
  const grown = options.window ?? drawn
  // A board leaves a margin of up to 3% on each side of its window, so the artboard is made wide enough for the window
  // to reach its full width, in whole pixels. The redesign's own board pictures are taken the same way.
  const width = evenMargin(Math.ceil(grown.width / 0.94) + 2, grown.width)
  const height = (declared.$preview?.height ?? 1000) + grown.height - drawn.height
  const fit = (text: string) => fitWindow(fitViewport(text, width), drawn, grown)

  const paths: string[] = []
  const lookup = (path: string) => {
    if (!PATH.test(path)) throw new Error(`${name}: {{${path}}} is not a plain lookup`)
    const known = paths.indexOf(path)
    return known >= 0 ? known : paths.push(path) - 1
  }
  const parts = (text: string): Part[] =>
    text
      .split(new RegExp(HOLE, "g"))
      .map((part, index) => (index % 2 ? lookup(part) : part))
      .filter((part) => part !== "")

  const whole = (element: ParsedElement, attribute: string) => {
    const value = element.attrs.find((item) => item.name === attribute)?.value ?? ""
    const found = parts(value.trim())
    if (found.length !== 1 || typeof found[0] !== "number")
      throw new Error(`${name}: <${element.tagName} ${attribute}="${value}"> needs exactly one lookup`)
    return found[0]
  }

  const attributes = (element: ParsedElement) => {
    const link = element.tagName === "a"
    const entries = element.attrs.flatMap((item): [string, Attribute][] => {
      if (item.name.startsWith("hint-")) return []
      // A demo's links go nowhere. The runtime keeps their place in the tab order.
      if (link && /^(href|target|rel|download)$/.test(item.name)) return []
      if (/^on/.test(item.name)) {
        const event = EVENTS[item.name]
        if (!event) throw new Error(`${name}: the runtime has no ${item.name}`)
        return [[`@${event}`, whole(element, item.name)]]
      }
      if (/^(src|srcset|action|formaction|xlink:href|href)$/.test(item.name))
        throw new Error(`${name}: <${element.tagName} ${item.name}> would load or open something`)
      const value = item.name === "style" ? tidyStyle(fit(item.value)) : item.value
      const found = parts(value)
      if (!found.some((part) => typeof part === "number")) return [[item.name, value]]
      return [[item.name, found.length === 1 ? found[0]! : found]]
    })
    if (link) entries.push(["role", "link"])
    return entries.length ? Object.fromEntries(entries) : 0
  }

  const children = (nodes: ParsedNode[]): BoardNode[] => nodes.flatMap(node)
  const node = (item: ParsedNode): BoardNode[] => {
    if (item.nodeName === "#comment") return []
    if (item.nodeName === "#text") {
      const text = (item as DefaultTreeAdapterMap["textNode"]).value
      // A line break between two tags is how the file is written, not part of the picture. A lone space is.
      if (!text.trim() && text.includes("\n")) return []
      if (!HOLE.test(text)) return [text]
      return [[0, ...parts(text)]]
    }
    const element = item as ParsedElement
    if (element.tagName === "helmet") return []
    if (/^(script|style|link|iframe|object|embed|img|video|audio|form|base|meta)$/.test(element.tagName))
      throw new Error(`${name}: the runtime does not draw <${element.tagName}>`)
    if (element.tagName === "sc-if") return [[1, whole(element, "value"), ...children(element.childNodes)]]
    if (element.tagName === "sc-for") {
      const as = element.attrs.find((attribute) => attribute.name === "as")?.value ?? "item"
      return [[2, whole(element, "list"), as, ...children(element.childNodes)]]
    }
    if (element.tagName.includes("-")) throw new Error(`${name}: the runtime does not know <${element.tagName}>`)
    return [[element.tagName, attributes(element), ...children(element.childNodes)]]
  }

  const styles = Array.from(template.matchAll(/<style>([\s\S]*?)<\/style>/g), (match) => match[1]!).join("\n")
  return {
    name,
    width,
    height,
    window: grown,
    css: tidyCss(resolveMedia(fitViewport(styles, width), width)),
    props: Object.fromEntries(
      Object.entries(declared).flatMap(([key, tweak]) =>
        key.startsWith("$") || !("default" in tweak) ? [] : [[key, tweak.default]],
      ),
    ),
    paths,
    tree: children(parseFragment(template).childNodes),
    script: fit(script[2]!).trim(),
  }
}

/** The board as the text of an ES module. Its default export is the `Board` of src/boards/types.ts. */
export function boardModule(board: CompiledBoard) {
  const { script, ...data } = board
  return [
    `const board = ${JSON.stringify(data).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")}`,
    // The names a board could reach the page or the network through are its arguments. The runtime passes the ones it
    // allows and leaves the rest undefined.
    "board.logic = (DCLogic, document, setTimeout, clearTimeout, fetch, window, self, globalThis, parent, top, " +
      "navigator, location, history, open, localStorage, sessionStorage, XMLHttpRequest, WebSocket, EventSource, " +
      "setInterval) => {",
    script,
    "return Component",
    "}",
    "export default board",
    "",
  ].join("\n")
}

/** Every element, text and attribute of a board in reading order, for checks that look for a word. */
export function boardText(board: CompiledBoard) {
  return `${JSON.stringify(board.tree)}\n${board.script}\n${JSON.stringify(board.props)}`
}

function decode(text: string) {
  const document = parse(`<!doctype html><title>${text.replaceAll("<", "&lt;")}</title>`)
  const title = find(document, "title")
  return (title?.childNodes ?? [])
    .map((child) => (child.nodeName === "#text" ? (child as DefaultTreeAdapterMap["textNode"]).value : ""))
    .join("")
}

function find(from: DefaultTreeAdapterMap["parentNode"], tag: string): ParsedElement | undefined {
  for (const child of from.childNodes) {
    if (!("tagName" in child)) continue
    if (child.tagName === tag) return child
    const inside = find(child, tag)
    if (inside) return inside
  }
}

/** The window: the one rounded box with a max-width, a min-height and a z-index of 1. Every board draws it that way. */
const WINDOW = /<div[^>]*style="([^"]*z-index: 1;[^"]*max-width: [^"]*border-radius: 12px[^"]*)"/

function windowSize(name: string, template: string) {
  const style = template.match(WINDOW)?.[1]
  if (!style) throw new Error(`${name}: no app window in the template`)
  const height = Number(style.match(/min-height: (\d+)px/)?.[1])
  // Commands moves its window, so it writes the width as a lookup. It is the usual 1520 px while the window is not moved.
  const width = Number(style.match(/max-width: (\d+)px/)?.[1] ?? 1520)
  if (!height) throw new Error(`${name}: the app window has no height`)
  return { width, height }
}

function evenMargin(width: number, inner: number) {
  return (width - inner) % 2 ? width + 1 : width
}

/** A board measures the browser window in `vw`; the demo's window is its own artboard. */
function fitViewport(text: string, width: number) {
  return text.replace(/(\d+(?:\.\d+)?)vw\b/g, (_, share) => `${Math.round((Number(share) * width) / 100)}px`)
}

/** Gives the window, its columns and the artboard round it their new height, and the window its new width. */
function fitWindow(text: string, from: { width: number; height: number }, to: { width: number; height: number }) {
  if (from.width === to.width && from.height === to.height) return text
  return text
    .replaceAll(`max-width: ${from.width}px`, `max-width: ${to.width}px`)
    .replace(/((?:min-|max-)?height: )(\d+)px/g, (all, key, value) =>
      Number(value) >= from.height - 100 ? `${key}${Number(value) + to.height - from.height}px` : all,
    )
}

/** Answers the width questions for the artboard, which never changes, so a phone does not redraw the board inside. */
function resolveMedia(css: string, width: number) {
  return css.replace(
    /@media\s*\((max|min)-width:\s*(\d+)px\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g,
    (_, side, limit, rules) => ((side === "max" ? width <= Number(limit) : width >= Number(limit)) ? rules : ""),
  )
}

function tidyCss(css: string) {
  return css
    .replace(/(^|\})\s*body\s*\{[^{}]*\}/g, "$1")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
}

function tidyStyle(style: string) {
  return style.replace(/;\s+/g, ";").replace(/:\s+/g, ":").trim()
}
