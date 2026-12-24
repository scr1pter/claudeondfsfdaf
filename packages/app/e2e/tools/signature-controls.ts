// The button check: lists every control of a board state and of the app, compares the two lists, then uses every
// control of the app by mouse and by keyboard, each time from a fresh state, and reports those that do nothing.
//
//   bun e2e/tools/signature-controls.ts <Board> [--state k=v,k=v ...] [--region x,y,width,height]
//                                       [--url http://127.0.0.1:3000] [--out dir]
//
//   --state    as in signature-run.ts (a comma list of tweak=value; `default` is the untouched board). Repeatable.
//              Without it only the default state is checked; `--state all` runs every state of the gate.
//   --region   only the controls of this rectangle of the window. What they open is followed wherever it is drawn.
//   --out      where report.json goes (default $TMPDIR/vector-controls/<Board>); never inside the repository
//   --name     only the controls whose name contains this text (to look at one again; repeatable); the lists are not compared then
//   --list     only list and compare, use nothing
//   --depth    how many menus deep to follow what a control opens (default 1; 0 follows nothing)
//   --jobs     how many pages at once (default one and a half per processor core, 8 at the most)
//   --all      print the controls that work too, with what each one did
//   --pages    two html files instead of a board and the app: --pages board.html app.html (the test pages)
//
// Exit code: 0 all good; 1 something is missing, extra, different or dead; 3 nothing is wrong, but the tool could not
// judge everything (it says what and why); 2 it could not run, or there was nothing to check.
//
// Wanted differences go in the board's states file as a named export, each with a reason (see `WantedControl`):
//   export const controls: WantedControl[] = [{ problem: "extra", role: "button", name: "Panels", reason: "..." }]
//
// It draws both sides with board-shot.ts and signature-shot.ts, so the states are exactly those of signature-run.ts:
// the hook in `handing` takes over at the moment those tools would take the picture. Fakes only: what is not this
// machine is aborted by those tools, and here every other local port but the page's own too.
//
// What counts as doing something: something appears, disappears or changes outside the control; its own text changes;
// focus moves to something else; the address changes; a request or a desktop-bridge call goes out; it copies, opens a
// window, asks for a file, downloads or scrolls. What does not count: the control's own look (class, style, data-*),
// a tooltip, focus landing on the control itself, the console, a log or telemetry request, and closing the menu the
// control sits in. A change that could come from the page around the control (an area that is clickable too, focus
// handling, a click anywhere) is checked against a decoy: a copy of the control without its handlers is put in its
// place in another fresh state and used the same way. What the decoy does too is not the control's doing. Nor is what
// the page does by itself (watched for three seconds), what it does at a click on nothing, and what the pointer or the
// focus brings up by resting on the control for a second before it is used.

import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { availableParallelism, tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { DEFAULT_URL, shootApp } from "./signature-shot"
import {
  expandStates,
  loadBoardStates,
  parseStateId,
  stateFor,
  withSidebarWidth,
  type State,
} from "./signature-states/types"

export type Rect = { x: number; y: number; width: number; height: number }

/** How a control is found again in a fresh page: the same role and name at the same place in the tree. */
export type Key = { path: string; role: string; name: string }

export type Control = Key & {
  /** The words a person sees on it; empty for an icon. */
  text: string
  pressed?: string
  checked?: string
  expanded?: string
  selected?: string
  disabled: boolean
  /** Already the chosen one of its group (the open session, the picked tab): using it again may rightly do nothing. */
  chosen: boolean
  /** Window pixels, clipped to what its scrolling areas show of it. */
  rect: Rect
  /** Not in view until its area is scrolled. */
  scrolled: boolean
  /** The open menu or dialog it sits in. */
  layer?: string
  /** Has no role and no pointing hand: it listens for clicks, but nothing says that it is a control. */
  vague: boolean
  /** What sort of thing it is in the code, to tell the menus of twenty equal rows from two different menus. */
  kind: string
  /** What around it, short of the page itself, listens for clicks or keys too: those places, or empty. */
  around: string
}

/** What brings a control up before it can be used. */
export type Step =
  | { do: "click"; key: Key; /** Not needed when this one is there already. */ unless?: Key }
  | { do: "hover"; key: Key }
  | { do: "scroll"; path: string; top: number }
  | { do: "rest"; path: string; key: Key }
  | { do: "escape"; key: Key }

export type Listed = Control & { steps: Step[] }

export type Effect = {
  kind:
    | "dom"
    | "state"
    | "look"
    | "value"
    | "focus"
    | "route"
    | "request"
    | "bridge"
    | "copy"
    | "open"
    | "file"
    | "download"
    | "dialog"
    | "refetch"
    | "redraw"
    | "near"
    | "native"
    | "scroll"
    | "play"
    | "layer"
    | "layer-closed"
    | "save"
    | "log"
    | "self-text"
    | "self-state"
    | "self-expanded"
  /** The same change has the same signature in every run, so runs can be compared. */
  sig: string
  /** Where on the page it happened, whatever the new text is: a clock changes the same place to other words. */
  place: string
  text: string
  /** A notice that reads like a failure or a refusal. */
  alarm?: boolean
}

/**
 * What a page does by itself (known by its place), and what is known exactly: what it does at any click or key
 * (`closing` holds what closing the control's own menu does). `startup` are the requests it sends while it loads.
 */
export type Known = { noise: Effect[]; closing: Effect[]; anywhere?: Effect[]; startup?: string[] }
const isKnown = (effect: Effect, known: Known) =>
  known.noise.some((item) => item.place === effect.place) ||
  (effect.kind !== "layer-closed" &&
    [...known.closing, ...(known.anywhere ?? [])].some((item) => item.sig === effect.sig))

export type Verdict = { verdict: "works" | "dead" | "unsure"; why: string }

export type WantedControl = {
  problem: "missing" | "extra" | "different" | "dead" | "focus" | "unsure"
  name: string
  /** Any role when left out. */
  role?: string
  /** Only in states that set this tweak value, for example `menu=help`. Every state when left out. */
  state?: string
  reason: string
}

type Found = { index: number; control: Control }
type Spot = { x: number; y: number } | { covered: string }
type ProbeRun = { effects: Effect[]; opened: Control[]; crashed: boolean }
type Probe = {
  collect(): Control[]
  areas(): string[]
  frames(): number
  open(): boolean
  /** For each control of the last list: something larger lies over it, as a dialog and its shade do. */
  behind(): boolean[]
  hidden(): { path: string; host: string; control: Key; at: { x: number; y: number } }[]
  restAt(path: string): { x: number; y: number } | null
  focusAt(path: string): boolean
  inert(): { x: number; y: number }
  find(key: Key): Found | null
  there(key: Key): Found | null
  spot(index: number): Spot
  scrollers(): { path: string; top: number; height: number; view: number }[]
  scrollTo(path: string, top: number): boolean
  siblings(index: number): Key[]
  focus(index: number): boolean
  at(index: number): boolean
  silent(index: number): boolean
  mute(index: number): boolean
  lit(): string
  nowhere(): boolean
  stop(index: number): boolean
  composite(index: number): { members: number; focused: boolean } | null
  enter(index: number): boolean
  outside(index: number): number
  decoy(index: number): void
  arm(index: number): void
  read(last: boolean): ProbeRun
  mutations(): number
  type(index: number): { kind: string; options: string[]; listens: boolean }
  nameOf(element: Element): string
  roleOf(element: Element): string
}

declare global {
  interface Window {
    __controls?: Probe
  }
}

/**
 * Runs in the page before any of its scripts: remembers who listens for clicks, and answers the questions below from
 * inside. Keep it free of imports: the browser gets its source text.
 */
export function pageProbe() {
  if (window.__controls) return
  type Changed = { target: Element; name: string; before: string | null }
  const CLICKS = ["click", "mousedown", "mouseup", "pointerdown", "pointerup"]
  const KEYS = ["keydown", "keyup", "keypress"]
  const LAYER =
    '[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"],dialog[open],[popover]:popover-open'
  const COMPOSITE =
    '[role="menu"],[role="menubar"],[role="listbox"],[role="tablist"],[role="radiogroup"],[role="toolbar"],[role="tree"],[role="grid"]'
  const TOOLTIP = '[role="tooltip"],[data-component^="tooltip"]:not([data-component$="trigger"])'
  const ROLES = new Set([
    "button",
    "link",
    "menuitem",
    "menuitemradio",
    "menuitemcheckbox",
    "switch",
    "checkbox",
    "radio",
    "tab",
    "option",
    "textbox",
    "searchbox",
    "combobox",
    "slider",
    "spinbutton",
    "treeitem",
  ])

  // Who listens. Solid keeps delegated handlers on the element as $$click, React as a props object.
  const heard = new WeakMap<EventTarget, Map<string, Set<unknown>>>()
  const add = EventTarget.prototype.addEventListener
  const remove = EventTarget.prototype.removeEventListener
  EventTarget.prototype.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) {
    const self = this ?? window
    if (listener) {
      const types = heard.get(self) ?? new Map<string, Set<unknown>>()
      heard.set(self, types)
      types.set(type, (types.get(type) ?? new Set()).add(listener))
    }
    return add.call(self, type, listener, options)
  }
  EventTarget.prototype.removeEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) {
    const self = this ?? window
    heard.get(self)?.get(type)?.delete(listener)
    return remove.call(self, type, listener, options)
  }
  const hears = (element: Element, types: string[]) => {
    const own = element as unknown as Record<string, unknown>
    const react = Object.keys(element).find((key) => key.startsWith("__reactProps$"))
    const props = (react ? own[react] : undefined) as Record<string, unknown> | undefined
    return types.some(
      (type) =>
        !!heard.get(element)?.get(type)?.size ||
        typeof own[`$$${type}`] === "function" ||
        typeof own[`on${type}`] === "function" ||
        (props &&
          Object.keys(props).some((key) => key.toLowerCase() === `on${type}` && typeof props[key] === "function")),
    )
  }

  // The tree, shadow roots included.
  const up = (node: Node): Node | null => node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
  const holds = (outer: Node, inner: Node | null): boolean => {
    for (let node = inner; node; node = up(node)) if (node === outer) return true
    return false
  }
  const ancestors = (element: Element) => {
    const out: Element[] = []
    for (let node = up(element); node; node = up(node)) if (node instanceof Element) out.push(node)
    return out
  }
  const all = (root: Document | ShadowRoot | Element = document): Element[] =>
    Array.from(root.querySelectorAll("*")).flatMap((element) =>
      element.shadowRoot ? [element, ...all(element.shadowRoot)] : [element],
    )
  const active = (): Element | null => {
    let element = document.activeElement
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
    return element
  }
  const pathOf = (element: Element) =>
    [element, ...ancestors(element)]
      .filter((item) => item !== document.documentElement)
      .map((item) => {
        const nth = Array.from(up(item)?.childNodes ?? [])
          .filter((other) => other instanceof Element && other.localName === item.localName)
          .indexOf(item)
        return nth > 0 ? `${item.localName}:${nth}` : item.localName
      })
      .reverse()
      .join(">")
  const drawn = (element: Element) => {
    if (element.checkVisibility && !element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      return false
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  }
  const clean = (text: string | null | undefined) => (text ?? "").replace(/[\s\u00a0\u200b]+/g, " ").trim()

  // Names and roles: the parts of the accessible name rules that the boards and the app use. The browser's own names
  // are not used, because everything behind an open dialog has none.
  const inside = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ""
    if (!(node instanceof Element)) return ""
    if (node.getAttribute("aria-hidden") === "true" || ["style", "script", "template"].includes(node.localName))
      return ""
    const style = getComputedStyle(node)
    if (style.display === "none" || style.visibility === "hidden") return ""
    const label = clean(node.getAttribute("aria-label"))
    if (label) return ` ${label} `
    if (node.localName === "img") return ` ${node.getAttribute("alt") ?? ""} `
    if (node.localName === "svg") return ` ${node.querySelector(":scope > title")?.textContent ?? ""} `
    const text = Array.from(node.childNodes).map(inside).join("")
    return style.display.startsWith("inline") && !style.display.includes("-") ? text : ` ${text} `
  }
  const nameOf = (element: Element): string => {
    const by = element.getAttribute("aria-labelledby")
    if (by) {
      const text = clean(
        by
          .split(/\s+/)
          .map((id) => (element.getRootNode() as Document).getElementById?.(id))
          .map((item) => (item ? clean(item.getAttribute("aria-label")) || inside(item) : ""))
          .join(" "),
      )
      if (text) return text
    }
    const label = clean(element.getAttribute("aria-label"))
    if (label) return label
    const field =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    if (field) {
      const labels = clean(
        Array.from(element.labels ?? [])
          .map((item) =>
            Array.from(item.childNodes)
              .filter((node) => node !== element)
              .map(inside)
              .join(""),
          )
          .join(" "),
      )
      if (labels) return labels
      if (element instanceof HTMLInputElement && ["button", "submit", "reset"].includes(element.type))
        return clean(element.value) || element.type
      return (
        clean(element.getAttribute("title")) ||
        clean(element.getAttribute("placeholder")) ||
        clean(element.getAttribute("aria-placeholder"))
      )
    }
    if (roleOf(element) !== "textbox") {
      const text = clean(Array.from(element.childNodes).map(inside).join(""))
      if (text) return text
    }
    return (
      clean(element.getAttribute("title")) ||
      clean(element.getAttribute("aria-placeholder")) ||
      clean(element.getAttribute("data-placeholder"))
    )
  }
  /** The control role of an element, `clickable` for one that only has a handler, or nothing. */
  const roleOf = (element: Element): string => {
    const given = element.getAttribute("role")?.trim().split(/\s+/)[0]
    if (given && ROLES.has(given)) return given
    const resizes = () => /resize/.test(getComputedStyle(element).cursor)
    if (given === "separator")
      return element.hasAttribute("tabindex") || hears(element, CLICKS) || resizes() ? "separator" : ""
    const tag = element.localName
    if (tag === "button" || tag === "summary") return "button"
    if (tag === "a" && element.hasAttribute("href")) return "link"
    if (tag === "textarea") return "textbox"
    if (tag === "select") return "combobox"
    if (element instanceof HTMLInputElement) {
      if (element.type === "hidden") return ""
      if (["button", "submit", "reset", "image", "file", "color"].includes(element.type)) return "button"
      if (element.type === "checkbox") return "checkbox"
      if (element.type === "radio") return "radio"
      if (element.type === "range") return "slider"
      if (element.type === "number") return "spinbutton"
      if (element.type === "search") return "searchbox"
      return element.hasAttribute("list") ? "combobox" : "textbox"
    }
    if (element instanceof HTMLElement && element.isContentEditable && !element.parentElement?.isContentEditable)
      return "textbox"
    if ([document.documentElement, document.body].includes(element as HTMLElement) || element.matches(LAYER)) return ""
    // A message such as a toast hears the pointer to be swiped away. It is for a click only with the pointing hand.
    if (["status", "alert"].includes(given ?? "") && getComputedStyle(element).cursor !== "pointer") return ""
    if (hears(element, CLICKS)) return resizes() ? "separator" : "clickable"
    // No handler of its own, but the pointing hand starts here: a handler further out may be meant for it.
    const parent = element.parentElement
    return parent &&
      element.localName !== "label" &&
      getComputedStyle(element).cursor === "pointer" &&
      getComputedStyle(parent).cursor !== "pointer"
      ? "clickable"
      : ""
  }

  /** A native input is often a hidden box under drawn parts. This is the part a person clicks. */
  const surfaceOf = (element: Element): Element => {
    if (!(element instanceof HTMLInputElement)) return element
    const box = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    const hidden =
      box.width < 4 || box.height < 4 || style.opacity === "0" || style.clipPath !== "none" || !drawn(element)
    if (!hidden) return element
    if (!["checkbox", "radio"].includes(element.type)) return Array.from(element.labels ?? []).find(drawn) ?? element
    const near = ancestors(element).slice(0, 3)
    const group = near.filter((item) => item.querySelectorAll("input").length === 1)
    const part = group
      .flatMap((item) => [...Array.from(item.querySelectorAll("*")), item])
      .find(
        (item) =>
          item !== element &&
          drawn(item) &&
          item.getBoundingClientRect().width >= 4 &&
          (item.localName === "label" || hears(item, CLICKS)),
      )
    return part ?? Array.from(element.labels ?? []).find(drawn) ?? element
  }

  /** What is left of a box after every scrolling or clipping area around it, and the area that cut it off whole. */
  const clip = (element: Element) => {
    const outer = element.getBoundingClientRect()
    let box = { left: outer.left, top: outer.top, right: outer.right, bottom: outer.bottom }
    let cut = false
    let gone = false
    let fixed = getComputedStyle(element).position === "fixed"
    for (const item of ancestors(element)) {
      if (fixed) break
      const style = getComputedStyle(item)
      fixed = style.position === "fixed"
      if (
        item === document.body ||
        item === document.documentElement ||
        !/auto|scroll|hidden|clip/.test(`${style.overflowX} ${style.overflowY}`)
      )
        continue
      const view = item.getBoundingClientRect()
      const next = {
        left: Math.max(box.left, view.left),
        top: Math.max(box.top, view.top),
        right: Math.min(box.right, view.right),
        bottom: Math.min(box.bottom, view.bottom),
      }
      if (next.right - next.left < 2 || next.bottom - next.top < 2) {
        // Out of view: it is put where its area cuts it off, so a region that holds that edge holds the control.
        cut = true
        // An area that cannot scroll to it (a closed drawer, a panel folded to nothing) does not show it at all.
        if (!/auto|scroll/.test(`${style.overflowX} ${style.overflowY}`) || view.width < 4 || view.height < 4)
          gone = true
        const x = Math.min(Math.max(box.left, view.left), Math.max(view.left, view.right - 2))
        const y = Math.min(Math.max(box.top, view.top), Math.max(view.top, view.bottom - 2))
        box = { left: x, top: y, right: x + 2, bottom: y + 2 }
        continue
      }
      box = next
    }
    // A page that scrolls itself: below the window is out of view too. What lies left of or above it never comes.
    if (!fixed && !cut) {
      const right = Math.max(document.documentElement.scrollWidth - scrollX, innerWidth)
      const bottom = Math.max(document.documentElement.scrollHeight - scrollY, innerHeight)
      if (box.right + scrollX <= 0 || box.bottom + scrollY <= 0 || box.left >= right || box.top >= bottom) gone = true
      else if (box.top >= innerHeight || box.left >= innerWidth || box.bottom <= 0 || box.right <= 0) {
        cut = true
        const x = Math.min(Math.max(box.left, 0), innerWidth - 2)
        const y = Math.min(Math.max(box.top, 0), innerHeight - 2)
        box = { left: x, top: y, right: x + 2, bottom: y + 2 }
      }
    }
    return { rect: { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top }, cut, gone }
  }
  const layerOf = (element: Element) =>
    [element, ...ancestors(element)].find((item) => item !== element && item.matches(LAYER))
  const layers = () => all().filter((item) => item.matches(LAYER) && drawn(item))

  let items: { element: Element; surface: Element; control: Control }[] = []
  let quietAreas: string[] = []
  const collect = () => {
    const found = all()
      .map((element) => ({ element, role: roleOf(element) }))
      .filter((item) => item.role)
      .map((item) => ({ ...item, surface: surfaceOf(item.element) }))
      .filter((item) => drawn(item.surface) && !clip(item.surface).gone)
    const real = found.filter((item) => item.role !== "clickable")
    const parts = new Set(
      real
        .filter((item) => item.surface !== item.element)
        .flatMap((item) => [
          item.surface,
          ...ancestors(item.element)
            .slice(0, 2)
            .filter((near) => near.querySelectorAll("input").length === 1),
        ]),
    )
    quietAreas = []
    const kept = found.filter((item) => {
      if (item.role !== "clickable") return true
      if (parts.has(item.element) || item.element.localName === "label") return false
      // A handler inside a control (its icon) is that control's.
      const box = item.element.getBoundingClientRect()
      const around = real.find((other) => other.element !== item.element && holds(other.element, item.element))
      if (around) {
        // Unless it is a small part with words or a name of its own, such as the cross of a tab.
        const outer = around.surface.getBoundingClientRect()
        return (
          hears(item.element, CLICKS) &&
          box.width * box.height < 0.4 * outer.width * outer.height &&
          !!nameOf(item.element) &&
          nameOf(item.element) !== nameOf(around.element)
        )
      }
      const holdsControls = real.some((other) => other.element !== item.element && holds(item.element, other.element))
      const ownText = (node: Node): boolean =>
        Array.from(node.childNodes).some((child) =>
          child.nodeType === Node.TEXT_NODE
            ? !!clean(child.textContent)
            : child instanceof Element &&
              !real.some((other) => other.element === child) &&
              drawn(child) &&
              ownText(child),
        )
      const area = (holdsControls && !ownText(item.element)) || box.width * box.height > 0.5 * innerWidth * innerHeight
      // A box around one control (a tooltip's trigger) is no area worth telling about.
      const only =
        found.filter((other) => other.role !== "clickable" && holds(item.element, other.element)).length === 1
      if (area && !only)
        quietAreas.push(`${describe(item.element)} (${Math.round(box.width)} x ${Math.round(box.height)})`)
      return !area
    })
    // Of nested handlers with the same name, the outermost is the one a person sees as the control.
    const outer = kept.filter(
      (item) =>
        item.role !== "clickable" ||
        !kept.some(
          (other) =>
            other !== item &&
            other.role === "clickable" &&
            holds(other.element, item.element) &&
            nameOf(other.element) === nameOf(item.element),
        ),
    )
    items = outer.map((item) => {
      const element = item.element
      const box = clip(item.surface)
      const attr = (name: string) => element.getAttribute(name) ?? undefined
      const native =
        element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)
          ? String(element.checked)
          : undefined
      const checked = attr("aria-checked") ?? native
      const selected = attr("aria-selected")
      const pressed = attr("aria-pressed")
      const current = attr("aria-current")
      return {
        element,
        surface: item.surface,
        control: {
          path: pathOf(element),
          role: item.role,
          name: nameOf(element),
          text: textOf(element),
          pressed,
          checked,
          expanded:
            attr("aria-expanded") ??
            (element.localName === "summary" ? String((element.parentElement as HTMLDetailsElement).open) : undefined),
          selected,
          disabled: element.matches(":disabled") || attr("aria-disabled") === "true" || !!element.closest("[inert]"),
          chosen:
            (checked === "true" && /radio/.test(item.role)) ||
            selected === "true" ||
            pressed === "true" ||
            (!!current && current !== "false"),
          rect: box.rect,
          scrolled: box.cut,
          kind: attr("data-component") ?? attr("data-vxs-part") ?? element.getAttribute("class") ?? "",
          vague: item.role === "clickable" && getComputedStyle(element).cursor !== "pointer",
          layer: layerOf(element) ? pathOf(layerOf(element)!) : undefined,
          around: ancestors(element)
            .filter(
              (near) =>
                near !== document.body &&
                near !== document.documentElement &&
                !near.matches(LAYER) &&
                hears(near, [...CLICKS, ...KEYS]),
            )
            .map(pathOf)
            .join("|"),
        },
      }
    })
    return items.map((item) => item.control)
  }
  const describe = (element: Element) => {
    const role = roleOf(element) || element.getAttribute("role") || element.localName
    const hook = Array.from(element.attributes).find((item) => item.name.startsWith("data-"))
    const name = nameOf(element) || clean(element.textContent)
    return `${role}${name ? ` "${name.slice(0, 60)}"` : hook ? ` [${hook.name}${hook.value ? `="${hook.value.slice(0, 40)}"` : ""}]` : ""}`
  }
  const deepFromPoint = (x: number, y: number) => {
    let hit = document.elementFromPoint(x, y)
    while (hit?.shadowRoot) {
      const next = hit.shadowRoot.elementFromPoint(x, y)
      if (!next || next === hit) break
      hit = next
    }
    return hit
  }

  // Recording.
  const changed = { count: 0 }
  let records: MutationRecord[] = []
  // A part of the page that keeps changing by itself (a clock, a spinner) must not keep the check waiting.
  const restless = new WeakMap<Node, number>()
  const observer = new MutationObserver((list) => {
    for (const target of new Set(list.map((record) => record.target))) {
      const turns = (restless.get(target) ?? 0) + 1
      restless.set(target, turns)
      if (turns <= 4) changed.count++
    }
    if (armed) records.push(...list)
  })
  let armed:
    | undefined
    | {
        element?: Element
        surface?: Element
        name: string
        text: string
        state: Map<string, string>
        values: Map<Element, string>
        active: Element | null
        href: string
        layers: Element[]
        scroll: Map<Element, { top: number; left: number }>
        before: Control[]
        elements: Element[]
        known: WeakSet<Element>
        sight: ReturnType<typeof look>
        pictures: string
        crashed: boolean
      }
  let log: Effect[] = []
  const note = (kind: Effect["kind"], text: string, sig = text, place = sig, alarm = false) => {
    if (armed) log.push({ kind, sig: `${kind}:${sig}`, place: `${kind}:${place}`, text, ...(alarm ? { alarm } : {}) })
  }
  const watch = () => {
    observer.disconnect()
    const options = {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      characterData: true,
      characterDataOldValue: true,
    }
    observer.observe(document, options)
    for (const element of all()) if (element.shadowRoot) observer.observe(element.shadowRoot, options)
  }
  const LOGS =
    /(^|[./])(log|logs|logger|telemetry|analytics|track|tracking|metrics|captureException|captureEvent)([./]|$)/i
  // The desktop bridge: whatever a test puts at window.api, every call through it is written down.
  const bridge = (value: unknown, name: string): unknown => {
    if (!value || (typeof value !== "object" && typeof value !== "function")) return value
    return new Proxy(typeof value === "function" ? function () {} : {}, {
      get: (_, key) => {
        const next = Reflect.get(value as object, key)
        return typeof key === "string"
          ? bridge(typeof next === "function" ? next.bind(value) : next, `${name}.${key}`)
          : next
      },
      has: (_, key) => Reflect.has(value as object, key),
      ownKeys: () => [],
      apply: (_, self, input) => {
        note(LOGS.test(name) ? "log" : "bridge", `calls ${name}`)
        return Reflect.apply(value as () => unknown, self, input)
      },
    })
  }
  let api: unknown
  try {
    Object.defineProperty(window, "api", {
      configurable: true,
      get: () => api,
      set: (value) => (api = bridge(value, "window.api")),
    })
  } catch {
    // Something put a fixed window.api there first: its calls are not seen, what they change is.
  }
  const hook = <T extends object>(
    target: T | undefined,
    name: string,
    kind: Effect["kind"],
    text: (input: unknown[]) => string,
    instead?: () => unknown,
  ) => {
    const real = target && (Reflect.get(target, name) as ((...input: unknown[]) => unknown) | undefined)
    if (!target || typeof real !== "function") return
    const value = function (this: unknown, ...input: unknown[]) {
      note(kind, text(input))
      return instead ? instead() : real.apply(this, input)
    }
    try {
      Object.defineProperty(target, name, { configurable: true, writable: true, value })
    } catch {
      return
    }
  }
  hook(
    typeof Clipboard === "undefined" ? undefined : Clipboard.prototype,
    "writeText",
    "copy",
    () => "copies text",
    () => Promise.resolve(),
  )
  hook(
    typeof Clipboard === "undefined" ? undefined : Clipboard.prototype,
    "write",
    "copy",
    () => "copies",
    () => Promise.resolve(),
  )
  const command = typeof document.execCommand === "function" ? document.execCommand.bind(document) : undefined
  if (command)
    document.execCommand = (name: string, ...rest: [boolean?, string?]) => {
      // The clipboard belongs to the whole machine: parallel pages must not share it.
      if (!/^(copy|cut)$/i.test(name)) return command(name, ...rest)
      note("copy", "copies text")
      return true
    }
  if (typeof Notification !== "undefined")
    window.Notification = new Proxy(Notification, {
      construct: (_, input: unknown[]) => {
        note("open", `notifies "${String(input[0])}"`)
        return new EventTarget()
      },
    })
  hook(
    window,
    "open",
    "open",
    (input) => `opens ${String(input[0])}`,
    () => null,
  )
  hook(
    window,
    "print",
    "open",
    () => "prints",
    () => undefined,
  )
  hook(
    typeof Navigator === "undefined" ? undefined : Navigator.prototype,
    "share",
    "open",
    () => "shares",
    () => Promise.resolve(),
  )
  hook(
    typeof HTMLInputElement === "undefined" ? undefined : HTMLInputElement.prototype,
    "showPicker",
    "file",
    () => "opens a picker",
    () => undefined,
  )
  hook(typeof HTMLMediaElement === "undefined" ? undefined : HTMLMediaElement.prototype, "play", "play", () => "plays")
  hook(
    typeof HTMLMediaElement === "undefined" ? undefined : HTMLMediaElement.prototype,
    "pause",
    "play",
    () => "pauses",
  )
  hook(
    typeof Element === "undefined" ? undefined : Element.prototype,
    "requestFullscreen",
    "open",
    () => "goes full screen",
    () => Promise.resolve(),
  )
  if (typeof Storage !== "undefined") {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      if (this.getItem(key) !== String(value)) note("save", `saves ${key}`)
      return set.call(this, key, value)
    }
    const drop = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (key: string) {
      if (this.getItem(key) !== null) note("save", `saves ${key}`)
      return drop.call(this, key)
    }
  }
  // A link the page leaves to the browser. It is never followed out of the page: the answer is the address.
  add.call(window, "click", (event) => {
    const link = event
      .composedPath()
      .find((item): item is HTMLAnchorElement => item instanceof HTMLAnchorElement && item.hasAttribute("href"))
    if (!armed || !link || event.defaultPrevented) return
    const url = new URL(link.href, location.href)
    if (["mailto:", "tel:"].includes(url.protocol)) note("open", `opens ${url.protocol} link`)
    else if (url.origin !== location.origin || (link.target && link.target !== "_self"))
      note("open", `opens ${url.href}`)
    else return
    event.preventDefault()
  })

  const STATES = ["pressed", "checked", "selected", "current", "valuenow", "valuetext", "disabled", "label"]
  const stateOf = (element: Element) => {
    const out = new Map(
      STATES.map((name) => [name, element.getAttribute(`aria-${name}`) ?? ""] as const) as [string, string][],
    )
    out.set(
      "expanded",
      element.getAttribute("aria-expanded") ??
        (element.localName === "summary" ? String((element.parentElement as HTMLDetailsElement).open) : ""),
    )
    const native = element as HTMLInputElement
    if (["checkbox", "radio"].includes(native.type)) out.set("checked", String(native.checked))
    else if (["input", "textarea", "select"].includes(element.localName)) out.set("value", native.value)
    else if (roleOf(element) === "textbox") out.set("value", clean(element.textContent))
    if (native.disabled) out.set("disabled", "true")
    return out
  }
  const textOf = (element: Element) =>
    roleOf(element) === "textbox" ? "" : clean(element instanceof HTMLElement ? element.innerText : element.textContent)
  const picturesOf = (element: Element) =>
    all(element)
      .filter((item) => item.localName === "svg" || item.localName === "img")
      .map((item) => item.outerHTML.replace(/ (id|style|class)="[^"]*"/g, ""))
      .join()
  const valuesOf = () =>
    new Map(
      all()
        .filter((item) => ["input", "textarea", "select"].includes(item.localName))
        .map((item) => [item, `${(item as HTMLInputElement).value}|${(item as HTMLInputElement).checked}`] as const),
    )
  const scrollsOf = () =>
    new Map(
      all()
        .filter((item) => item.scrollHeight > item.clientHeight + 1 || item.scrollWidth > item.clientWidth + 1)
        .map((item) => [item, { top: item.scrollTop, left: item.scrollLeft }] as const),
    )
  /** The pieces of an element that a person can tell apart, its text aside. */
  const pieceOf = (element: Element): string[] => {
    if (element instanceof HTMLCanvasElement) return ["picture canvas"]
    if (["svg", "img", "video", "iframe"].includes(element.localName))
      return [`picture ${element.outerHTML.replace(/ (id|style|class)="[^"]*"/g, "").slice(0, 400)}`]
    if (element.closest("svg")) return []
    const role = roleOf(element)
    const states = [
      "role",
      "aria-label",
      "aria-pressed",
      "aria-checked",
      "aria-expanded",
      "aria-selected",
      "aria-current",
      "disabled",
    ]
      .map((name) => element.getAttribute(name) ?? "")
      .join(",")
    if (role) return [`control ${role} ${states}`]
    if (element.childElementCount || clean(element.textContent)) return []
    const box = element.getBoundingClientRect()
    return [`box ${Math.round(box.width / 4)} ${Math.round(box.height / 4)}`]
  }
  const drawing = (canvas: HTMLCanvasElement) => {
    try {
      return canvas.toDataURL()
    } catch {
      return "unreadable"
    }
  }
  /** Everything drawn: its pieces, counted, and how each element looks. Tooltips are left out. */
  const look = () => {
    const pieces = new Map<string, number>()
    const looks = new Map<Element, string>()
    const order: string[] = []
    const drawings = new Map<Element, string>()
    const count = (piece: string) => {
      pieces.set(piece, (pieces.get(piece) ?? 0) + 1)
      order.push(piece)
    }
    for (const element of all(document.body)) {
      if (!drawn(element) || element.closest(TOOLTIP)) continue
      for (const piece of pieceOf(element)) count(piece)
      if (element instanceof HTMLCanvasElement) drawings.set(element, drawing(element))
      for (const node of Array.from(element.childNodes))
        if (node.nodeType === Node.TEXT_NODE && clean(node.textContent)) count(`text ${clean(node.textContent)}`)
      const style = getComputedStyle(element)
      const box = element.getBoundingClientRect()
      looks.set(
        element,
        [
          element instanceof HTMLElement ? `${element.offsetLeft},${element.offsetTop}` : "",
          Math.round(box.width),
          Math.round(box.height),
          style.color,
          style.backgroundColor,
          style.backgroundImage,
          style.borderTopColor,
          style.borderTopWidth,
          style.opacity,
          style.boxShadow,
          style.fontWeight,
          style.fontSize,
          style.transform,
          style.filter,
          style.textDecorationLine,
        ].join(" "),
      )
    }
    return { pieces, looks, order, drawings }
  }
  const crashed = () => !!document.querySelector("vite-error-overlay, [data-tauri-drag-region].h-screen.w-screen h1")

  const arm = (index: number) => {
    const item = items[index]
    const before = collect()
    const known = new WeakSet(items.map((other) => other.element))
    watch()
    records = []
    log = []
    armed = {
      element: item?.element,
      surface: item?.surface,
      name: item ? nameOf(item.element) : "",
      text: item ? textOf(item.element) : "",
      state: item ? stateOf(item.element) : new Map(),
      values: valuesOf(),
      active: active(),
      href: location.href,
      layers: layers(),
      scroll: scrollsOf(),
      before,
      elements: items.map((other) => other.element),
      known,
      sight: look(),
      pictures: item ? picturesOf(item.element) : "",
      crashed: crashed(),
    }
  }
  /** Attributes that only say where the pointer or the focus is, or that tie elements together. */
  const PASSING =
    /hover|press|focus|highlight|^aria-(describedby|activedescendant|controls|owns|labelledby)$|^(id|tabindex)$/
  /** What has happened since `arm`; `last` ends the recording. */
  const read = (last: boolean): ProbeRun => {
    const was = armed!
    const kept = log
    // Listing again gives new numbers; the caller goes on using those it has.
    const numbered = items
    log = [...kept]
    records.push(...observer.takeRecords())
    const element = was.element
    const inOwn = (node: Node) => !!element && (holds(element, node) || (!!was.surface && holds(was.surface, node)))
    const own = (node: Node) => {
      if (!element) return false
      if (inOwn(node)) return true
      // A wrapper that is the control's own size and holds nothing else is part of its look.
      if (!(node instanceof Element) || !holds(node, element)) return false
      const a = node.getBoundingClientRect()
      const b = (was.surface ?? element).getBoundingClientRect()
      return (
        a.width * a.height <= 1.6 * b.width * b.height &&
        was.before.length > 0 &&
        !was.before.some((other) => other.path !== pathOf(element) && other.path.startsWith(`${pathOf(node)}>`))
      )
    }
    const skip = (node: Node) =>
      node.nodeType === Node.COMMENT_NODE ||
      (node.nodeType === Node.TEXT_NODE && !clean(node.textContent)) ||
      (node instanceof Element &&
        (["script", "style", "link", "meta", "title", "head"].includes(node.localName) ||
          node.matches(TOOLTIP) ||
          !!node.closest(TOOLTIP) ||
          !!node.querySelector(TOOLTIP) ||
          node.hasAttribute("data-focus-trap")))
    const inTooltip = (node: Node) => {
      const near = node instanceof Element ? node : node.parentElement
      return !!near?.closest(`${TOOLTIP},head`)
    }
    const added = new Map<Node, Node>()
    const removed = new Map<Node, Node>()
    const attributes: Changed[] = []
    const texts = new Map<Node, string>()
    for (const record of records) {
      if (record.type === "characterData" && !texts.has(record.target)) texts.set(record.target, record.oldValue ?? "")
      if (
        record.type === "attributes" &&
        !attributes.some((item) => item.target === record.target && item.name === record.attributeName)
      )
        attributes.push({ target: record.target as Element, name: record.attributeName!, before: record.oldValue })
      for (const node of Array.from(record.addedNodes)) if (!removed.delete(node)) added.set(node, record.target)
      for (const node of Array.from(record.removedNodes)) if (!added.delete(node)) removed.set(node, record.target)
    }
    // What a person can see that was not there before, or is not there any more. A page that draws the same words,
    // icons and boxes again has changed nothing, however much of its tree is new.
    const sight = look()
    const differs = new Set<string>()
    for (const [piece, count] of sight.pieces) if (count !== (was.sight.pieces.get(piece) ?? 0)) differs.add(piece)
    for (const piece of was.sight.pieces.keys()) if (!sight.pieces.has(piece)) differs.add(piece)
    const seen = (node: Node, drawnOnly: boolean) => {
      const nodes = [node, ...(node instanceof Element ? all(node) : [])]
      const texts = nodes.flatMap((item) =>
        item.nodeType === Node.TEXT_NODE
          ? [item]
          : Array.from(item.childNodes).filter((child) => child.nodeType === Node.TEXT_NODE),
      )
      const parts = nodes.filter((item): item is Element => item instanceof Element)
      const boxes = drawnOnly ? parts.filter(drawn) : parts
      return [...texts.map((item) => `text ${clean(item.textContent)}`), ...boxes.flatMap(pieceOf)].some((piece) =>
        differs.has(piece),
      )
    }
    const restyled = Array.from(sight.looks)
      .filter(([item, now]) => was.sight.looks.has(item) && was.sight.looks.get(item) !== now)
      .map(([item]) => item)
    const hid = Array.from(was.sight.looks.keys()).filter((item) => item.isConnected && !sight.looks.has(item))
    const hiddenBefore = (target: Element) => !was.sight.looks.has(target)
    const words = (node: Node) =>
      clean(node instanceof HTMLElement && node.isConnected ? node.innerText : node.textContent).slice(0, 80)
    const visible = (node: Node) =>
      node instanceof Element
        ? drawn(node) || Array.from(node.querySelectorAll("*")).some(drawn)
        : !!node.parentElement && drawn(node.parentElement)
    const refusal = (node: Node) => {
      const live = '[role="alert"],[role="status"],[aria-live],[data-component*="toast"],[data-sonner-toaster]'
      const near = node instanceof Element ? node : node.parentElement
      return (
        (!!near &&
          (!!near.closest(live) || !!near.querySelector(live)) &&
          /\b(error|failed|couldn.t|could not|can.t|cannot|unable|went wrong|not available|try again|not found|unavailable|no \w+ found|first)\b/i.test(
            words(near),
          )) ||
        (!!near &&
          words(near).length < 120 &&
          /\b(coming soon|not (yet )?(implemented|supported|available|ready)|nothing happens yet)\b/i.test(words(near)))
      )
    }
    const tag = (node: Node) => (node instanceof Element ? node.localName : "text")
    for (const [node, target] of added) {
      if (!node.isConnected || skip(node) || inTooltip(target) || inOwn(target) || !visible(node)) continue
      if (Array.from(added.keys()).some((other) => other !== node && other.contains(node))) continue
      if (!seen(node, true)) {
        note("redraw", "draws the same thing again")
        continue
      }
      note(
        "dom",
        `shows ${words(node) ? `"${words(node)}"` : `a new ${tag(node)}`}`,
        `add ${pathOf(target as Element)} ${tag(node)} ${words(node)}`,
        `${pathOf(target as Element)}${target === document.body && node instanceof Element ? ` ${node.localName} ${words(node)}` : ""}`,
        refusal(node),
      )
    }
    for (const [node, target] of removed) {
      if (!target.isConnected || skip(node) || inTooltip(target) || inOwn(target)) continue
      if (
        node instanceof Element &&
        !clean(node.textContent) &&
        !node.querySelector("svg,img,button,input") &&
        !["svg", "img", "button", "input"].includes(node.localName)
      )
        continue
      // Closing the menu the control sits in is `layer-closed`, below.
      if (element && was.layers.some((layer) => holds(layer, element) && holds(node, layer))) continue
      if (!seen(node, false)) continue
      note(
        "dom",
        `takes away ${words(node) ? `"${words(node)}"` : `a ${tag(node)}`}`,
        `remove ${target instanceof Element ? pathOf(target) : ""} ${tag(node)} ${words(node)}`,
        target instanceof Element ? pathOf(target) : "",
      )
    }
    for (const [node, before] of texts) {
      if (
        !node.isConnected ||
        clean(before) === clean(node.textContent) ||
        inTooltip(node) ||
        inOwn(node) ||
        !visible(node)
      )
        continue
      note(
        "dom",
        `changes "${clean(before).slice(0, 40)}" to "${words(node)}"`,
        `text ${node.parentElement ? pathOf(node.parentElement) : ""} ${words(node)}`,
        node.parentElement ? pathOf(node.parentElement) : "",
      )
    }
    for (const item of attributes) {
      const now = item.target.getAttribute(item.name)
      if (Array.from(added.keys()).some((node) => node.contains(item.target))) continue
      if (
        !item.target.isConnected ||
        now === item.before ||
        PASSING.test(item.name) ||
        inTooltip(item.target) ||
        own(item.target)
      )
        continue
      // What is not drawn changes nothing for a person, unless this change is what hid it.
      if (!drawn(item.target) && !["class", "style", "hidden", "open"].includes(item.name)) continue
      if (!drawn(item.target) && hiddenBefore(item.target)) continue
      const looks = item.name === "class" || item.name === "style" || item.name.startsWith("data-")
      // A class or style that makes nothing look different is no change.
      if (
        looks &&
        ![...restyled, ...hid].some((other) => holds(item.target, other) && !own(other) && !inTooltip(other))
      )
        continue
      // The box around the control looks different and nothing else does: that is still the control's look.
      if (
        looks &&
        element &&
        holds(item.target, element) &&
        ![document.documentElement, document.body].includes(item.target as HTMLElement) &&
        ![...restyled, ...hid].some((other) => !holds(other, element) && !own(other))
      ) {
        note("near", `${describe(item.target)}, around it, looks different`.slice(0, 160), pathOf(item.target))
        continue
      }
      // The other tabs letting go of the choice belongs to choosing this one.
      const group =
        element && ["tab", "radio", "option", "menuitemradio"].includes(roleOf(element))
          ? (element.closest(COMPOSITE) ?? element.parentElement)
          : null
      if (
        group &&
        holds(group, item.target) &&
        (looks || /^aria-(selected|checked|pressed|current)$/.test(item.name)) &&
        ["tab", "radio", "option", "menuitemradio"].includes(roleOf(item.target))
      ) {
        note("self-state", "the choice moves to it", "choice")
        continue
      }
      note(
        looks ? "look" : "state",
        `${describe(item.target)}: ${item.name} ${item.before ?? "none"} to ${now ?? "none"}`.slice(0, 200),
        `${item.name} ${pathOf(item.target)} ${looks ? "" : now}`,
        `${item.name} ${pathOf(item.target)}`,
      )
    }
    // Styles can change with no element touched (a rewritten style sheet), and a picture can be painted over.
    if (
      restyled.length &&
      !log.some((item) => ["dom", "look", "state", "layer", "near", "redraw"].includes(item.kind))
    ) {
      const other = restyled.find((item) => !own(item) && !inTooltip(item) && !(element && holds(item, element)))
      if (other) note("look", `${describe(other)} looks different`, `restyled ${pathOf(other)}`)
    }
    for (const [canvas, before] of was.sight.drawings)
      if (canvas.isConnected && !inOwn(canvas) && sight.drawings.has(canvas) && sight.drawings.get(canvas) !== before)
        note("dom", `paints ${describe(canvas)}`, `canvas ${pathOf(canvas)}`)
    // The same pieces in another order, by moving what was there.
    const steady = (order: string[]) => order.filter((piece) => !differs.has(piece)).join("\n")
    const moved = records.some(
      (record) =>
        record.type === "childList" &&
        !inTooltip(record.target) &&
        !inOwn(record.target) &&
        Array.from(record.addedNodes).some((node) => node instanceof Element && was.sight.looks.has(node)),
    )
    if (moved && !log.some((item) => item.kind === "redraw") && steady(sight.order) !== steady(was.sight.order))
      note("dom", "puts things in another order", "order")
    for (const [field, before] of was.values)
      if (
        field !== element &&
        field.isConnected &&
        `${(field as HTMLInputElement).value}|${(field as HTMLInputElement).checked}` !== before
      )
        note("value", `changes ${describe(field)}`, pathOf(field))
    if (element) {
      if (element.isConnected && textOf(element) !== was.text && textOf(element))
        note("self-text", `its text "${was.text.slice(0, 60)}" becomes "${textOf(element).slice(0, 60)}"`, "text")
      if (element.isConnected && picturesOf(element) !== was.pictures) note("near", "its icon changes", "icon")
      const details = element.localName === "summary" ? (element.parentElement as HTMLDetailsElement) : null
      const now = stateOf(element)
      const filled = !!details && Array.from(details.childNodes).some((node) => node !== element && !skip(node))
      if (details && filled && now.get("expanded") !== was.state.get("expanded"))
        note("native", details.open ? "opens its details" : "closes its details")
      for (const [name, before] of was.state) {
        const after = now.get(name) ?? ""
        if (!element.isConnected || after === before) continue
        note(
          name === "expanded" ? "self-expanded" : "self-state",
          `its ${name} ${before || "none"} becomes ${after || "none"}`,
          name,
        )
      }
    }
    const focus = active()
    if (
      focus &&
      focus !== was.active &&
      focus !== document.body &&
      !(element && (holds(element, focus) || holds(focus, element) || own(focus)))
    )
      note("focus", `moves the focus to ${describe(focus)}`, pathOf(focus))
    const place = (href: string) => {
      const url = new URL(href)
      const target =
        url.hash.length > 1 &&
        (document.getElementById(decodeURIComponent(url.hash.slice(1))) || /^#[!/]/.test(url.hash))
      return url.origin === "null"
        ? url.pathname + (target ? url.hash : "")
        : url.origin + url.pathname + url.search + (target ? url.hash : "")
    }
    if (place(location.href) !== place(was.href))
      note(
        "route",
        `goes to ${location.protocol === "file:" ? "" : location.pathname}${location.search}${location.hash}`,
      )
    const layersNow = layers()
    for (const layer of layersNow)
      if (!was.layers.includes(layer))
        note("layer", `opens ${describe(layer)}`, `${layer.getAttribute("role")} ${nameOf(layer).slice(0, 40)}`)
    for (const layer of was.layers)
      if (!layersNow.includes(layer)) note("layer-closed", `closes ${describe(layer)}`, `${layer.getAttribute("role")}`)
    for (const [area, at] of was.scroll)
      if (area.isConnected && (Math.abs(area.scrollTop - at.top) > 4 || Math.abs(area.scrollLeft - at.left) > 4))
        note("scroll", `scrolls ${describe(area)}`.slice(0, 120), pathOf(area))
    const now = collect()
    const count = new Map<string, number>()
    const label = (control: Control) => `${control.role}|${control.name}`
    // Only what is still there counts as old. When most of the page was drawn again, its names must do.
    const stays = was.before.filter(
      (_, index) =>
        was.elements[index]!.isConnected && was.sight.looks.has(was.elements[index]!) && drawn(was.elements[index]!),
    )
    const redrawn = stays.length < was.before.length / 2
    for (const control of redrawn ? was.before : stays) count.set(label(control), (count.get(label(control)) ?? 0) + 1)
    // New controls: more of a role and name than before. Of equal ones, those in a menu or dialog are the new ones.
    const order = now
      .map((control, index) => ({ control, index, fresh: !was.known.has(items[index]!.element) }))
      .sort(
        (a, b) =>
          Number(!!a.control.layer) - Number(!!b.control.layer) ||
          Number(a.fresh) - Number(b.fresh) ||
          a.index - b.index,
      )
    const opened = order
      .filter((item) => {
        const left = count.get(label(item.control)) ?? 0
        if (left > 0) count.set(label(item.control), left - 1)
        // "Mode: Plan" where "Mode: Manual" was is the same button telling the new choice.
        const [title, rest] = item.control.name.split(": ")
        const renamed =
          !!rest &&
          was.before.some(
            (other) =>
              other.path === item.control.path &&
              other.role === item.control.role &&
              other.name.startsWith(`${title}: `),
          )
        return left <= 0 && item.fresh && !renamed
      })
      .sort((a, b) => a.index - b.index)
      .map((item) => item.control)
    const effects = log
    const broke = !was.crashed && crashed()
    if (last) armed = undefined
    else log = kept
    items = numbered
    return { effects, opened, crashed: broke }
  }

  /** The menu or list an element is a member of; a list without a role counts when a field says it steers it. */
  const groupOf = (element: Element) => {
    const group = element.parentElement?.closest(COMPOSITE)
    if (group) return group
    return ancestors(element).find(
      (near) =>
        !!near.id &&
        all().some(
          (item) =>
            (item.localName === "input" || item.localName === "textarea" || item.getAttribute("role") === "combobox") &&
            [item.getAttribute("aria-controls"), item.getAttribute("aria-owns")].some((ids) =>
              ids?.split(/\s+/).includes(near.id),
            ),
        ),
    )
  }

  const probe: Probe = {
    collect,
    areas: () => quietAreas,
    frames: () => all().filter((item) => ["iframe", "webview"].includes(item.localName) && drawn(item)).length,
    open: () => layers().length > 0,
    behind: () =>
      items.map((item) => {
        if (layerOf(item.element)) return false
        const box = clip(item.surface)
        const hit = deepFromPoint(box.rect.x + box.rect.width / 2, box.rect.y + box.rect.height / 2)
        if (!hit || holds(hit, item.surface) || holds(item.surface, hit)) return false
        // The outermost part of what was hit that is not also around the control.
        const over = [hit, ...ancestors(hit)].filter((near) => !holds(near, item.surface)).at(-1)!
        // In a list that scrolls, a neighbour can lie where the control is cut off.
        const host = ancestors(item.surface).find((near) =>
          /auto|scroll/.test(`${getComputedStyle(near).overflowX} ${getComputedStyle(near).overflowY}`),
        )
        if (box.cut && host && holds(host, hit)) return false
        return [hit, ...ancestors(hit)]
          .filter((near) => holds(over, near))
          .some((near) => {
            const cover = near.getBoundingClientRect()
            return (
              cover.width * cover.height >= 20_000 &&
              cover.left <= box.rect.x + 1 &&
              cover.top <= box.rect.y + 1 &&
              cover.right >= box.rect.x + box.rect.width - 1 &&
              cover.bottom >= box.rect.y + box.rect.height - 1
            )
          })
      }),
    hidden: () => {
      const listed = new Set(collect().map((control) => control.path))
      return all().flatMap((element) => {
        const role = roleOf(element)
        if (
          !role ||
          role === "separator" ||
          drawn(element) ||
          listed.has(pathOf(element)) ||
          element.closest(TOOLTIP) ||
          (element instanceof HTMLInputElement && element.type !== "text")
        )
          return []
        const host = ancestors(element).find(
          (near) => near !== document.body && near !== document.documentElement && drawn(near),
        )
        if (!host) return []
        const box = clip(host)
        if (box.gone) return []
        return [
          {
            path: pathOf(element),
            host: pathOf(host),
            control: { path: pathOf(element), role, name: nameOf(element) || clean(element.textContent) },
            at: { x: box.rect.x + box.rect.width / 2, y: box.rect.y + box.rect.height / 2 },
          },
        ]
      })
    },
    restAt: (path) => {
      const host = all().find((item) => pathOf(item) === path)
      if (!host) return null
      host.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
      const box = clip(host).rect
      for (const part of [0.5, 0.2, 0.8, 0.05, 0.95]) {
        const point = { x: box.x + box.width * part, y: box.y + box.height / 2 }
        const hit = deepFromPoint(point.x, point.y)
        if (hit && holds(host, hit)) return point
      }
      return null
    },
    focusAt: (path) => {
      const element = all().find((item) => pathOf(item) === path)
      if (!(element instanceof HTMLElement)) return false
      element.focus()
      return active() === element
    },
    inert: () => {
      // Something to click that means nothing. It is put where nothing else is.
      const element = document.createElement("button")
      element.type = "button"
      element.textContent = "-"
      element.setAttribute("style", "position:fixed;left:0;top:0;width:12px;height:12px;z-index:2147483647")
      document.body.append(element)
      element.focus()
      return { x: 6, y: 6 }
    },
    there: (key) => {
      const index = collect().findIndex((control) => control.path === key.path && control.role === key.role)
      return index < 0 ? null : { index, control: items[index]!.control }
    },
    find: (key) => {
      const controls = collect()
      const same = controls
        .map((control, index) => ({ control, index }))
        .filter((item) => item.control.role === key.role && item.control.name === key.name)
      const exact = same.find((item) => item.control.path === key.path)
      if (exact) return exact
      const shared = (path: string) => {
        const a = path.split(">").reverse()
        const b = key.path.split(">").reverse()
        const at = a.findIndex((part, index) => part !== b[index])
        return at < 0 ? a.length : at
      }
      // The menus at the end of the page move by a place or two; the kinds of boxes around a control do not change.
      const shape = (path: string) => path.replace(/:\d+/g, "")
      const best = same
        .filter((item) => shape(item.control.path) === shape(key.path))
        .map((item) => ({ ...item, shared: shared(item.control.path) }))
        .sort((a, b) => b.shared - a.shared)
      return best[0] && (best.length === 1 || best[0].shared > best[1]!.shared)
        ? { index: best[0].index, control: best[0].control }
        : null
    },
    spot: (index) => {
      const item = items[index]!
      const target = item.surface
      let cover = ""
      for (const block of ["nearest", "center"] as const) {
        target.scrollIntoView({ block, inline: "nearest", behavior: "instant" })
        const box = clip(target).rect
        const parts = [0.5, 0.3, 0.7, 0.12, 0.88]
        for (const y of parts)
          for (const x of parts) {
            const point = { x: box.x + box.width * x, y: box.y + box.height * y }
            const hit = deepFromPoint(point.x, point.y)
            if (!hit) continue
            // The nearest control around the hit must be this one: a row's own buttons are not the row.
            const owner = [hit, ...ancestors(hit)].find((near) =>
              items.some((other) => other.element === near || other.surface === near),
            )
            if (owner && (owner === item.element || owner === target)) return point
            const label = hit.closest("label")
            if (label && label.control === item.element) return point
            cover ||= describe(hit)
          }
      }
      return { covered: cover || "nothing of it is in the window" }
    },
    scrollers: () =>
      all()
        .filter(
          (item) =>
            item.scrollHeight > item.clientHeight + 20 &&
            item.clientHeight > 20 &&
            (/auto|scroll/.test(getComputedStyle(item).overflowY) || item === document.scrollingElement) &&
            drawn(item),
        )
        .map((item) => ({
          path: pathOf(item),
          top: item.scrollTop,
          height: item.scrollHeight,
          view: item.clientHeight,
        })),
    scrollTo: (path, top) => {
      const area = all().find((item) => pathOf(item) === path)
      if (area) area.scrollTop = top
      return !!area
    },
    siblings: (index) => {
      const item = items[index]!
      const group = item.element.closest(
        '[role="radiogroup"],[role="tablist"],[role="listbox"],[role="menu"],[role="group"],[role="toolbar"],[role="tree"],nav,ul',
      )
      const like = items
        .map((other, at) => ({ ...other, at }))
        .filter(
          (other) =>
            other.element !== item.element &&
            other.control.role === item.control.role &&
            !other.control.chosen &&
            !other.control.disabled &&
            !other.control.scrolled,
        )
      const near = like.filter(
        (other) => group?.contains(other.element) || other.element.parentElement === item.element.parentElement,
      )
      const kind = (element: Element) =>
        element.getAttribute("data-component") ?? element.getAttribute("data-vxs-part") ?? element.className
      const kin = like.filter((other) => kind(other.element) === kind(item.element))
      return [...near, ...kin]
        .filter((other, at, list) => list.findIndex((one) => one.at === other.at) === at)
        .sort((a, b) => Math.abs(a.at - index) - Math.abs(b.at - index))
        .slice(0, 2)
        .map((other) => ({ path: other.control.path, role: other.control.role, name: other.control.name }))
    },
    focus: (index) => {
      const element = items[index]!.element as HTMLElement
      element.focus({ preventScroll: false })
      return probe.at(index)
    },
    at: (index) => {
      const item = items[index]!
      // Drawn again since it was listed (a choice was made on the way to it): the same one at the same place counts.
      const again = item.element.isConnected
        ? undefined
        : all().find(
            (other) =>
              pathOf(other) === item.control.path &&
              roleOf(other) === item.control.role &&
              nameOf(other) === item.control.name,
          )
      if (again) items[index] = { ...item, element: again, surface: again }
      const element = items[index]!.element
      const now = active()
      if (!now || now === document.body) return false
      if (now === element) return true
      const pointed = now.getAttribute("aria-activedescendant")
      if (pointed) return element.id === pointed
      const layer = layerOf(element)
      if (!element.hasAttribute("data-highlighted") || !layer) return false
      return holds(layer, now) || (!!layer.id && !!now.getAttribute("aria-controls")?.split(/\s+/).includes(layer.id))
    },
    // Lit for the eye, while the focus stays in a field that does not say so: a screen reader hears nothing.
    silent: (index) => {
      const now = active()
      const field =
        now instanceof HTMLInputElement ||
        now instanceof HTMLTextAreaElement ||
        (now instanceof HTMLElement && now.isContentEditable)
      return field && now !== items[index]!.element && !now.getAttribute("aria-activedescendant")
    },
    // The field itself, while it leads a list.
    mute: (index) => active() === items[index]!.element && !active()!.getAttribute("aria-activedescendant"),
    lit: () =>
      all()
        .filter(
          (element) => element.matches("[data-active]:not([data-active=false]),[data-highlighted]") && drawn(element),
        )
        .map(pathOf)
        .join("\n"),
    nowhere: () => {
      const now = active()
      return !now || now === document.body || now === document.documentElement || !now.checkVisibility()
    },
    stop: (index) => {
      const element = items[index]!.element as HTMLElement
      // Text that can be edited is a stop by itself, though its tab index reads -1.
      return element.tabIndex >= 0 || (element.isContentEditable && !element.hasAttribute("tabindex"))
    },
    composite: (index) => {
      const group = groupOf(items[index]!.element)
      if (!group) return null
      const now = active()
      const owner = now && (now.getAttribute("aria-controls") ?? now.getAttribute("aria-owns"))
      return {
        members: items.filter((item) => holds(group, item.element)).length,
        focused:
          !!now && now !== document.body && (holds(group, now) || (!!owner && owner.split(/\s+/).includes(group.id))),
      }
    },
    enter: (index) => {
      const group = groupOf(items[index]!.element)
      const stops = group
        ? [group, ...Array.from(group.querySelectorAll("*"))].filter(
            (item) => item instanceof HTMLElement && item.tabIndex >= 0 && drawn(item),
          )
        : []
      // One of its own kind first: a search field in the group may move the choice and keep the focus.
      const stop = stops.find((item) => roleOf(item) === items[index]!.control.role) ?? stops[0]
      // The list may be led from outside: a search field that points at one row after another.
      const leader = group?.id
        ? all().find(
            (item) =>
              [item.getAttribute("aria-controls"), item.getAttribute("aria-owns")].some((ids) =>
                ids?.split(/\s+/).includes(group.id),
              ) &&
              item instanceof HTMLElement &&
              item.tabIndex >= 0 &&
              roleOf(item) !== "button",
          )
        : undefined
      if (leader instanceof HTMLElement) {
        leader.focus()
        return active() === leader
      }
      if (!(stop instanceof HTMLElement)) return false
      stop.focus()
      return active() === stop
    },
    outside: (index) => layers().filter((layer) => !holds(layer, items[index]!.element)).length,
    decoy: (index) => {
      const item = items[index]!
      const swap = (element: Element) => {
        const copy = element.cloneNode(true) as Element
        for (const part of [copy, ...Array.from(copy.querySelectorAll("*"))]) {
          for (const name of part.getAttributeNames())
            if (/^on|^(href|popovertarget|commandfor|command|for)$/.test(name)) part.removeAttribute(name)
          if (part.localName === "button") part.setAttribute("type", "button")
          if (part.localName === "a" && !part.hasAttribute("tabindex")) part.setAttribute("tabindex", "0")
        }
        element.replaceWith(copy)
        return copy
      }
      const element = swap(item.element)
      items[index] = { ...item, element, surface: item.surface === item.element ? element : item.surface }
    },
    arm: (index) => {
      // `collect` in `arm` may renumber: a decoy has lost its handlers and may not be a control any more.
      const item = items[index]
      if (!item) return arm(-1)
      const kept = items
      arm(index)
      items = kept
    },
    read,
    mutations: () => changed.count,
    type: (index) => {
      const element = items[index]!.element
      const options =
        element instanceof HTMLSelectElement
          ? Array.from(element.options)
              .filter((item) => !item.disabled && !item.selected)
              .map((item) => item.value)
          : []
      const kind =
        element instanceof HTMLInputElement ? element.type : element.localName === "select" ? "select" : "text"
      const types = ["input", "change", "beforeinput", ...KEYS]
      return {
        kind,
        options,
        listens: [element, ...ancestors(element)].some(
          (item) => item !== document.body && item !== document.documentElement && hears(item, types),
        ),
      }
    },
    nameOf,
    roleOf,
  }
  window.__controls = probe
  watch()
}

// Comparing the two lists.

const SHORTCUT =
  /\s*(?:[⌘⌥⇧⌃]\s*)+(?:[a-z0-9]|f\d+|enter|tab|space|esc|[^\sa-z0-9])?$|\s+(?:(?:ctrl|shift|alt|cmd|meta)\+)+\S{1,6}$/i
/** A name without the keys some rows print at their end (`New session ⌘N`), quotes made alike. */
export const plainName = (name: string) =>
  name.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(SHORTCUT, "").trim() || name

export type Difference = {
  board: Control
  app: Control
  fields: string[]
  /** The app only says more than the drawing does (a role, a closed state, a fuller name): no fault. */ better: boolean
}
export type Pairing = {
  same: number
  missing: Control[]
  extra: Control[]
  different: Difference[]
  pairs: { board: Control; app: Control }[]
}

const centre = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })
const apart = (a: Control, b: Control) =>
  Math.hypot(centre(a.rect).x - centre(b.rect).x, centre(a.rect).y - centre(b.rect).y)
/** Roles that say more than the board's plain button or bare handler does; a better role in the app is no fault. */
const refines = (board: string, app: string) =>
  board === "clickable" ||
  (board === "button" &&
    [
      "link",
      "menuitem",
      "menuitemradio",
      "menuitemcheckbox",
      "option",
      "tab",
      "radio",
      "switch",
      "checkbox",
      "treeitem",
    ].includes(app)) ||
  (board === "textbox" && ["searchbox", "combobox"].includes(app))

const words = (control: Control) => plainName(control.text.replace(/\s+/g, " "))
const begins = (a: string, b: string) => Math.min(a.length, b.length) >= 6 && (a.startsWith(b) || b.startsWith(a))

/** Pairs the controls: the same role and name first, the nearest of equals, the same words, then the same place. */
export function pairControls(board: Control[], app: Control[]): Pairing {
  const left = new Set(app)
  const pairs: { board: Control; app: Control }[] = []
  const rounds: { fits: (a: Control, b: Control) => boolean; reach: number }[] = [
    { fits: (a, b) => a.role === b.role && plainName(a.name) === plainName(b.name), reach: Infinity },
    {
      fits: (a, b) =>
        !!a.name &&
        plainName(a.name).toLowerCase() === plainName(b.name).toLowerCase() &&
        (refines(a.role, b.role) || a.role === b.role),
      reach: Infinity,
    },
    { fits: (a, b) => !!a.name && plainName(a.name) === plainName(b.name), reach: Infinity },
    {
      fits: (a, b) => (a.role === b.role || refines(a.role, b.role)) && !!words(a) && words(a) === words(b),
      reach: Infinity,
    },
    {
      fits: (a, b) => (a.role === b.role || refines(a.role, b.role)) && begins(plainName(a.name), plainName(b.name)),
      reach: 200,
    },
    { fits: (a, b) => a.role === b.role && !a.scrolled && !b.scrolled, reach: 16 },
    { fits: (a, b) => refines(a.role, b.role) && !a.scrolled && !b.scrolled, reach: 10 },
  ]
  const open = new Set(board)
  for (const round of rounds) {
    const near = Array.from(open)
      .flatMap((a) =>
        Array.from(left)
          .filter((b) => round.fits(a, b))
          .map((b) => ({ a, b, far: apart(a, b) })),
      )
      .filter((item) => item.far <= round.reach)
      .sort((x, y) => x.far - y.far)
    for (const item of near) {
      if (!open.has(item.a) || !left.has(item.b)) continue
      open.delete(item.a)
      left.delete(item.b)
      pairs.push({ board: item.a, app: item.b })
    }
  }
  const compared = pairs.map((pair) => {
    const a = pair.board
    const b = pair.app
    const states = (["pressed", "checked", "selected", "expanded", "disabled"] as const)
      .filter((field) => String(a[field] ?? "none") !== String(b[field] ?? "none"))
      .map((field) => ({
        better: a[field] === undefined && b[field] === "false",
        text: `${field} ${a[field] ?? "none"} on the board, ${b[field] ?? "none"} in the app`,
      }))
    const name =
      plainName(a.name) === plainName(b.name)
        ? []
        : [
            {
              better: !!b.name && !!words(a) && words(a) === words(b),
              text: `name "${a.name}" on the board, "${b.name}" in the app`,
            },
          ]
    const role =
      a.role === b.role
        ? []
        : [{ better: refines(a.role, b.role), text: `role ${a.role} on the board, ${b.role} in the app` }]
    const fields = [...role, ...name, ...states]
    return {
      ...pair,
      fields: fields.map((item) => item.text),
      better: fields.length > 0 && fields.every((item) => item.better),
    }
  })
  const different = compared.filter((item) => item.fields.length)
  return {
    same: compared.length - different.length,
    missing: Array.from(open),
    extra: Array.from(left),
    different,
    pairs,
  }
}

// Judging one use.

const NOTHING = "nothing changed"
const CLOSERS =
  /^[×✕✖]$|^(close|cancel|dismiss|done|got it|not now|ok|okay|later|maybe later|no|no,? thanks|skip|back|keep editing|close (this |the )?(menu|dialog|window|drawer|panel|notice))$/i
/** Changes that nothing but a handler makes, unless something around the control has a handler too. */
const PLAIN = new Set<Effect["kind"]>([
  "route",
  "layer",
  "request",
  "bridge",
  "copy",
  "open",
  "file",
  "download",
  "dialog",
  "play",
])
const OUTSIDE = new Set<Effect["kind"]>([...PLAIN, "native", "dom", "state", "look", "value", "focus", "scroll"])

const changes = (item: Effect) => OUTSIDE.has(item.kind) || item.kind === "self-text"

/** Whether what a use did has to be checked against a decoy before it can be believed. */
export function needsDecoy(effects: Effect[], control: Pick<Control, "around">, layerOutside: boolean) {
  const outside = effects.filter(changes)
  if (!outside.length) return false
  return !!control.around || layerOutside || !outside.some((item) => PLAIN.has(item.kind) || item.kind === "self-text")
}

export function judge(input: {
  control: Pick<Control, "role" | "name">
  effects: Effect[]
  known?: Known
  decoy?: Effect[]
  errors?: string[]
  crashed?: boolean
  /** The addresses that answered `{}` meanwhile. */
  empty?: string[]
}): Verdict {
  const effects = input.effects.filter((item) => !isKnown(item, input.known ?? { noise: [], closing: [] }))
  const decoy = new Set((input.decoy ?? []).map((item) => item.sig))
  const outside = effects.filter(changes)
  const closed = effects.some((item) => item.kind === "layer-closed")
  // What the browser does with the control itself, its copy does too. And a menu that closes has to put the focus somewhere.
  const own = outside.filter(
    (item) => (item.kind === "native" || !decoy.has(item.sig)) && !(closed && item.kind === "focus"),
  )
  const has = (kind: Effect["kind"]) => effects.some((item) => item.kind === kind)
  const words = (list: Effect[]) =>
    Array.from(new Set([...list.filter((item) => PLAIN.has(item.kind)), ...list].map((item) => item.text)))
      .slice(0, 3)
      .join("; ")
  const error = input.errors?.[0]
  if (input.crashed && input.empty?.length)
    return {
      verdict: "unsure",
      why: `the app shows its error page, after the test server answered {} for ${input.empty.join(", ")}, as it does for all it does not know: try it with a real answer`,
    }
  if (input.crashed) return { verdict: "dead", why: `the app shows its error page${error ? `: ${error}` : ""}` }
  if (own.length && error)
    return { verdict: "unsure", why: `it does something (${words(own)}), but the page also reports an error: ${error}` }
  if (own.some((item) => item.alarm) && !own.some((item) => PLAIN.has(item.kind)))
    return {
      verdict: "unsure",
      why: `it answered with a notice that reads like a refusal: ${words(own.filter((item) => item.alarm))}`,
    }
  if (own.length) return { verdict: "works", why: words(own) }
  if (error) return { verdict: "dead", why: `nothing changed, and the page reports an error: ${error}` }
  if (has("self-state") && has("save"))
    return {
      verdict: "works",
      why: words(effects.filter((item) => item.kind === "self-state" || item.kind === "save")),
    }
  if (has("self-state"))
    return {
      verdict: "unsure",
      why: `only the control itself changed (${words(effects.filter((item) => item.kind === "self-state"))}); nothing else reacted and nothing was saved`,
    }
  if (has("self-expanded") && !has("near"))
    return { verdict: "dead", why: "it says it opened or closed something, but nothing appeared or went away" }
  if (outside.length && !(closed && outside.every((item) => item.kind === "focus")))
    return {
      verdict: "unsure",
      why: `what changed (${words(outside)}) also happens with a copy of the control that has no handlers: the area around it does it, or a handler on the whole page`,
    }
  if (has("layer-closed")) {
    if (CLOSERS.test(plainName(input.control.name)) && ["button", "link"].includes(input.control.role))
      return { verdict: "works", why: "closes what it is in" }
    if (/^((close|dismiss|cancel)\b|$)/i.test(plainName(input.control.name)) && input.control.role === "button")
      return {
        verdict: "unsure",
        why: "it only closes the menu or dialog it is in; its name does not say whether that is all it should do",
      }
    return { verdict: "dead", why: "it only closes the menu or dialog it is in" }
  }
  if (has("near"))
    return {
      verdict: "unsure",
      why: `only the control's own look changed (${words(effects.filter((item) => item.kind === "near"))})`,
    }
  if (has("redraw"))
    return { verdict: "unsure", why: "the page drew the same thing again, and nothing on it is different" }
  if (has("refetch"))
    return {
      verdict: "unsure",
      why: `nothing on the screen changed; it only asked again for what the page had already loaded (${words(effects.filter((item) => item.kind === "refetch"))}), which the page also does by itself`,
    }
  if (has("save"))
    return {
      verdict: "unsure",
      why: `nothing on the screen changed; it only ${words(effects.filter((item) => item.kind === "save"))}`,
    }
  if (has("log")) return { verdict: "dead", why: "it only writes a log" }
  return { verdict: "dead", why: NOTHING }
}

// The pages.

/** Opens the page in its state, calls `visit` when it is ready, and throws the page away. */
export type Stage = { open: (visit: (page: Page, origin: { x: number; y: number }) => Promise<void>) => Promise<void> }

/**
 * The browser as the shot tools want it, except that a page that is ready for its picture is handed to `visit`, and no
 * picture is taken. The page is then in exactly the state signature-run.ts compares.
 */
function handing(
  browser: Browser,
  visit: (page: Page, origin: { x: number; y: number }) => Promise<void>,
  base?: string,
): Browser {
  const newContext = async (options?: BrowserContextOptions) => {
    const context = await browser.newContext({ ...options, serviceWorkers: "block" })
    await prepare(context, base)
    const open = context.newPage.bind(context)
    context.newPage = async () => {
      const page = await open()
      page.screenshot = async (shot) => {
        await visit(page, { x: shot?.clip?.x ?? 0, y: shot?.clip?.y ?? 0 })
        return Buffer.alloc(0)
      }
      return page
    }
    return context
  }
  return { newContext } as unknown as Browser
}

/** Every request a page has sent since it opened. */
const asked = new WeakMap<Page, Set<string>>()
/** The addresses that answered `{}`: what the test server says to everything it does not know. */
const empty = new WeakMap<Page, string[]>()

/** The probe, and no way out: nothing on this machine but the page's own server can be reached. */
async function prepare(context: BrowserContext, base?: string) {
  await context.addInitScript(pageProbe)
  if (!base) await context.routeWebSocket(/.*/, () => {})
  context.on("page", (page) => {
    const sent = new Set<string>()
    asked.set(page, sent)
    page.on("request", (request) => sent.add(requestText(request.method(), request.url())))
    // The browser is told to hand over its file choosers with the first listener, which takes a moment: a listener that
    // comes with the use itself can miss the one it opens.
    page.on("filechooser", () => {})
    const blank: string[] = []
    empty.set(page, blank)
    page.on("response", async (response) => {
      if (!["fetch", "xhr"].includes(response.request().resourceType())) return
      if (response.headers()["content-length"]?.length !== 1) return
      if ((await response.text().catch(() => "")) === "{}") blank.push(new URL(response.url()).pathname)
    })
  })
  if (!base) return
  const origin = new URL(base).host
  await context.route(
    (url) => url.host !== origin && /^https?:/.test(url.protocol),
    (route) => route.abort(),
  )
  // The dev server can open files in an editor on this machine.
  await context.route(/\/__open-in-editor/, (route) => route.abort())
  await context.routeWebSocket(
    (url) => url.host !== origin,
    () => {},
  )
}

export function appStage(browser: Browser, state: State, baseURL: string): Stage {
  return {
    open: async (visit) =>
      void (await shootApp([{ state, out: "unused.png", baseURL }], handing(browser, visit, baseURL))),
  }
}

/** A plain html file, for the test pages. */
export function fileStage(browser: Browser, file: string, viewport = { width: 800, height: 600 }): Stage {
  return {
    open: async (visit) => {
      const context = await browser.newContext({ viewport, reducedMotion: "reduce", serviceWorkers: "block" })
      try {
        await prepare(context)
        await context.route(
          (url) => url.protocol !== "file:",
          (route) => route.abort(),
        )
        const page = await context.newPage()
        await page.goto(pathToFileURL(resolve(file)).href)
        await visit(page, { x: 0, y: 0 })
      } finally {
        await context.close()
      }
    },
  }
}

/** Waits until the page has been still for `gap` ms, `max` ms at the most. */
async function still(page: Page, gap = 200, max = 1500) {
  const count = () => page.evaluate(() => window.__controls?.mutations() ?? 0)
  let last = await count()
  let since = 0
  for (let spent = 0; spent < max && since < gap; spent += 50) {
    await page.waitForTimeout(50)
    const now = await count()
    since = now === last ? since + 50 : 0
    last = now
  }
}

const inRegion = (control: Control, region: Rect) => {
  const at = centre(control.rect)
  return at.x >= region.x && at.x < region.x + region.width && at.y >= region.y && at.y < region.y + region.height
}
const keyOf = (control: Key): Key => ({ path: control.path, role: control.role, name: control.name })
const label = (control: Key) => `${control.role} "${control.name}"`

async function collect(page: Page, origin: { x: number; y: number }) {
  const controls = await page.evaluate(() => window.__controls!.collect())
  return controls.map((control) => ({
    ...control,
    rect: { ...control.rect, x: control.rect.x - origin.x, y: control.rect.y - origin.y },
  }))
}

export type Listing = {
  /** `behind`: what is open lies over it. */
  controls: (Listed & { behind?: boolean })[]
  areas: string[]
  frames: number
  /** A menu or dialog is open. */ covered: boolean
  /** In the page, never to be seen. */ hidden: Key[]
}

/** Every control of a page: those drawn, those that show while the pointer is on another, those scrolling brings. */
async function list(stage: Stage, region: Rect): Promise<Listing> {
  const out: Listing = { controls: [], areas: [], frames: 0, covered: false, hidden: [] }
  await stage.open(async (page, origin) => {
    await still(page)
    const base = await collect(page, origin)
    // By place and role: some rows change their words while the pointer is on them.
    const seen = new Set(base.map((control) => `${control.path}|${control.role}`))
    const keep = (control: Control, steps: Step[], behind = false) => {
      if (inRegion(control, region)) out.controls.push({ ...control, steps, behind })
    }
    const covers = await page.evaluate(() => window.__controls!.behind())
    base.forEach((control, index) => keep(control, [], covers[index]))
    out.areas = await page.evaluate(() => window.__controls!.areas())
    out.frames = await page.evaluate(() => window.__controls!.frames())
    const more = async (step: Step, group: Map<string, number>, scrolling = false) => {
      const listed = await collect(page, origin)
      const over = await page.evaluate(() => window.__controls!.behind())
      const now = listed.map((control, index) => ({
        control,
        behind: over[index],
        same: `${control.role}|${control.name}`,
        id: `${control.path}|${control.role}${scrolling ? `|${control.name}` : ""}`,
      }))
      // Those known by their place first; what is left over and has a known name only moved in the tree.
      const known = now.filter((item) => seen.has(item.id))
      for (const item of known) group.set(item.same, (group.get(item.same) ?? 0) - 1)
      for (const item of now.filter((other) => !known.includes(other))) {
        const spare = group.get(item.same) ?? 0
        group.set(item.same, spare - 1)
        if (spare > 0 && !scrolling) continue
        seen.add(item.id)
        keep(item.control, [step], item.behind)
      }
    }
    const tally = (controls: Control[]) =>
      controls.reduce(
        (map, control) =>
          map.set(`${control.role}|${control.name}`, (map.get(`${control.role}|${control.name}`) ?? 0) + 1),
        new Map<string, number>(),
      )
    // Behind an open menu the pointer reaches nothing, so on both sides only what is in the menu is hovered.
    out.covered = await page.evaluate(() => window.__controls!.open())
    for (const control of base.filter(
      (item) => !item.scrolled && inRegion(item, region) && (!out.covered || item.layer),
    )) {
      const at = centre(control.rect)
      await page.mouse.move(at.x + origin.x, at.y + origin.y)
      await page.waitForTimeout(40)
      await more({ do: "hover", key: keyOf(control) }, tally(base))
    }
    // What is in the page but not to be seen: the pointer rests on the nearest thing around it that is.
    const latent = (await page.evaluate(() => window.__controls!.hidden())).filter((item) =>
      inRegion(
        { ...blank("", ""), rect: { x: item.at.x - origin.x, y: item.at.y - origin.y, width: 0, height: 0 } },
        region,
      ),
    )
    const shown = new Set<string>()
    if (!out.covered)
      for (const host of Array.from(new Set(latent.map((item) => item.host))).slice(0, 80)) {
        const point = await page.evaluate((path) => window.__controls!.restAt(path), host)
        if (!point) continue
        await page.mouse.move(point.x, point.y)
        await page.waitForTimeout(60)
        for (const control of await collect(page, origin)) {
          const item = latent.find((other) => other.host === host && other.path === control.path)
          if (!item || shown.has(item.path)) continue
          shown.add(item.path)
          if (seen.has(`${control.path}|${control.role}`)) continue
          seen.add(`${control.path}|${control.role}`)
          keep(control, [{ do: "rest", path: host, key: keyOf(control) }])
        }
      }
    out.hidden = latent
      .filter((item) => !shown.has(item.path) && !seen.has(`${item.path}|${item.control.role}`))
      .map((item) => item.control)
    await page.mouse.move(0, 0)
    for (const control of base) seen.add(`${control.path}|${control.role}|${control.name}`)
    for (const area of await page.evaluate(() => window.__controls!.scrollers())) {
      const known = tally(base)
      for (
        let top = area.view * 0.8, turn = 0;
        top < area.height - area.view * 0.2 && turn < 40;
        top += area.view * 0.8, turn++
      ) {
        await page.evaluate((input) => window.__controls!.scrollTo(input.path, input.top), { path: area.path, top })
        await still(page, 100, 400)
        await more({ do: "scroll", path: area.path, top }, new Map(known), true)
      }
      await page.evaluate((input) => window.__controls!.scrollTo(input.path, input.top), {
        path: area.path,
        top: area.top,
      })
    }
  })
  return out
}

type How = "mouse" | "keyboard"
type Use = { control: Listed; how: How; key?: string; decoy?: boolean; patience?: number; known: Known }
type Outcome =
  | {
      effects: Effect[]
      opened: Control[]
      errors: string[]
      crashed: boolean
      empty?: string[]
      layerOutside: boolean
      siblings: Key[]
      focus?: string
    }
  | { blocked: string; sure: boolean }

const requestText = (method: string, address: string) => {
  const url = new URL(address)
  // Numbers and ids that differ each time (a time, a random id) are left out, so a poll is the same poll.
  const path = url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{20,}|\d{4,}/gi, "*")
  return `${method} ${url.hostname === "127.0.0.1" || url.hostname === "localhost" ? "" : url.host}${path}`
}
const LOG_PATHS =
  /(^|\/)(log|logs|telemetry|analytics|track|metrics|beacon|envelope)(\/|$)|(^|\.)(sentry|posthog|segment|amplitude|mixpanel|plausible|google-analytics)\./i

/** Records everything one use does, from inside the page and from outside it. */
async function record(
  page: Page,
  index: number,
  act: () => Promise<void>,
  patience: number,
  known: Known = { noise: [], closing: [] },
) {
  const effects: Effect[] = []
  const errors: string[] = []
  const passing: Effect[] = []
  const state = { left: false }
  const before = empty.get(page)?.length ?? 0
  const history = new Set([...(asked.get(page) ?? []), ...(known.startup ?? [])])
  const push = (kind: Effect["kind"], text: string) =>
    effects.push({ kind, sig: `${kind}:${text}`, place: `${kind}:${text}`, text })
  const onRequest = (request: import("@playwright/test").Request) => {
    const type = request.resourceType()
    const text = requestText(request.method(), request.url())
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      state.left = true
      // The same page again: a reload button, or the dev server after a file changed. Nobody can tell which.
      const again = request.url().split(/[?#]/)[0] === page.url().split(/[?#]/)[0]
      return push(again ? "refetch" : "route", again ? "loads the whole page again" : `loads ${text}`)
    }
    if (
      type === "ping" ||
      LOG_PATHS.test(new URL(request.url()).pathname) ||
      LOG_PATHS.test(new URL(request.url()).host)
    )
      return push("log", `sends ${text}`)
    if (!["fetch", "xhr", "eventsource"].includes(type)) return
    // The app's own line to its server, which it opens again every few seconds, says nothing about a control.
    if (history.has(text) && /\/event$/.test(text)) return push("log", `sends ${text}`)
    push(history.has(text) ? "refetch" : "request", `sends ${text}`)
  }
  const onError = (error: Error) =>
    errors.push(
      String(error.message ?? error)
        .split("\n")[0]!
        .slice(0, 200),
    )
  const onDialog = (dialog: import("@playwright/test").Dialog) => {
    push("dialog", `asks "${dialog.message().slice(0, 80)}"`)
    void dialog.dismiss().catch(() => {})
  }
  const onFile = () => push("file", "asks for a file")
  const onDownload = (download: import("@playwright/test").Download) => {
    push("download", `downloads ${download.suggestedFilename()}`)
    void download.cancel().catch(() => {})
  }
  const onSocket = (socket: import("@playwright/test").WebSocket) =>
    push("request", `connects to ${new URL(socket.url()).pathname}`)
  await page.evaluate((at) => window.__controls!.arm(at), index)
  page
    .on("request", onRequest)
    .on("pageerror", onError)
    .on("dialog", onDialog)
    .on("filechooser", onFile)
    .on("download", onDownload)
    .on("websocket", onSocket)
  try {
    await act()
    // Something that answers is quick; before calling a control dead, wait much longer.
    const news = (list: Effect[]) =>
      list.some(
        (item) =>
          !isKnown(item, known) &&
          !["log", "save", "refetch", "redraw", "near", "layer-closed", "self-state", "self-expanded"].includes(
            item.kind,
          ),
      )
    await page.waitForTimeout(100)
    let count = -1
    for (let spent = 0; spent < patience && !state.left && !news(effects); spent += 100) {
      const now = await page.evaluate(() => window.__controls!.mutations()).catch(() => count)
      const interim =
        now === count ? [] : await page.evaluate(() => window.__controls!.read(false).effects).catch(() => [])
      if (news(interim)) {
        // Kept: a notice may be gone again before the page is still.
        passing.push(...interim.filter((item) => ["dom", "layer", "self-text"].includes(item.kind)))
        break
      }
      count = now
      await page.waitForTimeout(100)
    }
    if (!state.left) await still(page, 300, 4000).catch(() => {})
    const inside: ProbeRun = state.left
      ? { effects: [], opened: [], crashed: false }
      : await page.evaluate(() => window.__controls!.read(true))
    const last = [...effects, ...inside.effects]
    return {
      effects: [...last, ...passing.filter((item) => !last.some((other) => other.sig === item.sig))],
      opened: inside.opened,
      crashed: inside.crashed,
      empty: inside.crashed ? (empty.get(page) ?? []).slice(before) : [],
      errors,
    }
  } catch (error) {
    // The page went away under the reading: it loaded another one.
    if (state.left) return { effects, opened: [], crashed: false, errors }
    throw error
  } finally {
    page
      .off("request", onRequest)
      .off("pageerror", onError)
      .off("dialog", onDialog)
      .off("filechooser", onFile)
      .off("download", onDownload)
      .off("websocket", onSocket)
  }
}

const find = (page: Page, key: Key) => page.evaluate((input) => window.__controls!.find(input), key)
const spot = (page: Page, index: number) => page.evaluate((at) => window.__controls!.spot(at), index)
const at = (page: Page, index: number) => page.evaluate((input) => window.__controls!.at(input), index)

async function click(page: Page, index: number): Promise<string | undefined> {
  const point = await spot(page, index)
  if ("covered" in point) return point.covered
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.up()
}

/** Closes the menus and dialogs the control is not in: a person has to do that first too. */
async function closeOthers(page: Page, key: Key) {
  for (let turn = 0; turn < 3; turn++) {
    const found = await find(page, key)
    if (!found) return
    if (!(await page.evaluate((index) => window.__controls!.outside(index), found.index))) return
    await page.keyboard.press("Escape")
    await still(page, 150, 800)
  }
}

const HOVER_ONLY = "it only shows under the pointer, so the keyboard cannot get to it"

async function perform(page: Page, steps: Step[], how: How): Promise<string | undefined> {
  for (const step of steps) {
    if (step.do === "scroll") {
      await page.evaluate((input) => window.__controls!.scrollTo(input.path, input.top), step)
      await still(page, 150, 800)
      continue
    }
    if (step.do === "rest") {
      if (how === "keyboard") {
        // Without a pointer it can only show because the focus is on it or in its row.
        if (!(await page.evaluate((path) => window.__controls!.focusAt(path), step.key.path))) return HOVER_ONLY
        await still(page, 100, 400)
        continue
      }
      const point = await page.evaluate((path) => window.__controls!.restAt(path), step.path)
      if (!point) return "what it shows on could not be pointed at"
      await page.mouse.move(point.x, point.y)
      await still(page, 150, 800)
      continue
    }
    if (step.do === "escape") {
      await closeOthers(page, step.key)
      continue
    }
    if (step.do === "click" && step.unless && (await find(page, step.unless))) continue
    // Some openers take the name of the last choice ("Mode: Plan"): on the way, the same role at the same place will do.
    const found =
      (await find(page, step.key)) ?? (await page.evaluate((key) => window.__controls!.there(key), step.key))
    if (!found) return `${label(step.key)}, which leads to it, was not there`
    if (step.do === "hover" && how === "keyboard") {
      await page.evaluate((index) => window.__controls!.focus(index), found.index)
      await still(page, 100, 400)
      continue
    }
    const point = await spot(page, found.index)
    if ("covered" in point) return `${label(step.key)}, which leads to it, is covered by ${point.covered}`
    await page.mouse.move(point.x, point.y)
    if (step.do === "click") {
      await page.mouse.down()
      await page.mouse.up()
    }
    await still(page, 200, 1500)
  }
}

const CHOOSES = new Set(["tab", "radio"])

/** Brings the focus to a control the way a person does, with Tab and the arrow keys. */
async function reach(
  page: Page,
  index: number,
  role: string,
): Promise<{ reached: boolean; chose?: Awaited<ReturnType<typeof record>> }> {
  // The page itself put the focus there when it opened what it is in.
  if (await at(page, index)) return { reached: true }
  const group = await page.evaluate((input) => window.__controls!.composite(input), index)
  const arrows = async () => {
    const turns = Math.min((group?.members ?? 0) + 2, 80)
    for (const key of ["ArrowDown", "ArrowRight", "ArrowLeft", "ArrowUp"]) {
      for (let turn = 0; turn < turns; turn++) {
        if (await at(page, index)) return { reached: true }
        if (!CHOOSES.has(role)) {
          await page.keyboard.press(key)
          await page.waitForTimeout(15)
          continue
        }
        // Moving onto a tab or a radio button may already choose it.
        const chose = await record(page, index, () => page.keyboard.press(key), 0)
        if (await at(page, index))
          return { reached: true, chose: chose.effects.some((item) => item.kind === "self-state") ? chose : undefined }
      }
    }
    return { reached: false }
  }
  // A search field above a list is no member of it: arrow keys would only wander through the list, and may redraw it.
  // For a member the arrows go first: leaving a small pop-up with Tab may close it.
  if (
    group &&
    !FIELDS.has(role) &&
    !["button", "link"].includes(role) &&
    (group.focused || (await page.evaluate((input) => window.__controls!.enter(input), index)))
  ) {
    const result = await arrows()
    if (result.reached) return result
  }
  for (const keys of [
    ["Shift+Tab", "Tab"],
    ["Tab", "Shift+Tab"],
  ]) {
    if (!(await page.evaluate((input) => window.__controls!.focus(input), index))) break
    await page.keyboard.press(keys[0]!)
    // The focus never left: the only stop of a dialog, or something that swallows Tab. Then its own tab index says.
    if (await at(page, index)) {
      if (await page.evaluate((input) => window.__controls!.stop(input), index)) return { reached: true }
      continue
    }
    await page.keyboard.press(keys[1]!)
    if (await at(page, index)) return { reached: true }
  }
  if (!group) return { reached: false }
  if (!(await page.evaluate((input) => window.__controls!.enter(input), index))) return { reached: false }
  return arrows()
}

const FIELDS = new Set(["textbox", "searchbox", "combobox", "spinbutton"])
const DRAGS = new Set(["slider", "separator"])

/** How long the pointer or the focus rests on a control before it is used: longer than the app's cards wait. */
const REST = 1000
const LIMIT = 60_000

/** One use, given up after a minute: a page can hang for good (an endless loop in a handler). */
function use(stage: Stage, input: Use): Promise<Outcome> {
  const limit = Promise.withResolvers<Outcome>()
  const timer = setTimeout(
    () => limit.resolve({ blocked: "the page hung: no answer for a minute", sure: false }),
    LIMIT,
  )
  return Promise.race([useOnce(stage, input), limit.promise]).finally(() => clearTimeout(timer))
}

/** One use of one control in one fresh page. */
async function useOnce(stage: Stage, input: Use): Promise<Outcome> {
  let outcome: Outcome = { blocked: "the page did not open", sure: false }
  const patience = input.patience ?? 1200
  const { control, how } = input
  await stage.open(async (page) => {
    await still(page)
    const lost = await perform(page, control.steps, how)
    if (lost) return void (outcome = { blocked: lost, sure: lost === HOVER_ONLY })
    const found = await find(page, control)
    if (!found) return void (outcome = { blocked: "it was not there again in a fresh page", sure: false })
    const index = found.index
    const layerOutside = (await page.evaluate((input) => window.__controls!.outside(input), index)) > 0
    const siblings = found.control.chosen
      ? await page.evaluate((input) => window.__controls!.siblings(input), index)
      : []
    const field = await page.evaluate((input) => window.__controls!.type(input), index)
    const typed =
      FIELDS.has(control.role) && !["button", "checkbox", "radio", "range", "file", "color"].includes(field.kind)
    const resting: Effect[] = []
    const shown: Control[] = []
    const done = (result: Awaited<ReturnType<typeof record>>) => {
      // A field's job is to take text. It does it when the text stays and something on the page listens.
      const takes =
        typed && result.effects.some((item) => item.kind === "self-state" && item.sig === "self-state:value")
      const effects =
        takes && field.listens
          ? [
              ...result.effects,
              { kind: "value" as const, sig: "value:takes text", place: "value:takes text", text: "takes text" },
            ]
          : result.effects
      // A card or hint that resting brought up may go again; that is not what the use does.
      const cards = new Set(
        resting.filter((item) => item.sig.startsWith("dom:add ")).flatMap((item) => [item.place, item.sig]),
      )
      const byItself = new Set(
        resting.filter((item) => item.kind === "self-text" || item.kind === "self-state").map((item) => item.sig),
      )
      const known = new Set(
        resting.filter((item) => !["self-text", "self-state", "focus"].includes(item.kind)).map((item) => item.sig),
      )
      // The row of a submenu opens it as soon as the pointer rests there: the click that follows has nothing to add.
      const submenu =
        how === "mouse" &&
        !input.decoy &&
        control.role.startsWith("menuitem") &&
        resting.some((item) => item.kind === "self-expanded")
          ? resting.filter((item) => item.kind === "layer")
          : []
      outcome = {
        ...result,
        opened: submenu.length ? [...shown, ...result.opened] : result.opened,
        effects: submenu.concat(
          effects.filter(
            (item) =>
              !known.has(item.sig) &&
              !byItself.has(item.sig) &&
              !(
                item.sig.startsWith("dom:remove ") &&
                (cards.has(item.place) || cards.has(item.sig.replace("dom:remove ", "dom:add ")))
              ),
          ),
        ),
        layerOutside,
        siblings,
      }
    }
    // Resting on a control can open a card, start a hint or do nothing, and some controls change by themselves (a
    // clock on a stop button). All that happens before the use, and is known when the use is judged.
    const rest = async (arrive: () => Promise<void>) => {
      await page.evaluate((at) => window.__controls!.arm(at), index)
      await arrive()
      await page.waitForTimeout(REST)
      await still(page, 200, 1000)
      const run = await page.evaluate(() => window.__controls!.read(true))
      resting.push(...run.effects)
      shown.push(...run.opened)
    }
    const type = async () => {
      if (field.kind === "select") return void (await page.keyboard.press("ArrowDown"))
      await page.keyboard.type(field.kind === "number" || control.role === "spinbutton" ? "1" : "a")
    }
    if (how === "mouse") {
      const point = await spot(page, index)
      if ("covered" in point)
        return void (outcome = { blocked: `the mouse cannot get at it: ${point.covered} is in the way`, sure: true })
      if (input.decoy) await page.evaluate((input) => window.__controls!.decoy(input), index)
      // The pointer first, and the page still again: what hovering does is not what the click does. The focus too.
      await rest(async () => {
        await page.mouse.move(point.x, point.y)
        if (!typed) await page.evaluate((input) => window.__controls!.focus(input), index)
      })
      if (field.kind === "select" && field.options.length) {
        const select = page.locator("select")
        const at = await select.evaluateAll(
          (all, input) =>
            all.findIndex(
              (item) =>
                Array.from((item as HTMLSelectElement).options)
                  .map((option) => option.value)
                  .includes(input.value) &&
                item === document.elementsFromPoint(input.x, input.y).find((hit) => hit.localName === "select"),
            ),
          { value: field.options[0]!, ...point },
        )
        return done(
          await record(
            page,
            index,
            async () => void (await select.nth(Math.max(at, 0)).selectOption(field.options[0]!)),
            patience,
            input.known,
          ),
        )
      }
      return done(
        await record(
          page,
          index,
          async () => {
            await page.mouse.down()
            if (DRAGS.has(control.role))
              for (const step of [8, 20, 40]) await page.mouse.move(point.x - step, point.y - step)
            await page.mouse.up()
            if (typed) await type()
          },
          patience,
          input.known,
        ),
      )
    }
    /** Whether the keyboard still has a place after the use. */
    const place = async (run: Awaited<ReturnType<typeof record>>, silent: boolean) => {
      if ("blocked" in outcome || run.crashed) return
      // A page that was loaded anew starts on nothing, as every page does.
      if (run.effects.some((item) => item.kind === "route" && item.text.startsWith("loads "))) return
      const nowhere = () => page.evaluate(() => window.__controls!.nowhere()).catch(() => false)
      // A closing menu can hold the focus while it fades, and hand it back after that.
      // Another page, such as the session that follows an archived one, takes the focus only once it is drawn.
      const adrift = await Array.from({ length: 5 }).reduce<Promise<boolean>>(
        async (before) => (await before) && (await page.waitForTimeout(500).then(nowhere)),
        nowhere(),
      )
      const said = [
        silent &&
          "the arrow keys light a row, but the field that keeps the focus does not say so (aria-activedescendant)",
        adrift && "after its key was pressed the focus is on nothing, so the next Tab starts at the top of the window",
      ].filter((item) => !!item)
      if (said.length) outcome = { ...outcome, focus: said.join("; ") }
    }
    const way = await reach(page, index, control.role)
    if (!way.reached)
      return void (outcome = {
        blocked: "the keyboard cannot get to it: neither Tab nor the arrow keys land on it",
        sure: true,
      })
    if (way.chose) {
      done(way.chose)
      return input.decoy ? undefined : place(way.chose, false)
    }
    // A search field can lead a list and keep the focus: Space then types into the field and says nothing of the row.
    const leads = await page.evaluate(() => {
      const now = document.activeElement
      return (
        now instanceof HTMLTextAreaElement ||
        (now instanceof HTMLInputElement && /^(text|search|email|url|tel|password|number)$/.test(now.type)) ||
        (now instanceof HTMLElement && now.isContentEditable)
      )
    })
    if (leads && !typed && input.key === "Space")
      return void (outcome = { blocked: "Space only types into the field that leads its list", sure: true })
    if (input.decoy) {
      await page.evaluate((input) => window.__controls!.decoy(input), index)
      await page.evaluate((input) => window.__controls!.focus(input), index)
    }
    // An item can be lit while the focus sits on the menu itself, where no key does anything: the item gets the focus.
    await page.evaluate(
      (input) => document.activeElement?.getAttribute("role") === "menu" && window.__controls!.focus(input),
      index,
    )
    await rest(async () => {})
    const silent = await page.evaluate((input) => window.__controls!.silent(input), index)
    const run = await record(
      page,
      index,
      () => (typed ? type() : page.keyboard.press(input.key ?? "Enter")),
      patience,
      input.known,
    )
    done(run)
    if (input.decoy) return
    // A list under a field that marks a row for the eye alone.
    const lit = () => page.evaluate(() => window.__controls!.lit()).catch(() => "")
    const was = typed ? await lit() : ""
    if (typed) await page.keyboard.press("ArrowDown")
    if (typed) await page.waitForTimeout(100)
    const rows = typed && (await lit()) !== was
    await place(run, silent || (rows && (await page.evaluate((input) => window.__controls!.mute(input), index))))
  })
  return outcome
}

/** The keys that use a control, the usual one first. */
export function keysFor(role: string): string[] {
  if (role === "link" || role.startsWith("menuitem") || role === "option" || role === "treeitem")
    return ["Enter", "Space"]
  if (["checkbox", "switch", "radio", "tab"].includes(role)) return ["Space", "Enter"]
  if (DRAGS.has(role)) return ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"]
  if (FIELDS.has(role)) return ["type"]
  return ["Enter", "Space"]
}

export type Result = Verdict & { control: Listed; how: How; effects: string[]; from?: string; focus?: string }
export type Problem = {
  problem: WantedControl["problem"]
  control: Control
  how?: string
  why: string
  wanted?: string
}
export type Report = {
  id: string
  board?: number
  app: number
  same: number
  disabled: number
  problems: Problem[]
  results: Result[]
  /** Said once, no fault: better roles, areas that listen, menus that are alike. */
  notes: string[]
  /** Where the app says more than the drawing: a role, a closed state, a fuller name. */
  better: string[]
}

/** Runs `work` for every item, `jobs` at a time, answers in order. */
async function pool<T, R>(items: T[], jobs: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(jobs, items.length) }, async () => {
      while (next < items.length) {
        const index = next++
        out[index] = await work(items[index]!)
      }
    }),
  )
  return out
}

export type CheckInput = {
  id: string
  app: Stage
  board?: Stage
  region: Rect
  wanted?: WantedControl[]
  jobs?: number
  depth?: number
  /** Only the controls whose name contains one of these; the lists are not compared then. */
  names?: string[]
  listOnly?: boolean
  /** Controls used before, in another state or on another board, and where. They are listed, not used again. */
  before?: Map<string, string>
  /** Called after every use. */
  progress?: (done: number, all: number) => void
}

const LONG_LIST = 40

export async function checkControls(input: CheckInput): Promise<Report> {
  const jobs = input.jobs ?? 4
  const nothing = (text: string) => new Error(`${input.id}: ${text}, so nothing was checked`)
  const [board, app] = await Promise.all([
    input.board ? list(input.board, input.region) : undefined,
    list(input.app, input.region),
  ])
  // What lies behind an open dialog, menu or drawer belongs to the state without it. The board draws the same but does
  // not say that something is open, so the app's word counts for both.
  if (app.covered)
    for (const side of [app, ...(board ? [board] : [])]) side.controls = side.controls.filter((item) => !item.behind)
  const notes: string[] = []
  /** What the app says beyond the drawing. */
  const better: string[] = []
  const problems: Problem[] = []
  const compare = (from: Control[], to: Control[], where: string) => {
    const pairing = pairControls(from, to)
    for (const control of pairing.missing)
      problems.push({ problem: "missing", control, why: `on the board, not in the app${where}` })
    // A drawing cannot show what comes with the pointer, so an extra one of those says nothing about the design.
    const pointed = (control: Control) =>
      "steps" in control && (control as Listed).steps.some((step) => step.do === "rest" || step.do === "hover")
    const only = pairing.extra.filter(pointed)
    if (only.length)
      notes.push(
        `${only.length} controls show only under the pointer and are not on the board${where}: used, not compared. ${only.slice(0, 12).map(label).join(", ")}${only.length > 12 ? ", ..." : ""}`,
      )
    for (const control of pairing.extra.filter((item) => !item.vague && !pointed(item)))
      problems.push({ problem: "extra", control, why: `in the app, not on the board${where}` })
    for (const item of pairing.different) {
      if (item.better) better.push(`${label(item.app)}${where}: ${item.fields.join("; ")}`)
      else problems.push({ problem: "different", control: item.app, why: item.fields.join("; ") + where })
    }
    return pairing
  }
  const pairing = board && !input.names?.length ? compare(board.controls, app.controls, "") : undefined
  for (const area of app.areas)
    notes.push(`${area} listens for clicks but holds other controls or fills the window: not used by itself.`)
  if (app.covered || board?.covered)
    notes.push(
      "A menu or dialog is open in this state: what lies behind it, and what the rest of the window shows only under the pointer, is not listed.",
    )
  if (app.hidden.length && !input.names?.length)
    notes.push(
      `${app.hidden.length} controls are in the page but did not show, not even under the pointer: ${Array.from(
        new Set(app.hidden.map(label)),
      )
        .slice(0, 12)
        .join(", ")}${app.hidden.length > 12 ? ", ..." : ""}. Check them in the state that shows them.`,
    )
  if (app.frames)
    problems.push({
      problem: "unsure",
      control: blank("frame", `${app.frames} embedded page${app.frames > 1 ? "s" : ""}`),
      why: "the check does not look into embedded pages",
    })

  const results: Result[] = []
  const chosen = input.names?.length
    ? app.controls.filter((control) =>
        input.names!.some((name) => control.name.toLowerCase().includes(name.toLowerCase())),
      )
    : app.controls
  if (!app.controls.length && !board?.controls.length)
    throw nothing("no control in this region, on the board or in the app")
  if (input.names?.length && !chosen.length) throw nothing(`no control with ${input.names.join(" or ")} in its name`)
  // The same control: its role, name and state, and what it is in the code. In a menu or dialog also what brought it
  // up: "Rename" of a session and "Rename" of a workspace can look the same from here.
  const sameAs = (item: { control: Listed; from?: string }) =>
    [
      item.control.role,
      item.control.name,
      item.control.kind,
      item.control.path.replace(/:\d+/g, ""),
      item.control.chosen,
      item.control.layer ? (item.from ?? "") : "",
    ].join("|")
  if (input.listOnly && input.before)
    for (const control of chosen) if (!control.disabled) input.before.set(sameAs({ control }), input.id)
  if (!input.listOnly) {
    const [quiet, anywhere] = await Promise.all([quietRun(input.app), inertRun(input.app)])
    const closing = new Map<string, Promise<Effect[]>>()
    const closesOnce = (control: Listed) => {
      if (!control.layer) return Promise.resolve([] as Effect[])
      const id = `${control.layer}${JSON.stringify(control.steps)}`
      if (!closing.has(id)) closing.set(id, closingRun(input.app, control))
      return closing.get(id)!
    }
    const followed = new Map<string, string[]>()
    const surroundings = new Map<string, Promise<boolean>>()
    const progress = { done: 0, all: 0 }
    const screens: string[] = []
    const deeper = new Map<string, { control: Control; count: number }[]>()
    const again = new Map<string, number>()
    const first = <T extends { control: Listed; from?: string }>(list: T[]) =>
      input.before
        ? list.filter((item) => {
            const place = input.before!.get(sameAs(item))
            if (place === undefined || item.control.disabled) return true
            // On the page itself, and there before the button was used too: that button only drew it again.
            if (place === input.id && (!item.from || item.control.layer)) return true
            again.set(place, (again.get(place) ?? 0) + 1)
            return false
          })
        : list
    let wave = first(chosen.map((control) => ({ control, from: undefined as string | undefined })))
    for (let depth = 0; wave.length; depth++) {
      const tasks = wave
        .filter((item) => !item.control.disabled)
        .flatMap((item) => (["mouse", "keyboard"] as const).map((how) => ({ ...item, how })))
      progress.all += tasks.length
      const done = await pool(tasks, jobs, async (task) => {
        const result = {
          ...task,
          ...(await settle(
            input.app,
            task.control,
            task.how,
            { ...quiet, anywhere, closing: await closesOnce(task.control) },
            surroundings,
          )),
        }
        input.progress?.(++progress.done, progress.all)
        return result
      })
      const next: typeof wave = []
      if (input.before)
        for (const item of wave)
          if (!item.control.disabled && !input.before.has(sameAs(item))) input.before.set(sameAs(item), input.id)
      for (const item of done) {
        results.push({
          control: item.control,
          how: item.how,
          verdict: item.verdict,
          why: item.why,
          effects: item.effects,
          from: item.from,
          focus: item.focus,
        })
        if (item.how !== "mouse" || !item.opened.length) continue
        const opener = label(item.control)
        if (item.moved) {
          screens.push(opener)
          continue
        }
        const names = [
          item.control.kind || item.control.path,
          ...item.opened.map((control) => `${control.role}|${control.name}`).sort(),
        ].join("\n")
        if (depth >= (input.depth ?? 1)) {
          const place = item.from ?? ""
          deeper.set(place, [...(deeper.get(place) ?? []), { control: item.control, count: item.opened.length }])
          continue
        }
        if (item.opened.length > LONG_LIST) {
          const text = `it brings up ${item.opened.length} controls, a screen of its own: check that screen's own board`
          problems.push({ problem: "unsure", control: item.control, why: text })
          continue
        }
        // Twenty equal rows have twenty equal menus. One is used; a second one too when its button has another name.
        const alike = followed.get(names) ?? []
        if (alike.includes(opener) || alike.length >= 2) {
          notes.push(`${opener} brings up the same controls as ${alike[0]}: used there, not again here.`)
          continue
        }
        followed.set(names, [...alike, opener])
        const steps: Step[] = [...item.steps, { do: "click", key: keyOf(item.control) }]
        const fresh = item.opened.map((control): Listed => ({ ...control, steps }))
        next.push(...fresh.map((control) => ({ control, from: item.from ? `${item.from} > ${opener}` : opener })))
        const pair = pairing?.pairs.find(
          (one) => one.app.path === item.control.path && one.app.name === item.control.name,
        )
        const drawn =
          pair && depth === 0 && input.board
            ? await opens(input.board, board!.controls.find((control) => control === pair.board)!)
            : undefined
        // Not what it opens: the button itself under its new name, and what a use changes elsewhere in the window (a
        // row in the sidebar that now says "Done"). Menus and dialogs count wherever they are drawn.
        const inside = (control: Control, itself: string) =>
          control.path !== itself && (!!control.layer || inRegion(control, input.region))
        const there = fresh.filter((control) => inside(control, item.control.path))
        const asked = drawn?.filter((control) => inside(control, pair!.board.path))
        if (asked && drawn!.length + fresh.length > asked.length + there.length && !input.names?.length)
          notes.push(
            `${opener} also changes ${Math.max(drawn!.length - asked.length, fresh.length - there.length)} controls that it does not open (its own new name, or something elsewhere in the window): not compared.`,
          )
        if (drawn?.length) compare(asked!, there, ` (in what ${opener} opens)`)
        else if (input.board && !input.names?.length)
          notes.push(
            `${opener} brings up ${fresh.length} controls that this board state does not draw: used, not compared.`,
          )
      }
      wave = first(next)
    }
    for (const [place, count] of again)
      notes.push(`${count} controls were used in ${place === input.id ? "this state already" : place}: not again here.`)
    if (screens.length)
      notes.push(
        `${screens.length} controls go to another address. The screens there were not followed, check them on their own boards: ${screens.join(", ")}`,
      )
    for (const [from, list] of deeper)
      problems.push({
        problem: "unsure",
        control: list[0]!.control,
        why: `what it brings up was not followed (--depth ${(input.depth ?? 1) + 1} does): ${list.map((item) => `"${item.control.name.slice(0, 40)}" ${item.count}`).join(", ")} more controls${from ? ` (in what ${from} opens)` : ""}`,
      })
  }
  // A box that listens, looks like nothing to click and does nothing is no control: it handles something inside it.
  const matched = new Set(pairing?.pairs.map((pair) => pair.app))
  const idle = new Set(
    results
      .filter(
        (item) =>
          item.how === "mouse" &&
          item.verdict === "dead" &&
          item.why === NOTHING &&
          item.control.vague &&
          !matched.has(item.control),
      )
      .map((item) => item.control),
  )
  const kinds = Map.groupBy(idle, (control) => control.kind || control.path)
  for (const [first, ...rest] of kinds.values())
    problems.push({
      problem: "unsure",
      control: first!,
      how: "mouse",
      why: `it listens for clicks and does not look like a control; a click changes nothing${rest.length ? `. ${rest.length} more of its kind` : ""}`,
    })
  for (const control of chosen)
    if (
      control.vague &&
      !matched.has(control) &&
      !idle.has(control) &&
      !input.listOnly &&
      board &&
      !input.names?.length
    )
      problems.push({ problem: "extra", control, why: "in the app, not on the board, and it has no role" })
  const byControl = new Map<Listed, Result[]>()
  for (const result of results.filter((item) => !idle.has(item.control)))
    byControl.set(result.control, [...(byControl.get(result.control) ?? []), result])
  for (const [control, all] of byControl) {
    // An area that only listens for clicks, with nothing to show for one, owes the keyboard nothing.
    const area = control.vague && !all.some((item) => item.how === "mouse" && item.verdict === "works")
    const list = area ? all.filter((item) => item.how === "mouse") : all
    for (const verdict of ["dead", "unsure"] as const) {
      const bad = list.filter((item) => item.verdict === verdict)
      if (!bad.length) continue
      const same = bad.length === 2 && bad[0]!.why === bad[1]!.why
      const where = bad[0]!.from ? ` (in what ${bad[0]!.from} opens)` : ""
      if (same) problems.push({ problem: verdict, control, how: "mouse and keyboard", why: bad[0]!.why + where })
      else for (const item of bad) problems.push({ problem: verdict, control, how: item.how, why: item.why + where })
    }
  }
  for (const item of results)
    if (item.focus)
      problems.push({
        problem: "focus",
        control: item.control,
        how: "keyboard",
        why: item.focus + (item.from ? ` (in what ${item.from} opens)` : ""),
      })
  const wanted = input.wanted ?? []
  const used = new Set<WantedControl>()
  for (const problem of problems) {
    const match = wanted.find(
      (item) =>
        item.problem === problem.problem &&
        (!item.role || item.role === problem.control.role) &&
        plainName(item.name) === plainName(problem.control.name) &&
        (!item.state || input.id === item.state || input.id.split(/[:,]/).includes(item.state)),
    )
    if (!match) continue
    problem.wanted = match.reason
    used.add(match)
  }
  for (const item of wanted)
    if (!used.has(item) && !item.state && !input.names?.length && !input.listOnly)
      notes.push(`The wanted difference "${item.problem} ${item.name}" was not met here.`)
  return {
    id: input.id,
    board: input.names?.length ? undefined : board?.controls.length,
    app: app.controls.length,
    same: pairing?.same ?? 0,
    disabled: chosen.filter((control) => control.disabled).length,
    problems,
    results,
    notes: Array.from(new Set(notes)),
    better,
  }
}

const blank = (role: string, name: string): Control => ({
  path: "",
  role,
  name,
  disabled: false,
  chosen: false,
  rect: { x: 0, y: 0, width: 0, height: 0 },
  scrolled: false,
  kind: "",
  around: "",
  text: "",
  vague: false,
})

/** What the page does by itself while a dead control would be waited for, and what it asks for from its start. */
async function quietRun(stage: Stage): Promise<{ noise: Effect[]; startup: string[] }> {
  const out: { noise: Effect[]; startup: string[] } = { noise: [], startup: [] }
  await stage.open(async (page) => {
    await still(page)
    out.noise = (await record(page, -1, () => page.waitForTimeout(3000), 0)).effects.map((item) =>
      item.kind === "refetch"
        ? { ...item, sig: item.sig.replace("refetch:", "request:"), place: item.place.replace("refetch:", "request:") }
        : item,
    )
    out.startup = Array.from(asked.get(page) ?? [])
  })
  return out
}

/** What the page does at any click or key press, wherever it lands: something without a meaning is clicked and pressed. */
async function inertRun(stage: Stage): Promise<Effect[]> {
  const effects: Effect[] = []
  await stage.open(async (page) => {
    await still(page)
    await page.keyboard.press("Escape")
    await still(page, 150, 800)
    const point = await page.evaluate(() => window.__controls!.inert())
    await page.mouse.move(point.x, point.y)
    await still(page, 200, 1000)
    for (const act of [
      async () => {
        await page.mouse.down()
        await page.mouse.up()
      },
      () => page.keyboard.press("Enter"),
      () => page.keyboard.press("Space"),
    ])
      effects.push(...(await record(page, -1, act, 500)).effects)
  })
  return effects.map((item) =>
    item.kind === "refetch" ? { ...item, sig: item.sig.replace("refetch:", "request:") } : item,
  )
}

/** What closing the menu or dialog a control sits in does by itself. */
async function closingRun(stage: Stage, control: Listed): Promise<Effect[]> {
  const effects: Effect[] = []
  await stage.open(async (page) => {
    await still(page)
    if (await perform(page, control.steps, "mouse")) return
    const found = await find(page, control)
    if (found) effects.push(...(await record(page, found.index, () => page.keyboard.press("Escape"), 300)).effects)
  })
  return effects
}

/** What a control of the board brings up on the board. */
async function opens(stage: Stage, control: Listed) {
  let opened: Control[] = []
  await stage.open(async (page, origin) => {
    if (await perform(page, control.steps, "mouse")) return
    const found = await find(page, control)
    if (!found) return
    const result = await record(page, found.index, async () => void (await click(page, found.index)), 300)
    opened = result.opened.map((item) => ({
      ...item,
      rect: { ...item.rect, x: item.rect.x - origin.x, y: item.rect.y - origin.y },
    }))
  })
  return opened
}

/** Uses a control until its verdict is sure: the second key, the decoy, another choice first, and a second look. */
async function settle(
  stage: Stage,
  control: Listed,
  how: How,
  known: Known,
  surroundings: Map<string, Promise<boolean>>,
): Promise<Verdict & { effects: string[]; opened: Control[]; moved: boolean; steps: Step[]; focus?: string }> {
  const attempt = async (steps: Step[], key: string | undefined, patience?: number) => {
    const target = { ...control, steps }
    const outcome = await use(stage, { control: target, how, key, patience, known }).catch(
      (error): Outcome => ({ blocked: `the page failed: ${String(error).split("\n")[0]!.slice(0, 200)}`, sure: false }),
    )
    if ("blocked" in outcome)
      return { outcome, verdict: { verdict: outcome.sure ? "dead" : "unsure", why: outcome.blocked } as Verdict }
    const clean = outcome.effects.filter((item) => !isKnown(item, known))
    // Items of a menu or list are moved and picked by the list itself, so a copy of one says nothing there.
    const wanted =
      needsDecoy(clean, control, outcome.layerOutside) &&
      !(how === "keyboard" && /menuitem|option|tab|radio|treeitem/.test(control.role))
    const copy = () =>
      use(stage, { control: target, how, key, decoy: true, patience: 400, known }).catch(
        (error): Outcome => ({ blocked: String(error).split("\n")[0]!, sure: false }),
      )
    // Many controls sit in the same surroundings. Where a copy of one of them did nothing at all, the surroundings are
    // quiet, and a window, an address or a request of another needs no copy of its own. Everything else always does: a click outside
    // a panel can take it away for one control and not for the other.
    const place = [how, key, steps.length, control.around].join(" ")
    const clear = !outcome.layerOutside && clean.some((item) => PLAIN.has(item.kind))
    const own = { run: undefined as Outcome | undefined }
    if (wanted && clear && !surroundings.has(place))
      surroundings.set(
        place,
        copy().then((run) => {
          own.run = run
          return !("blocked" in run) && !run.effects.some((item) => changes(item) && !isKnown(item, known))
        }),
      )
    const quiet = wanted && clear && (await surroundings.get(place)!)
    const decoy = wanted && !quiet ? (own.run ?? (await copy())) : undefined
    if (decoy && "blocked" in decoy)
      return {
        outcome,
        verdict: {
          verdict: "unsure",
          why: `it did something, but the check with a copy failed: ${decoy.blocked}`,
        } as Verdict,
      }
    return {
      outcome,
      verdict: judge({
        control,
        effects: outcome.effects,
        known,
        decoy: decoy?.effects,
        errors: outcome.errors,
        crashed: outcome.crashed,
        empty: outcome.empty,
      }),
    }
  }
  const finish = (run: Awaited<ReturnType<typeof attempt>>, steps: Step[]) => ({
    ...run.verdict,
    effects: "blocked" in run.outcome ? [] : run.outcome.effects.map((item) => item.text),
    moved: !("blocked" in run.outcome) && run.outcome.effects.some((item) => item.kind === "route"),
    opened: "blocked" in run.outcome || run.verdict.verdict !== "works" ? [] : run.outcome.opened,
    steps,
    focus: "blocked" in run.outcome ? undefined : run.outcome.focus,
  })
  const steps: Step[] = control.layer ? control.steps : [...control.steps, { do: "escape", key: keyOf(control) }]
  const keys = how === "keyboard" ? keysFor(control.role) : [undefined]
  let first: Awaited<ReturnType<typeof attempt>> | undefined
  for (const key of keys) {
    const run = await attempt(steps, key)
    if (run.verdict.verdict === "works") return finish(run, steps)
    if (!first || (first.verdict.verdict === "dead" && run.verdict.verdict === "unsure")) first = run
    if ("blocked" in run.outcome) break
  }
  const run = first!
  // The one already chosen does nothing until another is chosen.
  const others = "blocked" in run.outcome ? [] : run.outcome.siblings
  for (const other of others) {
    const away: Step[] = [
      ...steps,
      { do: "click", key: other },
      ...(control.steps.some((step) => step.do === "click")
        ? control.steps.map((step) => (step.do === "click" ? { ...step, unless: control } : step))
        : []),
    ]
    const again = await attempt(away, keys[0])
    if ("blocked" in again.outcome) continue
    if (again.verdict.verdict === "works") return finish(again, away)
  }
  if (control.chosen && run.verdict.verdict === "dead" && !("blocked" in run.outcome))
    return {
      ...finish(run, steps),
      verdict: "unsure",
      why: `it is the one already chosen, and it could not be tried after choosing another (${run.verdict.why})`,
    }
  if (run.verdict.verdict === "works") return finish(run, steps)
  // A second look, alone in time: a slow machine must not make a dead control.
  const second = await attempt(steps, keys[0], 3000)
  if (second.verdict.verdict === "works")
    return {
      ...finish(second, steps),
      verdict: "unsure",
      why: `it did nothing the first time and worked the second: ${second.verdict.why}`,
    }
  return finish(run.verdict.verdict === "unsure" ? run : second, steps)
}

export const isFault = (problem: Problem) => !problem.wanted && problem.problem !== "unsure"
export const exitCode = (reports: Report[]) => {
  const open = reports.flatMap((report) => report.problems).filter((problem) => !problem.wanted)
  return open.some(isFault) ? 1 : open.length ? 3 : 0
}

export function printReport(report: Report, all = false) {
  const lines: string[] = [
    `${report.id}: ${report.board === undefined ? "" : `${report.board} controls on the board, `}${report.app} in the app${report.board === undefined ? "" : `, ${report.same} the same`}.`,
  ]
  const row = (problem: Problem) => {
    const rect = problem.control.rect
    const place = rect.width ? ` at ${Math.round(rect.x)},${Math.round(rect.y)}` : ""
    return `${label(problem.control)}${place}${problem.how ? `, ${problem.how}` : ""}: ${problem.why}`
  }
  for (const kind of ["missing", "extra", "different", "dead", "focus", "unsure"] as const)
    for (const problem of report.problems.filter((item) => item.problem === kind && !item.wanted))
      lines.push(`  ${kind === "unsure" ? "NOT JUDGED" : kind.toUpperCase()}  ${row(problem)}`)
  const wanted = report.problems.filter((item) => item.wanted)
  for (const problem of wanted)
    lines.push(`  wanted (${problem.problem})  ${label(problem.control)}: ${problem.wanted}`)
  if (all)
    for (const item of report.results.filter((result) => result.verdict === "works"))
      lines.push(
        `  works  ${label(item.control)}${item.from ? ` (in what ${item.from} opens)` : ""}, ${item.how}: ${item.why}`,
      )
  if (report.better.length)
    lines.push(
      `  note  ${report.better.length} controls say more than the board does (a role, a closed state, a fuller name): fine, listed in report.json.`,
    )
  for (const note of report.notes) lines.push(`  note  ${note}`)
  const count = (verdict: Verdict["verdict"], how: How) =>
    report.results.filter((item) => item.verdict === verdict && item.how === how).length
  if (report.results.length)
    lines.push(
      `  Used ${report.results.length / 2} controls: by mouse ${count("works", "mouse")} work, ${count("dead", "mouse")} dead, ${count("unsure", "mouse")} not judged; by keyboard ${count("works", "keyboard")} work, ${count("dead", "keyboard")} dead, ${count("unsure", "keyboard")} not judged. ${report.disabled} disabled, not used.`,
    )
  return lines.join("\n")
}

/** The wanted differences of a board, from its states file. */
export async function wantedControls(board: string) {
  const wanted = ((await import(`./signature-states/${board}.ts`)) as { controls?: WantedControl[] }).controls ?? []
  const silent = wanted.find((item) => !item.reason?.trim())
  if (silent) throw new Error(`the wanted difference "${silent.name}" in signature-states/${board}.ts has no reason`)
  return wanted
}

/** A state on both sides, drawn as signature-run.ts draws it. */
export async function boardStages(browser: Browser, board: string, state: State, baseURL: string, out: string) {
  // Loaded here: it needs Bun, and the Chrome tests of this file run in Node.
  const { shootBoards } = await import("./board-shot")
  const request = {
    board,
    out: join(out, "board.png"),
    props: state.drawn,
    clip: "window" as const,
    masks: state.masks,
    // Some boards let their message box fall below the window (see board-shot.ts).
    dock: true,
  }
  // The app gets the sidebar width the board drew on this machine, as in signature-run.ts.
  const [shot] = await shootBoards(
    [request],
    handing(browser, async () => {}),
  )
  const drawn: Stage = { open: async (visit) => void (await shootBoards([request], handing(browser, visit))) }
  return { board: drawn, app: appStage(browser, withSidebarWidth(state, shot!.sidebar), baseURL) }
}

async function main(argv: string[]) {
  const values = (flag: string) => argv.flatMap((item, index) => (item === flag ? [argv[index + 1] ?? ""] : []))
  const flagged = new Set(["--state", "--url", "--out", "--region", "--name", "--depth", "--jobs"])
  const switches = new Set(["--list", "--all", "--pages"])
  const strange = argv.find((item) => item.startsWith("--") && !flagged.has(item) && !switches.has(item))
  if (strange) throw new Error(`unknown option ${strange}`)
  const pagesAt = argv.indexOf("--pages")
  const [name] = argv.filter(
    (item, index) =>
      !item.startsWith("--") &&
      !flagged.has(argv[index - 1] ?? "") &&
      (pagesAt < 0 || (index !== pagesAt + 1 && index !== pagesAt + 2)),
  )
  if (!name && pagesAt < 0)
    throw new Error(
      "usage: bun e2e/tools/signature-controls.ts <Board> [--state ...] [--region x,y,w,h] [--url ...] [--out dir] [--name text] [--list] [--depth n] [--jobs n] [--all]",
    )
  const repo = resolve(import.meta.dir, "../../../..")
  const out = resolve(values("--out")[0] ?? join(tmpdir(), "vector-controls", name ?? "pages"))
  if (!relative(repo, out).startsWith("..")) throw new Error(`write outside the repository: ${out}`)
  const numbers = values("--region")[0]?.split(",").map(Number)
  if (numbers && (numbers.length !== 4 || numbers.some((part) => !Number.isFinite(part))))
    throw new Error("--region takes x,y,width,height")
  const region = (size: { width: number; height: number }): Rect =>
    numbers ? { x: numbers[0]!, y: numbers[1]!, width: numbers[2]!, height: numbers[3]! } : { x: 0, y: 0, ...size }
  const options = {
    jobs: Number(values("--jobs")[0] ?? Math.max(1, Math.min(8, Math.ceil(availableParallelism() * 1.5)))),
    depth: Number(values("--depth")[0] ?? 1),
    names: values("--name"),
    listOnly: argv.includes("--list"),
    progress: (done: number, all: number) => done % 20 === 0 && console.error(`${done} of ${all} uses`),
  }
  if (!Number.isInteger(options.jobs) || options.jobs < 1 || !Number.isInteger(options.depth) || options.depth < 0)
    throw new Error("--jobs and --depth take whole numbers")
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
  const reports: Report[] = []
  const add = (report: Report) => {
    reports.push(report)
    console.log(printReport(report, argv.includes("--all")))
  }
  try {
    if (pagesAt >= 0) {
      const files = [argv[pagesAt + 1], argv[pagesAt + 2]]
      if (!files[0] || !files[1]) throw new Error("--pages takes two html files: the board, then the app")
      add(
        await checkControls({
          id: "pages",
          board: fileStage(browser, files[0]),
          app: fileStage(browser, files[1]),
          region: region({ width: 800, height: 600 }),
          ...options,
        }),
      )
    } else {
      const baseURL = values("--url")[0] ?? DEFAULT_URL
      const alive = await fetch(baseURL).then(
        (response) => response.ok,
        () => false,
      )
      if (!alive) throw new Error(`no dev server at ${baseURL} (HOW-TO.md, "Prove it", has the command)`)
      const def = await loadBoardStates(name!)
      const wanted = await wantedControls(name!)
      const asked = values("--state")
      const states = asked.includes("all")
        ? expandStates(def)
        : asked.length
          ? asked.map((text) => stateFor(def, parseStateId(text.includes(":") ? text : `${name}:${text}`).props))
          : [stateFor(def)]
      for (const state of states) {
        const stages = await boardStages(browser, name!, state, baseURL, out)
        add(
          await checkControls({
            id: state.id,
            ...stages,
            region: region(state.viewport),
            wanted,
            ...options,
          }),
        )
      }
    }
  } finally {
    await Promise.race([browser.close(), new Promise((done) => setTimeout(done, 5000))])
  }
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, "report.json"), JSON.stringify(reports, null, 2))
  const code = exitCode(reports)
  console.log(
    `${code === 0 ? "PASS" : code === 1 ? "FAIL" : "NOT FULLY JUDGED: nothing is wrong, but look at the lines marked NOT JUDGED by hand"}. Report: ${join(out, "report.json")}`,
  )
  return code
}

// Ended by hand: a page that hangs would keep the process alive for ever.
if (import.meta.main)
  process.exit(
    await main(process.argv.slice(2)).catch((error) => {
      console.error(String(error instanceof Error ? error.message : error))
      return 2
    }),
  )
