// Under the memory lists: what Vector may learn about the user, the user's own memory file, export and import, and
// tidying and erasing.
import type { MemoryImportResult, MemorySettings } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { errorMessage } from "@/components/settings-v2/memory"
import {
  ABOUT,
  approvableImports,
  ERASE_SESSION,
  exportName,
  FACETS,
  importNotice,
  importText,
  MODEL_LEARNER,
  remoteMemoryFile,
} from "@/components/settings-v2/memory-model"
import { ServerConnection } from "@/context/server"
import { clearOutcomes } from "@/features/economics/economics-repository"
import { createLocalMemoryEditor } from "@/features/memory/local-memory-editor"
import { formatBytes, localMemoryApi } from "@/features/memory/local-memory-panel"
import { SettingsRow, SettingsSwitch } from "../../settings/parts"
import { useBrain } from "./brain"
import { shortDate, typographic } from "./format"
import { eraseSession, type Scope } from "./memory"
import { Action, Choice, Confirm, escape, Gate, Panel, useReturn } from "./parts"

const LEARNER_DONE = {
  off: "vxs.brain.about.model.off",
  always: "vxs.brain.about.model.always",
  "local-only": "vxs.brain.about.model.local",
} as const

export function LearnAbout() {
  const brain = useBrain()
  const t = brain.t
  const learner = () => brain.settings()?.modelLearner ?? "local-only"
  const ready = () => brain.settingsState() === "ready"
  return (
    <section data-brain="part" aria-label={t("vxs.brain.about.title")}>
      <div data-brain="head">
        <div>
          <h2>{t("vxs.brain.about.title")}</h2>
          <p>{t("vxs.brain.about.text")}</p>
        </div>
      </div>
      <div data-brain="rows">
        <SettingsRow title={t("vxs.brain.about.model")} description={t(LEARNER_DONE[learner()])}>
          <Choice<MemorySettings["modelLearner"]>
            label={t("vxs.brain.about.model")}
            value={learner()}
            options={MODEL_LEARNER}
            menuWidth={220}
            disabled={!ready()}
            onChange={(modelLearner) => void brain.configure({ modelLearner }, t(LEARNER_DONE[modelLearner]))}
          />
        </SettingsRow>
        <For each={FACETS}>
          {(facet) => {
            const on = () => brain.settings()?.facets?.[facet.value] ?? true
            return (
              <SettingsRow title={facet.label} description={on() ? facet.description : ABOUT.off}>
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={on()}
                    disabled={!ready()}
                    onChange={(checked) =>
                      void brain.configure(
                        { facets: { [facet.value]: checked } },
                        t(checked ? "vxs.brain.about.on" : "vxs.brain.about.off", {
                          what: facet.label.toLowerCase(),
                        }),
                      )
                    }
                  />
                )}
              </SettingsRow>
            )
          }}
        </For>
      </div>
    </section>
  )
}

export function MemoryFile(props: { path?: string }) {
  const brain = useBrain()
  const t = brain.t
  const editor = createLocalMemoryEditor(localMemoryApi)
  const [showing, setShowing] = createSignal(false)
  // Unsaved words open the box with the page; only a press on Edit gives it the focus.
  const [pressed, setPressed] = createSignal(false)
  onMount(() => {
    void editor.refresh()
    void editor.resume()
  })
  onCleanup(editor.leave)
  // The bridge edits this computer's file, which only the built-in server reads.
  const mine = () =>
    !brain.server.current ||
    ServerConnection.builtin(brain.server.current) ||
    (import.meta.env.DEV && !!window.__vectorBrainVault)
  return (
    <section data-brain="panel" aria-label={t("vxs.brain.file.title")}>
      <div data-part="title">
        <span aria-hidden="true">
          <VxsIcon name="file" size={14} />
        </span>
        <h2>{t("vxs.brain.file.title")}</h2>
      </div>
      <Show
        when={mine() && !editor.unavailable()}
        fallback={
          <p data-lead="">{mine() ? t("vxs.brain.file.desktop") : typographic(remoteMemoryFile(props.path))}</p>
        }
      >
        <p data-lead="">{t("vxs.brain.file.text")}</p>
        <div data-part="path" title={t("vxs.brain.file.sent")}>
          {editor.state()?.path ?? props.path ?? "MEMORY.md"}
          <Show when={editor.state()?.exists ? editor.state() : undefined}>
            {(state) => (
              <>
                {" · "}
                {t(state().entries === 1 ? "vxs.brain.file.entries.one" : "vxs.brain.file.entries", {
                  count: state().entries,
                })}
                {" · "}
                {formatBytes(state().bytes)}
              </>
            )}
          </Show>
        </div>
        <Show when={showing() && !editor.editing() ? editor.state()?.content : undefined}>
          {(content) => (
            <>
              <p data-brain="note">
                {t("vxs.brain.file.sent")}
                <Show when={editor.state()?.updatedAt}>
                  {(at) => <> {t("vxs.brain.file.updated", { date: shortDate(Date.parse(at())) })}</>}
                </Show>
              </p>
              <pre data-brain="pre">{content()}</pre>
            </>
          )}
        </Show>
        <Show when={editor.editing()}>
          <FileEditor editor={editor} focus={pressed()} />
        </Show>
        <Show when={editor.confirming()}>
          <Confirm
            label={t("vxs.brain.file.erase")}
            confirm={t("vxs.brain.file.erase")}
            busy={editor.busy()}
            onConfirm={() => editor.clear().then(brain.refresh)}
            onCancel={() => editor.setConfirming(false)}
          >
            {t("vxs.brain.file.erase.question")}
          </Confirm>
        </Show>
        <Show when={!editor.editing() && !editor.confirming()}>
          <div data-brain="buttons">
            <Action
              kind="ghost"
              onClick={() => {
                setPressed(true)
                editor.edit()
              }}
            >
              {t(editor.state()?.exists === false ? "vxs.brain.file.add" : "vxs.brain.file.edit")}
            </Action>
            <Show when={editor.state()?.exists && editor.state()?.content}>
              <Action kind="ghost" aria-expanded={showing()} onClick={() => setShowing(!showing())}>
                {t(showing() ? "vxs.brain.file.hide" : "vxs.brain.file.show")}
              </Action>
            </Show>
            <Action kind="remove" disabled={!editor.state()?.exists} onClick={() => editor.setConfirming(true)}>
              {t("vxs.brain.file.erase")}
            </Action>
          </div>
        </Show>
        <Show when={editor.error()}>
          <p role="alert">{editor.error()}</p>
        </Show>
        {/* The file changed on disk under the open editor: the notice above says that what it holds now is below. */}
        <Show when={editor.conflict() ? editor.state()?.content : undefined}>
          {(content) => <pre data-brain="pre">{content()}</pre>}
        </Show>
      </Show>
    </section>
  )
}

function FileEditor(props: { editor: ReturnType<typeof createLocalMemoryEditor>; focus: boolean }) {
  const brain = useBrain()
  const t = brain.t
  let root: HTMLDivElement | undefined
  useReturn(() => root)
  return (
    <div ref={root} data-brain="editor" onKeyDown={(event) => escape(event, props.editor.dismiss)}>
      <textarea
        ref={(element) => onMount(() => props.focus && element.focus())}
        aria-label={t("vxs.brain.file.edit")}
        rows={10}
        data-mono=""
        value={props.editor.draft()}
        onInput={(event) => props.editor.setDraft(event.currentTarget.value)}
      />
      <p data-brain="note">{t("vxs.brain.file.advice")}</p>
      <div data-brain="buttons">
        <Action
          kind="primary"
          disabled={props.editor.busy() || !props.editor.draft().trim()}
          onClick={() => void props.editor.save().then(brain.refresh)}
        >
          {t("vxs.brain.save")}
        </Action>
        <Action kind="ghost" disabled={props.editor.busy()} onClick={props.editor.cancelEdit}>
          {t("vxs.brain.cancel")}
        </Action>
      </div>
    </div>
  )
}

/** The most an import may be (the engine's IMPORT_CHARS). */
const IMPORT_CHARS = 2 * 1024 * 1024

export function Transfer(props: { scope: Scope; onImported: () => void }) {
  const brain = useBrain()
  const t = brain.t
  const [scope, setScope] = createSignal<Scope | "all">()
  const [note, setNote] = createSignal("")
  const [imported, setImported] = createSignal<MemoryImportResult>()
  const [busy, setBusy] = createSignal(false)
  const chosen = () => scope() ?? props.scope
  const waiting = createMemo(() => approvableImports(imported()?.entries ?? []))
  let picker: HTMLInputElement | undefined
  // What was imported, and what was said about it, belong to the server and repository it went to.
  createEffect(
    on(
      brain.place,
      () => {
        setImported(undefined)
        setNote("")
      },
      { defer: true },
    ),
  )

  const download = async (format: "markdown" | "json") => {
    const here = brain.place()
    const scope = chosen()
    const result = await brain
      .client()
      ?.memory.export({ scope, format })
      .catch(() => undefined)
    if (brain.place() !== here) return
    const body: unknown = result?.data
    if (body === undefined || body === null || result?.error) {
      setNote(t("vxs.brain.transfer.failed"))
      return
    }
    const name = exportName(scope, format)
    save(name, typeof body === "string" ? body : JSON.stringify(body, null, 2), format)
    setNote(t("vxs.brain.transfer.exported", { name }))
  }
  const read = async (file: File | undefined) => {
    const client = brain.client()
    const here = brain.place()
    if (!file || !client) return
    // A character takes at most 4 bytes, so a larger file is too long before a byte of it is read.
    if (file.size > IMPORT_CHARS * 4) return setNote(t("vxs.brain.transfer.long"))
    const text = importText(await file.arrayBuffer().catch(() => new ArrayBuffer(0)))
    if (brain.place() !== here) return
    if (text === undefined) return setNote(t("vxs.brain.transfer.encoding"))
    if (text.length > IMPORT_CHARS) return setNote(t("vxs.brain.transfer.long"))
    if (!text) return setNote(t("vxs.brain.transfer.unread"))
    setBusy(true)
    const result = await client.memory.import({ text }).catch((error: unknown) => ({ error, data: undefined }))
    setBusy(false)
    if (brain.place() !== here) return
    setImported(result.data)
    if (result.error || !result.data) return setNote(errorMessage(result.error))
    setNote(importNotice(result.data))
    brain.refresh()
    props.onImported()
  }
  const approveAll = async () => {
    const client = brain.client()
    const here = brain.place()
    const items = waiting()
    if (!client || items.length === 0) return
    setBusy(true)
    // A few at a time: one import brings in at most 500.
    const batches = Array.from({ length: Math.ceil(items.length / 8) }, (_, index) =>
      items.slice(index * 8, index * 8 + 8),
    )
    const results = await batches.reduce(
      async (chain, batch) => [
        ...(await chain),
        ...(await Promise.all(
          batch.map((entry) =>
            client.memory.update({ memoryID: entry.id, action: "approve" }).then(
              (result) => !result.error,
              () => false,
            ),
          ),
        )),
      ],
      Promise.resolve<boolean[]>([]),
    )
    setBusy(false)
    if (brain.place() !== here) return
    setImported(undefined)
    const approved = results.filter(Boolean).length
    setNote(
      approved === items.length
        ? t("vxs.brain.transfer.approved", { count: approved })
        : t("vxs.brain.transfer.approved.some", { count: approved, all: items.length }),
    )
    brain.refresh()
  }

  return (
    <Panel title="vxs.brain.section.transfer" text={t("vxs.brain.transfer.text")}>
      <div data-part="row">
        <Choice<Scope | "all">
          look="field"
          width={148}
          menuWidth={200}
          label={t("vxs.brain.transfer.what")}
          value={chosen()}
          options={[
            { value: "personal", label: t("vxs.brain.memory.mine") },
            ...(brain.directory()
              ? [
                  { value: "repository" as const, label: t("vxs.brain.memory.repository") },
                  { value: "all" as const, label: t("vxs.brain.transfer.both") },
                ]
              : []),
          ]}
          onChange={setScope}
        />
        <Action onClick={() => void download("markdown")}>{t("vxs.brain.transfer.markdown")}</Action>
        <Action onClick={() => void download("json")}>{t("vxs.brain.transfer.json")}</Action>
        <span data-part="space" />
        <Action title={t("vxs.brain.transfer.import.title")} disabled={busy()} onClick={() => picker?.click()}>
          {t(busy() ? "vxs.brain.transfer.importing" : "vxs.brain.transfer.import")}
        </Action>
        <input
          ref={picker}
          type="file"
          hidden
          accept=".md,.markdown,.json,.txt,text/markdown,application/json,text/plain"
          aria-label={t("vxs.brain.transfer.import.file")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ""
            void read(file)
          }}
        />
      </div>
      <div role="status">
        <Show when={note()}>
          <p data-part="note">{note()}</p>
        </Show>
      </div>
      <Show when={waiting().length > 0}>
        <div data-brain="buttons">
          <Action disabled={busy()} onClick={() => void approveAll()}>
            {t("vxs.brain.transfer.approve", { count: waiting().length })}
          </Action>
        </div>
      </Show>
    </Panel>
  )
}

/** Hands a file to the browser's own download. */
export function save(name: string, text: string, format: "markdown" | "json") {
  const url = URL.createObjectURL(new Blob([text], { type: format === "json" ? "application/json" : "text/markdown" }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

type Erase = Scope | "research" | "session" | "all"

export function EraseRow() {
  const brain = useBrain()
  const t = brain.t
  const [open, setOpen] = createSignal(false)
  const [picked, setPicked] = createSignal<Erase>()
  // Without a repository only what is about the user, or everything, can be chosen.
  const what = createMemo((): Erase => {
    const chosen = picked() ?? "repository"
    return brain.directory() || chosen === "personal" || chosen === "all" ? chosen : "personal"
  })
  const [session, setSession] = createSignal<string>()
  // A session of another repository is not one of this list.
  createEffect(on(brain.directory, () => setSession(undefined), { defer: true }))
  const sessions = brain.read((client) =>
    open() && brain.directory() ? client.session.list({ roots: true, limit: 100 }, { throwOnError: false }) : undefined,
  )
  const options = () => [
    ...(brain.directory()
      ? [
          { value: "repository" as const, label: t("vxs.brain.erase.repository") },
          { value: "research" as const, label: t("vxs.brain.erase.research") },
          { value: "session" as const, label: t("vxs.brain.erase.session") },
        ]
      : []),
    { value: "personal" as const, label: t("vxs.brain.erase.personal") },
    { value: "all" as const, label: t("vxs.brain.erase.all") },
  ]
  const chosen = () => session() ?? sessions.value?.[0]?.id
  const erase = async () => {
    const scope = what()
    const sessionID = chosen()
    const directory = brain.directory()
    if (scope === "session" && !sessionID) return
    const done =
      scope === "session" && sessionID
        ? await eraseSession(brain, sessionID)
        : await brain.act(
            async (client) => {
              if (scope === "research") return client.memory.research.forgetAll()
              if (scope === "session") return { error: undefined }
              const result = await client.memory.erase({ scope })
              // The app's model recommendations are kept apart from the memory; erasing the repository clears both.
              if (scope !== "personal" && !result.error && directory) await clearOutcomes(directory)
              return result
            },
            t("vxs.brain.erased"),
            true,
          )
    if (done) setOpen(false)
  }
  return (
    <div data-brain="tidy" data-section="vxs.brain.section.erase">
      <div data-part="row">
        <div data-part="text">
          <h2 tabIndex={-1}>{t("vxs.brain.section.erase")}</h2>
          <p>{t("vxs.brain.tidy.text")}</p>
        </div>
        <Action onClick={() => void brain.act((client) => client.memory.tidy(), t("vxs.brain.tidy.done"), true)}>
          {t("vxs.brain.tidy")}
        </Action>
        <Action
          kind="remove"
          title={t("vxs.brain.erase.title")}
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
          {t("vxs.brain.erase.open")}
        </Action>
      </div>
      <Show when={open()}>
        <div data-brain="ask">
          <div data-part="row">
            <Choice<Erase>
              look="field"
              width={260}
              menuWidth={260}
              label={t("vxs.brain.erase.what")}
              value={what()}
              options={options()}
              onChange={setPicked}
            />
            <Show when={what() === "session" && chosen()}>
              {(id) => (
                <Choice<string>
                  look="field"
                  width={260}
                  menuWidth={320}
                  label={t("vxs.brain.erase.which")}
                  value={id()}
                  options={(sessions.value ?? []).map((item) => ({ value: item.id, label: item.title }))}
                  onChange={setSession}
                />
              )}
            </Show>
          </div>
          <Show when={what() === "session" && !chosen()}>
            <Gate state={sessions.state()} has={!!sessions.value} retry={sessions.retry}>
              <p data-brain="quiet">{t("vxs.brain.erase.sessions.none")}</p>
            </Gate>
          </Show>
          <Confirm
            label={t("vxs.brain.erase.what")}
            confirm={t("vxs.brain.erase")}
            busy={what() === "session" && !chosen()}
            onConfirm={erase}
            onCancel={() => setOpen(false)}
          >
            {what() === "session"
              ? ERASE_SESSION.confirm
              : `${t(ERASES[what() as keyof typeof ERASES])} ${t("vxs.brain.erase.files")} ${ABOUT.erase}`}
          </Confirm>
        </div>
      </Show>
    </div>
  )
}

const ERASES = {
  repository: "vxs.brain.erase.repository.text",
  research: "vxs.brain.erase.research.text",
  personal: "vxs.brain.erase.personal.text",
  all: "vxs.brain.erase.all.text",
} as const
