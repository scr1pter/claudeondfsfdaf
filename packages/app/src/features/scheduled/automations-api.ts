import { ServerConnection } from "@/context/server"
import type { AutomationRecord, Recurrence } from "./schedule-model"

// A repository an automation can run in.
export type AutomationRepository = { directory: string; name: string }

// A session an automation can continue instead of opening a new one.
// `directory` is where the session actually lives — a session in a sandbox is
// not addressable from the repository worktree — while `repository` is the
// worktree it is listed under.
export type AutomationSession = {
  id: string
  title: string
  directory: string
  repository: string
  /** The model it was last sent with: a run that continues it uses that one. */
  model?: { providerID: string; id: string }
  /** It has sent under zero data retention, so the engine refuses every run in it, also once that is off. */
  held?: boolean
}

// The desktop scheduler, as the renderer sees it over IPC. Structurally the
// preload's AgentTeamsAPI-style `scheduledAgents` bridge; on the web build the
// whole object is absent, which is how every surface here knows to explain
// itself instead of rendering controls that cannot work.
export type AutomationsApi = {
  list: (scope?: { directory?: string; parentSessionId?: string }) => Promise<AutomationRecord[]>
  create: (input: {
    title?: string
    prompt: string
    model?: { providerID: string; id: string; variant?: string }
    recurrence?: Recurrence
    directory?: string
    targets?: { directory: string; sessionId?: string }[]
    parentSessionId?: string
    runAt: string
  }) => Promise<AutomationRecord>
  cancel: (id: string) => Promise<AutomationRecord | undefined>
  // Older desktop builds shipped only `cancel`, so callers must fall back
  // rather than let pause silently do nothing.
  setPaused?: (id: string, paused: boolean) => Promise<AutomationRecord | undefined>
  remove: (id: string) => Promise<AutomationRecord[]>
}

/** The server every run happens on: this computer's own engine, whichever one the app has selected. */
export function automationsServer(servers: ServerConnection.Any[]) {
  return servers.find(ServerConnection.builtin) ?? servers.find((server) => ServerConnection.local(server))
}

export function automationsApi() {
  return (globalThis.window?.api as (Record<string, unknown> & { scheduledAgents?: AutomationsApi }) | undefined)
    ?.scheduledAgents
}
