// The Agent Dashboard (U25A): /place/agent-dashboard. With an id after it, /place/agent-dashboard/<workspace id>, the
// one agent's own page (U25B), which screens/agents/agent-session-mount.tsx mounts.
import { lazy, Show, Suspense } from "solid-js"
import { definePlace } from "../registry/places"
import { createHeld } from "../screens/agents/held"

// Loaded when the place opens: the registry is read at start.
const AgentsScreen = lazy(() => import("../screens/agents/screen").then((module) => ({ default: module.AgentsScreen })))
const AgentSessionMount = lazy(() =>
  import("../screens/agents/agent-session-mount").then((module) => ({ default: module.AgentSessionMount })),
)

export default definePlace({
  id: "agent-dashboard",
  title: "vxs.agents.title",
  glyph: "dashboard",
  component: (props) => {
    const held = createHeld()
    return (
      <Suspense>
        <Show when={props.rest} fallback={<AgentsScreen held={held} />}>
          {(rest) => <AgentSessionMount workspaceID={rest()} />}
        </Show>
      </Suspense>
    )
  },
  sidebarSelect: "more",
  header: "none",
})
