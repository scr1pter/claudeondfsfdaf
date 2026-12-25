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
import { retry } from "@vectordevai/core/util/retry"
import type { PermissionRequest, QuestionRequest, Session } from "@vectordevai/sdk/v2/client"
import { batch, createEffect, createMemo, createSignal, mapArray, onCleanup, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { SESSION_RECENT_LIMIT } from "@/context/global-sync/types"
import { useGlobal, type ServerCtx } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useNotification } from "@/context/notification"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { readable } from "@/context/permission-policy"
import { isLoopbackServerUrl, ServerConnection, serverName, useServer } from "@/context/server"
import { isInternalSession } from "@/utils/internal-sessions"
import { pathKey } from "@/utils/path-key"
import { isPassingError } from "@/utils/server-errors"
import { sessionHref } from "@/utils/session-route"
import { askedSite } from "../../composer/asked-site"
import { projectFolders } from "../../data/live-items"
import { hostCounts, orderProjects, rowState, type TreeSession, type ViewOptions } from "./model"
import { shownTitle } from "../../data/session-title"
import type { TreeGroup, TreeHost } from "./use-tree"

/** "All": without a limit the server stops at a hundred. */
const EVERY_SESSION = 10_000

/** The id of another server's session or repository in the tree. */
export const onServer = (server: ServerConnection.Key, id: string) => `${server} ${id}`

// Kept across the sidebar's own remounts, so its rows stand while they are read again.
/** Each checkout's sessions, by server and folder. `more`: the server has older ones. */
const [lists, setLists] = createStore<Record<string, { sessions: Session[]; more: boolean } | undefined>>({})
/** The checkouts whose older sessions were asked for: they are read whole again after a break. */
const whole = new Set<string>()

type Held = ReadonlyMap<string, Session>

export function useServerHosts(input: {
  /** Whether the host's groups are drawn (its head row is not collapsed). */
  open: (key: string) => boolean
  /** Whether a repository's rows are listed, by its group's key. */
  expanded: (key: string) => boolean
  /** The sessions pinned on a server. The list of its repositories may not have them, so they are read one by one. */
  pinned: (key: ServerConnection.Key) => string[]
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
  /** The checkouts that are being read for "Show more", by their key in `lists`. */
  const [opening, setOpening] = createSignal<string[]>([])

  // Reads a server's checkouts and follows its events, until it leaves the list or becomes the current one.
  const follow = (key: ServerConnection.Key, ctx: ServerCtx) => {
    const session = ctx.sync.session
    const reads = new Set<{ checkout: string; sessions: Map<string, Session | undefined>; newer: Set<string> }>()
    const retries = new Set<ReturnType<typeof setTimeout>>()
    const state = { gone: false }

    /** Resolves to whether the sessions came. Each answer counts as it arrives; what an event said meanwhile is newer. */
    const read = async (directory: string, all: boolean) => {
      const id = onServer(key, pathKey(directory))
      const reading = { checkout: id, sessions: new Map<string, Session | undefined>(), newer: new Set<string>() }
      reads.add(reading)
      // What the server does not name any more has ended while nobody listened.
      const seed = <T>(
        kind: string,
        named: Record<string, T>,
        ended: (item: string) => void,
        set: (item: string, value: T) => void,
      ) => {
        if (state.gone) return
        const held = [
          ...(untrack(() => lists[id])?.sessions.map((item) => item.id) ?? []),
          ...Object.values(untrack(() => ({ ...session.data.info }))).flatMap((item) =>
            item && pathKey(item.directory) === pathKey(directory) ? [item.id] : [],
          ),
        ]
        const old = (item: string) => !reading.newer.has(`${kind} ${item}`)
        batch(() => {
          new Set(held).forEach((item) => {
            if (!(item in named) && old(item)) ended(item)
          })
          Object.entries(named).forEach(([item, value]) => {
            if (old(item)) set(item, value)
          })
        })
      }
      const asks = <T extends PermissionRequest | QuestionRequest>(
        kind: "permission" | "question",
        items: T[] | undefined,
        set: (item: string, value: T[]) => void,
      ) => {
        if (!Array.isArray(items)) return
        const sorted = items.toSorted((a, b) => (a.id < b.id ? -1 : 1))
        seed(
          kind,
          Object.fromEntries(
            items.map((ask) => [ask.sessionID, sorted.filter((it) => it.sessionID === ask.sessionID)]),
          ),
          (item) => {
            if (untrack(() => session.data[kind][item]?.length)) set(item, [])
          },
          set,
        )
      }
      const client = ctx.sdk.client
      const [listing] = await Promise.all([
        client.session
          .list({ directory, roots: true, limit: all ? EVERY_SESSION : SESSION_RECENT_LIMIT })
          .then((result) => {
            if (state.gone || !Array.isArray(result.data)) return false
            const found = result.data.filter((item) => !!item?.id && !!item.time)
            const ids = new Set(found.map((item) => item.id))
            // The list has no helpers: the ones that came by event stay with their session.
            const helpers = (untrack(() => lists[id])?.sessions ?? []).filter(
              (item) => item.parentID && ids.has(item.parentID) && !ids.has(item.id),
            )
            setLists(id, {
              sessions: [
                ...[...found, ...helpers].filter((item) => !reading.sessions.has(item.id)),
                ...[...reading.sessions.values()].flatMap((item) => (item ? [item] : [])),
              ].filter((item) => !isInternalSession(item)),
              more: !all && found.length >= SESSION_RECENT_LIMIT,
            })
            return true
          })
          .catch(() => false),
        client.session
          .status({ directory })
          .then(
            (result) =>
              result.data &&
              seed(
                "session",
                result.data,
                (item) => {
                  if (untrack(() => session.data.session_working(item)))
                    session.set("session_status", item, { type: "idle" })
                },
                (item, value) => session.set("session_status", item, value),
              ),
          )
          .catch(() => undefined),
        client.permission
          .list({ directory })
          .then((result) => asks("permission", result.data, (item, value) => session.set("permission", item, value)))
          .catch(() => undefined),
        client.question
          .list({ directory })
          .then((result) => asks("question", result.data, (item, value) => session.set("question", item, value)))
          .catch(() => undefined),
      ])
      reads.delete(reading)
      return listing
    }

    /** Reads a checkout; while its sessions do not come from a server that answers, again after a growing pause. */
    const load = async (directory: string, pause = 10_000) => {
      if (await read(directory, whole.has(onServer(key, pathKey(directory))))) return
      if (state.gone || !untrack(() => global.servers.health[key]?.healthy)) return
      const retry = setTimeout(() => {
        retries.delete(retry)
        void load(directory, Math.min(pause * 2, 300_000))
      }, pause)
      retries.add(retry)
    }
    const forget = () => {
      retries.forEach(clearTimeout)
      retries.clear()
    }

    const unlisten = ctx.sdk.event.listen((event) => {
      const id = onServer(key, pathKey(event.name))
      const change = event.details
      const during = [...reads].filter((item) => item.checkout === id)
      if (
        change.type === "session.status" ||
        change.type === "permission.asked" ||
        change.type === "permission.replied" ||
        change.type === "question.asked" ||
        change.type === "question.replied" ||
        change.type === "question.rejected"
      ) {
        const kind = change.type.slice(0, change.type.indexOf("."))
        return during.forEach((item) => item.newer.add(`${kind} ${change.properties.sessionID}`))
      }
      if (change.type !== "session.created" && change.type !== "session.updated" && change.type !== "session.deleted")
        return
      const info = change.properties.info
      const kept = change.type !== "session.deleted" && !isInternalSession(info) ? info : undefined
      during.forEach((item) => item.sessions.set(info.id, kept))
      if (!lists[id]) return
      setLists(id, "sessions", (sessions) => {
        const at = sessions.findIndex((item) => item.id === info.id)
        if (at === -1) return kept ? [...sessions, kept] : sessions
        return kept ? sessions.with(at, kept) : sessions.toSpliced(at, 1)
      })
    })

    // A helper that was told of can belong to a session that no list has: only that one says whether it is archived.
    createEffect(() => {
      const held = ctx.projects
        .list()
        .flatMap(projectFolders)
        .flatMap((directory) => lists[onServer(key, pathKey(directory))]?.sessions ?? [])
      const ids = new Set(held.map((session) => session.id))
      ctx.sync.lookUp(held.flatMap(({ parentID }) => (parentID && !ids.has(parentID) ? [parentID] : [])))
    })

    const asked = new Set<string>()
    createEffect((before: number | undefined) => {
      const count = ctx.sync.reconnects()
      const healthy = global.servers.health[key]?.healthy === true
      if (!healthy || count !== before) {
        asked.clear()
        forget()
      }
      if (healthy)
        ctx.projects
          .list()
          .flatMap(projectFolders)
          .filter((directory) => !asked.has(directory))
          .forEach((directory) => {
            asked.add(directory)
            void load(directory)
          })
      if (healthy)
        input
          .pinned(key)
          .filter((id) => !asked.has(id))
          .forEach((id) => {
            asked.add(id)
            void retry(() => session.resolve(id, { force: true }), { retryIf: isPassingError }).catch(() => undefined)
          })
      return count
    })

    onCleanup(() => {
      state.gone = true
      unlisten()
      forget()
    })
    return { read }
  }

  // One set of effects per server, kept while it is in the list and not the current one, whatever happens to the others.
  const following = createMemo(
    mapArray(keys, (key) => {
      const conn = connection(key)
      return conn ? [[key, follow(key, global.ensureServerCtx(conn))] as const] : []
    }),
  )
  const followed = createMemo(() => new Map(following().flat()))

  /**
   * How a server's sessions become rows. `shown`: whether a repository lists a session. `row`: its row; `held` are the
   * sessions of the same list, where the one above it is looked up first.
   */
  const rows = (key: ServerConnection.Key, ctx: ServerCtx) => {
    const data = ctx.sync.session.data
    const marks = notification.ensureServerState(key).session
    const archivedAbove = (session: Session, held: Held, below: readonly string[] = []): boolean => {
      if (!session.parentID || below.includes(session.id)) return false
      const parent = held.get(session.parentID) ?? data.info[session.parentID]
      return !!parent && (!!parent.time.archived || archivedAbove(parent, held, [...below, session.id]))
    }
    // An archived one only while it works or waits: there is no Unarchive here, so "Show archived" adds none.
    const shown = (session: Session) =>
      !session.time.archived ||
      data.session_working(session.id) ||
      !!data.permission[session.id]?.length ||
      !!data.question[session.id]?.length
    const row = (session: Session, held: Held): TreeSession => {
      const ask = data.permission[session.id]?.[0]
      const command = ask?.permission === "bash" && ask.patterns ? PermissionPolicy.asked(ask)[0] : undefined
      const unseen = marks.unseen(session.id)
      const failure = unseen.find((item) => item.type === "error")
      const message = failure?.type === "error" ? failure.error?.data : undefined
      return {
        id: onServer(key, session.id),
        title: shownTitle(session.title, language.t("vxs.frame.newSession")),
        parentID: session.parentID ? onServer(key, session.parentID) : undefined,
        archived: !!session.time.archived,
        archivedAbove: archivedAbove(session, held),
        created: session.time.created,
        updated: session.time.updated ?? session.time.created,
        additions: session.summary?.additions,
        deletions: session.summary?.deletions,
        files: session.summary?.files,
        working: data.session_working(session.id),
        asks: command
          ? language.t("vxs.tree.row.wants", { command: readable(command) })
          : ask
            ? askedSite(ask)
              ? language.t("vxs.tree.row.wants.site", { host: askedSite(ask)! })
              : language.t("vxs.tree.row.permission")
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
    return { shown, row }
  }

  const hosts = createMemo(() =>
    keys().flatMap((key): TreeHost[] => {
      const conn = connection(key)
      if (!conn) return []
      const ctx = global.ensureServerCtx(conn)
      const draw = rows(key, ctx)
      const groups = ctx.projects.list().map((project): TreeGroup => {
        const ids = projectFolders(project).map((directory) => onServer(key, pathKey(directory)))
        const held = ids.flatMap((id) => lists[id] ?? [])
        const known = new Map(held.flatMap((list) => list.sessions.map((session) => [session.id, session])))
        const id = onServer(key, project.worktree)
        return {
          key: id,
          name: project.name || getFilename(project.worktree),
          expanded: input.expanded(id),
          // The server says that there are older ones, not how many.
          uncounted: ids.some((id) => lists[id]?.more && !opening().includes(id)),
          none: ids.every((id) => lists[id]?.sessions.length === 0),
          sessions: held.flatMap((list) => list.sessions.filter(draw.shown).map((session) => draw.row(session, known))),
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
    keys,
    /** A session of one of these servers, once it is known here. */
    session: (key: ServerConnection.Key, id: string) => {
      const conn = connection(key)
      const ctx = conn && global.ensureServerCtx(conn)
      const session = ctx?.sync.session.get(id)
      return ctx && session ? { row: rows(key, ctx).row(session, new Map()), host: serverName(conn) } : undefined
    },
    /** Reads the marks of every session this server shows here. */
    markRead: (host: string) =>
      keys()
        .filter((key) => key === host)
        .forEach((key) => {
          const conn = connection(key)
          if (!conn) return
          const marks = notification.ensureServerState(key).session
          global
            .ensureServerCtx(conn)
            .projects.list()
            .flatMap(projectFolders)
            .flatMap((directory) => lists[onServer(key, pathKey(directory))]?.sessions ?? [])
            .forEach((session) => marks.markViewed(session.id))
        }),
    /**
     * "Show more" of another server's repository: reads the older sessions of each folder that has them, all at once.
     * Undefined when the group is not one of these; false when not one folder is right. When only some could not be
     * read, the line stays for those.
     */
    unfold: (group: TreeGroup) => {
      const found = [...followed()].flatMap(([key, server]) => {
        const conn = connection(key)
        if (!conn) return []
        return global
          .ensureServerCtx(conn)
          .projects.list()
          .filter((project) => onServer(key, project.worktree) === group.key)
          .map((project) => ({ key, server, directories: projectFolders(project) }))
      })[0]
      if (!found) return
      return Promise.all(
        found.directories.map(async (directory) => {
          const id = onServer(found.key, pathKey(directory))
          if (!lists[id]?.more) return true
          setOpening((list) => [...list, id])
          const done = await found.server.read(directory, true)
          if (done) whole.add(id)
          setOpening((list) => list.filter((item) => item !== id))
          return done
        }),
      ).then((results) => results.some(Boolean))
    },
  }
}
