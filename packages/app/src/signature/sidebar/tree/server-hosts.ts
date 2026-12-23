// The other servers of the app's own server list as hosts of the tree: each with the repositories opened on it and
// their recent sessions. The server the app is connected to is not here; use-tree.ts builds that one, with its menus.
//
// A row opens at its server's own address, so it works whichever server is current. It has no `directory` and its
// repository no `project`: the row and repository menus act on the current server, so they stay away from these.
import { getFilename } from "@vectordevai/core/util/path"
import type { Session } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { isLoopbackServerUrl, ServerConnection, serverName, useServer } from "@/context/server"
import { isInternalSession } from "@/utils/internal-sessions"
import { sessionHref } from "@/utils/session-route"
import { hostCounts, rowState } from "./model"
import type { TreeGroup, TreeHost } from "./use-tree"

export function useServerHosts(input: {
  /** Whether the host's groups are drawn (its head row is not collapsed). */
  open: (key: string) => boolean
  /** Whether a repository's rows are listed, by its group's key. */
  expanded: (key: string) => boolean
}) {
  const global = useGlobal()
  const server = useServer()
  const language = useLanguage()
  const listed = (session: Session) => !isInternalSession(session) && !session.time?.archived
  // What "Show N more" read, by the group's key.
  const [older, setOlder] = createStore<Record<string, Session[]>>({})
  const others = createMemo(() => global.servers.list().filter((conn) => ServerConnection.key(conn) !== server.key))

  // The app reads the sessions of the repositories on screen only, so these are asked for here, once a server answers.
  createEffect(() => {
    for (const conn of others()) {
      if (!global.servers.health[ServerConnection.key(conn)]?.healthy) continue
      const ctx = global.ensureServerCtx(conn)
      const directories = ctx.projects.list().map((project) => project.worktree)
      untrack(() => directories.forEach((directory) => void ctx.sync.project.loadSessions(directory)))
    }
  })

  const hosts = createMemo(() =>
    others().map((conn): TreeHost => {
      const key = ServerConnection.key(conn)
      const ctx = global.ensureServerCtx(conn)
      const data = ctx.sync.session.data
      const groups = ctx.projects.list().map((project): TreeGroup => {
        const [root] = ctx.sync.child(project.worktree, { bootstrap: false })
        const id = groupKey(key, project.worktree)
        const recent = root.session.filter(listed)
        const held = new Set(recent.map((session) => session.id))
        return {
          key: id,
          name: project.name || getFilename(project.worktree),
          branch: root.vcs?.branch && root.vcs.branch !== root.vcs.default_branch ? root.vcs.branch : undefined,
          expanded: input.expanded(id),
          beyond: older[id]
            ? 0
            : Math.max(0, root.sessionTotal - root.session.filter((session) => !session.parentID).length),
          sessions: [...recent, ...(older[id] ?? []).filter((session) => !held.has(session.id))].map((session) => {
            const ask = data.permission[session.id]?.[0]
            const command = ask?.permission === "bash" ? ask.patterns?.[0] : undefined
            return {
              id: session.id,
              title: session.title,
              parentID: session.parentID,
              created: session.time.created,
              updated: session.time.updated ?? session.time.created,
              additions: session.summary?.additions,
              deletions: session.summary?.deletions,
              files: session.summary?.files,
              working: data.session_working(session.id),
              asks: command
                ? language.t("vxs.tree.row.wants", { command })
                : ask
                  ? language.t("vxs.tree.row.permission")
                  : data.question[session.id]?.[0]
                    ? language.t("vxs.tree.row.question")
                    : undefined,
              href: sessionHref(key, session.id),
            }
          }),
        }
      })
      const sessions = groups.flatMap((group) => group.sessions)
      return {
        key,
        kind:
          conn.type === "sidecar" || (conn.type === "http" && isLoopbackServerUrl(conn.http.url))
            ? "computer"
            : "server",
        name: serverName(conn),
        online: global.servers.health[key]?.healthy !== false,
        current: false,
        open: input.open(key),
        groups,
        running: sessions.filter((session) => rowState(session) === "running").length,
        needs: sessions.filter((session) => rowState(session) === "needs").length,
        counts: hostCounts(sessions),
      }
    }),
  )

  return {
    hosts,
    /**
     * "Show N more" of another server's repository: reads its older sessions, all at once as the current server's are.
     * False when the group is not one of these.
     */
    unfold: (group: TreeGroup) => {
      const found = others()
        .flatMap((conn) => {
          const ctx = global.ensureServerCtx(conn)
          return ctx.projects.list().map((project) => ({ ctx, conn, directory: project.worktree }))
        })
        .find((item) => groupKey(ServerConnection.key(item.conn), item.directory) === group.key)
      if (!found) return false
      if (!group.beyond) return true
      void found.ctx.sdk.client.session
        .list({ directory: found.directory, roots: true })
        .then((result) => {
          if (result.data)
            setOlder(
              group.key,
              result.data.filter((session) => !session.parentID && listed(session)),
            )
        })
        .catch(() => undefined)
      return true
    },
  }
}

/** Two servers can have a repository in the same folder. */
const groupKey = (server: ServerConnection.Key, directory: string) => `${server} ${directory}`
