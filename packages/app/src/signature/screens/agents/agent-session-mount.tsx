// Where the Agent Dashboard and one installed agent's session (U25B, screens/agents/session) meet.
// `/place/agent-dashboard/<workspace id>` shows the agent's page, and every card and list row opens it through
// `openAgentSession`.
import { decodeRouteSegment } from "@/utils/project-route"
import { placeHref } from "../../registry/places"
import type { FrameContext } from "../../registry/context"
import { useFrameContext } from "../../frame/frame-context"
import { InstalledAgentSession } from "./session"

export function AgentSessionMount(props: { workspaceID: string }) {
  const ctx = useFrameContext()
  return (
    <InstalledAgentSession
      id={decodeRouteSegment(props.workspaceID)}
      onBack={() => ctx.navigate(placeHref("agent-dashboard"))}
    />
  )
}

/** An installed agent has a page here. Vector's own opens as its chat, and one that is merged or discarded says so. */
export function openAgentSession(ctx: FrameContext, id: string) {
  const record = ctx.bridge.parallelRecords().find((item) => item.id === id)
  if (!record || record.runtime === "vector" || record.mergeState !== "none") return ctx.bridge.open.workspace(id)
  ctx.openPlace("agent-dashboard", encodeURIComponent(id))
}
