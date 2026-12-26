// One thing Vector learned from a document, or a model suggested from it: its words, where they are, how often they
// helped, and what the user can do with it.
import type { MemoryAnchor, MemoryRecord, VectorClient } from "@vectordevai/sdk/v2/client"
import { VxsMenuItem } from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, createUniqueId, onMount, Show } from "solid-js"
import {
  notApplicableLabel,
  recordKindLabel,
  recordPlace,
  recordStatusLabel,
  recordUsage,
  suggestion,
} from "@/components/settings-v2/memory-documents-model"
import { useBrain } from "./brain"
import { typographic } from "./format"
import { Action, escape, Glyph, More, Tag } from "./parts"
import { createOnce, holdFocus, restoreFocus, useHandOver } from "./read"

export function RecordCard(props: {
  record: MemoryRecord
  anchors: readonly MemoryAnchor[]
  /** It was set aside: forgotten, or not what Vector called it. */
  onAside?: () => void
}) {
  const brain = useBrain()
  const t = brain.t
  const [open, setOpen] = createSignal<"edit" | "link">()
  const [draft, setDraft] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  const id = props.record.id
  const once = createOnce(brain.settled)
  const update = (patch: Omit<Parameters<VectorClient["memory"]["records"]["update"]>[0], "recordID">, done: string) =>
    once(() => brain.act((client) => client.memory.records.update({ ...patch, recordID: props.record.id }), done)).then(
      (changed) => {
        // Read again, the record is drawn anew: it is found by its id. Gone from the kind shown, the kinds take the focus.
        const places = [`[data-record="${id}"] button`, '[data-kinds] [aria-pressed="true"]', "[data-kinds] button"]
        if (changed)
          restoreFocus(brain.arrived(), () =>
            places.map((place) => document.querySelector<HTMLElement>(place)).find((found) => !!found),
          )
        return changed
      },
    )
  const setAside = async (action: "forget" | "not-applicable", done: string) => {
    // Its place in the list is kept before the list is read again without it.
    if (await update({ action }, done)) props.onAside?.()
  }
  const resolve = (action: "approve" | "reject", done: string) =>
    void once(() => brain.act((client) => client.memory.review.resolve({ itemID: props.record.id, action }), done))
  const suggested = () => suggestion(props.record)
  const linked = () =>
    props.anchors.length > 0
      ? t("vxs.brain.record.linked", {
          files: props.anchors
            .slice(0, 3)
            .map((anchor) => `${anchor.path}${anchor.line ? `:${anchor.line}` : ""}`)
            .join(", "),
        })
      : undefined
  const active = () => props.record.status === "active"
  const archived = () => props.record.status === "archived"
  const status = () => typographic(recordStatusLabel(props.record))
  // Only the box goes away, so the button that opened it is there again and takes the focus.
  const close = () => {
    setOpen(undefined)
    queueMicrotask(() => root?.querySelector<HTMLElement>("[data-opener]")?.focus())
  }
  const save = async () => {
    if (!draft().trim() || busy()) return
    const back = holdFocus()
    setBusy(true)
    const saved = await update({ text: draft().trim() }, t("vxs.brain.record.edited"))
    setBusy(false)
    back()
    if (saved) close()
  }
  return (
    <article
      ref={(element) => (root = element)}
      data-brain="record"
      data-record={props.record.id}
      data-away={archived() ? "" : undefined}
      aria-label={`${recordKindLabel(props.record.kind)}: ${props.record.card}`}
    >
      <div data-part="head">
        <Tag>{recordKindLabel(props.record.kind)}</Tag>
        <Show when={recordPlace(props.record)}>{(place) => <span data-part="place">{place()}</span>}</Show>
        <Show when={status()}>
          <Show when={suggested()} fallback={<Tag>{status()}</Tag>}>
            <span data-part="place">· {status()}</span>
          </Show>
        </Show>
        <span data-part="space" />
        <span data-part="id">{props.record.id}</span>
      </div>
      <Show when={open() === "edit"} fallback={<p data-part="words">{props.record.card}</p>}>
        <div data-brain="editor" onKeyDown={(event) => escape(event, close)}>
          <textarea
            ref={(element) => onMount(() => element.focus())}
            rows={2}
            maxlength={1000}
            aria-label={t("vxs.brain.record.edit")}
            value={draft()}
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
        </div>
      </Show>
      <Show when={props.record.quote && props.record.quote !== props.record.card}>
        <p data-part="meta">“{props.record.quote}”</p>
      </Show>
      <Show when={!suggested()}>
        <p data-part="meta" title={linked()}>
          {recordUsage(props.record)}
        </p>
        <Show when={open() ? linked() : undefined}>{(files) => <p data-part="meta">{files()}</p>}</Show>
      </Show>
      <div data-part="actions">
        <Show
          when={open() !== "edit"}
          fallback={
            <>
              <Action kind="primary" disabled={busy() || !draft().trim()} onClick={() => void save()}>
                {t("vxs.brain.save")}
              </Action>
              <Action kind="ghost" onClick={close}>
                {t("vxs.brain.cancel")}
              </Action>
            </>
          }
        >
          <Show when={suggested()}>
            <Action onClick={() => resolve("approve", t("vxs.brain.record.kept"))}>{t("vxs.brain.keep")}</Action>
            <Action kind="ghost" onClick={() => resolve("reject", t("vxs.brain.record.dropped"))}>
              {t("vxs.brain.record.drop")}
            </Action>
          </Show>
          <Show when={!archived()}>
            <Action
              kind="ghost"
              data-opener=""
              onClick={() => {
                setDraft(props.record.card)
                setOpen("edit")
              }}
            >
              {t("vxs.brain.edit")}
            </Action>
          </Show>
          <Show when={active()}>
            <Action
              kind="ghost"
              onClick={() =>
                void update(
                  { pinned: !props.record.pinned },
                  t(props.record.pinned ? "vxs.brain.memory.unpinned" : "vxs.brain.record.pinned"),
                )
              }
            >
              {t(props.record.pinned ? "vxs.brain.unpin" : "vxs.brain.pin")}
            </Action>
            <Action kind="ghost" onClick={() => void setAside("forget", t("vxs.brain.record.forgotten"))}>
              {t("vxs.brain.forget")}
            </Action>
            <More
              always
              label={t("vxs.brain.record.more", { id: props.record.id })}
              title={[
                notApplicableLabel(props.record.kind),
                t("vxs.brain.record.memory"),
                t("vxs.brain.record.link.open"),
              ].join(" · ")}
            >
              <VxsMenuItem onSelect={() => void setAside("not-applicable", t("vxs.brain.record.notApplicable"))}>
                {notApplicableLabel(props.record.kind)}
              </VxsMenuItem>
              <VxsMenuItem onSelect={() => void update({ action: "make-memory" }, t("vxs.brain.record.memory.done"))}>
                {t("vxs.brain.record.memory")}
              </VxsMenuItem>
              <VxsMenuItem
                onSelect={() => {
                  setOpen("link")
                  // After the menu gave the focus back to its button.
                  setTimeout(() => root?.querySelector<HTMLElement>("[data-focus]")?.focus())
                }}
              >
                {t("vxs.brain.record.link.open")}
              </VxsMenuItem>
            </More>
          </Show>
          <Show when={archived()}>
            <Action
              kind="ghost"
              data-glyph=""
              onClick={() => void update({ action: "restore" }, t("vxs.brain.restored"))}
            >
              <Glyph name="undo" />
              {t("vxs.brain.restore")}
            </Action>
          </Show>
        </Show>
      </div>
      <Show when={open() === "link"}>
        <LinkFile onLink={(link) => update({ link }, t("vxs.brain.record.linked.done"))} onClose={close} />
      </Show>
    </article>
  )
}

function LinkFile(props: {
  onLink: (link: { path: string; symbol?: string }) => Promise<boolean>
  onClose: () => void
}) {
  const t = useBrain().t
  const id = createUniqueId()
  const [file, setFile] = createSignal("")
  const [symbol, setSymbol] = createSignal("")
  return (
    <form
      data-part="link-file"
      aria-label={t("vxs.brain.record.link.open")}
      onKeyDown={(event) => escape(event, props.onClose, Boolean(file().trim() || symbol().trim()))}
      onSubmit={async (event) => {
        event.preventDefault()
        const path = file().trim()
        if (!path) return
        if (await props.onLink({ path, ...(symbol().trim() ? { symbol: symbol().trim() } : {}) })) props.onClose()
      }}
    >
      <label for={`${id}-file`}>{t("vxs.brain.record.link.file")}</label>
      <input
        id={`${id}-file`}
        data-brain="field"
        data-focus=""
        placeholder="src/auth/session.ts"
        value={file()}
        onInput={(event) => setFile(event.currentTarget.value)}
      />
      <label for={`${id}-symbol`}>{t("vxs.brain.record.link.symbol")}</label>
      <input
        id={`${id}-symbol`}
        data-brain="field"
        placeholder="refreshTokenTtl"
        value={symbol()}
        onInput={(event) => setSymbol(event.currentTarget.value)}
      />
      <Action type="submit" disabled={!file().trim()}>
        {t("vxs.brain.record.link")}
      </Action>
      <Action kind="ghost" onClick={props.onClose}>
        {t("vxs.brain.cancel")}
      </Action>
    </form>
  )
}
