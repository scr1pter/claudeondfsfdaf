// Find in chat (SessionTools board, overlay=find): ⌘F over the conversation. It opens and closes as today's bar does
// (pages/layout-new.tsx), and searches the conversation alone, where today's search runs over the whole window. Like
// today's, it finds what the transcript has on the page: older messages join as they scroll in.
import { useLocation } from "@solidjs/router"
import { createEffect, createSignal, createUniqueId, on, onCleanup, onMount } from "solid-js"
import { useLanguage } from "@/context/language"
import { giveToBox } from "@/signature/composer/keep-keyboard"
import { showToast } from "@/utils/toast"
import { findRanges, sameRange } from "./find-model"

const COLUMN = "[data-vector-session-conversation]"
const TRANSCRIPT = "[data-timeline-virtual-content]"
const HIT = "vxs-find"
const CURRENT = "vxs-find-current"
/** Rows come and go with every step of a scroll. Searching for each would make a long chat stutter. */
const PACE_MS = 120

export function FindBar(props: { onClose: () => void }) {
  const language = useLanguage()
  const location = useLocation()
  const id = createUniqueId()
  const [query, setQuery] = createSignal("")
  const [hits, setHits] = createSignal<Range[]>([])
  const [place, setPlace] = createSignal({ top: 84, right: 16 })
  const before = document.activeElement
  let bar: HTMLDivElement | undefined
  let input: HTMLInputElement | undefined
  let current: Range | undefined
  // The row of the last match shown: that match is gone once its row leaves the page or is drawn anew.
  let row = -1
  let pace: ReturnType<typeof setTimeout> | undefined
  let looked = false
  let clicked = false

  const column = () => document.querySelector<HTMLElement>(COLUMN)
  const measure = () => {
    const box = column()?.getBoundingClientRect()
    if (box?.width) setPlace({ top: Math.round(box.top) + 40, right: Math.round(innerWidth - box.right) + 16 })
  }
  // Styled in session-dialogs.css. Without the highlight API the bar still counts, steps and scrolls.
  const paint = () => {
    if (typeof CSS === "undefined" || !CSS.highlights) return
    CSS.highlights.set(HIT, new Highlight(...hits().filter((range) => range !== current)))
    CSS.highlights.set(CURRENT, new Highlight(...(current ? [current] : [])))
  }
  const search = () => {
    const root = column()?.querySelector(TRANSCRIPT)
    const row = root?.firstElementChild
    if (row && !looked) {
      looked = true
      const inherited = getComputedStyle(row, `::highlight(${HIT})`).backgroundColor
      if (["", "transparent", "rgba(0, 0, 0, 0)"].includes(inherited))
        document.documentElement.dataset.vxsFinding = "each"
    }
    // Text that is not drawn is no match. One look for each piece of text: every look measures the page.
    const drawn = new Map<Node, boolean>()
    const next = (root ? findRanges(root, query()) : []).filter((range) => {
      const text = range.startContainer
      if (!drawn.has(text)) drawn.set(text, range.getClientRects().length > 0)
      return drawn.get(text)
    })
    current = next[sameRange(next, current)]
    setHits(next)
    paint()
  }
  const show = (range: Range | undefined) => {
    if (!range) return
    current = range
    row = rowOf(range)
    center(range)
    paint()
  }
  const step = (by: 1 | -1, held = false) => {
    // The last scroll may have changed the rows: a match in a row that has left the page is nowhere.
    if (pace) {
      clearTimeout(pace)
      pace = undefined
      search()
    }
    if (!hits().length) return
    const at = sameRange(hits(), current)
    const next =
      at >= 0
        ? hits()[at + by]
        : by > 0
          ? hits().find((range) => rowOf(range) > row)
          : hits().findLast((range) => row < 0 || rowOf(range) < row)
    // Past the last match the search begins again at the other end. A held key waits there instead: the rows beyond may
    // only not be drawn yet, and the other end of what is drawn lies behind the reader.
    if (next || !held) show(next ?? hits().at(by > 0 ? 0 : -1))
  }
  const type = (value: string) => {
    const had = hits().length > 0 || !query().trim()
    setQuery(value)
    current = undefined
    row = -1
    search()
    if (!value.trim()) return
    if (!hits().length) {
      // Once, not for every further letter of a word that is not there.
      if (had) showToast({ title: language.t("vxs.dialogs.find.none") })
      return
    }
    // The first match from what is on screen down, so typing does not throw the reader to the top.
    const top = column()?.getBoundingClientRect().top ?? 0
    const near = hits().find((range) => range.getBoundingClientRect().bottom > top + 32) ?? hits()[0]
    const box = near!.getBoundingClientRect()
    if (box.bottom > top + 32 && box.bottom < innerHeight) {
      current = near
      row = rowOf(near!)
      return paint()
    }
    show(near)
  }

  onMount(() => {
    input?.focus()
    // ⌘F again takes the reader back to the field.
    const again = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") input?.select()
    }
    const resized = new ResizeObserver(measure)
    const changed = new MutationObserver(() => {
      pace ??= setTimeout(() => {
        pace = undefined
        search()
      }, PACE_MS)
    })
    window.addEventListener("keydown", again)
    window.addEventListener("resize", measure)
    // Another conversation has its own column.
    createEffect(
      on(
        () => location.pathname,
        () => {
          const attach = requestAnimationFrame(() => {
            resized.disconnect()
            changed.disconnect()
            measure()
            const element = column()
            if (!element) return
            resized.observe(element)
            changed.observe(element, { childList: true, characterData: true, subtree: true })
            search()
          })
          onCleanup(() => cancelAnimationFrame(attach))
        },
      ),
    )
    measure()
    document.documentElement.dataset.vxsFinding = ""
    onCleanup(() => {
      delete document.documentElement.dataset.vxsFinding
      window.removeEventListener("keydown", again)
      window.removeEventListener("resize", measure)
      resized.disconnect()
      changed.disconnect()
      clearTimeout(pace)
      if (typeof CSS === "undefined" || !CSS.highlights) return
      CSS.highlights.delete(HIT)
      CSS.highlights.delete(CURRENT)
    })
  })
  onCleanup(() => {
    // A reader who went on in the message box stays there.
    const active = document.activeElement
    if (active && active !== document.body && !bar?.contains(active)) return
    if (before instanceof HTMLElement && before !== document.body && before.isConnected)
      return before.focus({ preventScroll: true })
    // Nothing had the focus, or what had it is gone: the next Tab would start at the top of the window. Not after a
    // click: a tap on a phone must not bring up its keyboard.
    if (!clicked) giveToBox(column()?.querySelector<HTMLElement>('[data-component="prompt-input"]'))
  })

  return (
    <div
      ref={bar}
      role="search"
      aria-label={language.t("vxs.dialogs.find.title")}
      data-vxs-find
      style={{ top: `${place().top}px`, right: `${place().right}px` }}
    >
      <Glyph d="M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M15 15l5 5" />
      <label for={id} data-part="hidden-label">
        {language.t("vxs.dialogs.find.title")}
      </label>
      <input
        ref={input}
        id={id}
        type="search"
        autocomplete="off"
        spellcheck={false}
        data-component="vxs-find-field"
        placeholder={language.t("vxs.dialogs.find.title")}
        value={query()}
        onInput={(event) => type(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.isComposing) return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1, event.repeat)
        }}
      />
      <button
        type="button"
        data-component="vxs-find-button"
        aria-label={language.t("vxs.dialogs.find.previous")}
        title={language.t("vxs.dialogs.find.previousTip")}
        disabled={!hits().length}
        onClick={() => step(-1)}
      >
        <Glyph d="M6 14.5l6-6 6 6" />
      </button>
      <button
        type="button"
        data-component="vxs-find-button"
        aria-label={language.t("vxs.dialogs.find.next")}
        title={language.t("vxs.dialogs.find.nextTip")}
        disabled={!hits().length}
        onClick={() => step(1)}
      >
        <Glyph d="M6 9.5l6 6 6-6" />
      </button>
      <button
        type="button"
        data-component="vxs-find-button"
        aria-label={language.t("vxs.dialogs.find.close")}
        title={language.t("vxs.dialogs.find.closeTip")}
        onClick={(event) => {
          clicked = event.detail > 0
          props.onClose()
        }}
      >
        <Glyph d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
      </button>
    </div>
  )
}

const rowOf = (range: Range) =>
  Number(range.startContainer.parentElement?.closest<HTMLElement>("[data-index]")?.dataset.index ?? -1)

/**
 * Brings the match itself into the middle of the transcript, and of every box in between that scrolls, such as a long
 * code block. Its element may be many screens tall.
 */
function center(range: Range) {
  const column = document.querySelector(COLUMN)
  for (let box = range.startContainer.parentElement; box && box !== column; box = box.parentElement) {
    const style = getComputedStyle(box)
    const hit = range.getBoundingClientRect()
    const view = box.getBoundingClientRect()
    const beside = hit.left < view.left || hit.right > view.right
    const top = scrolls(style.overflowY) ? hit.top + hit.height / 2 - (view.top + view.height / 2) : 0
    // The chat follows its end until the reader scrolls up, and it takes only a wheel or a touch for the reader. So a
    // jump upwards says so first; else the next words of the agent, or a message measured late, undo it.
    if (top < 0) box.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }))
    box.scrollBy({
      top,
      left: beside && scrolls(style.overflowX) ? hit.left + hit.width / 2 - (view.left + view.width / 2) : 0,
      behavior: "instant",
    })
  }
}
const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll"

/** The board's own 14 px glyphs; the icon set's search and chevrons are drawn in another weight. */
const Glyph = (props: { d: string }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={props.d} />
  </svg>
)
