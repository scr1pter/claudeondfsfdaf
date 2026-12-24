import { Show, Suspense, createMemo, createSignal } from "solid-js"
import { Dynamic } from "solid-js/web"
import { Markdown } from "@vectordevai/session-ui/markdown"
import { ToolRegistry, type ToolComponent, type ToolProps } from "@vectordevai/session-ui/message-part"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useSignature } from "@/signature/flag"
import { useFrameContext } from "@/signature/frame/frame-context"
import type { FrameContext } from "@/signature/registry/context"
import { canShowArtifact, openArtifact } from "@/signature/screens/artifacts/open"
import { heldArtifacts } from "@/signature/screens/artifacts/use-artifacts"
import {
  CITE_PREFIX,
  GUEST,
  HELD,
  OPEN_SOURCES,
  PREVIEW,
  chipTitle,
  citedNote,
  confidenceOf,
  reportMarkdown,
  type OpenSources,
} from "./research-model"
import { SignatureReportCard } from "./signature-report-card"
import { useResearchReport } from "./use-research-report"
import "./research.css"

/**
 * The app's research_report row is the report card (section 8.4): the report with source chips that show their quote on
 * hover and open the source at that passage, each section's confidence as Vector's estimate, and Keep in brain, Export,
 * Save to repository, Keep this format and Forget this research. The plain row session-ui draws stays for a guest,
 * for a report that was not saved, and for earlier versions of a report.
 */
export function registerResearchReportCard() {
  const plain = ToolRegistry.render("research_report")
  ToolRegistry.register({
    name: "research_report",
    // A pending report must not hide the chat: that can remove its virtual row and restart the same fetch.
    render: (props) => (
      <Suspense fallback={plain ? <Dynamic component={plain} {...props} /> : undefined}>
        <ResearchReportRow {...props} plain={plain} />
      </Suspense>
    ),
  })
}

export function openSources(detail: OpenSources) {
  window.dispatchEvent(new CustomEvent<OpenSources>(OPEN_SOURCES, { detail }))
}

/** Shows a report: in the Artifacts pane, or in the Sources pane, over the sources, where that one cannot open. */
export function openReport(
  ctx: Pick<FrameContext, "has" | "trigger" | "signature">,
  input: { sessionID: string; runID: string },
) {
  const id = `report:${input.runID}`
  if (ctx.signature.on() && canShowArtifact(ctx, id) && openArtifact(ctx, id, "card")) return
  openSources({ ...input, view: "report" })
}

function ResearchReportRow(props: ToolProps & { plain?: ToolComponent }) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<ResearchReportCard {...props} />}>
      <SignatureReportRow {...props} />
    </Show>
  )
}

function SignatureReportRow(props: ToolProps & { plain?: ToolComponent }) {
  const ctx = useFrameContext()
  const layout = useSessionLayout()
  return (
    <SignatureReportCard
      {...props}
      onOpen={(input) => openReport(ctx, input)}
      // As Forget in the pane does: the report leaves the list and its count. A pane that showed only this research
      // has nothing left to show and closes.
      onForgotten={(runID) => {
        const held = heldArtifacts()
        held?.hide(`report:${runID}`)
        const active = layout.tabs().active()
        if (active === "sources" || (active === "artifacts" && held?.items(held.scope()).length === 0))
          layout.view().reviewPanel.close()
      }}
    />
  )
}

function ResearchReportCard(props: ToolProps & { plain?: ToolComponent }) {
  const report = useResearchReport(props)
  const runID = report.runID
  const data = report.data
  const guest = report.guest
  const busy = report.busy
  const [forgetting, setForgetting] = createSignal(false)
  const notes = createMemo(() => new Map((data()?.notes ?? []).map((note) => [note.id, note])))
  const sources = createMemo(() => new Map((data()?.sources ?? []).map((source) => [source.id, source])))
  const markdown = createMemo(() => (data()?.report ? reportMarkdown(data()!.report!) : ""))

  // Chips and badges the Markdown cannot mark itself. Running it twice leaves the same DOM.
  const decorate = (root: HTMLDivElement) => {
    for (const link of root.querySelectorAll<HTMLAnchorElement>(`a[href^="${CITE_PREFIX}"]`)) {
      const id = citedNote(link.getAttribute("href"))
      if (!id) continue
      const note = notes().get(id)
      link.dataset.component = "research-citation"
      link.dataset.note = id
      link.removeAttribute("target")
      link.title = chipTitle(note, note ? sources().get(note.source) : undefined)
      link.setAttribute("aria-label", `Citation ${link.textContent ?? ""}: ${link.title}`)
    }
    for (const line of root.querySelectorAll<HTMLParagraphElement>("p")) {
      const badge = confidenceOf(line.textContent ?? "")
      if (!badge) continue
      line.dataset.component = "research-confidence"
      line.dataset.level = badge.level
      line.title = badge.title
    }
  }

  const open = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest(`a[href^="${CITE_PREFIX}"]`) : null
    if (!link) return
    event.preventDefault()
    const id = citedNote(link.getAttribute("href"))
    const note = id ? notes().get(id) : undefined
    const run = data()?.run
    if (!run) return
    openSources({ sessionID: run.session_id, runID: run.id, ...(note ? { source: note.source, note: note.id } : {}) })
  }

  return (
    <Show
      when={data()?.report && !guest()}
      fallback={
        <>
          <Show when={props.plain}>{(plain) => <Dynamic component={plain()} {...props} />}</Show>
          <Show when={guest()}>
            <div data-slot="research-muted">{GUEST}</div>
          </Show>
        </>
      }
    >
      <div data-component="research-report">
        <div data-component="research-card">
          <div data-slot="research-row">
            <span data-slot="research-label">Research report</span>
            <span data-component="research-preview-label">{PREVIEW}</span>
            <Show when={data()?.run.kept}>
              <span data-slot="research-tag">Kept in brain</span>
            </Show>
          </div>
          <div onClick={open}>
            <Markdown
              text={markdown()}
              cacheKey={`research:${runID()}:${props.metadata.version ?? 0}`}
              decorate={decorate}
            />
          </div>
          <Show when={!data()?.run.kept && !data()?.guest}>
            <div data-slot="research-notice">{HELD}</div>
          </Show>
          <Show when={data()?.guest}>
            <div data-slot="research-notice">
              An invited guest acted in this session, so this research is kept only until Vector quits and cannot be
              kept in the brain.
            </div>
          </Show>
          <div data-slot="research-actions">
            <Show when={!data()?.run.kept && !data()?.guest}>
              <button
                type="button"
                data-slot="research-button"
                data-variant="primary"
                disabled={busy()}
                onClick={report.keep}
              >
                Keep in brain
              </button>
            </Show>
            <button
              type="button"
              data-slot="research-button"
              disabled={busy()}
              onClick={() => report.download("markdown")}
            >
              Export Markdown
            </button>
            <button
              type="button"
              data-slot="research-button"
              disabled={busy()}
              onClick={() => report.download("json")}
            >
              Export JSON
            </button>
            <button
              type="button"
              data-slot="research-button"
              disabled={busy()}
              onClick={() => report.download("docx")}
            >
              Export Word
            </button>
            <button
              type="button"
              data-slot="research-button"
              disabled={busy()}
              onClick={() => report.download("pdf")}
            >
              Export PDF
            </button>
            <button
              type="button"
              data-slot="research-button"
              disabled={busy()}
              onClick={report.save}
            >
              Save to repository
            </button>
            <button
              type="button"
              data-slot="research-button"
              disabled={busy()}
              onClick={report.keepFormat}
            >
              Keep this format
            </button>
            <button
              type="button"
              data-slot="research-button"
              onClick={() => {
                const run = data()?.run
                if (run) openSources({ sessionID: run.session_id, runID: run.id })
              }}
            >
              Sources
            </button>
            <Show
              when={forgetting()}
              fallback={
                <button
                  type="button"
                  data-slot="research-button"
                  data-variant="danger"
                  disabled={busy()}
                  onClick={() => setForgetting(true)}
                >
                  Forget this research
                </button>
              }
            >
              <span data-slot="research-muted">Forget the report, its sources and notes?</span>
              <button
                type="button"
                data-slot="research-button"
                data-variant="danger"
                disabled={busy()}
                onClick={() => {
                  setForgetting(false)
                  void report.forget()
                }}
              >
                Forget
              </button>
              <button type="button" data-slot="research-button" onClick={() => setForgetting(false)}>
                Keep it
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
