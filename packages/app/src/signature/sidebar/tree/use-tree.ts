// The sidebar tree's data (FRAME 3.5-3.8, 3.12): the selected server as a host with its repositories and their
// sessions, the pinned rows, the view options and the rail's tiles. One hook for the tree and for the rail. Row rules
// live in model.ts. The app's other servers come from server-hosts.ts; a host with no real feed in a web build (the
// Cloud computer's own sessions) comes from the dev sample only (data/sample.ts). It also says what the Live strip
// draws of the tree (`strip`: live.ts, hold.ts), so the strip and the tree read one answer and a session is drawn once.
import { useLocation } from "@solidjs/router"
import { base64Encode } from "@vectordevai/core/util/encode"
import { getFilename } from "@vectordevai/core/util/path"
import type { Session } from "@vectordevai/sdk/v2/client"
import { batch, createComputed, createEffect, createMemo, createResource, createSignal, onCleanup, untrack } from "solid-js"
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
import { decode64 } from "@/utils/base64"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref, sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import type { CloudHost } from "../../data/cloud-host"
import { useLiveItems } from "../../data/live-items"
import { liveMark } from "../../data/live-marks"
import { signatureSample } from "../../data/sample"
import { useShellPinned, useShellTree } from "../../frame/stores"
import { createHold } from "./hold"
import { onServer, useServerHosts } from "./server-hosts"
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
  /** The server the app is connected to. */
  current: boolean
  /** False once its head row collapsed it: its groups are not drawn and the head shows `counts`. */
  open: boolean
  groups: TreeGroup[]
  running: number
  needs: number
  counts: ReturnType<typeof hostCounts>
  /** It answers, but takes no work: its dot is hollow, without the word Offline. */
  idle?: boolean
  /** Said in place of its sessions: the app cannot list a cloud computer's jobs, only count them. */
  note?: string
}

// The Live strip is open until its chevron closes it. Kept across the sidebar's own remounts (expanded, rail, hidden).
const [stripOpen, setStripOpen] = createSignal(true)
// The closed groups of the other hosts, kept the same way; this host's are in the layout's project list.
const [closed, setClosed] = createSignal<string[]>([])

const errorMessage = (error: unknown) => {
  if (!error || typeof error !== "object" || !("data" in error)) return
  const data = error.data
  if (!data || typeof data !== "object" || !("message" in data)) return
  return typeof data.message === "string" ? data.message : undefined
}

/**
 * `archived: false`: the caller lists no rows (the rail), so "Show archived" reads nothing for it. `cloud`: the person's
 * cloud computer, for the caller that draws the hosts.
 */
export function useTree(options: { archived?: boolean; cloud?: CloudHost } = {}) {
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
  // The connection may have fallen back to the first server, when the chosen one is no longer in the list.
  const home = () => (server.current ? ServerConnection.key(server.current) : server.key)
  // The marks of the server whose rows these are. useNotification() follows the server in the address, which may be
  // another one, or one outside the server list.
  const marks = () => notification.ensureServerState(home()).session
  // A state saved before hosts could collapse has no list.
  const collapsed = () => state.collapsed ?? []

  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))

  const selected = createMemo(() => {
    const id = sessionInPath(location.pathname)
    const routed = decode64(/^\/server\/([^/]+)/.exec(location.pathname)?.[1])
    const other = global.servers.list().map(ServerConnection.key).find((key) => key === routed && key !== home())
    return id && other ? onServer(other, id) : id
  })
  // Opening a session reads it.
  createEffect(() => {
    const id = selected()
    if (id && state.unread.includes(id)) setState("unread", (list) => list.filter((item) => item !== id))
  })

  const word = (value: RowState) => language.t(`vxs.tree.state.${value}`)

  // The person's cloud computer is a host once its first status is here.
  const cloudShown = () => !!options.cloud?.setUp() && options.cloud.state() !== undefined
  // With the Hosts menu on the host row (three hosts or more) nothing collapses: the menu picks what is drawn.
  const open = (key: string) =>
    global.servers.list().length + (cloudShown() ? 1 : 0) + (signatureSample().tree?.hosts ?? []).length >= 3 ||
    !collapsed().includes(key)
  // The app knows how many jobs run on the person's cloud computer, not which.
  const cloud = createMemo((): TreeHost[] => {
    const host = options.cloud
    const state = host?.state()
    if (!host || !state || !cloudShown()) return []
    const jobs = language.t("vxs.tree.host.jobs", { count: host.running() })
    const notes = {
      ready: host.needs()
        ? [language.t("vxs.tree.project.needs", { count: host.needs() }), ...(host.running() ? [jobs] : [])].join(" · ")
        : jobs,
      starting: language.t("vxs.tree.host.jobsStarting"),
      off: language.t("vxs.tree.host.jobsOff"),
      unreached: language.t("vxs.tree.host.jobsUnreached"),
    }
    return [
      {
        key: "cloud",
        kind: "cloud",
        name: host.name(),
        online: state !== "unreached",
        idle: state === "off",
        current: false,
        open: open("cloud"),
        groups: [],
        running: host.running(),
        needs: host.needs(),
        counts: { needs: host.needs(), active: host.running() + host.needs() },
        note: notes[state],
      },
    ]
  })
  const servers = useServerHosts({ open, expanded: (key) => !closed().includes(key), sort: () => view().sort })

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
      // A folder's address opens the tab of that session id, which may be another server's.
      href: servers.twin(session.id)
        ? sessionHref(home(), session.id)
        : legacySessionHref(session.directory, session.id),
      directory: session.directory,
    }
  }

  // The app holds each repository's recent sessions. "Show N more" reads the rest of its root sessions here, and "Show
  // archived" the archived ones (read-sessions.ts).
  const [read, setRead] = createStore<Record<string, Session>>({})
  // The repositories whose every session is read.
  const [complete, setComplete] = createSignal<string[]>([])
  // Out of the archive while this window looked, here or in another window.
  const [restored, setRestored] = createSignal<ReadonlySet<string>>(new Set())
  // The app's session total drops by one each time an archived session it does not hold changes (event-reducer.ts), also
  // when it was archived already. These give it back, or a repository would stop offering its older sessions.
  const [repeats, setRepeats] = createStore<Record<string, number>>({})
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
    if (!rows) return false
    // Another server is selected now: these are not its sessions.
    if (sdk !== serverSDK() || turn < (merged.get(key) ?? 0)) return true
    merged.set(key, turn)
    batch(() => merge(rows, changed))
    return true
  }
  const restore = (session: Session) =>
    batch(() => {
      reading.forEach((changed) => changed.add(session.id))
      patch({ [session.id]: copySession(session) })
      setRestored((ids) => new Set([...ids, session.id]))
    })

  /** The app's own list has it: an archived session that is open. Its total stays as it is then. */
  const holds = (session: Session) =>
    folders().includes(session.directory) &&
    serverSync()
      .child(session.directory, { bootstrap: false })[0]
      .session.some((item) => item.id === session.id)
  const folders = createMemo(() =>
    layout.projects.list().flatMap((project) => [project.worktree, ...(project.sandboxes ?? [])]),
  )
  // The folders read since "Show archived" came on or the connection came back.
  const asked = new Set<string>()
  // "Show archived" was just pressed: only then is a failed read worth a message.
  let pressed = false
  const readArchived = async (directories: string[]) => {
    const say = pressed
    pressed = false
    const done = await Promise.all(
      directories.map((directory) =>
        readFolder(directory, true, (rows, changed) => patch(mergeFolder(read, directory, rows, changed))),
      ),
    )
    // A folder that was moved or deleted never answers, and the server does not say so: worth a word only when none does.
    if (say && !done.includes(true))
      showToast({ variant: "error", title: language.t("vxs.tree.view.archivedFailed") })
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
      setRepeats(reconcile({}))
    })
    unfolded().forEach((directory) => void readOlder(directory))
    if (asked.size) void readArchived([...asked])
  }

  createEffect(() => {
    const sdk = serverSDK()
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
        if (!info.parentID && info.time.archived && read[info.id]?.time.archived && !holds(info))
          setRepeats(info.directory, (value) => (value ?? 0) + 1)
        patch(mergeUpdate(read, info))
      }),
    )
    onCleanup(() =>
      batch(() => {
        asked.clear()
        patch(Object.fromEntries(Object.keys(read).map((id) => [id, undefined])))
        setRepeats(reconcile({}))
        setComplete([])
        setUnfolded([])
      }),
    )
  })
  createEffect(() => {
    serverSDK()
    if (options.archived === false || !view().archived) return asked.clear()
    const next = folders().filter((directory) => !asked.has(directory))
    next.forEach((directory) => asked.add(directory))
    if (next.length) untrack(() => void readArchived(next))
  })

  const projects = createMemo((): TreeGroup[] => {
    const sync = serverSync()
    return layout.projects.list().map((project): TreeGroup => {
      const [root] = sync.child(project.worktree, { bootstrap: false })
      const directories = [project.worktree, ...(project.sandboxes ?? [])]
      const sessions = directories.flatMap((directory) => {
        const [store] = sync.child(directory, { bootstrap: false })
        return (store.session ?? [])
          .filter((session) => !isInternalSession(session) && !session.time?.archived)
          .map((session) => entry(session, directory))
      })
      const held = new Set(sessions.map((item) => item.id))
      // What the app holds wins: it follows every event.
      const own = Object.values(read).filter(
        (session) =>
          directories.includes(session.directory) && !held.has(session.id) && (!session.time.archived || view().archived),
      )
      const known = [...(root.session ?? []), ...own].filter(
        (session) => !session.parentID && !session.time.archived && session.directory === project.worktree,
      )
      return {
        key: project.worktree,
        name: project.name || getFilename(project.worktree),
        branch: root.vcs?.branch && root.vcs.branch !== root.vcs.default_branch ? root.vcs.branch : undefined,
        project,
        expanded: project.expanded,
        sessions: [...sessions, ...own.map((session) => entry(session, session.directory))],
        beyond: complete().includes(project.worktree)
          ? 0
          : Math.max(
              0,
              root.sessionTotal - (root.sessionTotalArchived ?? 0) + (repeats[project.worktree] ?? 0) - known.length,
            ),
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
        key: home(),
        kind: local ? "computer" : "server",
        name: local ? language.t(mac ? "vxs.composer.host.mac" : "vxs.composer.host.computer") : serverName(conn),
        online: global.servers.health[home()]?.healthy !== false,
        current: true,
        open: open(home()),
        groups,
        // A review Vectorscope runs here works on this host too, though it is not a session of the tree.
        running:
          count(groups, "running") + live.items().filter((item) => item.kind === "scope" && item.state === "running").length,
        needs: count(groups, "needs"),
        counts: counts(groups),
      },
      ...servers.hosts(),
      ...cloud(),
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

  // What Live draws: its items (this server's, data/live-items.ts) on their rows, also when the Hosts menu leaves the
  // host out.
  const input = () => ({ now: now(), selected: selected(), view: view(), word })
  const lists = createMemo(() =>
    hosts().flatMap((host) => {
      const groups = host.groups.map((group) => group.sessions.filter((item) => !item.archived))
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
  const byID = createMemo(() => new Map(everySession().map((item) => [item.id, item])))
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
      const session = everySession().find((item) => item.id === id) ?? (alone ? entry(alone, alone.directory) : undefined)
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
    serverKey: home,
    connection: () => server.current,
    toggle: (group: TreeGroup) => {
      if (!group.project) return setClosed((list) => (group.expanded ? [...list, group.key] : list.filter((key) => key !== group.key)))
      if (group.expanded) return layout.projects.collapse(group.key)
      layout.projects.expand(group.key)
    },
    /** "Show N more": lists every row, and reads the repository's older sessions too. */
    unfold: async (group: TreeGroup) => {
      setUnfolded((list) => [...list, group.key])
      const read = servers.unfold(group)
      // Folded again when that server did not answer, so "Show N more" is there to press once more.
      if (read) return void ((await read) || setUnfolded((list) => list.filter((key) => key !== group.key)))
      if (!group.project || !group.beyond) return
      await readOlder(group.key)
    },
    /** Collapses or opens a host's group (its head row). */
    toggleHost: (key: string) =>
      setState("collapsed", collapsed().includes(key) ? collapsed().filter((item) => item !== key) : [...collapsed(), key]),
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
      if (session && !serverSync().session.get(id)) serverSync().session.remember(unwrap(session))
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
