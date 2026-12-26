import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import {
  createContext,
  createMemo,
  createSignal,
  mergeProps,
  onCleanup,
  onMount,
  Show,
  splitProps,
  useContext,
  type Accessor,
  type ComponentProps,
  type JSX,
  type ParentProps,
} from "solid-js"
import { blockWhile, dismissWhile, leaveOnClose } from "./closing"
import { menuButton, noteMenuButton } from "./menu-button"
import { overDialog } from "./over-dialog"

/**
 * Signature menu recipe (BLEND 2.5 Menu, FRAME 3.10). Kobalte DropdownMenu underneath; every look
 * comes from recipes/menu.css, keyed by data-vxs so the base-layer focus ring on
 * [data-component^="vxs-"] never draws on a menu row (a highlighted row is a fill, not a ring).
 * Text comes in as props; nothing here is translated. Menus open upward-capable with a 6 px gutter.
 *
 * Keyboard: a surface is built when its portal renders it, never before, so Kobalte's focus scope finds its element.
 * Opening moves focus in, the arrow keys, Home and End move, ArrowRight and ArrowLeft open and close a submenu, and
 * Escape or a pick hands focus back to the trigger, unless what the pick opened has taken it by then. In a submenu
 * Escape and a pick close that submenu only (the More board's View menu) and its row takes the focus.
 *
 * A pick shuts the menu and does its work within the press itself, so the next letter belongs to what the row opened.
 * On its way out a menu takes no keys and no presses.
 */

/**
 * The 14 px mark of a checked row. The boards draw two: the More board's (stroke 2, the default) and the lighter one
 * of the Chat board's composer menus (stroke 1.75, `fine`).
 */
export type VxsMenuMark = "fine"

const Check = (props: { mark?: VxsMenuMark }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={props.mark === "fine" ? 1.75 : 2} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={props.mark === "fine" ? "M5.5 12.5l4 4 9-9" : "M5.5 12.5l4.2 4.2 8.8-9.4"} />
  </svg>
)

const ChevronRight = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9.5 6l6 6-6 6" />
  </svg>
)

export type VxsMenuRootProps = ComponentProps<typeof DropdownMenu>

/**
 * The menu a surface belongs to. `open`: a closed one stays on the page until its animation ends. `shut` closes every
 * level at once; Kobalte does it in a timer after the press, and a key can come before that. `blocks`: the page takes
 * no press while the menu is open.
 */
const OpenContext = createContext<{ open: Accessor<boolean>; blocks: Accessor<boolean>; shut(): void }>({
  open: () => true,
  blocks: () => false,
  shut: () => {},
})

/** Root: gutter 6 (BLEND 2.5), flips at the window edge. */
export function VxsMenu(props: VxsMenuRootProps) {
  const merged = mergeProps({ gutter: 6, flip: true }, props)
  const [own, setOwn] = createSignal(props.defaultOpen ?? false)
  const change = (next: boolean) => {
    setOwn(next)
    props.onOpenChange?.(next)
  }
  const open = () => props.open ?? own()
  // Kobalte is told, never asked: a surface it draws would otherwise be open to Kobalte a moment before it is to us.
  return (
    <OpenContext.Provider value={{ open, blocks: () => props.modal !== false, shut: () => open() && change(false) }}>
      <DropdownMenu {...merged} open={open()} onOpenChange={change} />
    </OpenContext.Provider>
  )
}

export const VxsMenuTrigger = DropdownMenu.Trigger

export type VxsMenuContentProps = Omit<ComponentProps<typeof DropdownMenu.Content>, "ref"> & {
  /** Width in px (the boards use 240, 248, 280). Omit to size to content. */
  width?: number
  /** The menu's own name, e.g. "View options". With it the menu is no longer named after its trigger. */
  label?: string
  /**
   * Render in a portal (default true). Turn off only inside the menu's own `DropdownMenu.Portal`: a surface that is
   * on the page before its menu opens takes no focus.
   */
  portal?: boolean
  /** The row the menu opens at. Without it that is the first one by key, and none by pointer. */
  start?: "checked"
}

/**
 * What drives a surface. Kobalte marks a hovered row and a keyboard-active row alike (data-highlighted), so the
 * surface carries data-nav: `pointer` (the row takes `--vxs-row-hover`), `key` (`--vxs-row-selected`) or `rest`,
 * where the focused row draws no fill: the boards show none on a submenu's row after a pick with the pointer.
 */
type Nav = "key" | "pointer" | "rest"

const NavContext = createContext<{ nav: Accessor<Nav>; set(next: Nav): void }>()

/** One per surface, made when the surface opens. `parent` is the surface a submenu hangs from. */
function useNav(open: Accessor<boolean>, parent?: { set(next: Nav): void }) {
  const [nav, set] = createSignal<Nav>("pointer")
  // True once the pointer has been on the surface. A row that takes the focus before that was reached by key: the
  // first row of a menu opened by key.
  let touched = false
  return {
    nav,
    set,
    // Keys are heard on the way down, so a row that acts on one already reads `key`. Keys in a submenu drive its
    // parent too: the row the focus goes back to draws the keyboard fill.
    listen: (el: HTMLElement) => {
      el.addEventListener(
        "keydown",
        (event) => {
          // A row keeps the focus for a moment after its menu shut. App shortcuts were heard on the window by now.
          if (!open()) {
            event.preventDefault()
            return event.stopImmediatePropagation()
          }
          set("key")
          parent?.set("key")
          // The Space that opened the menu, held down: the menu would look for a row that begins with spaces, and the
          // letter pressed next would find none.
          if (event.key !== " " || !event.repeat) return
          event.preventDefault()
          event.stopImmediatePropagation()
        },
        true,
      )
      // The row was picked as the finger left, and the menu is shut. The click that follows would be aimed anew, at what
      // lies under the row.
      el.addEventListener("touchend", (event) => {
        if (!open() && event.cancelable) event.preventDefault()
      })
    },
    focus: (event: FocusEvent) => {
      if (touched || event.target === event.currentTarget) return
      // A row reached by key stays that: Kobalte's own first focus can come after the key, and the focus given back to
      // the row then does not count as a key's.
      if (nav() === "key") return
      // A menu can put the focus on its checked row itself. Opened with the pointer it draws no fill there (the boards
      // show the check alone) until a key is pressed.
      set((event.target as Element).matches(":focus-visible") ? "key" : "rest")
    },
    pointer: () => {
      touched = true
      set("pointer")
    },
  }
}

const CHECKED = '[role="menuitemradio"][aria-checked="true"]:not([aria-disabled="true"])'

type SurfaceProps = Pick<VxsMenuContentProps, "width" | "label" | "style" | "onFocusIn" | "onPointerMove" | "onPointerDown">
type SurfaceEvent<E> = E & { currentTarget: HTMLDivElement; target: Element }

/** What a menu and a submenu surface share: the recipe hooks, the name, the width and what drives the rows. */
function surface(local: SurfaceProps, nav: ReturnType<typeof useNav>) {
  return {
    "data-vxs": "menu",
    "data-over-dialog": overDialog(),
    get "data-nav"() {
      return nav.nav()
    },
    get "aria-label"() {
      return local.label
    },
    // Kobalte names a menu after its trigger ("Mode: Manual"); an empty reference leaves the label as the name.
    get "aria-labelledby"() {
      return local.label ? "" : undefined
    },
    get style() {
      return { ...(typeof local.style === "object" ? local.style : {}), ...(local.width ? { width: `${local.width}px` } : {}) }
    },
    onFocusIn: (event: SurfaceEvent<FocusEvent>) => {
      noteMenuButton(event.currentTarget)
      nav.focus(event)
      if (typeof local.onFocusIn === "function") local.onFocusIn(event)
    },
    onPointerMove: (event: SurfaceEvent<PointerEvent>) => {
      nav.pointer()
      if (typeof local.onPointerMove === "function") local.onPointerMove(event)
    },
    onPointerDown: (event: SurfaceEvent<PointerEvent>) => {
      nav.pointer()
      if (typeof local.onPointerDown === "function") local.onPointerDown(event)
    },
  }
}

/** The press on a menu's button that is being handled: that is what opened the menu. */
const openingKey = () => {
  const event = globalThis.event
  return event instanceof KeyboardEvent && document.activeElement?.hasAttribute("aria-haspopup") ? event.key : undefined
}

/** The row a menu opened by `key` begins at, as Kobalte picks it in its timer. */
const rowFor = (surface: HTMLElement, key: string) =>
  [...surface.querySelectorAll('[role^="menuitem"]:not([aria-disabled="true"])')].at(key === "ArrowUp" ? -1 : 0)

/**
 * Gives a row of a surface that was just drawn the focus, and holds it there while Kobalte gives its own first focus,
 * in timers that are set by now: to the surface, or to the row it would begin at (`own`). A key pressed in the meantime
 * moves the focus, as the pointer does, and the row it moved to is held then.
 */
function holdRow(surface: HTMLElement, first: HTMLElement, own?: Element) {
  const held = { row: first, key: false }
  const done = new AbortController()
  const signal = done.signal
  surface.addEventListener("keydown", () => (held.key = true), { capture: true, signal })
  // Kobalte acts on a key in a listener on the document that is older than this one.
  document.addEventListener("keydown", () => (held.key = false), { signal })
  surface.addEventListener(
    "focusin",
    () => {
      const now = document.activeElement
      const moved = held.key || (now !== surface && now !== own)
      if (moved && now instanceof HTMLElement) return void (held.row = now)
      if (now !== held.row) held.row.focus({ preventScroll: true })
    },
    { signal },
  )
  if (document.activeElement !== first) first.focus({ preventScroll: true })
  setTimeout(() => done.abort())
}

export function VxsMenuContent(props: VxsMenuContentProps) {
  const [local, rest] = splitProps(props, ["width", "label", "portal", "start", "style", "children", "onFocusIn", "onPointerMove", "onPointerDown", "onCloseAutoFocus"])
  // The surface goes when its animation ends, and Kobalte then gives the focus to the trigger whoever has it by now: a
  // dialog, a field to rename in, a switch. Heard ahead of Kobalte, whose listener is added as the surface goes: given
  // back only afterwards, the focus would have been away for a moment, and a Space held down in it presses nothing.
  // That holds for one that lost it again too, as a switch does while it saves: it takes it back itself.
  const after = { taken: false }
  const close = (event: Event) => {
    local.onCloseAutoFocus?.(event)
    const at = document.activeElement
    if (!after.taken && (!(at instanceof HTMLElement) || at === document.body)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const drawn = () => {
    const root = useContext(OpenContext)
    const open = root.open
    const nav = useNav(open)
    let panel: HTMLElement | undefined
    const gone = new AbortController()
    onCleanup(() => gone.abort())
    after.taken = false
    // Kobalte gives its first focus in a timer after the surface is drawn, also when a row has the focus by then: Enter
    // would act on another row. This timer comes before Kobalte's. A menu opened by key takes the next key as well,
    // however soon it comes, so there the row has the focus within the press; a press of the mouse would take it back.
    onMount(() => {
      const key = openingKey()
      const take = () => {
        const surface = panel
        if (!surface?.isConnected || !open()) return
        const at = document.activeElement
        const own = key && rowFor(surface, key)
        const row =
          at !== surface && surface.contains(at) ? at : (local.start && surface.querySelector(CHECKED)) || own
        if (!(row instanceof HTMLElement)) return
        holdRow(surface, row, own || undefined)
        // How long the list may be in the window is known by the next frame.
        if (!local.start) return
        requestAnimationFrame(() => {
          const now = document.activeElement
          if (now !== surface && surface.contains(now)) now?.scrollIntoView({ block: "nearest" })
        })
      }
      if (key) queueMicrotask(take)
      setTimeout(take)
    })
    // Also from a submenu's row, which stands in a surface of its own. A menu a right click opened has no button.
    leaveOnClose(
      open,
      () => {
        const at = document.activeElement
        return at instanceof HTMLElement && at.closest('[role="menu"]') ? at : undefined
      },
      (row) => {
        const button = menuButton(row)
        return (
          button &&
          (() => {
            button.focus({ preventScroll: true })
            document.addEventListener("focusin", (event) => (after.taken ||= event.target !== button), {
              signal: gone.signal,
            })
          })
        )
      },
    )
    // Made here: in the element it would be made anew each time the menu opens or closes.
    const closing = mergeProps(rest, dismissWhile(open), blockWhile(open, root.blocks))
    return (
      <NavContext.Provider value={nav}>
        <DropdownMenu.Content
          {...closing}
          {...surface(local, nav)}
          // On its way out it takes no focus: the pointer leaving its row would bring it back here.
          inert={!open() || undefined}
          ref={(el: HTMLElement) => {
            panel = el
            nav.listen(el)
            el.addEventListener("focusScope.autoFocusOnUnmount", close)
          }}
        >
          {local.children}
        </DropdownMenu.Content>
      </NavContext.Provider>
    )
  }
  // A function, so the surface is created where it is rendered: inside the portal, once the menu is open. Opened again
  // before it was gone it is drawn anew: Kobalte gives a surface its first focus only when it is made.
  const body = () => {
    const open = useContext(OpenContext).open
    const times = createMemo<number>((count) => (open() ? count + 1 : count), 0)
    return (
      <Show when={times()} keyed>
        {(_) => drawn()}
      </Show>
    )
  }
  return (
    <Show when={local.portal !== false} fallback={body()}>
      <DropdownMenu.Portal>{body()}</DropdownMenu.Portal>
    </Show>
  )
}

type RowExtras = {
  /** 16 px glyph slot content (a VxsIcon at 14 px, say). */
  icon?: JSX.Element
  /** Right-hand meta in 11/14 `--vxs-text-2`, tabular (counts, "2 running"). */
  meta?: JSX.Element | string
  /** Key chip text, e.g. "⌘N" (FRAME 3.10: 18 tall, radius 4, 1 px hairline-strong). */
  shortcut?: string
  /** The route this row opens is the current one: row-selected fill, aria-current="page". */
  selected?: boolean
  /** Left padding 34 so a row lines up under rows that have a glyph. */
  inset?: boolean
  /** Danger label colour (`--vxs-diff-del`). */
  danger?: boolean
}

function RowBody(props: ParentProps<RowExtras & { value?: JSX.Element | string; chevron?: boolean; check?: JSX.Element }>) {
  return (
    <>
      <Show when={props.icon}>
        <span data-part="glyph" aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <span data-part="label">{props.children}</span>
      <Show when={props.meta}>
        <span data-part="meta">{props.meta}</span>
      </Show>
      <Show when={props.value}>
        <span data-part="value">{props.value}</span>
      </Show>
      <Show when={props.shortcut}>
        <span data-part="key">{props.shortcut}</span>
      </Show>
      <Show when={props.chevron}>
        <span data-part="chevron" aria-hidden="true">
          <ChevronRight />
        </span>
      </Show>
      {props.check}
    </>
  )
}

const trailing = (p: RowExtras & { value?: unknown; chevron?: boolean; check?: unknown }) =>
  p.meta || p.value || p.shortcut || p.chevron || p.check ? "" : undefined

export type VxsMenuItemProps = Omit<ComponentProps<typeof DropdownMenu.Item>, "children"> & RowExtras & ParentProps

export function VxsMenuItem(props: VxsMenuItemProps) {
  const [x, rest] = splitProps(props, ["icon", "meta", "shortcut", "selected", "inset", "danger", "children", "onSelect", "ref"])
  const menu = useContext(OpenContext)
  let row: HTMLElement | undefined
  // An open menu holds the focus, so what a row opens would ask for it in vain: the menu shuts first. The work is
  // queued before that: without an animation the menu is gone at once, and its `onCloseAutoFocus` comes after the row.
  const select = () => {
    if (rest.closeOnSelect === false) return x.onSelect?.()
    afterPress(() => x.onSelect?.(), () => row?.isConnected === true)
    menu.shut()
  }
  return (
    <DropdownMenu.Item
      {...rest}
      ref={(el: HTMLElement) => {
        row = el
        if (typeof x.ref === "function") x.ref(el)
      }}
      // `select` has shut the menu. Kobalte would do it once more in a timer, and shut one opened again by then.
      closeOnSelect={false}
      onSelect={select}
      data-vxs="menu-item"
      data-trailing={trailing(x)}
      data-inset={x.inset ? "" : undefined}
      data-selected={x.selected ? "" : undefined}
      data-danger={x.danger ? "" : undefined}
      aria-current={x.selected ? "page" : undefined}
    >
      <RowBody icon={x.icon} meta={x.meta} shortcut={x.shortcut}>
        {x.children}
      </RowBody>
    </DropdownMenu.Item>
  )
}

/**
 * Runs `act` as the last thing of the press that is being handled. No key can come in between, and whoever hears that
 * press later does not see what `act` opened: a press outside of it would close it again. A mouse ends with a click,
 * or with its release when the pressed row is no longer `there`.
 */
function afterPress(act: () => void, there: () => boolean) {
  const waiting = new AbortController()
  const run = (event?: Event) => {
    if (waiting.signal.aborted) return
    waiting.abort()
    // Its character goes to whoever has the focus by then: Enter would press there, and a space would be written.
    if (event?.type === "keydown") event.preventDefault()
    act()
  }
  for (const name of ["keydown", "click"]) window.addEventListener(name, run, { signal: waiting.signal })
  window.addEventListener("mouseup", () => there() || run(), { signal: waiting.signal })
  // A finger's click comes much later, and none comes when the press began on another element.
  setTimeout(run)
}

/** The check slot at the end of a radio or checkbox row: 14 px, `--vxs-accent-text`, drawn while the row is checked. */
export function VxsMenuCheck(props: { mark?: VxsMenuMark }) {
  return (
    <span data-part="check" aria-hidden="true">
      <DropdownMenu.ItemIndicator>
        <Check mark={props.mark} />
      </DropdownMenu.ItemIndicator>
    </span>
  )
}

export type VxsMenuCheckboxItemProps = Omit<ComponentProps<typeof DropdownMenu.CheckboxItem>, "children"> &
  Pick<RowExtras, "icon" | "meta" | "inset"> & { mark?: VxsMenuMark } & ParentProps

/** A checkbox row: the 14 px check sits at the end in `--vxs-accent-text` while checked. The menu stays open. */
export function VxsMenuCheckboxItem(props: VxsMenuCheckboxItemProps) {
  const [x, rest] = splitProps(props, ["icon", "meta", "inset", "mark", "children"])
  return (
    <DropdownMenu.CheckboxItem {...rest} data-vxs="menu-item" data-trailing="" data-inset={x.inset ? "" : undefined}>
      <RowBody icon={x.icon} meta={x.meta} check={<VxsMenuCheck mark={x.mark} />}>
        {x.children}
      </RowBody>
    </DropdownMenu.CheckboxItem>
  )
}

export const VxsMenuRadioGroup = DropdownMenu.RadioGroup

export type VxsMenuRadioItemProps = ComponentProps<typeof DropdownMenu.RadioItem> &
  Pick<RowExtras, "icon" | "meta" | "inset"> & { mark?: VxsMenuMark }

/**
 * A radio row: label, then the check slot at the end. `inset` gives the 34 px left padding of "All hosts".
 * A pick closes the menu that holds the row, as every pick on the boards does: the whole menu at the top level, only
 * the submenu inside one (the parent stays open and its row takes focus). `closeOnSelect={false}` keeps it open.
 */
export function VxsMenuRadioItem(props: VxsMenuRadioItemProps) {
  const [x, rest] = splitProps(props, ["icon", "meta", "inset", "mark", "children", "closeOnSelect", "onSelect"])
  const sub = useContext(SubContext)
  const nav = useContext(NavContext)
  const menu = useContext(OpenContext)
  return (
    <DropdownMenu.RadioItem
      {...rest}
      // As in VxsMenuItem: the menu is shut here, not in Kobalte's timer.
      closeOnSelect={false}
      onSelect={() => {
        if (x.closeOnSelect ?? !sub) menu.shut()
        x.onSelect?.()
        if (x.closeOnSelect !== false) sub?.close(nav?.nav() === "key")
      }}
      data-vxs="menu-item"
      data-trailing=""
      data-inset={x.inset ? "" : undefined}
    >
      <RowBody icon={x.icon} meta={x.meta} check={<VxsMenuCheck mark={x.mark} />}>
        {x.children as JSX.Element}
      </RowBody>
    </DropdownMenu.RadioItem>
  )
}

export type VxsMenuSubProps = ComponentProps<typeof DropdownMenu.Sub> & {
  /** The places to try when it does not fit beside its row; Kobalte's type leaves it out. */
  flip?: string
}

/** What the parts of a submenu need from it: a way to close just that submenu, and where its row is. */
const SubContext = createContext<{ close(keys: boolean): void; setTrigger(el: HTMLElement): void }>()

/**
 * Submenu root. The sub trigger's right edge sits 5 px inside the parent's outer edge, and the boards
 * overlap the parent by 4, so the gutter is +1; shift -5 lines the first sub row up with the trigger row.
 */
export function VxsMenuSub(props: VxsMenuSubProps) {
  const merged = mergeProps({ gutter: 1, shift: -5 }, props)
  const parent = useContext(NavContext)
  const outer = useContext(OpenContext)
  const [own, setOwn] = createSignal(props.defaultOpen ?? false)
  const open = () => props.open ?? own()
  let trigger: HTMLElement | undefined
  const change = (next: boolean) => {
    setOwn(next)
    props.onOpenChange?.(next)
  }
  const shut = () => {
    outer.shut()
    if (open()) change(false)
  }
  // Closes this submenu only and gives its row the focus. After a pick with the pointer the row draws no fill: the
  // pointer is where the submenu was, not on the row.
  const close = (keys: boolean) => {
    change(false)
    trigger?.focus({ preventScroll: true })
    parent?.set(keys ? "key" : "rest")
  }
  return (
    <SubContext.Provider
      value={{
        close,
        setTrigger: (el) => {
          trigger = el
          // Escape on the row of an open submenu (opened by hover, the focus is still on the row) closes the submenu
          // only. Heard on the row itself, before Kobalte's listener on the document closes every level.
          el.addEventListener("keydown", (event) => {
            if (event.key !== "Escape" || !open()) return
            event.stopPropagation()
            event.preventDefault()
            close(true)
          })
        },
      }}
    >
      <OpenContext.Provider value={{ open: () => outer.open() && open(), blocks: outer.blocks, shut }}>
        <DropdownMenu.Sub {...merged} open={open()} onOpenChange={change} />
      </OpenContext.Provider>
    </SubContext.Provider>
  )
}

export type VxsMenuSubTriggerProps = Omit<ComponentProps<typeof DropdownMenu.SubTrigger>, "children"> &
  Pick<RowExtras, "icon" | "inset"> & {
    /** Current value shown before the chevron, 12/16 `--vxs-text-2` ("Project"). */
    value?: JSX.Element | string
  } & ParentProps

/** A submenu row: label (flex 1), optional value, then a 12 px chevron. Expanded rows use the selected fill. */
export function VxsMenuSubTrigger(props: VxsMenuSubTriggerProps) {
  const [x, rest] = splitProps(props, ["icon", "inset", "value", "children", "ref"])
  const sub = useContext(SubContext)
  return (
    <DropdownMenu.SubTrigger
      {...rest}
      ref={(el: HTMLElement) => {
        sub?.setTrigger(el)
        if (typeof x.ref === "function") x.ref(el)
      }}
      data-vxs="menu-item"
      data-trailing=""
      data-inset={x.inset ? "" : undefined}
    >
      <RowBody icon={x.icon} value={x.value} chevron>
        {x.children}
      </RowBody>
    </DropdownMenu.SubTrigger>
  )
}

export type VxsMenuSubContentProps = VxsMenuContentProps

/** Submenu surface: same recipe, 4 px under the parent's edge (the boards overlap 4 px), z above the parent. */
export function VxsMenuSubContent(props: VxsMenuSubContentProps) {
  const [local, rest] = splitProps(props, ["width", "label", "portal", "style", "children", "onFocusIn", "onPointerMove", "onPointerDown"])
  const sub = useContext(SubContext)
  const parent = useContext(NavContext)
  const open = useContext(OpenContext).open
  const body = () => {
    const nav = useNav(open, parent)
    return (
      <NavContext.Provider value={nav}>
        <DropdownMenu.SubContent
          {...rest}
          {...surface(local, nav)}
          data-sub=""
          inert={!open() || undefined}
          ref={(el: HTMLElement) => {
            nav.listen(el)
            // Escape closes this submenu only and its row takes the focus, as on the More board. Kobalte closes
            // every level from its listener on the document, so the key is taken here, on the way down.
            el.addEventListener(
              "keydown",
              (event) => {
                if (!sub || event.key !== "Escape") return
                if (!(event.target instanceof Element) || event.target.closest('[data-vxs="menu"]') !== el) return
                event.stopPropagation()
                event.preventDefault()
                sub.close(true)
              },
              true,
            )
          }}
        >
          {local.children}
        </DropdownMenu.SubContent>
      </NavContext.Provider>
    )
  }
  return (
    <Show when={local.portal !== false} fallback={body()}>
      <DropdownMenu.Portal>{body()}</DropdownMenu.Portal>
    </Show>
  )
}

/** 1 px `--vxs-hairline`, margin 4 6. */
export function VxsMenuSeparator(props: Omit<ComponentProps<typeof DropdownMenu.Separator>, "children">) {
  return <DropdownMenu.Separator {...props} data-vxs="menu-separator" />
}

/** Group heading: a 24 px block over the rows, 11/14 weight 500 `--vxs-text-3`, padding 6 10 4. */
export function VxsMenuHeading(props: ParentProps<Omit<ComponentProps<typeof DropdownMenu.GroupLabel>, "children">>) {
  const [x, rest] = splitProps(props, ["children"])
  return (
    <DropdownMenu.GroupLabel {...rest} data-vxs="menu-heading">
      {x.children}
    </DropdownMenu.GroupLabel>
  )
}

export const VxsMenuGroup = DropdownMenu.Group

/** A static 28 px row with a 16 px glyph slot, for legends inside a menu surface (not a menu item). */
export function VxsMenuInfoRow(props: ParentProps<{ icon?: JSX.Element }>) {
  return (
    <div data-vxs="menu-info">
      <span data-part="glyph" aria-hidden="true">
        {props.icon}
      </span>
      <span data-part="label">{props.children}</span>
    </div>
  )
}
