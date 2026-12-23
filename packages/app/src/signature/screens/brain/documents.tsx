// Documents: what the user added and what Vector read of the repository's own docs, what of it needs a look, the
// helpers that ask a model, the research kept here, and the local model that searches by meaning.
import type { MemoryDocument } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsMenuItem, VxsMenuSeparator } from "@vectordevai/ui/signature/recipes/menu"
import { createMemo, createSignal, For, Show } from "solid-js"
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
} from "@/components/settings-v2/memory-documents-model"
import { ServerConnection } from "@/context/server"
import { SettingsRow, SettingsSwitch } from "../../settings/parts"
import { createRead, useBrain } from "./brain"
import { DocumentPage } from "./document"
import { typographic } from "./format"
import { Helpers } from "./helpers"
import { Action, Caption, Confirm, Diamond, Gate, Glyph, More, Tag, usePolling } from "./parts"
import { Research } from "./research"
import { SearchModel } from "./search-model"

type Note = { id: number; text: string; file?: File }

export default function DocumentsTab() {
  const [open, setOpen] = createSignal<{ id: string; review: boolean }>()
  const [from, setFrom] = createSignal<string>()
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
  const [busy, setBusy] = createSignal(false)
  const picker: { add?: HTMLInputElement; replace?: HTMLInputElement; target?: MemoryDocument; next: number } = {
    next: 0,
  }
  const version = () => brain.version() + tick()
  const list = createRead(version, () =>
    brain.directory() ? brain.client()?.memory.documents.list({}, { throwOnError: false }) : undefined,
  )
  usePolling(
    createMemo(() => polling(list.value)),
    POLL,
    () => setTick((value) => value + 1),
  )
  const shown = createMemo(() => (list.value?.documents ?? []).filter((document) => document.status !== "superseded"))
  // Conflicts, drift and held parts. A model's suggestions are not repeated here: their document's row counts them.
  const looks = createRead(version, () =>
    brain.directory() ? brain.client()?.memory.review.list({}, { throwOnError: false }) : undefined,
  )
  const rows = createMemo(() =>
    reviewRows((looks.value ?? []).filter((item) => item.kind !== "held" || item.detail.suggested !== true)),
  )
  const settings = () => brain.settings()
  const ready = () => brain.settingsState() === "ready"

  const note = (input: Omit<Note, "id">) =>
    setNotes((all) => [{ ...input, id: ++picker.next }, ...all].slice(0, 6))
  const send = async (file: File, replace = false) => {
    const client = brain.client()
    if (!client) return
    const refused = precheck(file)
    if (refused) return note({ text: refused })
    const path = brain.platform.getPathForFile?.(file) || undefined
    const builtin = !!brain.server.current && ServerConnection.builtin(brain.server.current)
    const result = await (
      uploadMode({ builtin, path }) === "path" && path
        ? client.memory.documents.path({ path, replace }, { throwOnError: false })
        : client.memory.documents.upload({ file, replace: replace ? "true" : "false" }, { throwOnError: false })
    ).catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (result.data) {
      brain.say(typographic(addedLabel(result.data, file.name)))
      brain.refresh()
      return
    }
    const why = refusal(result.error)
    note({
      text: typographic(refusalLabel(why.reason, why.message, file.name)),
      ...(why.reason === "version" ? { file } : {}),
    })
  }
  // One at a time, in the order they were dropped.
  const add = async (files: readonly File[]) => {
    setBusy(true)
    await files.reduce<Promise<unknown>>((before, file) => before.then(() => send(file)), Promise.resolve())
    setBusy(false)
  }

  return (
    <div
      data-brain="drop"
      data-over={over() ? "" : undefined}
      onDragOver={(event) => {
        if (!brain.directory()) return
        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false)
      }}
      onDrop={(event) => {
        if (!brain.directory()) return
        event.preventDefault()
        event.stopPropagation()
        setOver(false)
        void add(Array.from(event.dataTransfer?.files ?? []))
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
          data-brain="hidden"
          tabIndex={-1}
          accept={DOCUMENT_ACCEPT}
          aria-label={t("vxs.brain.documents.add")}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ""
            void add(files)
          }}
        />
        <input
          ref={(element) => (picker.replace = element)}
          type="file"
          data-brain="hidden"
          tabIndex={-1}
          aria-label={t("vxs.brain.documents.replace.file")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            const target = picker.target
            event.currentTarget.value = ""
            picker.target = undefined
            // The same name keeps it in the same line of versions.
            if (file && target) void send(new File([file], target.name, { type: file.type }), true)
          }}
        />
      </div>
      <SettingsRow
        title={<span title={typographic(REPOSITORY_DOCS)}>{t("vxs.brain.documents.repository")}</span>}
        description={t(
          (settings()?.repositoryDocs ?? true)
            ? "vxs.brain.documents.repository.on"
            : "vxs.brain.documents.repository.off",
        )}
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
                  repositoryDocs
                    ? "vxs.brain.documents.repository.on.done"
                    : "vxs.brain.documents.repository.off.done",
                ),
              )
            }
          />
        )}
      </SettingsRow>
      <SettingsRow
        title={<span title={KEEP_ORIGINALS}>{t("vxs.brain.documents.copies")}</span>}
        description={t(settings()?.keepOriginals ? "vxs.brain.documents.copies.on" : "vxs.brain.documents.copies.off")}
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
      </SettingsRow>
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
              <Show when={item.file}>
                {(file) => (
                  <Action
                    onClick={() => {
                      const again = file()
                      setNotes((all) => all.filter((other) => other.id !== item.id))
                      void send(again, true)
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

      <Show when={rows().length > 0 || (looks.state() !== "ready" && needsLook(shown()).length > 0)}>
        <h3 data-brain="caption" title={t("vxs.brain.documents.look.text")}>
          {t("vxs.brain.documents.look")}
        </h3>
        <div data-brain="list" data-strong="">
          <For each={rows()}>
            {(row) => (
              <article data-brain="item" aria-label={row.title}>
                <div data-brain="row" data-waiting="">
                  <Diamond />
                  <div data-part="text">
                    <div data-part="title">{row.title}</div>
                    <div data-part="meta">{typographic(row.text)}</div>
                    <div data-brain="buttons">
                      <For each={row.actions}>
                        {(choice) => (
                          <Action
                            kind={choice.action === "dismiss" || choice.action === "reject" ? "ghost" : "secondary"}
                            onClick={() =>
                              void brain.act(
                                (client) =>
                                  client.memory.review.resolve({
                                    itemID: row.id,
                                    action: choice.action,
                                    ...(choice.winner ? { winner: choice.winner } : {}),
                                  }),
                                typographic(choice.done),
                              )
                            }
                          >
                            {choice.label}
                          </Action>
                        )}
                      </For>
                      <Show when={row.document}>
                        {(document) => (
                          <Action kind="ghost" onClick={() => props.onOpen(document())}>
                            {t("vxs.brain.open")}
                          </Action>
                        )}
                      </Show>
                    </div>
                  </div>
                </div>
              </article>
            )}
          </For>
          <For each={looks.state() === "ready" ? [] : needsLook(shown())}>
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
      <Show
        when={brain.directory()}
        fallback={<p data-brain="quiet">{t("vxs.brain.documents.noRepository")}</p>}
      >
        <Gate state={list.state()} has={!!list.value} retry={list.retry}>
          <Show when={shown().length > 0} fallback={<p data-brain="quiet">{t("vxs.brain.documents.none")}</p>}>
            <div data-brain="list">
              <For each={shown()}>
                {(document) => (
                  <DocumentRow
                    document={document}
                    returned={props.from === document.id}
                    onOpen={(review) => props.onOpen(document.id, review)}
                    onReplace={() => {
                      picker.target = document
                      if (!picker.replace) return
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

function DocumentRow(props: {
  document: MemoryDocument
  /** The user just came back from this document, so its link takes the focus. */
  returned: boolean
  onOpen: (review: boolean) => void
  onReplace: () => void
}) {
  const brain = useBrain()
  const t = brain.t
  const [forgetting, setForgetting] = createSignal(false)
  const act = (action: "approve" | "reject" | "reindex" | "pause" | "resume", done: string) =>
    void brain.act((client) => client.memory.documents.update({ documentID: props.document.id, action }), done)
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
      props.document.stats.held > 0
        ? t(props.document.stats.held === 1 ? "vxs.brain.documents.suggestion" : "vxs.brain.documents.suggestions", {
            count: props.document.stats.held,
          })
        : undefined,
    ]
      .filter(Boolean)
      .join(" · ")
  }
  return (
    <article data-brain="item" data-document={props.document.id} aria-label={props.document.title}>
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
        <More label={t("vxs.brain.documents.more", { name: props.document.title })} title={t("vxs.brain.documents.more.title")}>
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
          <Action kind="ghost" onClick={() => act("reject", t("vxs.brain.memory.rejected"))}>
            {t("vxs.brain.reject")}
          </Action>
          <Action onClick={() => act("approve", t("vxs.brain.documents.approved"))}>{t("vxs.brain.approve")}</Action>
        </Show>
        <Show when={!approvable(props.document) && props.document.stats.held > 0}>
          <Action kind="tint" onClick={() => props.onOpen(true)}>
            {t("vxs.brain.documents.review", { count: props.document.stats.held })}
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
