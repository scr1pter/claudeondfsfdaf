import { createEffect, createMemo, createSignal, For, on, Show, type JSX } from "solid-js"
import { PreviewReport } from "@vectordevai/core/preview-report"
import { Icon } from "@vectordevai/ui/icon"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { useLanguage } from "@/context/language"
import { shortAddress, shortLocation } from "./preview-inspect-model"

// A message this long is shown by its start until the user asks for the rest.
const LONG = 220

/** What went wrong on the page in Preview, newest first. It pushes the page down: the page itself paints over any menu. */
export function PreviewErrorList(props: {
  issues: readonly PreviewReport.Issue[]
  page: string
  /** The errors the message being written already carries. */
  added: ReadonlySet<string>
  /** What a panel with its own rules for sending gives each button that sends. */
  way?: (own: { disabled?: boolean }) => JSX.ButtonHTMLAttributes<HTMLButtonElement>
  onSend: (issue: PreviewReport.Issue) => void
  onSendAll: () => void
  onClear: () => void
  onClose: () => void
}) {
  const language = useLanguage()
  const refs: { close?: HTMLButtonElement } = {}
  // An error that happens again is the newest one again. While the pointer or the keyboard is in the list the rows
  // keep their order, so none moves away as it is reached for.
  const [held, setHeld] = createSignal({ pointer: false, focus: false })
  const ids = createMemo<string[]>((before) => {
    const now = props.issues.map((issue) => issue.id)
    if (!held().pointer && !held().focus) return now
    return [...now.filter((id) => !before.includes(id)), ...before.filter((id) => now.includes(id))]
  }, [])
  const byID = createMemo(() => new Map(props.issues.map((issue) => [issue.id, issue])))
  // What had the focus goes with the errors, when they are cleared or the page moves on.
  createEffect(
    on(
      () => props.issues.length === 0,
      (empty) => {
        if (empty && document.activeElement === document.body) refs.close?.focus({ preventScroll: true })
      },
      { defer: true },
    ),
  )

  return (
    <section
      data-component="preview-errors"
      aria-label={language.t("preview.errors.title")}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        props.onClose()
      }}
    >
      <header>
        <h2>{language.t("preview.errors.title")}</h2>
        <Show when={props.issues.length > 0}>
          <ButtonV2
            size="small"
            variant="outline"
            data-action="preview-errors-send-all"
            {...sending(
              props.way,
              props.issues.every((issue) => props.added.has(issue.id)),
            )}
            onClick={() => props.onSendAll()}
          >
            {language.t("preview.errors.sendAll")}
          </ButtonV2>
          <ButtonV2
            size="small"
            variant="ghost"
            data-action="preview-errors-clear"
            onClick={() => {
              refs.close?.focus({ preventScroll: true })
              props.onClear()
            }}
          >
            {language.t("common.clear")}
          </ButtonV2>
        </Show>
        <button
          ref={refs.close}
          type="button"
          data-action="preview-errors-close"
          aria-label={language.t("preview.errors.hide")}
          title={language.t("common.close")}
          onClick={() => props.onClose()}
        >
          <Icon name="close-small" size="small" />
        </button>
      </header>
      <Show
        when={props.issues.length > 0}
        fallback={<p data-slot="preview-errors-empty">{language.t("preview.errors.empty")}</p>}
      >
        {/* Focusable, so the keyboard can scroll it. */}
        <ol
          tabIndex={0}
          aria-label={language.t("preview.errors.list")}
          onPointerEnter={() => setHeld((now) => ({ ...now, pointer: true }))}
          onPointerLeave={() => setHeld((now) => ({ ...now, pointer: false }))}
          onFocusIn={() => setHeld((now) => ({ ...now, focus: true }))}
          onFocusOut={() => setHeld((now) => ({ ...now, focus: false }))}
        >
          <For each={ids()}>
            {(id) => (
              <Show when={byID().get(id)}>
                {(issue) => (
                  <Row
                    issue={issue()}
                    page={props.page}
                    added={props.added.has(id)}
                    way={props.way}
                    onSend={() => props.onSend(issue())}
                  />
                )}
              </Show>
            )}
          </For>
        </ol>
      </Show>
    </section>
  )
}

type Way = Parameters<typeof PreviewErrorList>[0]["way"]
const sending = (way: Way, disabled: boolean) => way?.({ disabled }) ?? { disabled }

function Row(props: { issue: PreviewReport.Issue; page: string; added: boolean; way?: Way; onSend: () => void }) {
  const language = useLanguage()
  const [whole, setWhole] = createSignal(false)
  const failure = () => (props.issue.kind === "request" ? props.issue : undefined)
  const thrown = () => (props.issue.kind === "console" ? props.issue : undefined)
  const message = () => thrown()?.message ?? ""
  const long = () => message().length > LONG || message().split("\n").length > 3
  const name = () => {
    const request = failure()
    if (!request) return message().slice(0, 120)
    return `${request.method} ${shortAddress(request.url, props.page)}`
  }
  return (
    <li data-kind={props.issue.kind}>
      <div data-slot="preview-error-what">
        <Show when={failure()}>
          {(request) => (
            <p data-slot="preview-error-request" title={request().url}>
              <b>{request().method}</b> {shortAddress(request().url, props.page)}
            </p>
          )}
        </Show>
        <Show when={thrown()}>
          <p data-slot="preview-error-message" data-cut={(long() && !whole()) || undefined}>
            {message()}
          </p>
        </Show>
        <p data-slot="preview-error-about">
          <span data-slot="preview-error-kind">
            {language.t(failure() ? "preview.errors.request" : "preview.errors.console")}
          </span>
          <Show when={failure()}>
            {(request) => <span data-slot="preview-error-outcome">{ending(request())}</span>}
          </Show>
          <Show when={failure()?.durationMs !== undefined}>
            <span>{language.t("preview.errors.duration", { count: failure()?.durationMs ?? 0 })}</span>
          </Show>
          <Show when={thrown()?.location}>
            {(location) => <span title={location()}>{shortLocation(location())}</span>}
          </Show>
          <time datetime={new Date(props.issue.at).toISOString()}>
            {new Date(props.issue.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </time>
          <Show when={props.issue.count > 1}>
            <span>{language.t("preview.errors.times", { count: props.issue.count })}</span>
          </Show>
          <Show when={long()}>
            <button
              type="button"
              data-action="preview-error-more"
              aria-expanded={whole()}
              onClick={() => setWhole((value) => !value)}
            >
              {language.t(whole() ? "preview.errors.less" : "preview.errors.more")}
            </button>
          </Show>
        </p>
      </div>
      <ButtonV2
        size="small"
        variant="ghost"
        data-action="preview-error-send"
        {...sending(props.way, false)}
        // Not disabled once sent, so the keyboard keeps its place in the list.
        aria-disabled={props.added}
        aria-label={language.t(props.added ? "preview.errors.sentNamed" : "preview.errors.sendNamed", { name: name() })}
        onClick={() => {
          if (!props.added) props.onSend()
        }}
      >
        {language.t(props.added ? "preview.errors.sent" : "preview.errors.send")}
      </ButtonV2>
    </li>
  )

  function ending(request: PreviewReport.RequestIssue) {
    if (request.status !== undefined) return String(request.status)
    if (request.error) return language.t("preview.errors.noAnswerWhy", { error: request.error.replace(/^net::/, "") })
    return language.t("preview.errors.noAnswer")
  }
}
