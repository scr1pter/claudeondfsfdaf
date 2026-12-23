// Automations (Automations board): the header, what an automation is, the form, the list and the suggestions. The list
// itself is the window's shared one (data/automations.ts); the schedule and the form's rules are today's
// (features/scheduled).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createScrolledHairline, VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { getFilename } from "@vectordevai/core/util/path"
import { createEffect, createMemo, For, on, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { automationsApi } from "@/features/scheduled/automations-api"
import {
  sortAutomations,
  SUGGESTIONS,
  type AutomationInput,
  type Suggestion,
} from "@/features/scheduled/schedule-model"
import { useAutomationSources } from "@/features/scheduled/use-automation-sources"
import { homeProjectFolders, useHomeServer } from "@/pages/home-data"
import { displayName } from "@/pages/layout/helpers"
import { legacySessionHref } from "@/utils/session-route"
import { sharedAutomations } from "../../data/automations"
import { useFrameContext } from "../../frame/frame-context"
import { headerPaddingLeft } from "../../frame/sidebar-store"
import { LivePill } from "../../header/live-popover"
import { Keyed } from "../../sidebar/tree/keyed"
import { AutomationCard } from "./card"
import { createClose } from "./close"
import { AutomationForm } from "./form"
import { AutomationsHeadGlyph, CrossGlyph, DoneGlyph, PlusGlyph, WaitingGlyph } from "./glyphs"
import { momentWords, standing, suggestionTask } from "./model"

export function AutomationsScreen() {
  const ctx = useFrameContext()
  const hairline = createScrolledHairline()
  const close = createClose(ctx)
  const home = useHomeServer()
  const sources = useAutomationSources({ home, open: () => true })
  const supported = Boolean(automationsApi())
  const [state, setState] = createStore<{
    form: boolean
    /** The form holds words of the person's own. */
    written: boolean
    /** The suggestion picked last. A new object for every pick, so the same one fills the form again. */
    fill?: { suggestion: Suggestion }
    /** The card that asks before it deletes. */
    confirm?: string
    /** What the pill says about the automation just created, and the ones there were before: its card is the new one. */
    created?: { words: string; before: string[] }
  }>({ form: false, written: false })

  const list = () => sharedAutomations()
  const records = createMemo(() => sortAutomations(list()?.records() ?? []))
  const now = () => list()?.now() ?? new Date()
  const paused = () => records().filter((record) => standing(record, now()).kind === "paused").length
  const subtitle = () => {
    if (!supported || !list()?.loaded()) return undefined
    if (!records().length) return ctx.t("vxs.automations.none")
    return ctx.t(paused() ? "vxs.automations.countPaused" : "vxs.automations.count", {
      count: records().length,
      paused: paused(),
    })
  }

  let root: HTMLElement | undefined
  let opener: HTMLButtonElement | undefined
  /** New automation only exists while the form is closed. With the form open the page itself takes the focus. */
  const focusNew = () => queueMicrotask(() => (opener?.isConnected ? opener : root)?.focus({ preventScroll: true }))

  const openForm = (suggestion?: Suggestion) =>
    setState({
      form: true,
      written: false,
      fill: suggestion && { suggestion },
      confirm: undefined,
      created: undefined,
    })
  const closeForm = () => {
    setState({ form: false, fill: undefined })
    focusNew()
  }
  const create = async (input: AutomationInput) => {
    const before = records().map((record) => record.id)
    if (!(await list()?.create(input))) return false
    setState({
      form: false,
      fill: undefined,
      created: {
        words: ctx.t("vxs.automations.created", { first: momentWords(new Date(input.runAt), new Date()) }),
        before,
      },
    })
    focusNew()
    const made = records().find((record) => !before.includes(record.id))
    root?.querySelector(`[data-automation="${made?.id}"]`)?.scrollIntoView({ block: "nearest" })
    return true
  }

  // A paused automation goes to the end of the list, and a browser takes the focus off a button that is moved. A memo
  // runs before the cards move and an effect after, so the button that had the focus gets it back.
  const focused = createMemo(on(records, () => document.activeElement))
  createEffect(
    on(
      records,
      () => {
        const before = focused()
        if (document.activeElement !== document.body || !before?.isConnected) return
        if (before instanceof HTMLElement) before.focus({ preventScroll: true })
      },
      { defer: true },
    ),
  )

  const repositoryName = (directory: string) => {
    const repository = home.projects().find((project) => homeProjectFolders(project).includes(directory))
    return repository ? displayName(repository) : getFilename(directory)
  }
  const startIn = () => {
    const open = ctx.bridge.repository() ?? ctx.bridge.lastRepository()
    return sources.repositories().find((repository) => repository.directory === open)?.directory
  }

  // Escape takes back the last step: the question before a delete, then the form, then the screen. A form with words of
  // the person's own stays: only Cancel throws those away.
  const back = () => {
    if (state.confirm) return cancelDelete(state.confirm)
    if (state.form && state.written) return
    if (state.form) return closeForm()
    close.run()
  }
  const cancelDelete = (id: string) => {
    setState("confirm", undefined)
    queueMicrotask(() =>
      root?.querySelector<HTMLElement>(`[data-automation="${id}"] [data-vxs-auto="delete"]`)?.focus(),
    )
  }
  onMount(() => {
    // The page takes the focus, so Tab goes on from here and Escape is the page's.
    root?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      // Anything open over the page takes Escape first.
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [data-vxs="menu"], [data-vxs="popover"]'))
        return
      // Escape in the sidebar or in a panel is theirs.
      if (document.activeElement !== document.body && !root?.contains(document.activeElement)) return
      event.preventDefault()
      back()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })

  return (
    <section
      ref={root}
      tabIndex={-1}
      data-vxs-auto="root"
      data-closing={close.closing() ? "" : undefined}
      data-sidebar={ctx.sidebar.mode()}
      style={{ "--vxs-auto-head": `${headerPaddingLeft(ctx.sidebar.mode())}px` }}
      aria-label={ctx.t("vxs.automations.title")}
    >
      <VxsRouteHeader
        glyph={<AutomationsHeadGlyph />}
        title={<h1>{ctx.t("vxs.automations.title")}</h1>}
        subtitle={subtitle()}
        scrolled={hairline.scrolled()}
        closeLabel={ctx.t("vxs.automations.close")}
        closeTitle={`${ctx.t("vxs.automations.close")}  Esc`}
        onClose={close.run}
        windows={ctx.platform.desktop && ctx.platform.os === "windows"}
      >
        <LivePill anchor={() => root?.querySelector<HTMLElement>('[data-vxs="route-header"]') ?? undefined} />
        <Show when={supported && !state.form}>
          <VxsButton
            ref={opener}
            kind="primary"
            size={24}
            data-vxs-auto="new"
            title={ctx.t("vxs.automations.newTip")}
            onClick={() => openForm()}
          >
            <PlusGlyph />
            {ctx.t("vxs.automations.new")}
          </VxsButton>
        </Show>
      </VxsRouteHeader>

      <div data-vxs-auto="body">
        <div data-vxs-auto="scroll" onScroll={hairline.onScroll}>
          <div data-vxs-auto="column">
            <h2>{ctx.t("vxs.automations.head")}</h2>
            <p data-vxs-auto="intro">{ctx.t("vxs.automations.intro")}</p>
            <ul data-vxs-auto="tiles">
              <For each={["across", "sessions", "away"] as const}>
                {(tile) => (
                  <li>
                    <strong>{ctx.t(`vxs.automations.tile.${tile}`)}</strong>
                    <span>{ctx.t(`vxs.automations.tile.${tile}Body`)}</span>
                  </li>
                )}
              </For>
            </ul>
            <p data-vxs-auto="note">{ctx.t("vxs.automations.missed")}</p>

            <Show when={supported} fallback={<p data-vxs-auto="notice">{ctx.t("vxs.automations.desktopOnly")}</p>}>
              <Show when={state.form}>
                <AutomationForm
                  ctx={ctx}
                  repositories={sources.repositories()}
                  sessions={sources.sessions()}
                  loading={sources.loading()}
                  focusedRepository={startIn()}
                  fill={state.fill}
                  onWritten={() => setState("written", true)}
                  onCancel={closeForm}
                  onCreate={create}
                />
              </Show>

              <h3>{ctx.t("vxs.automations.list")}</h3>
              <Show when={list()?.error()}>
                <p data-vxs-auto="notice" data-failed="" role="alert">
                  {list()?.error()}
                </p>
              </Show>
              <Show when={list()?.loaded() && !records().length}>
                <p data-vxs-auto="empty">{ctx.t("vxs.automations.empty")}</p>
              </Show>
              <div data-vxs-auto="cards">
                <Keyed each={records()} by={(record) => record.id}>
                  {(record) => (
                    <AutomationCard
                      ctx={ctx}
                      record={record()}
                      now={now()}
                      isNew={state.created?.before.includes(record().id) === false}
                      confirming={state.confirm === record().id}
                      repositoryName={repositoryName}
                      sessionTitle={(id) => sources.sessions().find((session) => session.id === id)?.title}
                      onPause={(paused) => {
                        setState({ confirm: undefined, created: undefined })
                        list()?.togglePause(record().id, paused)
                      }}
                      onAsk={() => setState({ confirm: record().id, created: undefined })}
                      onKeep={() => cancelDelete(record().id)}
                      onDelete={() => {
                        setState("confirm", undefined)
                        list()?.remove(record().id)
                        focusNew()
                      }}
                      onOpenRun={(directory, session) => ctx.navigate(legacySessionHref(directory, session))}
                    />
                  )}
                </Keyed>
              </div>

              <h3>{ctx.t("vxs.automations.suggest")}</h3>
              <div data-vxs-auto="suggestions">
                <For each={SUGGESTIONS}>
                  {(suggestion) => {
                    const task = suggestionTask(suggestion, ctx.t)
                    return (
                      <button
                        type="button"
                        data-component="vxs-auto-suggestion"
                        data-focus-ring="inset"
                        aria-label={ctx.t("vxs.automations.suggest.label", {
                          title: suggestion.title,
                          schedule: suggestion.schedule,
                          task,
                        })}
                        title={ctx.t("vxs.automations.suggest.tip")}
                        onClick={() => openForm(suggestion)}
                      >
                        <span data-slot="glyph" aria-hidden="true">
                          <WaitingGlyph />
                        </span>
                        <span data-slot="text">
                          <span data-slot="line">
                            <span data-slot="title">{suggestion.title}</span>
                            <span data-slot="schedule"> · {suggestion.schedule}</span>
                          </span>
                          <span data-slot="task">{task}</span>
                        </span>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </div>
        </div>

        {/* The live region is always there, so the pill's words are read out when they come. */}
        <div data-vxs-auto="pill-line">
          <div role="status" aria-live="polite">
            <Show when={state.created}>
              {(created) => (
                <div data-vxs-auto="pill">
                  <span data-slot="mark" aria-hidden="true">
                    <DoneGlyph />
                  </span>
                  <span data-slot="words" title={created().words}>
                    {created().words}
                  </span>
                  <button
                    type="button"
                    data-component="vxs-auto-dismiss"
                    aria-label={ctx.t("vxs.automations.dismiss")}
                    title={ctx.t("vxs.automations.dismiss")}
                    onClick={() => {
                      setState("created", undefined)
                      focusNew()
                    }}
                  >
                    <CrossGlyph />
                  </button>
                </div>
              )}
            </Show>
          </div>
        </div>
      </div>
    </section>
  )
}
