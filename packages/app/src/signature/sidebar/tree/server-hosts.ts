// The other servers of the app's own server list as hosts of the tree: each with the repositories opened on it and
// their recent sessions. The server the app is connected to is not here; use-tree.ts builds that one, with its menus.
//
// The app loads a repository in full, and says so when that fails, for the server it is connected to. For the others
// the sidebar needs a few lines, so this file reads only those (the sessions, what runs, what waits for the person),
// once when a server answers and again each time it comes back, and follows its events from then on. A read that fails
// is left alone: the host's own row says whether the server answers.
//
// A row opens at its server's own address, so it works whichever server is current. Its id carries the server, because
// two servers can have the same session. It has no `directory` and its repository no `project`: the row and repository
// menus act on the current server, so they stay away from these.
import { getFilename } from "@vectordevai/core/util/path"
import type { PermissionRequest, QuestionRequest, Session } from "@vectordevai/sdk/v2/client"
import { batch, createEffect, createMemo, on, onCleanup, untrack } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { SESSION_RECENT_LIMIT } from "@/context/global-sync/types"
import { useGlobal, type ServerCtx } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useNotification } from "@/context/notification"
import { isLoopbackServerUrl, ServerConnection, serverName, useServer } from "@/context/server"
import { isInternalSession } from "@/utils/internal-sessions"
import { pathKey } from "@/utils/path-key"
import { sessionHref } from "@/utils/session-route"
import { hostCounts, orderProjects, rowState, type TreeSession, type ViewOptions } from "./model"
import type { TreeGroup, TreeHost } from "./use-tree"

/** The id of another server's session or repository in the tree. */
export const onServer = (server: ServerConnection.Key, id: string) => `${server} ${id}`

// Kept across the sidebar's own remounts, so its rows stand while they are read again.
/** Each checkout's sessions, by server and folder. `more`: the server has older ones. */
const [lists, setLists] = createStore<Record<string, { sessions: Session[]; more: boolean } | undefined>>({})
/** The checkouts whose older sessions were asked for: they are read whole again after a break. */
const whole = new Set<string>()

export function useServerHosts(input: {
  /** Whether the host's groups are drawn (its head row is not collapsed). */
  open: (key: string) => boolean
  /** Whether a repository's rows are listed, by its group's key. */
  expanded: (key: string) => boolean
  sort: () => ViewOptions["sort"]
}) {
  const global = useGlobal()
  const server = useServer()
  const language = useLanguage()
  const notification = useNotification()
  // The connection may have fallen back to the first server, when the chosen one is no longer in the list.
  const current = () => (server.current ? ServerConnection.key(server.current) : server.key)
  const keys = createMemo(
    () =>
      global.servers
        .list()
        .map(ServerConnection.key)
        .filter((key) => key !== current()),
    undefined,
    { equals: (a, b) => a.length === b.length && a.every((key, index) => key === b[index]) },
  )
  const connection = (key: ServerConnection.Key) =>
    global.servers.list().find((conn) => ServerConnection.key(conn) === key)
  const listed = (session: Session) => !isInternalSession(session) && !session.time?.archived
  const checkouts = (project: { worktree: string; sandboxes?: string[] }) => [
    project.worktree,
    ...(project.sandboxes ?? []),
  ]

  const read = async (key: ServerConnection.Key, ctx: ServerCtx, directory: string, whole: boolean) => {
    const id = onServer(key, pathKey(directory))
    const client = ctx.sdk.client
    const session = ctx.sync.session
    const [found, statuses, permissions, questions] = await Promise.all([
      client.session
        .list({ directory, roots: true, ...(whole ? {} : { limit: SESSION_RECENT_LIMIT }) })
        .catch(() => undefined),
      client.session.status({ directory }).catch(() => undefined),
      client.permission.list({ directory }).catch(() => undefined),
      client.question.list({ directory }).catch(() => undefined),
    ])
    // The server left the list, or became the current one, while it was read.
    if (!Array.isArray(found?.data) || !untrack(keys).includes(key)) return false
    const sessions = found.data.filter((item) => !!item?.id && !!item.time)
    batch(() => {
      setLists(id, { sessions: sessions.filter(listed), more: !whole && sessions.length >= SESSION_RECENT_LIMIT })
      // What the server does not name any more has ended while nobody listened.
      const known = new Set([
        ...sessions.map((item) => item.id),
        ...Object.values(untrack(() => ({ ...session.data.info }))).flatMap((item) =>
          item && pathKey(item.directory) === pathKey(directory) ? [item.id] : [],
        ),
      ])
      const status = statuses?.data
      if (status) {
        known.forEach((item) => {
          if (!status[item] && untrack(() => session.data.session_working(item)))
            session.set("session_status", item, { type: "idle" })
        })
        Object.entries(status).forEach(([item, value]) => session.set("session_status", item, value))
      }
      const asks = <T extends PermissionRequest | QuestionRequest>(
        items: T[] | undefined,
        held: Record<string, T[] | undefined>,
        set: (item: string, value: T[]) => void,
      ) => {
        if (!Array.isArray(items)) return
        const waiting = new Set(items.map((item) => item.sessionID))
        known.forEach((item) => {
          if (!waiting.has(item) && untrack(() => held[item]?.length)) set(item, [])
        })
        waiting.forEach((item) =>
          set(
            item,
            items.filter((ask) => ask.sessionID === item).sort((a, b) => (a.id < b.id ? -1 : 1)),
          ),
        )
      }
      asks(permissions?.data, session.data.permission, (item, value) => session.set("permission", item, value))
      asks(questions?.data, session.data.question, (item, value) => session.set("question", item, value))
    })
    return true
  }

  const follow = (key: ServerConnection.Key, ctx: ServerCtx) => {
    const asked = new Set<string>()
    const unlisten = ctx.sdk.event.listen((event) => {
      const id = onServer(key, pathKey(event.name))
      if (!lists[id]) return
      const change = event.details
      if (change.type !== "session.created" && change.type !== "session.updated" && change.type !== "session.deleted")
        return
      const info = change.properties.info
      setLists(
        id,
        produce((list) => {
          if (!list) return
          const at = list.sessions.findIndex((item) => item.id === info.id)
          if (change.type === "session.deleted" || !listed(info)) {
            if (at !== -1) list.sessions.splice(at, 1)
            return
          }
          list.sessions.splice(at === -1 ? list.sessions.length : at, 1, info)
        }),
      )
    })
    onCleanup(unlisten)
    createEffect(
      on(
        () => [global.servers.health[key]?.healthy === true, ctx.sync.reconnects()] as const,
        () => asked.clear(),
        { defer: true },
      ),
    )
    createEffect(() => {
      ctx.sync.reconnects()
      if (!global.servers.health[key]?.healthy) return
      ctx.projects
        .list()
        .flatMap(checkouts)
        .filter((directory) => !asked.has(directory))
        .forEach((directory) => {
          asked.add(directory)
          void read(key, ctx, directory, whole.has(onServer(key, pathKey(directory))))
        })
    })
  }

  // One set of effects per server, kept while it is in the list and not the current one.
  createMemo(() =>
    keys().map((key) => {
      const conn = untrack(() => connection(key))
      if (conn) follow(key, global.ensureServerCtx(conn))
    }),
  )

  const hosts = createMemo(() =>
    keys().flatMap((key): TreeHost[] => {
      const conn = connection(key)
      if (!conn) return []
      const ctx = global.ensureServerCtx(conn)
      const data = ctx.sync.session.data
      const marks = notification.ensureServerState(key).session
      const row = (session: Session): TreeSession => {
        const ask = data.permission[session.id]?.[0]
        const command = ask?.permission === "bash" ? ask.patterns?.[0] : undefined
        const unseen = marks.unseen(session.id)
        const failure = unseen.find((item) => item.type === "error")
        const message = failure?.type === "error" ? failure.error?.data : undefined
        return {
          id: onServer(key, session.id),
          title: session.title,
          parentID: session.parentID ? onServer(key, session.parentID) : undefined,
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
              : data.question[session.id]?.length
                ? language.t("vxs.tree.row.question")
                : undefined,
          failed: failure
            ? message && "message" in message && typeof message.message === "string"
              ? message.message
              : language.t("vxs.tree.row.failed")
            : undefined,
          unread: unseen.some((item) => item.type !== "error"),
          href: sessionHref(key, session.id),
        }
      }
      const groups = ctx.projects.list().map((project): TreeGroup => {
        const held = checkouts(project).flatMap((directory) => lists[onServer(key, pathKey(directory))] ?? [])
        const id = onServer(key, project.worktree)
        return {
          key: id,
          name: project.name || getFilename(project.worktree),
          expanded: input.expanded(id),
          // The server says that there are older ones, not how many.
          beyond: held.filter((list) => list.more).length,
          sessions: held.flatMap((list) => list.sessions.map(row)),
        }
      })
      const sessions = groups.flatMap((group) => group.sessions)
      return [
        {
          key,
          kind:
            conn.type === "sidecar" || (conn.type === "http" && isLoopbackServerUrl(conn.http.url))
              ? "computer"
              : "server",
          name: serverName(conn),
          online: global.servers.health[key]?.healthy !== false,
          current: false,
          open: input.open(key),
          groups: orderProjects(groups, input.sort()),
          running: sessions.filter((session) => rowState(session) === "running").length,
          needs: sessions.filter((session) => rowState(session) === "needs").length,
          counts: hostCounts(sessions),
        },
      ]
    }),
  )

  return {
    hosts,
    /**
     * "Show N more" of another server's repository: reads its older sessions, all at once as the current server's are.
     * Undefined when the group is not one of these; false when the read failed.
     */
    unfold: (group: TreeGroup) => {
      const found = keys().flatMap((key) => {
        const conn = connection(key)
        if (!conn) return []
        const ctx = global.ensureServerCtx(conn)
        return ctx.projects
          .list()
          .filter((project) => onServer(key, project.worktree) === group.key)
          .map((project) => ({ key, ctx, directories: checkouts(project) }))
      })[0]
      if (!found) return
      return Promise.all(
        found.directories
          .filter((directory) => lists[onServer(found.key, pathKey(directory))]?.more)
          .map(async (directory) => {
            const done = await read(found.key, found.ctx, directory, true)
            if (done) whole.add(onServer(found.key, pathKey(directory)))
            return done
          }),
      ).then((results) => results.every(Boolean))
    },
  }
}
