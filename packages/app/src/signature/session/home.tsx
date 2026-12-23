// "/" under the flag: there is no Home screen any more, a new session takes its place (concept 4.8). This opens the
// draft that waits in the last project used, or a new one there, and with no project at all one in the server's own
// folder, where the first run starts. Until the engine has said what that is, the stage stands without the composer.
import { createEffect, createMemo, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { ServerConnection, useServer } from "@/context/server"
import { draftHref, useTabs } from "@/context/tabs"
import { NewSessionStage } from "./new-session"
import { homeDraft } from "./new-session-model"
import { createOffline } from "./offline"

export function SignatureHome() {
  const global = useGlobal()
  const language = useLanguage()
  const navigate = useNavigate()
  const server = useServer()
  const tabs = useTabs()
  const offline = createOffline(() => server.current)

  const target = createMemo(() => {
    const conn = server.current
    if (!conn || !tabs.ready()) return undefined
    const ctx = global.ensureServerCtx(conn)
    const projects = ctx.projects.list()
    const last = projects.find((project) => project.worktree === ctx.projects.last()) ?? projects[0]
    return homeDraft({
      tabs: tabs.store,
      server: ServerConnection.key(conn),
      project: last?.worktree,
      folder: ctx.sync.data.path.directory,
    })
  })

  // Once: a new draft is written in a transition, and until that lands the projects still coming in would ask again.
  const state = { left: false }
  createEffect(() => {
    const draft = target()
    if (!draft || state.left) return
    state.left = true
    untrack(() => {
      if ("draftID" in draft) return navigate(draftHref(draft.draftID), { replace: true })
      tabs.newDraft({ server: ServerConnection.Key.make(draft.server), directory: draft.directory }, undefined, {
        replace: true,
      })
    })
  })

  return <NewSessionStage label={language.t("vxs.frame.newSession")} offline={offline()} />
}
