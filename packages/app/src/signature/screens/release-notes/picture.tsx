// The picture over a release note: a small drawing of the window with the part the note is about ringed. A note that
// brings its own picture or film shows that instead; should it fail to load, the drawing is still there.
import { createSignal, Match, Show, Switch } from "solid-js"
import type { Highlight } from "@/components/dialog-release-notes"
import { useFrameContext } from "../../frame/frame-context"
import { MARK_LABEL, markFor } from "./marks"

export function ReleasePicture(props: { note: Highlight }) {
  const ctx = useFrameContext()
  const [failed, setFailed] = createSignal<string>()
  const media = () => (props.note.media?.src === failed() ? undefined : props.note.media)
  const mark = () => (media() ? undefined : markFor(props.note))
  const label = () => {
    const part = mark()
    return part && ctx.t(MARK_LABEL[part])
  }

  return (
    <div
      data-part="picture"
      role={label() ? "img" : undefined}
      aria-label={label()}
      aria-hidden={label() || media() ? undefined : "true"}
    >
      <div data-part="window" aria-hidden="true">
        <div data-part="side">
          <i style={{ width: "64px" }} data-tone="22" />
          <i style={{ width: "52px" }} data-tone="14" />
          <i style={{ width: "70px" }} data-tone="14" />
          <i style={{ width: "44px" }} data-tone="14" />
          <i style={{ width: "80px", "margin-top": "10px" }} data-tone="10" />
          <i style={{ width: "72px" }} data-tone="10" />
          <i style={{ width: "60px" }} data-tone="10" />
          <Show when={mark() === "sidebar"}>
            <span data-part="ring" />
          </Show>
          <Show when={mark() === "more"}>
            <span data-part="menu">
              <i style={{ width: "70px" }} data-tone="28" />
              <i style={{ width: "52px" }} data-tone="18" />
              <i style={{ width: "60px" }} data-tone="18" />
              <i style={{ width: "44px" }} data-tone="18" />
            </span>
          </Show>
        </div>
        <div data-part="stage">
          <span data-part="tools" />
          <i style={{ width: "200px" }} data-tone="14" />
          <i style={{ width: "160px" }} data-tone="10" />
          <span data-part="card" />
          <span data-part="composer">
            <Show when={mark() === "codium"}>
              <span data-part="codium" />
            </Show>
          </span>
        </div>
      </div>
      <Switch>
        <Match when={media()?.type === "image" && media()}>
          {(item) => (
            <img
              src={item().src}
              alt={item().alt ?? props.note.title}
              draggable={false}
              onError={() => setFailed(item().src)}
            />
          )}
        </Match>
        <Match when={media()?.type === "video" && media()}>
          {(item) => (
            <video
              src={item().src}
              aria-label={item().alt ?? props.note.title}
              autoplay
              loop
              muted
              playsinline
              onError={() => setFailed(item().src)}
            />
          )}
        </Match>
      </Switch>
    </div>
  )
}
