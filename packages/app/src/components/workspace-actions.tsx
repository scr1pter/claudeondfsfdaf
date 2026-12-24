import { createSignal, onMount, Show, type JSX } from "solid-js"
import { produce } from "solid-js/store"
import type { Session } from "@vectordevai/sdk/v2/client"
import { getFilename } from "@vectordevai/core/util/path"
import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { toaster } from "@vectordevai/ui/toast"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { clearWorkspaceTerminals } from "@/context/terminal"
import { errorMessage } from "@/pages/layout/helpers"
import { useSignature } from "@/signature/flag"
import { WorkspaceDialog } from "@/signature/screens/session-dialogs/workspace"
import { showToast } from "@/utils/toast"

// Delete and Reset of a workspace (a git worktree of a project), with the dialogs that ask first: the new-session page's
// "Run session in" menu, the branch menu of the new design and the legacy sidebar offer both.

export function useWorkspaceActions() {
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const platform = usePlatform()
  const language = useLanguage()

  /** Deletes the workspace at `directory` and takes it off the project at `root`. Whether it is gone. */
  const remove = async (root: string, directory: string) => {
    const removed = await serverSync()
      .project.removeWorkspace(root, directory)
      .catch((err) => {
        showToast({
          title: language.t("workspace.delete.failed.title"),
          description: errorMessage(err, language.t("common.requestFailed")),
        })
        return false
      })
    if (!removed) return false
    serverSync().set(
      "project",
      produce((draft) => {
        const project = draft.find((item) => item.worktree === root)
        if (!project) return
        project.sandboxes = (project.sandboxes ?? []).filter((sandbox) => sandbox !== directory)
      }),
    )
    return true
  }

  /** Puts the workspace at `directory` back on the default branch and archives its sessions. */
  const reset = async (root: string, directory: string, onNewSession?: () => void) => {
    const progress = showToast({
      persistent: true,
      title: language.t("workspace.resetting.title"),
      description: language.t("workspace.resetting.description"),
    })
    const sessions: Session[] = await serverSDK()
      .client.session.list({ directory })
      .then((x) => x.data ?? [])
      .catch(() => [])

    clearWorkspaceTerminals(
      directory,
      sessions.map((s) => s.id),
      platform,
      serverSDK().scope,
    )
    await serverSDK()
      .client.instance.dispose({ directory })
      .catch(() => undefined)

    const result = await serverSDK()
      .client.worktree.reset({ directory: root, worktreeResetInput: { directory } })
      .then((x) => x.data)
      .catch((err) => {
        showToast({
          title: language.t("workspace.reset.failed.title"),
          description: errorMessage(err, language.t("common.requestFailed")),
        })
        return false
      })
    if (!result) {
      toaster.dismiss(progress)
      return
    }

    const archivedAt = Date.now()
    await Promise.all(
      sessions
        .filter((session) => session.time.archived === undefined)
        .map((session) =>
          serverSDK()
            .client.session.update({
              sessionID: session.id,
              directory: session.directory,
              time: { archived: archivedAt },
            })
            .catch(() => undefined),
        ),
    )
    toaster.dismiss(progress)
    showToast({
      title: language.t("workspace.reset.success.title"),
      description: language.t("workspace.reset.success.description"),
      actions: [
        ...(onNewSession ? [{ label: language.t("command.session.new"), onClick: onNewSession }] : []),
        { label: language.t("common.dismiss"), onClick: "dismiss" as const },
      ],
    })
  }

  return { remove, reset }
}

/** The workspace's name, and whether it holds changes the action would lose. */
function useWorkspaceStatus(directory: string) {
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const [status, setStatus] = createSignal<"checking" | "error" | "clean" | "dirty">("checking")
  onMount(() => {
    serverSDK()
      .client.vcs.status({ directory })
      .then((x) => setStatus(x.data?.length ? "dirty" : "clean"))
      .catch(() => setStatus("error"))
  })
  return {
    name: getFilename(directory),
    checking: () => status() === "checking",
    description: () => language.t(`workspace.status.${status()}`),
  }
}

export function DialogDeleteWorkspace(props: { directory: string; onDelete: () => void }) {
  const language = useLanguage()
  const workspace = useWorkspaceStatus(props.directory)

  return (
    <WorkspaceQuestion
      title={language.t("workspace.delete.title")}
      question={language.t("workspace.delete.confirm", { name: workspace.name })}
      note={workspace.description()}
      confirm={language.t("workspace.delete.button")}
      checking={workspace.checking()}
      onConfirm={props.onDelete}
    />
  )
}

export function DialogResetWorkspace(props: { directory: string; onReset: () => void }) {
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const workspace = useWorkspaceStatus(props.directory)
  const [sessions, setSessions] = createSignal(0)

  onMount(() => {
    void serverSDK()
      .client.session.list({ directory: props.directory })
      .then((x) => (x.data ?? []).filter((session) => session.time.archived === undefined).length)
      .catch(() => 0)
      .then(setSessions)
  })

  const archived = () => {
    if (sessions() === 0) return language.t("workspace.reset.archived.none")
    if (sessions() === 1) return language.t("workspace.reset.archived.one")
    return language.t("workspace.reset.archived.many", { count: sessions() })
  }

  return (
    <WorkspaceQuestion
      title={language.t("workspace.reset.title")}
      question={language.t("workspace.reset.confirm", { name: workspace.name })}
      note={
        <>
          {workspace.description()} {archived()} {language.t("workspace.reset.note")}
        </>
      }
      confirm={language.t("workspace.reset.button")}
      checking={workspace.checking()}
      onConfirm={props.onReset}
    />
  )
}

export type WorkspaceQuestionProps = {
  title: string
  question: string
  /** What the action would lose. */
  note: JSX.Element
  confirm: string
  /** The changes are still being read, so nothing can be confirmed yet. */
  checking: boolean
  onConfirm: () => void
}

function WorkspaceQuestion(props: WorkspaceQuestionProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const signature = useSignature()

  return (
    <Show
      when={signature()}
      fallback={
        <Dialog title={props.title} fit>
          <div class="flex flex-col gap-4 pl-6 pr-2.5 pb-3">
            <div class="flex flex-col gap-1">
              <span class="text-14-regular text-text-strong">{props.question}</span>
              <span class="text-12-regular text-text-weak">{props.note}</span>
            </div>
            <div class="flex justify-end gap-2">
              <Button variant="ghost" size="large" onClick={() => dialog.close()}>
                {language.t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                size="large"
                disabled={props.checking}
                onClick={() => {
                  dialog.close()
                  props.onConfirm()
                }}
              >
                {props.confirm}
              </Button>
            </div>
          </div>
        </Dialog>
      }
    >
      <WorkspaceDialog {...props} />
    </Show>
  )
}
