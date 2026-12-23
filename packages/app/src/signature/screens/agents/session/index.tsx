// An installed agent's session: the user's own coding agent, running in Vector on an isolated copy of the repository
// (AgentDashboard view=agent and view=opening).
//
// Props contract. The place that shows agents mounts one component:
//
//   <InstalledAgentSession id={workspaceID} onBack={() => …} />
//
//   id      The agent workspace's id. A different id starts a fresh session.
//   onBack  Where Back on the opening card leads: the dashboard.
//
// Everything else comes from NewLayout through provideInstalledAgentHost (host.ts), so the place passes no data. The
// component fills its parent, which needs a height. The address keeps today's `?view=`; the host reads and writes it.
import { Match, Show, Switch } from "solid-js"
import { useFrameContext } from "../../../frame/frame-context"
import { installedAgentHost } from "./host"
import { OpeningCard } from "./opening"
import { AgentSession } from "./session"

export function InstalledAgentSession(props: { id: string; onBack: () => void }) {
  const ctx = useFrameContext()
  return (
    <Show when={installedAgentHost()}>
      {(host) => (
        <Show when={props.id} keyed>
          {(id) => (
            <Switch fallback={<OpeningCard id={id} host={host()} onBack={props.onBack} />}>
              {/* Vector's own agent has a chat, which NewLayout is already opening. */}
              <Match when={host().record(id)?.runtime === "vector"}>
                <div data-vxs-agent="loading" role="status">
                  {ctx.t("vxs.agentSession.opening.vector")}
                </div>
              </Match>
              <Match when={host().record(id)}>{(record) => <AgentSession record={record()} host={host()} />}</Match>
            </Switch>
          )}
        </Show>
      )}
    </Show>
  )
}
