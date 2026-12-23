// What sits above the composer box in the Signature shell (FRAME 7.1, BLEND 4.6): the work line, the dock that asks
// before a command runs, the follow-up queue, and the notice that takes the box's place on a subagent's session. The
// state and the decisions stay in pages/session/composer; these only draw. Their look is in docks.css.

import { For, Show, onCleanup, onMount, type JSX } from "solid-js"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { useParams } from "@solidjs/router"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"

// Stands in for the project's name while the sentence around it is translated, so the name can be drawn on its own.
const NAME = "\u0001"

/** The line over the docks while a turn runs: the orbit, then how long, on what, and what is happening. */
export function SignatureWorkLine(props: { children: JSX.Element }) {
  return (
    <div data-vxs-composer="work">
      <span data-slot="orbit" aria-hidden="true">
        <svg width="10" height="10" viewBox="0 0 12 12">
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
          <g class="vxs-orbit" style={{ "transform-origin": "6px 6px", animation: "vxs-orbit 1.6s linear infinite" }}>
            <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
          </g>
        </svg>
      </span>
      {props.children}
    </div>
  )
}

/** The dock that asks before a command runs: what and where, the command itself, then Deny, Allow always, Allow once. */
export function SignatureCommandDock(props: {
  request: PermissionRequest
  /** The project the command would run in. */
  project: string
  responding: boolean
  /** Allow always is offered: the rule in `request.always` can be saved. */
  always: boolean
  onDecide: (response: "once" | "always" | "reject") => void
}) {
  const language = useLanguage()
  const hint = () => language.t("vxs.composer.permission.command", { project: NAME }).split(NAME)
  let root: HTMLElement | undefined
  const editor = () =>
    root
      ?.closest('[data-component="session-composer-region"]')
      ?.querySelector<HTMLElement>('[data-component="prompt-input"]')
  // The dock's first button takes the focus when the dock appears, so the keyboard can answer at once (FRAME 7.1.2).
  // Someone with a draft in a field, or inside a dialog or a menu, keeps their place.
  onMount(() => {
    const active = document.activeElement
    if (active?.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return
    if (active instanceof HTMLElement && active.isContentEditable && active.textContent?.trim()) return
    root?.querySelector("button")?.focus({ preventScroll: true })
  })
  // Answered, the dock goes and the focus with it (a pressed button that turns disabled drops it at once): the editor
  // under the dock takes the focus back.
  let held = false
  const decide = (response: "once" | "always" | "reject") => {
    held = !!root?.contains(document.activeElement)
    props.onDecide(response)
  }
  onCleanup(() => {
    if (held || root?.contains(document.activeElement)) editor()?.focus({ preventScroll: true })
  })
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
      <For each={props.request.patterns}>{(command) => <div data-slot="command">{command}</div>}</For>
      <div data-slot="actions">
        <VxsButton kind="ghost" disabled={props.responding} onClick={() => decide("reject")}>
          {language.t("ui.permission.deny")}
        </VxsButton>
        <Show when={props.always}>
          <VxsButton
            kind="secondary"
            disabled={props.responding}
            title={language.t("vxs.composer.permission.always", { rule: props.request.always.join(", ") })}
            onClick={() => decide("always")}
          >
            {language.t("ui.permission.allowAlways")}
          </VxsButton>
        </Show>
        <VxsButton kind="primary" disabled={props.responding} onClick={() => decide("once")}>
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
  /** Why the queue stopped sending, until Resume. */
  paused?: string
  onSend: (id: string) => void
  onDelete: (id: string) => void
  onResume?: () => void
}) {
  const language = useLanguage()
  // After a Stop the board says "Queue paused" and no more; a spend stop or an error also says why.
  const paused = (reason: string) =>
    reason === language.t("followup.paused.aborted")
      ? language.t("vxs.composer.queue.paused")
      : language.t("session.followupDock.paused", { reason })
  return (
    <section data-vxs-composer="queue" data-vxs-dock="" aria-label={language.t("vxs.composer.queue.title")}>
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
              onClick={() => props.onDelete(item.id)}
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
      <Show when={props.paused}>
        {(reason) => (
          <div data-slot="paused" role="status">
            <span>{paused(reason())}</span>
            <Show when={props.onResume}>
              {(resume) => (
                <VxsButton kind="ghost" size={24} onClick={() => resume()()}>
                  {language.t("session.followupDock.resume")}
                </VxsButton>
              )}
            </Show>
          </div>
        )}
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
  const name = () => child()?.title
  const main = () => {
    const id = child()?.parentID
    return id ? sync().session.get(id)?.title : undefined
  }
  return (
    <div ref={props.ref} role="note" data-component="session-child-notice" data-vxs-composer="child">
      <span data-slot="text">{language.t("session.child.notice")}</span>
      <Show when={props.onTalk}>
        <VxsButton
          kind="secondary"
          size={24}
          title={
            name() ? language.t("vxs.child.talk", { name: name() ?? "" }) : language.t("vxs.composer.child.talk")
          }
          onClick={props.onTalk}
        >
          {language.t("session.child.talk")}
        </VxsButton>
      </Show>
      <Show when={props.onBack}>
        <VxsButton
          kind="ghost"
          size={24}
          title={
            main() ? language.t("vxs.child.back", { name: main() ?? "" }) : language.t("vxs.composer.child.back")
          }
          onClick={props.onBack}
        >
          {language.t("session.child.backToParent")}
        </VxsButton>
      </Show>
    </div>
  )
}
