// What Home knows about the server it is looking at: its repositories and their sessions. The automations read the same,
// whichever design draws them.
import type { Session } from "@vectordevai/sdk/v2/client"
import { createMemo, type Accessor } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLayout, type LocalProject } from "@/context/layout"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSync, type ServerSync } from "@/context/server-sync"
import { displayName, projectForSession, sortedRootSessions } from "@/pages/layout/helpers"
import { pathKey } from "@/utils/path-key"

export const HOME_SESSION_LIMIT = 64

export type HomeSessionRecord = {
  session: Session
  project: LocalProject
  projectName: string
}

/** Every folder a repository's sessions can live in: its own, and its sandboxes. */
export const homeProjectFolders = (project: LocalProject) => [project.worktree, ...(project.sandboxes ?? [])]

export type HomeServer = ReturnType<typeof useHomeServer>

/** `pinned`: this server's repositories and sessions, whichever one is chosen on Home. */
export function useHomeServer(pinned?: Accessor<ServerConnection.Any | undefined>) {
  const sync = useServerSync()
  const layout = useLayout()
  const server = useServer()
  const global = useGlobal()
  const selection = layout.home.selection

  const focusedServer = createMemo(
    () =>
      pinned?.() ??
      global.servers.list().find((conn) => ServerConnection.key(conn) === selection().server) ??
      server.current,
  )
  const focusedServerCtx = createMemo(() => {
    const conn = focusedServer()
    if (!conn) return
    return global.ensureServerCtx(conn)
  })
  const focusedSync = () => focusedServerCtx()?.sync ?? sync()
  const projects = createMemo(() => focusedServerCtx()?.projects.list() ?? layout.projects.list())
  const projectByID = createMemo(
    () => new Map(projects().flatMap((project) => (project.id ? [[project.id, project] as const] : []))),
  )

  return { selection, focusedServer, focusedServerCtx, focusedSync, projects, projectByID }
}

export function buildHomeSessionRecords(input: {
  sync: Pick<ServerSync, "child">
  projectDirectories: () => string[]
  projects: () => LocalProject[]
  projectByID: () => Map<string, LocalProject>
}) {
  return [
    ...new Map(
      input
        .projectDirectories()
        .flatMap((directory) => sortedRootSessions(input.sync.child(directory, { bootstrap: false })[0], Date.now()))
        .map((session) => [`${pathKey(session.directory)}:${session.id}`, session] as const),
    ).values(),
  ]
    .sort((a, b) => (b.time.updated ?? b.time.created) - (a.time.updated ?? a.time.created))
    .flatMap((session) => {
      const project = projectForSession(session, input.projects(), input.projectByID())
      if (!project) return []
      return {
        session,
        project,
        projectName: displayName(project),
      }
    })
}
