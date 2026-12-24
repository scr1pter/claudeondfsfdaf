// The session header's data, shared by today's header (session-header.tsx) and the Signature one
// (signature/header/row1.tsx): the session, its project name, branch, changed files and activity, and the terminal
// toggle. Call inside the session route (it reads the session layout, sync and terminal contexts).
import { getFilename } from "@vectordevai/core/util/path"
import { createMemo } from "solid-js"
import { useLayout } from "@/context/layout"
import { useSync } from "@/context/sync"
import { useTerminal } from "@/context/terminal"
import { focusTerminalById } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { decode64 } from "@/utils/base64"
import { hasActiveVerification } from "@/utils/session-activity"
import { sessionActivity } from "./session-actions-model"

export function useSessionHeaderState() {
  const layout = useLayout()
  const sync = useSync()
  const terminal = useTerminal()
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
  // The list comes with a session's next change; until then the session itself says how many files it changed.
  const changedFiles = createMemo(() =>
    params.id ? (sync().data.session_diff[params.id]?.length ?? session()?.summary?.files ?? 0) : 0,
  )
  const working = createMemo(() => (params.id ? sync().data.session_working(params.id) : false))
  const testing = createMemo(() => {
    if (!params.id) return false
    return hasActiveVerification(
      (sync().data.message[params.id] ?? []).flatMap((message) => sync().data.part[message.id] ?? []),
    )
  })
  const activity = createMemo(() => sessionActivity({ testing: testing(), working: working() }))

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
