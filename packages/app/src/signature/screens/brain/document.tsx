// One document as Vector read it: what it learned from it, its outline, its pages as text, its links to the code and
// its history. The app never shows the original file, only what was read, and always as plain text.
import type {
  MemoryAnchor,
  MemoryDistillEstimate,
  MemoryDocumentDetail,
  MemoryRecord,
} from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js"
import {
  anchorLine,
  approvable,
  codeLinks,
  DISTILL,
  distilledLabel,
  distillEstimateLabel,
  documentHoldLabel,
  documentMeta,
  evidence,
  FORGET,
  forgottenLabel,
  heldLabel,
  highlight,
  historyDate,
  historyLine,
  kindCounts,
  outlineRows,
  pageHeading,
  RECORD_KINDS,
  recordKindLabel,
  refusal,
  statusLabel,
  statusTone,
  steps,
  suggestedBy,
  suggestion,
  suggestionsLabel,
  usageLabel,
  versionDiffLabel,
  visibilityLabel,
  warningLabel,
  type RecordKind,
} from "@/components/settings-v2/memory-documents-model"
import { askEngine } from "@/features/zdr/ask"
import { useBrain } from "./brain"
import { tabStep, typographic } from "./format"
import { Action, Diamond, Gate, Glyph, Tag } from "./parts"
import { createOnce, holdFocus, keepFocus, restoreFocus } from "./read"
import { RecordCard } from "./record"

const VIEWS = [
  { value: "learned", label: "vxs.brain.document.learned" },
  { value: "outline", label: "vxs.brain.document.outline" },
  { value: "pages", label: "vxs.brain.document.pages" },
  { value: "links", label: "vxs.brain.document.links" },
  { value: "history", label: "vxs.brain.document.history" },
] as const
type View = (typeof VIEWS)[number]["value"]
const TONES = { good: "ready", waiting: "needs", problem: "failed", idle: undefined, busy: undefined } as const

export function DocumentPage(props: { documentID: string; review: boolean; onBack: () => void }) {
  const brain = useBrain()
  const t = brain.t
  const [view, setView] = createSignal<View>("learned")
  const [page, setPage] = createSignal(1)
  const detail = brain.read(
    (client) => client.memory.documents.get({ documentID: props.documentID }, { throwOnError: false }),
    { question: () => props.documentID },
  )
  const buttons: HTMLButtonElement[] = []
  // Its line is for what is done here, not for what was done on the page before.
  if (brain.status()?.tone === "ok") brain.clear()
  brain.setPlaced(true)
  onCleanup(() => brain.setPlaced(false))
  const once = createOnce(brain.settled)
  const decide = async (action: "approve" | "reject", done: string) => {
    const kept = await once(() =>
      brain.act((client) => client.memory.documents.update({ documentID: props.documentID, action }), done),
    )
    if (kept && action === "reject") props.onBack()
  }
  return (
    <div data-brain="document">
      <Action
        kind="ghost"
        data-back=""
        ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus({ preventScroll: true }))}
        onClick={() => {
          if (brain.status()?.tone === "ok") brain.clear()
          props.onBack()
        }}
      >
        <VxsIcon name="chevron-left" size={14} stroke-width="1.75" />
        {t("vxs.brain.document.back")}
      </Action>
      <Gate state={detail.state()} has={!!detail.value} retry={detail.retry} gone={t("vxs.brain.document.gone")}>
        <Show when={detail.value}>
          {(current) => (
            <>
              <div data-part="head">
                <span data-part="file" aria-hidden="true">
                  <VxsIcon name="file" size={16} />
                </span>
                <h2>{current().document.title}</h2>
                <Tag dot={TONES[statusTone(current().document)]}>{typographic(statusLabel(current().document))}</Tag>
              </div>
              <p data-part="meta">{documentMeta(current().document)}</p>
              <p data-part="visibility">{typographic(visibilityLabel(current().document.visibility))}</p>
              <Show when={current().diff}>
                {(diff) => <p data-part="visibility">{typographic(versionDiffLabel(diff()))}</p>}
              </Show>
              <ol data-brain="steps" aria-label={t("vxs.brain.document.progress")}>
                <For each={steps(current().document)}>
                  {(step) => (
                    <li data-state={step.state}>
                      <span aria-hidden="true">
                        <Show when={step.state === "done"} fallback={<span data-part="dot" />}>
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          >
                            <path d="M5.5 12.5l4 4 9-9" />
                          </svg>
                        </Show>
                      </span>
                      {step.label}
                    </li>
                  )}
                </For>
              </ol>
              <For each={current().warnings}>
                {(warning) => <p data-part="meta">{typographic(warningLabel(warning, current().document))}</p>}
              </For>
              <Show when={current().held.length > 0}>
                <p data-brain="warning">{typographic(heldLabel(current().held, !!current().document.pages))}</p>
              </Show>
              <Show when={approvable(current().document)}>
                <div
                  ref={(element) => keepFocus(element, () => buttons[VIEWS.findIndex((item) => item.value === view())])}
                  data-brain="buttons"
                >
                  <Action onClick={() => void decide("approve", t("vxs.brain.documents.approved"))}>
                    {t("vxs.brain.approve")}
                  </Action>
                  <Action kind="ghost" onClick={() => void decide("reject", forgottenLabel(current().document.title))}>
                    {t("vxs.brain.reject")}
                  </Action>
                </div>
              </Show>

              <div data-brain="views" role="tablist" aria-label={t("vxs.brain.document.show")}>
                <For each={VIEWS}>
                  {(item, index) => (
                    <button
                      ref={(element) => (buttons[index()] = element)}
                      type="button"
                      role="tab"
                      id={`vxs-brain-view-${item.value}`}
                      aria-controls="vxs-brain-view"
                      aria-selected={view() === item.value}
                      tabIndex={view() === item.value ? 0 : -1}
                      data-view={item.value}
                      onClick={() => setView(item.value)}
                      onKeyDown={(event) => {
                        const next = tabStep(event.key, index(), VIEWS.length)
                        if (next === undefined) return
                        event.preventDefault()
                        setView(VIEWS[next]!.value)
                        buttons[next]?.focus()
                      }}
                    >
                      {t(item.label)}
                    </button>
                  )}
                </For>
              </div>
              <div data-brain="said" role="status">
                <Show when={brain.status()?.tone === "ok"}>
                  <p>{brain.status()?.text}</p>
                </Show>
              </div>
              <div role="tabpanel" id="vxs-brain-view" aria-labelledby={`vxs-brain-view-${view()}`}>
                <Switch>
                  <Match when={view() === "learned"}>
                    <Learned detail={current()} documentID={props.documentID} review={props.review} />
                  </Match>
                  <Match when={view() === "outline"}>
                    <Outline
                      detail={current()}
                      onPage={(value) => {
                        setPage(value)
                        setView("pages")
                        buttons[2]?.focus()
                      }}
                    />
                  </Match>
                  <Match when={view() === "pages"}>
                    <Pages detail={current()} page={page()} onPage={setPage} />
                  </Match>
                  <Match when={view() === "links"}>
                    <Links detail={current()} />
                  </Match>
                  <Match when={view() === "history"}>
                    <History detail={current()} />
                  </Match>
                </Switch>
              </div>
              <Forget title={current().document.title} documentID={props.documentID} onGone={props.onBack} />
            </>
          )}
        </Show>
      </Gate>
    </div>
  )
}

function Learned(props: { detail: MemoryDocumentDetail; documentID: string; review: boolean }) {
  const brain = useBrain()
  const t = brain.t
  const [kind, setKind] = createSignal<RecordKind>()
  const [reviewing, setReviewing] = createSignal(props.review)
  // What was set aside here stays in its place in "All", with Restore, although the engine leaves it out of that list.
  const [aside, setAside] = createSignal<{ record: MemoryRecord; before?: string }[]>([])
  const once = createOnce(brain.settled)
  let kinds: HTMLDivElement | undefined
  const [extra, setExtra] = createSignal<{ records: MemoryRecord[]; cursor?: string }>({ records: [] })
  const held = brain.read((client) =>
    client.memory.records.list({ document: props.documentID, status: "held", limit: "100" }, { throwOnError: false }),
  )
  // The list below leaves suggestions out, so when they cannot be read on their own, the ones it has show here.
  const suggested = createMemo(() =>
    (held.value?.records ?? (held.state() === "loading" ? [] : props.detail.records.records)).filter(suggestion),
  )
  const filtered = brain.read(
    (client) => {
      const chosen = kind()
      if (!chosen) return undefined
      return client.memory.records.list(
        { document: props.documentID, kind: chosen, status: "all", limit: "50" },
        { throwOnError: false },
      )
    },
    { question: () => kind() ?? "" },
  )
  const first = () => (kind() ? filtered.value : props.detail.records)
  // What was paged in belongs to the list it was read from; another kind or a change, here or elsewhere, starts again.
  createEffect(
    on(
      [
        kind,
        brain.version,
        createMemo(() => first()?.cursor),
        createMemo(() => JSON.stringify(props.detail.document.stats.kinds)),
      ],
      () => setExtra({ records: [] }),
      { defer: true },
    ),
  )
  // What a model suggested waits in its own box above, so it is not listed twice.
  const records = createMemo(() => {
    const read = [...(first()?.records ?? []), ...extra().records].filter(
      (record) => !suggestion(record) && (!kind() || record.kind === kind()),
    )
    if (kind()) return read
    return aside().reduce((list, item) => {
      if (list.some((record) => record.id === item.record.id)) return list
      return list.toSpliced(list.findIndex((record) => record.id === item.before) + 1, 0, item.record)
    }, read)
  })
  const putAside = (record: MemoryRecord) => {
    const at = records().findIndex((item) => item.id === record.id)
    setAside((list) => [
      ...list.filter((item) => item.record.id !== record.id),
      { record: { ...record, status: "archived" }, before: records()[at - 1]?.id },
    ])
  }
  const cursor = () => (extra().records.length > 0 ? extra().cursor : first()?.cursor)
  const anchors = (id: string) => props.detail.anchors.filter((anchor) => anchor.owner === id)
  const more = async () => {
    const chosen = kind()
    const at = cursor()
    if (!at) return
    const asked = brain.version()
    const result = await brain
      .client()
      ?.memory.records.list(
        {
          document: props.documentID,
          ...(chosen ? { kind: chosen } : {}),
          status: "all",
          cursor: at,
          limit: "50",
        },
        { throwOnError: false },
      )
      .catch(() => undefined)
    if (!result?.data) return brain.fail(t("vxs.brain.failed"))
    const found = result.data
    if (kind() !== chosen || brain.version() !== asked) return
    setExtra((current) => ({ records: [...current.records, ...found.records], cursor: found.cursor }))
    // With nothing more to show the button goes: the first of the new records takes the focus.
    const next = `[data-record="${found.records[0]?.id}"] button`
    restoreFocus(Promise.resolve(), () => document.querySelector<HTMLElement>(next))
  }
  return (
    <>
      <FindMore
        documentID={props.documentID}
        counts={kindCounts(props.detail.document.stats.kinds)}
        offered={props.detail.distill === true}
        onDone={() => setReviewing(true)}
      />
      <Show when={suggested().length > 0}>
        <div
          ref={(element) => keepFocus(element, () => kinds?.querySelector<HTMLElement>('[aria-pressed="true"]'))}
          data-brain="list"
          data-strong=""
          data-suggestions=""
        >
          <div data-brain="row" data-height="44">
            <Diamond />
            <span data-part="title">{suggestionsLabel(suggested().length, suggestedBy(props.detail.history))}</span>
            <Action
              data-plus=""
              onClick={() =>
                void once(() =>
                  brain.act(
                    (client) =>
                      client.memory.documents.update({ documentID: props.documentID, action: "keep-suggestions" }),
                    t("vxs.brain.record.kept.all"),
                  ),
                )
              }
            >
              <Glyph name="check" />
              {t("vxs.brain.record.keep.all")}
            </Action>
            <Action kind="ghost" aria-expanded={reviewing()} onClick={() => setReviewing(!reviewing())}>
              {t(reviewing() ? "vxs.brain.record.hide" : "vxs.brain.record.review")}
            </Action>
          </div>
          <Show when={reviewing()}>
            <For each={suggested()}>{(record) => <RecordCard record={record} anchors={anchors(record.id)} />}</For>
          </Show>
        </div>
      </Show>
      <div
        ref={(element) => (kinds = element)}
        data-brain="filters"
        data-kinds=""
        role="group"
        aria-label={t("vxs.brain.record.kind")}
      >
        <button type="button" data-brain="filter" aria-pressed={!kind()} onClick={() => setKind(undefined)}>
          {t("vxs.brain.record.all")}
        </button>
        <For each={RECORD_KINDS.filter((item) => (props.detail.document.stats.kinds[item] ?? 0) > 0)}>
          {(item) => (
            <button type="button" data-brain="filter" aria-pressed={kind() === item} onClick={() => setKind(item)}>
              {recordKindLabel(item, true)}
              <span>{props.detail.document.stats.kinds[item]}</span>
            </button>
          )}
        </For>
      </div>
      <Gate state={kind() ? filtered.state() : "ready"} has={!kind() || !!filtered.value} retry={filtered.retry}>
        <Show
          when={records().length > 0 || cursor()}
          fallback={
            <p data-brain="quiet" data-first="">
              {t(
                props.detail.document.status === "queued" || props.detail.document.status === "reading"
                  ? "vxs.brain.record.reading"
                  : "vxs.brain.record.none",
              )}
            </p>
          }
        >
          <div data-brain="list" data-records="">
            <For each={records()}>
              {(record) => <RecordCard record={record} anchors={anchors(record.id)} onAside={() => putAside(record)} />}
            </For>
            <Show when={cursor()}>
              <button type="button" data-brain="show-more" onClick={() => void more()}>
                {t("vxs.brain.record.more.show")}
              </button>
            </Show>
          </div>
        </Show>
      </Gate>
    </>
  )
}

/** What was learned, in numbers, and asking a model for more: first what it would send, then only on Send. */
function FindMore(props: { documentID: string; counts: string; offered: boolean; onDone: () => void }) {
  const brain = useBrain()
  const t = brain.t
  let counts: HTMLDivElement | undefined
  const [estimate, setEstimate] = createSignal<MemoryDistillEstimate>()
  const [busy, setBusy] = createSignal(false)
  const ask = async () => {
    const client = brain.client()
    if (!client || busy()) return
    const back = holdFocus()
    setBusy(true)
    const result = await client.memory.distill
      .estimate({ documentID: props.documentID }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setBusy(false)
    back()
    if (!result.data) return brain.fail(refusal(result.error).message ?? t("vxs.brain.document.find.failed"))
    setEstimate(result.data)
  }
  const send = async () => {
    const client = brain.client()
    if (!client || busy()) return
    const back = holdFocus()
    setBusy(true)
    const result = await askEngine(client, () =>
      client.memory.distill.run({ documentID: props.documentID }, { throwOnError: false }),
    ).catch((cause: unknown) => ({ error: cause, data: undefined }))
    setBusy(false)
    back()
    setEstimate(undefined)
    if (!result.data) return brain.fail(refusal(result.error).message ?? t("vxs.brain.document.send.failed"))
    brain.say(distilledLabel(result.data))
    props.onDone()
    brain.refresh()
  }
  return (
    <>
      <div ref={(element) => (counts = element)} data-brain="counts">
        <span>{props.counts}</span>
        <Show when={props.offered && !estimate()}>
          <Action disabled={busy()} onClick={() => void ask()}>
            {t("vxs.brain.document.find")}
          </Action>
        </Show>
      </div>
      <Show when={estimate()}>
        {(current) => {
          // The button that opened this was away meanwhile, so it is a new one that takes the focus back.
          onCleanup(() => restoreFocus(Promise.resolve(), () => counts?.querySelector("button")))
          return (
            <div
              ref={(element) => queueMicrotask(() => element.focus())}
              data-brain="estimate"
              role="group"
              tabIndex={-1}
              aria-label={t("vxs.brain.document.find")}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || busy()) return
                event.preventDefault()
                event.stopPropagation()
                setEstimate(undefined)
              }}
            >
              <p>{typographic(DISTILL)}</p>
              <p data-part="runs">{distillEstimateLabel(current())}</p>
              <div data-brain="buttons">
                <Action kind="primary" disabled={busy() || !!current().refused} onClick={() => void send()}>
                  {t(busy() ? "vxs.brain.document.sending" : "vxs.brain.document.send")}
                </Action>
                <Action kind="ghost" disabled={busy()} onClick={() => setEstimate(undefined)}>
                  {t("vxs.brain.cancel")}
                </Action>
              </div>
            </div>
          )
        }}
      </Show>
    </>
  )
}

function Outline(props: { detail: MemoryDocumentDetail; onPage: (page: number) => void }) {
  const t = useBrain().t
  return (
    <Show
      when={props.detail.outline.length > 0}
      fallback={
        <p data-brain="quiet" data-first="">
          {t("vxs.brain.document.outline.none")}
        </p>
      }
    >
      <ol data-brain="outline">
        <For each={outlineRows(props.detail, props.detail.document.unread)}>
          {(row) => {
            const start = /\d+/.exec(row.pages)?.[0]
            return (
              <li style={{ "padding-left": `${row.level * 16}px` }}>
                <button
                  type="button"
                  data-brain="filter"
                  disabled={!start || !props.detail.document.pages}
                  onClick={() => props.onPage(Number(start))}
                >
                  {row.heading}
                  <span>{row.pages}</span>
                </button>
                <Show when={row.unread}>
                  <Tag dot="needs">{t("vxs.brain.document.unread")}</Tag>
                </Show>
              </li>
            )
          }}
        </For>
      </ol>
    </Show>
  )
}

function Pages(props: { detail: MemoryDocumentDetail; page: number; onPage: (page: number) => void }) {
  const brain = useBrain()
  const t = brain.t
  const read = brain.read(
    (client) =>
      props.detail.document.pages
        ? client.memory.documents.page(
            { documentID: props.detail.document.id, page: String(props.page) },
            { throwOnError: false },
          )
        : undefined,
    { question: () => `${props.detail.document.id} ${props.page}` },
  )
  return (
    <Show
      when={props.detail.document.pages}
      fallback={
        <p data-brain="quiet" data-first="">
          {t("vxs.brain.document.pages.none")}
        </p>
      }
    >
      {(pages) => (
        <>
          <div data-brain="pager">
            <Action kind="ghost" disabled={props.page <= 1} onClick={() => props.onPage(props.page - 1)}>
              {t("vxs.brain.document.previous")}
            </Action>
            <label>
              {t("vxs.brain.document.page")}
              <input
                data-brain="field"
                type="number"
                min="1"
                max={pages()}
                value={props.page}
                onChange={(event) => {
                  const value = Math.round(Number(event.currentTarget.value))
                  if (value >= 1 && value <= pages()) return props.onPage(value)
                  event.currentTarget.value = String(props.page)
                }}
              />
              {t("vxs.brain.document.of", { count: pages() })}
            </label>
            <Action kind="ghost" disabled={props.page >= pages()} onClick={() => props.onPage(props.page + 1)}>
              {t("vxs.brain.document.next")}
            </Action>
          </div>
          <Gate state={read.state()} has={!!read.value} retry={read.retry}>
            <Show when={read.value}>
              {(shown) => (
                <div data-brain="sheet">
                  <p data-part="meta">{pageHeading(shown())}</p>
                  <For each={shown().passages} fallback={<p data-part="meta">{t("vxs.brain.document.page.empty")}</p>}>
                    {(passage) => (
                      <section>
                        <Show when={passage.section}>
                          <p data-part="meta">{passage.section}</p>
                        </Show>
                        <Show when={passage.hold}>
                          {(hold) => (
                            <p data-brain="warning">
                              {t("vxs.brain.document.held", { why: typographic(documentHoldLabel(hold())) })}
                            </p>
                          )}
                        </Show>
                        <p data-part="words">
                          <For each={highlight(passage)}>
                            {(span) => (
                              <Show when={span.record} fallback={span.text}>
                                {(mark) => (
                                  <mark title={`${recordKindLabel(mark().kind)} ${mark().id}`}>{span.text}</mark>
                                )}
                              </Show>
                            )}
                          </For>
                        </p>
                      </section>
                    )}
                  </For>
                </div>
              )}
            </Show>
          </Gate>
        </>
      )}
    </Show>
  )
}

function Links(props: { detail: MemoryDocumentDetail }) {
  const t = useBrain().t
  return (
    <Show
      when={props.detail.anchors.length > 0}
      fallback={
        <p data-brain="quiet" data-first="">
          {t("vxs.brain.document.links.none")}
        </p>
      }
    >
      <div data-brain="list" data-spaced="">
        <For each={codeLinks(props.detail.anchors, props.detail.records.records)}>
          {(group) => <LinkGroup owner={group.owner} record={group.record} anchors={group.anchors} />}
        </For>
      </div>
    </Show>
  )
}

/** One record with the code it is linked to. One that is not in the document's first records is read on its own. */
function LinkGroup(props: {
  owner: string
  record?: Pick<MemoryRecord, "id" | "kind" | "card">
  anchors: readonly MemoryAnchor[]
}) {
  const brain = useBrain()
  const t = brain.t
  const once = createOnce(brain.settled)
  const found = brain.read(
    (client) =>
      props.record ? undefined : client.memory.records.get({ recordID: props.owner }, { throwOnError: false }),
    { question: () => props.owner },
  )
  const record = () => props.record ?? found.value?.record
  return (
    <article data-brain="record" aria-label={record()?.card ?? props.owner}>
      <div data-part="head">
        <Show when={record()}>{(shown) => <Tag>{recordKindLabel(shown().kind)}</Tag>}</Show>
        <span data-part="space" />
        <span data-part="id">{props.owner}</span>
      </div>
      <Show when={record()}>
        {(shown) => (
          <p data-part="words">
            <For each={evidence(shown().card, props.anchors[0]?.symbol)}>
              {(span) => (
                <Show when={span.mark} fallback={span.text}>
                  <mark>{span.text}</mark>
                </Show>
              )}
            </For>
          </p>
        )}
      </Show>
      <For each={props.anchors}>
        {(anchor) => (
          <div data-part="link">
            <span data-part="meta">{typographic(anchorLine(anchor))}</span>
            <Action
              kind="ghost"
              onClick={() =>
                void once(() =>
                  brain.act(
                    (client) => client.memory.records.update({ recordID: props.owner, unlink: anchor.id }),
                    t("vxs.brain.document.unlinked"),
                  ),
                ).then((done) => {
                  if (!done) return
                  restoreFocus(
                    brain.settled(),
                    () =>
                      document.querySelector<HTMLElement>('#vxs-brain-view [data-part="link"] button') ??
                      document.querySelector<HTMLElement>("#vxs-brain-view-links"),
                  )
                })
              }
            >
              {t("vxs.brain.document.unlink")}
            </Action>
          </div>
        )}
      </For>
    </article>
  )
}

function History(props: { detail: MemoryDocumentDetail }) {
  const t = useBrain().t
  return (
    <>
      <p data-brain="note" data-lead="">
        {usageLabel(props.detail.usage)}
      </p>
      <Show
        when={props.detail.history.length > 0}
        fallback={<p data-brain="quiet">{t("vxs.brain.document.history.none")}</p>}
      >
        <ol data-brain="reviewed" data-history="">
          <For each={props.detail.history}>
            {(event) => (
              <li>
                <span data-part="kind">{historyDate(event.at)}</span>
                <span data-part="words">{typographic(historyLine(event))}</span>
                <Show when={event.record}>{(record) => <span data-part="id">{record()}</span>}</Show>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </>
  )
}

function Forget(props: { title: string; documentID: string; onGone: () => void }) {
  const brain = useBrain()
  const t = brain.t
  const [asking, setAsking] = createSignal(false)
  const once = createOnce(brain.settled)
  let opener: HTMLButtonElement | undefined
  const cancel = () => {
    setAsking(false)
    queueMicrotask(() => opener?.focus())
  }
  return (
    <div data-brain="foot">
      <Show
        when={asking()}
        fallback={
          <Action
            kind="remove"
            ref={(element: HTMLButtonElement) => (opener = element)}
            onClick={() => setAsking(true)}
          >
            {t("vxs.brain.document.forget")}
          </Action>
        }
      >
        <div
          data-part="ask"
          role="group"
          aria-label={t("vxs.brain.document.forget")}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.preventDefault()
            event.stopPropagation()
            cancel()
          }}
        >
          <p>{FORGET}</p>
          <Action
            kind="danger"
            onClick={async () => {
              const gone = await once(() =>
                brain.act(
                  (client) => client.memory.documents.remove({ documentID: props.documentID }),
                  forgottenLabel(props.title),
                ),
              )
              if (gone) props.onGone()
            }}
          >
            {t("vxs.brain.forget")}
          </Action>
          <Action
            kind="ghost"
            ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
            onClick={cancel}
          >
            {t("vxs.brain.cancel")}
          </Action>
        </div>
      </Show>
    </div>
  )
}
