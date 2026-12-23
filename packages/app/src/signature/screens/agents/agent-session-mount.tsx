// The one place where U25B (one agent's own page: opening, picker, failed) plugs into the Agent Dashboard. The place
// renders AgentSessionMount for /place/agent-dashboard/<workspace id>, and every card and row calls openAgentSession.
// U25B builds its screen in screens/agents/session/, then changes both functions here: the first to render it, the
// second to `ctx.openPlace("agent-dashboard", id)`. Until then an agent opens in today's workspace view.
import { Navigate } from "@solidjs/router"
import type { FrameContext } from "../../registry/context"

export function AgentSessionMount(props: { workspaceID: string }) {
  return <Navigate href={`/parallel-workspaces/${encodeURIComponent(props.workspaceID)}`} />
}

export const openAgentSession = (ctx: FrameContext, id: string) => ctx.bridge.open.workspace(id)
