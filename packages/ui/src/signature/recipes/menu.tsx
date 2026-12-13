import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import {
  createContext,
  createSignal,
  mergeProps,
  Show,
  splitProps,
  useContext,
  type ComponentProps,
  type JSX,
  type ParentProps,
} from "solid-js"

/**
 * Signature menu recipe (BLEND 2.5 Menu, FRAME 3.10). Kobalte DropdownMenu underneath; every look
 * comes from recipes/menu.css, keyed by data-vxs so the base-layer focus ring on
 * [data-component^="vxs-"] never draws on a menu row (a highlighted row is a fill, not a ring).
 * Text comes in as props; nothing here is translated. Menus open upward-capable with a 6 px gutter.
 *
 * Keyboard: a surface is built when its portal renders it, never before, so Kobalte's focus scope finds its element.
 * Opening moves focus in, the arrow keys, Home and End move, ArrowRight and ArrowLeft open and close a submenu, and
 * Escape or a pick hands focus back to the trigger.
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

/** Root: gutter 6 (BLEND 2.5), flips at the window edge. */
export function VxsMenu(props: VxsMenuRootProps) {
  const merged = mergeProps({ gutter: 6, flip: true }, props)
  return <DropdownMenu {...merged} />
}

export const VxsMenuTrigger = DropdownMenu.Trigger

export type VxsMenuContentProps = Omit<ComponentProps<typeof DropdownMenu.Content>, "ref"> & {
  /** Width in px (the boards use 240, 248, 280). Omit to size to content. */
  width?: number
  /** The menu's own name, e.g. "View options". With it the menu is no longer named after its trigger. */
  label?: string
  /** Render in a portal (default true). Turn off only when the caller mounts the surface itself. */
  portal?: boolean
}

/**
 * Tells a keyboard-active row (fill `--vxs-row-selected`) from a hovered one (`--vxs-row-hover`):
 * Kobalte marks both data-highlighted, so the content carries data-nav while keys drive it.
 */
function useNav() {
  const [nav, setNav] = createSignal<"key" | "pointer">("pointer")
  return {
    nav,
    onKeyDown: () => setNav("key"),
    onPointerMove: () => setNav("pointer"),
  }
}

export function VxsMenuContent(props: VxsMenuContentProps) {
  const [local, rest] = splitProps(props, ["width", "label", "portal", "style", "children", "onKeyDown", "onPointerMove"])
  const nav = useNav()
  // A function, so the surface is created where it is rendered: inside the portal, once the menu is open.
  const body = () => (
    <DropdownMenu.Content
      {...rest}
      data-vxs="menu"
      data-nav={nav.nav()}
      aria-label={local.label}
      // Kobalte names a menu after its trigger ("Mode: Manual"); an empty reference leaves the label as the name.
      aria-labelledby={local.label ? "" : undefined}
      style={{ ...(typeof local.style === "object" ? local.style : {}), ...(local.width ? { width: `${local.width}px` } : {}) }}
      onKeyDown={(e: KeyboardEvent & { currentTarget: HTMLDivElement; target: Element }) => {
        nav.onKeyDown()
        if (typeof local.onKeyDown === "function") local.onKeyDown(e)
      }}
      onPointerMove={(e: PointerEvent & { currentTarget: HTMLDivElement; target: Element }) => {
        nav.onPointerMove()
        if (typeof local.onPointerMove === "function") local.onPointerMove(e)
      }}
    >
      {local.children}
    </DropdownMenu.Content>
  )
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
  const [x, rest] = splitProps(props, ["icon", "meta", "shortcut", "selected", "inset", "danger", "children"])
  return (
    <DropdownMenu.Item
      {...rest}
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
  return (
    <DropdownMenu.RadioItem
      {...rest}
      closeOnSelect={x.closeOnSelect ?? !sub}
      onSelect={() => {
        x.onSelect?.()
        if (x.closeOnSelect !== false) sub?.close()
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

export type VxsMenuSubProps = ComponentProps<typeof DropdownMenu.Sub>

/** What a row inside a submenu needs from it: a way to close just that submenu and give its row the focus back. */
const SubContext = createContext<{ close(): void; setTrigger(el: HTMLElement): void }>()

/**
 * Submenu root. The sub trigger's right edge sits 5 px inside the parent's outer edge, and the boards
 * overlap the parent by 4, so the gutter is +1; shift -5 lines the first sub row up with the trigger row.
 */
export function VxsMenuSub(props: VxsMenuSubProps) {
  const merged = mergeProps({ gutter: 1, shift: -5 }, props)
  const [open, setOpen] = createSignal(props.defaultOpen ?? false)
  let trigger: HTMLElement | undefined
  const change = (next: boolean) => {
    setOpen(next)
    props.onOpenChange?.(next)
  }
  return (
    <SubContext.Provider
      value={{
        close: () => {
          change(false)
          trigger?.focus({ preventScroll: true })
        },
        setTrigger: (el) => (trigger = el),
      }}
    >
      <DropdownMenu.Sub {...merged} open={props.open ?? open()} onOpenChange={change} />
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
  const [local, rest] = splitProps(props, ["width", "label", "portal", "style", "children", "onKeyDown", "onPointerMove"])
  const nav = useNav()
  const body = () => (
    <DropdownMenu.SubContent
      {...rest}
      data-vxs="menu"
      data-sub=""
      data-nav={nav.nav()}
      aria-label={local.label}
      aria-labelledby={local.label ? "" : undefined}
      style={{ ...(typeof local.style === "object" ? local.style : {}), ...(local.width ? { width: `${local.width}px` } : {}) }}
      onKeyDown={(e: KeyboardEvent & { currentTarget: HTMLDivElement; target: Element }) => {
        nav.onKeyDown()
        if (typeof local.onKeyDown === "function") local.onKeyDown(e)
      }}
      onPointerMove={(e: PointerEvent & { currentTarget: HTMLDivElement; target: Element }) => {
        nav.onPointerMove()
        if (typeof local.onPointerMove === "function") local.onPointerMove(e)
      }}
    >
      {local.children}
    </DropdownMenu.SubContent>
  )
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
