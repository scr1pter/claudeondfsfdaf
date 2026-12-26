// What Inspect draws on and around the page: the frozen picture an area is drawn on, the picks with their numbers and
// notes, the page's caption and the buttons of pick mode. The page is hidden while anything of this lies over it; while
// it is live the buttons stand under it.
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import type { BrowserController } from "../controller"
import { addressParts } from "../browser-state"
import { toChat } from "../to-chat"
import { areaBetween, areaByKey, pickPlaces } from "./devices"
import type { Inspect } from "./use-inspect"

const px = (value: number) => `${value}px`
const mod = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ")

/** Inside the frame: the page's picture, for drawing an area on. */
export function FrozenPage(props: { browser: BrowserController; inspect: Inspect }) {
  const t = props.browser.t
  const [from, setFrom] = createSignal<{ x: number; y: number }>()
  let layer: HTMLButtonElement | undefined
  const page = () => props.inspect.frame().page
  const at = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect()
    const scale = props.inspect.frame().scale
    return { x: (event.clientX - box.x) / scale, y: (event.clientY - box.y) / scale }
  }
  const byArea = () => props.inspect.pick.by === "area"
  // The keys work at once in Area mode; after an element its note has the focus.
  createEffect(() => {
    if (byArea() && !props.inspect.pick.note) layer?.focus({ preventScroll: true })
  })
  return (
    <>
      <img src={props.inspect.pick.shot} alt="" draggable={false} data-slot="frozen" />
      <button
        ref={layer}
        type="button"
        data-slot="layer"
        data-area={byArea() ? "" : undefined}
        aria-label={t(byArea() ? "vxs.inspect.pick.surface" : "vxs.inspect.pick.again")}
        onPointerDown={(event) => {
          if (event.button !== 0 || (!byArea() && !event.shiftKey)) return
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          event.currentTarget.setPointerCapture(event.pointerId)
          props.inspect.closeNote()
          setFrom(at(event))
        }}
        onPointerMove={(event) => {
          const start = from()
          if (start) props.inspect.setArea(areaBetween(start, at(event), page()))
        }}
        onPointerUp={(event) => {
          const start = from()
          setFrom(undefined)
          if (start) props.inspect.pickArea(areaBetween(start, at(event), page()))
        }}
        onPointerCancel={() => {
          setFrom(undefined)
          props.inspect.setArea(undefined)
        }}
        onClick={(event) => {
          // In Element mode a click on the picture goes back to the live page, where the next element is picked.
          if (!byArea() && !event.shiftKey) props.inspect.byElement()
        }}
        onKeyDown={(event) => {
          const area = props.inspect.pick.area
          if (event.key === "Enter" && byArea()) {
            event.preventDefault()
            if (area) props.inspect.pickArea(area)
            return
          }
          const next = byArea() ? areaByKey(event.key, event.shiftKey, area, page()) : undefined
          if (!next) return
          event.preventDefault()
          props.inspect.setArea(next)
        }}
      />
    </>
  )
}

/** Over the frame, and past its edges: a number, a name and a note may stand beside it. */
export function PickMarks(props: { browser: BrowserController; inspect: Inspect }) {
  const t = props.browser.t
  const frame = () => props.inspect.frame()
  const last = () => props.inspect.noted() ?? props.inspect.pins().at(-1)
  const drawn = () => props.inspect.pick.area ?? (last()?.report.kind === "area" ? last()?.box : undefined)
  const places = (box: Parameters<typeof pickPlaces>[0]) => pickPlaces(box, frame(), props.inspect.room.width)
  const tag = () => {
    const area = drawn()
    if (area)
      return { text: t("vxs.inspect.pick.areaTag", { width: area.width, height: area.height }), ...areaTag(area) }
    const pin = last()
    if (!pin) return undefined
    return {
      text: t("vxs.inspect.pick.tag", { label: pin.report.label, width: pin.box.width, height: pin.box.height }),
      ...places(pin.box).tag,
    }
  }
  // An area's name starts at its own corner.
  const areaTag = (area: { x: number; y: number; width: number; height: number }) => ({
    x: Math.round(area.x * frame().scale),
    y: places(area).tag.y,
  })
  const on = (box: { x: number; y: number; width: number; height: number }) => ({
    left: px(Math.round(box.x * frame().scale)),
    top: px(Math.round(box.y * frame().scale)),
    width: px(Math.round(box.width * frame().scale)),
    height: px(Math.round(box.height * frame().scale)),
  })
  return (
    <div data-slot="marks" style={{ width: px(frame().width), height: px(frame().height) }}>
      {/* By their ids: the message changes with every key typed in it. */}
      <For each={props.inspect.pins().map((pin) => pin.id)}>
        {(id) => (
          <Show when={props.inspect.pin(id)}>
            {(pin) => (
              <>
                <Show when={pin().report.kind === "element"}>
                  <span
                    aria-hidden="true"
                    data-slot="ring"
                    style={{
                      width: px(pin().box.width),
                      height: px(pin().box.height),
                      transform: `translate(${pin().box.x * frame().scale}px, ${pin().box.y * frame().scale}px) scale(${frame().scale})`,
                      "--vxs-ring-scale": frame().scale,
                    }}
                  />
                </Show>
                <button
                  type="button"
                  data-slot="number"
                  data-pin={id}
                  aria-label={t("vxs.inspect.note.for", { n: pin().number })}
                  title={pin().report.label}
                  style={{
                    left: px(Math.round(pin().box.x * frame().scale - 8)),
                    top: px(Math.round(pin().box.y * frame().scale - 8)),
                  }}
                  onClick={() => props.inspect.openNote(id)}
                >
                  {pin().number}
                </button>
              </>
            )}
          </Show>
        )}
      </For>
      <Show when={drawn()}>{(area) => <span aria-hidden="true" data-slot="area" style={on(area())} />}</Show>
      <Show when={tag()}>
        {(it) => (
          <span aria-hidden="true" data-slot="tag" style={{ left: px(it().x), top: px(it().y) }}>
            {it().text}
          </span>
        )}
      </Show>
      <Show when={props.inspect.noted()?.id} keyed>
        {(id) => (
          <Show when={props.inspect.pin(id)}>
            {(pin) => (
              <Note
                browser={props.browser}
                inspect={props.inspect}
                id={id}
                number={pin().number}
                text={pin().report.note}
                x={places(pin().box).note.x}
                y={places(pin().box).note.y}
              />
            )}
          </Show>
        )}
      </Show>
    </div>
  )
}

function Note(props: {
  browser: BrowserController
  inspect: Inspect
  id: string
  number: number
  text: string
  x: number
  y: number
}) {
  const t = props.browser.t
  let field: HTMLTextAreaElement | undefined
  onMount(() => {
    const frame = requestAnimationFrame(() => field?.focus({ preventScroll: true }))
    const owner = field?.closest("[data-vxs-browser]")
    const pin = `[data-pin="${props.id}"]`
    onCleanup(() => {
      cancelAnimationFrame(frame)
      // Closing it takes the focused field or button away: the focus goes to the pick's number, which opens it again.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return
        owner?.querySelector<HTMLElement>(pin)?.focus({ preventScroll: true })
      })
    })
  })
  // Typing changes it: the field is only given it once.
  const text = props.text
  return (
    <div
      role="dialog"
      aria-label={t("vxs.inspect.note.for", { n: props.number })}
      data-vxs-part="inspect-note"
      style={{ left: px(props.x), top: px(props.y) }}
    >
      <textarea
        ref={field}
        rows={3}
        aria-label={t("vxs.inspect.note")}
        placeholder={t("vxs.inspect.note.placeholder")}
        onInput={(event) => props.inspect.draftNote(props.id, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
          event.preventDefault()
          props.inspect.saveNote(event.metaKey || event.ctrlKey)
        }}
      >
        {text}
      </textarea>
      <div>
        <span>{t("vxs.inspect.note.keys", { mod: mod() })}</span>
        <button type="button" onClick={() => props.inspect.saveNote(false)}>
          {t("vxs.inspect.note.attach")}
        </button>
      </div>
    </div>
  )
}

/** Under the device: the repository and the page's address. */
export function PageCaption(props: { browser: BrowserController }) {
  const at = () => addressParts(props.browser.front()?.url ?? "")
  return (
    <div data-slot="caption">{[props.browser.project(), `${at().host}${at().path}`].filter(Boolean).join(" · ")}</div>
  )
}

export function PickPalette(props: { browser: BrowserController; inspect: Inspect }) {
  const t = props.browser.t
  const by = (mode: "element" | "area") => props.inspect.pick.by === mode
  let bar: HTMLDivElement | undefined
  // Leaving takes these buttons away: the focus goes back to the one that started it.
  createEffect(
    on(
      () => props.inspect.pick.on,
      () => {
        const owner = bar?.closest("[data-vxs-browser]")
        onCleanup(() =>
          requestAnimationFrame(() => {
            if (document.activeElement !== document.body) return
            owner?.querySelector<HTMLElement>("[data-pick]")?.focus({ preventScroll: true })
          }),
        )
      },
    ),
  )
  return (
    <div ref={bar} data-slot="palette" data-live={props.inspect.pick.aiming ? "" : undefined}>
      <div role="toolbar" aria-label={t("vxs.inspect.pick.mode")}>
        <div role="group" aria-label={t("vxs.inspect.pick.by")}>
          <Show when={props.inspect.canPickElement}>
            <button
              type="button"
              aria-pressed={by("element")}
              {...toChat(props.browser, "pick")}
              onClick={props.inspect.byElement}
            >
              {t("vxs.inspect.pick.element")}
            </button>
          </Show>
          <Show when={props.inspect.canPickArea()}>
            <button
              type="button"
              aria-pressed={by("area")}
              {...toChat(props.browser, "area", { title: t("vxs.inspect.pick.area.title") })}
              onClick={props.inspect.byArea}
            >
              {t("vxs.inspect.pick.area")}
            </button>
          </Show>
        </div>
        <button
          type="button"
          data-slot="done"
          data-hover
          title={t("vxs.inspect.pick.done.title")}
          onClick={props.inspect.leave}
        >
          {t("vxs.inspect.pick.done")}
        </button>
      </div>
    </div>
  )
}
