import { base64Encode } from "@vectordevai/core/util/encode"
import { createQuery, useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useSearchParams } from "@solidjs/router"
import { type Accessor, createEffect, createMemo } from "solid-js"
import type { Agent } from "@vectordevai/sdk/v2/client"
import type { PromptInputControls } from "@/components/prompt-input"
import type { PromptProjectControls } from "@/components/prompt-project-selector"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useCloneFromGithub } from "@/components/dialog-clone-github"
import { useGlobal } from "@/context/global"
import { useLayout } from "@/context/layout"
import { useLocal } from "@/context/local"
import type { QueryOptionsApi } from "@/context/server-sync"
import { useServerSDK } from "@/context/server-sdk"
import { serverName, ServerConnection, useServer } from "@/context/server"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTabs } from "@/context/tabs"
import { useProviders } from "@/hooks/use-providers"
import { pathKey } from "@/utils/path-key"

export function createPromptInputController(input: {
  sessionKey: Accessor<string>
  sessionID: Accessor<string | undefined>
  queryOptions: Pick<QueryOptionsApi, "agents">
  /** Show the composer while its agents are still read, instead of holding the page before it on screen (Signature). */
  now?: Accessor<boolean>
  /** The engine's agents when the directory's store has none, because its own read of them failed (Signature). */
  onAgents?: (agents: Agent[]) => void
}) {
  const layout = useLayout()
  const local = useLocal()
  const providers = useProviders()
  const serverSync = useServerSync()
  const settings = useSettings()
  const sync = useSync()
  const sdk = useSDK()
  const view = layout.view(input.sessionKey)
  const client = useQueryClient()
  const agentsQuery = createQuery(() => input.queryOptions.agents(pathKey(sdk().directory)))
  // Opening the picker after a failed load reads the list again. Only a project's first load hides the model chip:
  // hiding it then would close the picker that says what went wrong.
  const modelsSettled = createMemo<string | undefined>((previous) => {
    const directory = sdk().directory
    return sync().data.provider_ready || previous === directory ? directory : undefined
  })
  // The agents query is the engine's current list, and the directory store's copy only stands in until it loads.
  // Merging the two kept an agent the engine had since removed, such as a specialist turned off in Settings, in the
  // @ list.
  // From the cache: the query's own `data` suspends the page around it until the engine answered.
  const cached = () =>
    agentsQuery.dataUpdatedAt
      ? client.getQueryData(input.queryOptions.agents(pathKey(sdk().directory)).queryKey)
      : undefined
  const agents = () => (input.now?.() ? cached() : agentsQuery.data) ?? sync().data.agent
  createEffect(() => {
    if (!input.onAgents || sync().data.agent.length > 0) return
    const read = cached()
    if (read?.length) input.onAgents(read)
  })
  const availableAgents = createMemo(() =>
    agents().toSorted((a, b) => {
      if (a.mode !== b.mode) return a.mode === "subagent" ? -1 : 1
      return a.name.localeCompare(b.name)
    }),
  )

  return createMemo<PromptInputControls>(() => ({
    agents: {
      available: availableAgents(),
      options: local.agent.list().map((agent) => agent.name),
      current: local.agent.current()?.name ?? "",
      loading: agentsQuery.isLoading,
      failed: agentsQuery.isError && !agentsQuery.dataUpdatedAt,
      visible: settings.visibility.customAgents(),
      select: local.agent.set,
    },
    model: {
      selection: local.model,
      paid: providers.paid().length > 0,
      loading: agentsQuery.isLoading || modelsSettled() !== sdk().directory,
    },
    session: {
      id: input.sessionID(),
      tabs: layout.tabs(input.sessionKey),
      reviewPanel: view.reviewPanel,
    },
    reload: () => Promise.all([agentsQuery.refetch(), serverSync().refreshProviders(sdk().directory)]).then(() => undefined),
    newLayoutDesigns: settings.general.newLayoutDesigns(),
  }))
}

export function createPromptProjectControls() {
  const navigate = useNavigate()
  const layout = useLayout()
  const server = useServer()
  const serverSDK = useServerSDK()
  const sdk = useSDK()
  const tabs = useTabs()
  const global = useGlobal()
  const pickDirectory = useDirectoryPicker()
  const cloneFromGithub = useCloneFromGithub()
  const [search] = useSearchParams<{ draftId?: string }>()
  const projectServer = () => serverSDK().server
  const projectServerCtx = createMemo(() => global.ensureServerCtx(projectServer()))
  const projects = createMemo(() => {
    if (server.list.length <= 1) {
      return search.draftId ? projectServerCtx().projects.list() : layout.projects.list()
    }
    return server.list.flatMap((conn) => {
      const item = { key: ServerConnection.key(conn), name: serverName(conn) }
      return global
        .ensureServerCtx(conn)
        .projects.list()
        .map((project) => ({ ...project, server: item }))
    })
  })
  const selectProject = (worktree: string, serverKey?: string) => {
    const conn = serverKey ? server.list.find((conn) => ServerConnection.key(conn) === serverKey) : projectServer()
    if (search.draftId) {
      if (!conn) return
      const target = global.ensureServerCtx(conn)
      target.projects.open(worktree)
      target.projects.touch(worktree)
      tabs.updateDraft(search.draftId, { server: ServerConnection.key(conn), directory: worktree })
      return
    }

    if (!serverKey) {
      layout.projects.open(worktree)
      server.projects.touch(worktree)
      navigate(`/${base64Encode(worktree)}/session`)
      return
    }

    if (!conn) return
    const target = global.ensureServerCtx(conn)
    target.projects.open(worktree)
    target.projects.touch(worktree)
    server.setActive(ServerConnection.key(conn))
    navigate(`/${base64Encode(worktree)}/session`)
  }

  const addProject = (title: string, serverKey?: string) => {
    const conn = serverKey ? server.list.find((conn) => ServerConnection.key(conn) === serverKey) : projectServer()
    if (!conn) return
    pickDirectory({
      server: conn,
      title,
      onSelect: (result) => {
        const directory = Array.isArray(result) ? result[0] : result
        if (directory) selectProject(directory, serverKey)
      },
    })
  }

  // Cloning needs a server whose folders this computer can open: the project's own server when it can, otherwise the
  // first one that can (with several servers, the local one).
  const cloneServer = createMemo(() =>
    cloneFromGithub.available(projectServer())
      ? projectServer()
      : server.list.find((conn) => cloneFromGithub.available(conn)),
  )
  const cloneProject = (conn: ServerConnection.Any) =>
    cloneFromGithub.open(conn, (directory) =>
      selectProject(directory, server.list.length > 1 ? ServerConnection.key(conn) : undefined),
    )

  return createMemo<PromptProjectControls>(() => {
    const conn = cloneServer()
    return {
      available: projects(),
      directory: sdk().directory,
      server: server.list.length > 1 ? ServerConnection.key(projectServer()) : undefined,
      select: selectProject,
      add: addProject,
      clone: conn ? () => cloneProject(conn) : undefined,
    }
  })
}
