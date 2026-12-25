// Documents: what the user added and what Vector read of the repository's own docs, what of it needs a look, the
// helpers that ask a model, the research kept here, and the local model that searches by meaning.
import type { MemoryDocument, VectorClient } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsMenuItem, VxsMenuSeparator } from "@vectordevai/ui/signature/recipes/menu"
import { createEffect, createMemo, createSignal, For, on, Show, untrack } from "solid-js"
import {
  addedLabel,
  approvable,
  DOCUMENT_ACCEPT,
  documentMeta,
  DROP,
  FORGET,
  forgottenLabel,
  KEEP_ORIGINALS,
  needsLook,
  pausable,
  POLL,
  polling,
  precheck,
  refusal,
  refusalLabel,
  reindexable,
  REPOSITORY_DOCS,
  replaceable,
  resumable,
  reviewRows,
  statusLabel,
  statusTone,
  steps,
  uploadMode,
  visibilityLabel,
  warningLabel,
  type ReviewRow,
} from "@/components/settings-v2/memory-documents-model"
import { ServerConnection } from "@/context/server"
import { SettingsSwitch } from "../../settings/parts"
import { useBrain } from "./brain"
import { DocumentPage } from "./document"
import { typographic } from "./format"
import { Helpers } from "./helpers"
import { Action, Caption, Confirm, Diamond, Gate, Glyph, More, OwnerRow, Tag, Unseen } from "./parts"
import { createOnce, keepFocus, lost, useHandOver, usePolling } from "./read"
import { Research } from "./research"
import { SearchModel } from "./search-model"

/** Held parts and suggestions the engine lists at most (REVIEW in its brain/knowledge.ts). */
const LISTED = 200

/** The engine and repository something was given to: what was dropped goes there, whatever is open by then. */
type Place = { client: VectorClient; builtin: boolean }
type Note = { id: number; text: string; again?: { file: File; place: Place } }

/** `again` counts the presses on the lit tab. */
export default function DocumentsTab(props: { again: number }) {
  const [open, setOpen] = createSignal<{ id: string; review: boolean }>()
  const [from, setFrom] = createSignal<string>()
  createEffect(
    on(
      () => props.again,
      () => {
        setFrom(untrack(open)?.id ?? untrack(from))
        setOpen(undefined)
      },
      { defer: true },
    ),
  )
  return (
    <Show
      when={open()}
      keyed
      fallback={<Documents from={from()} onOpen={(id, review = false) => setOpen({ id, review })} />}
    >
      {(shown) => (
        <DocumentPage
          documentID={shown.id}
          review={shown.review}
          onBack={() => {
            setFrom(shown.id)
            setOpen(undefined)
          }}
        />
      )}
    </Show>
  )
}

function Documents(props: { from?: string; onOpen: (id: string, review?: boolean) => void }) {
  const brain = useBrain()
  const t = brain.t
  const [tick, setTick] = createSignal(0)
  const [notes, setNotes] = createSignal<Note[]>([])
  const [over, setOver] = createSignal(false)
  const [sending, setSending] = createSignal(0)
  const busy = () => sending() > 0
  let root: HTMLDivElement | undefined
  const picker: {
    add?: HTMLInputElement
    replace?: HTMLInputElement
    target?: { document: MemoryDocument; place: Place }
    next: number
    queue: Promise<unknown>
  } = { next: 0, queue: Promise.resolve() }
  const list = brain.read(
    (client) => (brain.directory() ? client.memory.documents.list({}, { throwOnError: false }) : undefined),
    { tick },
  )
  const looks = brain.read(
    (client) => (brain.directory() ? client.memory.review.list({}, { throwOnError: false }) : undefined),
    { tick },
  )
  // An engine that does not know this list may answer with something else: that must not take the window down.
  const looked = () => (Array.isArray(looks.value) ? looks.value : [])
  usePolling(
    createMemo(() => polling(list.value)),
    createMemo(() => list.pending() || looks.pending()),
    POLL,
    () => setTick((value) => value + 1),
  )
  const shown = createMemo(() => (list.value?.documents ?? []).filter((document) => document.status !== "superseded"))
  // Conflicts, drift and held parts. A model's suggestions are not repeated here: their document's row counts them.
  const rows = createMemo(() =>
    reviewRows(looked().filter((item) => item.kind !== "held" || item.detail.suggested !== true)),
  )
  // The engine's own count on a document is of its held passages, so suggestions are counted from the review list.
  const suggestions = createMemo(() => {
    const held = looked().filter((item) => item.kind === "held" && item.detail.type !== "document")
    const documents = held.flatMap((item) =>
      item.detail.suggested === true && typeof item.detail.document === "string" ? [item.detail.document] : [],
    )
    return {
      over: held.length >= LISTED,
      count: (id: string) => documents.filter((document) => document === id).length,
    }
  })
  // Back from a document that was forgotten or rejected: there is no row to return to, so the heading takes the focus.
  const back = { due: !!props.from }
  createEffect(() => {
    if (!back.due || !list.value) return
    back.due = false
    if (shown().some((document) => document.id === props.from)) return
    setTimeout(() => {
      if (lost()) root?.querySelector<HTMLElement>('[data-section="vxs.brain.section.documents"] h2')?.focus()
    })
  })
  // When the review list cannot be read, the documents themselves still say what they hold.
  const unlisted = () => {
    const failed = looks.state() !== "ready" && looks.state() !== "loading"
    return failed && !looks.value ? needsLook(shown()) : []
  }
  const settings = () => brain.settings()
  const ready = () => brain.settingsState() === "ready"

  const note = (input: Omit<Note, "id">) => setNotes((all) => [{ ...input, id: ++picker.next }, ...all].slice(0, 6))
  const here = (): Place | undefined => {
    const client = brain.client()
    if (!client) return undefined
    return { client, builtin: !!brain.server.current && ServerConnection.builtin(brain.server.current) }
  }
  const send = async (place: Place, file: File, replace = false) => {
    const refused = precheck(file)
    if (refused) return note({ text: refused })
    const path = brain.platform.getPathForFile?.(file) || undefined
    const result = await (
      uploadMode({ builtin: place.builtin, path }) === "path" && path
        ? place.client.memory.documents.path({ path, replace }, { throwOnError: false })
        : place.client.memory.documents.upload({ file, replace: replace ? "true" : "false" }, { throwOnError: false })
    ).catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (result.data) {
      brain.say(typographic(addedLabel(result.data, file.name)))
      brain.refresh()
      return
    }
    const why = refusal(result.error)
    note({
      text: typographic(refusalLabel(why.reason, why.message, file.name)),
      ...(why.reason === "version" ? { again: { file, place } } : {}),
    })
  }
  // One at a time, in the order they were dropped, whatever is dropped while others are on their way.
  const add = (files: readonly File[]) => {
    const place = here()
    if (!place) return
    setSending((count) => count + files.length)
    picker.queue = files.reduce<Promise<unknown>>(
      (before, file) => before.then(() => send(place, file)).finally(() => setSending((count) => count - 1)),
      picker.queue,
    )
  }

  return (
    <div
      ref={(element) => (root = element)}
      data-brain="drop"
      data-over={over() ? "" : undefined}
      onDragOver={(event) => {
        // Always taken here: elsewhere the window would open the file, or attach it to the message.
        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer) event.dataTransfer.dropEffect = brain.directory() ? "copy" : "none"
        if (!brain.directory()) return
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setOver(false)
        if (!brain.directory()) return brain.fail(t("vxs.brain.documents.noRepository"))
        add(Array.from(event.dataTransfer?.files ?? []))
      }}
    >
      <div data-brain="intro">
        <p title={DROP.formats}>{over() ? DROP.over : t("vxs.brain.documents.text")}</p>
        <Action
          size={28}
          data-plus=""
          title={DROP.formats}
          disabled={busy() || !brain.directory()}
          onClick={() => picker.add?.click()}
        >
          <Glyph name="plus" />
          {t(busy() ? "vxs.brain.documents.adding" : "vxs.brain.documents.add")}
        </Action>
        <input
          ref={(element) => (picker.add = element)}
          type="file"
          multiple
          hidden
          accept={DOCUMENT_ACCEPT}
          aria-label={t("vxs.brain.documents.add")}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ""
            add(files)
          }}
        />
        <input
          ref={(element) => (picker.replace = element)}
          type="file"
          hidden
          aria-label={t("vxs.brain.documents.replace.file")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            const target = picker.target
            event.currentTarget.value = ""
            picker.target = undefined
            // The same name keeps it in the same line of versions.
            if (file && target)
              void send(target.place, new File([file], target.document.name, { type: file.type }), true)
          }}
        />
      </div>
      <OwnerRow
        title={<span title={typographic(REPOSITORY_DOCS)}>{t("vxs.brain.documents.repository")}</span>}
        description={
          <>
            {t(
              (settings()?.repositoryDocs ?? true)
                ? "vxs.brain.documents.repository.on"
                : "vxs.brain.documents.repository.off",
            )}
            <Unseen>{typographic(REPOSITORY_DOCS)}</Unseen>
          </>
        }
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={settings()?.repositoryDocs ?? true}
            disabled={!ready()}
            onChange={(repositoryDocs) =>
              void brain.configure(
                { repositoryDocs },
                t(
                  repositoryDocs ? "vxs.brain.documents.repository.on.done" : "vxs.brain.documents.repository.off.done",
                ),
              )
            }
          />
        )}
      </OwnerRow>
      <OwnerRow
        title={<span title={KEEP_ORIGINALS}>{t("vxs.brain.documents.copies")}</span>}
        description={
          <>
            {t(settings()?.keepOriginals ? "vxs.brain.documents.copies.on" : "vxs.brain.documents.copies.off")}
            <Unseen>{KEEP_ORIGINALS}</Unseen>
          </>
        }
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={settings()?.keepOriginals ?? false}
            disabled={!ready()}
            onChange={(keepOriginals) =>
              void brain.configure(
                { keepOriginals },
                t(keepOriginals ? "vxs.brain.documents.copies.on" : "vxs.brain.documents.copies.off.done"),
              )
            }
          />
        )}
      </OwnerRow>
      <Show when={list.value?.worker?.mode === "in-process"}>
        <p data-brain="warning">
          {t("vxs.brain.documents.worker")}
          <Show when={list.value?.worker?.reason}>{(reason) => <> {reason()}</>}</Show>
        </p>
      </Show>
      <div role="alert">
        <For each={notes()}>
          {(item) => (
            <div data-brain="failed" data-spaced="">
              <p>{item.text}</p>
              <Show when={item.again}>
                {(again) => (
                  <Action
                    onClick={() => {
                      const next = again()
                      setNotes((all) => all.filter((other) => other.id !== item.id))
                      void send(next.place, next.file, true)
                    }}
                  >
                    {t("vxs.brain.documents.version")}
                  </Action>
                )}
              </Show>
              <Action kind="ghost" onClick={() => setNotes((all) => all.filter((other) => other.id !== item.id))}>
                {t("vxs.brain.dismiss")}
              </Action>
            </div>
          )}
        </For>
      </div>

      <Show when={rows().length > 0 || unlisted().length > 0}>
        <h3 data-brain="caption" title={t("vxs.brain.documents.look.text")}>
          {t("vxs.brain.documents.look")}
        </h3>
        <div data-brain="list" data-strong="">
          <For each={rows()}>{(row) => <LookRow row={row} onOpen={props.onOpen} />}</For>
          <For each={unlisted()}>
            {(item) => (
              <article data-brain="item" aria-label={item.title}>
                <div data-brain="row" data-waiting="">
                  <Diamond />
                  <div data-part="text">
                    <div data-part="title">{item.title}</div>
                    <div data-part="meta">{typographic(item.text)}</div>
                  </div>
                  <Action onClick={() => props.onOpen(item.document)}>{t("vxs.brain.open")}</Action>
                </div>
              </article>
            )}
          </For>
        </div>
      </Show>

      <Caption title="vxs.brain.section.documents" />
      <Show when={brain.directory()} fallback={<p data-brain="quiet">{t("vxs.brain.documents.noRepository")}</p>}>
        <Gate state={list.state()} has={!!list.value} retry={list.retry}>
          <Show when={shown().length > 0} fallback={<p data-brain="quiet">{t("vxs.brain.documents.none")}</p>}>
            <div data-brain="list">
              <For each={shown()}>
                {(document) => (
                  <DocumentRow
                    document={document}
                    suggestions={suggestions().count(document.id)}
                    over={suggestions().over}
                    returned={props.from === document.id}
                    onOpen={(review) => props.onOpen(document.id, review)}
                    onReplace={() => {
                      const place = here()
                      if (!picker.replace || !place) return
                      picker.target = { document, place }
                      picker.replace.accept = `.${document.name.split(".").pop() ?? ""}`
                      picker.replace.click()
                    }}
                  />
                )}
              </For>
            </div>
          </Show>
        </Gate>
      </Show>

      <Helpers documents={shown()} onReview={(id) => props.onOpen(id, true)} />
      <Research />
      <SearchModel />
    </div>
  )
}

/** Something held, or a disagreement between documents, code and memory, with what the user can answer. */
function LookRow(props: { row: ReviewRow; onOpen: (id: string) => void }) {
  const brain = useBrain()
  const once = createOnce(brain.settled)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  return (
    <article ref={(element) => (root = element)} data-brain="item" aria-label={props.row.title}>
      <div data-brain="row" data-waiting="">
        <Diamond />
        <div data-part="text">
          <div data-part="title">{props.row.title}</div>
          <div data-part="meta">{typographic(props.row.text)}</div>
          <div data-brain="buttons">
            <For each={props.row.actions}>
              {(choice) => (
                <Action
                  kind={choice.action === "dismiss" || choice.action === "reject" ? "ghost" : "secondary"}
                  onClick={() =>
                    void once(() =>
                      brain.act(
                        (client) =>
                          client.memory.review.resolve({
                            itemID: props.row.id,
                            action: choice.action,
                            ...(choice.winner ? { winner: choice.winner } : {}),
                          }),
                        typographic(choice.done),
                      ),
                    )
                  }
                >
                  {choice.label}
                </Action>
              )}
            </For>
            <Show when={props.row.document}>
              {(document) => (
                <Action kind="ghost" onClick={() => props.onOpen(document())}>
                  {brain.t("vxs.brain.open")}
                </Action>
              )}
            </Show>
          </div>
        </div>
      </div>
    </article>
  )
}

function DocumentRow(props: {
  document: MemoryDocument
  /** What a model suggested from it that waits for the user, and whether the engine may hold more than it listed. */
  suggestions: number
  over: boolean
  /** The user just came back from this document, so its link takes the focus. */
  returned: boolean
  onOpen: (review: boolean) => void
  onReplace: () => void
}) {
  const brain = useBrain()
  const t = brain.t
  const [forgetting, setForgetting] = createSignal(false)
  const once = createOnce(brain.settled)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  // Approve goes away while the row stays.
  const leaving = (element: HTMLButtonElement) =>
    keepFocus(element, () => root?.querySelector<HTMLElement>('[data-brain="link"]'))
  const act = (action: "approve" | "reject" | "reindex" | "pause" | "resume", done: string) =>
    void once(() =>
      brain.act((client) => client.memory.documents.update({ documentID: props.document.id, action }), done),
    )
  const waiting = () => `${props.suggestions}${props.over ? "+" : ""}`
  const meta = () => {
    const tone = statusTone(props.document)
    const label = typographic(statusLabel(props.document))
    const working = steps(props.document).find((step) => step.state === "active")?.label
    return [
      props.document.origin === "repository"
        ? t("vxs.brain.documents.fromRepository")
        : props.document.pages
          ? t(props.document.pages === 1 ? "vxs.brain.documents.page" : "vxs.brain.documents.pages", {
              count: props.document.pages,
            })
          : undefined,
      tone === "good" ? t("vxs.brain.documents.read") : (working ?? label),
      props.suggestions > 0
        ? t(waiting() === "1" ? "vxs.brain.documents.suggestion" : "vxs.brain.documents.suggestions", {
            count: waiting(),
          })
        : undefined,
    ]
      .filter(Boolean)
      .join(" · ")
  }
  return (
    <article
      ref={(element) => (root = element)}
      data-brain="item"
      data-document={props.document.id}
      aria-label={props.document.title}
    >
      <div data-brain="row" data-height="52">
        <span data-part="file" aria-hidden="true">
          <VxsIcon name="file" size={16} />
        </span>
        <div data-part="text">
          <div data-part="line">
            <button
              ref={(element) => {
                if (props.returned) queueMicrotask(() => element.focus())
              }}
              type="button"
              data-brain="link"
              title={t("vxs.brain.documents.open", { name: props.document.title })}
              onClick={() => props.onOpen(false)}
            >
              {props.document.title}
            </button>
            <Tag title={typographic(visibilityLabel(props.document.visibility))}>
              {t(props.document.visibility === "private" ? "vxs.brain.private" : "vxs.brain.documents.shared")}
            </Tag>
          </div>
          <div data-part="meta" title={documentMeta(props.document)}>
            {meta()}
          </div>
          <Show when={props.document.error}>{(error) => <div data-part="meta">{error()}</div>}</Show>
          <For each={props.document.warnings}>
            {(warning) => <div data-part="meta">{typographic(warningLabel(warning, props.document))}</div>}
          </For>
        </div>
        <More
          label={t("vxs.brain.documents.more", { name: props.document.title })}
          title={t("vxs.brain.documents.more.title")}
        >
          <VxsMenuItem onSelect={() => props.onOpen(false)}>{t("vxs.brain.open")}</VxsMenuItem>
          <Show when={pausable(props.document)}>
            <VxsMenuItem onSelect={() => act("pause", t("vxs.brain.documents.paused"))}>
              {t("vxs.brain.documents.pause")}
            </VxsMenuItem>
          </Show>
          <Show when={resumable(props.document)}>
            <VxsMenuItem onSelect={() => act("resume", t("vxs.brain.documents.resumed"))}>
              {t("vxs.brain.documents.resume")}
            </VxsMenuItem>
          </Show>
          <VxsMenuItem
            disabled={!reindexable(props.document)}
            onSelect={() => act("reindex", t("vxs.brain.documents.reindexed"))}
          >
            {t("vxs.brain.documents.reindex")}
          </VxsMenuItem>
          <Show when={replaceable(props.document)}>
            <VxsMenuItem onSelect={props.onReplace}>{t("vxs.brain.documents.replace")}</VxsMenuItem>
          </Show>
          <VxsMenuSeparator />
          <VxsMenuItem danger onSelect={() => setForgetting(true)}>
            {t("vxs.brain.forget.open")}
          </VxsMenuItem>
        </More>
        <Show when={approvable(props.document)}>
          <Action ref={leaving} kind="ghost" onClick={() => act("reject", t("vxs.brain.memory.rejected"))}>
            {t("vxs.brain.reject")}
          </Action>
          <Action ref={leaving} onClick={() => act("approve", t("vxs.brain.documents.approved"))}>
            {t("vxs.brain.approve")}
          </Action>
        </Show>
        <Show when={!approvable(props.document) && props.suggestions > 0}>
          <Action kind="tint" onClick={() => props.onOpen(true)}>
            {t("vxs.brain.documents.review", { count: waiting() })}
          </Action>
        </Show>
      </div>
      <Show when={forgetting()}>
        <div data-brain="under">
          <Confirm
            label={t("vxs.brain.documents.forget.label", { name: props.document.title })}
            confirm={t("vxs.brain.forget")}
            onConfirm={async () => {
              const title = props.document.title
              const gone = await brain.act(
                (client) => client.memory.documents.remove({ documentID: props.document.id }),
                forgottenLabel(title),
              )
              if (gone) setForgetting(false)
            }}
            onCancel={() => setForgetting(false)}
          >
            {FORGET}
          </Confirm>
        </div>
      </Show>
    </article>
  )
}
