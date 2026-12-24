// A repository row's hover actions and its menu (FRAME 3.7, 3.10; More 246-249 and 396-403): New session, then "More"
// with New session, New workspace (the agent launcher), Edit repository, Trust this repository (only while Vector ignores
// the repository's own settings), Clear notifications and Close repository. The actions are the ones Home's repository cards run (pages/home.tsx).
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, createResource, createRoot, createSignal, Show } from "solid-js"
import { useProjectTrustDialog } from "@/components/project-trust-prompt"
import { useGlobal } from "@/context/global"
import { useLayout, type LocalProject } from "@/context/layout"
import { useNotification } from "@/context/notification"
import { useProjectTrust } from "@/context/project-trust"
import { projectTrustPrompt, projectTrustQuestion, projectTrustStatus } from "@/context/project-trust-policy"
import { ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { useFrameContext } from "../../frame/frame-context"
import { DotsGlyph, PlusGlyph } from "../tree/glyphs"
import { EditRepositoryDialog } from "./edit-project"

export function ProjectActions(props: {
  project: LocalProject
  name: string
  anchor: () => HTMLElement | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const ctx = useFrameContext()
  const location = useLocation()
  const layout = useLayout()
  const server = useServer()
  const global = useGlobal()
  const tabs = useTabs()
  const notification = useNotification()
  const trust = useProjectTrust()
  const askTrust = useProjectTrustDialog()
  const [editing, setEditing] = createSignal(false)
  const [more, setMore] = createSignal<HTMLElement>()

  const newSession = () => {
    const conn = server.current
    if (!conn) return
    const projects = global.ensureServerCtx(conn).projects
    projects.open(props.project.worktree)
    projects.touch(props.project.worktree)
    return tabs.newDraft({ server: ServerConnection.key(conn), directory: props.project.worktree })
  }

  // It gives the focus back to what has it as it opens. That is the button from here on: the menu is gone by then, and a
  // new draft's message box or a row of the list, drawn again just now, may have taken it. A turn later, because the
  // layout closes an open launcher while the page changes.
  const launcher = () =>
    setTimeout(() => {
      more()?.focus({ preventScroll: true })
      ctx.bridge.open.launcher()
    })

  // The launcher works in the repository of the open session or draft. From another repository's row a draft is opened
  // there first, and the launcher waits for that draft, so an agent never starts in the wrong repository; going anywhere
  // else ends the wait. The row takes these actions away when the pointer leaves it, so the wait has a root of its own.
  const newWorkspace = () => {
    const wanted = props.project.worktree
    if (ctx.bridge.repository() === wanted && ctx.bridge.sessionDirectory() === wanted) return launcher()
    const from = location.pathname + location.search
    const draftID = newSession()
    if (!draftID) return
    createRoot((dispose) =>
      createEffect(() => {
        const at = location.pathname + location.search
        if (at === from) return
        dispose()
        if (new URLSearchParams(location.search).get("draftId") !== draftID) return
        launcher()
      }),
    )
  }

  // The repository's own server, whichever one the address names.
  const marks = () => {
    const conn = server.current
    return conn && notification.ensureServerState(ServerConnection.key(conn)).project
  }
  const unseen = () =>
    [props.project.worktree, ...(props.project.sandboxes ?? [])].filter(
      (directory) => (marks()?.unseenCount(directory) ?? 0) > 0,
    )

  // The trust status is read when the menu opens, so a closed menu costs nothing.
  const target = createMemo(() => {
    const conn = server.current
    if (!conn) return
    const sdk = global.ensureServerCtx(conn).sdk
    return { client: sdk.createClient({ directory: props.project.worktree }), scope: sdk.scope }
  })
  const [status] = createResource(
    () => {
      const current = target()
      return props.open && current ? { ...current, version: trust.version() } : undefined
    },
    (input) =>
      input.client.config.trust
        .get()
        .then((result) => projectTrustStatus(result.data))
        .catch(() => undefined),
  )

  return (
    <>
      <button
        type="button"
        data-component="vxs-tree-action"
        aria-label={ctx.t("vxs.tree.project.new", { name: props.name })}
        title={ctx.t("vxs.tree.project.new", { name: props.name })}
        onClick={newSession}
      >
        <PlusGlyph />
      </button>
      <VxsMenu
        placement="right-start"
        gutter={-4}
        shift={0}
        flip={false}
        getAnchorRect={() => props.anchor()?.getBoundingClientRect()}
        open={props.open}
        onOpenChange={props.onOpenChange}
      >
        <VxsMenuTrigger
          ref={setMore}
          data-component="vxs-tree-action"
          aria-label={ctx.t("vxs.tree.moreFor", { name: props.name })}
          title={ctx.t("vxs.tree.more")}
        >
          <DotsGlyph />
        </VxsMenuTrigger>
        <VxsMenuContent
          width={240}
          label={ctx.t("vxs.tree.project.options", { name: props.name })}
          data-vxs-sidebar-menu="project"
        >
          <VxsMenuItem onSelect={newSession}>{ctx.t("vxs.tree.project.session")}</VxsMenuItem>
          <VxsMenuItem aria-haspopup="dialog" onSelect={newWorkspace}>
            {ctx.t("vxs.tree.add.workspace")}
          </VxsMenuItem>
          <VxsMenuItem aria-haspopup="dialog" onSelect={() => setEditing(true)}>
            {ctx.t("vxs.tree.project.edit")}
          </VxsMenuItem>
          <Show when={projectTrustPrompt(status(), undefined) ? status() : undefined}>
            {(current) => (
              <VxsMenuItem
                aria-haspopup="dialog"
                onSelect={() => {
                  const where = target()
                  if (!where) return
                  askTrust({
                    ...where,
                    workspace: current().workspace,
                    // Opened by hand, so it asks the first-time question unless the repository was trusted before.
                    prompt: projectTrustQuestion(current(), trust.answer(where.scope, current().workspace)),
                  })
                }}
              >
                {ctx.t("vxs.tree.project.trust")}
              </VxsMenuItem>
            )}
          </Show>
          <VxsMenuItem
            disabled={!unseen().length}
            onSelect={() => unseen().forEach((directory) => marks()?.markViewed(directory))}
          >
            {ctx.t("vxs.tree.project.clear")}
          </VxsMenuItem>
          <VxsMenuSeparator />
          <VxsMenuItem
            title={ctx.t("vxs.tree.project.closeTitle")}
            onSelect={() => layout.projects.close(props.project.worktree)}
          >
            {ctx.t("vxs.tree.project.close")}
          </VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
      <EditRepositoryDialog project={props.project} open={editing()} onOpenChange={setEditing} restore={more} />
    </>
  )
}
