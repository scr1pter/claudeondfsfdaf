import type { PanelContext } from "../../registry/context"

export function ArtifactsPane(props: { ctx: PanelContext }) {
  return <div data-vxs-screen="artifacts" data-session={props.ctx.session?.id} />
}
