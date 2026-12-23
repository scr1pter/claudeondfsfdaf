import type { Artifact } from "@vectordevai/schema/artifact"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import type { PanelContext } from "../../registry/context"
import type { Body, BodyLoader } from "./artifact-body"
import { ArtifactGlyph } from "./artifact-glyph"
import { fileName } from "./artifacts-model"

export function ArtifactRow(props: {
  t: PanelContext["t"]
  item: Artifact.Info
  title: string
  time: string
  selected: boolean
  loader: BodyLoader
  onOpen(): void
  /** Left out for a guest, who may not share. */
  onCopy?: () => void
  onDownload(): void
}) {
  const [body, setBody] = createSignal<Body>()
  const [size, setSize] = createSignal<{ width: number; height: number }>()
  const [near, setNear] = createSignal(false)
  const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)?.isIntersecting ?? false), {
    rootMargin: "100px 0px",
  })
  onCleanup(() => observer.disconnect())

  // A body is loaded for its picture, its title or its source count while the row is near the view. Letting go of it
  // afterwards keeps the loader's limit the only limit on memory. A diagram's row needs none of these.
  createEffect(
    on(
      () => near() && props.item.kind !== "diagram" && `${props.item.id}\n${props.item.updated}`,
      (wanted) => {
        if (!wanted) {
          setBody(undefined)
          return
        }
        const abort = new AbortController()
        onCleanup(() => abort.abort())
        void props.loader.load(props.item, abort.signal).then(
          (value) => {
            if (!abort.signal.aborted) setBody(value)
          },
          () => undefined,
        )
      },
    ),
  )

  const picture = () => {
    const value = body()
    return value?.type === "image" ? value.url : undefined
  }
  const missing = () => {
    const value = body()
    if (props.item.source.type === "file" && props.item.source.exists === false) return true
    return value?.type === "none" && value.reason === "missing"
  }
  const detail = () => {
    const value = body()
    if (value?.type === "report" && value.detail) {
      const count = value.detail.sources.length
      const sources = props.t(count === 1 ? "vxs.artifacts.sources.one" : "vxs.artifacts.sources.other", { count })
      return value.detail.run.kept ? `${sources} · ${props.t("vxs.artifacts.kept")}` : sources
    }
    const measured = size()
    if (props.item.kind === "screenshot" && measured) return props.t("vxs.artifacts.size", measured)
    return props.item.detail
  }
  const kind = () => props.t(`vxs.artifacts.kind.${props.item.kind}`)

  return (
    <div
      ref={(element) => observer.observe(element)}
      data-part="row"
      data-selected={props.selected ? "" : undefined}
      data-missing={missing() ? "" : undefined}
      data-actions={(props.onCopy ? 1 : 0) + (missing() ? 0 : 1)}
    >
      <button
        type="button"
        data-part="open"
        data-artifact={props.item.id}
        aria-label={props.t("vxs.artifacts.row", { kind: kind(), title: props.title, time: props.time })}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
      >
        <Show
          when={picture()}
          fallback={
            <span data-part="tile" aria-hidden="true">
              <ArtifactGlyph name={props.item.kind} />
            </span>
          }
        >
          {(url) => (
            <span data-part="thumb" aria-hidden="true">
              <img
                src={url()}
                alt=""
                decoding="async"
                draggable={false}
                onLoad={(event) =>
                  setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
                }
              />
            </span>
          )}
        </Show>
        <span data-part="words">
          <span data-part="title">{props.title}</span>
          <span data-part="line">{detail() ? `${kind()} · ${detail()}` : kind()}</span>
        </span>
        <span data-part="time">{props.time}</span>
      </button>
      <span data-part="actions">
        <Show when={props.onCopy}>
          {(copy) => (
            <VxsIconButton
              label={props.t("vxs.artifacts.row.copy", { title: props.title })}
              title={props.t("vxs.artifacts.copy")}
              onClick={() => copy()()}
            >
              <ArtifactGlyph name="link" />
            </VxsIconButton>
          )}
        </Show>
        <Show when={!missing()}>
          <VxsIconButton
            label={props.t("vxs.artifacts.row.download", { title: props.title })}
            title={
              // The export of a report names its own file.
              props.item.kind === "report"
                ? props.t("vxs.artifacts.download")
                : props.t("vxs.artifacts.download.file", { file: fileName(props.item, props.title) })
            }
            onClick={props.onDownload}
          >
            <ArtifactGlyph name="download" />
          </VxsIconButton>
        </Show>
      </span>
    </div>
  )
}
