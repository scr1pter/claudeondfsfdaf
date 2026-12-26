// New session's page under the flag. pages/new-session.tsx keeps the state both shells share (the draft, the project
// picker, the worktree, a prompt another surface hands over) and passes it in; here are the parts only this screen
// has: the chips under the composer, what a message still needs before it goes out, the first run's card and the
// offline notice.
import { createEffect, createMemo, createResource, createSignal, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useSearchParams } from "@solidjs/router"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { PromptInput, type PromptInputControls } from "@/components/prompt-input"
import type { PromptProject, PromptProjectController } from "@/components/prompt-project-selector"
import { useCommand } from "@/context/command"
import { useComments } from "@/context/comments"
import { useLanguage } from "@/context/language"
import { useLocal } from "@/context/local"
import { useProjectTrust } from "@/context/project-trust"
import { projectTrustPrompt, projectTrustRecord, projectTrustStatus } from "@/context/project-trust-policy"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import type { NewSessionWorktreeMade } from "@/components/prompt-input/submit"
import { useTabs } from "@/context/tabs"
import { ONBOARDING_UPDATED_EVENT, readOnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { displayName } from "@/pages/layout/helpers"
import { composerTakes, handoffPrompt } from "@/utils/composer-handoff"
import { showToast } from "@/utils/toast"
import { openSignatureOverlay } from "../frame/overlays"
import { BranchChip, HostChip, ProjectPickerChip, StartFromRows, useHomes, useHostName } from "../composer/where-chips"
import { homePath } from "../composer/home-path"
import type { KeptSettings } from "../composer/kept-settings"
import { draftPicksKey, leavePicks, leftPicks } from "../composer/left-picks"
import { withFirstEffort } from "./first-effort"
import { lacksSize, modelReady, modelsKeptOff } from "@/features/local/local-model"
import { useLocalStatus } from "@/features/local/use-local"
import { SignatureNewSession } from "./new-session"
import { missing, setupSteps, showsSetup } from "./new-session-model"
import { createOffline } from "./offline"
import { SetupCard } from "./setup-card"
import { createStartFrom } from "./start-from"

// The draft whose message waits for a project: Send opened the picker, and the message goes out once one is chosen
// (concept 4.7). It is kept here because choosing a project opens the draft again, in that project.
const waiting = { draft: undefined as string | undefined }
// What its chips showed. It outlives the wait: a draft left at the trust question has them again when it is opened,
// but is then only sent by hand.
const kept = {
  draft: undefined as string | undefined,
  settings: undefined as KeptSettings | undefined,
  /** The message as it was when Send was pressed: another one is not sent by itself. */
  words: "",
}
const rest = () => {
  waiting.draft = undefined
  kept.draft = undefined
}

export function SignatureNewSessionPage(props: {
  controls: PromptInputControls
  projects: PromptProjectController
  /** Every project the app knows, in its own order. */
  known: readonly PromptProject[]
  /** The saved draft has been read, so the composer can show it. */
  ready: boolean
  /** Where the session starts: "main", "create" or a worktree's folder. */
  worktree: string
  onWorktree: (value: string | undefined) => void
  /** The first message made its session, or only its worktree (components/prompt-input/submit.ts). */
  onWorktreeUsed: (draftID: string | undefined) => void
  onWorktreeMade: NewSessionWorktreeMade
  /** Both ask first (components/workspace-actions.tsx). */
  onWorktreeReset: (folder: string) => void
  onWorktreeDelete: (folder: string) => void
  /** The repository's own folder. */
  root: string
  branch?: string
  ref: (el: HTMLDivElement) => void
  onDone: () => void
  autoSubmit?: string | true
  onAutoSubmit: (send: true | undefined) => void
}) {
  const [search] = useSearchParams<{ draftId?: string }>()
  const command = useCommand()
  const comments = useComments()
  const dialog = useDialog()
  const language = useLanguage()
  const local = useLocal()
  const prompt = usePrompt()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const sync = useSync()
  const tabs = useTabs()
  const trust = useProjectTrust()
  const hostName = useHostName()
  const offline = createOffline(() => serverSDK().server)
  const project = () => props.projects.selected()
  const home = useHomes()
  if (search.draftId) {
    const key = draftPicksKey(search.draftId, ServerConnection.key(serverSDK().server), sdk().directory)
    const choices = leftPicks(key).choices
    if (choices) local.session.resume(choices)
    createEffect(() => leavePicks(key, { choices: local.session.draft() }))
  }
  // The providers have been read and none is connected that has a model a session can run on.
  const noModels = createMemo(
    () =>
      sync().data.provider_loaded &&
      local.model.list().length === 0 &&
      !modelsKeptOff(sync().data.provider.unavailable),
  )
  const selection = withFirstEffort(local.model, noModels)
  const controls = () => ({ ...props.controls, model: { ...props.controls.model, selection } })

  const [flags, setFlags] = createStore(readOnboardingFlags())
  const readFlags = () => setFlags(readOnboardingFlags())
  window.addEventListener(ONBOARDING_UPDATED_EVENT, readFlags)
  onCleanup(() => window.removeEventListener(ONBOARDING_UPDATED_EVENT, readFlags))

  // Any other way to a project than the picker Send opened lets the waiting message rest.
  const projects: PromptProjectController = {
    ...props.projects,
    setOpen: (open) => {
      rest()
      props.projects.setOpen(open)
    },
    // Cloning runs on this computer, so it needs the desktop app and a local server; anywhere else the button says so,
    // as the sidebar's does.
    canClone: () => true,
    clone: () => {
      if (props.projects.canClone()) return props.projects.clone()
      props.projects.setOpen(false)
      showToast({
        title: language.t("vxs.composer.project.clone"),
        description: language.t("vxs.tree.add.cloneUnavailable"),
      })
    },
  }
  const fresh: PromptProjectController = {
    ...projects,
    select: (item) => {
      rest()
      projects.select(item)
    },
    add: (server) => {
      rest()
      projects.add(server)
    },
    clone: () => {
      rest()
      projects.clone()
    },
  }
  const [chosen, setChosen] = createSignal(false)
  const [settings, setSettings] = createSignal<KeptSettings>()
  createEffect(() => {
    if (!project() || !waiting.draft || waiting.draft !== search.draftId) return
    waiting.draft = undefined
    setChosen(true)
  })
  // Once for a draft on this page: after that its chips are the person's again.
  const given = { draft: undefined as string | undefined }
  createEffect(() => {
    if (!project() || !kept.draft || kept.draft !== search.draftId || given.draft === kept.draft) return
    given.draft = kept.draft
    setSettings(() => kept.settings)
  })
  const settingsBack = (all: boolean) => {
    setSettings(undefined)
    if (!all) kept.draft = undefined
    if (!chosen()) return
    // Without a model it would wait here and go out whenever one is chosen.
    const model = !!local.model.current() || noModels()
    if (all && model) return
    setChosen(false)
    showToast({
      title: language.t("vxs.new.waiting.title"),
      description: unread() === "failed" ? reason() : language.t(all ? "vxs.new.need.model" : "vxs.new.waiting.detail"),
    })
  }

  // A project with settings of its own asks to be trusted first (components/project-trust-prompt.tsx): they only take
  // part in runs that start after the answer, so the waiting message waits for that too.
  const [status] = createResource(
    () => chosen() && { directory: sdk(), version: trust.version() },
    (input) =>
      input.directory.client.config.trust
        .get()
        .then((result) => projectTrustStatus(result.data))
        .catch(() => undefined),
  )
  createEffect(() => {
    if (!chosen() || settings() || status.state !== "ready" || !trust.ready()) return
    const current = status()
    const answer = current && projectTrustRecord(current, trust.answer(sdk().scope, current.workspace))
    if (projectTrustPrompt(current, answer)) return
    setChosen(false)
    if (JSON.stringify(untrack(() => prompt.current())) === kept.words) props.onAutoSubmit(true)
  })

  // With Vector Local on, neither Vector's services nor a cloud provider's key would bring a model.
  const localMode = useLocalStatus({ sdk: serverSDK })
  const localOn = () => localMode.status()?.policy.enabled === true
  const connect = async () => {
    if (localOn()) return hostModels()
    const directory = sdk().directory
    const { DialogConnectModel } = await import("../screens/onboarding/dialog-connect")
    void dialog.show(() => <DialogConnectModel directory={() => directory} />)
  }
  // This page's own server, which need not be the one selected in the app.
  const hostModels = () => openSignatureOverlay("local-setup", { sdk: serverSDK })

  // The repository's agents and models are still being read: Send waits for them. What was read once stays good when a
  // later reading fails. An agent is in the composer's list a moment before it can be chosen.
  const lists = () => {
    const data = sync().data
    const models = data.provider_loaded || (data.provider_ready && data.provider.all.size > 0)
    if (props.controls.agents.failed || (data.provider_ready && !models)) return "failed" as const
    if (!models || props.controls.model.loading || props.controls.agents.loading) return "loading" as const
    return data.agent.length === 0 && props.controls.agents.available.length > 0 ? ("loading" as const) : undefined
  }
  // Its config can name a model of its own, and a chosen new worktree needs to know whether this is a git repository.
  // Those come from other requests, which nobody waits for longer than five seconds after the lists are there.
  const facts = () => sync().data.config_read && (props.worktree !== "create" || !!sync().project)
  const [late, setLate] = createSignal(false)
  createEffect(() => {
    if (lists() || facts()) return
    const limit = setTimeout(() => setLate(true), 5_000)
    onCleanup(() => clearTimeout(limit))
  })
  const unread = () => lists() ?? (facts() || late() ? undefined : ("loading" as const))
  const waits = new Set<(read: boolean) => void>()
  const answer = (read: boolean) => {
    const all = [...waits]
    waits.clear()
    all.forEach((resolve) => resolve(read))
  }
  createEffect(() => {
    const state = unread()
    if (state === "loading") return
    untrack(() => answer(state !== "failed"))
  })
  onCleanup(() => answer(false))
  // Only the last Send that still waits is told why its message stayed.
  const turn = { last: 0 }
  const read = () => {
    const state = unread()
    if (!state) return undefined
    const own = ++turn.last
    const draft = search.draftId
    if (state === "loading")
      return new Promise<boolean>((resolve) => waits.add(resolve)).then((ok) => told(ok, own, draft))
    // It failed before this Send: read once more. A browser that says it is offline holds the request back, so not for
    // ever. The state follows the answer a turn later.
    return Promise.race([props.controls.reload?.(), new Promise((resolve) => setTimeout(resolve, 15_000))])
      .then(() => new Promise((resolve) => setTimeout(resolve)))
      .then(() => told(unread() !== "failed", own, draft))
  }
  const left = { gone: false }
  onCleanup(() => (left.gone = true))
  const reason = () => language.t(props.controls.agents.failed ? "vxs.new.unread.agents" : "vxs.new.unread.models")
  const told = (read: boolean, own: number, draft: string | undefined) => {
    // Left for another page while its draft is still there. The draft's own page, built again, keeps the words in sight.
    if (left.gone && own === turn.last && draft && draft !== search.draftId) {
      if (tabs.store.some((tab) => tab.type === "draft" && tab.draftID === draft))
        showToast({
          title: language.t("prompt.toast.promptSendFailed.title"),
          description: "You went to another page before it was sent. It is still in its message box.",
        })
      return false
    }
    if (read || left.gone || own !== turn.last) return read
    showToast({ title: language.t("vxs.new.waiting.title"), description: reason() })
    return false
  }

  const needs = createMemo(() => {
    const loading = !sync().data.provider_loaded || props.controls.model.loading
    const need = missing({
      project: !!project(),
      online: !offline(),
      model: loading || !!local.model.current(),
    })
    if (need === "project")
      return {
        folder: true,
        tip: language.t("vxs.new.need.project"),
        open: (settings: KeptSettings) => {
          props.projects.setOpen(true)
          waiting.draft = search.draftId
          Object.assign(kept, { draft: search.draftId, settings, words: JSON.stringify(prompt.current()) })
        },
      }
    if (need === "server") return { tip: language.t("vxs.new.offline.title"), open: () => offline()?.onReconnect() }
    if (need === "model" && noModels()) return { tip: language.t("vxs.new.need.connect"), open: () => void connect() }
    if (need === "model") return { tip: language.t("vxs.new.need.model"), open: () => command.trigger("model.choose") }
    return undefined
  })

  const start = createStartFrom({
    value: () => props.worktree,
    onChange: props.onWorktree,
    // A new worktree is made from the folder the draft is in, so its list and its switch are about that one.
    directory: () => {
      if (props.worktree === "create") return sdk().directory
      return props.worktree === "main" ? props.root : props.worktree
    },
    branch: () => props.branch,
    worktrees: () => sync().project?.sandboxes ?? [],
    onReset: (folder) => props.onWorktreeReset(folder),
    onDelete: (folder) => props.onWorktreeDelete(folder),
    root: () => props.root,
    opened: () => sdk().directory,
  })

  // A git repository on no branch (a detached HEAD) still offers its other branches and a worktree. Never the engine's
  // "global" project: every folder without git shares it with a repository that has no commit yet, so its `vcs` can be
  // the other folder's. Such a repository has a branch, and is answered above.
  const branch = () => {
    if (!project()) return undefined
    if (props.branch) return props.branch
    const read = serverSync().child(props.root)[0].vcs
    const known = sync().project
    return read && known?.id !== "global" && known?.vcs === "git" ? language.t("vxs.composer.branch.none") : undefined
  }

  const setup = createMemo(() => showsSetup(flags))
  const folder = () => {
    const chosen = project()
    return chosen ? `${displayName(chosen)} · ${homePath(chosen.worktree, home(chosen.server?.key))}` : undefined
  }
  const host = () => {
    const server = hostName(serverSDK().server)
    if (!server.local) return server.label
    return language.t(server.mac ? "vxs.new.setup.project.mac" : "vxs.new.setup.project.computer")
  }
  // The safe first task goes into the composer to be read and sent; words already there stay, and it opens a session
  // of its own beside them.
  const tryTask = () => {
    const text = language.t("vxs.new.setup.task.prompt")
    if (!composerTakes({ dirty: prompt.dirty(), context: prompt.context.items(), open: true }))
      return void tabs.newDraft({ server: ServerConnection.key(serverSDK().server), directory: sdk().directory }, text)
    // The box is empty, but may wait for a terminal command: these are words for the agent.
    prompt.capture().setShell(false)
    prompt.set(handoffPrompt({ text, send: false }), text.length)
    props.onDone()
  }

  return (
    <SignatureNewSession
      projects={fresh}
      known={props.known}
      home={home}
      offline={offline()}
      setup={setup()}
      card={
        <SetupCard
          steps={setupSteps({
            model:
              sync().data.provider_loaded &&
              modelReady(local.model.current(), local.model.list(), (item) => {
                const key = { providerID: item.provider.id, modelID: item.id }
                return !!local.model.hosted(key) && lacksSize(item)
              }),
            project: !!project(),
          })}
          modelsRead={sync().data.provider_loaded && !props.controls.model.loading}
          project={folder()}
          host={host()}
          local={
            localOn()
              ? language.t(
                  hostName(serverSDK().server).mac
                    ? "vxs.onboarding.connect.local.mac"
                    : "vxs.onboarding.connect.local.computer",
                )
              : undefined
          }
          onOwnKey={() => void connect()}
          onHost={hostModels}
          onFolder={() => fresh.add()}
          onClone={() => fresh.clone()}
          onTry={tryTask}
        />
      }
    >
      <Show
        when={props.ready}
        fallback={<div data-vxs-part="new-loading" role="status" aria-label={language.t("vxs.new.loading")} />}
      >
        <PromptInput
          controls={controls()}
          variant="new-session"
          ref={props.ref}
          newSessionWorktree={props.worktree}
          onNewSessionWorktreeReset={props.onWorktreeUsed}
          onNewSessionWorktreeMade={props.onWorktreeMade}
          onSubmit={() => {
            rest()
            comments.clear()
          }}
          autoSubmit={props.autoSubmit}
          keptSettings={settings()}
          onSettingsBack={settingsBack}
          onSettingsLeft={(settings) => {
            if (kept.draft && kept.draft === given.draft) kept.settings = settings
          }}
          before={() => start().switching?.() ?? read()}
          reading={unread() ?? "ready"}
          onChanged={() => {
            turn.last++
            showToast({
              title: language.t("vxs.new.waiting.title"),
              description: language.t("vxs.new.waiting.changed"),
            })
          }}
          onAutoSubmit={() => props.onAutoSubmit(undefined)}
          connect={() => void connect()}
          needs={needs()}
          where={(cloud) => (
            <>
              <HostChip cloud={cloud} />
              <ProjectPickerChip
                controller={projects}
                startFrom={
                  <Show when={branch()}>
                    {(branch) => <StartFromRows branch={branch()} start={start()} onDone={props.onDone} />}
                  </Show>
                }
              />
              <Show when={branch()}>{(branch) => <BranchChip branch={branch()} start={start()} />}</Show>
            </>
          )}
        />
      </Show>
    </SignatureNewSession>
  )
}
