// The search palette's data: the "/" menu's commands, the open session's files, the sessions of every repository (the
// tree's, plus the older and the archived ones the server keeps), artifacts and Settings.
import { createEffect, createMemo, createResource, createSignal, on, onCleanup } from "solid-js"
import { useCommand } from "@/context/command"
import { useGlobal } from "@/context/global"
import { useLayout } from "@/context/layout"
import { useServer } from "@/context/server"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref } from "@/utils/session-route"
import { getFilename } from "@vectordevai/core/util/path"
import { composerActions } from "../../commands/composer-actions"
import { slashCatalogue } from "../../commands/slash-catalogue"
import { slashRows } from "../../commands/slash-model"
import { artifacts, artifactsLoading } from "../../data/artifacts"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { settingsPages } from "../../registry/load.glob"
import { useSettingsAvailable } from "../../settings/nav"
import { settingsRows } from "../../settings/search-index"
import { rowState } from "../../sidebar/tree/model"
import { useTree } from "../../sidebar/tree/use-tree"
import {
  commandRows,
  fileRow,
  findArtifacts,
  findCommands,
  findSessions,
  findSettings,
  MOST_ROWS,
  RECENT_FILES,
  type PaletteRow,
  type SessionRow,
} from "./model"
import { sessionFiles } from "./session-files"

/** Sessions read per repository, the newest first; archived ones are among them. */
const MOST_SESSIONS = 500

export type Scope = "all" | "files"
export type PaletteGroup = { id: string; label: VxsKey; rows: PaletteRow[] }

export function usePalette(input: { query: () => string; scope: () => Scope }) {
  const ctx = useFrameContext()
  const command = useCommand()
  const global = useGlobal()
  const layout = useLayout()
  const server = useServer()
  const tree = useTree()
  const available = useSettingsAvailable()
  const text = () => input.query().trim()

  const commands = createMemo(() => {
    const options = command.options.filter((option) => !option.disabled)
    return commandRows(
      composerActions()?.rows() ??
        slashRows({ entries: slashCatalogue, options, engine: [], notes: {}, t: ctx.t }),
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
      if (!files || (!query && scope !== "files")) return void setFound(undefined)
      void (query ? files.search(query) : files.root())
        .catch(() => [])
        .then((paths) => turn === asked.last && setFound({ query, paths }))
    }),
  )
  const paths = createMemo(() => {
    const files = sessionFiles()
    if (!files) return []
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

  // Read once, when something is typed first. A repository that cannot be read leaves the others standing.
  const [stored] = createResource(
    () => (text() !== "" && input.scope() === "all") || undefined,
    async () => {
      const connection = server.current
      if (!connection) return { sessions: [], failed: false }
      const client = global.ensureServerCtx(connection).sdk.client
      const lists = await Promise.all(
        layout.projects.list().flatMap((project) =>
          [project.worktree, ...(project.sandboxes ?? [])].map((directory) =>
            client.session.list({ directory, roots: true, limit: MOST_SESSIONS }, { throwOnError: false }).then(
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
    },
  )

  const sessions = createMemo((): SessionRow[] => {
    const known = tree.hosts().flatMap((host) =>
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
    const older = (stored.latest?.sessions ?? []).map(
      (item): SessionRow => ({
        kind: "session",
        id: `session:${item.session.id}`,
        title: item.session.title || ctx.t("vxs.palette.untitled"),
        project: item.project,
        state: item.session.time.archived ? "archived" : (item.session.summary?.files ?? 0) > 0 ? "ready" : "done",
        updated: item.session.time.updated ?? item.session.time.created,
        cloud: false,
        href: legacySessionHref(item.session.directory, item.session.id),
      }),
    )
    // The tree knows what a session is doing now, so its row goes before the server's.
    return [...new Map([...older, ...known].map((row) => [row.id, row])).values()]
  })

  const groups = createMemo((): PaletteGroup[] => {
    const all = input.scope() === "all"
    return [
      {
        id: "commands",
        label: "vxs.palette.group.commands" as const,
        rows: all ? findCommands(commands(), text(), ctx.t("vxs.commands.group.computer")) : [],
      },
      { id: "files", label: "vxs.palette.group.files" as const, rows: paths().map(fileRow) },
      {
        id: "sessions",
        label: "vxs.palette.group.sessions" as const,
        rows: all ? findSessions(sessions(), text()) : [],
      },
      {
        id: "artifacts",
        label: "vxs.palette.group.artifacts" as const,
        rows: all ? findArtifacts(artifacts(), text()) : [],
      },
      {
        id: "settings",
        label: "vxs.palette.group.settings" as const,
        rows: all
          ? findSettings(
              // Until its page is built a row opens today's dialog, which has the same pages.
              settingsRows(settingsPages.list(), { shown: available, unbuilt: true }),
              settingsPages.list(),
              text(),
              ctx.t,
            )
          : [],
      },
    ].filter((group) => group.rows.length > 0)
  })

  return {
    groups,
    now: tree.now,
    /** Still asking, so "No results found" would be too early. */
    waiting: () =>
      (text() !== "" && input.scope() === "all" && (stored.loading || artifactsLoading())) ||
      (sessionFiles() !== undefined && (text() !== "" || input.scope() === "files") && found()?.query !== text()),
    failed: () => text() !== "" && input.scope() === "all" && stored.latest?.failed === true,
  }
}
