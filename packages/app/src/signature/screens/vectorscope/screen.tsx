// Vectorscope: the Overview (board Vectorscope-Home) and, beside its list, whatever is opened from it. The state lives
// in the feed (state.ts), so this only draws it, and closing the screen stops nothing.
import { VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createSignal, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import { githubApi } from "@/components/github-connect"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { agentsApi } from "@/features/github-agents/agents-model"
import { useAgentsStatus } from "@/features/github-agents/use-status"
import { initial, pullRequestViews } from "@/features/pull-requests/pull-requests"
import { isCovered } from "../../frame/covers"
import { useFrameContext } from "../../frame/frame-context"
import { holdsText } from "../../places/escape"
import { createLeave } from "../../places/leave"
import { CREATE_FORM } from "./create"
import { Cross, Lens, Orbit, Plus, SignOut } from "./icons"
import { VectorscopeList } from "./list"
import { VectorscopeOverview } from "./overview"
import { at, refocus } from "./parts"
import { AskBox } from "./review/ask"
import { ChangesPage, KeptPage, PullRequestPage } from "./review/pane"
import { PLACE, useVectorscope, type VectorscopeState } from "./state"
import { VectorscopeStrip } from "./strip"

export function VectorscopeScreen() {
  return <Show when={useVectorscope()}>{(state) => <Screen state={state()} />}</Show>
}

function Screen(props: { state: VectorscopeState }) {
  const ctx = useFrameContext()
  const leave = createLeave(ctx, PLACE)
  const language = useLanguage()
  const serverSync = useServerSync()
  const state = props.state
  const model = state.model
  const views = pullRequestViews(state.props, model)
  const agents = useAgentsStatus(() => (model.status()?.authenticated ? state.repository() : undefined))
  const [scrolled, setScrolled] = createSignal(false)
  const [signIn, setSignIn] = createSignal({ open: true, started: false })
  let root: HTMLDivElement | undefined
  let pane: HTMLDivElement | undefined
  let lost: EventTarget | undefined

  const status = () => model.status()
  const signedIn = () => status()?.authenticated === true
  const vcs = () => {
    const directory = state.repository()
    return directory ? serverSync().child(directory)[0].vcs : undefined
  }
  const name = () =>
    state.repository()?.split(/[\\/]/).filter(Boolean).pop() ?? language.t("vxs.vectorscope.repository")
  const subtitle = () => {
    if (!signedIn()) return language.t("vxs.vectorscope.subtitle.signedOut")
    if (model.offGithub()) return language.t("vxs.vectorscope.subtitle.offGithub", { name: name() })
    const count = model.list().length
    return count === 1
      ? language.t("vxs.vectorscope.subtitle.one", { name: name() })
      : language.t("vxs.vectorscope.subtitle", { name: name(), count })
  }
  const localReviews = () => state.page() === "detail" && model.panel.view === "local-reviews"
  // What the header reports is what nothing else on screen does: a card or a view shows its own review's progress. A
  // review that waits for an answer says so here as well.
  const busy = () => {
    const loading = state.page() === "detail" && !model.selected() && !model.panel.view
    if ((state.inView() && !model.estimate()) || loading) return undefined
    return model.busy() ?? (state.isPosting() ? language.t("vxs.vectorscope.post.posting") : undefined)
  }
  // The button of the list stays beside the sign-in it opened, and gets the focus back from "Not now".
  let door: Element | null = null
  const connect = () => {
    door = document.activeElement
    setSignIn({ open: true, started: true })
    state.overview()
    queueMicrotask(() => root?.querySelector('[data-vxs-part="vs-signin"]')?.scrollIntoView({ block: "center" }))
  }

  createEffect(
    on(
      () => [state.page(), model.selected()?.number, model.panel.view] as const,
      () => {
        if (pane) pane.scrollTop = 0
        setScrolled(false)
      },
      { defer: true },
    ),
  )
  // A button that is pressed can go with what it was on (a review starts, a page opens, GitHub is signed out, the chat
  // with the review's row closes). The keyboard then goes on from the page, and what a review came to is said once.
  createEffect(
    on(
      () =>
        [
          state.page(),
          model.selected()?.number,
          model.panel.view,
          model.reviewRun(),
          model.createOpen(),
          model.status()?.source,
          signIn(),
        ] as const,
      () =>
        requestAnimationFrame(() => {
          if (pane?.isConnected && document.activeElement === document.body) pane.focus({ preventScroll: true })
        }),
    ),
  )
  const [heard, setHeard] = createSignal("")
  createEffect(
    on(model.reviewRun, (run, last) => {
      if (run) return void setHeard("")
      if (!last) return
      const outcome = model.review()
      queueMicrotask(() => {
        const found = model.review() ?? outcome
        if (!found)
          return setHeard(
            language.t(model.reviewFailed() ? "vxs.vectorscope.heard.failed" : "vxs.vectorscope.heard.stopped"),
          )
        const count = model.groups().reduce((sum, group) => sum + group.findings.length, 0)
        setHeard(
          count === 1
            ? language.t("vxs.vectorscope.heard.done.one")
            : language.t("vxs.vectorscope.heard.done", { count }),
        )
      })
    }),
  )
  // In a narrow window the page is under the list, so a row that was chosen there brings the page into view.
  const reveal = (event: MouseEvent) => {
    if (!(event.target instanceof HTMLElement) || !event.target.closest('button[data-vxs-part$="-row"]')) return
    queueMicrotask(() => {
      if (pane && pane.offsetLeft === 0) pane.scrollIntoView({ block: "start" })
    })
  }
  // "Your changes" in the list points at its card, which may have scrolled out of view.
  createEffect(
    on(state.row, (row) => {
      if (row === "changes" && state.page() === "overview")
        queueMicrotask(() => root?.querySelector('[data-vxs-part="vs-changes"]')?.scrollIntoView({ block: "nearest" }))
    }),
  )

  // Escape closes what is open, nearest first; the screen itself is closed by the rule of all places
  // (places/escape.ts). In a field with words in it the key belongs to the field, so a half-written pull request is
  // never thrown away; popovers and dialogs take it before it gets here.
  onMount(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (holdsText(event.target)) return
      if (isCovered()) return
      if (model.menuFor()) {
        event.preventDefault()
        return void model.setMenuFor(undefined)
      }
      if (model.confirmingMerge()) {
        event.preventDefault()
        model.setConfirmingMerge(false)
        return refocus('[data-vxs-part="vr-merge"]')
      }
      if (state.ask.open()) {
        event.preventDefault()
        return state.ask.close()
      }
      if (!state.canCreate() || !model.createOpen()) return
      event.preventDefault()
      model.setCreateOpen(false)
      refocus(`[aria-controls="${CREATE_FORM}"]`)
    }
    window.addEventListener("keydown", escape)
    onCleanup(() => window.removeEventListener("keydown", escape))
  })

  return (
    <div
      ref={(el) => (root = el)}
      data-vxs-vectorscope
      data-vxs-vectorscope-surface
      role="region"
      aria-label={language.t("vxs.vectorscope")}
    >
      <VxsRouteHeader
        glyph={<Lens size={14} />}
        title={language.t("vxs.vectorscope")}
        subtitle={subtitle()}
        scrolled={scrolled()}
        closeLabel={language.t("vxs.vectorscope.close")}
        closeTitle={language.t("vxs.vectorscope.close.tip")}
        onClose={leave.run}
      >
        <Show when={busy()}>
          {(text) => (
            <span role="status" data-vxs-part="vs-busy" data-beside={state.page() === "detail" ? "" : undefined}>
              <span data-vxs-part="vs-orbit" aria-hidden="true">
                <Orbit />
              </span>
              <span>{text()}</span>
              <Show when={model.reviewRun() && !state.inView()}>
                <button type="button" data-vxs-part="vs-quiet" onClick={state.showRunning}>
                  {language.t("vxs.vectorscope.busy.show")}
                </button>
              </Show>
            </span>
          )}
        </Show>
        <Show when={state.props.localReview}>
          <VxsButton
            size={24}
            data-vxs-part="vs-local-reviews"
            title={localReviews() ? undefined : language.t("vxs.vectorscope.localReviews.tip")}
            disabled={Boolean(model.reviewRun())}
            onClick={() => (localReviews() ? state.overview() : void state.openLocalReviews())}
          >
            {language.t(localReviews() ? "vxs.vectorscope.pulls" : "vxs.vectorscope.localReviews")}
          </VxsButton>
        </Show>
        <Show when={signedIn()}>
          <VxsButton
            kind="primary"
            size={24}
            data-vxs-part="vs-new"
            title={language.t(model.offGithub() ? "vxs.vectorscope.pulls.offGithub" : "vxs.vectorscope.create.tip")}
            aria-expanded={state.canCreate() && model.createOpen()}
            aria-controls={CREATE_FORM}
            disabled={!state.repository() || model.offGithub()}
            onClick={state.toggleCreate}
          >
            <Plus />
            {language.t("vxs.vectorscope.create")}
          </VxsButton>
          <Account state={state} />
        </Show>
      </VxsRouteHeader>

      <span data-vxs-part="vs-heard" role="status">
        {heard()}
      </span>

      <VectorscopeStrip state={state} onChangeModel={() => ctx.bridge.open.settings("models")} />

      <Show when={model.error()}>
        <div role="alert" data-vxs-part="vs-error">
          <span>{model.error()}</span>
          <button
            type="button"
            data-vxs-part="vs-icon-button"
            aria-label={language.t("vxs.vectorscope.dismiss")}
            title={language.t("vxs.vectorscope.dismiss")}
            onClick={() => model.setError(undefined)}
          >
            <Cross size={12} />
          </button>
        </div>
      </Show>

      <div data-vxs-part="vs-body" onClick={reveal}>
        <VectorscopeList state={state} agents={agents} canAutomate={Boolean(agentsApi())} onConnect={connect} />
        <div data-vxs-part="vs-side">
          <div
            ref={(el) => (pane = el)}
            data-vxs-part="vs-pane"
            data-page={state.page()}
            role="region"
            tabindex="-1"
            aria-label={language.t(state.page() === "overview" ? "vxs.vectorscope.overview" : "vxs.vectorscope")}
            onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
            // A button of a page that goes with its own press (a sign-in that opens or closes) leaves the keyboard here,
            // unless something has a better place for it: that takes it in the next frame, so this waits for two. Only
            // the last one to lose it counts: an Escape can come before the wait of the press before it is over.
            onFocusOut={(event) => {
              const left = event.target
              lost = left
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  if (lost !== left || left.isConnected || !pane?.isConnected) return
                  if (document.activeElement === document.body) pane.focus({ preventScroll: true })
                }),
              )
            }}
          >
            <Show
              when={state.page() !== "overview"}
              fallback={
                <VectorscopeOverview
                  state={state}
                  agents={agents}
                  canAutomate={Boolean(agentsApi())}
                  name={name()}
                  branch={vcs()?.branch}
                  defaultBranch={vcs()?.default_branch}
                  signIn={{
                    ...signIn(),
                    start: () => setSignIn({ open: true, started: true }),
                    dismiss: () => {
                      setSignIn({ open: false, started: false })
                      if (door instanceof HTMLElement && root?.contains(door)) door.focus()
                      door = null
                    },
                    // Signing out later must not start another sign-in by itself.
                    done: () => setSignIn({ open: true, started: false }),
                  }}
                  onChangeModel={() => ctx.bridge.open.settings("models")}
                />
              }
            >
              <Switch
                fallback={
                  <Show
                    when={model.selected()}
                    fallback={
                      <Show
                        when={!state.opening() && state.kept()}
                        fallback={
                          <Show when={state.opening()}>
                            <p role="status" data-vxs-part="vs-loading">
                              <span data-vxs-part="vs-orbit" aria-hidden="true">
                                <Orbit />
                              </span>
                              {model.busy() ?? language.t("vxs.vectorscope.pull.loading")}
                            </p>
                          </Show>
                        }
                      >
                        {(outcome) => <KeptPage state={state} number={outcome().pr!} />}
                      </Show>
                    }
                  >
                    {(pr) => <PullRequestPage state={state} pr={pr()} defaultBranch={vcs()?.default_branch} />}
                  </Show>
                }
              >
                <Match when={state.page() === "automatic"}>
                  <views.GithubAgentsView />
                </Match>
                <Match when={model.panel.view === "local-reviews"}>{state.props.localReview?.()}</Match>
                <Match when={model.panel.view === "changes"}>
                  <ChangesPage state={state} />
                </Match>
              </Switch>
            </Show>
          </div>
          <AskBox state={state} />
        </div>
      </div>
    </div>
  )
}

function Account(props: { state: VectorscopeState }) {
  const language = useLanguage()
  const model = () => props.state.model
  const login = () => model().status()?.login
  return (
    <div
      data-vxs-part="vs-account"
      data-beside={props.state.page() === "detail" ? "" : undefined}
      title={
        login()
          ? language.t("vxs.vectorscope.account.tip", { login: at(login()!) })
          : language.t("vxs.vectorscope.account.tipPlain")
      }
    >
      <span data-vxs-part="vs-avatar" aria-hidden="true">
        {initial(login() ?? language.t("vxs.vectorscope.account"))}
      </span>
      <span>{login() ? at(login()!) : language.t("vxs.vectorscope.account")}</span>
      {/* A GitHub CLI sign-in belongs to the CLI, so only Vector's own can be ended here. */}
      <Show when={model().status()?.source === "vector"}>
        <button
          type="button"
          aria-label={language.t("vxs.vectorscope.account.signOut")}
          title={language.t("vxs.vectorscope.account.signOut")}
          disabled={Boolean(model().busy())}
          onClick={() =>
            void githubApi()
              ?.auth?.logout()
              .catch(() => undefined)
              .then(() => model().refresh(props.state.repository()))
          }
        >
          <SignOut />
        </button>
      </Show>
    </div>
  )
}
