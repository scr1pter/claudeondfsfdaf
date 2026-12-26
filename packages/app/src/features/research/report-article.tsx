import { Markdown } from "@vectordevai/session-ui/markdown"
import { ResearchConfidence } from "@vectordevai/core/research/confidence"
import { For, Show, Suspense, createMemo } from "solid-js"
import { useLanguage } from "@/context/language"
import { CITE_PREFIX, chipTitle, citedNote, confidenceOf, reportMarkdown, statusLabel } from "./research-model"
import { readCount, reportBody, reportHead, sourceNumber } from "./research-view"
import { Note, PreviewPill } from "./signature-parts"
import { useResearchRun } from "./use-research-run"
import "./research.css"

const BETWEEN_CITES = new RegExp(`(?<=\\]\\(${CITE_PREFIX}N\\d+\\)) (?=\\[[^\\]\\n]*\\]\\(${CITE_PREFIX}N\\d)`, "g")

export type ResearchReportArticleProps = {
  sessionID: string
  runID: string
  /** A citation was picked: the source behind it, and the note it rests on. */
  onCite: (input: { source: string; note: string }) => void
}

/**
 * A research report as a page: its title, what was asked, the answer, each section with Vector's estimate of how well
 * it is supported, and the numbered sources its citations point at. It brings no toolbar and no scroller of its own, so
 * the Sources pane, the Artifacts pane and the chat's card can all show it.
 */
export function ResearchReportArticle(props: ResearchReportArticleProps) {
  const language = useLanguage()
  return (
    <Suspense
      fallback={
        <div data-vxs-research="message" role="status">
          {language.t("vxs.research.pane.loading")}
        </div>
      }
    >
      <Article {...props} />
    </Suspense>
  )
}

/** Where no Sources pane fits, a citation goes to its line in the report's own list. */
export function showCited(root: HTMLElement | undefined, cited: { source: string }) {
  const line = root?.querySelector<HTMLElement>(`[data-source="${CSS.escape(cited.source)}"]`)
  line?.focus({ preventScroll: true })
  line?.scrollIntoView({ block: "nearest" })
}

function Article(props: ResearchReportArticleProps) {
  const language = useLanguage()
  const run = useResearchRun({ sessionID: () => props.sessionID, runID: () => props.runID, only: true })
  const report = createMemo(() => run.detail()?.report)
  const head = createMemo(() => reportHead(report() ?? ""))
  // Citations that follow each other stand side by side, as the board draws them, with only their own margin between.
  const body = createMemo(() => reportBody(reportMarkdown(report() ?? "").replace(BETWEEN_CITES, "")))
  const notes = createMemo(() => new Map((run.detail()?.notes ?? []).map((note) => [note.id, note])))
  const sources = createMemo(() => new Map((run.detail()?.sources ?? []).map((source) => [source.id, source])))
  const subtitle = () => {
    const detail = run.detail()
    if (!detail) return ""
    const read = readCount(detail.sources)
    return [
      detail.run.question,
      language.t(read === 1 ? "vxs.research.report.sources.one" : "vxs.research.report.sources.other", { count: read }),
      new Intl.DateTimeFormat(language.intl(), { month: "short", day: "numeric" }).format(detail.run.updated_at),
    ].join(" · ")
  }

  // What the Markdown cannot mark itself: a citation shows its source's number, and a section's confidence line moves
  // beside the section's heading. Running it again on the same page changes nothing.
  const decorate = (root: HTMLDivElement) => {
    for (const link of root.querySelectorAll<HTMLAnchorElement>(`a[href^="${CITE_PREFIX}"]`)) {
      const id = citedNote(link.getAttribute("href"))
      if (!id) continue
      const note = notes().get(id)
      const source = note ? sources().get(note.source) : undefined
      const number = String((note && sourceNumber(note.source)) ?? link.textContent?.match(/\d+/)?.[0] ?? "")
      link.dataset.slot = "cite"
      link.dataset.note = id
      link.removeAttribute("target")
      link.setAttribute("role", "button")
      link.title = chipTitle(note, source)
      link.setAttribute(
        "aria-label",
        language.t("vxs.research.cite", { number, title: source?.title || source?.site || link.title }),
      )
      if (link.textContent !== number) link.textContent = number
    }
    for (const line of root.querySelectorAll<HTMLParagraphElement>("p")) {
      const found = confidenceOf(line.textContent ?? "")
      const heading = line.previousElementSibling
      if (!found || heading?.tagName !== "H2") continue
      line.hidden = true
      if (heading.querySelector('[data-slot="confidence"]')) continue
      const estimate = language.t(`vxs.research.conf.${found.level}`)
      const pill = document.createElement("span")
      pill.dataset.slot = "confidence"
      pill.dataset.level = found.level
      pill.title = found.disagree ? language.t("vxs.research.conf.disagree", { estimate }) : estimate
      pill.textContent = found.disagree
        ? `${ResearchConfidence.LABEL[found.level]} · ${ResearchConfidence.DISAGREE}`
        : ResearchConfidence.LABEL[found.level]
      heading.append(pill)
    }
  }

  const cite = (event: MouseEvent | KeyboardEvent) => {
    const link = event.target instanceof Element ? event.target.closest(`a[href^="${CITE_PREFIX}"]`) : null
    if (!link || (event instanceof KeyboardEvent && event.key !== " ")) return
    event.preventDefault()
    const note = notes().get(citedNote(link.getAttribute("href")) ?? "")
    if (note) props.onCite({ source: note.source, note: note.id })
  }

  return (
    <Show
      when={report()}
      fallback={
        <Show
          when={run.forgotten()}
          fallback={
            <div data-vxs-research="message" role="status">
              {language.t(run.failed() ? "vxs.research.pane.failed" : "vxs.research.pane.loading")}
            </div>
          }
        >
          <Note>{language.t("vxs.research.report.forgotten")}</Note>
        </Show>
      }
    >
      <article data-vxs-research="article" aria-label={head().title || language.t("vxs.research.report.title")}>
        <div data-slot="eyebrow">
          <span data-slot="kind">{language.t("vxs.research.report.title")}</span>
          <PreviewPill />
          <Show when={run.detail()?.run.kept}>
            <span data-slot="pill">{language.t("vxs.research.report.kept")}</span>
          </Show>
        </div>
        <h1>{head().title || language.t("vxs.research.report.title")}</h1>
        <p data-slot="subtitle">{subtitle()}</p>
        <div onClick={cite} onKeyDown={cite}>
          <Markdown text={body().before} cacheKey={`research-article:${props.runID}:before`} decorate={decorate} />
          <Show when={run.detail()?.sources.length}>
            <h2>{language.t("vxs.research.pane.sources")}</h2>
            <ol>
              <For each={run.detail()?.sources}>
                {(source) => (
                  <li value={sourceNumber(source.id)} data-source={source.id} tabindex="-1">
                    <span data-slot="source">{source.title || source.url}</span> · {source.site}
                    {source.status === "read" ? "" : ` · ${statusLabel(source)}`}
                  </li>
                )}
              </For>
            </ol>
          </Show>
          <Show when={body().after}>
            {(after) => (
              <Markdown text={after()} cacheKey={`research-article:${props.runID}:after`} decorate={decorate} />
            )}
          </Show>
        </div>
      </article>
    </Show>
  )
}
