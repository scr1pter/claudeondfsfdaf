import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { For, Show, Suspense, createComputed, createEffect, createMemo, createSignal, createUniqueId, on, type JSX } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"
import { GUEST, VIEW_ONLY, chipText, type BrowserChip } from "./research-model"
import { atWork, useLanes, useRunGroups, useSettled } from "./research-rows"
import {
  reportHead,
  runMeta,
  runStatus,
  runTitle,
  searchTitles,
  sourceRows,
  type Lane,
  type SourceRow,
} from "./research-view"
import { ResearchReportArticle } from "./report-article"
import { Note, Orbit, Stopped } from "./signature-parts"
import { ResearchSourceViewer } from "./source-viewer"
import type { ResearchSourcesProps } from "./sources-tab"
import { useResearchBrowsers } from "./use-research-browsers"
import { useResearchRun } from "./use-research-run"

/**
 * The Sources pane in the Signature shell: what a researcher's browser sees while the run works, then every source in
 * the order it was read, each with its notes. It also shows the report until the Artifacts pane is there to.
 */
export function SignatureSources(props: ResearchSourcesProps) {
  const language = useLanguage()
  const sync = useSync()
  const [picked, setPicked] = createSignal<string>()
  const [reading, setReading] = createSignal(false)
  const [opened, setOpened] = createSignal<string>()
  const [viewing, setViewing] = createSignal<{ source: string; note?: string }>()
  const research = useResearchRun({ sessionID: () => props.sessionID, runID: picked })
  const detail = research.detail
  const run = () => detail()?.run
  const lead = () => run()?.session_id ?? props.sessionID
  const groups = useRunGroups(lead)
  const group = createMemo(() => groups().find((item) => item.runID === research.runID()))
  const lanes = useLanes(group)
  // A lead the build agent started works in a session of its own, which nothing else has loaded.
  createEffect(() => {
    if (lead() !== props.sessionID) void sync().session.sync(lead())
  })
  const live = () => lanes().filter(atWork)
  // The answer to another question is not this run's work.
  const busy = () => group()?.current !== false && sync().data.session_working(lead())
  const settled = useSettled(() => !busy() && live().length === 0)
  const status = () =>
    runStatus({
      saved: run()?.status,
      group: group(),
      working: busy(),
      live: live().length,
      settled: settled(),
    })
  const working = () => status() === "running"
  // Reconciled by source, so a row keeps its place and the keyboard while the run saves more of them.
  const [list, setList] = createStore<{ rows: SourceRow[] }>({ rows: [] })
  createComputed(() =>
    setList(
      "rows",
      reconcile(
        sourceRows({
          sources: detail()?.sources ?? [],
          notes: detail()?.notes ?? [],
          pending: status() === "done" ? [] : research.pending(),
          stopped: !working(),
          titles: searchTitles([...research.parts()]),
        }),
        { key: "id" },
      ),
    ),
  )
  const rows = () => list.rows
  const viewed = createMemo(() => {
    const current = viewing()
    const source = detail()?.sources.find((item) => item.id === current?.source)
    return current && source ? { source, note: current.note } : undefined
  })
  const heading = createUniqueId()
  let root: HTMLDivElement | undefined

  // A citation, a research row or the report's card asked for something here.
  createEffect(
    on(
      () => props.request,
      (request) => {
        if (!request) return
        if (request.runID) setPicked(request.runID)
        setReading(request.view === "report")
        setViewing(undefined)
        if (request.source) reveal(request.source)
      },
    ),
  )
  // A new run in this chat is the one to watch. When the newest one was forgotten, a run the person picked stays.
  createEffect(
    on(
      research.runs,
      (runs, before) => {
        const newest = runs.at(-1)
        if (!before || newest === before.at(-1)) return
        if (picked() && newest && before.includes(newest)) return
        setPicked(undefined)
        setReading(false)
        setViewing(undefined)
      },
      { defer: true },
    ),
  )
  const [wanted, setWanted] = createSignal<string>()
  const reveal = (source: string) => {
    setReading(false)
    setViewing(undefined)
    setOpened(source)
    setWanted(source)
  }
  createEffect(() => {
    const source = wanted()
    // Another run can have a source of the same number: wait until the one asked for is here.
    if (!source || run()?.id !== research.runID() || !rows().some((row) => row.id === source)) return
    setWanted(undefined)
    requestAnimationFrame(() => {
      const row = root?.querySelector<HTMLElement>(`[data-source="${CSS.escape(source)}"]`)
      row?.scrollIntoView({ block: "nearest" })
      row?.querySelector("button")?.focus({ preventScroll: true })
    })
  })

  // What had the keyboard is gone once a view changes, so the next thing to use takes it.
  const focus = (selector: string) =>
    requestAnimationFrame(() => root?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }))

  const searches = () => {
    const count = run()?.searches ?? 0
    const form = count === 1 ? "one" : "other"
    return language.t(working() ? `vxs.research.pane.searches.soFar.${form}` : `vxs.research.pane.searches.${form}`, {
      count,
    })
  }

  return (
    <div data-vxs-research="sources" ref={root}>
      <Show when={!research.guest()} fallback={<Message>{GUEST}</Message>}>
        <Show
          when={research.runID()}
          fallback={<Message>{language.t(research.listing() ? "vxs.research.pane.loading" : "vxs.research.pane.none")}</Message>}
        >
          {(runID) => (
            <Show
              when={detail()}
              fallback={
                <Show
                  when={research.failed()}
                  fallback={
                    <Show when={research.forgotten()} fallback={<Message>{language.t("vxs.research.pane.loading")}</Message>}>
                      <div data-slot="message">
                        <Note>{language.t("vxs.research.report.forgotten")}</Note>
                      </div>
                    </Show>
                  }
                >
                  <Message>
                    {language.t("vxs.research.pane.failed")}
                    <VxsButton size={24} onClick={research.reload}>
                      {language.t("vxs.research.pane.retry")}
                    </VxsButton>
                  </Message>
                </Show>
              }
            >
              <Show
                when={reading() && detail()?.report}
                fallback={
                  <Show
                    when={viewed()}
                    fallback={
                      <>
                        <Browsers
                          title={runTitle({ status: status(), live: live().length, lanes: lanes().length })}
                          runID={runID()}
                          lead={lead()}
                          status={status()}
                          others={live().length}
                          lanes={lanes()}
                        />
                        <Show when={status() === "done"}>
                          <div data-slot="run">
                            <div data-slot="asked">{run()?.question}</div>
                            <div data-slot="meta">
                              {runMeta({
                                run: run()!,
                                lanes: lanes().length,
                                judge: group()?.tasks.some((task) => task.kind === "judge") === true,
                              })}
                            </div>
                          </div>
                        </Show>
                        <div data-slot="bar">
                          <h3 id={heading}>{language.t("vxs.research.pane.sources")}</h3>
                          <span data-slot="meta">{rows().length}</span>
                          <span data-slot="space" />
                          <span data-slot="meta">{searches()}</span>
                        </div>
                        <Show when={rows().length > 0} fallback={<Message>{language.t("vxs.research.pane.empty")}</Message>}>
                          <div data-slot="list" role="list" tabindex="-1" aria-labelledby={heading}>
                            <For each={rows()}>
                              {(row) => (
                                <Source
                                  row={row}
                                  open={opened() === row.id}
                                  url={detail()?.sources.find((source) => source.id === row.id)?.url}
                                  onToggle={() => setOpened((id) => (id === row.id ? undefined : row.id))}
                                  onOpenInBrowser={props.onOpenInBrowser}
                                  onText={() => {
                                    setViewing({ source: row.id, note: row.notes[0]?.id })
                                    focus('[data-slot="scroll"][data-text]')
                                  }}
                                />
                              )}
                            </For>
                          </div>
                        </Show>
                      </>
                    }
                  >
                    {(current) => (
                      <div data-slot="scroll" data-text tabindex="-1" role="region" aria-label={current().source.title}>
                        <Suspense fallback={<Message>{language.t("vxs.research.pane.loading")}</Message>}>
                          <ResearchSourceViewer
                            runID={runID()}
                            source={current().source}
                            notes={(detail()?.notes ?? []).filter((note) => note.source === current().source.id)}
                            focus={current().note}
                            onBack={() => reveal(current().source.id)}
                            onOpenInBrowser={props.onOpenInBrowser}
                          />
                        </Suspense>
                      </div>
                    )}
                  </Show>
                }
              >
                <div data-slot="toolbar">
                  <h2>{reportHead(detail()?.report ?? "").title || language.t("vxs.research.report.title")}</h2>
                  <VxsButton size={24} kind="ghost" onClick={() => {
                      setReading(false)
                      focus('[data-slot="list"]')
                    }}
                  >
                    {language.t("vxs.research.pane.back")}
                  </VxsButton>
                </div>
                <div data-slot="scroll">
                  <ResearchReportArticle
                    sessionID={lead()}
                    runID={runID()}
                    onCite={(cited) => reveal(cited.source)}
                  />
                </div>
              </Show>
            </Show>
          )}
        </Show>
      </Show>
    </div>
  )
}

function Message(props: { children: JSX.Element }) {
  return (
    <div data-slot="message" role="status">
      {props.children}
    </div>
  )
}

type SeenChip = { id: string; runID: string; chip: BrowserChip; stopped: boolean }

/** The toolbar with Stop, and the browsers of the run: a chip for each and the picture of the one picked. */
function Browsers(props: {
  title: string
  runID: string
  lead: string
  status: string | undefined
  /** Researchers still at work. */
  others: number
  lanes: readonly Lane[]
}) {
  const language = useLanguage()
  const browsers = useResearchBrowsers(
    () => [props.runID],
    () => props.lead,
    { steady: true },
  )
  // Every browser seen in this run while the pane is open, so one that was stopped keeps its place and says so.
  const [seen, setSeen] = createStore<{ chips: SeenChip[] }>({ chips: [] })
  const [picked, setPicked] = createSignal<string>()
  const working = () => props.status === "running"
  const halted = () => props.status === "stopped" || props.status === "failed"
  createEffect(
    on([browsers.chips, () => props.runID, halted], ([now, runID, ended]) => {
      const known = seen.chips
        .filter((item) => item.runID === runID)
        .map((item) => ({ ...item, chip: now.find((chip) => chip.id === item.id) ?? item.chip }))
        .filter((item) => item.stopped || ended || now.some((chip) => chip.id === item.id))
      const added = now
        .filter((chip) => !known.some((item) => item.id === chip.id))
        .map((chip) => ({ id: chip.id, runID, chip, stopped: false }))
      setSeen("chips", reconcile([...known, ...added], { key: "id" }))
    }),
  )
  const shown = () => (working() || halted() ? seen.chips : [])
  const isStopped = (item: { stopped: boolean }) => item.stopped || halted()
  const current = createMemo(() => shown().find((item) => item.chip.id === picked()) ?? shown()[0])
  createEffect(() => {
    const item = current()
    browsers.select(item && !isStopped(item) ? item.chip.id : undefined)
  })
  // The desktop numbers browsers as they open and the chat numbers researchers as they start: the chat's name wins, so
  // Stop is never for someone else.
  const name = (chip: BrowserChip) => props.lanes.find((lane) => lane.session === chip.sessionID)?.name ?? chip.label
  const own = () => current()?.chip.sessionID === props.lead
  const stop = async () => {
    const item = current()
    if (!item || isStopped(item)) return
    const id = item.chip.id
    // Its place is kept before the browser goes, or its chip would leave with it.
    const mark = (stopped: boolean) => setSeen("chips", (entry) => entry.id === id, "stopped", stopped)
    mark(true)
    if (await browsers.stop(item.chip)) return
    mark(false)
    showToast({ title: language.t("vxs.research.pane.stop.failed", { name: name(item.chip) }), variant: "error" })
  }

  return (
    <>
      <div data-slot="toolbar">
        <h2>{props.title}</h2>
        <Show when={working() && current()}>
          {(item) => (
            <VxsButton
              size={24}
              kind="ghost"
              disabled={isStopped(item())}
              title={language.t(
                isStopped(item())
                  ? "vxs.research.pane.stop.done"
                  : own()
                    ? "vxs.research.pane.browsing.tip"
                    : "vxs.research.pane.stop.tip",
                { name: name(item().chip) },
              )}
              onClick={() => void stop()}
            >
              {language.t(own() ? "vxs.research.pane.browsing" : "vxs.research.pane.stop")}
            </VxsButton>
          )}
        </Show>
      </div>
      <Show when={current()}>
        {(item) => (
          <section data-slot="browsers" aria-label={language.t("vxs.research.pane.browsers")}>
            <div data-slot="browsers-head">
              <h3>{language.t("vxs.research.pane.browsers")}</h3>
              <span data-slot="space" />
              <span data-slot="pill" title={VIEW_ONLY}>
                {language.t("vxs.research.pane.viewOnly")}
              </span>
            </div>
            <div data-slot="chips" role="group" aria-label={language.t("vxs.research.pane.browsers.choose")}>
              <For each={shown()}>
                {(entry) => (
                  <button
                    type="button"
                    data-slot="chip"
                    data-stopped={isStopped(entry) ? "" : undefined}
                    aria-pressed={entry.chip.id === item().chip.id}
                    title={isStopped(entry) ? chipText({ ...entry.chip, label: name(entry.chip), state: "stopped" }) : chipText({ ...entry.chip, label: name(entry.chip) })}
                    onClick={() => setPicked(entry.chip.id)}
                  >
                    <span data-slot="glyph" aria-hidden="true">
                      <Show when={isStopped(entry)} fallback={<Orbit />}>
                        <Stopped />
                      </Show>
                    </span>
                    <span data-slot="chip-text">
                      {[name(entry.chip), isStopped(entry) ? "stopped" : entry.chip.host || entry.chip.state]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                )}
              </For>
            </div>
            <div data-slot="picture">
              <Show
                when={!isStopped(item())}
                fallback={
                  <div data-slot="halted" role="status">
                    <span data-slot="halted-title">
                      {halted()
                        ? language.t("vxs.research.pane.halted")
                        : language.t("vxs.research.pane.stopped", { name: name(item().chip) })}
                    </span>
                    <span data-slot="halted-text">
                      {language.t(
                        props.status === "failed"
                          ? "vxs.research.pane.failed.text"
                          : halted()
                            ? "vxs.research.pane.halted.text"
                            : own() || props.others === 0
                              ? "vxs.research.pane.stopped.alone"
                              : "vxs.research.pane.stopped.text",
                      )}
                    </span>
                  </div>
                }
              >
                <Show
                  when={browsers.picture()}
                  fallback={
                    <div data-slot="waiting" role="status">
                      <span data-slot="glyph" aria-hidden="true">
                        <Orbit size={12} />
                      </span>
                      {language.t("vxs.research.pane.waiting")}
                    </div>
                  }
                >
                  {(picture) => (
                    <img
                      src={picture()}
                      draggable={false}
                      alt={language.t(
                        item().chip.host ? "vxs.research.pane.picture.host" : "vxs.research.pane.picture",
                        { name: name(item().chip), host: item().chip.host },
                      )}
                    />
                  )}
                </Show>
              </Show>
            </div>
          </section>
        )}
      </Show>
    </>
  )
}

/** One source: its title, where it is from and what became of it. A read one opens to its notes. */
function Source(props: {
  row: SourceRow
  open: boolean
  url: string | undefined
  onToggle: () => void
  onOpenInBrowser: (url: string) => void
  onText: () => void
}) {
  const language = useLanguage()
  const notesID = createUniqueId()
  // A page still being read, or never saved, has nothing to open.
  const saved = () => props.row.number !== undefined
  const web = () => (props.url && /^https?:\/\//.test(props.url) ? props.url : undefined)
  return (
    <div
      role="listitem"
      data-slot="entry"
      data-source={props.row.id}
      data-open={props.open && saved() ? "" : undefined}
    >
      <button
        type="button"
        aria-disabled={saved() ? undefined : true}
        aria-expanded={saved() ? props.open : undefined}
        aria-controls={saved() && props.open ? notesID : undefined}
        aria-label={[props.row.title, props.row.domain, props.row.meta].join(", ")}
        onClick={() => saved() && props.onToggle()}
      >
        <span data-slot="glyph" aria-hidden="true">
          <VxsIcon name="globe" size={14} />
        </span>
        <span data-slot="words">
          <span data-slot="source-title">{props.row.title}</span>
          <span data-slot="source-site">
            {[...(props.row.number === undefined ? [] : [props.row.number]), props.row.domain].join(" · ")}
          </span>
        </span>
        <span data-slot="status">
          <Show when={props.row.reading}>
            <span data-slot="orbit" aria-hidden="true">
              <Orbit />
            </span>
          </Show>
          <span>{props.row.meta}</span>
        </span>
      </button>
      <Show when={props.open && saved()}>
        <div id={notesID}>
          <Show when={props.row.notes.length > 0}>
            <ul aria-label={language.t("vxs.research.pane.notes")}>
              <For each={props.row.notes}>{(note) => <li title={`“${note.quote}”`}>{note.claim}</li>}</For>
            </ul>
          </Show>
          <div data-slot="source-actions">
            <Show when={web()}>
              {(url) => (
                <VxsButton size={20} kind="ghost" onClick={() => props.onOpenInBrowser(url())}>
                  {language.t("vxs.research.pane.open")}
                </VxsButton>
              )}
            </Show>
            <VxsButton size={20} kind="ghost" onClick={props.onText}>
              {language.t("vxs.research.pane.text")}
            </VxsButton>
          </div>
        </div>
      </Show>
    </div>
  )
}
