// The three questions of Settings › Vector Local (U39A): a change that loosens it, Allow…, and the network log with its
// own question before it is erased. What each answer does is features/local's; nothing here decides anything.
import { Dialog } from "@kobalte/core/dialog"
import type { LocalSource, LocalStatus, VectorClient } from "@vectordevai/sdk/v2/client"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX, type ParentProps } from "solid-js"
import { useServerSync } from "@/context/server-sync"
import { useAllowSource, type Loosening } from "@/features/local/allow-dialog"
import {
  GUEST,
  LOG_TITLE,
  LOOSENING,
  NOT_LOGGED,
  SETTINGS,
  ZDR_GUEST,
  changesText,
  logDescription,
  logEmpty,
} from "@/features/local/local-model"
import { shortID, useEgressLog, type LogSetting } from "@/features/local/use-egress-log"
import { held } from "@/utils/resource"
import { useFrameContext } from "../../frame/frame-context"
import { curly } from "../curly"
import { SettingsSegmented } from "../parts"
import "./local.css"
import { keepFocus } from "./keep-focus"

/** A question that must be answered: no close button, and closing it any other way is Cancel. */
function Alert(
  props: ParentProps<{ class?: string; width: number; title: string; description: string; onCancel: () => void }> & {
    actions: JSX.Element
  },
) {
  const ctx = useFrameContext()
  return (
    <VxsDialog
      open
      width={props.width}
      class={`vxs-local-dialog ${props.class ?? ""}`}
      onOpenChange={(open: boolean) => {
        if (!open) props.onCancel()
      }}
    >
      <div
        data-vxs="dialog-header"
        // The dialog recipe has no alert variant; a question that must be answered is an alert dialog.
        ref={(element) => queueMicrotask(() => element.closest('[role="dialog"]')?.setAttribute("role", "alertdialog"))}
      >
        <div data-part="titles" data-alert="">
          <Dialog.Title data-part="title">{props.title}</Dialog.Title>
          <Dialog.Description data-part="description">{props.description}</Dialog.Description>
          {props.children}
        </div>
      </div>
      <VxsDialogFooter>
        <VxsButton kind="ghost" onClick={props.onCancel}>
          {ctx.t("vxs.settings.local.cancel")}
        </VxsButton>
        {props.actions}
      </VxsDialogFooter>
    </VxsDialog>
  )
}

/**
 * The question before a change that loosens Vector Local. `confirm` goes to the hooks that change it; only Apply answers
 * true, and leaving the page answers false.
 */
export function useLoosening() {
  const [asked, setAsked] = createSignal<Loosening & { answer: (apply: boolean) => void }>()
  const answer = (apply: boolean) => {
    const current = asked()
    setAsked(undefined)
    current?.answer(apply)
  }
  onCleanup(() => answer(false))
  return {
    asked,
    answer,
    confirm: (input: Loosening) =>
      new Promise<boolean>((resolve) => {
        answer(false)
        setAsked({ ...input, answer: resolve })
      }),
  }
}

export function LoosenDialog(props: { loosening: ReturnType<typeof useLoosening> }) {
  const ctx = useFrameContext()
  // The engine says "sets Web access to Ask"; the board says it in a sentence of its own.
  const loosens = (changes: readonly string[]) => {
    const web = changes.length === 1 && /^sets Web access to (.+)$/.exec(changes[0])?.[1]
    if (web) return ctx.t("vxs.settings.local.confirm.web", { choice: web })
    return curly(changesText(changes) || ctx.t("vxs.settings.local.confirm.more"))
  }
  return (
    <Show when={props.loosening.asked()} keyed>
      {(asked) => (
        <Alert
          width={440}
          class="vxs-local-loosen"
          title={LOOSENING}
          description={loosens(asked.changes)}
          onCancel={() => props.loosening.answer(false)}
          actions={
            <VxsButton kind="primary" onClick={() => props.loosening.answer(true)}>
              {ctx.t("vxs.settings.local.confirm.apply")}
            </VxsButton>
          }
        >
          <Show when={asked.warning}>{(warning) => <p data-part="warning">{curly(warning())}</p>}</Show>
        </Alert>
      )}
    </Show>
  )
}

export function AllowDialog(props: {
  source: LocalSource
  status: LocalStatus
  client: VectorClient
  onDone: (status?: LocalStatus) => void
  onClose: () => void
}) {
  const ctx = useFrameContext()
  const id = createUniqueId()
  const allow = useAllowSource(props)
  return (
    <VxsDialog
      open
      width={480}
      class="vxs-local-dialog vxs-local-allow"
      onOpenChange={(open: boolean) => {
        if (!open) props.onClose()
      }}
    >
      <VxsDialogHeader
        title={ctx.t("vxs.settings.local.allow.title", { service: allow.name() })}
        description={ctx.t(
          props.source.local === "ask-once" ? "vxs.settings.local.allow.asks" : "vxs.settings.local.allow.blocks",
        )}
        closeLabel={ctx.t("vxs.settings.local.allow.close", { service: allow.name() })}
        closeTitle={ctx.t("vxs.settings.local.close.title")}
      />
      <VxsDialogBody>
        <dl>
          <dt>{ctx.t("vxs.settings.local.allow.sends")}</dt>
          <dd>{curly(props.source.sends)}</dd>
          <dt>{ctx.t("vxs.settings.local.allow.to")}</dt>
          {/* Today's words: an entry covers every host the service reaches, which the bare host would not say. */}
          <dd data-part="hosts">{allow.hosts()}</dd>
          <dt>{ctx.t("vxs.settings.local.allow.why")}</dt>
          <dd>{curly(props.source.why)}</dd>
        </dl>
        <Show when={props.source.note}>{(note) => <p data-part="muted">{curly(note())}</p>}</Show>
        <Show when={allow.choices().always}>
          <label for={`${id}-reason`}>{ctx.t("vxs.settings.local.allow.reason")}</label>
          <textarea
            id={`${id}-reason`}
            rows={2}
            aria-describedby={`${id}-error`}
            data-invalid={allow.error() ? "" : undefined}
            value={allow.reason()}
            onInput={(event) => allow.write(event.currentTarget.value)}
          />
        </Show>
        <Show when={allow.choices().note}>{(note) => <p data-part="muted">{curly(note())}</p>}</Show>
        <p id={`${id}-error`} data-part="error" role="alert">
          {curly(allow.error())}
        </p>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" onClick={props.onClose}>
          {ctx.t("vxs.settings.local.cancel")}
        </VxsButton>
        <Show when={allow.choices().once}>
          <VxsButton kind="secondary" disabled={allow.pending()} onClick={() => void allow.once()}>
            {ctx.t("vxs.settings.local.allow.once")}
          </VxsButton>
        </Show>
        <Show when={allow.choices().always}>
          <VxsButton kind="primary" disabled={allow.pending()} onClick={() => void allow.always()}>
            {ctx.t("vxs.settings.local.allow.always")}
          </VxsButton>
        </Show>
      </VxsDialogFooter>
    </VxsDialog>
  )
}

const RESULT_TONE = { allow: "ready", block: "failed", ask: "needs" } as const

/**
 * "What Vector sent": the requests, newest first. Zero data retention keeps its requests in the same log, so while it
 * holds some, the words above the rows, a row's details and the question before Clear name both.
 */
export function NetworkLogDialog(props: {
  client: VectorClient
  sources?: readonly LocalSource[]
  retainDays: number
  /** The setting it is opened from; Vector Local when left out. */
  view?: LogSetting
  /** Opens with this session's requests, its subagents' and helpers'. */
  session?: string
  onClose: () => void
}) {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const id = createUniqueId()
  const log = useEgressLog({
    client: props.client,
    get sources() {
      return props.sources
    },
    keep: true,
    view: props.view,
    session: props.session,
  })
  // The log is read again every five seconds. A row is its request's id, so it stays where it is, with the focus in it.
  const rows = createMemo(() => new Map(log.rows().map((row) => [row.id, row])))
  const [open, setOpen] = createSignal<string>()
  const [erasing, setErasing] = createSignal(false)
  // The sessions this window knows already. A row must not open its repository for the name: with many repositories,
  // each one opened drops another.
  const sessionOf = (key?: string) => (key ? (serverSync().session.peek(key)?.title ?? shortID(key)) : undefined)
  return (
    <>
      <VxsDialog
        open
        width={880}
        class="vxs-local-dialog vxs-local-log"
        onOpenChange={(open: boolean) => {
          if (!open && !erasing()) props.onClose()
        }}
      >
        <VxsDialogHeader
          title={LOG_TITLE}
          description={logDescription(props.retainDays, log.settings())}
          closeLabel={ctx.t("vxs.settings.local.close", { title: LOG_TITLE })}
          closeTitle={ctx.t("vxs.settings.local.close.title")}
        />
        <Show when={!log.guest()} fallback={<p data-part="empty">{props.view === "zdr" ? ZDR_GUEST : GUEST}</p>}>
          <div data-part="toolbar" data-sessions={props.session ? "" : undefined}>
            <SettingsSegmented
              label={ctx.t("vxs.settings.local.log.result")}
              value={log.filter().result}
              options={[
                { value: "all", label: ctx.t("vxs.settings.local.log.all") },
                { value: "allowed", label: ctx.t("vxs.settings.local.log.allowed") },
                { value: "blocked", label: ctx.t("vxs.settings.local.log.blocked") },
              ]}
              onChange={(result) => log.setFilter((current) => ({ ...current, result }))}
            />
            <Show when={props.session}>
              {(session) => (
                <SettingsSegmented
                  label={ctx.t("vxs.settings.local.log.sessions")}
                  value={log.filter().session ? "one" : "all"}
                  options={[
                    { value: "one", label: ctx.t("vxs.settings.local.log.sessions.one") },
                    { value: "all", label: ctx.t("vxs.settings.local.log.sessions.all") },
                  ]}
                  onChange={(value) =>
                    log.setFilter((current) => ({ ...current, session: value === "one" ? session() : undefined }))
                  }
                />
              )}
            </Show>
            <VxsTextField
              type="search"
              icon="search"
              class="vxs-local-filter"
              aria-label={ctx.t("vxs.settings.local.log.filter")}
              placeholder={ctx.t("vxs.settings.local.log.filter")}
              autocomplete="off"
              spellcheck={false}
              value={log.filter().text}
              onInput={(event) => {
                const text = event.currentTarget.value
                log.setFilter((current) => ({ ...current, text }))
              }}
            />
            <span data-part="space" />
            <VxsButton size={24} onClick={() => void log.download("csv")}>
              {ctx.t("vxs.settings.local.log.csv")}
            </VxsButton>
            <VxsButton size={24} onClick={() => void log.download("jsonl")}>
              {ctx.t("vxs.settings.local.log.jsonl")}
            </VxsButton>
            <VxsButton kind="ghost" size={24} onClick={() => setErasing(true)}>
              {ctx.t("vxs.settings.local.log.clear")}
            </VxsButton>
            {/* As in today's log: which of the two settings decided, once both wrote to it. No board draws it, so it
                goes on a line of its own under the drawn ones. */}
            <Show when={log.both()}>
              <SettingsSegmented
                label={ctx.t("vxs.settings.local.log.setting")}
                value={log.filter().setting ?? "any"}
                options={[
                  { value: "any", label: ctx.t("vxs.settings.local.log.setting.any") },
                  { value: "local", label: SETTINGS.local },
                  { value: "zdr", label: SETTINGS.zdr },
                ]}
                onChange={(value) =>
                  log.setFilter((current) => ({ ...current, setting: value === "any" ? undefined : value }))
                }
              />
            </Show>
          </div>
          <Show when={log.notice()}>
            {(notice) => (
              <p data-part="notice" role="status">
                {notice()}
              </p>
            )}
          </Show>
          <Show when={log.error()}>
            {(error) => (
              <p data-part="notice" data-tone="error" role="alert">
                {curly(error())}
              </p>
            )}
          </Show>
          <Show when={log.failure()}>
            {(reason) => (
              <p data-part="notice" data-tone="error" role="alert">
                {curly(ctx.t("vxs.settings.local.log.failed", { reason: reason() }))}
              </p>
            )}
          </Show>
          <Show when={log.zdr()}>
            <p data-part="notice">{curly(NOT_LOGGED)}</p>
          </Show>
          <VxsDialogBody>
            {/* A log erased in another window takes the row that had the focus with it. */}
            <div ref={keepFocus}>
              <Show
                when={log.rows().length > 0}
                fallback={
                  <Show when={!log.failure() || log.all().length > 0}>
                    <p data-part="none" role="status">
                      {log.events.loading && !held(log.events)
                        ? ctx.t("vxs.settings.local.log.loading")
                        : log.all().length
                          ? ctx.t("vxs.settings.local.log.none")
                          : logEmpty(log.settings())}
                    </p>
                  </Show>
                }
              >
                <div role="table" aria-label={LOG_TITLE}>
                  <div role="row" data-part="columns">
                    <span role="columnheader">{ctx.t("vxs.settings.local.log.time")}</span>
                    <span role="columnheader">{ctx.t("vxs.settings.local.log.what")}</span>
                    <span role="columnheader">{ctx.t("vxs.settings.local.log.where")}</span>
                    <span role="columnheader">{ctx.t("vxs.settings.local.log.session")}</span>
                    <span role="columnheader">{ctx.t("vxs.settings.local.log.result")}</span>
                  </div>
                  <For each={[...rows().keys()]}>
                    {(key) => (
                      <Show when={rows().get(key)}>
                        {(row) => (
                          <div role="row" data-decision={row().decision}>
                            <span role="cell" data-part="time">
                              {row().time}
                            </span>
                            <span role="cell" data-part="what">
                              {/* The size, the answer's size and the rule, which the board leaves out, are one press away. */}
                              <button
                                type="button"
                                aria-expanded={open() === row().id}
                                aria-controls={`${id}-${row().id}`}
                                onClick={() => setOpen((current) => (current === row().id ? undefined : row().id))}
                              >
                                {row().what}
                              </button>
                              <Show when={row().task}>{(task) => <small>{task()}</small>}</Show>
                              <Show when={row().carried}>{(carried) => <small>{carried()}</small>}</Show>
                              <Show when={row().code}>{(code) => <small data-mono="">{code()}</small>}</Show>
                            </span>
                            <span role="cell" data-part="where">
                              <span data-part="host" title={row().host}>
                                {row().host}
                              </span>
                              <small>{row().where}</small>
                            </span>
                            <span role="cell" data-part="session" title={sessionOf(row().session)}>
                              {sessionOf(row().session) ?? "–"}
                            </span>
                            <span role="cell" data-part="result" data-tone={RESULT_TONE[row().decision]}>
                              <span data-part="dot" aria-hidden="true" />
                              {row().result}
                            </span>
                            <Show when={open() === row().id}>
                              <span role="cell" data-part="details" id={`${id}-${row().id}`}>
                                {curly(
                                  ctx.t("vxs.settings.local.log.details", {
                                    sent: row().sent,
                                    received: row().received,
                                    reason: [row().reason, row().also].filter(Boolean).join(" · "),
                                  }),
                                )}
                                <Show when={log.both()}>
                                  {` · ${ctx.t("vxs.settings.local.log.decided", { by: row().decidedBy })}`}
                                </Show>
                              </span>
                            </Show>
                          </div>
                        )}
                      </Show>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </VxsDialogBody>
        </Show>
      </VxsDialog>
      <Show when={erasing()}>
        <Alert
          width={420}
          title={ctx.t("vxs.settings.local.log.erase")}
          description={ctx.t(log.zdr() ? "vxs.settings.local.log.erase.both" : "vxs.settings.local.log.erase.text")}
          onCancel={() => setErasing(false)}
          actions={
            <VxsButton
              kind="danger"
              onClick={() => {
                setErasing(false)
                void log.clear()
              }}
            >
              {ctx.t("vxs.settings.local.log.erase.action")}
            </VxsButton>
          }
        />
      </Show>
    </>
  )
}
