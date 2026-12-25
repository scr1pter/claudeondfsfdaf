// What sits above the composer box in the Signature shell (FRAME 7.1, BLEND 4.6): the work line, the dock that asks
// before a command runs, the follow-up queue, and the notice that takes the box's place on a subagent's session. The
// state and the decisions stay in pages/session/composer; these only draw. Their look is in docks.css.

import { For, Show, createUniqueId, onCleanup, onMount, type JSX } from "solid-js"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { useParams } from "@solidjs/router"
import { useLanguage } from "@/context/language"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { readable } from "@/context/permission-policy"
import { commandReason } from "@/pages/session/composer/terminal-permission-scope"
import type { WatchOffer } from "@/pages/session/watch-offer"
import { useSync } from "@/context/sync"
import { stripSubagentSuffix } from "@/features/background-tasks/subagent-model"
import { PausedGlyph } from "@/signature/screens/browser/glyphs"
import { oneClick } from "@/utils/one-press"
import { giveFocus } from "./docks-session"
import { keepKeyboard } from "./keep-keyboard"

// Stands in for the project's name while the sentence around it is translated, so the name can be drawn on its own.
const NAME = "\u0001"

/** The line over the docks while a turn runs: the orbit, then how long, on what, and what is happening. */
export function SignatureWorkLine(props: { children: JSX.Element; paused?: boolean }) {
  return (
    <div data-vxs-composer="work" data-paused={props.paused ? "" : undefined}>
      <span data-slot="orbit" aria-hidden="true">
        <Show when={!props.paused} fallback={<PausedGlyph />}>
          <svg width="10" height="10" viewBox="0 0 12 12">
            <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
            <g class="vxs-orbit" style={{ "transform-origin": "6px 6px", animation: "vxs-orbit 1.6s linear infinite" }}>
              <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
            </g>
          </svg>
        </Show>
      </span>
      {props.children}
    </div>
  )
}

/** How long the offer to watch stands, as long as a notice with a button. */
const OFFERED_MS = 10_000

/** At the end of the work line while a file is written: opens the editor on it. */
export function SignatureWatch(props: { offer: WatchOffer; onOver: () => void }) {
  const language = useLanguage()
  let root: HTMLSpanElement | undefined
  const said = () => language.t("vxs.composer.watch.said", { agent: props.offer.agent, file: props.offer.file })
  onMount(() => {
    const since = Date.now()
    const timer = setInterval(() => {
      // Never from under the pointer or the keyboard.
      if (Date.now() - since >= OFFERED_MS && !root?.matches(":hover, :focus-within")) props.onOver()
    }, 500)
    onCleanup(() => clearInterval(timer))
  })
  return (
    <span
      ref={(element) => {
        root = element
        keepKeyboard(element)
      }}
      data-slot="watch"
    >
      <VxsButton
        kind="ghost"
        size={20}
        title={said()}
        aria-label={`${language.t("vxs.composer.watch")}: ${said()}`}
        onClick={() => props.offer.open()}
      >
        {language.t("vxs.composer.watch")}
      </VxsButton>
    </span>
  )
}

/** The dock that asks before a command runs: what and where, the command itself, then Deny, Allow always, Allow once. */
export function SignatureCommandDock(props: {
  request: PermissionRequest
  /** The project the command would run in. */
  project: string
  responding: boolean
  /** What Allow always would save, in words. Not offered without. */
  always?: string
  onDecide: (response: "once" | "always" | "reject") => void
}) {
  const language = useLanguage()
  const hint = () => language.t("vxs.composer.permission.command", { project: NAME }).split(NAME)
  const described = createUniqueId()
  let root: HTMLElement | undefined
  // SignatureAsk, around it, gives the focus back to the message box.
  onMount(() => giveFocus(root?.querySelector("button")))
  return (
    <section
      ref={root}
      data-vxs-composer="permission"
      data-vxs-dock=""
      aria-label={language.t("notification.permission.title")}
    >
      <div data-slot="head">
        <VxsIcon name="warning" size={16} />
        <span data-slot="title">{language.t("notification.permission.title")}</span>
      </div>
      <p data-slot="hint">
        {hint()[0]}
        <span data-slot="project">{props.project}</span>
        {hint()[1]}
      </p>
      <Show when={commandReason(props.request)}>{(reason) => <p data-slot="hint">{reason()}</p>}</Show>
      <div data-slot="commands">
        <For each={PermissionPolicy.asked(props.request)}>
          {(command) => <div data-slot="command">{readable(command)}</div>}
        </For>
      </div>
      <div data-slot="actions">
        <VxsButton kind="ghost" disabled={props.responding} onClick={() => props.onDecide("reject")}>
          {language.t("ui.permission.deny")}
        </VxsButton>
        <Show when={props.always}>
          <VxsTooltip placement="top" label={<span aria-hidden="true">{props.always}</span>}>
            <VxsButton
              kind="secondary"
              disabled={props.responding}
              aria-describedby={described}
              onClick={() => props.onDecide("always")}
            >
              {language.t("ui.permission.allowAlways")}
            </VxsButton>
          </VxsTooltip>
          <span id={described} class="sr-only">
            {props.always}
          </span>
        </Show>
        <VxsButton kind="primary" disabled={props.responding} onClick={() => props.onDecide("once")}>
          {language.t("ui.permission.allowOnce")}
        </VxsButton>
      </div>
    </section>
  )
}

/**
 * The messages sent while the agent works, waiting their turn (FRAME 7.1.3). Each row can go now and steer the turn,
 * or leave the queue; a message whose send failed waits there for Retry. Under the rows, why the queue stopped
 * sending, with Resume.
 */
export function SignatureQueueDock(props: {
  items: { id: string; text: string; failed?: boolean }[]
  /** The message being sent now. */
  sending?: string
  /** Why the queue stopped sending, until Resume. Empty: no run was the reason. */
  paused?: string
  onSend: (id: string) => void
  onDelete: (id: string) => void
  onResume?: () => void
}) {
  const language = useLanguage()
  // After a Stop the board says "Queue paused" and no more; a spend stop or an error also says why.
  const paused = (reason: string) =>
    !reason || reason === language.t("followup.paused.aborted")
      ? language.t("vxs.composer.queue.paused")
      : language.t("session.followupDock.paused", { reason })
  return (
    <section
      ref={keepKeyboard}
      data-vxs-composer="queue"
      data-vxs-dock=""
      aria-label={language.t("vxs.composer.queue.title")}
    >
      <For each={props.items}>
        {(item) => (
          <div data-slot="row" data-failed={item.failed ? "" : undefined}>
            <span data-slot="glyph" aria-hidden="true">
              <Show
                when={item.failed}
                fallback={
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M4.5 7h11M4.5 12h11M4.5 17h7M17.5 14.5v5M15 17h5" />
                  </svg>
                }
              >
                <VxsIcon name="warning" size={14} />
              </Show>
            </span>
            <span data-slot="text" title={item.text}>
              {item.text}
            </span>
            <Show when={item.failed}>
              <span data-slot="failed">{language.t("session.followupDock.failed")}</span>
            </Show>
            <VxsButton
              kind="ghost"
              size={24}
              title={item.failed ? undefined : language.t("vxs.composer.queue.steerTip")}
              disabled={!!props.sending}
              onClick={() => props.onSend(item.id)}
            >
              <Show when={item.failed} fallback={<SteerGlyph />}>
                <VxsIcon name="reset" size={12} />
              </Show>
              {item.failed
                ? language.t("session.followupDock.retry")
                : language.t("settings.general.row.followup.option.steer")}
            </VxsButton>
            <VxsIconButton
              label={language.t("vxs.composer.queue.remove")}
              title={language.t("vxs.composer.queue.remove")}
              disabled={props.sending === item.id}
              onClick={oneClick(() => props.onDelete(item.id))}
            >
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
                <path d="M5 7h14M10 4.5h4M7 7l.8 11.2a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L17 7" />
              </svg>
            </VxsIconButton>
          </div>
        )}
      </For>
      <Show when={props.paused !== undefined}>
        <div data-slot="paused" role="status">
          <span>{paused(props.paused ?? "")}</span>
          <Show when={props.onResume}>
            {(resume) => (
              <VxsButton kind="ghost" size={24} onClick={() => resume()()}>
                {language.t("session.followupDock.resume")}
              </VxsButton>
            )}
          </Show>
        </div>
      </Show>
    </section>
  )
}

// The board's Steer mark: an arrow that turns back into the running turn.
function SteerGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M19 5.5v6a3 3 0 0 1-3 3H6.5M10 10.5l-4 4 4 4" />
    </svg>
  )
}

/** A subagent's session has no box: this says so, and offers the two ways on. */
export function SignatureChildNotice(props: {
  ref: (el: HTMLDivElement) => void
  /** Open Background tasks to talk to the subagent. Absent where there is no Background tasks. */
  onTalk?: () => void
  /** Open the session that started this one. */
  onBack?: () => void
}) {
  const language = useLanguage()
  const sync = useSync()
  const params = useParams()
  const child = () => (params.id ? sync().session.get(params.id) : undefined)
  // The buttons' hover texts name the two sessions, once their titles are known.
  const name = () => stripSubagentSuffix(child()?.title)
  const main = () => {
    const id = child()?.parentID
    return stripSubagentSuffix(id ? sync().session.get(id)?.title : undefined)
  }
  return (
    <div
      ref={(el) => {
        keepKeyboard(el)
        props.ref(el)
      }}
      role="note"
      data-component="session-child-notice"
      data-vxs-composer="child"
    >
      <span data-slot="text">{language.t("session.child.notice")}</span>
      <Show when={props.onTalk}>
        <VxsButton
          kind="secondary"
          size={24}
          title={name() ? language.t("vxs.child.talk", { name: name() ?? "" }) : language.t("vxs.composer.child.talk")}
          onClick={props.onTalk}
        >
          {language.t("session.child.talk")}
        </VxsButton>
      </Show>
      <Show when={props.onBack}>
        <VxsButton
          kind="ghost"
          size={24}
          title={main() ? language.t("vxs.child.back", { name: main() ?? "" }) : language.t("vxs.composer.child.back")}
          onClick={props.onBack}
        >
          {language.t("session.child.backToParent")}
        </VxsButton>
      </Show>
    </div>
  )
}
