// The sidebar tree's data (FRAME 3.5-3.8, 3.12): the selected server as a host with its repositories and their
// sessions, the pinned rows, the view options and the rail's tiles. One hook for the tree and for the rail. Row rules
// live in model.ts. Hosts with no real feed in a web build (the Cloud computer's own sessions, other servers) come
// from the dev sample only (data/sample.ts). It also says what the Live strip draws of the tree (`strip`: live.ts,
// hold.ts), so the strip and the tree read one answer and a session is drawn once.
import { useLocation } from "@solidjs/router"
import { base64Encode } from "@vectordevai/core/util/encode"
import { getFilename } from "@vectordevai/core/util/path"
import type { Session } from "@vectordevai/sdk/v2/client"
import {
  batch,
  createComputed,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"
import { createStore, reconcile, unwrap } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout, type LocalProject } from "@/context/layout"
import { useNotification } from "@/context/notification"
import { usePermission } from "@/context/permission"
import { usePlatform } from "@/context/platform"
import { isLoopbackServerUrl, ServerConnection, serverName, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { useLiveItems } from "../../data/live-items"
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
import { createPointed } from "./pointed"
import {
  copySession,
  dropActive,
  mergeFolder,
  mergeOlder,
  mergeUpdate,
  READ_PAGE,
  readPages,
  type ReadPatch,
} from "./read-sessions"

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
// The sessions that came out of the archive while this window looked, each with its server. They stay listed however old
// they are, also once the sidebar was closed and opened.
const [restored, setRestored] = createSignal<ReadonlyMap<string, string>>(new Map())

/** How long after an archived list could not be read it is asked for once more. */
const RETRY_MS = 5_000
// The repositories of which that was said without anybody asking for it, each with its server: once per window.
const told = new Set<string>()

const errorMessage = (error: unknown) => {
  if (!error || typeof error !== "object" || !("data" in error)) return
  const data = error.data
  if (!data || typeof data !== "object" || !("message" in data)) return
  return typeof data.message === "string" ? data.message : undefined
}

/** `archived: false`: the caller lists no rows (the rail), so "Show archived" reads nothing for it. */
export function useTree(options: { archived?: boolean } = {}) {
  const location = useLocation()
  const layout = useLayout()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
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
  // The marks of the server whose rows these are. useNotification() follows the server in the address, which may be
  // another one, or one outside the server list.
  const marks = () =>
    notification.ensureServerState(server.current ? ServerConnection.key(server.current) : server.key).session
  // A state saved before hosts could collapse has no list.
  const collapsed = () => state.collapsed ?? []

  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))

  const selected = createMemo(() => sessionInPath(location.pathname))
  // Opening a session reads it.
  createEffect(() => {
    const id = selected()
    if (id && state.unread.includes(id)) setState("unread", (list) => list.filter((item) => item !== id))
  })

  const word = (value: RowState) => language.t(`vxs.tree.state.${value}`)

  // A sample group's open state; a repository's own lives in the layout's project list.
  const [closed, setClosed] = createSignal<string[]>([])

  /** The session above this one. The tree's own copy is gone after the sidebar was closed; the session store's stays. */
  const parentOf = (session: Session) =>
    session.parentID ? (read[session.parentID] ?? serverSync().session.get(session.parentID)) : undefined
  const archivedAbove = (session: Session, seen: readonly string[] = []): boolean => {
    const parent = parentOf(session)
    if (!parent || seen.includes(parent.id)) return false
    return !!parent.time.archived || archivedAbove(parent, [...seen, parent.id])
  }

  const entry = (session: Session, directory: string): TreeSession => {
    const sync = serverSync()
    const ask = sync.session.data.permission[session.id]?.find((item) => !permission.autoResponds(item, directory))
    const question = sync.session.data.question[session.id]?.[0]
    const unseen = marks().unseen(session.id)
    const failure = unseen.find((item) => item.type === "error")
    return {
      id: session.id,
      title: session.title,
      parentID: session.parentID,
      archived: !!session.time.archived,
      archivedAbove: archivedAbove(session),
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

  // The app holds each repository's recent sessions. "Show N more" reads the rest of its root sessions here, and "Show
  // archived" the archived ones (read-sessions.ts).
  const [read, setRead] = createStore<Record<string, Session>>({})
  // The repositories whose every session is read.
  const [complete, setComplete] = createSignal<string[]>([])
  // For each read on its way, the sessions an event spoke of since it began.
  const reading = new Set<Set<string>>()
  const patch = (value: ReadPatch) => setRead(value as Record<string, Session>)
  // Reads can pass each other: the number of the last one merged, by what it read.
  const merged = new Map<string, number>()
  let turns = 0
  /** Reads one folder's root sessions; `merge` gets what changed meanwhile. False when it failed. */
  const readFolder = async (
    directory: string,
    archived: boolean,
    merge: (rows: Session[], changed: Set<string>) => void,
  ) => {
    const sdk = serverSDK()
    const key = `${archived ? "all" : "active"}:${directory}`
    const turn = ++turns
    const changed = new Set<string>()
    reading.add(changed)
    const rows = await readPages((cursor) =>
      sdk.client.experimental.session
        .list({ directory, roots: true, archived, limit: READ_PAGE, cursor })
        .then((result) => {
          if (!Array.isArray(result.data)) throw new Error("No session list")
          return result.data
        }),
    ).catch(() => undefined)
    reading.delete(changed)
    // Another server is selected now: these are not its sessions.
    if (sdk !== serverSDK()) return true
    if (!rows) return false
    if (turn < (merged.get(key) ?? 0)) return true
    merged.set(key, turn)
    batch(() => merge(rows, changed))
    return true
  }
  const restore = (session: Session) =>
    batch(() => {
      reading.forEach((changed) => changed.add(session.id))
      patch({ [session.id]: copySession(session) })
      setRestored((ids) => new Map([...ids, [session.id, server.key]]))
    })

  const foldersOf = (project: { worktree: string; sandboxes?: string[] }) => [
    project.worktree,
    ...(project.sandboxes ?? []),
  ]
  const folders = () => layout.projects.list().flatMap(foldersOf)
  // The folders read since "Show archived" came on, and those whose read failed. A failed one is read once more after a
  // pause, and again when its repository is opened.
  const asked = new Set<string>()
  const missed = new Set<string>()
  let retry: ReturnType<typeof setTimeout> | undefined
  // "Show archived" was just pressed.
  let pressed = false
  const forget = () => {
    asked.clear()
    missed.clear()
    clearTimeout(retry)
  }
  let gone = false
  onCleanup(() => {
    gone = true
    forget()
  })
  /** `by`: who wants to know. A person hears at once that it failed, else it is said when the second try failed too. */
  const readArchived = async (directories: string[], by: "person" | "app" | "retry") => {
    const sdk = serverSDK()
    const done = await Promise.all(
      directories.map((directory) =>
        readFolder(directory, true, (rows, changed) => {
          patch(mergeFolder(read, directory, rows, changed))
          serverSync().project.readRoots(directory, rows, changed)
        }),
      ),
    )
    if (gone || sdk !== serverSDK()) return
    const left = directories.filter((_, index) => !done[index])
    directories
      .filter((directory) => !left.includes(directory))
      .forEach((directory) => {
        missed.delete(directory)
        if (view().archived) asked.add(directory)
      })
    left.forEach((directory) => {
      asked.delete(directory)
      missed.add(directory)
    })
    // An extra worktree folder may be long gone, and the server does not say so. Only a listed repository is worth a word.
    const failed = layout.projects
      .list()
      .map((project) => project.worktree)
      .filter((directory) => left.includes(directory))
      .filter((directory) => by === "person" || (by === "retry" && !told.has(`${server.key}\n${directory}`)))
    if (view().archived && failed.length) {
      failed.forEach((directory) => told.add(`${server.key}\n${directory}`))
      showToast({ variant: "error", title: language.t("vxs.tree.view.archivedFailed") })
    }
    if (by === "retry" || !left.length) return
    clearTimeout(retry)
    retry = setTimeout(
      () =>
        void readArchived(
          [...missed].filter((directory) => !asked.has(directory)),
          "retry",
        ),
      RETRY_MS,
    )
  }

  // The repositories "Show N more" was pressed for.
  const [unfolded, setUnfolded] = createSignal<string[]>([])
  const readOlder = async (directory: string) => {
    const done = await readFolder(directory, false, (rows, changed) => {
      patch(mergeOlder(read, directory, rows, changed))
      setComplete((list) => [...new Set([...list, directory])])
    })
    if (done) return
    // Folded again, so "Show N more" is there to try once more.
    batch(() => {
      if (!complete().includes(directory)) patch(dropActive(read, (item) => item === directory))
      setUnfolded((list) => list.filter((item) => item !== directory))
    })
  }

  const reconnected = () => {
    // Whatever happened while the connection was down is not told again. An unfolded repository keeps its rows until
    // they are read again; the others offer theirs under "Show N more".
    batch(() => {
      const open = unfolded()
      patch(dropActive(read, (directory) => !open.includes(directory)))
      setComplete([])
    })
    unfolded().forEach((directory) => void readOlder(directory))
    // Also with "Show archived" off: a session archived meanwhile would stay in the list.
    if (options.archived !== false) void readArchived(folders(), "app")
  }

  createEffect(() => {
    const sdk = serverSDK()
    // What was read goes with the sidebar. The app's list has no old session, the session store has: it hears every event.
    const { session } = serverSync()
    untrack(restored).forEach((key, id) => {
      if (key !== untrack(() => server.key)) return
      void session
        .resolve(id)
        .then(() => {
          const info = session.get(id)
          if (sdk === serverSDK() && info && !info.time.archived && !read[id]) patch({ [id]: copySession(info) })
        })
        .catch(() => {})
    })
    onCleanup(
      sdk.event.listen((event) => {
        const { type, properties } = event.details
        if (type === "server.connected") return reconnected()
        if (type === "session.deleted") {
          reading.forEach((changed) => changed.add(properties.info.id))
          return patch({ [properties.info.id]: undefined })
        }
        if (type !== "session.updated") return
        const { info, unarchived } = properties
        reading.forEach((changed) => changed.add(info.id))
        if (unarchived && !info.parentID && !isInternalSession(info)) return restore(info)
        patch(mergeUpdate(read, info))
      }),
    )
    onCleanup(() =>
      batch(() => {
        forget()
        patch(Object.fromEntries(Object.keys(read).map((id) => [id, undefined])))
        setComplete([])
        setUnfolded([])
      }),
    )
  })
  let opened: string[] = []
  createEffect(() => {
    serverSDK()
    const list = layout.projects.list()
    const before = opened
    opened = list.filter((project) => project.expanded).map((project) => project.worktree)
    if (options.archived === false || !view().archived) return forget()
    // Which folders still need a read, or had one that failed and were opened since.
    const fresh = list.flatMap(foldersOf).filter((directory) => !asked.has(directory) && !missed.has(directory))
    const again = list
      .filter((project) => project.expanded && !before.includes(project.worktree))
      .flatMap(foldersOf)
      .filter((directory) => missed.has(directory) && !asked.has(directory))
    const person = pressed || again.length > 0
    pressed = false
    const next = [...fresh, ...again]
    next.forEach((directory) => asked.add(directory))
    if (next.length) untrack(() => void readArchived(next, person ? "person" : "app"))
  })

  // The app's list is not read again after the connection was down; the archived sessions are, so that copy is newer.
  const isActive = (session: Session) => !session.time.archived && !read[session.id]?.time.archived

  const projects = createMemo((): TreeGroup[] => {
    const sync = serverSync()
    return layout.projects.list().map((project): TreeGroup => {
      const [root] = sync.child(project.worktree, { bootstrap: false })
      const directories = [project.worktree, ...(project.sandboxes ?? [])]
      const sessions = directories.flatMap((directory) => {
        const [store] = sync.child(directory, { bootstrap: false })
        return (store.session ?? [])
          .filter((session) => !isInternalSession(session) && isActive(session))
          .map((session) => entry(session, directory))
      })
      const held = new Set(sessions.map((item) => item.id))
      const atWork = live
        .unlisted()
        .filter((session) => directories.includes(session.directory) && !held.has(session.id))
      atWork.forEach((session) => held.add(session.id))
      // What the app holds wins: it follows every event.
      const own = [
        ...atWork,
        ...Object.values(read).filter(
          (session) =>
            directories.includes(session.directory) &&
            !held.has(session.id) &&
            (!session.time.archived || view().archived),
        ),
      ]
      const known = [...(root.session ?? []), ...own].filter(
        (session) => !session.parentID && isActive(session) && session.directory === project.worktree,
      )
      return {
        key: project.worktree,
        name: project.name || getFilename(project.worktree),
        branch: root.vcs?.branch && root.vcs.branch !== root.vcs.default_branch ? root.vcs.branch : undefined,
        project,
        expanded: project.expanded,
        sessions: [...sessions, ...own.map((session) => entry(session, session.directory))],
        beyond: complete().includes(project.worktree) ? 0 : Math.max(0, root.sessionCount - known.length),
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
          count(groups, "running") +
          live.items().filter((item) => item.kind === "scope" && item.state === "running").length,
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
  const lists = createMemo(() => {
    const atWork = new Set(live.unlisted().map((session) => session.id))
    return hosts().flatMap((host) => {
      const groups = host.groups.map((group) => group.sessions.filter((item) => !item.archived || atWork.has(item.id)))
      return view().group === "project" ? groups : [groups.flat()]
    })
  })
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
  const byID = createMemo(() => new Map(everySession().map((item) => [item.id, item])))
  // A helper can be listed before the session above it was ever read, as after a reload when that one is archived.
  const looked = new Set<string>()
  createEffect(() => {
    const { session } = serverSync()
    everySession()
      .flatMap((item) => (item.parentID && !byID().has(item.parentID) ? [item.parentID] : []))
      .filter((id) => !session.get(id) && !looked.has(id))
      .forEach((id) => {
        looked.add(id)
        void session.resolve(id).catch(() => {})
      })
  })
  const isArchived = (id: string) => byID().get(id)?.archived === true
  const [running, setRunning] = createSignal<ReadonlySet<string>>(new Set())
  const pointed = createPointed(isArchived)
  const move = (event: PointerEvent) =>
    pointed.move(
      event.clientX,
      event.clientY,
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-vxs-key]")?.dataset.vxsKey : undefined,
    )
  // A touch only presses; a mouse moves there first.
  window.addEventListener("pointermove", move, true)
  window.addEventListener("pointerdown", move, true)
  window.addEventListener("wheel", pointed.scroll, { capture: true, passive: true })
  onCleanup(() => {
    window.removeEventListener("pointermove", move, true)
    window.removeEventListener("pointerdown", move, true)
    window.removeEventListener("wheel", pointed.scroll, true)
  })
  // The names this server's pins are kept under (model.ts, pinnedSessions): its key, the segment a server route
  // carries for it, and "local" for a session opened by its folder's route.
  const pinServers = () => [server.key, base64Encode(server.key), "local"]
  const pinnedIDs = createMemo(() => pinnedSessions(pinned.keys(), pinServers()))
  // The app holds each repository's recent sessions only; a pinned one from before that is read on its own.
  const [pinnedOlder] = createResource(
    () =>
      pinnedIDs()
        .filter((id) => !everySession().some((item) => item.id === id))
        .join(" "),
    async (ids) => {
      const conn = server.current
      if (!conn || !ids) return []
      const client = global.ensureServerCtx(conn).sdk.client
      const found = await Promise.all(
        ids.split(" ").map((sessionID) =>
          client.session
            .get({ sessionID })
            .then((result) => result.data)
            .catch(() => undefined),
        ),
      )
      return found.flatMap((session) => (session?.id ? [session] : []))
    },
  )
  const pins = createMemo(() =>
    pinnedIDs().flatMap((id) => {
      const fetched = pinnedOlder.latest?.find((item) => item.id === id)
      // Read once, so an event since then knows better.
      const alone = read[id] ?? fetched
      const session =
        everySession().find((item) => item.id === id) ?? (alone ? entry(alone, alone.directory) : undefined)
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
    setView: (patch: Partial<ViewOptions>) => {
      if (patch.archived) pressed = true
      setState("view", { ...view(), ...patch })
    },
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
    /** The rows a repository lists, and N of its "Show N more": 0 once that was pressed. */
    list: (group: TreeGroup) => {
      const all = unfolded().includes(group.key)
      const list = listRows(group.sessions, {
        ...rowInput(),
        live: inLive(),
        archived: view().archived,
        restored: restored(),
        all,
      })
      return { ...list, more: all ? 0 : list.more + (group.beyond ?? 0) }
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
      if (!group.project)
        return setClosed((list) => (group.expanded ? [...list, group.key] : list.filter((key) => key !== group.key)))
      if (group.expanded) return layout.projects.collapse(group.key)
      layout.projects.expand(group.key)
    },
    /** "Show N more": lists every row, and reads the repository's older sessions too. */
    unfold: async (group: TreeGroup) => {
      setUnfolded((list) => [...list, group.key])
      if (!group.project || !group.beyond) return
      await readOlder(group.key)
    },
    /** Collapses or opens a host's group (its head row). */
    toggleHost: (key: string) =>
      setState(
        "collapsed",
        collapsed().includes(key) ? collapsed().filter((item) => item !== key) : [...collapsed(), key],
      ),
    href: (group: TreeGroup) => (group.project ? `/${base64Encode(group.key)}/session` : undefined),
    isArchived,
    /** Another session started it. */
    isHelper: (id: string) => !!byID().get(id)?.parentID,
    /** Which row the pointer was put on: a press on another one that slid there is not meant. */
    pointed,
    /** Archives or unarchives a session; while that runs, its row takes no second press. */
    run: async (id: string, action: () => Promise<unknown>) => {
      if (running().has(id)) return
      setRunning((ids) => new Set([...ids, id]))
      await action().finally(() => setRunning((ids) => new Set([...ids].filter((item) => item !== id))))
    },
    busy: (id: string) => running().has(id),
    /** For a session about to leave the archive: puts its row back at once, unless the server is switched meanwhile. */
    restorer: () => {
      const sdk = serverSDK()
      return (session: Session) => {
        if (sdk === serverSDK()) restore(session)
      }
    },
    /** The session actions look a session up by id; this gives them one that only the tree has read. */
    know: (id: string) => {
      const session = read[id]
      if (session && !serverSync().session.get(id)) serverSync().session.remember(copySession(unwrap(session)))
    },
    isPinned: (id: string) => pinnedIDs().includes(id),
    /** Takes the pin away under every name the server has, so the row leaves Pinned whichever route pinned it. */
    unpin: (id: string) => pinServers().forEach((name) => pinned.unpin(name, id)),
    isUnread: (id: string) => marks().unseenCount(id) > 0 || state.unread.includes(id),
    markUnread: (id: string) => setState("unread", (list) => (list.includes(id) ? list : [...list, id])),
    markRead: (id: string) => {
      if (marks().unseenCount(id) > 0) marks().markViewed(id)
      setState("unread", (list) => list.filter((item) => item !== id))
    },
    markAllRead: () => {
      everySession()
        .filter((item) => marks().unseenCount(item.id) > 0)
        .forEach((item) => marks().markViewed(item.id))
      setState("unread", [])
    },
  }
}

export type Tree = ReturnType<typeof useTree>
