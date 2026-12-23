import { Show, createEffect, createMemo, createResource, createSignal, onCleanup, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useSearchParams } from "@solidjs/router"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { NewSessionDesignView } from "@/components/session"
import { useSignature } from "@/signature/flag"
import { SignatureNewSessionPage } from "@/signature/session/new-session-page"
import { PromptInput } from "@/components/prompt-input"
import {
  PromptProjectAddButton,
  PromptProjectSelector,
  createPromptProjectController,
} from "@/components/prompt-project-selector"
import { useComments } from "@/context/comments"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { useTabs, type DraftTab } from "@/context/tabs"
import { createPromptInputController, createPromptProjectControls } from "@/pages/session/composer"
import { localDirectory } from "@/pages/session/helpers"
import { useSessionKey } from "@/pages/session/session-layout"
import { useComposerCommands } from "@/pages/session/use-composer-commands"
import { NEW_SESSION_CONTENT_WIDTH } from "@/pages/session/new-session-layout"
import { PromptWorkspaceSelector } from "@/components/prompt-workspace-selector"
import { ProjectTrustPrompt } from "@/components/project-trust-prompt"
import { DialogDeleteWorkspace, DialogResetWorkspace, useWorkspaceActions } from "@/components/workspace-actions"
import { composerTakes, handoffPrompt, onComposerPrompt, type ComposerPrompt } from "@/utils/composer-handoff"

const showWorkspaceBar = import.meta.env.VITE_VECTOR_CHANNEL !== "prod"

/**
 * The `/new-session` draft page. Unlike `session.tsx`, this only renders the prompt
 * composer for a brand-new session — no terminal, review pane, file tree, or message
 * timeline. Submitting promotes the draft into a real session (see prompt-input/submit).
 */
export default function NewSessionPage() {
  const prompt = usePrompt()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const comments = useComments()
  const language = useLanguage()
  const route = useSessionKey()
  const signature = useSignature()
  const tabs = useTabs()
  const dialog = useDialog()
  const workspaceActions = useWorkspaceActions()
  const [searchParams, setSearchParams] = useSearchParams<{ draftId?: string; prompt?: string; send?: string }>()
  // The prompt to send once models load, when one arrives with send (a Fix
  // this deploy handoff, for example). `true` sends what the composer holds: a
  // message that waited for its project to be chosen (Signature).
  const [autoSubmit, setAutoSubmit] = createSignal<string | true>()

  useComposerCommands()

  let inputRef: HTMLDivElement | undefined

  const inputController = createPromptInputController({
    sessionKey: route.sessionKey,
    sessionID: () => route.params.id,
    queryOptions: serverSync().queryOptions,
  })
  const projectControls = createPromptProjectControls()
  const projectController = createPromptProjectController({
    controls: projectControls,
    onDone: () => inputRef?.focus(),
  })

  // A draft can say where it starts, such as "create" for a new workspace of its repository (Signature).
  const [store, setStore] = createStore<{ worktree?: string }>({
    worktree: signature()
      ? tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === searchParams.draftId)
          ?.worktree
      : undefined,
  })

  const projectRoot = createMemo(() => localDirectory(sync().project, sdk().directory))
  const newSessionWorktree = createMemo(() => {
    if (store.worktree) return store.worktree
    if (sdk().directory !== projectRoot()) return sdk().directory
    return "main"
  })
  const localBranch = createMemo(() => serverSync().child(projectRoot())[0].vcs?.branch)
  const selectedBranch = createMemo(() => {
    const worktree = newSessionWorktree()
    if (worktree === "main" || worktree === "create") return localBranch()
    return serverSync().child(worktree)[0].vcs?.branch ?? localBranch()
  })

  const deleteWorkspace = async (workspace: string) => {
    const root = projectRoot()
    if (!(await workspaceActions.remove(root, workspace))) return
    if (store.worktree === workspace) setStore("worktree", undefined)
    // The draft itself was opened in the workspace that is gone.
    if (sdk().directory === workspace) projectControls().select(root)
  }

  const takePrompt = (request: ComposerPrompt) => {
    prompt.set(handoffPrompt(request), request.text.length)
    if (request.send) setAutoSubmit(request.text)
  }

  createEffect(() => {
    if (!prompt.ready()) return
    untrack(() => {
      const text = searchParams.prompt
      if (!text) return
      takePrompt({ text, send: searchParams.send === "1" })
      setSearchParams({ ...searchParams, prompt: undefined, send: undefined })
    })
  })

  // An unsent draft, line comments included, is never replaced: the surface
  // starts another session instead.
  onCleanup(
    onComposerPrompt((request) => {
      if (!composerTakes({ dirty: prompt.dirty(), context: prompt.context.items(), open: true })) return false
      takePrompt(request)
      return true
    }),
  )

  createEffect(() => {
    if (!prompt.ready()) return
    requestAnimationFrame(() => inputRef?.focus())
  })
  const ready = Promise.resolve()
  const [promptReady] = createResource(
    () => prompt.ready.promise ?? ready,
    (promise) => promise.then(() => true),
  )

  const changeWorktree = (value: string) =>
    setStore("worktree", value === "main" && projectRoot() !== sdk().directory ? projectRoot() : value)

  // Today's composer block. The Signature screen (seam 8) shares all of the state above and builds its own chips.
  const composer = () => (
    <Show
      when={prompt.ready() || promptReady()}
      fallback={
        <div class="w-full min-h-32 md:min-h-40 rounded-md border border-border-weak-base bg-background-base/50 px-4 py-3 text-text-weak pointer-events-none">
          {language.t("prompt.loading")}
        </div>
      }
    >
      <div class="flex flex-col" classList={{ "gap-8": showWorkspaceBar, "gap-3": !showWorkspaceBar }}>
        <PromptInput
          controls={inputController()}
          variant="new-session"
          ref={(el) => {
            inputRef = el
          }}
          newSessionWorktree={newSessionWorktree()}
          onNewSessionWorktreeReset={() => setStore("worktree", undefined)}
          onSubmit={() => comments.clear()}
          autoSubmit={autoSubmit()}
          onAutoSubmit={() => setAutoSubmit(undefined)}
          toolbar={
            <Show when={!projectController.selected()}>
              <PromptProjectAddButton controller={projectController} />
            </Show>
          }
        />
        <Show when={projectController.selected()}>
          <div
            class="flex min-h-7 min-w-0 items-center gap-0 text-v2-text-text-faint"
            classList={{
              "flex-col justify-center sm:flex-row": showWorkspaceBar,
              "justify-start": !showWorkspaceBar,
            }}
          >
            <PromptProjectSelector
              controller={projectController}
              placement={showWorkspaceBar ? "bottom" : "bottom-start"}
            />
            <Show when={showWorkspaceBar}>
              <PromptWorkspaceSelector
                value={newSessionWorktree()}
                projectRoot={projectRoot()}
                workspaces={sync().project?.sandboxes ?? []}
                branch={selectedBranch()}
                onChange={changeWorktree}
                onReset={(workspace) =>
                  dialog.show(() => (
                    <DialogResetWorkspace
                      directory={workspace}
                      onReset={() => void workspaceActions.reset(projectRoot(), workspace)}
                    />
                  ))
                }
                onDelete={(workspace) =>
                  dialog.show(() => (
                    <DialogDeleteWorkspace
                      directory={workspace}
                      onDelete={() => void deleteWorkspace(workspace)}
                    />
                  ))
                }
                onDone={() => inputRef?.focus()}
              />
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )

  return (
    <div class="relative size-full overflow-hidden flex flex-col">
      {/* A new session is usually where a project is first opened, so the trust question comes before its first run. */}
      <Show when={projectController.selected()}>
        <ProjectTrustPrompt />
      </Show>
      <Show
        when={signature()}
        fallback={
          <div class="flex-1 min-h-0 flex flex-col gap-2 p-2">
            <div class="@container relative flex flex-col min-h-0 h-full bg-background-stronger flex-1">
              <div class="flex-1 min-h-0 overflow-hidden rounded-[14px]">
                <NewSessionDesignView>
                  <div class={NEW_SESSION_CONTENT_WIDTH}>{composer()}</div>
                </NewSessionDesignView>
              </div>
            </div>
          </div>
        }
      >
        <SignatureNewSessionPage
          controls={inputController()}
          projects={projectController}
          known={projectControls().available}
          ready={!!(prompt.ready() || promptReady())}
          worktree={newSessionWorktree()}
          onWorktree={(value) => {
            // What the draft asked for is answered: choosing another repository later does not bring it back.
            if (searchParams.draftId) tabs.updateDraft(searchParams.draftId, { worktree: undefined })
            if (value) return changeWorktree(value)
            setStore("worktree", undefined)
          }}
          root={projectRoot()}
          branch={selectedBranch()}
          ref={(el) => {
            inputRef = el
          }}
          onDone={() => inputRef?.focus()}
          autoSubmit={autoSubmit()}
          onAutoSubmit={setAutoSubmit}
        />
      </Show>
    </div>
  )
}
