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
import { useFrameContext } from "../../frame/frame-context"
import { headerPaddingLeft } from "../../frame/sidebar-store"
import { LivePill } from "../../header/live-popover"
import { CREATE_FORM } from "./create"
import { Cross, Lens, Orbit, Plus, SignOut } from "./icons"
import { VectorscopeList } from "./list"
import { VectorscopeOverview } from "./overview"
import { at } from "./parts"
import { useVectorscope, type VectorscopeState } from "./state"
import { VectorscopeStrip } from "./strip"

/** The frame's three buttons and the gap after them (frame.css, header-sidebar-room). */
const SIDEBAR_ROOM = 92

export function VectorscopeScreen() {
  return <Show when={useVectorscope()}>{(state) => <Screen state={state()} />}</Show>
}

function Screen(props: { state: VectorscopeState }) {
  const ctx = useFrameContext()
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

  // With the sidebar hidden the frame's own buttons stand at the left of this header, as they do over a session's.
  const lead = () => headerPaddingLeft(ctx.sidebar.mode()) + (ctx.sidebar.mode() === "hidden" ? SIDEBAR_ROOM : 0)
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
    const count = model.list().length
    return count === 1
      ? language.t("vxs.vectorscope.subtitle.one", { name: name() })
      : language.t("vxs.vectorscope.subtitle", { name: name(), count })
  }
  const localReviews = () => state.page() === "detail" && model.panel.view === "local-reviews"
  // What the header reports is what nothing else on screen does: a card or a view shows its own review's progress.
  const busy = () => {
    const run = model.reviewRun()
    if (!run || model.estimate()) return model.busy()
    const onPage = run.subject === "changes" ? state.page() === "overview" : state.page() === "detail"
    return onPage ? undefined : model.busy()
  }
  const connect = () => {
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

  // Escape closes what is open, nearest first, and only then the screen. In a field it belongs to the field, so a
  // half-written pull request is never thrown away; popovers and dialogs take it before it gets here.
  onMount(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      event.preventDefault()
      if (model.menuFor()) return void model.setMenuFor(undefined)
      if (model.confirmingMerge()) return void model.setConfirmingMerge(false)
      if (state.page() === "overview" && model.createOpen()) return void model.setCreateOpen(false)
      state.leave()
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
      style={{ "--vxs-vs-lead": `${lead()}px` }}
    >
      <Show when={ctx.sidebar.mode() === "hidden"}>
        <span data-vxs-part="vs-sidebar-room" />
      </Show>
      <VxsRouteHeader
        glyph={<Lens size={14} />}
        title={language.t("vxs.vectorscope")}
        subtitle={subtitle()}
        scrolled={scrolled()}
        closeLabel={language.t("vxs.vectorscope.close")}
        closeTitle={language.t("vxs.vectorscope.close.tip")}
        onClose={state.leave}
        windows={ctx.platform.desktop && ctx.platform.os === "windows"}
      >
        <Show when={busy()}>
          {(text) => (
            <span role="status" data-vxs-part="vs-busy">
              <span data-vxs-part="vs-orbit" aria-hidden="true">
                <Orbit />
              </span>
              <span>{text()}</span>
            </span>
          )}
        </Show>
        <LivePill anchor={() => root?.querySelector<HTMLElement>('[data-vxs="route-header"]') ?? undefined} />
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
            title={language.t("vxs.vectorscope.create.tip")}
            aria-expanded={state.page() === "overview" && model.createOpen()}
            aria-controls={CREATE_FORM}
            disabled={!state.repository()}
            onClick={state.toggleCreate}
          >
            <Plus />
            {language.t("vxs.vectorscope.create")}
          </VxsButton>
          <Account state={state} />
        </Show>
      </VxsRouteHeader>

      <VectorscopeStrip state={state} />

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
        <div
          ref={(el) => (pane = el)}
          data-vxs-part="vs-pane"
          data-page={state.page()}
          role="region"
          aria-label={language.t(state.page() === "overview" ? "vxs.vectorscope.overview" : "vxs.vectorscope")}
          onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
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
                  dismiss: () => setSignIn({ open: false, started: false }),
                }}
                onChangeModel={() => ctx.bridge.open.settings("models")}
              />
            }
          >
            <Switch
              fallback={
                <Show when={model.selected()}>{(pr) => <views.PullRequestView pr={pr()} />}</Show>
              }
            >
              <Match when={state.page() === "automatic"}>
                <views.GithubAgentsView />
              </Match>
              <Match when={model.panel.view === "local-reviews"}>{state.props.localReview?.()}</Match>
              <Match when={model.panel.view === "changes"}>
                <views.ChangesView />
              </Match>
            </Switch>
          </Show>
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
