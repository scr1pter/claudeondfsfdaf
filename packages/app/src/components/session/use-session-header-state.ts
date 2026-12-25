// The session header's data, shared by today's header (session-header.tsx) and the Signature one
// (signature/header/row1.tsx): the session, its project name, branch, changed files and activity, and the terminal
// toggle. Call inside the session route (it reads the session layout, sync and terminal contexts).
import { getFilename } from "@vectordevai/core/util/path"
import { createMemo } from "solid-js"
import { useLayout } from "@/context/layout"
import { usePermission } from "@/context/permission"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { useTerminal } from "@/context/terminal"
import { focusTerminalById } from "@/pages/session/helpers"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { useSessionLayout } from "@/pages/session/session-layout"
import { vcsKey } from "@/pages/session/vcs-changes"
import { useSignature } from "@/signature/flag"
import { decode64 } from "@/utils/base64"
import { createObservedQuery } from "@/utils/observed-query"
import { hasActiveVerification } from "@/utils/session-activity"
import { planWaits } from "@/signature/screens/plan/use-plan"
import { sessionActivity } from "./session-actions-model"

/**
 * How many files Changes lists when it opens, for its button in the header and its name in the menus: those that are
 * not committed yet, whoever changed them. The pane reads the same checkout, and what makes its list old does so here.
 */
export function useChangedFiles(sessionID: () => string | undefined) {
  const sync = useSync()
  const sdk = useSDK()
  const files = createObservedQuery(() => ({
    queryKey: [...vcsKey(sdk().directory, sync().data.vcs), "count"] as const,
    enabled: !!sessionID() && sync().project?.vcs === "git",
    refetchOnMount: true,
    // Without the line counts, which start one git per new file, and only one read at a time: a newer one ends the older.
    // A checkout that cannot be read has no list either; the pane says why.
    queryFn: ({ signal }) =>
      sdk()
        .client.vcs.status({ stats: false }, { signal })
        .then(
          (result) => result.data?.length ?? 0,
          () => 0,
        ),
  }))
  return () => files().data ?? 0
}

export function useSessionHeaderState() {
  const layout = useLayout()
  const sync = useSync()
  const sdk = useSDK()
  const permission = usePermission()
  const terminal = useTerminal()
  const signature = useSignature()
  const { params, view } = useSessionLayout()

  const projectDirectory = createMemo(() => decode64(params.dir) ?? "")
  const project = createMemo(() => {
    const directory = projectDirectory()
    if (!directory) return
    return layout.projects.list().find((p) => p.worktree === directory || p.sandboxes?.includes(directory))
  })
  const name = createMemo(() => {
    const current = project()
    if (current) return current.name || getFilename(current.worktree)
    return getFilename(projectDirectory())
  })
  const session = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))
  const branch = createMemo(() => sync().data.vcs?.branch)
  const changedFiles = useChangedFiles(() => params.id)
  const working = createMemo(() => (params.id ? sync().data.session_working(params.id) : false))
  const testing = createMemo(() => {
    if (!params.id) return false
    return hasActiveVerification(
      (sync().data.message[params.id] ?? []).flatMap((message) => sync().data.part[message.id] ?? []),
    )
  })
  // A plan, or a permission or a question, this session's or one of its subagents', that waits for the person. Today's
  // design keeps its three words.
  const waiting = createMemo(() => {
    if (!signature()) return false
    const data = sync().data
    return (
      !!sessionPermissionRequest(
        data.session,
        data.permission,
        params.id,
        (item) => !permission.autoResponds(item, sdk().directory),
      ) ||
      !!sessionQuestionRequest(data.session, data.question, params.id) ||
      planWaits(session()?.metadata, working())
    )
  })
  const activity = createMemo(() => sessionActivity({ waiting: waiting(), testing: testing(), working: working() }))

  const toggleTerminal = () => {
    const next = !view().terminal.opened()
    view().terminal.toggle()
    if (!next) return

    const id = terminal.active()
    if (!id) return
    focusTerminalById(id)
  }

  return {
    params,
    view,
    projectDirectory,
    project,
    name,
    session,
    /** The checkout's branch: none in a folder without Git, or on a commit no branch is checked out for. */
    branch,
    changedFiles,
    working,
    testing,
    activity,
    toggleTerminal,
  }
}
