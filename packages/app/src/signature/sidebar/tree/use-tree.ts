// The sidebar tree's data (FRAME 3.5-3.8, 3.12): the selected server as a host with its repositories and their
// sessions, the pinned rows, the view options and the rail's tiles. One hook for the tree and for the rail. Row rules
// live in model.ts. Hosts with no real feed in a web build (the Cloud computer's own sessions, other servers) come
// from the dev sample only (data/sample.ts). It also says what the Live strip draws of the tree (`strip`: live.ts,
// hold.ts), so the strip and the tree read one answer and a session is drawn once.
import { useLocation } from "@solidjs/router"
import { base64Encode } from "@vectordevai/core/util/encode"
import { getFilename } from "@vectordevai/core/util/path"
import type { Session } from "@vectordevai/sdk/v2/client"
import { createComputed, createEffect, createMemo, createSignal, on, onCleanup, untrack } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout, type LocalProject } from "@/context/layout"
import { useNotification } from "@/context/notification"
import { usePermission } from "@/context/permission"
import { usePlatform } from "@/context/platform"
import { isLoopbackServerUrl, serverName, useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref } from "@/utils/session-route"
import { projectFolders, useLiveItems } from "../../data/live-items"
import { liveMark } from "../../data/live-marks"
import { signatureSample } from "../../data/sample"
import { useShellPinned, useShellTree } from "../../frame/stores"
import { createHold } from "./hold"
import { drawLive, liveIDs, liveMore, liveRows, sameDrawn, type LiveDrawn } from "./live"
import {
  defaultView,
  groupRows,
  hostCounts,
  listRows,
  orderProjects,
  pinnedSessions,
  railTiles,
  rowAge,
  rowState,
  sessionInPath,
  type RowState,
  type TreeSession,
  type ViewOptions,
} from "./model"

export type TreeGroup = {
  key: string
  name: string
  /** A label group ("Morning queue"): a heading and its rows, no repository behind it. */
  label?: boolean
  branch?: string
  project?: LocalProject
  expanded: boolean
  sessions: TreeSession[]
  /** Root sessions the server has for the repository that the app does not hold (it keeps the recent ones). */
  beyond?: number
  /** The server may have more than `beyond` says: the last read came back full, or the first one failed. */
  uncounted?: boolean
}

export type TreeHost = {
  key: string
  kind: "computer" | "cloud" | "server"
  name: string
  online: boolean
  /** The server the app is connected to; the others are listed from the sample. */
  current: boolean
  /** False once its head row collapsed it: its groups are not drawn and the head shows `counts`. */
  open: boolean
  groups: TreeGroup[]
  running: number
  needs: number
  counts: ReturnType<typeof hostCounts>
}

// The Live strip is open until its chevron closes it. Kept across the sidebar's own remounts (expanded, rail, hidden).
const [stripOpen, setStripOpen] = createSignal(true)

/** How many more sessions of each of a repository's folders "Show more" reads. */
const MORE = 200

const errorMessage = (error: unknown) => {
  if (!error || typeof error !== "object" || !("data" in error)) return
  const data = error.data
  if (!data || typeof data !== "object" || !("message" in data)) return
  return typeof data.message === "string" ? data.message : undefined
}

export function useTree() {
  const location = useLocation()
  const layout = useLayout()
  const serverSync = useServerSync()
  const server = useServer()
  const global = useGlobal()
  const permission = usePermission()
  const notification = useNotification()
  const platform = usePlatform()
  const language = useLanguage()
  const pinned = useShellPinned()
  const live = useLiveItems()
  const [state, setState] = useShellTree()
  const view = (): ViewOptions => ({ ...defaultView(), ...state.view })
  // A state saved before hosts could collapse has no list.
  const collapsed = () => state.collapsed ?? []

  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))

  const selected = createMemo(() => sessionInPath(location.pathname))
  // Opening a session reads it. Only that does: one marked as unread while it is open stays so when it is left.
  createEffect(
    on(selected, (id) => {
      if (id && state.unread.includes(id)) setState("unread", (list) => list.filter((item) => item !== id))
    }),
  )

  const word = (value: RowState) => language.t(`vxs.tree.state.${value}`)

  // A sample group's open state; a repository's own lives in the layout's project list.
  const [closed, setClosed] = createSignal<string[]>([])

  const entry = (session: Session, directory: string): TreeSession => {
    const sync = serverSync()
    const ask = sync.session.data.permission[session.id]?.find((item) => !permission.autoResponds(item, directory))
    const question = sync.session.data.question[session.id]?.[0]
    const unseen = notification.session.unseen(session.id)
    const failure = unseen.find((item) => item.type === "error")
    return {
      id: session.id,
      title: session.title,
      parentID: session.parentID,
      created: session.time.created,
      updated: session.time.updated ?? session.time.created,
      additions: session.summary?.additions,
      deletions: session.summary?.deletions,
      files: session.summary?.files,
      working: sync.session.data.session_working(session.id),
      asks: ask
        ? ask.permission === "bash" && ask.patterns?.[0]
          ? language.t("vxs.tree.row.wants", { command: ask.patterns[0] })
          : language.t("vxs.tree.row.permission")
        : question
          ? language.t("vxs.tree.row.question")
          : undefined,
      failed: failure
        ? (errorMessage(failure.type === "error" ? failure.error : undefined) ?? language.t("vxs.tree.row.failed"))
        : undefined,
      // A failure shows as the row's status; the unread dot is for a turn that finished unseen.
      unread: unseen.some((item) => item.type !== "error") || state.unread.includes(session.id),
      mark: liveMark(session.id),
      href: legacySessionHref(session.directory, session.id),
      directory: session.directory,
    }
  }

  // The repositories whose folded rows are listed, each with its server: two servers can have one at the same folder.
  const [unfolded, setUnfolded] = createSignal<string[]>([])
  const foldKey = (group: TreeGroup) => `${server.key}\n${group.key}`

  // The app holds a folder's recent sessions; "Show more" makes it hold more of them.
  const beyond = (directory: string) => {
    const [store] = serverSync().child(directory, { bootstrap: false })
    return Math.max(0, store.sessionTotal - (store.session ?? []).filter((session) => !session.parentID).length)
  }

  const projects = createMemo((): TreeGroup[] => {
    const sync = serverSync()
    return layout.projects.list().map((project): TreeGroup => {
      const [root] = sync.child(project.worktree, { bootstrap: false })
      const folders = projectFolders(project)
      return {
        key: project.worktree,
        name: project.name || getFilename(project.worktree),
        branch: root.vcs?.branch && root.vcs.branch !== root.vcs.default_branch ? root.vcs.branch : undefined,
        project,
        expanded: project.expanded,
        sessions: folders.flatMap((directory) => {
          const [store] = sync.child(directory, { bootstrap: false })
          return (store.session ?? [])
            .filter((session) => !isInternalSession(session) && !session.time?.archived)
            .map((session) => entry(session, directory))
        }),
        beyond: folders.reduce((total, directory) => total + beyond(directory), 0),
        uncounted: folders.some(sync.project.uncounted),
      }
    })
  })

  const count = (groups: TreeGroup[], value: RowState) =>
    groups.reduce((total, group) => total + group.sessions.filter((item) => rowState(item) === value).length, 0)
  const counts = (groups: TreeGroup[]) => hostCounts(groups.flatMap((group) => group.sessions))

  const hosts = createMemo((): TreeHost[] => {
    const conn = server.current
    const local = !conn || conn.type === "sidecar" || (conn.type === "http" && isLoopbackServerUrl(conn.http.url))
    const mac = platform.os ? platform.os === "macos" : /mac/i.test(navigator.platform)
    const groups = orderProjects(projects(), view().sort)
    const sampled = signatureSample().tree?.hosts ?? []
    // With the Hosts menu on the host row (three hosts or more) nothing collapses: the menu picks what is drawn.
    const open = (key: string) => sampled.length >= 2 || !collapsed().includes(key)
    const samples = sampled.map((host, at): TreeHost => {
      const listed = (host.groups ?? []).map((group, index): TreeGroup => {
        const key = `sample:${at}:${index}`
        return {
          key,
          name: group.name,
          label: group.label,
          branch: group.branch,
          expanded: !closed().includes(key),
          sessions: group.sessions.map(
            (item, row): TreeSession => ({
              id: item.id ?? `${key}:${row}`,
              title: item.title,
              created: now() - (item.ago ?? 0) * 60_000 - row,
              updated: now() - (item.ago ?? 0) * 60_000,
              working: item.state === "running",
              queued: item.state === "queued",
              files: item.state === "ready" ? 1 : 0,
              time: item.time,
            }),
          ),
        }
      })
      return {
        key: `sample:${at}`,
        kind: host.kind,
        name: host.kind === "cloud" ? language.t("vxs.tree.host.cloud") : host.name,
        online: !host.offline,
        current: false,
        open: open(`sample:${at}`),
        groups: listed,
        running: count(listed, "running"),
        needs: count(listed, "needs"),
        counts: counts(listed),
      }
    })
    return [
      {
        key: server.key,
        kind: local ? "computer" : "server",
        name: local ? language.t(mac ? "vxs.composer.host.mac" : "vxs.composer.host.computer") : serverName(conn),
        online: global.servers.health[server.key]?.healthy !== false,
        current: true,
        open: open(server.key),
        groups,
        // A review Vectorscope runs here works on this host too, though it is not a session of the tree.
        running:
          count(groups, "running") + live.items().filter((item) => item.kind === "scope" && item.state === "running").length,
        needs: count(groups, "needs"),
        counts: counts(groups),
      },
      ...samples,
    ]
  })

  /** With three hosts or more the tree draws one at a time (or all), picked in the Hosts menu. */
  const switcher = () => hosts().length >= 3
  const hostChoice = () => {
    if (state.host === "all") return "all"
    return hosts().some((host) => host.key === state.host) ? state.host : hosts()[0]!.key
  }
  const shown = createMemo(() => {
    if (!switcher() || hostChoice() === "all") return hosts()
    return hosts().filter((host) => host.key === hostChoice())
  })

  // What Live draws. Every host's sessions, also of one the Hosts menu leaves out: Live always lists them all.
  const input = () => ({ now: now(), selected: selected(), view: view(), word })
  const lists = createMemo(() =>
    hosts().flatMap((host) => {
      const groups = host.groups.map((group) => group.sessions)
      return view().group === "project" ? groups : [groups.flat()]
    }),
  )
  const wanted = createMemo(() => drawLive(live.summary(), lists(), input()))
  const [drawn, setDrawn] = createSignal<LiveDrawn>(untrack(wanted))
  const rowInput = () => ({ ...input(), second: drawn().second })
  const hold = createHold({ first: untrack(drawn), same: sameDrawn, draw: setDrawn })
  createComputed(() => hold.want(wanted()))
  onCleanup(hold.dispose)
  const liveRow = createMemo(() =>
    stripOpen() && live.show() ? liveRows(drawn(), live.items(), lists(), rowInput()) : [],
  )
  const inLive = createMemo(() => liveIDs(liveRow()))

  const everySession = createMemo(() => projects().flatMap((group) => group.sessions))
  // The names this server's pins are kept under (model.ts, pinnedSessions): its key, the segment a server route
  // carries for it, and "local" for a session opened by its folder's route.
  const pinServers = () => [server.key, base64Encode(server.key), "local"]
  const pinnedIDs = createMemo(() => pinnedSessions(pinned.keys(), pinServers()))
  // The app holds each repository's recent sessions only; a pinned one from before that is read on its own. The
  // server's session store keeps it, so what happens to it later reaches its row; a reconnect reads it again.
  const pinnedOlder = createMemo(
    () => pinnedIDs().filter((id) => !everySession().some((item) => item.id === id)),
    undefined,
    // The sessions are new objects with every event. One the server no longer has must not be asked for each time.
    { equals: (a, b) => a.join() === b.join() },
  )
  const readPinned = (ids: string[], force: boolean) =>
    ids.forEach((id) => void serverSync().session.resolve(id, { force }).catch(() => undefined))
  createEffect(() => {
    const missing = pinnedOlder().filter((id) => !serverSync().session.get(id))
    untrack(() => readPinned(missing, false))
  })
  createEffect(on(() => serverSync().reconnects(), () => readPinned(pinnedOlder(), true), { defer: true }))
  const pins = createMemo(() =>
    pinnedIDs().flatMap((id) => {
      const older = serverSync().session.get(id)
      const session =
        everySession().find((item) => item.id === id) ??
        (older && !older.time.archived ? entry(older, older.directory) : undefined)
      if (!session || inLive().has(id)) return []
      const value = rowState(session)
      const meta =
        (session.additions ?? 0) + (session.deletions ?? 0) > 0
          ? `+${session.additions ?? 0} −${session.deletions ?? 0}`
          : rowAge(session.updated, now())
      return [
        {
          id: session.id,
          title: session.title,
          time: meta,
          href: session.href,
          selected: session.id === selected(),
          label: `${session.title}, ${word(value)}`,
          tip: `${session.title} · ${word(value)} · ${meta}`,
        },
      ]
    }),
  )

  const tiles = createMemo(() =>
    railTiles(hosts().flatMap((host) => host.groups.map((group) => ({ name: group.name, sessions: group.sessions })))),
  )

  return {
    now,
    selected,
    word,
    view,
    setView: (patch: Partial<ViewOptions>) => setState("view", { ...view(), ...patch }),
    hosts,
    shown,
    switcher,
    hostChoice,
    setHost: (key: string) => setState("host", key),
    pins,
    tiles,
    live,
    /** What the Live strip draws of the tree. */
    strip: {
      open: stripOpen,
      setOpen: setStripOpen,
      rows: liveRow,
      /** N of "+N more"; 0 draws no line. */
      more: () => liveMore(drawn(), live.items()),
      /** The sessions it draws, top to bottom, helpers included: the tree leaves these out. */
      ids: inLive,
      /** The pointer's and the row menus' say in when a row may move. */
      hold: hold.set,
    },
    /** The rows a repository lists, and N of its "Show N more"; `uncounted` when the server may have more than N. */
    list: (group: TreeGroup) => {
      const all = unfolded().includes(foldKey(group))
      const list = listRows(group.sessions, { ...rowInput(), live: inLive(), archived: view().archived, all })
      return { ...list, more: list.more + (group.beyond ?? 0), uncounted: group.uncounted === true }
    },
    /** The same sessions under "Group by" Status or Recent; none while they are grouped by project. */
    sections: (sessions: TreeSession[]) => {
      const { group, archived } = view()
      return group === "project" ? [] : groupRows(sessions, { ...rowInput(), live: inLive(), archived, group })
    },
    /** A row, then what stands for it while it is not drawn: the session it helps, its project. */
    trail: (id: string) => {
      const group = hosts()
        .flatMap((host) => host.groups)
        .find((group) => group.sessions.some((item) => item.id === id))
      const parent = group?.sessions.find((item) => item.id === id)?.parentID
      return [id, ...(parent ? [parent] : []), ...(group ? [group.key] : [])]
    },
    serverKey: () => server.key,
    connection: () => server.current,
    toggle: (group: TreeGroup) => {
      if (!group.project) return setClosed((list) => (group.expanded ? [...list, group.key] : list.filter((key) => key !== group.key)))
      if (group.expanded) return layout.projects.collapse(group.key)
      layout.projects.expand(group.key)
    },
    /**
     * "Show N more": lists every row the app holds, and reads older sessions in each folder that has them. When that
     * fails, which a toast says, nothing changes, so it can be pressed again. One folder of several that cannot be read
     * folds no other one's rows: the line stays for it.
     */
    unfold: async (group: TreeGroup) => {
      const sync = serverSync()
      const key = foldKey(group)
      const read = await Promise.all(
        (group.project ? projectFolders(group.project) : []).map((directory) =>
          beyond(directory) > 0 || sync.project.uncounted(directory) ? sync.project.loadMoreSessions(directory, MORE) : true,
        ),
      )
      if (!read.length || read.some(Boolean)) setUnfolded((list) => [...new Set([...list, key])])
    },
    /** Collapses or opens a host's group (its head row). */
    toggleHost: (key: string) =>
      setState("collapsed", collapsed().includes(key) ? collapsed().filter((item) => item !== key) : [...collapsed(), key]),
    href: (group: TreeGroup) => (group.project ? `/${base64Encode(group.key)}/session` : undefined),
    isPinned: (id: string) => pinnedIDs().includes(id),
    /** Takes the pin away under every name the server has, so the row leaves Pinned whichever route pinned it. */
    unpin: (id: string) => pinServers().forEach((name) => pinned.unpin(name, id)),
    isUnread: (id: string) => notification.session.unseenCount(id) > 0 || state.unread.includes(id),
    markUnread: (id: string) => setState("unread", (list) => (list.includes(id) ? list : [...list, id])),
    markRead: (id: string) => {
      if (notification.session.unseenCount(id) > 0) notification.session.markViewed(id)
      setState("unread", (list) => list.filter((item) => item !== id))
    },
    markAllRead: () => {
      everySession()
        .filter((item) => notification.session.unseenCount(item.id) > 0)
        .forEach((item) => notification.session.markViewed(item.id))
      setState("unread", [])
    },
  }
}

export type Tree = ReturnType<typeof useTree>
