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
import { useSignature } from "@/signature/flag"
import { decode64 } from "@/utils/base64"
import { hasActiveVerification } from "@/utils/session-activity"
import { planWaits } from "@/signature/screens/plan/use-plan"
import { sessionActivity } from "./session-actions-model"

/** How many files a session changed, for the header's Changes button and the Changes pane's name in the menus. */
export function useChangedFiles(sessionID: () => string | undefined) {
  const sync = useSync()
  return createMemo(() => {
    const id = sessionID()
    // The list comes with a session's next change; until then the session itself says how many files it changed.
    return id ? (sync().data.session_diff[id]?.length ?? sync().session.get(id)?.summary?.files ?? 0) : 0
  })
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
  const branch = createMemo(() => sync().data.vcs?.branch || "main")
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
    /** The checkout's branch, "main" when the repository reports none. */
    branch,
    /** True when the repository reports a branch (the chip opens the picker only then). */
    hasBranch: () => !!sync().data.vcs?.branch,
    changedFiles,
    working,
    testing,
    activity,
    toggleTerminal,
  }
}
