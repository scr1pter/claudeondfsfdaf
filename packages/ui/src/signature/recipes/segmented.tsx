import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  splitProps,
  useContext,
  type Accessor,
  type ComponentProps,
  type JSX,
} from "solid-js"
import { VxsIcon } from "../icon"
import type { IconName } from "../icons"

type Ctx = {
  selected: Accessor<string | null>
  disabled: Accessor<boolean>
  select: (value: string) => void
}

const SegmentedContext = createContext<Ctx>()

export type VxsSegmentedProps = Omit<ComponentProps<"div">, "onChange"> & {
  /** Selected value when controlled. */
  value?: string | null
  /** Initial value when uncontrolled. */
  defaultValue?: string
  onChange?: (value: string) => void
  disabled?: boolean
  /** Required: the group's accessible name. */
  "aria-label": string
}

/** Track with a sliding thumb. Items are VxsSegmentedItem. Arrow keys, Home and End move focus. */
export function VxsSegmented(props: VxsSegmentedProps) {
  const [local, rest] = splitProps(props, ["value", "defaultValue", "onChange", "disabled", "children", "ref"])
  const controlled = createMemo(() => Object.hasOwn(props as object, "value"))
  const [inner, setInner] = createSignal<string | null>(local.defaultValue ?? null)
  const selected = createMemo(() => (controlled() ? (local.value ?? null) : inner()))
  const [ready, setReady] = createSignal(false)
  let root: HTMLDivElement | undefined
  let thumb: HTMLSpanElement | undefined

  const place = () => {
    if (!root || !thumb) return
    const on = root.querySelector<HTMLElement>('[data-slot="item"][aria-pressed="true"]')
    if (!on) {
      thumb.style.width = "0px"
      return
    }
    thumb.style.width = `${on.offsetWidth}px`
    thumb.style.transform = `translateX(${on.offsetLeft}px)`
  }

  onMount(() => {
    place()
    // The first placement is instant; later ones slide.
    requestAnimationFrame(() => setReady(true))
    if (typeof ResizeObserver === "undefined" || !root) return
    const obs = new ResizeObserver(place)
    obs.observe(root)
    onCleanup(() => obs.disconnect())
  })
  createEffect(on(selected, () => queueMicrotask(place), { defer: true }))

  const items = () =>
    root ? Array.from(root.querySelectorAll<HTMLButtonElement>('[data-slot="item"]:not(:disabled)')) : []

  const onKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const next =
      event.key === "ArrowRight" ? list[at + 1] : event.key === "ArrowLeft" ? list[at - 1] : event.key === "Home" ? list[0] : event.key === "End" ? list[list.length - 1] : undefined
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  const ctx: Ctx = {
    selected,
    disabled: () => !!local.disabled,
    select: (value) => {
      if (!controlled()) setInner(value)
      local.onChange?.(value)
    },
  }

  return (
    <SegmentedContext.Provider value={ctx}>
      <div
        {...rest}
        ref={(el) => {
          root = el
          const r = local.ref
          if (typeof r === "function") (r as (el: HTMLDivElement) => void)(el)
        }}
        role="group"
        data-component="vxs-segmented"
        data-disabled={local.disabled ? "" : undefined}
        data-ready={ready() ? "" : undefined}
        onKeyDown={onKeyDown}
      >
        <span ref={thumb} data-slot="thumb" aria-hidden="true" />
        {local.children}
      </div>
    </SegmentedContext.Provider>
  )
}

export type VxsSegmentedItemProps = Omit<ComponentProps<"button">, "type" | "value"> & {
  value: string
  /** Optional 14 px glyph. With no children the segment is icon-only and needs an aria-label. */
  icon?: IconName
}

export function VxsSegmentedItem(props: VxsSegmentedItemProps) {
  const ctx = useContext(SegmentedContext)
  if (!ctx) throw new Error("VxsSegmentedItem must be inside VxsSegmented")
  const [local, rest] = splitProps(props, ["value", "icon", "children", "onClick", "disabled"])
  const pressed = () => ctx.selected() === local.value
  return (
    <button
      {...rest}
      type="button"
      data-slot="item"
      data-icon-only={local.icon && !local.children ? "" : undefined}
      aria-pressed={pressed()}
      disabled={ctx.disabled() || local.disabled}
      onClick={(event) => {
        if (typeof local.onClick === "function") (local.onClick as (e: typeof event) => void)(event)
        if (!event.defaultPrevented) ctx.select(local.value)
      }}
    >
      <Show when={local.icon}>{(name) => <VxsIcon name={name()} size={14} />}</Show>
      {local.children}
    </button>
  )
}
