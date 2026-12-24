// The parts every Settings page is built from (Settings-General and Settings-More boards): the page with its title,
// a section, a row with a control, the three controls the rows use, a card with rows, and a note. Looks are in
// settings.css. Text comes in translated; a section's title is a copy key, because Search opens a page at it.
//
//   export function GeneralPage() {
//     const ctx = useFrameContext()
//     return (
//       <SettingsPage title={ctx.t("vxs.settings.general.title")} subtitle={ctx.t("vxs.settings.general.subtitle")}>
//         <SettingsSection title="vxs.settings.general.crash" description={ctx.t("vxs.settings.general.crash.text")}>
//           <SettingsRow title={ctx.t("...")} description={ctx.t("...")}>
//             {(row) => <SettingsSwitch {...row} checked={on()} onChange={setOn} />}
//           </SettingsRow>
//         </SettingsSection>
//       </SettingsPage>
//     )
//   }
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsCard } from "@vectordevai/ui/signature/recipes/card"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
  type ComponentProps,
  type JSX,
  type ParentProps,
} from "solid-js"
import { useLanguage } from "@/context/language"
import type { VxsKey } from "../i18n"
import { SettingsServerNote } from "./server-note"

type IconName = ComponentProps<typeof VxsIcon>["name"]

/** A page: the title block and its sections in the 720 px column. The frame owns the scroller around it. */
export function SettingsPage(
  props: ParentProps<{
    title: JSX.Element
    subtitle?: JSX.Element
    /** The small line over the title ("Vector Codium" on Remote). */
    eyebrow?: JSX.Element
  }>,
) {
  return (
    <div data-vxs-settings="page">
      <div data-part="column">
        <Show when={props.eyebrow}>{(eyebrow) => <div data-part="eyebrow">{eyebrow()}</div>}</Show>
        <h1 data-part="title">{props.title}</h1>
        <Show when={props.subtitle}>{(subtitle) => <p data-part="subtitle">{subtitle()}</p>}</Show>
        <SettingsServerNote />
        <div data-part="sections">{props.children}</div>
      </div>
    </div>
  )
}

export type SettingsSectionProps = ParentProps<{
  /** The heading's copy key. The same key goes in the page's `search` list, so Search can open the page here. */
  title?: VxsKey
  /** The section's name when the board draws no heading (Hands' first switch). */
  label?: string
  description?: JSX.Element
  /** Buttons at the right end of the heading (24 px, ghost). */
  actions?: JSX.Element
  /**
   * `rows` (default) draws the hairline the rows hang from. `plain` draws nothing around the content: for cards and
   * notes.
   */
  body?: "rows" | "plain"
}>

export function SettingsSection(props: SettingsSectionProps) {
  const language = useLanguage()
  const id = createUniqueId()
  // Read once: every read of a JSX prop builds it again.
  const description = createMemo(() => props.description)
  const actions = createMemo(() => props.actions)
  const head = () => !!(props.title || description() || actions())
  return (
    <section
      data-vxs-settings="section"
      data-section={props.title}
      data-untitled={head() ? undefined : ""}
      aria-labelledby={props.title ? id : undefined}
      aria-label={props.title ? undefined : props.label}
    >
      <Show when={head()}>
        <div data-part="head">
          <div data-part="text">
            <Show when={props.title}>
              {(title) => (
                <h2 id={id} data-part="title" tabIndex={-1}>
                  {language.t(title())}
                </h2>
              )}
            </Show>
            <Show when={description()}>
              <p data-part="description">{description()}</p>
            </Show>
          </div>
          <Show when={actions()}>
            <div data-part="actions">{actions()}</div>
          </Show>
        </div>
      </Show>
      <div data-part="body" data-body={props.body ?? "rows"}>
        {props.children}
      </div>
    </section>
  )
}

/** What a row hands its control: the ids of its title and description. Spread it on one of the controls below. */
export type SettingsRowLabel = { "aria-labelledby": string; "aria-describedby": string | undefined }

/** A control's name: its row's label, or words of its own when the board gives it some ("Show coder-large"). */
export type SettingsControlName =
  | SettingsRowLabel
  | { "aria-label": string; "aria-labelledby"?: undefined; "aria-describedby"?: string }

type RowContent = {
  /** What tests find the row by (`data-vxs-setting`), for example "general.follow-up". */
  name?: string
  title: JSX.Element
  description?: JSX.Element
  /** The control, or a function that takes the row's label and returns the control. */
  children?: JSX.Element | ((label: SettingsRowLabel) => JSX.Element)
}

/** A row's text with its ids, and its control. Each prop is read once: every read of a JSX prop builds it again. */
function useRow(props: RowContent) {
  const id = createUniqueId()
  const description = createMemo(() => props.description)
  const label: SettingsRowLabel = {
    "aria-labelledby": `${id}-title`,
    get "aria-describedby"() {
      return description() ? `${id}-text` : undefined
    },
  }
  const control = createMemo(() => {
    const content = props.children
    // Read in a part of its own, not here: a menu's own markup is a function too, and it changes as the menu opens. Read
    // here, that change would build the control again, and the open menu would go with the old one.
    return typeof content === "function" ? <>{content(label)}</> : content
  })
  const text = () => (
    <div data-part="text">
      <div id={`${id}-title`} data-part="title">
        {props.title}
      </div>
      <Show when={description()}>
        <div id={`${id}-text`} data-part="description">
          {description()}
        </div>
      </Show>
    </div>
  )
  return { text, control }
}

/** A row: title and description at the left, its control at the right. At least 56 px tall, a hairline under it. */
export function SettingsRow(props: RowContent) {
  const row = useRow(props)
  return (
    <div data-vxs-settings="row" data-vxs-setting={props.name ?? ""}>
      {row.text()}
      <div data-part="control">{row.control()}</div>
    </div>
  )
}

/** The switch of a row. */
export function SettingsSwitch(
  props: SettingsControlName & { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean },
) {
  return (
    <span data-vxs-settings="switch">
      <VxsSwitch
        checked={props.checked}
        onChange={props.onChange}
        disabled={props.disabled}
        ariaLabel={"aria-label" in props ? props["aria-label"] : undefined}
        aria-labelledby={props["aria-labelledby"]}
        aria-describedby={props["aria-describedby"]}
      />
    </span>
  )
}

export type SettingsOption<T extends string> = {
  value: T
  label: string
  /** Quiet text at the right end of the menu row. */
  note?: string
  /** Draw the note in the code font (a path). */
  mono?: boolean
}

/** The value button of a row, with its menu. The value is right aligned, at least 140 px wide. */
export function SettingsSelect<T extends string>(
  props: SettingsControlName & {
    value: T
    options: readonly SettingsOption<T>[]
    onChange: (value: T) => void
    disabled?: boolean
    /**
     * A save runs: the menu does not open. The button is not disabled, which would drop the focus it has, or gets back
     * from the menu that is still closing.
     */
    busy?: boolean
    /** The menu's least width; the boards use 160 to 260. */
    menuWidth?: number
    /** Shown when no option has the value. */
    placeholder?: string
  },
) {
  const id = createUniqueId()
  const name = () => ("aria-label" in props ? props["aria-label"] : undefined)
  const value = () =>
    props.options.find((option) => option.value === props.value)?.label ?? props.placeholder ?? props.value
  const [open, setOpen] = createSignal(false)
  return (
    <VxsMenu placement="bottom-end" open={open()} onOpenChange={(next: boolean) => setOpen(next && !props.busy)}>
      <VxsMenuTrigger
        type="button"
        data-vxs-settings="select"
        disabled={props.disabled}
        aria-disabled={props.busy || undefined}
        aria-label={name() ? `${name()}, ${value()}` : undefined}
        aria-labelledby={name() ? undefined : `${props["aria-labelledby"]} ${id}`}
        aria-describedby={props["aria-describedby"]}
      >
        <span id={id} data-part="value">
          {value()}
        </span>
        <span data-part="chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </VxsMenuTrigger>
      <VxsMenuContent
        data-vxs-settings="select-menu"
        aria-label={name()}
        aria-labelledby={props["aria-labelledby"]}
        style={{ "min-width": `${props.menuWidth ?? 220}px` }}
      >
        <StartAtChecked />
        <VxsMenuRadioGroup
          value={props.value}
          onChange={(value: string) => {
            const option = props.options.find((item) => item.value === value)
            if (option && option.value !== props.value) props.onChange(option.value)
          }}
        >
          {/* Keyed by the value: options read again while the menu is open would draw every row anew and drop the focus. */}
          <For each={props.options.map((option) => option.value)}>
            {(value) => (
              <Show when={props.options.find((option) => option.value === value)}>
                {(option) => (
                  <VxsMenuRadioItem
                    value={value}
                    mark="fine"
                    meta={
                      option().note ? (
                        <span data-mono={option().mono ? "" : undefined}>{option().note}</span>
                      ) : undefined
                    }
                  >
                    {option().label}
                  </VxsMenuRadioItem>
                )}
              </Show>
            )}
          </For>
        </VxsMenuRadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/**
 * In a menu: it opens at the checked row, with the focus on it, so the arrow keys go on from there. The focus does not
 * wait for a frame, and a key that came first is left what it did: a quick press must never be taken back.
 */
function StartAtChecked() {
  let mark: HTMLSpanElement | undefined
  onMount(() => {
    const wait = { timer: 0, frame: 0 }
    const keys = new AbortController()
    const pressed = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) keys.abort()
    }
    // From the start: a key can come between any two of the timeouts below.
    document.addEventListener("keydown", pressed, { capture: true, signal: keys.signal })
    // The menu gives the focus to itself or its first row in a timeout, and is measured before the next frame.
    wait.timer = window.setTimeout(() => {
      const menu = mark?.closest<HTMLElement>('[role="menu"]')
      wait.timer = window.setTimeout(() => {
        if (keys.signal.aborted) return
        menu?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
      })
      wait.frame = requestAnimationFrame(() => {
        if (keys.signal.aborted) return
        menu?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" })
      })
    })
    onCleanup(() => {
      keys.abort()
      clearTimeout(wait.timer)
      cancelAnimationFrame(wait.frame)
    })
  })
  return <span ref={mark} hidden />
}

/** Two to four choices side by side. */
export function SettingsSegmented<T extends string>(props: {
  /** The group's name; pass the row's title. */
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <span data-vxs-settings="segmented">
      <VxsSegmented
        aria-label={props.label}
        value={props.value}
        disabled={props.disabled}
        onChange={(value) => {
          const option = props.options.find((item) => item.value === value)
          if (option && option.value !== props.value) props.onChange(option.value)
        }}
      >
        <For each={props.options}>
          {(option) => <VxsSegmentedItem value={option.value}>{option.label}</VxsSegmentedItem>}
        </For>
      </VxsSegmented>
    </span>
  )
}

/** The outlined card: a list of SettingsCardRow, or `pad` for free content with the card's own padding. */
export function SettingsCard(props: ParentProps<{ label?: string; pad?: boolean }>) {
  return (
    <VxsCard
      data-vxs-settings="card"
      data-pad={props.pad ? "" : undefined}
      role={props.pad ? (props.label ? "group" : undefined) : "list"}
      aria-label={props.label}
    >
      {props.children}
    </VxsCard>
  )
}

/** A line of a card: glyph, title over a quieter line, and its controls. */
export function SettingsCardRow(
  props: RowContent & {
    /** A Signature icon, or the board's own shape. */
    glyph?: IconName | JSX.Element
    /** The least height: 48 (default), 52 for servers, 44 or 40 for one line. */
    height?: 40 | 44 | 48 | 52
  },
) {
  const row = useRow(props)
  return (
    <div
      data-vxs-settings="card-row"
      data-vxs-setting={props.name ?? ""}
      data-height={props.height ?? 48}
      role="listitem"
    >
      <Show when={props.glyph}>
        {(glyph) => {
          const name = () => glyph() as unknown
          return (
            <span data-part="glyph" aria-hidden="true">
              <Show when={typeof name() === "string"} fallback={glyph() as JSX.Element}>
                <VxsIcon name={name() as IconName} size={16} />
              </Show>
            </span>
          )
        }}
      </Show>
      {row.text()}
      {row.control()}
    </div>
  )
}

/**
 * A note. `text` is the quiet line under a list, `box` the outlined one with an optional button, and `danger` the
 * question before something is removed, with its buttons in `actions`.
 */
export function SettingsNote(
  props: ParentProps<{
    kind?: "text" | "box" | "danger"
    actions?: JSX.Element
    /** Names a `danger` note's group ("Confirm restore"). */
    label?: string
    /** Read the note out when it appears. */
    live?: boolean
  }>,
) {
  const kind = () => props.kind ?? "text"
  // A question opens under the button that asks it, often below the fold, and goes when it is answered: it comes into
  // view, and the keyboard goes back to that button.
  const question = (note: HTMLElement) => {
    if (kind() !== "danger") return
    const opener = document.activeElement
    onMount(() => note.scrollIntoView({ block: "nearest" }))
    onCleanup(() => {
      if (note.contains(document.activeElement) && opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    })
  }
  return (
    <div
      ref={question}
      data-vxs-settings="note"
      data-kind={kind()}
      role={props.live ? "status" : kind() === "danger" ? "group" : kind() === "box" ? "note" : undefined}
      aria-label={props.label}
    >
      <p data-part="text">{props.children}</p>
      <Show when={props.actions}>{(actions) => <div data-part="actions">{actions()}</div>}</Show>
    </div>
  )
}

/** The small status pill beside a control: "Ready", "Needs setup", "Off". */
export function SettingsStatus(props: ParentProps<{ tone: "ready" | "needs" | "off" }>) {
  return (
    <span data-vxs-settings="status" data-tone={props.tone} role="status">
      <span data-part="mark" aria-hidden="true" />
      <span>{props.children}</span>
    </span>
  )
}
