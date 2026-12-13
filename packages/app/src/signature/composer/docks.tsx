// What sits above the composer box in the Signature shell (FRAME 7.1, BLEND 4.6): the work line, the dock that asks
// before a command runs, and the notice that takes the box's place on a subagent's session. The state and the
// decisions stay in pages/session/composer; these only draw. Their look is in docks.css.

import { For, Show, type JSX } from "solid-js"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useLanguage } from "@/context/language"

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
  return (
    <section data-vxs-composer="permission" aria-label={language.t("notification.permission.title")}>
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
        <VxsButton kind="ghost" disabled={props.responding} onClick={() => props.onDecide("reject")}>
          {language.t("ui.permission.deny")}
        </VxsButton>
        <Show when={props.always}>
          <VxsButton
            kind="secondary"
            disabled={props.responding}
            title={language.t("vxs.composer.permission.always", { rule: props.request.always.join(", ") })}
            onClick={() => props.onDecide("always")}
          >
            {language.t("ui.permission.allowAlways")}
          </VxsButton>
        </Show>
        <VxsButton kind="primary" disabled={props.responding} onClick={() => props.onDecide("once")}>
          {language.t("ui.permission.allowOnce")}
        </VxsButton>
      </div>
    </section>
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
  return (
    <div ref={props.ref} role="note" data-component="session-child-notice" data-vxs-composer="child">
      <span data-slot="text">{language.t("session.child.notice")}</span>
      <Show when={props.onTalk}>
        <VxsButton kind="secondary" size={24} title={language.t("vxs.composer.child.talk")} onClick={props.onTalk}>
          {language.t("session.child.talk")}
        </VxsButton>
      </Show>
      <Show when={props.onBack}>
        <VxsButton kind="ghost" size={24} title={language.t("vxs.composer.child.back")} onClick={props.onBack}>
          {language.t("session.child.backToParent")}
        </VxsButton>
      </Show>
    </div>
  )
}
