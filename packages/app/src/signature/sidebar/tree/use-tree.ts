// The sidebar tree's data (FRAME 3.5-3.8, 3.12): the selected server as a host with its repositories and their
// sessions, the pinned rows, the view options and the rail's tiles. One hook for the tree and for the rail. Row rules
// live in model.ts. The app's other servers come from server-hosts.ts; a host with no real feed in a web build (the
// Cloud computer's own sessions) comes from the dev sample only (data/sample.ts). It also says what the Live strip
// draws of the tree (`strip`: live.ts, hold.ts), so the strip and the tree read one answer and a session is drawn once.
import { useLocation } from "@solidjs/router"
import { base64Encode } from "@vectordevai/core/util/encode"
import { getFilename } from "@vectordevai/core/util/path"
import type { Session } from "@vectordevai/sdk/v2/client"
import { batch, createComputed, createEffect, createMemo, createSignal, on, onCleanup, untrack } from "solid-js"
import { createStore, unwrap } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout, type LocalProject } from "@/context/layout"
import { useNotification } from "@/context/notification"
import { usePermission } from "@/context/permission"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { readable } from "@/context/permission-policy"
import { usePlatform } from "@/context/platform"
import { isLoopbackServerUrl, ServerConnection, serverName, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { decode64 } from "@/utils/base64"
import { isInternalSession } from "@/utils/internal-sessions"
import { pathKey } from "@/utils/path-key"
import { formatServerError, isFolderGoneError } from "@/utils/server-errors"
import { sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import type { CloudHost } from "../../data/cloud-host"
import { askedSite } from "../../composer/asked-site"
import { projectFolders, useLiveItems } from "../../data/live-items"
import { liveMark } from "../../data/live-marks"
import { signatureSample } from "../../data/sample"
import { pinNames } from "../../frame/pinned-store"
import { sent } from "../../frame/sent"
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
  dropArchived,
  mergeFolder,
  mergeOlder,
  mergeUpdate,
  readRootSessions,
  type ReadPatch,
} from "./read-sessions"
import { launchOnly, shownTitle } from "../../data/session-title"
import { RETRY_MS } from "./catch-up"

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
  /** Its sessions were read and there is none, not even an archived one that is known. */
  none?: boolean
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
// The sessions that came out of the archive while this window looked, each with its server. They stay listed however old
// they are, also once the sidebar was closed and opened.
const [restored, setRestored] = createSignal<ReadonlyMap<string, string>>(new Map())

// The repositories of which that was said without anybody asking for it, each with its server: once per window.
const told = new Set<string>()
// The closed groups of the other hosts, kept the same way; this host's are in the layout's project list.
const [closed, setClosed] = createSignal<string[]>([])

const errorMessage = (error: unknown) => {
  if (!error || typeof error !== "object" || !("data" in error)) return
  const data = error.data
  if (!data || typeof data !== "object" || !("message" in data)) return
  return typeof data.message === "string" ? data.message : undefined
}

/**
 * `archived`: whether the caller lists rows now. While it does not (the rail), "Show archived" reads nothing for it.
 * `cloud`: the person's cloud computer, for the caller that draws the hosts.
 * `reads`: opening a session takes its mark away. For the one caller that stays: another one starts on a session that has
 * been open for long.
 */
export function useTree(options: { archived?: () => boolean; cloud?: CloudHost; reads?: boolean } = {}) {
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
  const [state, setState, stored] = useShellTree()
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
    const other = global.servers
      .list()
      .map(ServerConnection.key)
      .find((key) => key === routed && key !== home())
    return id && other ? onServer(other, id) : id
  })
  // Opening a session reads it. Only that does: one marked as unread while it is open stays so when it is left.
  const unmark = (id: string) => {
    if (state.unread.includes(id)) setState("unread", (list) => list.filter((item) => item !== id))
  }
  if (options.reads) {
    createEffect(
      on(
        () => stored() && selected(),
        (id) => id && unmark(id),
      ),
    )
    // Who sends something in it has read it too.
    createEffect(on(sent, () => unmark(selected() ?? ""), { defer: true }))
  }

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
  const servers = useServerHosts({
    open,
    expanded: (key) => !closed().includes(key),
    sort: () => view().sort,
    pinned: (key) => pinnedOn(key),
  })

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
    // Looking at a failure does not undo it: the row says so until a later turn went well (Chat 015).
    const last = sync.session.data.message[session.id]?.findLast((message) => message.role === "assistant")
    const ended = last?.role === "assistant" && last.error?.name !== "MessageAbortedError" ? last.error : undefined
    const failure = unseen.find((item) => item.type === "error")?.error ?? ended
    return {
      id: session.id,
      title: shownTitle(session.title, language.t("vxs.frame.newSession")),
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
          ? language.t("vxs.tree.row.wants", { command: readable(PermissionPolicy.asked(ask)[0]) })
          : askedSite(ask)
            ? language.t("vxs.tree.row.wants.site", { host: askedSite(ask)! })
            : language.t("vxs.tree.row.permission")
        : question
          ? language.t("vxs.tree.row.question")
          : undefined,
      failed: failure ? (errorMessage(failure) ?? language.t("vxs.tree.row.failed")) : undefined,
      // A failure shows as the row's status; the unread dot is for a turn that finished unseen.
      unread: unseen.some((item) => item.type !== "error") || state.unread.includes(session.id),
      marked: state.unread.includes(session.id),
      mark: liveMark(session.id),
      href: sessionHref(home(), session.id),
      directory: session.directory,
    }
  }

  // The app holds each repository's recent sessions. "Show N more" reads the rest of its root sessions here, and "Show
  // archived" the archived ones (read-sessions.ts).
  const [read, setRead] = createStore<Record<string, Session>>({})
  const readByFolder = createMemo(() => {
    const folders = new Map<string, Session[]>()
    Object.values(read).forEach((session) => {
      const key = pathKey(session.directory)
      const held = folders.get(key)
      if (held) return void held.push(session)
      folders.set(key, [session])
    })
    return folders
  })
  // The folders whose every session is read, and those that are being read for "Show N more" (path keys).
  const [complete, setComplete] = createSignal<string[]>([])
  const [opening, setOpening] = createSignal<string[]>([])
  // For each read on its way, the sessions an event spoke of since it began.
  const reading = new Set<Set<string>>()
  const patch = (value: ReadPatch) => setRead(value as Record<string, Session>)
  // Reads can pass each other: the number of the last one merged, by what it read.
  const merged = new Map<string, number>()
  let turns = 0
  let gone = false
  onCleanup(() => {
    gone = true
  })
  /** Reads one folder's root sessions; `merge` gets what changed meanwhile. Resolves to the error when it failed. */
  const readFolder = async (
    directory: string,
    archived: boolean,
    merge: (rows: Session[], changed: Set<string>) => void,
  ) => {
    if (untrack(() => serverSync().project.gone(directory))) return
    const sdk = serverSDK()
    const key = `${archived ? "all" : "active"}:${directory}`
    const turn = ++turns
    const changed = new Set<string>()
    reading.add(changed)
    const load = () => readRootSessions(sdk.client, directory, archived)
    const answer = await (
      archived ? serverSync().project.readRoots(directory, load) : load().then((rows) => ({ rows, changed }))
    ).catch((error: unknown) => ({ error }))
    reading.delete(changed)
    // The sidebar was closed and hears no events any more, or another server is selected: these are not its sessions.
    if (gone || sdk !== serverSDK()) return
    if ("error" in answer && isFolderGoneError(answer.error) && serverSync().project.lose(directory)) return
    if ("error" in answer) return answer
    if (turn < (merged.get(key) ?? 0)) return
    merged.set(key, turn)
    batch(() => merge(answer.rows, new Set([...changed, ...answer.changed])))
  }
  const restore = (session: Session) =>
    batch(() => {
      reading.forEach((changed) => changed.add(session.id))
      patch({ [session.id]: copySession(session) })
      setRestored((ids) => new Map([...ids, [session.id, home()]]))
    })

  const folders = () => layout.projects.list().flatMap(projectFolders)
  // The folders read since "Show archived" came on, and those whose read failed. A failed one is read once more after a
  // pause, and again when its repository is opened.
  const asked = new Set<string>()
  const missed = new Set<string>()
  let retry: ReturnType<typeof setTimeout> | undefined
  // "Show archived" was just pressed.
  let pressed = false
  // Goes up when "Show archived" goes off or the server changes: what was asked for before that no longer counts.
  let round = 0
  const forget = () => {
    round++
    asked.clear()
    missed.clear()
    clearTimeout(retry)
  }
  /** `by`: who wants to know. A person hears at once that it failed, else it is said when the second try failed too. */
  const readArchived = async (directories: string[], by: "person" | "app" | "retry") => {
    const mine = round
    directories.forEach((directory) => asked.add(directory))
    const errors = await Promise.all(
      directories.map((directory) =>
        readFolder(directory, true, (rows, changed) => patch(mergeFolder(read, directory, rows, changed))),
      ),
    )
    if (mine !== round) return
    const left = directories.filter((_, index) => errors[index])
    directories.forEach((directory) => missed.delete(directory))
    left.forEach((directory) => {
      asked.delete(directory)
      missed.add(directory)
    })
    // An extra worktree folder may be long gone, and the server does not say so. Only a listed repository is worth a word.
    const failed = layout.projects
      .list()
      .map((project) => project.worktree)
      .filter((directory) => left.includes(directory))
      .filter((directory) => by === "person" || (by === "retry" && !told.has(`${home()}\n${directory}`)))
    if (failed.length) {
      failed.forEach((directory) => told.add(`${home()}\n${directory}`))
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
  const fold = (key: string) => setUnfolded((list) => list.filter((item) => item !== key))
  /** `asked`: a person waits for it, so a failure is said. False when it failed: "Show N more" offers these again. */
  const readOlder = async (directory: string, asked: boolean) => {
    const key = pathKey(directory)
    const sync = serverSync()
    setOpening((list) => [...list, key])
    const failed = await readFolder(directory, false, (rows, changed) => {
      patch(mergeOlder(read, directory, rows, changed))
      setComplete((list) => [...new Set([...list, key])])
    })
    batch(() => {
      setOpening((list) => list.filter((item) => item !== key))
      if (failed && !complete().includes(key)) patch(dropActive(read, (item) => pathKey(item) === key))
    })
    // A folder whose first read failed has no recent sessions in the app either, nor what runs in it.
    if (!failed) void sync.project.watch(directory, { retry: true })
    if (failed && asked)
      showToast({
        variant: "error",
        title: language.t("toast.session.listFailed.title", { project: getFilename(directory) }),
        description: formatServerError(failed.error, language.t),
      })
    return !failed
  }
  /**
   * Reads the older sessions in the folders of a repository that `wanted` names. When not one of its folders is right,
   * it is folded again; when only some could not be read, "Show N more" stays for those.
   */
  const readRest = async (project: LocalProject, wanted: (directory: string) => boolean, asked: boolean) => {
    const done = await Promise.all(
      projectFolders(project).map((directory) => (wanted(directory) ? readOlder(directory, asked) : true)),
    )
    if (!done.some(Boolean)) fold(project.worktree)
  }

  const showsArchived = () => options.archived?.() !== false && !!view().archived
  const reconnected = () => {
    // Whatever happened while the connection was down is not told again. An unfolded repository keeps its rows until
    // they are read again; the others offer theirs under "Show N more". The archived ones are kept while they are shown.
    // A repository closed since is folded again when it comes back: it is not read here. Those of the other hosts are
    // in there too, and server-hosts.ts reads them from their own server.
    const list = layout.projects.list()
    const others = servers.hosts().flatMap((host) => host.groups.map((group) => group.key))
    const before = new Set([...complete(), ...opening()])
    const open = () => list.filter((project) => unfolded().includes(project.worktree))
    batch(() => {
      setUnfolded((keys) =>
        keys.filter((key) => list.some((project) => project.worktree === key) || others.includes(key)),
      )
      const kept = new Set(open().flatMap(projectFolders).map(pathKey))
      patch(dropActive(read, (directory) => !kept.has(pathKey(directory))))
      if (!showsArchived()) patch(dropArchived(read))
      setComplete([])
    })
    open().forEach((project) => void readRest(project, (directory) => before.has(pathKey(directory)), false))
    // What happened to a pinned one that is in no list.
    pinnedOlder()
      .filter((id) => serverSync().session.get(id))
      .forEach(
        (id) =>
          void serverSync()
            .session.resolve(id, { force: true })
            .catch(() => {}),
      )
    // With the switch off catch-up.ts reads them all the same; the two share one read.
    if (showsArchived()) void readArchived(folders(), "app")
  }
  createEffect(() => {
    createEffect(on(serverSync().reconnects, reconnected, { defer: true }))
  })

  createEffect(() => {
    const sdk = serverSDK()
    // What was read goes with the sidebar. The app's list has no old session, the session store has: it hears every event.
    const { session } = serverSync()
    untrack(restored).forEach((key, id) => {
      if (key !== untrack(home)) return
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
        setOpening([])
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
    if (!showsArchived()) return forget()
    // Which folders still need a read, or had one that failed and were opened since.
    const fresh = list.flatMap(projectFolders).filter((directory) => !asked.has(directory) && !missed.has(directory))
    const again = list
      .filter((project) => project.expanded && !before.includes(project.worktree))
      .flatMap(projectFolders)
      .filter((directory) => missed.has(directory) && !asked.has(directory))
    const person = pressed || again.length > 0
    pressed = false
    const next = [...fresh, ...again]
    if (next.length) untrack(() => void readArchived(next, person ? "person" : "app"))
  })

  // The app's list is not read again after the connection was down; the archived sessions are, so that copy is newer.
  const isActive = (session: Session) => !session.time.archived && !read[session.id]?.time.archived

  /** What "Show N more" can still read in a folder: the root sessions that nothing here holds, if they are counted. */
  const older = (directory: string) => {
    const key = pathKey(directory)
    if (complete().includes(key) || opening().includes(key)) return { count: 0, uncounted: false }
    const sync = serverSync()
    const [store] = sync.child(directory, { bootstrap: false })
    const held = [...(store.session ?? []), ...live.unlisted(), ...(readByFolder().get(key) ?? [])]
      .filter((session) => !session.parentID && isActive(session) && pathKey(session.directory) === key)
      .map((session) => session.id)
    return {
      count: Math.max(0, store.sessionCount - new Set(held).size),
      uncounted: sync.project.uncounted(directory),
    }
  }

  /** Not while it is on screen: then its row says where the person is. */
  const hidden = (session: Session) => launchOnly(session) && !location.pathname.endsWith(`/session/${session.id}`)

  const projects = createMemo((): TreeGroup[] => {
    const sync = serverSync()
    return layout.projects.list().map((project): TreeGroup => {
      const [root] = sync.child(project.worktree, { bootstrap: false })
      const directories = projectFolders(project)
      // The engine may write a folder's path another way than the repository list does: a last slash, Windows' "\\".
      const keys = new Set(directories.map(pathKey))
      const sessions = directories.flatMap((directory) => {
        const [store] = sync.child(directory, { bootstrap: false })
        return (store.session ?? [])
          .filter((session) => !isInternalSession(session) && isActive(session) && !hidden(session))
          .map((session) => entry(session, directory))
      })
      const held = new Set(sessions.map((item) => item.id))
      const atWork = live.unlisted().filter((session) => keys.has(pathKey(session.directory)) && !held.has(session.id))
      atWork.forEach((session) => held.add(session.id))
      // What the app holds wins: it follows every event.
      const own = [
        ...atWork,
        ...[...keys]
          .flatMap((key) => readByFolder().get(key) ?? [])
          .filter(
            (session) => !held.has(session.id) && !hidden(session) && (!session.time.archived || view().archived),
          ),
      ]
      const rest = directories.map(older)
      return {
        key: project.worktree,
        name: project.name || getFilename(project.worktree),
        branch: root.vcs?.branch && root.vcs.branch !== root.vcs.default_branch ? root.vcs.branch : undefined,
        project,
        expanded: project.expanded,
        sessions: [...sessions, ...own.map((session) => entry(session, session.directory))],
        beyond: rest.reduce((total, folder) => total + folder.count, 0),
        uncounted: rest.some((folder) => folder.uncounted),
        none:
          !held.size &&
          directories.every(sync.project.listed) &&
          ![...keys].some((key) => readByFolder().get(key)?.length),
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
          count(groups, "running") +
          live.items().filter((item) => item.kind === "scope" && item.state === "running").length,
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
  const lists = createMemo(() => {
    const atWork = new Set(live.unlisted().map((session) => session.id))
    return hosts().flatMap((host) => {
      const groups = host.groups.map((group) => group.sessions.filter((item) => !item.archived || atWork.has(item.id)))
      return view().group === "project" ? groups : [groups.flat()]
    })
  })
  const wanted = createMemo(() => drawLive(live.show() ? live.summary() : { shown: [], more: 0 }, lists(), input()))
  const [drawn, setDrawn] = createSignal<LiveDrawn>(untrack(wanted))
  const rowInput = () => ({ ...input(), second: drawn().second })
  const hold = createHold({ first: untrack(drawn), same: sameDrawn, draw: setDrawn })
  createComputed(() => hold.want(wanted()))
  onCleanup(hold.dispose)
  const liveRow = createMemo(() => (stripOpen() ? liveRows(drawn(), live.items(), lists(), rowInput()) : []))
  const inLive = createMemo(() => liveIDs(liveRow()))

  const everySession = createMemo(() => projects().flatMap((group) => group.sessions))
  const byID = createMemo(() => new Map(everySession().map((item) => [item.id, item])))
  // A helper can be listed before the session above it was ever read, as after a reload when that one is archived.
  createEffect(() =>
    serverSync().lookUp(
      everySession().flatMap((item) => (item.parentID && !byID().has(item.parentID) ? [item.parentID] : [])),
    ),
  )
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
  // A pin of another server stands among this one's, in the order they were pinned in.
  const everyPin = createMemo(() =>
    pinnedSessions(pinned.keys(), [
      { key: home(), names: pinNames(home(), true) },
      ...servers.keys().map((key) => ({ key, names: pinNames(key, false) })),
    ]),
  )
  const pinnedOn = (key: string) => everyPin().flatMap((pin) => (pin.server.key === key ? [pin.session] : []))
  const pinnedIDs = createMemo(() => pinnedOn(home()))
  // The app holds each repository's recent sessions only; a pinned one from before that is read on its own. The
  // server's session store keeps it, so what happens to it later reaches its row; a reconnect reads it again.
  const pinnedOlder = createMemo(
    () => pinnedIDs().filter((id) => !everySession().some((item) => item.id === id)),
    undefined,
    // The sessions are new objects with every event. One the server no longer has must not be asked for each time.
    { equals: (a, b) => a.join() === b.join() },
  )
  createEffect(() => {
    const sync = serverSync()
    sync.lookUp(pinnedOlder().filter((id) => !sync.session.get(id)))
  })
  const pins = createMemo(() =>
    everyPin().flatMap((pin) => {
      const id = pin.session
      const here = pin.server.key === home()
      const elsewhere = here ? undefined : servers.session(pin.server.key, id)
      const alone = here ? (read[id] ?? serverSync().session.get(id)) : undefined
      const session = here ? (byID().get(id) ?? (alone ? entry(alone, alone.directory) : undefined)) : elsewhere?.row
      if (!session || session.archived || inLive().has(session.id)) return []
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
          label: [session.title, word(value), ...(elsewhere ? [elsewhere.host] : [])].join(", "),
          tip: [session.title, word(value), meta, ...(elsewhere ? [elsewhere.host] : [])].join(" · "),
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
      /** Whether it is there: it goes with the last item, but not from under the pointer. */
      shown: () => drawn().rows.length > 0,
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
    list: (group: TreeGroup, order?: "keys") => {
      const list = listRows(group.sessions, {
        ...rowInput(),
        live: inLive(),
        archived: view().archived,
        restored: restored(),
        // Previous and next session go on from its place among the others.
        pinned: order ? undefined : new Set(pins().map((pin) => pin.id)),
        all: unfolded().includes(group.key),
      })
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
    serverKey: home,
    connection: () => server.current,
    toggle: (group: TreeGroup) => {
      if (!group.project)
        return setClosed((list) => (group.expanded ? [...list, group.key] : list.filter((key) => key !== group.key)))
      if (group.expanded) return layout.projects.collapse(group.key)
      layout.projects.expand(group.key)
    },
    /**
     * "Show N more": lists every row the app holds, and reads the older sessions of each folder that has them. When that
     * fails, which a toast says, nothing changes, so it can be pressed again. One folder of several that cannot be read
     * folds no other one's rows: the line stays for it.
     */
    unfold: async (group: TreeGroup) => {
      const { project } = group
      const wanted = (directory: string) => older(directory).count > 0 || older(directory).uncounted
      const done = batch(() => {
        setUnfolded((list) => [...new Set([...list, group.key])])
        return project ? readRest(project, wanted, true) : servers.unfold(group)
      })
      // Folded again when that server did not answer, so "Show N more" is there to press once more.
      if ((await done) === false) fold(group.key)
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
    isUnread: (id: string) => marks().unseenCount(id) > 0 || state.unread.includes(id),
    markUnread: (id: string) => setState("unread", (list) => (list.includes(id) ? list : [...list, id])),
    markRead: (id: string) => {
      if (marks().unseenCount(id) > 0) marks().markViewed(id)
      unmark(id)
    },
    /** The sessions of the server whose menu it was picked in. */
    markAllRead: (host: string) => {
      if (host !== home()) return servers.markRead(host)
      everySession()
        .filter((item) => marks().unseenCount(item.id) > 0)
        .forEach((item) => marks().markViewed(item.id))
      // The list holds the marks of every server.
      const own = new Set([...byID().keys(), ...pinnedIDs()])
      setState("unread", (list) => list.filter((id) => !own.has(id)))
    },
  }
}

export type Tree = ReturnType<typeof useTree>
