// The docks over the message box that the SessionTools board draws (U34C): a question from Vector, the ask before any
// tool but a command, the agent's todos, the messages a rewind took back and the subagents a restart stopped. They
// only draw: what they show and what they do stay in pages/session/composer. docks.tsx has the work line, the ask
// before a command, and the queue. The look is in docks-session.css.

import {
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  type ComponentProps,
  type JSX,
} from "solid-js"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import type { SessionInterruptedDock } from "@/pages/session/composer/session-interrupted-dock"
import { SessionPermissionDock } from "@/pages/session/composer/session-permission-dock"
import { createQuestionDock, type SessionQuestionDock } from "@/pages/session/composer/session-question-dock"
import type { SessionRevertDock } from "@/pages/session/composer/session-revert-dock"
import { createTodoSummary, type SessionTodoDock } from "@/pages/session/composer/session-todo-dock"
import { DiamondGlyph, OrbitGlyph } from "@/signature/sidebar/glyphs"
import { ReadyGlyph, SwitchGlyph } from "@/signature/sidebar/tree/glyphs"
import { useLanguage } from "@/context/language"

/** How long an ask stands before it can be answered: the wait an ask to use the computer has had all along. */
const WAIT_MS = 700

/** The buttons that answer an ask. An ask to use the computer has its own wait, and its Deny works at once. */
const ANSWERS = {
  question: '[data-slot="question-footer"] button',
  permission: '[data-slot="actions"] button, [data-slot="permission-footer-actions"] button',
  computer: undefined,
}

/**
 * Around every ask, so that none is answered by accident. A click, an Enter or an Escape that was meant for something
 * else lands on whatever has just appeared under it, so an ask takes no answer for its first moment, or until Tab
 * says that the keyboard is meant for it. A key held down never answers, and a letter typed at an ask goes to the
 * message box. Each ask gets a guard of its own, so one that takes another's place starts to wait again.
 */
export function SignatureAsk(props: { kind: keyof typeof ANSWERS; children: JSX.Element }) {
  const [armed, setArmed] = createSignal(false)
  // Someone answering one ask keeps their place when another arrives.
  const before = document.activeElement
  let root!: HTMLDivElement
  // The press under way began before the ask could be answered.
  let early = false
  let held = false
  const timer = setTimeout(() => setArmed(true), WAIT_MS)
  onCleanup(() => clearTimeout(timer))

  const editor = () =>
    root
      .closest('[data-component="session-composer-region"]')
      ?.querySelector<HTMLElement>('[data-component="prompt-input"]')
  const answers = (event: Event) => {
    const selector = ANSWERS[props.kind]
    return !!selector && event.target instanceof Element && !!event.target.closest(selector)
  }
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (event.key === "Tab") {
      setArmed(true)
      return
    }
    const mod = event.ctrlKey || event.metaKey
    // Escape dismisses a question and the shortcut sends it, wherever the focus is in the dock.
    if (!armed() && (event.key === "Escape" || (mod && event.key === "Enter"))) return stop(event)
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
    const press = event.key === "Enter" || event.key === " "
    if (press && event.repeat) return stop(event)
    if (press && answers(event)) early = !armed()
    if (!press && event.key.length === 1 && !mod && !event.altKey) {
      editor()?.focus({ preventScroll: true })
      return
    }
    // An ask to use the computer takes Enter as "allow" whatever has the focus. Here a button means what it says.
    if (props.kind !== "computer" || event.key !== "Enter" || !(event.target instanceof HTMLButtonElement)) return
    stop(event)
    if (armed() && !mod && !event.altKey && !event.shiftKey) event.target.click()
  }
  const onPress = (event: PointerEvent) => {
    if (answers(event)) early = !armed()
  }
  const onClick = (event: MouseEvent) => {
    if (!answers(event) || (armed() && !early)) return
    early = false
    stop(event)
  }

  onMount(() => {
    // Before anything inside hears of it, Solid's own handlers included.
    root.addEventListener("keydown", onKey, true)
    root.addEventListener("pointerdown", onPress, true)
    root.addEventListener("click", onClick, true)
    root.addEventListener("focusin", () => (held = true))
    root.addEventListener("focusout", (event) => {
      // A pressed button that turns disabled drops the focus, and so does another window in front.
      if (event.target instanceof HTMLButtonElement && event.target.disabled) return
      if (document.hasFocus()) held = false
    })
    if (!(before instanceof HTMLElement) || !before.closest("[data-vxs-ask]")) return
    queueMicrotask(() => {
      if (before.isConnected) before.focus({ preventScroll: true })
    })
  })
  // Answered, the ask goes and the focus with it: the message box takes the focus back.
  onCleanup(() => {
    const active = document.activeElement
    if (root.contains(active) || (held && (!active || active === document.body)))
      editor()?.focus({ preventScroll: true })
  })

  return (
    <div ref={root} data-vxs-ask={props.kind} data-armed={armed() ? "" : undefined}>
      {props.children}
    </div>
  )
}

/** Someone with a draft in a field, inside a dialog or a menu, or answering another ask keeps the focus. */
function focusFree() {
  const active = document.activeElement
  if (active?.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-vxs-ask]')) return false
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return false
  return !(active instanceof HTMLElement && active.isContentEditable && active.textContent?.trim())
}

/** The round or square mark in front of an answer. */
function Mark(props: { multi: boolean; picked: boolean }) {
  return (
    <span data-slot="mark" data-type={props.multi ? "checkbox" : "radio"} data-picked={props.picked} aria-hidden="true">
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

/** Vector asks something: its questions one page at a time, answers to pick or type, then Submit or Dismiss. */
export function SignatureQuestionDock(props: ComponentProps<typeof SessionQuestionDock>) {
  const language = useLanguage()
  const dock = createQuestionDock({
    get request() {
      return props.request
    },
    onSubmit: () => props.onSubmit(),
    focusFirst: focusFree,
  })
  const store = dock.store
  const textID = createUniqueId()
  const role = () => (dock.multi() ? "checkbox" : "radio")
  const placeholder = () => language.t("ui.question.custom.placeholder")
  let field: HTMLTextAreaElement | undefined
  return (
    <SignatureAsk kind="question">
      <section
        ref={dock.setRoot}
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
                dock.customToggle()
                if (dock.on()) field?.focus()
              }}
            >
              <Mark multi={dock.multi()} picked={dock.on()} />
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
          <VxsButton
            kind="ghost"
            size={24}
            disabled={dock.sending()}
            onClick={dock.reject}
            aria-keyshortcuts="Escape"
          >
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
  let root!: HTMLElement
  // The first button takes the focus (FRAME 7.1.2). An ask to use the computer never does: it may come up while Vector
  // is typing into another app.
  onMount(() => {
    if (computer || !focusFree()) return
    root.querySelector<HTMLElement>('[data-slot="permission-footer-actions"] button')?.focus({ preventScroll: true })
  })
  return (
    <SignatureAsk kind={computer ? "computer" : "permission"}>
      <section
        ref={root}
        data-vxs-composer="ask"
        data-vxs-dock=""
        aria-label={language.t("notification.permission.title")}
      >
        <SessionPermissionDock request={props.request} responding={props.responding} onDecide={props.onDecide} />
      </section>
    </SignatureAsk>
  )
}

/** The agent's todo list: how far it is and what it is on, then the list, which the head opens and closes. */
export function SignatureTodoDock(props: Omit<ComponentProps<typeof SessionTodoDock>, "dockProgress">) {
  const language = useLanguage()
  const summary = createTodoSummary(() => props.todos)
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
          <span data-slot="count">
            {language.t("session.todo.progress", { done: summary.done(), total: summary.total() })}
          </span>
          <span data-slot="session-todo-preview">{summary.active()?.content}</span>
          <span
            data-action="session-todo-toggle-button"
            data-collapsed={props.collapsed ? "true" : "false"}
            data-turned={props.collapsed ? undefined : ""}
          >
            <SwitchGlyph />
          </span>
        </button>
        <Show when={!props.collapsed}>
          <ul data-slot="session-todo-list">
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
                  <span>{todo.content}</span>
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
      data-component="session-revert-dock"
      data-vxs-composer="revert"
      data-vxs-dock=""
      aria-label={language.t("vxs.composer.revert.title")}
    >
      <button type="button" data-slot="toggle" aria-expanded={open()} title={tip()} onClick={() => setOpen(!open())}>
        <span data-slot="count">
          {language.t(props.items.length === 1 ? "session.revertDock.summary.one" : "session.revertDock.summary.other", {
            count: props.items.length,
          })}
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
