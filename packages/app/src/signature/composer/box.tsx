// The Signature composer box (FRAME 7.2 to 7.4, BLEND 4.3): attach on the left, the editor, then dictation, the stop
// menu and Send. One wrapping row on a session; on New session the editor sits over a bar of buttons. The state and
// every handler stay in components/prompt-input.tsx, which hands the editor and the rows above it in as slots: this
// file only draws the box. Its look is in docks.css.

import { For, Show, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import { DockShellForm } from "@vectordevai/ui/dock-surface"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { useLanguage } from "@/context/language"
import type { StopScope } from "@/features/background-tasks/stop-helpers"
import { passToBox } from "./keep-keyboard"

/** What the button at the end does: send, queue behind the running turn, stop the turn, or run a terminal command. */
export type SendKind = "send" | "queue" | "stop" | "run"

// The board's wave: 18 bars, each with its own height and a delay that never lines two of them up.
const BARS = [6, 10, 14, 8, 12, 5, 9, 14, 7, 11, 4, 13, 8, 10, 6, 12, 9, 5]

export function SignatureComposerBox(props: {
  /** The pinned hook: `session-composer` on a session, `session-new-composer` on New session. */
  name: "session-composer" | "session-new-composer"
  /** New session: the editor over a bar of buttons. Otherwise one row. */
  stacked: boolean
  class?: string
  /** Something is being dragged over the window. */
  dragging: boolean
  /** Terminal mode: mono text, the "esc to exit" hint, and Send runs the command. */
  terminal: boolean
  onSubmit: (event: SubmitEvent) => void
  /** The drop overlay, which covers the box. */
  overlay: JSX.Element
  /** The rows above the editor: file comments, attachments, remember chips. */
  above: JSX.Element
  /** One chip of Inspect among them, which stands in the message's own line. */
  loneChip: boolean
  editor: JSX.Element
  /** The Deep research row, under the editor. */
  research: JSX.Element
  /** What the old box keeps beside its buttons and the board does not draw: the agent chip, a host toolbar, the local pill. */
  tools: JSX.Element
  /** The hidden file input the picker falls back to. */
  input: JSX.Element
  attach: { label: string; keys?: string; onPick: () => void }
  /** Dictation can start: the mic shows. */
  mic?: {
    onStart: () => void
    /** Why it would refuse now. It can still be pressed: that asks the engine again. */
    off?: string
  }
  /** Dictation is on: the pill takes the mic's place, until what was said stands in the box. */
  dictation?: { transcribing: boolean; onStop: () => void }
  /** The turn is running with helpers live: the menu that chooses what Stop stops. */
  stop?: { helpers: number; onStop: (scope: StopScope) => void }
  /**
   * `tip` replaces the hover line while the message still needs something: "Choose a repository to send". `onStop`: Stop
   * is for a message that waits, not for a turn, so the form has nothing to submit.
   */
  send: { kind: SendKind; disabled: boolean; busy?: boolean; tabIndex?: number; tip?: string; onStop?: () => void }
}) {
  const language = useLanguage()
  const sendLabel = () => {
    if (props.send.kind === "stop") return language.t("prompt.action.stop")
    if (props.send.kind === "run") return language.t("vxs.composer.send.run")
    return language.t(props.send.kind === "queue" ? "prompt.action.queue" : "prompt.action.send")
  }
  return (
    <DockShellForm
      ref={(form: HTMLFormElement) => {
        // The first message opens its session, which has a box of its own: the person goes on in that one.
        onCleanup(() => form.contains(document.activeElement) && passToBox(document.activeElement ?? undefined))
      }}
      data-component={props.name}
      data-vxs-composer="box"
      data-layout={props.stacked ? "stacked" : "inline"}
      data-terminal={props.terminal ? "" : undefined}
      data-dragging={props.dragging ? "" : undefined}
      data-chip={props.loneChip ? "lone" : undefined}
      class={props.class}
      onSubmit={props.onSubmit}
    >
      {props.overlay}
      <div data-slot="above">{props.above}</div>
      <VxsTooltip label={props.attach.label} keys={props.attach.keys} placement="top">
        <VxsIconButton
          data-action="prompt-attach"
          label={props.attach.label}
          name="paperclip"
          size={28}
          onClick={props.attach.onPick}
        />
      </VxsTooltip>
      {props.input}
      {props.editor}
      <div data-slot="research">{props.research}</div>
      <Show when={props.stacked}>
        <span data-slot="spacer" aria-hidden="true" />
      </Show>
      <div data-slot="end" data-dictating={props.dictation ? "" : undefined}>
        <div data-slot="tools">{props.tools}</div>
        <Show when={props.terminal}>
          <span data-slot="hint">{language.t("vxs.composer.terminal.exit")}</span>
        </Show>
        <Show when={props.mic}>
          {(mic) => (
            <VxsTooltip label={mic().off ?? language.t("vxs.composer.dictation.start")} placement="top">
              {/* Off, it stays in reach for the pointer and the keyboard, so its tooltip can say why. */}
              <VxsIconButton
                data-action="prompt-mic"
                label={language.t("vxs.composer.dictation.start")}
                name="mic"
                size={28}
                aria-disabled={mic().off ? "true" : undefined}
                onClick={() => {
                  if (!mic().off) mic().onStart()
                }}
              />
            </VxsTooltip>
          )}
        </Show>
        <Show when={props.dictation}>
          {(dictation) => <Dictation transcribing={dictation().transcribing} onStop={dictation().onStop} />}
        </Show>
        <Show when={props.stop}>
          {(stop) => <StopMenu helpers={stop().helpers} onStop={(scope) => stop().onStop(scope)} />}
        </Show>
        <VxsTooltip
          label={props.send.tip ?? (props.send.kind === "run" ? language.t("vxs.composer.send.runTip") : sendLabel())}
          keys={props.send.tip ? undefined : props.send.kind === "stop" ? language.t("vxs.composer.key.esc") : "↵"}
          placement="top"
        >
          <button
            type="submit"
            data-action="prompt-submit"
            data-component="vxs-send"
            data-kind={props.send.kind}
            disabled={props.send.disabled}
            aria-busy={props.send.busy || undefined}
            tabIndex={props.send.tabIndex}
            aria-label={sendLabel()}
            onClick={(event) => {
              // By keyboard. The button turns off or into Stop now, so the words have the focus next, and a second
              // Enter neither sends nor stops. A click that a key made counts no presses.
              if (event.detail === 0 && event.currentTarget === document.activeElement) passToBox(event.currentTarget)
              if (props.send.kind !== "stop") return
              // The second half of a double click on Send was not meant for the Stop that is there by now.
              const second = event.detail > 1
              if (second || props.send.onStop) event.preventDefault()
              if (!second) props.send.onStop?.()
            }}
          >
            <Show when={props.send.kind === "stop"}>
              <span data-slot="square" aria-hidden="true" />
            </Show>
            <Show when={props.send.kind === "run"}>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M18.5 5v7a3 3 0 0 1-3 3H6M10 11l-4 4 4 4" />
              </svg>
            </Show>
            <Show when={props.send.kind === "send" || props.send.kind === "queue"}>
              <VxsIcon name="arrow-up" size={14} />
            </Show>
          </button>
        </VxsTooltip>
      </div>
    </DockShellForm>
  )
}

/**
 * The chevron beside Stop while helpers run: stop only the main turn, or the main turn and every helper this
 * conversation started. A type="button" control, so opening it never submits the form it sits in.
 */
function StopMenu(props: { helpers: number; onStop: (scope: StopScope) => void }) {
  const language = useLanguage()
  return (
    // The board hangs the menu 5 px over the buttons, its right edge a pixel short of Stop.
    <VxsMenu placement="top-end" gutter={5} shift={-3} modal={false}>
      <VxsTooltip label={language.t("prompt.stop.menu")} placement="top">
        <VxsMenuTrigger
          type="button"
          data-component="vxs-icon-button"
          data-size="28"
          data-action="prompt-stop-menu"
          aria-label={language.t("prompt.stop.menu")}
        >
          <VxsIcon name="chevron-down" size={12} />
        </VxsMenuTrigger>
      </VxsTooltip>
      <VxsMenuContent data-vxs-composer="stop" width={232} label={language.t("prompt.stop.menu")}>
        <VxsMenuItem onSelect={() => props.onStop("turn")}>{language.t("prompt.stop.turn")}</VxsMenuItem>
        <VxsMenuItem meta={String(props.helpers)} onSelect={() => props.onStop("all")}>
          {language.t("vxs.composer.stop.helpers")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/**
 * The pill that takes the mic's place while dictation is on: the record mark, the wave, the time and Stop. After Stop
 * it stands still and says that the words are being made.
 */
function Dictation(props: { transcribing: boolean; onStop: () => void }) {
  const language = useLanguage()
  const [seconds, setSeconds] = createSignal(0)
  const timer = setInterval(() => setSeconds((value) => value + 1), 1000)
  onCleanup(() => clearInterval(timer))
  const time = () => `${Math.floor(seconds() / 60)}:${String(seconds() % 60).padStart(2, "0")}`
  let pill: HTMLDivElement | undefined
  let stop: HTMLButtonElement | undefined
  const lost = () => !document.activeElement || document.activeElement === document.body
  // The microphone goes when the pill comes, and the pill when the microphone comes back. The keyboard goes along. Where
  // words came, the message box takes it after that.
  onMount(() => lost() && stop?.focus({ preventScroll: true }))
  onCleanup(() => {
    const end = pill?.parentElement
    if (document.activeElement !== stop) return
    requestAnimationFrame(() => {
      if (lost()) end?.querySelector<HTMLElement>('[data-action="prompt-mic"]')?.focus({ preventScroll: true })
    })
  })
  return (
    <div
      ref={(element) => (pill = element)}
      data-slot="dictation"
      data-transcribing={props.transcribing ? "" : undefined}
      role="group"
      aria-label={
        props.transcribing
          ? language.t("vxs.composer.dictation.transcribing")
          : language.t("vxs.composer.dictation.aria", { time: time() })
      }
    >
      <span data-slot="record" aria-hidden="true">
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M8 9.6a2.1 2.1 0 0 0 2.1-2.1V4.1a2.1 2.1 0 1 0-4.2 0v3.4A2.1 2.1 0 0 0 8 9.6Zm4-2.1a4 4 0 0 1-8 0M8 11.5v2M6 13.5h4" />
        </svg>
      </span>
      <span data-slot="wave" aria-hidden="true">
        <For each={BARS}>
          {(height, index) => (
            <span style={{ height: `${height}px`, "animation-delay": `-${(index() * 137) % 900}ms` }} />
          )}
        </For>
      </span>
      <Show when={!props.transcribing}>
        <span data-slot="time">{time()}</span>
      </Show>
      {/* Here from the start, so that a screen reader says the word when it comes. */}
      <span data-slot="status" role="status">
        {props.transcribing ? language.t("vxs.composer.dictation.transcribing") : ""}
      </span>
      {/* Off while the words are made, but still there for the keyboard that pressed it. */}
      <button
        ref={(element) => (stop = element)}
        type="button"
        data-slot="stop"
        aria-label={language.t("vxs.composer.dictation.stop")}
        title={language.t("vxs.composer.dictation.stop")}
        aria-disabled={props.transcribing}
        onClick={() => !props.transcribing && props.onStop()}
      >
        <span aria-hidden="true" />
      </button>
    </div>
  )
}
