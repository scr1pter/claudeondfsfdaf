// The search palette's data: the "/" menu's commands, the open session's files, the sessions of every repository (the
// tree's, plus the older and the archived ones the server keeps), artifacts and Settings.
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { useCommand } from "@/context/command"
import { useGlobal } from "@/context/global"
import { useLayout } from "@/context/layout"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { isInternalSession } from "@/utils/internal-sessions"
import { getFilename } from "@vectordevai/core/util/path"
import { composerActions } from "../../commands/composer-actions"
import { slashCatalogue } from "../../commands/slash-catalogue"
import { slashRows } from "../../commands/slash-model"
import { artifacts, artifactsLoading } from "../../data/artifacts"
import { useSessionHref } from "../../data/session-href"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { shownSettingsPages, shownSettingsRows } from "../../settings/rows"
import { rowState } from "../../sidebar/tree/model"
import type { useTree } from "../../sidebar/tree/use-tree"
import {
  commandRows,
  fileRow,
  findArtifacts,
  findCommands,
  findSessions,
  findSettings,
  keepRows,
  MOST_ROWS,
  RECENT_FILES,
  type PaletteRow,
  type SessionRow,
} from "./model"
import { launchOnly, shownTitle } from "../../data/session-title"
import { sessionFiles } from "./session-files"

/** Sessions read per repository, the newest first; archived ones are among them. */
const MOST_SESSIONS = 500
/** A repository that has not answered by then counts as one that cannot be read. */
const PATIENCE = 20_000

export type Scope = "all" | "files" | "live"
export type PaletteGroup = { id: string; label: VxsKey; rows: () => PaletteRow[] }

export function usePalette(input: {
  query: () => string
  scope: () => Scope
  /** Something has been typed since it opened. */
  typed: () => boolean
  tree: () => ReturnType<typeof useTree> | undefined
}) {
  const ctx = useFrameContext()
  const command = useCommand()
  const global = useGlobal()
  const layout = useLayout()
  const server = useServer()
  const serverSync = useServerSync()
  const sessionHref = useSessionHref()
  const text = () => input.query().trim()

  const commands = createMemo(() => {
    const options = command.options.filter((option) => !option.disabled)
    return commandRows(
      composerActions()?.rows() ?? slashRows({ entries: slashCatalogue, options, engine: [], notes: {}, t: ctx.t }),
      options.filter((option) => !option.hidden),
    )
  })

  // Answers may come back out of order: only the newest question's is taken.
  const [found, setFound] = createSignal<{ query: string; paths: readonly string[] }>()
  const asked = { last: 0 }
  onCleanup(() => (asked.last = -1))
  createEffect(
    on([text, sessionFiles, input.scope], ([query, files, scope]) => {
      const turn = ++asked.last
      if (!files || scope === "live" || (!query && scope !== "files")) return void setFound(undefined)
      void (query ? files.search(query) : files.root())
        .catch(() => [])
        .then((paths) => turn === asked.last && setFound({ query, paths }))
    }),
  )
  const paths = createMemo(() => {
    const files = sessionFiles()
    if (!files || input.scope() === "live") return []
    const answer = found()
    if (!text())
      return [
        ...new Set([
          ...files.recent().slice(0, RECENT_FILES),
          ...(input.scope() === "files" && answer?.query === "" ? answer.paths : []),
        ]),
      ].slice(0, MOST_ROWS)
    // Until the new answer is there, what still fits of the last one stays, so the list does not blink.
    return (answer?.paths ?? [])
      .filter((path) => answer?.query === text() || path.toLowerCase().includes(text().toLowerCase()))
      .slice(0, MOST_ROWS)
  })

  // Read once, from the first word on. A repository that cannot be read, or takes too long, leaves the others standing.
  // A signal and not a resource: a pending resource would hold back every effect here, the file search included.
  const [stored, setStored] = createSignal<Awaited<ReturnType<typeof readSessions>>>()
  const readSessions = async () => {
    const connection = server.current
    if (!connection) return { sessions: [], failed: false }
    const client = global.ensureServerCtx(connection).sdk.client
    const lists = await Promise.all(
      layout.projects.list().flatMap((project) =>
        [...new Set([project.worktree, ...(project.sandboxes ?? [])])].map((directory) =>
          client.session
            .list(
              { directory, roots: true, limit: MOST_SESSIONS },
              { throwOnError: false, signal: AbortSignal.timeout(PATIENCE) },
            )
            .then(
              (result) => ({ project, sessions: result.data }),
              () => ({ project, sessions: undefined }),
            ),
        ),
      ),
    )
    return {
      failed: lists.some((list) => !list.sessions),
      sessions: lists.flatMap((list) =>
        (list.sessions ?? [])
          .filter((session) => session?.id && !session.parentID && !isInternalSession(session))
          .map((session) => ({ session, project: list.project.name || getFilename(list.project.worktree) })),
      ),
    }
  }
  createEffect(
    on(input.typed, (typed) => {
      if (typed) void readSessions().then(setStored)
    }),
  )

  const sessions = createMemo((): SessionRow[] => {
    const known = (input.tree()?.hosts() ?? []).flatMap((host) =>
      host.groups.flatMap((group) =>
        group.sessions
          .filter((session) => !session.parentID)
          .map(
            (session): SessionRow => ({
              kind: "session",
              id: `session:${session.id}`,
              title: session.title || ctx.t("vxs.palette.untitled"),
              project: group.label ? host.name : group.name,
              state: rowState(session),
              updated: session.updated,
              cloud: host.kind === "cloud",
              href: session.href,
            }),
          ),
      ),
    )
    const older = (stored()?.sessions ?? [])
      .filter((item) => !launchOnly(item.session))
      .map(
        (item): SessionRow => ({
          kind: "session",
          id: `session:${item.session.id}`,
          title: shownTitle(item.session.title, ctx.t("vxs.palette.untitled")) || ctx.t("vxs.palette.untitled"),
          project: item.project,
          state: item.session.time.archived ? "archived" : (item.session.summary?.files ?? 0) > 0 ? "ready" : "done",
          updated: item.session.time.updated ?? item.session.time.created,
          cloud: false,
          href: sessionHref(item.session.id),
        }),
      )
    // The tree knows what a session is doing now, so its row goes before the server's.
    return [...new Map([...older, ...known].map((row) => [row.id, row])).values()]
  })

  // Every item of the Live strip, in its order and with the state it has there. While they are shown each keeps its
  // place: one that ended stays with its present state and a new one goes last, so Enter opens what was selected.
  const live = createMemo((before: SessionRow[]) => {
    if (input.scope() !== "live") return []
    const known = new Map(sessions().map((row) => [row.id, row]))
    const items = (input.tree()?.live.items() ?? []).map((item): SessionRow => {
      const row = known.get(`session:${item.session}`)
      return {
        kind: "session",
        id: `session:${item.key}`,
        title: item.title || ctx.t("vxs.palette.untitled"),
        project: row?.project ?? "",
        state: item.state,
        updated: item.updated,
        cloud: row?.cloud || item.kind === "cloud",
        href: row?.href ?? item.href,
        open: item.open,
      }
    })
    const now = new Map(items.map((row) => [row.id, row]))
    const shown = new Set(before.map((row) => row.id))
    // The tree has an ended session, unless it is old, archived or deleted. A deleted one cannot be opened.
    const ended = (row: SessionRow): SessionRow => {
      const info = serverSync().session.get(row.id.slice("session:".length))
      return { ...row, state: info?.time.archived ? "archived" : "done", href: info && row.href, open: undefined }
    }
    return [
      ...before.map((row) => now.get(row.id) ?? known.get(row.id) ?? ended(row)),
      ...items.filter((row) => !shown.has(row.id)),
    ]
  }, [])

  // Each group's rows on their own, and a row that did not change stays the same object, so a session that moves on
  // while the pointer is down does not take the row away.
  const all = () => input.scope() === "all"
  const list: PaletteGroup[] = [
    {
      id: "live",
      label: "vxs.sidebar.live",
      rows: () =>
        input.scope() === "live"
          ? live().filter((row) => `${row.title}\n${row.project}`.toLowerCase().includes(text().toLowerCase()))
          : [],
    },
    {
      id: "commands",
      label: "vxs.palette.group.commands",
      rows: () => (all() ? findCommands(commands(), text(), ctx.t("vxs.commands.group.computer")) : []),
    },
    { id: "files", label: "vxs.palette.group.files", rows: () => paths().map(fileRow) },
    {
      id: "sessions",
      label: "vxs.palette.group.sessions",
      rows: () => (all() ? findSessions(sessions(), text()) : []),
    },
    {
      id: "artifacts",
      label: "vxs.palette.group.artifacts",
      rows: () => (all() ? findArtifacts(artifacts(), text()) : []),
    },
    {
      id: "settings",
      label: "vxs.palette.group.settings",
      rows: () => (all() ? findSettings(shownSettingsRows(ctx), shownSettingsPages(ctx), text(), ctx.t) : []),
    },
  ]
  const kept = list.map((group) => ({
    ...group,
    rows: createMemo((before: PaletteRow[]) => keepRows(before, group.rows()), []),
  }))
  const groups = createMemo(() => kept.filter((group) => group.rows().length > 0))

  return {
    groups,
    now: () => input.tree()?.now() ?? Date.now(),
    /** Still asking, so "No results found" would be too early. */
    waiting: () =>
      (text() !== "" && input.scope() === "all" && (!stored() || artifactsLoading())) ||
      (input.scope() === "live" && !input.tree()) ||
      (input.scope() !== "live" &&
        sessionFiles() !== undefined &&
        (text() !== "" || input.scope() === "files") &&
        found()?.query !== text()),
    failed: () => text() !== "" && input.scope() === "all" && stored()?.failed === true,
  }
}
