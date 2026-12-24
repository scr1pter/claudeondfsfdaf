import type { WebContents } from "electron"
import { WebFence } from "@vectordevai/core/research/fence"
import { PreviewReport } from "@vectordevai/core/preview-report"
import { namesSecret } from "@vectordevai/core/review/redact"
import { isCredentialField } from "./browser-credential-field"
import { address } from "./preview-issues"
import {
  componentOf,
  coverFields,
  holdTarget,
  installPicker,
  moveTo,
  pointAt,
  readPicked,
  stopPicker,
  uncoverFields,
  type Clip,
  type PageComponent,
  type PageElement,
  type PageTarget,
} from "./preview-picker-page"
import { redactPicked } from "./security-redaction"

// Picking an element on the page in Preview: the user points at one or walks to it with the arrow keys, and Vector
// reads it for the message they are writing. While it lasts, the page gets neither the pointer nor the keys it uses:
// both are taken in this process, before the page, so a page cannot see or act on the click that picks. What reads the
// page runs in a JavaScript world of its own (preview-picker-page.ts) and hands back plain data.

// Apart from the agent browser's own worlds (browser-agent.ts).
const PICKER_WORLD = 1_293
// A page that does not answer in this long is not waited on. Electron runs nothing in a page before it has loaded, so
// one that is still loading gets longer.
const ANSWER_MS = 3_000
const LOADING_MS = 20_000
const COMPONENT_MS = 1_000
// A hand resting on the mouse does not undo what the arrow keys chose: this many pixels do.
const REST = 6
// The longest side, in pixels, and the most bytes of a picture. A model reads a picture this size whole.
const SHOT_SIDE = 800
const SHOT_BYTES = 300 * 1024

export type PickSession = {
  /** Whether the page took the picker. */
  readonly ready: Promise<boolean>
  mouse(event: { preventDefault(): void }, input: Pointer): void
  key(event: { preventDefault(): void }, input: Key): void
  /** The page loaded another document, which has no picker yet. */
  loaded(): void
  stop(reason: Stop): void
}
export type Pointer = {
  type: string
  button?: string
  x: number
  y: number
  globalX?: number
  globalY?: number
  modifiers?: readonly string[]
}
export type Key = { type: string; key: string; shift: boolean; control: boolean; alt: boolean; meta: boolean }
export type Stop = Extract<PreviewReport.Event, { type: "stopped" }>["reason"]
type Told = PreviewReport.Event extends infer Item ? (Item extends unknown ? Omit<Item, "contextId"> : never) : never

const MOVES: Record<string, "parent" | "child" | "previous" | "next"> = {
  ArrowUp: "parent",
  ArrowDown: "child",
  ArrowLeft: "previous",
  ArrowRight: "next",
}
// Keys the page keeps while picking: they scroll it, or only hold another key down.
const PAGE_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "Shift", "Control", "Alt", "Meta"])

export function startPicking(options: {
  contents: WebContents
  /** How many of the view's pixels one of the page's own takes. */
  scale: () => number
  /** The project's folder: a source file in it is given by its path there. */
  root?: string
  /** Where on the screen the page's top left corner is. */
  origin(): { x: number; y: number }
  tell(event: Told): void
  /** Called once, when picking ends for any reason. */
  ended(reason: Stop): void
}): PickSession {
  const contents = options.contents
  const run = <T>(fn: (win: Window, ...rest: never[]) => unknown, ...args: unknown[]) =>
    answer<T>(
      contents.executeJavaScriptInIsolatedWorld(PICKER_WORLD, [{ code: call(fn, args) }]),
      contents.isLoadingMainFrame() ? LOADING_MS : ANSWER_MS,
    )

  const state: {
    over: boolean
    /** The latest place the pointer was, until the page has been asked about it. */
    point?: { x: number; y: number }
    moving: boolean
    pressed: boolean
    /** Who chose the element outlined now: the pointer's goes when it leaves, the keyboard's stays. */
    by: "pointer" | "keyboard"
    last?: { x: number; y: number }
    wheel?: ReturnType<typeof setTimeout>
    /** What the page is asked, one at a time and in order. */
    turn: Promise<unknown>
  } = { over: false, moving: false, pressed: false, by: "pointer", turn: Promise.resolve() }

  const stop = (reason: Stop) => {
    if (state.over) return
    state.over = true
    clearTimeout(state.wheel)
    if (!contents.isDestroyed()) void run(stopPicker)
    options.ended(reason)
  }
  // A page that navigates while it is asked has no answer, which is no failure: the next document gets the picker anew.
  const then = (work: () => Promise<void>) => {
    state.turn = state.turn
      .then(() => (state.over || contents.isDestroyed() ? undefined : work()))
      .catch(() => undefined)
  }
  const show = (target: PageTarget | undefined, by: "pointer" | "keyboard") => {
    if (state.over) return
    state.by = by
    options.tell({
      type: "target",
      by,
      ...(target
        ? {
            target: {
              label: redactPicked(String(target.label), 80),
              width: whole(target.width),
              height: whole(target.height),
              secret: target.secret === true,
            },
          }
        : {}),
    })
  }
  const css = (point: { x: number; y: number }) => {
    const zoom = options.scale()
    return [point.x / zoom, point.y / zoom] as const
  }
  // The pointer moves faster than a page answers, so only the place it is at now is asked about.
  const point = (next: { x: number; y: number }) => {
    state.last = next
    state.point = next
    if (state.moving) return
    state.moving = true
    then(async () => {
      state.moving = false
      const at = state.point
      state.point = undefined
      if (at) show(await run<PageTarget>(pointAt, ...css(at)), "pointer")
    })
  }
  const resting = (at: { x: number; y: number }) =>
    state.by === "keyboard" && state.last !== undefined && Math.hypot(at.x - state.last.x, at.y - state.last.y) < REST
  // The outlined element, or the one at a point.
  const pick = (more: boolean, at?: { x: number; y: number }) =>
    then(async () => {
      const target = at ? await run<PageTarget>(pointAt, ...css(at)) : await run<PageTarget>(holdTarget)
      if (!target) return
      if (target.secret) {
        show(target, state.by)
        return options.tell({ type: "refused" })
      }
      const read = await run<PageElement>(readPicked)
      if (!read || state.over) return
      const component = await answer<PageComponent>(
        contents.executeJavaScript(call(componentOf, [read.path])),
        COMPONENT_MS,
      )
      const picked = describe({ read, component, page: contents.getURL(), root: options.root })
      const shot = await takeShot(contents, options.scale(), run)
      if (state.over) return
      options.tell({
        type: "picked",
        more,
        picked: {
          label: picked.label,
          text: PreviewReport.text(
            "element",
            WebFence.fenceWebPage({ url: picked.page, tool: "preview" }, PreviewReport.element(picked)),
          ),
          ...(shot ? { shot } : {}),
        },
      })
      if (!more) stop("picked")
    })

  const install = async () => {
    const installed = await run<boolean>(installPicker, isCredentialField)
    if (!installed) stop("failed")
    return installed === true && !state.over
  }
  const ready = install()
  state.turn = ready

  return {
    ready,
    mouse(event, input) {
      if (state.over) return
      // The page scrolls as ever, and what is under a still pointer changes with it.
      if (input.type === "mouseWheel") {
        clearTimeout(state.wheel)
        state.wheel = setTimeout(() => {
          if (state.last && state.by === "pointer") point(state.last)
        }, 120)
        return
      }
      if (input.type === "mouseLeave") {
        state.last = undefined
        state.pressed = false
        if (state.by === "pointer") point({ x: -1, y: -1 })
        return
      }
      event.preventDefault()
      const at = inPage(input, options.origin)
      if (input.type === "mouseMove") {
        // Chromium also reports a move when only the page moved under the pointer.
        if (resting(at) || (state.last && state.last.x === at.x && state.last.y === at.y)) return
        return point(at)
      }
      if (input.button !== undefined && input.button !== "left") return
      if (input.type === "mouseDown") state.pressed = true
      if (input.type !== "mouseUp" || !state.pressed) return
      state.pressed = false
      pick(input.modifiers?.includes("shift") === true, resting(at) ? undefined : at)
    },
    key(event, input) {
      if (state.over || PAGE_KEYS.has(input.key) || input.control || input.meta || input.alt) return
      event.preventDefault()
      if (input.type !== "keyDown") return
      if (input.key === "Escape") return stop("user")
      if (input.key === "Enter") return pick(input.shift)
      const way = MOVES[input.key]
      if (way) then(async () => show(await run<PageTarget>(moveTo, way), "keyboard"))
    },
    loaded() {
      state.last = undefined
      then(async () => {
        if (await install()) show(undefined, "pointer")
      })
    },
    stop,
  }
}

/**
 * Where on the page the pointer is. Over a frame of another site, which runs in a process of its own, Electron gives
 * the place in that frame, and only the place on the screen says where that is on the page. Input that no pointer made
 * has none.
 */
function inPage(input: Pointer, origin: () => { x: number; y: number }) {
  if (!input.globalX && !input.globalY) return { x: input.x, y: input.y }
  const corner = origin()
  const at = { x: (input.globalX ?? 0) - corner.x, y: (input.globalY ?? 0) - corner.y }
  // The two are rounded apart: when they agree, the page's own is the exact one.
  return Math.hypot(at.x - input.x, at.y - input.y) < 3 ? { x: input.x, y: input.y } : at
}

function call(fn: (win: Window, ...rest: never[]) => unknown, args: readonly unknown[]) {
  const values = args.map((value) => (typeof value === "function" ? value.toString() : JSON.stringify(value)))
  return `(${fn.toString()})(window${values.map((value) => `, ${value}`).join("")})`
}

function answer<T>(asked: Promise<unknown>, ms: number) {
  return new Promise<T | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    asked
      .then(
        (value) => resolve((value ?? undefined) as T | undefined),
        () => resolve(undefined),
      )
      .finally(() => clearTimeout(timer))
  })
}

function whole(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0
}

/** What the page gave, cut again and with secrets masked, as the text that goes to the agent. */
function describe(input: {
  read: PageElement
  component?: PageComponent
  page: string
  root?: string
}): PreviewReport.Element {
  const read = input.read
  const component = componentGiven(input.component, input.root)
  return {
    page: redactPicked(address(input.page), 500),
    title: redactPicked(read.title, 200),
    label: redactPicked(read.label, 80),
    selector: redactPicked(read.path.at(-1)?.selector ?? "", 1_000),
    inside: read.path
      .slice(0, -1)
      .flatMap((step) =>
        step.kind === "element" ? [] : [{ kind: step.kind, selector: redactPicked(step.selector, 500) }],
      ),
    ...(component ? { component } : {}),
    box: read.box,
    viewport: read.viewport,
    attributes: read.attributes.slice(0, 40).map((item) => ({
      name: redactPicked(item.name, 60),
      value: item.value && namesSecret(item.name) ? "[REDACTED]" : redactPicked(item.value, 300),
    })),
    text: redactPicked(read.text, 1_001),
    styles: read.styles.slice(0, 60).map((item) => ({ name: item.name, value: redactPicked(item.value, 161) })),
    html: redactPicked(read.html, 6_001),
  }
}

// The component comes from the page's own world, so every part of it is checked: it is only ever short text.
function componentGiven(found: unknown, root: string | undefined): PreviewReport.Component | undefined {
  if (typeof found !== "object" || found === null) return undefined
  const given = found as Record<string, unknown>
  const word = (value: unknown, most: number) =>
    typeof value === "string" && value.trim() ? redactPicked(value, most).replace(/\s+/g, " ").trim() : undefined
  const framework = word(given.framework, 20)
  const name = word(given.name, 80)
  const file = typeof given.file === "string" ? word(inProject(given.file, root), 300) : undefined
  if (!framework || (!name && !file)) return undefined
  return {
    framework,
    ...(name ? { name } : {}),
    parents: (Array.isArray(given.parents) ? given.parents : []).slice(0, 3).flatMap((item) => word(item, 80) ?? []),
    ...(file ? { file } : {}),
    ...(file && typeof given.line === "number" && Number.isSafeInteger(given.line) && given.line > 0
      ? { line: given.line }
      : {}),
  }
}

function inProject(file: string, root: string | undefined) {
  const slashed = file.replaceAll("\\", "/")
  const folder = root?.replaceAll("\\", "/").replace(/\/+$/, "")
  return folder && slashed.toLowerCase().startsWith(`${folder.toLowerCase()}/`)
    ? slashed.slice(folder.length + 1)
    : slashed
}

/** A picture of the outlined element, without the outline and without anything typed into the page's fields. */
async function takeShot(
  contents: WebContents,
  zoom: number,
  run: <T>(fn: (win: Window, ...rest: never[]) => unknown, ...args: unknown[]) => Promise<T | undefined>,
): Promise<PreviewReport.Shot | undefined> {
  const clip = await run<Clip>(coverFields)
  const image = clip
    ? await answer<Electron.NativeImage>(
        contents.capturePage({
          x: Math.floor(clip.x * zoom),
          y: Math.floor(clip.y * zoom),
          width: Math.max(1, Math.ceil(clip.width * zoom)),
          height: Math.max(1, Math.ceil(clip.height * zoom)),
        }),
        ANSWER_MS,
      )
    : undefined
  await run(uncoverFields)
  if (!image || image.isEmpty()) return undefined
  const size = image.getSize()
  const scale = Math.min(1, SHOT_SIDE / Math.max(size.width, size.height))
  const small =
    scale < 1
      ? image.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
        })
      : image
  const png = small.toPNG()
  if (png.byteLength <= SHOT_BYTES)
    return { mime: "image/png", dataUrl: `data:image/png;base64,${png.toString("base64")}` }
  return { mime: "image/jpeg", dataUrl: `data:image/jpeg;base64,${small.toJPEG(80).toString("base64")}` }
}
