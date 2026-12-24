// The pieces the first run's dialogs are built from (Onboarding 366-758): the panel, its two headers, a labelled field,
// a list to choose one row from, and the "waiting" line. They are opened with dialog.show, which brings the scrim, the
// focus trap and Escape.
import { Dialog } from "@kobalte/core/dialog"
import {
  createEffect,
  createUniqueId,
  For,
  on,
  Show,
  splitProps,
  type ComponentProps,
  type JSX,
  type ParentProps,
} from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { safeExternalUrl } from "@/utils/external-url"
import { LiveOrbit } from "../../header/live-popover"
import { BackGlyph, CloseGlyph, KeyGlyph, PickedGlyph } from "./glyphs"

export function Panel(props: ParentProps<{ name: string; width?: number }>) {
  const panel = { current: undefined as HTMLElement | undefined }
  // A step can take the button with it that led to it. One that asks for no focus itself (focusSoon) leaves it here.
  createEffect(
    on(
      () => props.name,
      () =>
        setTimeout(() => {
          if (document.activeElement === document.body) panel.current?.focus()
        }),
      { defer: true },
    ),
  )
  return (
    <Dialog.Content
      ref={(element) => (panel.current = element)}
      data-vxs="dialog"
      data-onboarding={props.name}
      style={{ width: `${props.width ?? 560}px` }}
      onOpenAutoFocus={(event: Event) => {
        const first = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[autofocus]")
        if (!first) return
        event.preventDefault()
        first.focus()
      }}
    >
      {props.children}
    </Dialog.Content>
  )
}

/** The header of a step inside Connect a model: Back and Close over the provider's mark and the title. */
export function StepHeader(props: { title: JSX.Element; mark?: JSX.Element; onBack: () => void }) {
  const language = useLanguage()
  return (
    <>
      <div data-slot="step-bar">
        <button
          type="button"
          data-vxs="dialog-close"
          aria-label={language.t("common.goBack")}
          title={language.t("vxs.onboarding.back")}
          onClick={() => props.onBack()}
        >
          <BackGlyph />
        </button>
        <Dialog.CloseButton
          data-vxs="dialog-close"
          aria-label={language.t("common.close")}
          title={language.t("common.close")}
        >
          <CloseGlyph />
        </Dialog.CloseButton>
      </div>
      <div data-slot="step-title">
        <Mark>{props.mark ?? <KeyGlyph />}</Mark>
        <Dialog.Title>{props.title}</Dialog.Title>
      </div>
    </>
  )
}

export const Mark = (props: ParentProps) => (
  <span data-slot="mark" aria-hidden="true">
    {props.children}
  </span>
)

export function Field(
  props: Omit<ComponentProps<"input">, "onInput"> & {
    label: string
    /** The label is read out, not drawn: the placeholder says the same. */
    quiet?: boolean
    error?: string
    help?: string
    /** Beside the input. */
    after?: JSX.Element
    onValue?: (value: string) => void
  },
) {
  const [local, rest] = splitProps(props, ["label", "quiet", "error", "help", "after", "onValue"])
  const id = createUniqueId()
  const described = () => [local.error && `${id}-error`, local.help && `${id}-help`].filter(Boolean).join(" ")
  return (
    <div data-slot="field">
      <label for={id} data-quiet={local.quiet ? "" : undefined}>
        {local.label}
      </label>
      <div data-slot="field-row">
        <input
          type="text"
          autocomplete="off"
          spellcheck={false}
          {...rest}
          id={id}
          aria-invalid={local.error ? true : undefined}
          aria-describedby={described() || undefined}
          onInput={(event) => local.onValue?.(event.currentTarget.value)}
        />
        {local.after}
      </div>
      <Show when={local.error}>
        <p id={`${id}-error`} role="alert" data-slot="error">
          {local.error}
        </p>
      </Show>
      <Show when={local.help}>
        <p id={`${id}-help`} data-slot="help">
          {local.help}
        </p>
      </Show>
    </div>
  )
}

/** Rows of which one is chosen. One stop for Tab; the arrow keys choose, Home and End go to the ends. */
export function Choices<T>(props: {
  label: string
  items: readonly T[]
  key: (item: T) => string
  name: (item: T) => string
  chosen: string | undefined
  onChoose: (item: T) => void
  onOpen?: (item: T) => void
  children: (item: T) => JSX.Element
}) {
  const place = () => props.items.findIndex((item) => props.key(item) === props.chosen)
  const move = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const last = props.items.length - 1
    // Without a choice yet the first row has the keyboard, so the arrows start from it.
    const at = Math.max(place(), 0)
    const next = {
      ArrowDown: at >= last ? 0 : at + 1,
      ArrowUp: at <= 0 ? last : at - 1,
      Home: 0,
      End: last,
    }[event.key]
    const item = next === undefined ? undefined : props.items[next]
    if (next === undefined || !item) return
    event.preventDefault()
    props.onChoose(item)
    const row = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]
    row?.focus()
    row?.scrollIntoView({ block: "nearest" })
  }
  return (
    <div role="radiogroup" aria-label={props.label} data-slot="choices" onKeyDown={move}>
      <For each={props.items}>
        {(item, index) => (
          <button
            type="button"
            role="radio"
            data-slot="choice"
            aria-checked={props.key(item) === props.chosen}
            aria-label={props.name(item)}
            tabIndex={index() === Math.max(place(), 0) ? 0 : -1}
            onClick={() => props.onChoose(item)}
            onDblClick={() => props.onOpen?.(item)}
          >
            {props.children(item)}
            <span data-slot="picked" aria-hidden="true">
              <PickedGlyph />
            </span>
          </button>
        )}
      </For>
    </div>
  )
}

export const Waiting = (props: ParentProps) => (
  <div role="status" data-slot="waiting">
    <span aria-hidden="true">
      <LiveOrbit size={12} spin />
    </span>
    {props.children}
  </div>
)

/** A link in a sentence; it opens in the person's own browser. */
export function TextLink(props: ParentProps<{ href: string }>) {
  const platform = usePlatform()
  return (
    <a
      href={safeExternalUrl(props.href)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        event.preventDefault()
        const href = safeExternalUrl(props.href)
        if (href) void platform.openLink(href)
      }}
    >
      {props.children}
    </a>
  )
}

/**
 * A step that replaces another takes the keyboard with it, once it is in the page. A dialog that opens on the step
 * finds it by its `autofocus` instead: the focus trap would otherwise start at Back.
 */
export function focusSoon(element: HTMLElement) {
  element.autofocus = true
  queueMicrotask(() => element.focus({ preventScroll: true }))
}
