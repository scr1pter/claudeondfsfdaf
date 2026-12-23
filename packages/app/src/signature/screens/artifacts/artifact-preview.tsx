import type { Artifact } from "@vectordevai/schema/artifact"
import type { MemoryResearchDetail } from "@vectordevai/sdk/v2/client"
import { Markdown } from "@vectordevai/session-ui/markdown"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createEffect, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js"
import { usePlatform } from "@/context/platform"
import { chipTitle, citedNote, reportMarkdown } from "@/features/research/research-model"
import type { PanelContext } from "../../registry/context"
import type { Body, BodyLoader } from "./artifact-body"
import { ArtifactGlyph, Chevron } from "./artifact-glyph"
import { fileName } from "./artifacts-model"
import { openTarget, type ArtifactActions } from "./use-artifact-actions"

const FORMATS = ["markdown", "json", "docx", "pdf"] as const

export function ArtifactPreview(props: {
  t: PanelContext["t"]
  item: Artifact.Info
  title: string
  session: string
  time: string
  position: { at: number; of: number }
  /** Opened from its card in the chat: neither Back nor the pager. */
  card: boolean
  /** The list stands beside it, so there is nothing to go back to. */
  beside?: boolean
  guest: boolean
  loader: BodyLoader
  actions: ArtifactActions
  onBack(): void
  onStep(by: 1 | -1): void
  onRename(): void
  onDelete(): void
  onForget(): void
  /** The Back button, for the focus a keyboard pick needs. */
  ref?: (element: HTMLButtonElement) => void
}) {
  const [body, setBody] = createSignal<Body>()
  const [tries, setTries] = createSignal(0)
  createEffect(
    on(
      () => `${props.item.id}\n${props.item.updated}\n${tries()}`,
      () => {
        const abort = new AbortController()
        onCleanup(() => abort.abort())
        setBody(props.loader.peek(props.item))
        void props.loader.load(props.item, abort.signal, props.item.source.type === "file").then(
          (value) => {
            if (!abort.signal.aborted) setBody(value)
          },
          () => undefined,
        )
      },
    ),
  )

  const missing = () => {
    const value = body()
    if (props.item.source.type === "file" && props.item.source.exists === false) return true
    return value?.type === "none" && value.reason === "missing"
  }
  const runID = () => (props.item.source.type === "report" ? props.item.source.runID : undefined)
  const target = () => (props.actions.reaches() ? openTarget(props.item) : undefined)
  const file = () => fileName(props.item, props.title)
  const menuWidth = 200

  return (
    <>
      <div data-part="preview-head">
        <Show when={!props.card && !props.beside}>
          <button
            type="button"
            ref={props.ref}
            data-part="back"
            aria-label={props.t("vxs.artifacts.back")}
            title={`${props.t("vxs.artifacts.back")}  Esc`}
            onClick={props.onBack}
          >
            <ArtifactGlyph name="back" size={16} />
          </button>
        </Show>
        <span data-part="words">
          <span data-part="title" title={props.title}>
            {props.title}
          </span>
          <span data-part="line">
            {[props.t(`vxs.artifacts.kind.${props.item.kind}`), props.session, props.time].filter(Boolean).join(" · ")}
          </span>
        </span>
        <Show when={!props.card}>
          <span data-part="pager">
            <button
              type="button"
              aria-label={props.t("vxs.artifacts.previous")}
              title={props.t("vxs.artifacts.previous")}
              onClick={() => props.onStep(-1)}
            >
              <Chevron size={14} up />
            </button>
            <span data-part="position">{`${props.position.at}/${props.position.of}`}</span>
            <button
              type="button"
              aria-label={props.t("vxs.artifacts.next")}
              title={props.t("vxs.artifacts.next")}
              onClick={() => props.onStep(1)}
            >
              <Chevron size={14} />
            </button>
          </span>
        </Show>
        <Show when={target()}>
          {(where) => (
            <button
              type="button"
              data-part="open-out"
              title={props.t(where() === "browser" ? "vxs.artifacts.open.browser" : "vxs.artifacts.open.editor")}
              disabled={missing()}
              onClick={() => props.actions.open(props.item)}
            >
              <ArtifactGlyph name="external" size={12} />
              <span>{props.t("vxs.artifacts.open")}</span>
            </button>
          )}
        </Show>
        <Show when={!props.guest}>
          <VxsIconButton
            label={props.t("vxs.artifacts.copy")}
            title={props.t("vxs.artifacts.copy")}
            onClick={() => props.actions.copy(props.item)}
          >
            <ArtifactGlyph name="link" />
          </VxsIconButton>
        </Show>
        <Show
          when={runID()}
          fallback={
            <VxsIconButton
              label={props.t("vxs.artifacts.download")}
              title={props.t("vxs.artifacts.download.file", { file: file() })}
              disabled={missing()}
              onClick={() => props.actions.download(props.item)}
            >
              <ArtifactGlyph name="download" />
            </VxsIconButton>
          }
        >
          {(id) => (
            <VxsMenu placement="bottom-end">
              <VxsMenuTrigger
                as={VxsIconButton}
                label={props.t("vxs.artifacts.download")}
                title={props.t("vxs.artifacts.download")}
              >
                <ArtifactGlyph name="download" />
              </VxsMenuTrigger>
              <VxsMenuContent width={menuWidth} label={props.t("vxs.artifacts.report.download")}>
                <For each={FORMATS}>
                  {(format) => (
                    <VxsMenuItem onSelect={() => props.actions.downloadReport(id(), format)}>
                      {props.t(`vxs.artifacts.report.${format}`)}
                    </VxsMenuItem>
                  )}
                </For>
              </VxsMenuContent>
            </VxsMenu>
          )}
        </Show>
        <VxsMenu placement="bottom-end">
          <VxsMenuTrigger
            as={VxsIconButton}
            data-part="more"
            label={props.t("vxs.artifacts.more")}
            title={props.t("vxs.artifacts.more")}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <rect x="2.2" y="7.2" width="1.6" height="1.6" rx="0.4" />
              <rect x="7.2" y="7.2" width="1.6" height="1.6" rx="0.4" />
              <rect x="12.2" y="7.2" width="1.6" height="1.6" rx="0.4" />
            </svg>
          </VxsMenuTrigger>
          <VxsMenuContent
            width={menuWidth}
            label={props.t(runID() ? "vxs.artifacts.report.actions" : "vxs.artifacts.actions")}
          >
            <Show when={props.actions.reaches()}>
              <VxsMenuItem disabled={missing()} onSelect={() => props.actions.addToChat(props.item)}>
                {props.t("vxs.artifacts.addToChat")}
              </VxsMenuItem>
            </Show>
            <VxsMenuItem onSelect={() => void props.actions.showInSession(props.item)}>
              {props.t("vxs.artifacts.showInSession")}
            </VxsMenuItem>
            <Show when={runID() && props.actions.reaches()}>
              <VxsMenuItem onSelect={() => props.actions.sources(props.item)}>
                {props.t("vxs.artifacts.report.sources")}
              </VxsMenuItem>
            </Show>
            <Show when={!props.guest}>
              <Show
                when={runID()}
                fallback={
                  <>
                    <VxsMenuItem onSelect={props.onRename}>{props.t("vxs.artifacts.rename")}</VxsMenuItem>
                    <VxsMenuSeparator />
                    <VxsMenuItem danger onSelect={props.onDelete}>
                      {props.t("vxs.artifacts.delete")}
                    </VxsMenuItem>
                  </>
                }
              >
                <VxsMenuSeparator />
                <VxsMenuItem danger onSelect={props.onForget}>
                  {props.t("vxs.artifacts.report.forget")}
                </VxsMenuItem>
              </Show>
            </Show>
          </VxsMenuContent>
        </VxsMenu>
      </div>
      <div
        data-part="body"
        data-kind={props.item.kind}
        data-body={body()?.type ?? "loading"}
        tabIndex={0}
        role="region"
        aria-label={props.title}
      >
        <ArtifactBody
          t={props.t}
          item={props.item}
          title={props.title}
          body={body()}
          onDownload={() => props.actions.download(props.item)}
          onRetry={() => setTries((count) => count + 1)}
          onCite={(source) => props.actions.reaches() && props.actions.sources(props.item, source)}
        />
      </div>
    </>
  )
}

const REASONS = {
  missing: "vxs.artifacts.body.missing",
  large: "vxs.artifacts.body.large",
  pdf: "vxs.artifacts.body.pdf",
  offline: "vxs.artifacts.body.offline",
  unavailable: "vxs.artifacts.body.unavailable",
} as const

function ArtifactBody(props: {
  t: PanelContext["t"]
  item: Artifact.Info
  title: string
  body: Body | undefined
  onDownload(): void
  onRetry(): void
  onCite(source: { source: string; note: string } | undefined): void
}) {
  const platform = usePlatform()
  // What the agent wrote may link anywhere. Only a web or mail address leaves, through the system browser; any other
  // link would take the app's own window with it.
  const follow = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null
    if (!link) return
    event.preventDefault()
    event.stopPropagation()
    const href = link.getAttribute("href") ?? ""
    if (/^(?:https?:\/\/|mailto:)/i.test(href)) platform.openLink(href)
  }
  const as = <T extends Body["type"]>(type: T) => {
    const body = props.body
    return body?.type === type ? (body as Extract<Body, { type: T }>) : undefined
  }
  const key = () => `${props.item.id}:${props.item.updated}`

  return (
    <Switch fallback={<div data-part="frame" role="status" aria-label={props.t("vxs.artifacts.body.loading")} />}>
      <Match when={as("image")}>
        {(body) => (
          <span data-part="picture">
            <img src={body().url} alt={props.title} draggable={false} />
          </span>
        )}
      </Match>
      <Match when={as("markdown")}>
        {(body) => (
          <article aria-label={props.title} onClick={follow} onAuxClick={follow}>
            <Markdown text={body().text} cacheKey={`artifact:${key()}`} />
          </article>
        )}
      </Match>
      <Match when={as("source")}>
        {(body) => (
          <div data-part="source">
            <Show when={body().reason}>
              {(reason) => (
                <p>
                  {props.t(
                    props.item.kind === "diagram"
                      ? `vxs.artifacts.body.${reason()}.diagram`
                      : `vxs.artifacts.body.${reason()}`,
                  )}
                </p>
              )}
            </Show>
            <pre tabIndex={0} aria-label={props.title}>
              {body().text}
            </pre>
          </div>
        )}
      </Match>
      <Match when={as("report")}>
        {(body) => (
          <ReportCard t={props.t} title={props.title} detail={body().detail} cacheKey={key()} onCite={props.onCite} />
        )}
      </Match>
      <Match when={as("none")}>
        {(body) => (
          <div data-part="note">
            <p>{props.t(REASONS[body().reason])}</p>
            <Show when={body().reason === "large" || body().reason === "pdf"}>
              <VxsButton size={24} onClick={props.onDownload}>
                {props.t("vxs.artifacts.download")}
              </VxsButton>
            </Show>
            <Show when={body().reason === "offline" || body().reason === "unavailable"}>
              <VxsButton size={24} onClick={props.onRetry}>
                {props.t("vxs.artifacts.retry")}
              </VxsButton>
            </Show>
          </div>
        )}
      </Match>
    </Switch>
  )
}

/** The report in the board's frame, drawn with today's Markdown and citation rules. */
function ReportCard(props: {
  t: PanelContext["t"]
  title: string
  detail: MemoryResearchDetail
  cacheKey: string
  onCite(source: { source: string; note: string } | undefined): void
}) {
  const platform = usePlatform()
  // The card draws the title itself.
  const text = () => reportMarkdown(props.detail.report ?? "").replace(/^#[ \t]+.*\n*/, "")
  const note = (link: Element) => {
    const id = citedNote(link.getAttribute("href"))
    return props.detail.notes.find((item) => item.id === id)
  }
  // Each citation shows its source's number, and names the source. Running this twice leaves the same page.
  const decorate = (root: HTMLDivElement) => {
    for (const link of root.querySelectorAll("a")) {
      if (!citedNote(link.getAttribute("href"))) continue
      const cited = note(link)
      const index = props.detail.sources.findIndex((source) => source.id === cited?.source)
      if (index >= 0) link.textContent = String(index + 1)
      link.dataset.part = "citation"
      link.removeAttribute("target")
      link.title = chipTitle(cited, props.detail.sources[index])
      link.setAttribute("aria-label", `${link.textContent}: ${link.title}`)
    }
  }
  const follow = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null
    if (!link) return
    event.preventDefault()
    event.stopPropagation()
    const href = link.getAttribute("href") ?? ""
    if (citedNote(href)) {
      const cited = note(link)
      props.onCite(cited && { source: cited.source, note: cited.id })
      return
    }
    if (/^https?:\/\//i.test(href)) platform.openLink(href)
  }

  return (
    <article data-part="report" aria-label={props.title} onClick={follow} onAuxClick={follow}>
      <div data-part="tags">
        <span data-part="label">{props.t("vxs.artifacts.report.label")}</span>
        <span data-part="preview-tag">{props.t("vxs.artifacts.report.preview")}</span>
        <Show when={props.detail.run.kept}>
          <span data-part="tag">{props.t("vxs.artifacts.kept")}</span>
        </Show>
      </div>
      <h1>{props.title}</h1>
      <div data-part="line">
        {props.t(props.detail.sources.length === 1 ? "vxs.artifacts.sources.one" : "vxs.artifacts.sources.other", {
          count: props.detail.sources.length,
        })}
      </div>
      <Markdown text={text()} cacheKey={`artifact:${props.cacheKey}`} decorate={decorate} />
    </article>
  )
}
