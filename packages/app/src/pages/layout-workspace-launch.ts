import type { ExternalAgent } from "@vectordevai/schema/external-agent"
import { desktopErrorText } from "@/utils/desktop-error"
import { sessionHref } from "@/utils/session-route"
import { taskScopeSearch, type TaskScope } from "@/utils/task-scope"

export function parallelWorkspaceComposerAvailable(input: {
  projectPath: string
  taskOpen: boolean
  draftOpen: boolean
  returnTaskOpen: boolean
}) {
  if (!input.projectPath) return false
  return input.taskOpen || input.draftOpen || input.returnTaskOpen
}

export function editorWorkspacePreparation(input: { commandReady: boolean; draftID?: string; sourcePath: string }) {
  if (input.commandReady) return "open" as const
  if (!input.draftID) return "wait" as const
  if (!input.sourcePath) return "missing-project" as const
  return "materialize" as const
}

/** Vector's own agent, or a coding agent the catalog runs in Vector's chat. */
export type ParallelWorkspaceRuntime = "vector" | ExternalAgent.ChatId
export type ParallelWorkspaceView = "chat" | "files" | "changes" | "terminal" | "browser" | "activity"

export function parallelWorkspacePresentation(runtime: ParallelWorkspaceRuntime) {
  if (runtime === "vector") return "session" as const
  return "external-workspace" as const
}

/**
 * What a merge would bring in, read again just before it, or why there is none. A workspace Vector could not read says
 * so: the count it had before may be zero only because nothing has read it yet.
 */
export async function mergeCandidate<T extends { changedFilesCount: number }>(refresh: () => Promise<T>) {
  return refresh().then(
    (record) => {
      if (record.changedFilesCount) return { record, blocked: undefined }
      const description = "There are no isolated changes to merge."
      return { record: undefined, blocked: { title: "Nothing to merge", description } }
    },
    (error: unknown) => {
      const description = desktopErrorText(error, "Vector could not read this isolated workspace.")
      return { record: undefined, blocked: { variant: "error" as const, title: "Merge blocked", description } }
    },
  )
}

/** The changes in main's own folder, or why Vector could not read them: that is no clean folder. */
export async function mainTreeDiff(read: () => Promise<string>) {
  return read().then(
    (diff) => ({ diff, error: "" }),
    (error: unknown) => ({
      diff: "",
      error: desktopErrorText(error, "Vector could not read the main working tree."),
    }),
  )
}

export function parallelWorkspaceIDFromPath(pathname: string) {
  const [section, workspaceID, trailing] = pathname.split("/").filter(Boolean)
  if (section !== "parallel-workspaces" || !workspaceID || workspaceID === "swarm" || trailing) return undefined
  try {
    return decodeURIComponent(workspaceID)
  } catch {
    return undefined
  }
}

export function parallelWorkspaceView(value: string | null | undefined): ParallelWorkspaceView {
  if (["files", "changes", "terminal", "browser", "activity"].includes(value ?? "")) {
    return value as ParallelWorkspaceView
  }
  return "chat"
}

export function parallelWorkspaceHref(input: {
  workspaceID: string
  scopeSearch?: string
  view?: ParallelWorkspaceView
}) {
  const search = new URLSearchParams(input.scopeSearch?.replace(/^\?/, ""))
  if (input.view && input.view !== "chat") search.set("view", input.view)
  const query = search.toString()
  return `/parallel-workspaces/${encodeURIComponent(input.workspaceID)}${query ? `?${query}` : ""}`
}

export function parallelWorkspaceToolDirectory(input: { sourcePath: string; isolatedPath: string }) {
  return input.isolatedPath
}

export async function resolveTeamSharedPath(input: {
  team?: {
    topology: "isolated" | "collaborative" | "shared-main"
    sourcePath: string
    sharedPath?: string
    memberIds: readonly string[]
  }
  list: (scope: { sourcePath: string }) => Promise<readonly { id: string; isolatedPath: string }[]>
}) {
  const team = input.team
  if (!team || team.topology === "isolated") return undefined
  if (team.sharedPath) return team.sharedPath
  if (team.topology === "shared-main") return team.sourcePath
  if (team.memberIds.length === 0) return undefined

  // Teams can include other tasks, whose workspaces are absent from the open
  // task's cache. Resolve the original member's checkout from the full project.
  const records = await input.list({ sourcePath: team.sourcePath })
  const path = team.memberIds
    .map((id) => records.find((record) => record.id === id)?.isolatedPath)
    .find((value) => !!value)
  if (!path) throw new Error("This team's shared workspace could not be found. Refresh the team before joining.")
  return path
}

export function parallelWorkspaceNavigation(input: {
  workspaceID: string
  runtime: ParallelWorkspaceRuntime
  agentSessionID?: string
  server: Parameters<typeof sessionHref>[0]
  scope: TaskScope
  view?: ParallelWorkspaceView
}) {
  if (parallelWorkspacePresentation(input.runtime) === "external-workspace") {
    return {
      mode: "external-workspace" as const,
      href: parallelWorkspaceHref({
        workspaceID: input.workspaceID,
        scopeSearch: taskScopeSearch(input.scope),
        view: input.view,
      }),
    }
  }
  if (!input.agentSessionID) return { mode: "pending" as const }
  return {
    mode: "session" as const,
    href: `${sessionHref(input.server, input.agentSessionID)}${taskScopeSearch(input.scope)}`,
  }
}

export async function materializeParallelWorkspaceParent<T extends { id: string }>(input: {
  scope: { sourcePath: string; parentSessionId?: string }
  draftID?: string
  createSession: (sourcePath: string) => Promise<T>
  rememberSession: (session: T) => void
  promoteDraft: (draftID: string, sessionID: string) => void
}) {
  if (input.scope.parentSessionId || !input.scope.sourcePath || !input.draftID) return input.scope
  const session = await input.createSession(input.scope.sourcePath)
  input.rememberSession(session)
  input.promoteDraft(input.draftID, session.id)
  return { ...input.scope, parentSessionId: session.id }
}

/**
 * What a launch takes from the launcher, read when Launch is pressed. An agent starts only once its copy of the
 * repository exists, and meanwhile the person may write the next task, or close the launcher and open it again. `finish`
 * empties the fields that still hold this launch's words and closes the launcher while it is still this launch's, which
 * it answers.
 */
export function holdLaunch(launcher: {
  name: () => string
  setName: (value: string) => void
  prompt: () => string
  setPrompt: (value: string) => void
  /** How often the launcher has been opened. */
  openings: () => number
  close: () => void
}) {
  const name = launcher.name()
  const prompt = launcher.prompt()
  const openings = launcher.openings()
  return {
    name,
    prompt,
    finish: () => {
      const own = launcher.name() === name && launcher.prompt() === prompt && launcher.openings() === openings
      if (launcher.name() === name) launcher.setName("")
      if (launcher.prompt() === prompt) launcher.setPrompt("")
      if (own) launcher.close()
      return own
    },
  }
}
