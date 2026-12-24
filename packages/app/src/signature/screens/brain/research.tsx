// The Deep research runs this repository's memory keeps: read, export, keep and forget.
import type { MemoryResearchDetail, MemoryResearchList } from "@vectordevai/sdk/v2/client"
import { Markdown } from "@vectordevai/session-ui/markdown"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, For, Show } from "solid-js"
import { downloadResearch, type ReportFormat } from "@/features/research/report-download"
import { CITE_PREFIX, HELD, reportMarkdown, size, statusLabel } from "@/features/research/research-model"
import { useBrain } from "./brain"
import { shortDate } from "./format"
import { Action, Caption, Confirm, Gate, Unseen } from "./parts"
import { createOnce, keepFocus, useHandOver } from "./read"

const FORMATS: readonly { value: ReportFormat; label: string }[] = [
  { value: "markdown", label: "Markdown" },
  { value: "docx", label: "Word" },
  { value: "pdf", label: "PDF" },
  { value: "json", label: "JSON" },
]

export function Research() {
  const brain = useBrain()
  const t = brain.t
  const list = brain.read((client) =>
    brain.directory() ? client.memory.research.list({}, { throwOnError: false }) : undefined,
  )
  const kept = () =>
    t("vxs.brain.research.size", { used: size(list.value?.bytes ?? 0), limit: size(list.value?.limit ?? 0) })
  return (
    <>
      <Caption title="vxs.brain.section.research">
        <Show when={(list.value?.runs?.length ?? 0) > 0}>
          <Unseen>{kept()}</Unseen>
        </Show>
      </Caption>
      <Show when={brain.directory()} fallback={<p data-brain="quiet">{t("vxs.brain.research.noRepository")}</p>}>
        <Gate state={list.state()} has={!!list.value} retry={list.retry}>
          <Show
            when={(list.value?.runs?.length ?? 0) > 0}
            fallback={<p data-brain="quiet">{t("vxs.brain.research.none")}</p>}
          >
            <div data-brain="list" title={kept()}>
              <For each={list.value?.runs}>{(item) => <Run item={item} retain={list.value?.retain ?? 30} />}</For>
            </div>
          </Show>
        </Gate>
      </Show>
    </>
  )
}

function Run(props: { item: MemoryResearchList["runs"][number]; retain: number }) {
  const brain = useBrain()
  const t = brain.t
  const [open, setOpen] = createSignal<"report" | "forget">()
  const once = createOnce(brain.settled)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  const run = () => props.item.run
  const held = () => (run().kept ? undefined : `${HELD} ${t("vxs.brain.research.retain", { days: props.retain })}`)
  const facts = () =>
    [
      shortDate(run().created_at),
      t(props.item.sources === 1 ? "vxs.brain.research.source" : "vxs.brain.research.sources", {
        count: props.item.sources,
      }),
      t(props.item.notes === 1 ? "vxs.brain.research.note" : "vxs.brain.research.notes", { count: props.item.notes }),
      size(props.item.bytes),
      ...(run().kept ? [] : [t("vxs.brain.research.retain", { days: props.retain })]),
    ].join(" · ")
  const download = async (format: ReportFormat) => {
    const client = brain.client()
    if (!client) return
    await downloadResearch(client, {
      runID: run().id,
      question: run().question,
      created: run().created_at,
      format,
    }).then(
      () => brain.say(t("vxs.brain.research.exported")),
      (error: unknown) => brain.fail(error instanceof Error ? error.message : t("vxs.brain.failed")),
    )
  }
  return (
    <article ref={(element) => (root = element)} data-brain="item" data-run={run().id} aria-label={run().question}>
      <div data-brain="row" data-height="52">
        <div data-part="text">
          <div data-part="line">
            <button
              type="button"
              data-brain="link"
              aria-expanded={open() === "report"}
              title={t("vxs.brain.research.open")}
              onClick={() => setOpen(open() === "report" ? undefined : "report")}
            >
              {run().question}
            </button>
          </div>
          <div data-part="meta" title={held()}>
            {[
              t(run().depth === "deep" ? "vxs.brain.research.deep" : "vxs.brain.research.focused"),
              t(props.item.sources === 1 ? "vxs.brain.research.source" : "vxs.brain.research.sources", {
                count: props.item.sources,
              }),
              t(run().kept ? "vxs.brain.research.kept" : "vxs.brain.research.notKept"),
            ].join(" · ")}
            <Show when={held()}>{(text) => <Unseen>{text()}</Unseen>}</Show>
          </div>
        </div>
        <Show when={!run().kept}>
          <Action
            ref={(element: HTMLButtonElement) =>
              keepFocus(element, () => root?.querySelector<HTMLElement>('[data-brain="link"]'))
            }
            onClick={() =>
              void once(() =>
                brain.act(
                  (client) => client.memory.research.keep({ runID: run().id }),
                  t("vxs.brain.research.keep.done"),
                ),
              )
            }
          >
            {t("vxs.brain.keep")}
          </Action>
        </Show>
        <VxsMenu placement="bottom-end">
          <VxsMenuTrigger as={VxsButton} kind="ghost" size={24} aria-label={t("vxs.brain.research.export.label")}>
            {t("vxs.brain.export")}
          </VxsMenuTrigger>
          <VxsMenuContent data-brain="menu" label={t("vxs.brain.research.export.label")}>
            <For each={FORMATS}>
              {(format) => <VxsMenuItem onSelect={() => void download(format.value)}>{format.label}</VxsMenuItem>}
            </For>
          </VxsMenuContent>
        </VxsMenu>
        <Action kind="remove" onClick={() => setOpen("forget")}>
          {t("vxs.brain.forget")}
        </Action>
      </div>
      <Show when={open() === "forget"}>
        <div data-brain="under">
          <Confirm
            label={t("vxs.brain.research.forget.label")}
            confirm={t("vxs.brain.forget")}
            onConfirm={() =>
              brain.act((client) => client.memory.research.forget({ runID: run().id }), t("vxs.brain.research.forgot"))
            }
            onCancel={() => setOpen(undefined)}
          >
            {t("vxs.brain.research.forget.question")}
          </Confirm>
        </div>
      </Show>
      <Show when={open() === "report"}>
        <Report runID={run().id} facts={facts()} />
      </Show>
    </article>
  )
}

function Report(props: { runID: string; facts: string }) {
  const brain = useBrain()
  const t = brain.t
  const detail = brain.read((client) => client.memory.research.get({ runID: props.runID }, { throwOnError: false }), {
    question: () => props.runID,
  })
  return (
    <div data-brain="under" data-report="">
      <p>{props.facts}</p>
      <Gate state={detail.state()} has={!!detail.value} retry={detail.retry}>
        <Show when={detail.value?.report} fallback={<p>{t("vxs.brain.research.noReport")}</p>}>
          {(report) => (
            <div
              data-brain="report"
              onClick={(event) => {
                // A citation opens its source in the session's Sources tab; here there is nowhere for it to go.
                if (event.target instanceof Element && event.target.closest(`a[href^="${CITE_PREFIX}"]`))
                  event.preventDefault()
              }}
            >
              <Markdown text={reportMarkdown(report())} cacheKey={`signature-research:${props.runID}`} />
            </div>
          )}
        </Show>
        <ul data-brain="versions">
          <For each={detail.value?.sources}>{(source) => <Source runID={props.runID} source={source} />}</For>
        </ul>
      </Gate>
    </div>
  )
}

function Source(props: { runID: string; source: MemoryResearchDetail["sources"][number] }) {
  const brain = useBrain()
  const t = brain.t
  const [asking, setAsking] = createSignal(false)
  let root: HTMLLIElement | undefined
  // After the last one, the run it belonged to.
  useHandOver(
    () => root,
    () => root?.closest("article")?.querySelector<HTMLElement>('[data-brain="link"]'),
  )
  return (
    <li ref={(element) => (root = element)} data-row="" data-asking={asking() ? "" : undefined}>
      <span>
        {[props.source.id, props.source.title || props.source.url, props.source.site, statusLabel(props.source)]
          .filter(Boolean)
          .join(" · ")}
      </span>
      <Action kind="ghost" onClick={() => setAsking(true)}>
        {t("vxs.brain.research.source.forget")}
      </Action>
      <Show when={asking()}>
        <Confirm
          label={t("vxs.brain.research.source.forget.label", { source: props.source.id })}
          confirm={t("vxs.brain.forget")}
          onConfirm={async () => {
            const gone = await brain.act(
              (client) => client.memory.research.forgetSource({ runID: props.runID, sourceID: props.source.id }),
              t("vxs.brain.research.source.forgot", { source: props.source.id }),
            )
            if (gone) setAsking(false)
            return gone
          }}
          onCancel={() => setAsking(false)}
        >
          {t("vxs.brain.research.source.forget.question")}
        </Confirm>
      </Show>
    </li>
  )
}
