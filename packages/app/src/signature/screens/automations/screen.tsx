// Automations (Automations board): the header, what an automation is, the form, the list and the suggestions. The list
// itself is the window's shared one (data/automations.ts); the schedule and the form's rules are today's
// (features/scheduled).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createScrolledHairline, VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { getFilename } from "@vectordevai/core/util/path"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { ServerConnection, useServer } from "@/context/server"
import { automationsApi, automationsServer } from "@/features/scheduled/automations-api"
import { SUGGESTIONS, type AutomationInput, type Suggestion } from "@/features/scheduled/schedule-model"
import { useAutomationSources } from "@/features/scheduled/use-automation-sources"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { homeProjectFolders, useHomeServer } from "@/pages/home-data"
import { displayName } from "@/pages/layout/helpers"
import { legacySessionHref, sessionHref } from "@/utils/session-route"
import { sharedAutomations } from "../../data/automations"
import { isCovered } from "../../frame/covers"
import { useFrameContext } from "../../frame/frame-context"
import { Keyed } from "../../sidebar/tree/keyed"
import { AutomationCard } from "./card"
import { createClose } from "./close"
import { keepDraft, takeDraft, type AutomationDraft } from "./draft"
import { AutomationForm } from "./form"
import { AutomationsHeadGlyph, CrossGlyph, DoneGlyph, PlusGlyph, WaitingGlyph } from "./glyphs"
import { listOrder, momentWords, standing, suggestionTask } from "./model"

export function AutomationsScreen() {
  const ctx = useFrameContext()
  const global = useGlobal()
  const server = useServer()
  const hairline = createScrolledHairline()
  const close = createClose(ctx)
  // The scheduler runs on this computer's own engine, whichever server is open: its repositories are the ones offered.
  const thisComputer = createMemo(() => automationsServer(global.servers.list()))
  const home = useHomeServer(thisComputer)
  const sources = useAutomationSources({ home, open: () => true })
  const supported = Boolean(automationsApi())
  const left = supported ? takeDraft() : undefined
  const [state, setState] = createStore<{
    form: boolean
    /** The form holds words of the person's own. */
    written: boolean
    /** What the form opens with: what stood in it when the screen was left. */
    draft?: AutomationDraft
    /** The suggestion picked last. A new object for every pick, so the same one fills the form again. */
    fill?: { suggestion: Suggestion }
    /** The card that asks before it deletes. */
    confirm?: string
    /** What the pill says about the automation just created, and the ones there were before: its card is the new one. */
    created?: { words: string; before: string[] }
  }>({ form: !!left, written: left?.written ?? false, draft: left?.draft })
  // Create was pressed just before the screen was left, and is refused only now: the words are there again. With another
  // form open they wait for the next time the screen opens.
  createEffect(() => {
    if (!supported || untrack(() => state.form)) return
    const refused = takeDraft()
    if (refused) setState({ form: true, written: refused.written, draft: refused.draft, fill: undefined })
  })

  const list = () => sharedAutomations()
  const records = createMemo(() => listOrder(list()?.records() ?? []))
  const now = () => list()?.now() ?? new Date()
  const subtitle = () => {
    if (!supported || !list()?.loaded()) return undefined
    // One that has run for the last time stays in the list until it is deleted, and is not scheduled any more.
    const open = records()
      .map((record) => standing(record, now()).kind)
      .filter((kind) => kind !== "done")
    if (!open.length) return ctx.t("vxs.automations.none")
    const paused = open.filter((kind) => kind === "paused").length
    return ctx.t(paused ? "vxs.automations.countPaused" : "vxs.automations.count", { count: open.length, paused })
  }

  const zdr = useZdrStatus({ server: thisComputer })
  const [slow, setSlow] = createSignal(false)
  const slowly = setTimeout(() => setSlow(true), 10_000)
  onCleanup(() => clearTimeout(slowly))
  // Until it is known, zero data retention counts as on. The first moments of asking are not said; and while the
  // engine is asked again, after a change of its settings, the last answer stands.
  const retention = createMemo((before: "on" | "off" | "unread" | undefined) => {
    const answer = zdr.answer()
    if (answer === "reading") return before ?? (slow() ? "unread" : undefined)
    if (answer === "failed") return "unread"
    return zdr.hold() ? "on" : "off"
  })
  const refused = () => {
    const state = retention()
    return state === "off" ? undefined : state
  }

  let root: HTMLElement | undefined
  let opener: HTMLButtonElement | undefined
  /** New automation only exists while the form is closed. With the form open the page itself takes the focus. */
  const focusNew = () => queueMicrotask(() => (opener?.isConnected ? opener : root)?.focus({ preventScroll: true }))

  const openForm = (suggestion?: Suggestion) =>
    setState({
      form: true,
      written: false,
      draft: undefined,
      fill: suggestion && { suggestion },
      confirm: undefined,
      created: undefined,
    })
  const closeForm = () => {
    setState({ form: false, fill: undefined })
    focusNew()
  }
  let sending: Promise<boolean> | undefined
  const create = async (input: AutomationInput) => {
    const before = records().map((record) => record.id)
    sending = list()?.create(input, sources.sessions())
    const made = await sending
    sending = undefined
    if (!made) return false
    setState({
      form: false,
      fill: undefined,
      created: {
        words: ctx.t("vxs.automations.created", { first: momentWords(new Date(input.runAt), new Date()) }),
        before,
      },
    })
    focusNew()
    const newest = records().find((record) => !before.includes(record.id))
    root?.querySelector(`[data-automation="${newest?.id}"]`)?.scrollIntoView({ block: "nearest" })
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
  /** One that has sent under zero data retention would refuse every run, so it is not offered. */
  const sessions = createMemo(() => sources.sessions().filter((session) => !session.held))
  const startIn = () => {
    const own = thisComputer()
    const key = own && ServerConnection.key(own)
    // With another server in use the bridge's folders are that one's, and the same path here is another repository.
    // The recent one stands in only when no task is open: an automation never starts in a repository nobody named.
    const elsewhere = ctx.bridge.elsewhere()
    const open =
      key === server.key
        ? (ctx.bridge.repository() ?? (ctx.bridge.taskOpen() ? undefined : ctx.bridge.lastRepository()))
        : elsewhere?.server === key
          ? elsewhere?.repository
          : undefined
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
      if (isCovered()) return
      // An open form stays when Escape is pressed in the sidebar or in a panel. Without one the rule of all places
      // (places/escape.ts) closes this one from there too.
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
      data-closing={close.hidden() ? "" : undefined}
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
      >
        <Show when={supported && !state.form && !close.leaving()}>
          <VxsButton
            ref={opener}
            kind="primary"
            size={24}
            data-vxs-auto="new"
            title={ctx.t("vxs.automations.newTip")}
            onClick={() => openForm()}
          >
            <PlusGlyph />
            <span>{ctx.t("vxs.automations.new")}</span>
          </VxsButton>
        </Show>
      </VxsRouteHeader>

      <div data-vxs-auto="body" inert={close.leaving()}>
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
                  sessions={sessions()}
                  loading={sources.loading()}
                  loaded={sources.loaded()}
                  focusedRepository={startIn()}
                  draft={state.draft}
                  refused={refused()}
                  modelIn={(directory) => list()?.modelIn(directory)}
                  heldIn={(session) => list()?.heldIn(session)}
                  fill={state.fill}
                  onWritten={(written) => setState("written", written)}
                  onCancel={closeForm}
                  onCreate={create}
                  // Cancel and Create take the form away themselves; anything else that does leaves it to come back.
                  onLeave={(draft) => state.form && keepDraft(draft, state.written, sending)}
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
                      refused={refused()}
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
                      onOpenRun={(directory, session) => {
                        const server = thisComputer()
                        ctx.navigate(
                          server
                            ? sessionHref(ServerConnection.key(server), session)
                            : legacySessionHref(directory, session),
                        )
                      }}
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
