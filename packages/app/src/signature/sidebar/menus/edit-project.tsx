// Edit repository (FRAME 3.10; More 904-926): the repository's name and its workspace startup script. The Icon and
// Color fields of today's dialog (components/dialog-edit-project.tsx) are not part of the Signature shell; what the
// repository already has for them is kept as it is. Saved the way that dialog saves.
import { useMutation } from "@tanstack/solid-query"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createEffect, createSignal, on, onCleanup } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import type { LocalProject } from "@/context/layout"
import { useServer } from "@/context/server"
import { showToast } from "@/utils/toast"

export function EditRepositoryDialog(props: {
  project: LocalProject
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Takes the focus once the dialog has left the page; the menu row that opened it is gone by then. */
  restore: () => HTMLElement | undefined
}) {
  const language = useLanguage()
  const global = useGlobal()
  const server = useServer()
  const folder = () => getFilename(props.project.worktree)
  const [name, setName] = createSignal("")
  const [startup, setStartup] = createSignal("")
  const kept = () => ({ name: props.project.name || folder(), startup: props.project.commands?.start ?? "" })
  const changed = () => name() !== kept().name || startup() !== kept().startup
  let openings = 0
  // Each opening starts from what the repository has now.
  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!open) return
        openings += 1
        setName(kept().name)
        setStartup(kept().startup)
      },
    ),
  )

  const save = useMutation(() => ({
    mutationFn: async () => {
      const opening = openings
      const conn = server.current
      if (!conn) return
      const ctx = global.ensureServerCtx(conn)
      const next = name().trim() === folder() ? "" : name().trim()
      const start = startup().trim()
      if (props.project.id && props.project.id !== "global")
        await ctx.sdk.client.project.update({
          projectID: props.project.id,
          directory: props.project.worktree,
          name: next,
          icon: { color: props.project.icon?.color ?? "", override: props.project.icon?.override ?? "" },
          commands: { start },
        })
      // The sidebar reads this per-repository record; it is kept in step while the server's event catches up.
      ctx.sync.project.meta(props.project.worktree, {
        name: next,
        icon: { color: props.project.icon?.color, override: props.project.icon?.override },
        commands: { start: start || undefined },
      })
      // Cancelled and opened again meanwhile, the dialog holds new words.
      if (opening === openings) props.onOpenChange(false)
      showToast({ variant: "success", title: language.t("vxs.tree.edit.saved") })
    },
    onError: (error) =>
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))

  return (
    <VxsDialog
      width={480}
      class="vxs-sidebar-dialog"
      open={props.open}
      onOpenChange={props.onOpenChange}
      held={changed()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!save.isPending) save.mutate()
        }}
      >
        <FocusAfter target={props.restore} />
        <VxsDialogHeader
          title={language.t("vxs.tree.edit.title")}
          closeLabel={language.t("vxs.tree.edit.close")}
          closeTitle={language.t("vxs.tree.edit.closeTitle")}
        />
        <VxsDialogBody>
          <div>
            <label for="vxs-edit-repository-name">{language.t("vxs.tree.edit.name")}</label>
            <input
              id="vxs-edit-repository-name"
              type="text"
              data-vxs-focus
              placeholder={folder()}
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </div>
          <div>
            <label for="vxs-edit-repository-startup">{language.t("vxs.tree.edit.startup")}</label>
            {/* A script can have more than one line, which an input would run together. */}
            <textarea
              id="vxs-edit-repository-startup"
              rows={Math.min(startup().split("\n").length, 8)}
              data-mono
              spellcheck={false}
              placeholder={language.t("vxs.tree.edit.startupPlaceholder")}
              value={startup()}
              onInput={(event) => setStartup(event.currentTarget.value)}
            />
            <p data-slot="help">{language.t("vxs.tree.edit.startupHelp")}</p>
          </div>
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="ghost" type="button" onClick={() => props.onOpenChange(false)}>
            {language.t("vxs.tree.edit.cancel")}
          </VxsButton>
          <VxsButton kind="primary" type="submit" disabled={save.isPending}>
            {language.t("vxs.tree.edit.save")}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </VxsDialog>
  )
}

// Rendered inside the dialog, so its cleanup runs as the dialog leaves the page. The dialog would hand the focus back
// to what had it before, the menu row that is gone, and the focus would be lost; the target takes it instead, unless
// the person has gone on to something else.
function FocusAfter(props: { target: () => HTMLElement | undefined }) {
  onCleanup(() =>
    setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) props.target()?.focus()
    }),
  )
  return null
}
