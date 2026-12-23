import { createMediaQuery } from "@solid-primitives/media"
import type { ToolComponent, ToolProps } from "@vectordevai/session-ui/message-part"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { For, Show, createMemo, createSignal } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useLanguage } from "@/context/language"
import { openSources } from "./report-card"
import type { ReportFormat } from "./report-download"
import { HELD } from "./research-model"
import { readCount, reportHead, uncited } from "./research-view"
import { ResearchReportArticle } from "./report-article"
import { Note, PreviewPill } from "./signature-parts"
import { useResearchReport } from "./use-research-report"

const FORMATS: readonly ReportFormat[] = ["markdown", "json", "docx", "pdf"]

/**
 * A finished report in the chat: its title, how many sources it read, its answer, and Open, Export and Forget. The
 * report itself opens beside the chat, or inside the card where there is no room beside it.
 */
export function SignatureReportCard(
  props: ToolProps & { plain?: ToolComponent; onOpen: (input: { sessionID: string; runID: string }) => void },
) {
  const language = useLanguage()
  const report = useResearchReport(props)
  const wide = createMediaQuery("(min-width: 768px)")
  const [asking, setAsking] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  const run = () => report.data()?.run
  const head = createMemo(() => reportHead(report.data()?.report ?? ""))
  // The call's own answer, which is written to be read alone; an older call without one falls back to the report's.
  const summary = () => (typeof props.input.answer === "string" && uncited(props.input.answer)) || head().summary
  const read = createMemo(() => readCount(report.data()?.sources ?? []))

  const open = () => {
    const current = run()
    if (!current) return
    if (!wide()) return setExpanded((value) => !value)
    props.onOpen({ sessionID: current.session_id, runID: current.id })
  }

  return (
    <Show
      when={!report.guest() && report.data()?.report ? run() : undefined}
      fallback={
        <Show
          when={report.forgotten()}
          fallback={<Show when={props.plain}>{(plain) => <Dynamic component={plain()} {...props} />}</Show>}
        >
          <Note>{language.t("vxs.research.report.forgotten")}</Note>
        </Show>
      }
    >
      {(run) => (
        <section data-vxs-research="report-card" aria-label={language.t("vxs.research.report.title")}>
          <div data-slot="eyebrow">
            <span data-slot="kind">{language.t("vxs.research.report.title")}</span>
            <PreviewPill />
            <Show when={run().kept}>
              <span data-slot="pill">{language.t("vxs.research.report.kept")}</span>
            </Show>
          </div>
          <div data-slot="title">{head().title || run().question}</div>
          <div data-slot="count">
            {language.t(read() === 1 ? "vxs.research.report.sources.one" : "vxs.research.report.sources.other", {
              count: read(),
            })}
          </div>
          <p data-slot="summary">{summary()}</p>
          <Show when={report.data()?.guest || !run().kept}>
            <p data-slot="quiet">{report.data()?.guest ? language.t("vxs.research.report.guest") : HELD}</p>
          </Show>
          <Show when={expanded() && !wide()}>
            <div data-slot="expanded">
              <ResearchReportArticle
                sessionID={run().session_id}
                runID={run().id}
                onCite={(cited) => openSources({ sessionID: run().session_id, runID: run().id, ...cited })}
              />
            </div>
          </Show>
          <div data-slot="actions">
            <VxsButton
              size={24}
              aria-label={language.t(
                expanded() && !wide() ? "vxs.research.report.close.report" : "vxs.research.report.open.report",
              )}
              title={language.t(
                expanded() && !wide() ? "vxs.research.report.close.report" : "vxs.research.report.open.report",
              )}
              aria-expanded={wide() ? undefined : expanded()}
              onClick={open}
            >
              <VxsIcon name="artifact" size={12} />
              {language.t(expanded() && !wide() ? "vxs.research.report.close" : "vxs.research.report.open")}
            </VxsButton>
            <VxsMenu placement="top-start">
              <VxsMenuTrigger as={VxsButton} size={24} data-slot="export" disabled={report.busy()}>
                {language.t("vxs.research.report.export")}
                <VxsIcon name="chevron-down" size={12} />
              </VxsMenuTrigger>
              <VxsMenuContent width={200} label={language.t("vxs.research.report.export.menu")}>
                <For each={FORMATS}>
                  {(format) => (
                    <VxsMenuItem onSelect={() => report.download(format)}>
                      {language.t(`vxs.research.report.export.${format}`)}
                    </VxsMenuItem>
                  )}
                </For>
                <VxsMenuSeparator />
                <Show when={!run().kept && !report.data()?.guest}>
                  <VxsMenuItem onSelect={report.keep}>{language.t("vxs.research.report.keep")}</VxsMenuItem>
                </Show>
                <VxsMenuItem onSelect={report.save}>{language.t("vxs.research.report.save")}</VxsMenuItem>
                <VxsMenuItem onSelect={report.keepFormat}>{language.t("vxs.research.report.format")}</VxsMenuItem>
              </VxsMenuContent>
            </VxsMenu>
            <span data-slot="space" />
            <Show
              when={asking()}
              fallback={
                <VxsButton
                  size={24}
                  kind="danger"
                  title={language.t("vxs.research.report.forget.tip")}
                  disabled={report.busy()}
                  onClick={() => setAsking(true)}
                >
                  {language.t("vxs.research.report.forget")}
                </VxsButton>
              }
            >
              <span data-slot="ask" role="status">
                {language.t("vxs.research.report.forget.ask")}
              </span>
              <VxsButton
                size={24}
                kind="ghost"
                ref={(element: HTMLElement) => queueMicrotask(() => element.focus())}
                onClick={() => setAsking(false)}
              >
                {language.t("vxs.research.report.forget.keep")}
              </VxsButton>
              <VxsButton
                size={24}
                kind="danger"
                disabled={report.busy()}
                onClick={() => {
                  setAsking(false)
                  void report.forget()
                }}
              >
                {language.t("vxs.research.report.forget")}
              </VxsButton>
            </Show>
          </div>
        </section>
      )}
    </Show>
  )
}
