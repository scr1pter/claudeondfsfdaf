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
import { For, Show, createEffect, createMemo, createSignal } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useLanguage } from "@/context/language"
import { oneClick } from "@/utils/one-press"
import type { ReportFormat } from "./report-download"
import { HELD } from "./research-model"
import { readCount, reportHead, uncited } from "./research-view"
import { ResearchReportArticle, showCited } from "./report-article"
import { Note, PreviewPill } from "./signature-parts"
import { useResearchReport } from "./use-research-report"

const FORMATS: readonly ReportFormat[] = ["markdown", "json", "docx", "pdf"]
/** The shortest time that counts as an answer, not as the second click of a double click. */
const SECOND_PRESS = 400

/**
 * A finished report in the chat: its title, how many sources it read, its answer, and Open, Export and Forget. The
 * report itself opens beside the chat, or inside the card where there is no room beside it.
 */
export function SignatureReportCard(
  props: ToolProps & {
    plain?: ToolComponent
    onOpen: (input: { sessionID: string; runID: string }) => void
    onForgotten: (runID: string) => void
  },
) {
  const language = useLanguage()
  const report = useResearchReport(props)
  const wide = createMediaQuery("(min-width: 768px)")
  const [asking, setAsking] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  let article: HTMLDivElement | undefined
  let forget: HTMLButtonElement | undefined
  let gone: HTMLDivElement | undefined
  let asked = 0
  // The card leaves with the button that was pressed, so the line in its place takes the keyboard.
  const [leaving, setLeaving] = createSignal(false)
  createEffect(() => {
    if (!leaving() || !report.forgotten()) return
    queueMicrotask(() => gone?.focus())
    const id = report.runID()
    if (id) props.onForgotten(id)
  })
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
          <div ref={gone} data-slot="gone" tabindex="-1">
            <Note>{language.t("vxs.research.report.forgotten")}</Note>
          </div>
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
            <div data-slot="expanded" ref={article}>
              <ResearchReportArticle
                sessionID={run().session_id}
                runID={run().id}
                // No pane fits beside the chat here, so a citation goes to its line in the report's own list.
                onCite={(cited) => showCited(article, cited)}
              />
            </div>
          </Show>
          <div
            data-slot="actions"
            onKeyDown={(event) => {
              // A held key would press again and again, through the question to an answer.
              if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault()
            }}
          >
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
                  ref={(element: HTMLButtonElement) => (forget = element)}
                  size={24}
                  kind="danger"
                  title={language.t("vxs.research.report.forget.tip")}
                  disabled={report.busy()}
                  onClick={() => {
                    asked = Date.now()
                    setAsking(true)
                  }}
                >
                  {language.t("vxs.research.report.forget")}
                </VxsButton>
              }
            >
              <span data-slot="ask" role="status" title={language.t("vxs.research.report.forget.ask")}>
                {language.t("vxs.research.report.forget.ask")}
              </span>
              <VxsButton
                size={24}
                kind="ghost"
                ref={(element: HTMLElement) => queueMicrotask(() => element.focus())}
                onClick={() => {
                  setAsking(false)
                  queueMicrotask(() => forget?.focus())
                }}
              >
                {language.t("vxs.research.report.forget.keep")}
              </VxsButton>
              <VxsButton
                size={24}
                kind="danger"
                disabled={report.busy()}
                // It takes the place of the button that asked.
                onClick={oneClick(() => {
                  if (Date.now() - asked < SECOND_PRESS) return
                  setAsking(false)
                  setLeaving(true)
                  void report.forget()
                })}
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
