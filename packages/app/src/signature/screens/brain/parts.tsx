// The Memory page's own small parts (the Brain board): what the shared Settings parts do not draw. Looks: brain.css.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton, type VxsButtonProps } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import {
  createEffect,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  splitProps,
  Switch,
  type JSX,
  type ParentProps,
} from "solid-js"
import type { VxsKey } from "../../i18n"
import { holdsText } from "../../places/escape"
import { SettingsRow } from "../../settings/parts"
import { useBrain, type ReadState } from "./brain"
import { codeParts } from "./format"
import { createOnce, holdFocus } from "./read"

export { Glyph } from "./glyph"

/** A button of this page. `remove` is the board's quiet red one: no border, for what leads to a confirmation. */
export function Action(props: Omit<VxsButtonProps, "kind"> & { kind?: VxsButtonProps["kind"] | "remove" }) {
  const [local, rest] = splitProps(props, ["kind", "size"])
  return (
    <VxsButton
      {...rest}
      size={local.size ?? 24}
      kind={local.kind === "remove" ? "ghost" : (local.kind ?? "secondary")}
      data-tone={local.kind === "remove" ? "remove" : undefined}
    />
  )
}

/** The quiet heading over a list. Search and the address can open the page at it. */
export function Caption(props: ParentProps<{ title: VxsKey }>) {
  const brain = useBrain()
  return (
    <div data-brain="caption" data-section={props.title}>
      <h2 tabIndex={-1}>{brain.t(props.title)}</h2>
      {props.children}
    </div>
  )
}

/** The heading of a part of a tab, with its sentence and buttons. */
export function Head(props: { title: VxsKey; text?: JSX.Element; actions?: JSX.Element }) {
  const brain = useBrain()
  return (
    <div data-brain="head" data-section={props.title}>
      <div>
        <h2 tabIndex={-1}>{brain.t(props.title)}</h2>
        <Show when={props.text}>
          <p>{props.text}</p>
        </Show>
      </div>
      {props.actions}
    </div>
  )
}

export function Tag(props: ParentProps<{ dot?: "needs" | "ready" | "failed"; accent?: boolean; title?: string }>) {
  return (
    <span data-brain="tag" data-accent={props.accent ? "" : undefined} title={props.title}>
      <Show when={props.dot}>
        <span data-part="dot" data-tone={props.dot} aria-hidden="true" />
      </Show>
      {props.children}
    </span>
  )
}

/** What a sighted user reads in the tooltip beside it, for a screen reader. Nothing is drawn. */
export function Unseen(props: ParentProps) {
  return <span data-brain="hidden"> {props.children}</span>
}

/** The mark of what waits for the user. The words beside it say so too. */
export function Diamond() {
  return (
    <span data-brain="diamond" aria-hidden="true">
      <svg width="10" height="10" viewBox="0 0 12 12">
        <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
      </svg>
    </span>
  )
}

/** Plain text with its backticked commands in the code font. */
export function Words(props: { text: string }) {
  return (
    <For each={codeParts(props.text)}>
      {(part) => (
        <Show when={part.code} fallback={part.text}>
          <code data-brain="code">{part.text}</code>
        </Show>
      )}
    </For>
  )
}

/**
 * Gives the focus back when a box in a row closes: to what opened it, else to its row's menu, else to the tab. Nothing
 * moves when the user already went elsewhere.
 */
export function useReturn(box: () => HTMLElement | undefined) {
  const opener = document.activeElement
  const places: (Element | null | undefined)[] = []
  onMount(() => {
    const item = box()?.closest('[data-brain="item"]')
    places.push(opener, item?.querySelector('[data-brain="more"]'), box()?.closest('[role="tabpanel"]'))
  })
  onCleanup(() =>
    queueMicrotask(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const place = places.find(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          element !== document.body &&
          element.isConnected &&
          !element.matches(":disabled"),
      )
      place?.focus()
    }),
  )
}

/**
 * The question before something is removed, in place of a dialog. It takes the focus on its quiet button, Escape
 * answers no, and the focus goes back to what opened it when that is still there.
 */
export function Confirm(
  props: ParentProps<{
    label: string
    confirm: string
    onConfirm: () => unknown
    onCancel: () => void
    busy?: boolean
  }>,
) {
  const brain = useBrain()
  let root: HTMLDivElement | undefined
  let cancel: HTMLButtonElement | undefined
  const once = createOnce(brain.settled)
  useReturn(() => root)
  onMount(() => cancel?.focus())
  return (
    <div
      ref={(element) => (root = element)}
      data-brain="confirm"
      role="group"
      aria-label={props.label}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        event.stopPropagation()
        props.onCancel()
      }}
    >
      <p>{props.children}</p>
      <div data-brain="buttons">
        <Action kind="danger" disabled={props.busy} onClick={() => void once(async () => !!(await props.onConfirm()))}>
          {props.confirm}
        </Action>
        <Action
          ref={(element: HTMLButtonElement) => (cancel = element)}
          data-focus=""
          kind="ghost"
          onClick={props.onCancel}
        >
          {brain.t("vxs.brain.cancel")}
        </Action>
      </div>
    </div>
  )
}

export type ChoiceOption<T extends string> = { value: T; label: string; note?: string }

/** A value with its menu. `value` is the quiet one at the end of a row, `field` the outlined one of a form. */
export function Choice<T extends string>(props: {
  label: string
  value: T
  options: readonly ChoiceOption<T>[]
  onChange: (value: T) => void
  look?: "value" | "field"
  width?: number
  menuWidth: number
  disabled?: boolean
}) {
  const shown = () => props.options.find((option) => option.value === props.value)?.label ?? props.value
  return (
    <VxsMenu
      placement={props.look === "field" ? "bottom-start" : "bottom-end"}
      gutter={props.look === "field" ? 4 : undefined}
    >
      <VxsMenuTrigger
        type="button"
        data-brain="choice"
        data-look={props.look ?? "value"}
        disabled={props.disabled}
        aria-label={`${props.label}, ${shown()}`}
        style={props.width ? { width: `${props.width}px` } : undefined}
      >
        <span data-part="value">{shown()}</span>
        <span data-part="chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </VxsMenuTrigger>
      <VxsMenuContent data-brain="choice-menu" data-values="" label={props.label} width={props.menuWidth}>
        <VxsMenuRadioGroup
          value={props.value}
          onChange={(value: string) => {
            const option = props.options.find((item) => item.value === value)
            if (option && option.value !== props.value) props.onChange(option.value)
          }}
        >
          <For each={props.options}>
            {(option) => (
              <VxsMenuRadioItem value={option.value} mark="fine">
                {option.label}
                <Show when={option.note}>
                  <span data-part="note">{option.note}</span>
                </Show>
              </VxsMenuRadioItem>
            )}
          </For>
        </VxsMenuRadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** The "⋯" of a row, with its menu. */
export function More(props: ParentProps<{ label: string; title: string; always?: boolean }>) {
  let host: HTMLSpanElement | undefined
  return (
    <VxsMenu placement="bottom-end">
      <span data-brain="more-host" ref={host}>
        <VxsMenuTrigger
          as={VxsIconButton}
          label={props.label}
          title={props.title}
          data-brain="more"
          data-always={props.always ? "" : undefined}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <For each={[2.2, 7.2, 12.2]}>{(x) => <rect x={x} y="7.2" width="1.6" height="1.6" rx="0.4" />}</For>
          </svg>
        </VxsMenuTrigger>
      </span>
      <VxsMenuContent
        data-brain="menu"
        label={props.label}
        onCloseAutoFocus={() =>
          // The menu gives the focus to its button right after this call, whatever the call does. A box the menu
          // opened in this row gets it back then.
          queueMicrotask(() =>
            host?.closest('[data-brain="item"]')?.querySelector<HTMLElement>("[data-focus]")?.focus(),
          )
        }
      >
        {props.children}
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** A text box that opens in a row, with Save and Cancel. A refused save keeps the box and its words. */
export function Editor(props: {
  label: string
  value: string
  max: number
  rows?: number
  mono?: boolean
  onSave: (text: string) => Promise<boolean>
  onClose: () => void
}) {
  const brain = useBrain()
  const [draft, setDraft] = createSignal(props.value)
  const [busy, setBusy] = createSignal(false)
  let root: HTMLDivElement | undefined
  useReturn(() => root)
  const save = async () => {
    if (!draft().trim() || busy()) return
    const back = holdFocus()
    setBusy(true)
    const saved = await props.onSave(draft().trim())
    setBusy(false)
    back()
    if (saved) props.onClose()
  }
  return (
    <div ref={(element) => (root = element)} data-brain="editor" onKeyDown={(event) => escape(event, props.onClose)}>
      <textarea
        data-focus=""
        ref={(element) => onMount(() => element.focus())}
        aria-label={props.label}
        rows={props.rows ?? 2}
        maxlength={props.max}
        data-mono={props.mono ? "" : undefined}
        value={draft()}
        onInput={(event) => setDraft(event.currentTarget.value)}
      />
      <div data-brain="buttons">
        <Action kind="primary" disabled={busy() || !draft().trim()} onClick={() => void save()}>
          {brain.t("vxs.brain.save")}
        </Action>
        <Action kind="ghost" onClick={props.onClose}>
          {brain.t("vxs.brain.cancel")}
        </Action>
      </div>
    </div>
  )
}

/**
 * Escape closes the row's own box and not Settings around it. Words the person changed are not thrown away by the key,
 * only by Cancel: Settings leaves them alone too (places/escape.ts).
 */
export function escape(event: KeyboardEvent & { currentTarget: Element }, close: () => void, written?: boolean) {
  if (event.key !== "Escape" || event.isComposing) return
  // A menu of the box is drawn elsewhere in the page, but Solid hands its keys on to here: that Escape is the menu's.
  if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
  event.preventDefault()
  event.stopPropagation()
  // Wherever in the box the focus is. A single line is forgotten as the focus leaves it: a box with some says itself
  // whether anything is `written`.
  if (written ?? [event.target, ...event.currentTarget.querySelectorAll("textarea")].some(holdsText)) return
  close()
}

/**
 * A part's content once it is read, and what to say until then or when it cannot be read. A later read that fails keeps
 * the content and says so over it. `gone` is what to say when the thing itself is not there any more.
 */
export function Gate(props: ParentProps<{ state: ReadState; has: boolean; retry: () => void; gone?: string }>) {
  const brain = useBrain()
  const failed = () => props.state !== "loading" && props.state !== "ready"
  const words = () => (props.state === "gone" && props.gone ? props.gone : brain.t(UNREAD[props.state]))
  const problem = () => (
    <div data-brain="failed" role="alert">
      <p>{words()}</p>
      <Action onClick={props.retry}>{brain.t("vxs.brain.retry")}</Action>
    </div>
  )
  return (
    <Switch
      fallback={
        <>
          <Show when={failed()}>{problem()}</Show>
          {props.children}
        </>
      }
    >
      <Match when={!props.has && props.state === "loading"}>
        <p data-brain="quiet" role="status">
          {brain.t("vxs.brain.loading")}
        </p>
      </Match>
      <Match when={props.state === "refused"}>
        <p data-brain="quiet" role="status">
          {brain.t("vxs.brain.refused")}
        </p>
      </Match>
      <Match when={!props.has || (props.state === "gone" && props.gone)}>{problem()}</Match>
    </Switch>
  )
}

/** What stands in the place of something that could not be read. */
const UNREAD = {
  loading: "vxs.brain.loading",
  ready: "vxs.brain.loading",
  refused: "vxs.brain.refused",
  offline: "vxs.brain.offline",
  gone: "vxs.brain.failed",
  failed: "vxs.brain.failed",
} as const satisfies Record<ReadState, VxsKey>

/**
 * A row of what the owner set for memory. Until that was read, the row has no control and says why: a default in its
 * place could tell someone who turned learning off that it is on. `known` is for a value the tab has from elsewhere.
 */
export function OwnerRow(props: Parameters<typeof SettingsRow>[0] & { known?: boolean }) {
  const brain = useBrain()
  const [known, row] = splitProps(props, ["known"])
  const again = () => brain.settingsState() !== "loading" && brain.settingsState() !== "refused"
  return (
    <Show
      when={brain.settings() || known.known}
      fallback={
        <SettingsRow title={row.title} description={brain.t(UNREAD[brain.settingsState()])}>
          <Show when={again()}>
            <Action onClick={brain.readSettings}>{brain.t("vxs.brain.retry")}</Action>
          </Show>
        </SettingsRow>
      }
    >
      <SettingsRow {...row} />
    </Show>
  )
}

/**
 * What the last change did. It leaves after a moment, and what the page shows by itself is only read out; what went
 * wrong stays until it is closed.
 */
export function StatusLine() {
  const brain = useBrain()
  createEffect(() => {
    if (brain.status()?.tone !== "ok" || brain.placed()) return
    const timer = setTimeout(brain.clear, 5_000)
    onCleanup(() => clearTimeout(timer))
  })
  return (
    <div data-brain="status">
      <div role="status" data-quiet={brain.status()?.quiet ? "" : undefined}>
        <Show when={brain.status()?.tone === "ok" && !brain.placed()}>
          <p>{brain.status()?.text}</p>
        </Show>
      </div>
      <Show when={brain.status()?.tone === "error"}>
        <div role="alert" data-tone="error">
          <p>{brain.status()?.text}</p>
          <Action kind="ghost" onClick={brain.clear}>
            {brain.t("vxs.brain.dismiss")}
          </Action>
        </div>
      </Show>
    </div>
  )
}

/** A thin bar. Its words say the same as its length. */
export function Meter(props: {
  label: string
  value: number
  width: number
  tone?: "accent" | "needs" | "rest"
  live?: boolean
}) {
  return (
    <div
      data-brain="meter"
      role={props.live ? "progressbar" : "meter"}
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={props.value}
      title={props.label}
      style={{ width: `${props.width}px` }}
    >
      <span data-tone={props.tone ?? "accent"} style={{ width: `${props.value}%` }} />
    </div>
  )
}

/** The outlined card of a tab, with its heading. */
export function Panel(props: ParentProps<{ title: VxsKey; text?: JSX.Element }>) {
  const brain = useBrain()
  const id = createUniqueId()
  return (
    <section data-brain="panel" data-section={props.title} aria-labelledby={id}>
      <h2 id={id} tabIndex={-1}>
        {brain.t(props.title)}
      </h2>
      <Show when={props.text}>
        <p>{props.text}</p>
      </Show>
      {props.children}
    </section>
  )
}
