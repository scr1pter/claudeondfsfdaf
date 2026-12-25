// What is typed right behind a press that opens a session. The page that was open stays until the next one can be drawn,
// and its message box with it: the letters would go to the old conversation, and Enter would send them there. So from the
// press until the next page's box is there, the keys go to a field nobody sees, which hands them over in their order.
// The field is a real one, because only that takes an accent, an input method and a correction as the box itself would.
import { onCleanup, onMount } from "solid-js"

type Composer = {
  editor: () => HTMLElement | undefined
  /** The words' own store: another one means another conversation. */
  box: () => object
  /** Its kept words are read, and nothing it was handed waits to be sent. */
  ready: () => boolean
}
type Piece = string | DataTransfer | typeof SEND
const SEND = Symbol("send")
/** How long a page that has come may go without a message box: one of an agent has none. */
const NO_BOX_MS = 3_000

const DIALOG = '[role="dialog"], [role="alertdialog"]'

const composers = new Set<Composer>()
const state: { hold?: ReturnType<typeof hold>; quiet: boolean; dialog?: string } = { quiet: false }

/** The page a path shows, without what else its address says, or nothing for one without a message box. */
export function conversationOf(path: string) {
  const url = new URL(path, "http://app")
  if (url.pathname === "/new-session") return `draft:${url.searchParams.get("draftId")}`
  return /\/session\/([^/]+)\/?$/.exec(url.pathname)?.[1]
}

/** The app is on its way to `to`. `routing` says so until that page is drawn; `path` is the page that is drawn. */
export function leaveFor(to: string | number, route: { path: () => string; routing: () => boolean }) {
  const next = typeof to === "string" ? conversationOf(to) : undefined
  if (state.quiet) return
  if (!next) return state.hold?.end()
  if (state.hold) return state.hold.turn(next)
  if (next === conversationOf(route.path())) return
  state.hold = hold(next, route)
}

/** A move the person did not ask for: a draft that becomes its session keeps the keys in its own box. */
export function movesAlone(move: () => void) {
  state.quiet = true
  move()
  state.quiet = false
}

/** A dialog opens once this draft's page is there: the words are for that. */
export function dialogFollows(draftID: string) {
  state.dialog = `draft:${draftID}`
}

export function useTypeBehind(composer: Composer) {
  onMount(() => composers.add(composer))
  onCleanup(() => composers.delete(composer))
}

function hold(first: string, route: { path: () => string; routing: () => boolean }) {
  const old = new Set([...composers].map((item) => item.box()))
  const dialogs = new Set(document.querySelectorAll(DIALOG))
  const started = performance.now()
  const pieces: Piece[] = []
  const now = { to: first, catching: true, arrived: 0, frame: 0, composing: false }
  const field = document.createElement("textarea")
  field.tabIndex = -1
  field.setAttribute("aria-hidden", "true")
  field.setAttribute("data-type-behind", "")
  field.style.cssText =
    "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;border:0;padding:0"

  const cut = () => {
    if (field.value) pieces.push(field.value)
    field.value = ""
  }
  const some = () => pieces.length > 0 || field.value !== "" || now.composing
  const keydown = (event: KeyboardEvent) => {
    if (!now.catching || !event.isTrusted) return
    const target = event.composedPath()[0]
    if (yielded()) return
    const typing = editable(target)
    const mod = event.metaKey || event.ctrlKey
    const paste = mod && !event.altKey && event.key.toLowerCase() === "v"
    // AltGr is Ctrl and Alt together.
    const writes =
      event.isComposing ||
      event.keyCode === 229 ||
      event.key === "Dead" ||
      (event.key.length === 1 && (!mod || event.getModifierState("AltGraph")))
    if (event.key === "Enter" && !event.shiftKey && !mod && !event.isComposing && event.keyCode !== 229) {
      // On a button with nothing typed it is that button's.
      if (!typing && !some()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || !some()) return
      cut()
      if (pieces.at(-1) !== SEND) pieces.push(SEND)
      return
    }
    const edits = typing && ["Backspace", "Delete", "Enter"].includes(event.key)
    if (!writes && !paste && !edits) {
      // Another command: what is typed after it is for what that opens.
      if (mod && !["Control", "Meta"].includes(event.key) && target !== field) now.catching = false
      return
    }
    event.stopImmediatePropagation()
    if (!field.isConnected) document.body.append(field)
    if (document.activeElement !== field) field.focus({ preventScroll: true })
    if (document.activeElement === field) return
    // A window on its way out can hold on to the focus.
    event.preventDefault()
    if (writes && event.key.length === 1) field.value += event.key
  }
  const pasted = (event: ClipboardEvent) => {
    if (event.target !== field) return
    event.preventDefault()
    event.stopImmediatePropagation()
    cut()
    const copy = new DataTransfer()
    const data = event.clipboardData
    data?.types.filter((type) => type !== "Files").forEach((type) => copy.setData(type, data.getData(type)))
    Array.from(data?.files ?? []).forEach((file) => copy.items.add(file))
    pieces.push(copy)
  }
  // Pressed into another field: that one is meant.
  const pointer = (event: Event) => {
    if (editable(event.composedPath()[0])) now.catching = false
  }
  const composing = (event: Event) => {
    if (event.target === field) now.composing = event.type === "compositionstart"
  }

  const end = () => {
    cancelAnimationFrame(now.frame)
    removeEventListener("keydown", keydown, true)
    removeEventListener("paste", pasted, true)
    removeEventListener("pointerdown", pointer, true)
    removeEventListener("compositionstart", composing, true)
    removeEventListener("compositionend", composing, true)
    field.remove()
    state.hold = undefined
  }
  // A dialog that opened since, such as the launcher for another repository, has the keyboard for itself, and the words
  // from before it was there too. One that was there at the press, such as the search palette, is on its way out.
  const yielded = () => {
    const at = document.activeElement
    const dialog = at?.closest(DIALOG)
    if (!at || !dialog || dialogs.has(dialog)) return false
    cut()
    end()
    if (editable(at))
      pieces
        .filter((piece) => typeof piece === "string")
        .forEach((text) => document.execCommand("insertText", false, text))
    return true
  }
  const look = () => {
    if (yielded()) return
    now.frame = requestAnimationFrame(look)
    if (conversationOf(route.path()) !== now.to) {
      // The move was called off.
      if (!route.routing() && performance.now() - started > 1_000) end()
      return
    }
    now.arrived ||= performance.now()
    const composer = [...composers].find((item) => item.editor()?.isConnected && !old.has(item.box()))
    if (!composer) {
      if (performance.now() - now.arrived > NO_BOX_MS) end()
      return
    }
    if (state.dialog === now.to && performance.now() - now.arrived < NO_BOX_MS) return
    if (!composer.ready() || now.composing) return
    const editor = composer.editor()!
    cut()
    // A new session's box takes the focus by itself, a frame later; an opened session's only once something is typed.
    const waits = now.to.startsWith("draft:") && document.activeElement !== editor
    if (!pieces.length && waits && now.catching && performance.now() - now.arrived < 500) return
    end()
    if (pieces.length) write(editor, pieces)
  }

  addEventListener("keydown", keydown, true)
  addEventListener("paste", pasted, true)
  addEventListener("pointerdown", pointer, true)
  addEventListener("compositionstart", composing, true)
  addEventListener("compositionend", composing, true)
  now.frame = requestAnimationFrame(look)
  return {
    end,
    /** Another page was asked for before this one came. */
    turn(to: string) {
      if (to === now.to) return
      now.to = to
      now.arrived = 0
      now.catching = true
    },
  }
}

const editable = (target: EventTarget | undefined) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)

function write(editor: HTMLElement, pieces: Piece[]) {
  editor.focus()
  const selection = getSelection()
  selection?.selectAllChildren(editor)
  selection?.collapseToEnd()
  const press = (key: string) =>
    editor.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }))
  pieces.forEach((piece) => {
    if (piece === SEND) return void press("Enter")
    if (piece instanceof DataTransfer)
      return void editor.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: piece, bubbles: true, cancelable: true }),
      )
    // The box takes a "!" at its start as a key: it makes the message a terminal command.
    const text = piece.startsWith("!") && !press("!") ? piece.slice(1) : piece
    if (text) document.execCommand("insertText", false, text)
  })
}
