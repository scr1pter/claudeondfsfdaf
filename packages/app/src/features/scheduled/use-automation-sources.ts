// Where an automation can run: the open repositories, and the sessions in them it can continue.
import { useQuery } from "@tanstack/solid-query"
import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import { createMemo, type Accessor } from "solid-js"
import { ServerConnection } from "@/context/server"
import { buildHomeSessionRecords, HOME_SESSION_LIMIT, homeProjectFolders, type HomeServer } from "@/pages/home-data"
import { displayName } from "@/pages/layout/helpers"
import { sessionTitle } from "@/utils/session-title"
import type { AutomationRepository, AutomationSession } from "./automations-api"

export function useAutomationSources(input: {
  home: HomeServer
  /** The automations screen is on: load the sessions of every open repository. */
  open: Accessor<boolean>
}) {
  const server = () => {
    const connection = input.home.focusedServer()
    return connection && ServerConnection.key(connection)
  }
  const directories = createMemo(() => input.home.projects().flatMap(homeProjectFolders))
  const repositories = createMemo<AutomationRepository[]>(() =>
    input.home.projects().map((project) => ({ directory: project.worktree, name: displayName(project) })),
  )
  // Sessions come from the same sync store the recents list reads, but scoped to
  // every open repository instead of the focused one: an automation can target a
  // repository the home screen is not currently filtered to.
  const sessions = createMemo<AutomationSession[]>(() =>
    buildHomeSessionRecords({
      sync: input.home.focusedSync(),
      projectDirectories: directories,
      projects: input.home.projects,
      projectByID: input.home.projectByID,
    }).map((record) => ({
      id: record.session.id,
      title: sessionTitle(record.session.title) || record.session.id,
      // Where the session actually lives, which is the sandbox rather than the
      // worktree for a sandboxed session — that is the directory a run has to
      // resume in.
      directory: record.session.directory,
      repository: record.project.worktree,
      model: record.session.model,
      held: record.session.metadata?.[ZDR_STICKY_METADATA] !== undefined,
    })),
  )
  // The recents list only loads sessions for the focused repository, so opening
  // the panel pulls in the rest before the picker claims a repository has none.
  const load = useQuery(() => ({
    queryKey: ["home", "automations", "sessions", server(), ...directories()] as const,
    enabled: input.open(),
    queryFn: async () => {
      await Promise.all(
        directories().map((directory) =>
          input.home.focusedSync().project.loadSessions(directory, { limit: HOME_SESSION_LIMIT }),
        ),
      )
      return null
    },
  }))

  return { repositories, sessions, loading: () => load.isLoading, loaded: () => load.isSuccess }
}
