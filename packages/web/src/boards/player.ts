import { findControl } from "./find"
import { mountBoard } from "./runtime"
import type { DemoConfig, Scene, Step } from "./scenes"
import type { Board, Values } from "./types"

// Plays a board in the page: it lies over its picture at the same scale, tells its story once, and is a person's the
// moment they press it, focus it or drag it. A mouse that only passes over it, or rests on it, does not stop the story:
// most visitors' pointers lie where the first demo is. BoardDemo.astro draws the parts this looks for.

/** How long the pointer takes to reach a control before it presses, and how long each typed letter takes. */
const REACH = 620
const KEY = 30
/** How long the last picture of a story stands before the replay control comes back. */
const REST = 900
/** How far from the edge of a cropped view a control has to be. */
const EDGE = 8
/** The width of every window, in its own pixels. */
const WIDTH = 1520

export type Player = ReturnType<typeof createPlayer>

/**
 * What a story comes down to: the pointer is seen moving before a press, typing is one letter at a time, and a cropped
 * view that followed the pointer goes home again.
 */
type Beat =
  | Exclude<Step, { type: string }>
  | { at: number; aim: string }
  | { at: number; letter: string; into: string }
  | { at: number; home: true }

export function createPlayer(element: HTMLElement, config: DemoConfig, board: Board) {
  const part = <T extends HTMLElement>(name: string) => element.querySelector<T>(`[data-part="${name}"]`)
  const view = part("view")!
  const stage = part("stage")!
  const host = part("host")!
  const pointer = part("pointer")!
  // A demo with neither a story nor views to choose from has no row below it.
  const replay = part<HTMLButtonElement>("replay")
  const tabs = Array.from(element.querySelectorAll<HTMLButtonElement>("[data-part=tab]"))
  const calm = matchMedia("(prefers-reduced-motion: reduce)")

  const ending = new AbortController()
  const on = <K extends keyof HTMLElementEventMap>(
    target: EventTarget,
    name: K,
    run: (event: HTMLElementEventMap[K]) => void,
    options: AddEventListenerOptions = {},
  ) => target.addEventListener(name, run as EventListener, { ...options, signal: ending.signal })

  let scale = 1
  /** Whether the view is narrower than the window, and where it then rests between presses, in window pixels. */
  let cropped = false
  let home = config.look
  let current = config.state
  const start = config.scenes[config.state]!
  host.toggleAttribute("data-away", true)
  host.setAttribute("aria-hidden", "true")
  const mounted = mountBoard(host, board, {
    props: start.props,
    state: start.state,
    onFocusLost: () => mounted.window.focus({ preventScroll: true }),
  })
  settle(start)

  const place = () => {
    // Turning a phone changes how much of the window is seen, but not which part.
    const at = cropped ? view.scrollLeft / scale : home
    scale = stage.getBoundingClientRect().width / WIDTH
    cropped = view.scrollWidth > view.clientWidth + 1
    if (cropped) view.scrollLeft = at * scale
    // The window sits inside a larger artboard. Only the window is in the frame.
    host.style.transform = `scale(${scale}) translate(${-mounted.window.offsetLeft}px, ${-mounted.window.offsetTop}px)`
    pointer.style.setProperty("--pointer", String(Math.min(1, Math.max(scale, 0.7))))
  }
  const resized = new ResizeObserver(place)
  resized.observe(stage)
  place()
  element.dataset.live = ""
  view.setAttribute("aria-label", view.dataset.live!)

  function settle(scene: Scene) {
    for (const name of scene.press ?? []) {
      find(name)?.click()
      mounted.flush()
    }
  }

  function show(name: string) {
    const scene = config.scenes[name]
    if (!scene) return
    current = name
    mounted.restart(scene.props, scene.state)
    settle(scene)
    place()
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.state === name))
    element.dispatchEvent(
      new CustomEvent("board-demo:state", { bubbles: true, detail: { board: board.name, state: name } }),
    )
  }

  const visible = (item: HTMLElement) => item.getClientRects().length > 0
  const find = (name: string) => findControl(mounted.root, name, visible)

  // Story -------------------------------------------------------------------------------------------------------------

  const beats = toBeats(config.story)
  let next = 0
  /** How much of the story has been told, in milliseconds, and when the clock was last started. */
  let told = 0
  let started = 0
  let timer = 0
  let telling = false
  let seen = false

  const tell = () => {
    window.clearTimeout(timer)
    const beat = beats[next]
    if (!beat) {
      timer = window.setTimeout(finish, REST)
      return
    }
    const wait = beat.at - told - (performance.now() - started)
    timer = window.setTimeout(
      () => {
        next++
        perform(beat)
        if (telling && started) tell()
      },
      Math.max(0, wait),
    )
  }
  const resume = () => {
    if (!telling || started) return
    started = performance.now()
    tell()
  }
  const pause = () => {
    window.clearTimeout(timer)
    if (started) told += performance.now() - started
    started = 0
  }
  const play = () => {
    pause()
    show(config.state)
    next = 0
    told = 0
    seen = true
    telling = true
    element.dataset.telling = ""
    home = config.look
    lookAt(home, false)
    offer()
    resume()
  }
  const finish = () => {
    pause()
    telling = false
    delete element.dataset.telling
    delete pointer.dataset.shown
    pointer.style.translate = ""
    offer()
  }
  /**
   * The replay control is there once there is a story to bring back and nothing is being told. While someone's keyboard
   * is on it, it stays, because hiding it would lose their place in the page.
   */
  const offer = () => {
    if (!replay) return
    replay.hidden = !beats.length || (telling ? !replay.matches(":focus-visible") : !seen && !calm.matches)
    part("replay-word")!.textContent = seen ? "Replay" : "Play"
  }
  /** A person is here: the story stops where it is, and the board is theirs. */
  const take = () => {
    seen = true
    if (telling) finish()
    offer()
  }

  function perform(beat: Beat) {
    if ("aim" in beat) return reach(find(beat.aim))
    if ("press" in beat) {
      const target = find(beat.press)
      if (!target) return
      pointer.dataset.pressed = ""
      window.setTimeout(() => delete pointer.dataset.pressed, 160)
      target.click()
      mounted.flush()
      return
    }
    if ("letter" in beat) {
      const field = find(beat.into) as HTMLInputElement | undefined
      if (!field) return
      // As on a Mac, the pointer is out of the way while typing.
      delete pointer.dataset.shown
      field.value += beat.letter
      field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: beat.letter }))
      return
    }
    if ("key" in beat) {
      find(beat.into)?.dispatchEvent(
        new KeyboardEvent("keydown", { key: beat.key, bubbles: true, composed: true, cancelable: true }),
      )
      return
    }
    if ("scroll" in beat) {
      find(beat.in)?.scrollTo({ top: beat.scroll, behavior: calm.matches ? "auto" : "smooth" })
      return
    }
    if ("home" in beat) return lookAt(home, !calm.matches)
    if ("look" in beat) {
      home = beat.look
      return lookAt(home, !calm.matches)
    }
    if ("show" in beat) return show(beat.show)
    mounted.setState(beat.set)
  }

  /** Moves the story's pointer onto a control, bringing it into view where the window is cropped. */
  function reach(target: HTMLElement | undefined) {
    if (!target) return
    const box = target.getBoundingClientRect()
    const frame = stage.getBoundingClientRect()
    const x = box.left - frame.left + Math.min(box.width / 2, 60 * scale)
    const y = box.top - frame.top + Math.min(box.height / 2, 40 * scale)
    // From home, no further than it takes to see the whole control, or the pointer where the control is too wide.
    const width = view.clientWidth
    const wide = box.width > width - 2 * EDGE
    const left = (wide ? x : box.left - frame.left) - EDGE
    const right = (wide ? x : box.right - frame.left) + EDGE
    lookAt(Math.min(left, Math.max(right - width, home * scale)) / scale, !calm.matches)
    if (!pointer.style.translate) {
      // It comes in from a little way off rather than out of the corner.
      pointer.style.transition = "none"
      pointer.style.translate = `${x + 90 * scale}px ${y + 70 * scale}px`
      pointer.getBoundingClientRect()
      pointer.style.transition = ""
    }
    pointer.dataset.shown = ""
    pointer.style.translate = `${x}px ${y}px`
  }

  /** Puts a place of the window, in its own pixels, at the left edge of a cropped view. */
  function lookAt(x: number, smooth: boolean) {
    view.scrollTo({ left: x * scale, behavior: smooth ? "smooth" : "auto" })
  }

  // Hands -------------------------------------------------------------------------------------------------------------

  let inside = false
  /** Lets the lists inside the board take the wheel. They leave it to the page until a person has pressed inside. */
  const hands = (here: boolean) => host.toggleAttribute("data-hands", here)
  /** The board's own controls are in the tab order, and read out, only while a person is inside. */
  const enter = () => {
    if (inside) return
    inside = true
    host.removeAttribute("aria-hidden")
    mounted.tabbable(true)
  }
  const leave = () => {
    if (!inside) return
    inside = false
    host.setAttribute("aria-hidden", "true")
    mounted.tabbable(false)
    hands(false)
  }

  // Two fingers sideways on a trackpad drag a cropped window. Up and down they scroll the page.
  on(view, "wheel", (event) => cropped && Math.abs(event.deltaX) > Math.abs(event.deltaY) && take(), { passive: true })
  on(
    view,
    "pointerdown",
    (event) => {
      if (event.pointerType === "touch") {
        // An iPhone zooms the page into a field with small text. A field that cannot be typed in leaves it alone.
        const field = event.composedPath()[0]
        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.readOnly = true
        return pause()
      }
      take()
      hands(true)
    },
    { capture: true },
  )
  on(view, "pointerup", (event) => event.pointerType === "touch" && take(), { capture: true })
  // The touch became a scroll. Sideways it moved the window, which is taking over. Otherwise the page just went by.
  let from = 0
  on(view, "touchstart", () => (from = view.scrollLeft), { passive: true })
  on(view, "pointercancel", () => window.setTimeout(() => (view.scrollLeft === from ? resume() : take()), 80))
  const typing = () => mounted.root.activeElement?.matches("input, textarea")
  on(view, "pointerleave", (event) => event.pointerType === "mouse" && !typing() && hands(false))
  on(view, "focusin", (event) => {
    take()
    if (event.target === host) enter()
  })
  on(view, "focusout", () => queueMicrotask(() => document.activeElement !== host && leave()))

  let before: Values = {}
  on(view, "keydown", () => (before = mounted.logic.state), { capture: true })
  on(view, "keydown", (event) => {
    if (event.target === view) {
      if (event.key !== "Enter") return
      event.preventDefault()
      event.stopPropagation()
      enter()
      hands(true)
      const controls = mounted.root.querySelectorAll<HTMLElement>("main button, main input, main textarea")
      const first = Array.from(controls).find((item) => !item.hasAttribute("disabled") && visible(item))
      const target = first ?? mounted.window
      target.focus({ preventScroll: true })
      return
    }
    // Escape closes what is open in the board first. When there is nothing to close it goes back out.
    if (event.key === "Escape" && !event.defaultPrevented && same(before, mounted.logic.state))
      view.focus({ preventScroll: true })
    // The page has shortcuts of its own. What is typed into a demo is not meant for them.
    event.stopPropagation()
  })
  on(view, "keyup", (event) => event.target !== view && event.stopPropagation())
  on(view, "keypress", (event) => event.target !== view && event.stopPropagation())
  if (replay) {
    on(replay, "click", play)
    on(replay, "blur", () => queueMicrotask(offer))
  }
  for (const tab of tabs)
    on(tab, "click", () => {
      take()
      show(tab.dataset.state!)
    })
  offer()

  return {
    /** Plays the story from the start. */
    play,
    /** Stops the story where it is. */
    stop: take,
    /** Shows one of the demo's named states. */
    show(name: string) {
      take()
      show(name)
    },
    /** The name of the state it was last put in. */
    get state() {
      return current
    },
    /** Whether enough of the demo is on the screen. The first time it is, the story starts. */
    visible(here: boolean) {
      host.toggleAttribute("data-away", !here)
      if (!here) return pause()
      if (telling) return resume()
      if (!seen && beats.length && !calm.matches) play()
    },
    destroy() {
      ending.abort()
      resized.disconnect()
      window.clearTimeout(timer)
      telling = false
      mounted.destroy()
    },
  }
}

export function toBeats(story: Step[]): Beat[] {
  return story
    .flatMap((step): Beat[] => {
      if ("press" in step)
        return [{ at: Math.max(0, step.at - REACH), aim: step.press }, step, { at: step.at + REACH, home: true }]
      if ("type" in step)
        return [
          { at: Math.max(0, step.at - REACH), aim: step.into },
          ...Array.from(step.type, (letter, index) => ({ at: step.at + index * KEY, letter, into: step.into })),
        ]
      return [step]
    })
    .toSorted((a, b) => a.at - b.at)
}

/** Whether two states of a board hold the same things. Not set and set to nothing are the same. */
function same(a: Values, b: Values) {
  return Object.keys({ ...a, ...b }).every((key) => (a[key] ?? null) === (b[key] ?? null))
}
