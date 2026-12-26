// The docks over the message box that the SessionTools board draws (U34C): a question from Vector, the ask before any
// tool but a command, the agent's todos, the messages a rewind took back and the subagents a restart stopped. They
// only draw: what they show and what they do stay in pages/session/composer. docks.tsx has the work line, the ask
// before a command, and the queue. The look is in docks-session.css.

import {
  createEffect,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
  type ComponentProps,
  type JSX,
} from "solid-js"
import { useParams } from "@solidjs/router"
import { makeEventListener } from "@solid-primitives/event-listener"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import type { SessionInterruptedDock } from "@/pages/session/composer/session-interrupted-dock"
import { readable } from "@/context/permission-policy"
import { SessionPermissionDock } from "@/pages/session/composer/session-permission-dock"
import { createQuestionDock, type SessionQuestionDock } from "@/pages/session/composer/session-question-dock"
import type { SessionRevertDock } from "@/pages/session/composer/session-revert-dock"
import { createTodoSummary, type SessionTodoDock } from "@/pages/session/composer/session-todo-dock"
import { closeSignatureOverlay, openSignatureOverlays } from "@/signature/frame/overlays"
import { siteAsk } from "./asked-site"
import { giveToBox, keepKeyboard, WAIT_MS } from "./keep-keyboard"
import { DiamondGlyph, OrbitGlyph } from "@/signature/sidebar/glyphs"
import { ReadyGlyph, SwitchGlyph } from "@/signature/sidebar/tree/glyphs"
import { useLanguage } from "@/context/language"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { sessionHref } from "@/utils/session-route"
import { openChat, provideAsk } from "./ask-on-screen"

/** Two presses this close, in pixels, are on one spot. A finger's two taps are further apart than a mouse's clicks. */
const SPOT = { mouse: 8, finger: 40 }

/** The buttons that answer an ask. "Deny" for an ask to use the computer works at once, as it has all along. */
const ANSWERS = {
  // The second is a research plan's Start. The button beside it only opens the reply.
  question: '[data-slot="question-footer"] button, [data-slot="actions"] button:not([aria-expanded])',
  permission: '[data-slot="actions"] button, [data-slot="permission-footer-actions"] button',
  computer: '[data-slot="permission-footer-actions"] button:not(:first-child)',
}

/**
 * Around every ask, so that none is answered by accident. A click, an Enter or an Escape that was meant for something
 * else lands on whatever has just appeared under it, so an ask takes no answer for its first moment. That moment
 * starts again when the ask moves (the docks stand on the bottom edge, so when one below goes the ask slides under the
 * pointer), when a question turns its page, and, for the keys, when the person comes back to the window. The second
 * press of a double click on a menu that lay over the ask does not count either. A key held down never answers, and a
 * letter typed at an ask goes to the message box. Each ask has a guard of its own.
 */
export function SignatureAsk(props: {
  kind: keyof typeof ANSWERS
  /** Brings it back when it is folded, and puts the focus where its answer starts. Without it the ask finds the place. */
  onShow?: () => void
  /** The page of a question: the next one's button stands where this one's was. */
  page?: number
  children: JSX.Element
}) {
  const [armed, setArmed] = createSignal(false)
  let root!: HTMLDivElement
  let timer: ReturnType<typeof setTimeout> | undefined
  // When the person came back to the window: what they press right then was for the one they left.
  let back = -WAIT_MS
  // The press under way began before the ask could be answered.
  let early = false
  let held = false
  // A Tab is on its way: the focus that comes with it was moved by the person.
  let tab = false
  // What the answer under way came from.
  let answer: HTMLElement | undefined
  let place: number[] | undefined
  // The last press on something else: a menu over the ask that closes with it leaves an answer on that spot.
  let other: { x: number; y: number; time: number } | undefined

  // Review brought the person here, and its press may have been a double one: until the wait is over nothing in the ask
  // takes a key, and no button answers, "Deny" of an ask to use the computer included.
  let called = false

  const wait = () => {
    if (armed()) called = false
    setArmed(false)
    clearTimeout(timer)
    timer = setTimeout(() => setArmed(true), WAIT_MS)
  }
  const settle = () => {
    const rect = root.firstElementChild?.getBoundingClientRect()
    if (!rect) return
    const next = [rect.left, rect.right, rect.bottom]
    const last = place
    // Measured from where it last stood still, so that a slow slide counts too.
    if (last && next.every((edge, index) => Math.abs(edge - last[index]!) < 1)) return
    place = next
    if (last) wait()
  }
  const keys = () => armed() && performance.now() - back >= WAIT_MS
  const editor = () =>
    root
      .closest('[data-component="session-composer-region"]')
      ?.querySelector<HTMLElement>('[data-component="prompt-input"]')
  const answers = (event: Event) =>
    event.target instanceof Element &&
    !!event.target.closest(called && props.kind === "computer" ? ANSWERS.permission : ANSWERS[props.kind])
  // The button that Enter or Space on `target` presses. An ask to use the computer takes Enter on its text as "allow".
  const pressedBy = (target: Element) =>
    target.closest(props.kind === "question" ? ANSWERS.question : ANSWERS.permission) ??
    (props.kind === "computer" ? root.querySelector('[data-slot="permission-footer-actions"] button:last-child') : null)
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }

  const onKey = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey
    // Any other key is meant: what follows it is too.
    if (event.key !== "Enter" && event.key !== " ") called = false
    if (called && !armed()) {
      // Not every browser takes a stopped Space for no click.
      early = event.key === " " && answers(event)
      return stop(event)
    }
    // Escape dismisses a question and the shortcut sends it, wherever the focus is in the dock.
    if (!keys() && (event.key === "Escape" || (mod && event.key === "Enter"))) return stop(event)
    if (mod && event.key === "Enter" && event.target instanceof HTMLElement) answer = event.target
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
    const press = event.key === "Enter" || event.key === " "
    if (press && event.repeat) return stop(event)
    // The Help drawer lies over the right of the chat and leaves it in use, so Tab reaches a button under it. The first
    // press brings the button into sight, and the wait keeps a second one from following it unread.
    const pressed = press && event.target instanceof Element ? pressedBy(event.target) : undefined
    if (pressed && !seen(pressed)) {
      // Not every browser takes a stopped Space for no click.
      early = event.key === " "
      closeSignatureOverlay("help-drawer")
      pressed.scrollIntoView({ block: "nearest" })
      wait()
      return stop(event)
    }
    // Space turns the page for someone who reads. On a button that got the focus by itself it was meant for that.
    if (press && answers(event)) early = !keys() || (event.key === " " && event.target === given)
    if (!press && event.key.length === 1 && !mod && !event.altKey) {
      editor()?.focus({ preventScroll: true })
      return
    }
    // An ask to use the computer takes Enter as "allow" whatever has the focus. Here a button means what it says.
    if (props.kind !== "computer" || event.key !== "Enter" || !(event.target instanceof HTMLButtonElement)) return
    stop(event)
    if (keys() && !mod && !event.altKey && !event.shiftKey) event.target.click()
  }
  const onPress = (event: PointerEvent) => {
    settle()
    if (!answers(event)) return
    const twice =
      !!other &&
      performance.now() - other.time < WAIT_MS &&
      Math.hypot(event.clientX - other.x, event.clientY - other.y) <
        (event.pointerType === "mouse" ? SPOT.mouse : SPOT.finger)
    early = !armed() || twice
  }
  const onClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element) || !answers(event)) return
    if (armed() && !early) {
      answer = event.target.closest("button") ?? undefined
      return
    }
    early = false
    stop(event)
  }

  const params = useParams()
  const serverSDK = useServerSDK()
  // A research plan is read from its question on. In the others the first button is the one that allows nothing.
  const start = () =>
    props.kind === "question"
      ? root.querySelector<HTMLElement>("textarea")
      : [...root.querySelectorAll<HTMLElement>(ANSWERS.permission)].find((button) => button.matches(":enabled"))
  provideAsk((href) => {
    if (!params.id) return false
    if (href && href !== sessionHref(ServerConnection.key(serverSDK().server), params.id)) return false
    openChat()
    // The ask has no box of its own (docks-session.css), what is in it has.
    if (!root.firstElementChild?.checkVisibility({ visibilityProperty: true })) return false
    wait()
    called = true
    // The person has gone to the ask, so after the wait a Space there is an answer.
    given = undefined
    const show = props.onShow ?? (() => start()?.focus({ preventScroll: true }))
    show()
    return true
  })

  wait()
  createEffect(on(() => props.page, wait, { defer: true }))
  makeEventListener(window, "focus", () => (back = performance.now()))
  makeEventListener(
    window,
    "keydown",
    (event) => (tab = event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey),
    { capture: true },
  )
  makeEventListener(window, "keyup", () => (tab = false), { capture: true })
  makeEventListener(
    window,
    "pointerdown",
    (event) => {
      if (event.target instanceof Node && root.contains(event.target)) return
      other = { x: event.clientX, y: event.clientY, time: performance.now() }
    },
    { capture: true },
  )
  // Let go somewhere else, an early press is over: no click comes of it. A finger that slides away is a cancel.
  makeEventListener(window, "pointerup", (event) => !answers(event) && (early = false), { capture: true })
  makeEventListener(window, "pointercancel", () => (early = false), { capture: true })
  onMount(() => {
    // Before anything inside hears of it, Solid's own handlers included.
    root.addEventListener("keydown", onKey, true)
    root.addEventListener("pointerdown", onPress, true)
    root.addEventListener("click", onClick, true)
    root.addEventListener("focusin", () => {
      held = true
      if (tab) given = undefined
    })
    root.addEventListener("focusout", (event) => {
      // While an answer is sent, the button or the field it came from is disabled and drops the focus: that is not
      // the person leaving.
      if (!(event.target instanceof Element && event.target.matches(":disabled"))) held = false
    })
    // Whatever moves the ask, one of the boxes it stands in changes its size.
    const size = new ResizeObserver(settle)
    for (let box = root.parentElement; box; box = box.parentElement) size.observe(box)
    // An answer that could not be sent turns the buttons on again: what it came from takes its focus back. One that was
    // sent does so too, until the ask goes, so the wait keeps a second one from following it.
    const failed = new MutationObserver(() => {
      if (!answer?.isConnected || answer.matches(":disabled")) return
      wait()
      if (held && document.activeElement === document.body) answer.focus()
      answer = undefined
    })
    failed.observe(root, { subtree: true, attributeFilter: ["disabled"] })
    onCleanup(() => {
      size.disconnect()
      failed.disconnect()
    })
  })
  // Answered, the ask goes and the focus with it: the message box takes the focus back.
  onCleanup(() => {
    clearTimeout(timer)
    const active = document.activeElement
    if (root.contains(active) || (held && (!active || active === document.body))) giveToBox(editor())
  })

  return (
    <div ref={root} data-vxs-ask={props.kind} data-armed={armed() ? "" : undefined}>
      {props.children}
    </div>
  )
}

/**
 * Whether a button is in sight: its middle, and beside Help, which a press puts away, all of it. Whatever else lies over
 * an edge stays there, so asking for all of it would lose every press. While the app starts, its splash screen lies over
 * everything.
 */
function seen(button: Element) {
  const rect = button.getBoundingClientRect()
  const corners = [
    [0.1, 0.2],
    [0.9, 0.2],
    [0.1, 0.8],
    [0.9, 0.8],
  ]
  const help = openSignatureOverlays().some((item) => item.id === "help-drawer")
  return [[0.5, 0.5], ...(help ? corners : [])].every(([across, down]) => {
    const top = document.elementFromPoint(rect.x + rect.width * across!, rect.y + rect.height * down!)
    return button.contains(top) || !!top?.closest("#vector-launch")
  })
}

/**
 * Whether an ask that comes up may take the focus to `button`, its first one. Never from anything in use: a control,
 * code, the terminal, a page. And not while that button is out of sight, as it is with the editor's agent column
 * closed: there an Enter would answer what nobody sees. A permission ask takes it only from nobody, not from the
 * transcript, where a person reads by the keyboard. A question, whose first button only picks an answer, also takes it from
 * the transcript and from an empty message box. The region around the docks says every ask to a screen reader.
 */
export function focusFree(button: Element | null | undefined) {
  if (!button || !seen(button)) return false
  const active = document.activeElement
  // A button that its own press turned off has dropped the focus: the person is still there, not gone.
  if (!active || active === document.body) return !(lastFocused?.isConnected && lastFocused.matches(":disabled"))
  if (button.matches(ANSWERS.permission)) return false
  if (active.matches("[data-vector-session-conversation] .scroll-view__viewport")) return true
  // Attached files are a draft too.
  return (
    active.matches('[data-component="prompt-input"]') &&
    !active.textContent?.trim() &&
    !active.closest('[data-vxs-composer="box"]')?.querySelector('[data-slot="attachments"]')
  )
}

/** What had the focus last, also before this session's page was opened. */
let lastFocused: Element | undefined
document.addEventListener("focusin", (event) => {
  lastFocused = event.target instanceof Element ? event.target : undefined
})

/** The button an ask put the focus on by itself, until the person has gone to the ask with Tab. */
let given: Element | undefined

/** Puts the focus on an ask's first button when nobody has it (FRAME 7.1.2). */
export function giveFocus(button: HTMLElement | null | undefined) {
  if (!focusFree(button)) return
  button?.focus({ preventScroll: true })
  given = button ?? undefined
}

/** The round or square mark in front of an answer. */
function Mark(props: { multi: boolean; picked: boolean; onClick?: (event: MouseEvent) => void }) {
  return (
    <span
      data-slot="mark"
      data-type={props.multi ? "checkbox" : "radio"}
      data-picked={props.picked}
      aria-hidden="true"
      onClick={props.onClick}
    >
      <Show when={props.multi} fallback={<span data-slot="dot" />}>
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
        </svg>
      </Show>
    </span>
  )
}

/** An ask in words, inside the region's alert. An open menu or dialog hides the page from a screen reader: then after it. */
export function SignatureSaid(props: { children: JSX.Element }) {
  const [heard, setHeard] = createSignal(false)
  let root!: HTMLSpanElement
  let timer: ReturnType<typeof setTimeout> | undefined
  const say = () => {
    if (!root.closest('[aria-hidden="true"], [inert]')) return setHeard(true)
    timer = setTimeout(say, 250)
  }
  onMount(say)
  onCleanup(() => clearTimeout(timer))
  return (
    <span ref={root}>
      <Show when={heard()}>{props.children}</Show>
    </span>
  )
}

/** Vector asks something: its questions one page at a time, answers to pick or type, then Submit or Dismiss. */
export function SignatureQuestionDock(props: ComponentProps<typeof SessionQuestionDock>) {
  const language = useLanguage()
  const dock = createQuestionDock({
    get request() {
      return props.request
    },
    onSubmit: () => props.onSubmit(),
    focusFirst: () => focusFree(root?.querySelector('[data-slot="question-option"]')),
  })
  const store = dock.store
  const textID = createUniqueId()
  const role = () => (dock.multi() ? "checkbox" : "radio")
  const placeholder = () => language.t("ui.question.custom.placeholder")
  let root: HTMLElement | undefined
  let field: HTMLTextAreaElement | undefined
  return (
    <SignatureAsk kind="question" page={store.tab} onShow={dock.restore}>
      <section
        ref={(el) => {
          root = el
          dock.setRoot(el)
        }}
        data-component="session-question-dock"
        data-vxs-composer="question"
        data-vxs-dock=""
        aria-label={language.t("vxs.composer.question.title")}
        onKeyDown={dock.nav}
      >
        <div data-slot="head">
          <DiamondGlyph />
          <span data-slot="title">{dock.summary()}</span>
          <Show when={dock.questions().length > 1}>
            <div data-slot="question-progress">
              <For each={dock.questions()}>
                {(_, index) => (
                  <button
                    type="button"
                    data-slot="question-progress-segment"
                    data-active={index() === store.tab}
                    data-answered={dock.answered(index())}
                    aria-label={`${language.t("ui.tool.questions")} ${index() + 1}`}
                    aria-current={index() === store.tab ? "step" : undefined}
                    title={`${language.t("ui.tool.questions")} ${index() + 1}`}
                    disabled={dock.sending()}
                    onClick={() => dock.jump(index())}
                  />
                )}
              </For>
            </div>
          </Show>
          <VxsIconButton
            data-turned={store.minimized ? "" : undefined}
            label={language.t(store.minimized ? "session.question.restore" : "session.question.minimize")}
            title={language.t(store.minimized ? "session.question.restore" : "session.question.minimize")}
            disabled={dock.sending()}
            onClick={store.minimized ? dock.restore : dock.minimize}
          >
            <SwitchGlyph />
          </VxsIconButton>
        </div>
        <div id={textID} data-slot="question-text" data-short={store.minimized ? "" : undefined}>
          {dock.question()?.question}
        </div>
        <Show when={!store.minimized}>
          <div data-slot="question-hint">
            {language.t(dock.multi() ? "ui.question.multiHint" : "ui.question.singleHint")}
          </div>
          <div data-slot="question-options" role={dock.multi() ? "group" : "radiogroup"} aria-labelledby={textID}>
            <For each={dock.options()}>
              {(option, index) => (
                <button
                  type="button"
                  ref={(el) => dock.setOption(index(), el)}
                  data-slot="question-option"
                  data-picked={dock.picked(option.label)}
                  role={role()}
                  aria-checked={dock.picked(option.label)}
                  disabled={dock.sending()}
                  onFocus={() => dock.onOptionFocus(index())}
                  onClick={() => dock.selectOption(index())}
                >
                  <Mark multi={dock.multi()} picked={dock.picked(option.label)} />
                  <span data-slot="question-option-main">
                    <span data-slot="option-label">
                      {/* What the agent put in backticks is code: a branch, a file, a command. */}
                      <For each={option.label.split(/`([^`]+)`/)}>
                        {(text, part) => (
                          <Show when={part() % 2} fallback={text}>
                            <span data-slot="code">{text}</span>
                          </Show>
                        )}
                      </For>
                    </span>
                    <Show when={option.description}>
                      <span data-slot="option-description">{option.description}</span>
                    </Show>
                  </span>
                </button>
              )}
            </For>
            <button
              type="button"
              ref={dock.setCustom}
              data-slot="question-option"
              data-custom="true"
              data-picked={dock.on()}
              role={role()}
              aria-checked={dock.on()}
              disabled={dock.sending()}
              onFocus={() => dock.onOptionFocus(dock.options().length)}
              onClick={() => {
                dock.customOpen()
                field?.focus()
              }}
            >
              {/* Its box takes the tick away again; the rest of the row opens what was typed. */}
              <Mark multi={dock.multi()} picked={dock.on()} onClick={dock.toggleCustomMark} />
              <span data-slot="question-option-main">
                <span data-slot="option-label">{language.t("ui.messagePart.option.typeOwnAnswer")}</span>
                <Show when={!dock.on()}>
                  <span data-slot="option-description" data-short="">
                    {dock.input() || placeholder()}
                  </span>
                </Show>
              </span>
            </button>
            <Show when={dock.on()}>
              <div data-slot="question-custom-input-wrap">
                <textarea
                  ref={(el) => {
                    field = el
                    // Picked just now it takes the focus; a page that comes back only shows what was typed.
                    if (store.editing) return dock.focusCustom(el)
                    setTimeout(() => dock.resizeInput(el), 0)
                  }}
                  data-slot="question-custom-input"
                  aria-label={language.t("vxs.composer.question.own")}
                  placeholder={placeholder()}
                  value={dock.input()}
                  rows={1}
                  disabled={dock.sending()}
                  onFocus={() => dock.setEditing(true)}
                  onBlur={() => dock.setEditing(false)}
                  onKeyDown={dock.customKey}
                  onInput={(event) => {
                    dock.customUpdate(event.currentTarget.value)
                    dock.resizeInput(event.currentTarget)
                  }}
                />
              </div>
            </Show>
          </div>
        </Show>
        <div data-slot="question-footer">
          <VxsButton kind="ghost" size={24} disabled={dock.sending()} onClick={dock.reject} aria-keyshortcuts="Escape">
            {language.t("ui.common.dismiss")}
          </VxsButton>
          <span data-slot="room" />
          <Show when={store.tab > 0}>
            <VxsButton kind="secondary" size={24} disabled={dock.sending()} onClick={dock.back}>
              {language.t("ui.common.back")}
            </VxsButton>
          </Show>
          <VxsButton
            kind={dock.last() ? "primary" : "secondary"}
            size={24}
            disabled={dock.sending()}
            onClick={dock.next}
            aria-keyshortcuts="Meta+Enter Control+Enter"
          >
            {language.t(dock.last() ? "ui.common.submit" : "ui.common.next")}
          </VxsButton>
        </div>
      </section>
    </SignatureAsk>
  )
}

/**
 * The ask before a tool runs, for every tool but a command (docks.tsx has that one). What it says and how it is
 * answered are today's dock, whole: only its look is this file's.
 */
export function SignatureToolAsk(props: ComponentProps<typeof SessionPermissionDock>) {
  const language = useLanguage()
  const computer = PermissionPolicy.handsAsk(props.request.permission)
  const site = () => siteAsk(props.request)
  const open = () => language.t(`vxs.browser.ask.${site()?.words ?? "site"}`, { site: "\u0001" }).split("\u0001")
  // The files an edit would change, in the sentence a command's question has.
  const edit = () => {
    const files = props.request.permission === "edit" ? props.request.patterns : []
    if (files.length === 0) return
    return language.t(files.length === 1 ? "vxs.composer.permission.edit.one" : "vxs.composer.permission.edit.other", {
      file: readable(files[0]),
      count: files.length,
      project: props.repository,
    })
  }
  let root!: HTMLElement
  // An ask to use the computer never takes the focus: it may come up while Vector is typing into another app.
  onMount(() => {
    if (!computer) giveFocus(root.querySelector<HTMLElement>('[data-slot="permission-footer-actions"] button'))
  })
  return (
    <SignatureAsk kind={computer ? "computer" : "permission"}>
      <section
        ref={root}
        data-vxs-composer="ask"
        data-vxs-dock=""
        aria-label={language.t("notification.permission.title")}
      >
        <SessionPermissionDock
          request={props.request}
          repository={props.repository}
          responding={props.responding}
          onDecide={props.onDecide}
          words={
            site() ? (
              <>
                <div data-slot="permission-open">
                  {open()[0]}
                  <strong>{site()?.site}</strong>
                  {open()[1]}
                </div>
                <div data-slot="permission-hint">
                  {language.t(site()?.words === "read" ? "vxs.browser.ask.read.hint" : "vxs.browser.ask.site.hint")}
                </div>
              </>
            ) : (
              edit() && <div data-slot="permission-hint">{edit()}</div>
            )
          }
        />
      </section>
    </SignatureAsk>
  )
}

/** What the mark in front of a todo says, for those who do not see it. */
const STATES = {
  pending: "vxs.composer.todo.pending",
  in_progress: "vxs.composer.todo.inProgress",
  completed: "vxs.composer.todo.completed",
  cancelled: "vxs.composer.todo.cancelled",
} as const
const isState = (status: string): status is keyof typeof STATES => status in STATES

/** The agent's todo list: how far it is and what it is on, then the list, which the head opens and closes. */
export function SignatureTodoDock(props: ComponentProps<typeof SessionTodoDock>) {
  const language = useLanguage()
  const summary = createTodoSummary(() => props.todos)
  const progress = () => language.t("session.todo.progress", { done: summary.done(), total: summary.total() })
  // The words fade while the region slides the dock open or shut.
  const fade = () => ({ opacity: Math.max(0, Math.min(1, props.dockProgress)) })
  return (
    <div data-component="session-todo-dock" data-vxs-composer="todo">
      <section data-vxs-dock="" aria-label={language.t("session.todo.title")}>
        <button
          type="button"
          data-action="session-todo-toggle"
          aria-expanded={!props.collapsed}
          title={props.collapsed ? props.expandLabel : props.collapseLabel}
          onClick={() => props.onToggle()}
        >
          <span data-slot="count" aria-label={progress()} style={fade()}>
            {progress()}
          </span>
          <span data-slot="session-todo-preview" style={fade()}>
            {summary.active()?.content}
          </span>
          <span
            data-action="session-todo-toggle-button"
            data-collapsed={props.collapsed ? "true" : "false"}
            data-turned={props.collapsed ? undefined : ""}
          >
            <SwitchGlyph />
          </span>
        </button>
        <Show when={!props.collapsed}>
          <ul data-slot="session-todo-list" style={fade()}>
            <For each={props.todos}>
              {(todo) => (
                <li data-state={todo.status} aria-current={todo.status === "in_progress" ? "step" : undefined}>
                  <Switch
                    fallback={
                      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                        <circle cx="6" cy="6" r="4.375" fill="none" stroke="currentColor" stroke-width="1.25" />
                      </svg>
                    }
                  >
                    <Match when={todo.status === "completed"}>
                      <ReadyGlyph />
                    </Match>
                    <Match when={todo.status === "in_progress"}>
                      <OrbitGlyph />
                    </Match>
                  </Switch>
                  <span>
                    {todo.content}
                    <span data-slot="state">{language.t(STATES[isState(todo.status) ? todo.status : "pending"])}</span>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </div>
  )
}

/** The messages a rewind took back, each with the way to bring it back. */
export function SignatureRevertDock(props: ComponentProps<typeof SessionRevertDock>) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(true)
  const tip = () => language.t(open() ? "session.revertDock.collapse" : "session.revertDock.expand")
  return (
    <section
      ref={keepKeyboard}
      data-component="session-revert-dock"
      data-vxs-composer="revert"
      data-vxs-dock=""
      aria-label={language.t("vxs.composer.revert.title")}
    >
      <button type="button" data-slot="toggle" aria-expanded={open()} title={tip()} onClick={() => setOpen(!open())}>
        <span data-slot="count">
          {language.t(
            props.items.length === 1 ? "session.revertDock.summary.one" : "session.revertDock.summary.other",
            {
              count: props.items.length,
            },
          )}
        </span>
        <span data-slot="preview">{open() ? "" : props.items[0]?.text}</span>
        <span data-slot="chevron" data-turned={open() ? undefined : ""}>
          <SwitchGlyph />
        </span>
      </button>
      <Show when={open()}>
        <div data-slot="list">
          <For each={props.items}>
            {(item) => (
              <div data-slot="row">
                <span data-slot="text" title={item.text}>
                  {item.text}
                </span>
                <VxsButton
                  kind="secondary"
                  size={24}
                  aria-label={language.t("vxs.composer.revert.restore", { text: item.text })}
                  disabled={props.disabled || !!props.restoring}
                  onClick={() => props.onRestore(item.id)}
                >
                  {language.t("session.revertDock.restore")}
                </VxsButton>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.note}>
        <p data-slot="note">{props.note}</p>
      </Show>
    </section>
  )
}

/** Subagents that stopped when Vector restarted: Resume all, or Dismiss. */
export function SignatureInterruptedDock(props: ComponentProps<typeof SessionInterruptedDock>) {
  const language = useLanguage()
  return (
    <section
      ref={keepKeyboard}
      data-component="session-interrupted-dock"
      data-vxs-composer="interrupted"
      data-vxs-dock=""
      aria-label={language.t("vxs.composer.interrupted.title")}
    >
      <VxsIcon name="warning" size={14} />
      <span data-slot="text" role="status">
        {language.t(
          props.count === 1 ? "session.interruptedDock.summary.one" : "session.interruptedDock.summary.other",
          { count: props.count },
        )}
      </span>
      <Show when={props.resumable > 0}>
        <VxsButton
          kind="secondary"
          size={24}
          disabled={props.resuming}
          aria-busy={props.resuming}
          onClick={() => props.onResumeAll()}
        >
          {language.t(props.resuming ? "backgroundTasks.interrupted.resuming" : "session.interruptedDock.resumeAll")}
        </VxsButton>
      </Show>
      <VxsButton kind="ghost" size={24} disabled={props.resuming} onClick={() => props.onDismiss()}>
        {language.t("session.interruptedDock.dismiss")}
      </VxsButton>
    </section>
  )
}
