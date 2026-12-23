// "Open in Artifacts" on the chat's own rows: a file the agent created, and a screenshot it took. The rows stay
// session-ui's; this wraps whatever draws them, and with the flag off it adds nothing to the page.
import { SessionArtifacts } from "@vectordevai/core/session/artifacts"
import { GenericTool } from "@vectordevai/session-ui/basic-tool"
import { ToolRegistry, type ToolProps } from "@vectordevai/session-ui/message-part"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ImagePreview } from "@vectordevai/ui/image-preview"
import { createMemo, Show, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useSDK } from "@/context/sdk"
import { useSignature } from "../../flag"
import { useFrameContext } from "../../frame/frame-context"
import { openArtifact } from "./open"

export function registerArtifactRows() {
  for (const name of ["write", "browser"]) {
    const plain = ToolRegistry.render(name) ?? GenericTool
    ToolRegistry.register({
      name,
      render: (props) => {
        const signature = useSignature()
        const row = () => <Dynamic component={plain} {...props} />
        return (
          <Show when={signature()} fallback={row()}>
            <Row {...props}>{row()}</Row>
          </Show>
        )
      },
    })
  }
}

function Row(props: ToolProps & { children: JSX.Element }) {
  const sdk = useSDK()
  const dialog = useDialog()
  const ctx = useFrameContext()
  let root: HTMLDivElement | undefined

  const picture = () => props.attachments?.find((file) => file.mime.startsWith("image/"))?.url
  // The pane's own rules say whether this call made an artifact, and its id. A screenshot's id is its part's, which
  // the row's wrapper carries.
  const artifact = createMemo(() =>
    SessionArtifacts.collect(
      [
        {
          id: "",
          messageID: "",
          sessionID: props.sessionID ?? "",
          tool: props.tool,
          input: props.input,
          metadata: props.metadata,
          title: "",
          at: 0,
          image: !!picture(),
        },
      ],
      { root: sdk().directory },
    ).find((item) => item.kind !== "page" || item.source.type === "file"),
  )
  const open = (id: string) => {
    const part = root?.closest<HTMLElement>("[data-timeline-part-id]")?.dataset.timelinePartId
    if (openArtifact(ctx, id === "shot:" ? `shot:${part ?? ""}` : id)) return
    // A narrow window has no side panel, so a picture opens as it does today.
    const url = picture()
    if (url) dialog.show(() => <ImagePreview src={url} />)
  }

  return (
    <div data-vxs-part="chat-artifact" ref={root}>
      {props.children}
      <Show when={props.status === "completed" && artifact()}>
        {(item) => (
          <button
            type="button"
            aria-label={ctx.t("vxs.artifacts.fromChat")}
            title={ctx.t("vxs.artifacts.fromChat")}
            onClick={() => open(item().id)}
          >
            <VxsIcon name="artifact" size={14} />
          </button>
        )}
      </Show>
    </div>
  )
}
