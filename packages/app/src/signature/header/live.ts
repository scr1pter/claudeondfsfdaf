// The header's Live items (FRAME 4.2, 4.3): root sessions of the open projects that need the user (a permission or a
// question waits) or are running. Needs-you rows come first (live-model.ts holds the pure rules).
//
// Stand-in until the sidebar's data/live-items.ts (the Live strip's source) is merged: that module also knows
// Vectorscope reviews and cloud sessions; the pill and popover should read it then. A review's own sessions are
// internal, so the stores never list them and this stand-in cannot show one.
import { useNavigate } from "@solidjs/router"
import { createMemo } from "solid-js"
import { useLayout } from "@/context/layout"
import { usePermission } from "@/context/permission"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { isInternalSession } from "@/utils/internal-sessions"
import { sessionHref } from "@/utils/session-route"
import { sessionTitle } from "@/utils/session-title"

import { liveAge, orderLive, type LiveItem } from "./live-model"

export function useHeaderLive() {
  const layout = useLayout()
  const server = useServer()
  const serverSync = useServerSync()
  const permission = usePermission()
  const navigate = useNavigate()

  const items = createMemo((): LiveItem[] => {
    const sync = serverSync()
    const key = server.key
    if (!key) return []
    const now = Date.now()
    return orderLive(
      layout.projects.list().flatMap((project) => {
        const [store] = sync.child(project.worktree, { bootstrap: false })
        return (store.session ?? [])
          .filter((session) => !session.parentID && !session.time?.archived && !isInternalSession(session))
          .flatMap((session) => {
            const needs =
              !!sessionPermissionRequest(
                store.session,
                sync.session.data.permission,
                session.id,
                (item) => !permission.autoResponds(item, project.worktree),
              ) || !!sessionQuestionRequest(store.session, sync.session.data.question, session.id)
            if (!needs && !sync.session.data.session_working(session.id)) return []
            const updated = session.time?.updated ?? session.time?.created ?? now
            return [
              {
                id: session.id,
                title: sessionTitle(session.title) ?? session.title ?? "",
                state: needs ? ("needs" as const) : ("running" as const),
                age: liveAge(now - updated),
                href: sessionHref(key, session.id),
              },
            ]
          })
      }),
    )
  })

  return { items, open: (item: LiveItem) => navigate(item.href) }
}
