import { For, Show, createEffect, createMemo, createSignal, on } from "solid-js"
import type { Message, MemoryResearchSource, ResearchNote } from "@vectordevai/sdk/v2/client"
import { ResearchSignals } from "@vectordevai/core/research/signals"
import { useLocal } from "@/context/local"
import { usePermission } from "@/context/permission"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { useSignature } from "@/signature/flag"
import { askModel } from "@/features/zdr/ask"
import { formatServerError } from "@/utils/server-errors"
import { stopSignal } from "@/utils/stop-signal"
import { showToast } from "@/utils/toast"
import { SignatureSources } from "./signature-sources"
import { ResearchSourceViewer } from "./source-viewer"
import { useResearchBrowsers } from "./use-research-browsers"
import { useResearchRun } from "./use-research-run"
import {
  AGENT,
  GUEST,
  PREVIEW,
  VIEW_ONLY,
  WRAP_UP,
  chipText,
  scopeLabel,
  statusLabel,
  type BrowserChip,
  type OpenSources,
} from "./research-model"
import "./research.css"

const RUN_STATUS: Record<string, string> = {
  planned: "planned",
  running: "researching",
  done: "done",
  stopped: "stopped",
  failed: "failed",
}

/**
 * The Sources tab (section 8.3): the run's searches, one row per source with its status, signals and notes, the saved
 * text of each, the research browsers working for the run, and Wrap up. The routes are the owner's, so a guest is told
 * whose they are.
 */
export function ResearchSourcesTab(props: ResearchSourcesProps) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<LegacySources {...props} />}>
      <SignatureSources {...props} />
    </Show>
  )
}

export type ResearchSourcesProps = {
  sessionID: string
  /** What a citation or a research row asked to open. */
  request?: OpenSources
  onOpenInBrowser: (url: string) => void
}

function LegacySources(props: ResearchSourcesProps) {
  const sdk = useSDK()
  const permission = usePermission()
  const sync = useSync()
  const local = useLocal()
  const [picked, setPicked] = createSignal<string>()
  const [viewing, setViewing] = createSignal<{ source: string; note?: string }>()
  const research = useResearchRun({ sessionID: () => props.sessionID, runID: picked })
  const runs = research.runs
  const runID = research.runID
  const detail = research.detail

  // A citation or a research row asked for a run, a source or a note.
  createEffect(
    on(
      () => props.request,
      (request) => {
        if (!request) return
        if (request.runID) setPicked(request.runID)
        if (request.source) setViewing({ source: request.source, note: request.note })
      },
    ),
  )

  const run = () => detail()?.run
  const notes = createMemo(() => {
    const map = new Map<string, ResearchNote[]>()
    for (const note of detail()?.notes ?? []) map.set(note.source, [...(map.get(note.source) ?? []), note])
    return map
  })
  const viewed = createMemo(() => {
    const current = viewing()
    if (!current) return undefined
    const source = detail()?.sources.find((item) => item.id === current.source)
    return source ? { source, note: current.note } : undefined
  })
  const [wrapping, setWrapping] = createSignal(false)
  const wrapUp = async () => {
    const client = sdk().client
    const lead = run()?.session_id ?? props.sessionID
    // Stopped or undone while it waits, no report is asked for.
    const ended = stopSignal(lead)
    setWrapping(true)
    // The report is written by the model the research was asked with, which the conversation says once it was read.
    await sync()
      .session.sync(lead)
      .catch(() => undefined)
    const last = (sync().data.message?.[lead] ?? []).findLast(
      (message): message is Extract<Message, { role: "user" }> => message.role === "user",
    )
    if (!(await permission.settle(lead, sdk().directory, client))) return void setWrapping(false)
    await askModel(local.zdr, async () =>
      ended.aborted
        ? undefined
        : client.session.promptAsync({
            sessionID: lead,
            agent: AGENT,
            ...(last ? { model: { providerID: last.model.providerID, modelID: last.model.modelID } } : {}),
            ...(last?.model.variant ? { variant: last.model.variant } : {}),
            parts: [{ type: "text", text: WRAP_UP }],
          }),
    )
      .catch((error: unknown) =>
        showToast({
          title: "Could not ask for the report",
          description: formatServerError(error),
          variant: "error",
        }),
      )
      .finally(() => setWrapping(false))
  }

  // Until the first answers are here the pane says so, and has nothing else. Later reads leave it as it is.
  const opened = createMemo((before: boolean) => before || (!research.listing() && research.answered()), false)

  return (
    <Show
      when={opened()}
      fallback={
        <div role="status" class="p-4 text-13-regular text-text-weak">
          Reading sources…
        </div>
      }
    >
      <div data-component="research-sources">
        <div data-slot="research-sources-head">
          <div data-slot="research-row">
            <span data-slot="research-title">Sources</span>
            <span data-component="research-preview-label">{PREVIEW}</span>
            <Show when={run()?.status === "running" && run()?.session_id === props.sessionID}>
              <button
                type="button"
                data-slot="research-button"
                style={{ "margin-left": "auto" }}
                disabled={wrapping()}
                onClick={() => void wrapUp()}
              >
                Wrap up
              </button>
            </Show>
          </div>
          <Show when={run()}>
            {(current) => (
              <>
                <div data-slot="research-source-title">{current().question}</div>
                <div data-slot="research-muted">
                  {[
                    current().depth === "deep" ? "Deep" : "Focused",
                    scopeLabel(current().scope),
                    RUN_STATUS[current().status] ?? current().status,
                    `${current().pages} page${current().pages === 1 ? "" : "s"}`,
                    `${current().searches} search${current().searches === 1 ? "" : "es"}`,
                  ].join(" · ")}
                </div>
              </>
            )}
          </Show>
          <Show when={runs().length > 1}>
            <select
              data-slot="research-input"
              aria-label="Research run"
              value={runID()}
              onChange={(event) => {
                setPicked(event.currentTarget.value)
                setViewing(undefined)
              }}
            >
              <For each={runs()}>
                {(id, index) => (
                  <option value={id}>
                    Research {index() + 1}
                    {id === runID() && run() ? `: ${run()!.question.slice(0, 60)}` : ""}
                  </option>
                )}
              </For>
            </select>
          </Show>
        </div>

        <div data-slot="research-sources-body">
          <Show when={!research.guest()} fallback={<div data-slot="research-notice">{GUEST}</div>}>
            <ResearchBrowsers runs={runs()} lead={run()?.session_id ?? props.sessionID} />
            <Show
              when={viewed()}
              fallback={
                <SourceList
                  queries={detail()?.queries ?? []}
                  sources={detail()?.sources ?? []}
                  notes={notes()}
                  pending={research.pending()}
                  empty={
                    !runID()
                      ? "Sources appear here once a research plan starts."
                      : research.loading()
                        ? "Reading the run…"
                        : "No sources yet."
                  }
                  onOpen={(source) => setViewing({ source })}
                />
              }
            >
              {(current) => (
                <ResearchSourceViewer
                  runID={runID()!}
                  source={current().source}
                  notes={notes().get(current().source.id) ?? []}
                  focus={current().note}
                  onBack={() => setViewing(undefined)}
                  onOpenInBrowser={props.onOpenInBrowser}
                />
              )}
            </Show>
          </Show>
        </div>
      </div>
    </Show>
  )
}

function SourceList(props: {
  queries: readonly string[]
  sources: readonly MemoryResearchSource[]
  notes: ReadonlyMap<string, readonly ResearchNote[]>
  pending: readonly string[]
  empty: string
  onOpen: (source: string) => void
}) {
  return (
    <div data-component="research-card">
      <Show when={props.queries.length > 0}>
        <details>
          <summary>
            {props.queries.length} search{props.queries.length === 1 ? "" : "es"} so far
          </summary>
          <ol data-slot="research-queries">
            <For each={props.queries}>{(query) => <li>{query}</li>}</For>
          </ol>
        </details>
      </Show>
      <For each={props.pending}>
        {(url) => (
          <div data-slot="research-source">
            <div data-slot="research-source-head">
              <span data-slot="research-source-title">{url}</span>
              <span data-slot="research-status">reading</span>
            </div>
          </div>
        )}
      </For>
      <For each={props.sources}>
        {(source) => (
          <button type="button" data-slot="research-source" onClick={() => props.onOpen(source.id)}>
            <span data-slot="research-source-head">
              <span data-slot="research-source-id">{source.id}</span>
              <span data-slot="research-source-title">{source.title || source.url}</span>
              <span data-slot="research-status" data-status={source.status}>
                {statusLabel(source)}
              </span>
            </span>
            <span data-slot="research-muted">{source.site}</span>
            <Show when={source.signals}>
              {(signals) => (
                <span data-slot="research-row">
                  <For each={ResearchSignals.labels(signals())}>
                    {(label) => <span data-slot="research-tag">{label}</span>}
                  </For>
                </span>
              )}
            </Show>
            <Show when={(props.notes.get(source.id) ?? []).length > 0}>
              <ul data-slot="research-notes">
                <For each={props.notes.get(source.id)}>
                  {(note) => (
                    <li data-paraphrase={note.support ? undefined : "true"}>
                      {note.id}: {note.claim}
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </button>
        )}
      </For>
      <Show when={props.sources.length === 0 && props.pending.length === 0}>
        <div data-slot="research-muted">{props.empty}</div>
      </Show>
    </div>
  )
}

/**
 * One chip per research browser of these runs (section 5.6a), on the desktop. A chip opens a view-only watch: about two
 * snapshots a second, and Stop. Stop closes that browser; on a researcher's chip it also ends that researcher.
 */
function ResearchBrowsers(props: { runs: readonly string[]; lead: string }) {
  const browsers = useResearchBrowsers(
    () => props.runs,
    () => props.lead,
  )
  const toggle = (chip: BrowserChip) => browsers.select(browsers.selected()?.id === chip.id ? undefined : chip.id)

  return (
    <Show when={browsers.chips().length > 0}>
      <div data-component="research-card" style={{ "margin-bottom": "12px" }}>
        <span data-slot="research-label">Research browsers</span>
        <div data-slot="research-browsers">
          <For each={browsers.chips()}>
            {(chip) => (
              <button
                type="button"
                data-slot="research-browser-chip"
                data-state={chip.state}
                aria-pressed={browsers.selected()?.id === chip.id}
                onClick={() => toggle(chip)}
              >
                {chipText(chip)}
              </button>
            )}
          </For>
        </div>
        <Show when={browsers.selected()}>
          {(chip) => (
            <div data-slot="research-watch">
              <div data-slot="research-row">
                <span data-slot="research-muted" style={{ flex: "1 1 auto" }}>
                  {VIEW_ONLY}
                </span>
                <button
                  type="button"
                  data-slot="research-button"
                  data-variant="danger"
                  onClick={() => void browsers.stop(chip())}
                >
                  {chip().sessionID === props.lead ? "Stop browsing" : "Stop researcher"}
                </button>
              </div>
              <Show when={browsers.picture()} fallback={<div data-slot="research-muted">Waiting for the page…</div>}>
                {(image) => <img src={image()} alt={`What ${chip().label} sees`} draggable={false} />}
              </Show>
            </div>
          )}
        </Show>
      </div>
    </Show>
  )
}
