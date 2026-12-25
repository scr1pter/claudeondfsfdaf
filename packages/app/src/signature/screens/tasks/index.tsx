import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, Suspense } from "solid-js"
import { createStore } from "solid-js/store"
import { Portal } from "solid-js/web"
import { createMediaQuery } from "@solid-primitives/media"
import { useNavigate, useParams } from "@solidjs/router"
import { renderable } from "@vectordevai/session-ui/message-part"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useLanguage } from "@/context/language"
import { usePermission } from "@/context/permission"
import { useSDK } from "@/context/sdk"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import type { BackgroundTasks } from "@/features/background-tasks/background-tasks"
import { cardDomID, focusLauncher, phaseDomID } from "@/features/background-tasks/background-tasks-pane"
import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { holderRun } from "@/features/background-tasks/computer-card-model"
import { ComputerWatch } from "@/features/background-tasks/computer-watch"
import type { TaskCard, TaskStatus } from "@/features/background-tasks/subagent-model"
import { readyForReview, taskCost } from "@/features/background-tasks/task-board-model"
import { limitsLine } from "@/features/background-tasks/task-limits"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { useHostedComputer, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import { settled } from "@/features/cloud/hosted/hosted-pane-model"
import { useComputerState } from "@/features/computer/use-computer-state"
import { ConnectTaskRows } from "@/features/connect/task-rows-section"
import { startedUnderZdr } from "@/features/zdr/started"
import { signatureSample } from "@/signature/data/sample"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { TaskCardView } from "./cards"
import { CloudCards, CloudPlatform, type CloudStop } from "./cloud-cards"
import { CloseGlyph, DockGlyph, PopOutGlyph, StopAllGlyph, TrashGlyph } from "./glyphs"
import { HandsCard, HandsStopped } from "./hands-card"
import { handsCard, handsOutcome, withSample, type HandsPress, type Phase } from "./model"
import { Commands, Interrupted, interruptedKey } from "./sections"

/**
 * The Tasks pane (Tasks board): today's Background tasks pane, same state and same actions, drawn the Signature way.
 * Docked it is the last column of the session row (session.tsx reserves its width); popped out, or as the sheet below
 * 768 px, the same element moves to the body.
 */
export function TasksPane() {
  const tasks = useBackgroundTasks()
  return (
    <Show when={tasks && tasks.rootID() && backgroundTasksPane.opened()}>
      <CloudPlatform>
        <Pane tasks={tasks!} />
      </CloudPlatform>
    </Show>
  )
}

/**
 * Reads the account's cloud computer behind a boundary of its own: the answer comes over the network, and without the
 * boundary the wait would suspend the page's Suspense, which takes the whole conversation off the screen.
 */
function CloudReader(props: { sessionID: () => string | undefined; onReady: (computer: HostedComputer) => void }) {
  props.onReady(useHostedComputer(props.sessionID))
  return null
}

/** The gap the board leaves under the header, and to the right of the floating pane. */
const FLOAT_TOP = 8
const FLOAT_GAP = 12

/** The pane had the focus when the page went over to another session, which draws the pane anew. */
let carried = false

function Pane(props: { tasks: BackgroundTasks }) {
  const tasks = props.tasks
  const pane = backgroundTasksPane
  const sdk = useSDK()
  const permission = usePermission()
  const sync = useSync()
  const settings = useSettings()
  const dialog = useDialog()
  const language = useLanguage()
  const t = language.t
  const navigate = useNavigate()
  const params = useParams<{ serverKey?: string; id?: string }>()
  const computer = useComputerState()
  const [cloud, setCloud] = createSignal<HostedComputer>()
  // Folded until its title is pressed, or while something in it waits for a review.
  const [finishedShown, setFinishedOpen] = createSignal<boolean>()
  const finishedOpen = () => finishedShown() ?? tasks.finished().some(readyForReview)
  const [announcement, setAnnouncement] = createSignal("")
  const [cardOpen, setCardOpen] = createStore<Record<string, boolean>>({})
  const [phaseOpen, setPhaseOpen] = createStore<Record<string, boolean>>({})
  let aside: HTMLElement | undefined

  const race = () => {
    const sessionID = tasks.rootID()
    if (!sessionID || !tasks.capabilities().workflows) return
    const client = sdk().client
    const directory = sdk().directory
    const settle = () => permission.settle(sessionID, directory)
    const sessions = sync().session
    const started = () => startedUnderZdr(sessionID, sessions.get)
    void import("@/features/race/dialog").then((module) =>
      dialog.show(() => <module.DialogRace client={client} sessionID={sessionID} settle={settle} started={started} />),
    )
  }

  const hands = createMemo(() => handsCard(computer?.state(), tasks.rootID()))
  // The person's Stop or Deny on the Hands card, until it is known how that run ended, and then for as long as no other
  // run starts.
  const [press, setPress] = createSignal<HandsPress>()
  const outcome = createMemo(() => {
    const state = computer?.state()
    const pressed = press()
    return state && pressed ? handsOutcome(state, pressed) : undefined
  })
  createEffect(() => outcome() === "none" && setPress(undefined))
  const [cloudStops, setCloudStops] = createSignal<CloudStop[]>([])
  const holder = createMemo(() => {
    const card = hands()?.card
    return card?.kind === "holder" ? card.holder : undefined
  })
  // Another conversation's run is read only when this folder has it: its latest screenshot is on the card. One that was
  // read is not read again; a single message that an event brought is not the conversation.
  createEffect(
    on(
      () => holder()?.sessionID,
      (id) => {
        if (!id || id === tasks.rootID() || !sync().session.get(id)) return
        void sync()
          .session.sync(id)
          .catch(() => undefined)
      },
    ),
  )
  const runOf = (id: string) => {
    const data = sync().data
    return holderRun({
      messages: data.message[id] ?? [],
      parts: (messageID) => data.part[messageID] ?? [],
      keep: (part) => renderable(part, settings.general.showReasoningSummaries()),
      working: data.session_working(id),
    })
  }
  const run = createMemo(() => {
    const id = holder()?.sessionID
    return id ? runOf(id) : undefined
  })
  const openSession = (sessionID: string, directory?: string) =>
    navigate(
      params.serverKey
        ? sessionHref(requireServerKey(params.serverKey), sessionID)
        : legacySessionHref(directory || sdk().directory, sessionID),
    )
  const openHolder = (target: { sessionID: string; directory: string }) =>
    openSession(target.sessionID, target.directory)
  // The ask itself is answered in the holder's own dock; bring it into view without taking focus.
  const reviewAsk = (target: { sessionID: string; directory: string }) => {
    if (params.id !== target.sessionID) return openHolder(target)
    document.querySelector('[data-component="session-prompt-dock"]')?.scrollIntoView({ block: "end" })
  }
  const watch = () => {
    const id = holder()?.sessionID
    if (!id) return
    dialog.show(() => (
      <ComputerWatch
        rootID={id}
        // By the conversation, not by who holds the computer: after Stop nobody does, and the steps stay readable.
        run={() => runOf(id)}
        busy={() => sync().data.session_working(id)}
        onOpen={(target) => {
          dialog.close()
          openHolder(target)
        }}
        onReview={(target) => {
          dialog.close()
          reviewAsk(target)
        }}
      />
    ))
  }

  // A helper a restart stopped is listed once, under Interrupted, where it can be resumed.
  const lost = (card: TaskCard) => card.agents.every((agent) => tasks.interrupted().includes(agent))
  const finished = createMemo(() => tasks.finished().filter((card) => !lost(card)))
  const total = () => tasks.live().length + finished().length
  const computers = () => {
    const computer = cloud()
    if (hands() || outcome() === "over") return true
    return !!computer && !settled(computer.failure()) && (computer.live().length > 0 || cloudStops().length > 0)
  }
  const listed = () => total() > 0 || tasks.shells().length > 0 || tasks.interrupted().length > 0

  // Cards already listed when the pane opens are simply there; one that arrives later eases in, once.
  const seen = new Set(tasks.cards().map((card) => card.key))
  createEffect(() => tasks.cards().forEach((card) => seen.add(card.key)))

  // The session <main> is its own stacking context, so popped out, and as the sheet below 768 px, the pane moves out of
  // it. It goes to the shell, not to the body: there it would lie over the sheets that open from it (frame.css). Docked,
  // it stays in the session row.
  const wide = createMediaQuery("(min-width: 768px)")
  const detached = createMemo(() => pane.floating() || !wide())
  const [portaled, setPortaled] = createSignal(detached())
  // The move detaches the pane for a moment, which drops focus: hand it back if nothing else took it.
  createEffect(
    on(
      detached,
      (next) => {
        const active = document.activeElement
        const focused = active instanceof HTMLElement && aside?.contains(active) ? active : undefined
        setPortaled(next)
        requestAnimationFrame(() => {
          const current = document.activeElement
          if (focused?.isConnected && (!current || current === document.body)) focused.focus({ preventScroll: true })
        })
      },
      { defer: true },
    ),
  )

  // Stop, Resume and Resume all go away, or go off, under the finger that pressed them. The keyboard then stays with the
  // task, or with the pane once the task has left it, and not at the top of the window.
  let held: { element: HTMLElement; around: HTMLElement[] } | undefined
  const usable = (element: HTMLElement) => element.isConnected && !element.matches(":disabled")
  createEffect(() => {
    if (!aside) return
    const element = aside
    const observer = new MutationObserver(() => {
      const current = document.activeElement
      if (!held || usable(held.element) || (current && current !== document.body && current !== held.element)) return
      const next =
        held.around.find((row) => row.isConnected && row.checkVisibility()) ??
        document.getElementById("vector-bg-tasks-title")
      next?.focus({ preventScroll: true })
    })
    observer.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] })
    onCleanup(() => observer.disconnect())
  })
  const onFocusIn = (event: FocusEvent) => {
    const element = event.target
    if (!(element instanceof HTMLElement)) return
    const rows = [...(aside?.querySelectorAll<HTMLElement>('[tabindex="-1"]') ?? [])]
    held = { element, around: rows.filter((row) => row !== element && row.contains(element)).toReversed() }
  }
  // A subagent's session has no message box that could take the focus of the row that opened it, so the pane keeps it.
  const carry = carried
  carried = false
  const [due, setDue] = createSignal(carry)
  createEffect(() => {
    if (!due() || !params.id || params.id === tasks.rootID()) return
    setDue(false)
    requestAnimationFrame(() => {
      const current = document.activeElement
      if (!current || current === document.body)
        document.getElementById("vector-bg-tasks-title")?.focus({ preventScroll: true })
    })
  })
  onCleanup(() => (carried = !!held && pane.opened()))
  // The next page can also take this pane over as it is. Moving it drops the focus without a word.
  createEffect(
    on(
      () => params.id,
      () => {
        const had = held
        if (!had) return
        requestAnimationFrame(() => {
          const current = document.activeElement
          if (current && current !== document.body) return
          const next = usable(had.element) ? had.element : document.getElementById("vector-bg-tasks-title")
          next?.focus({ preventScroll: true })
        })
      },
      { defer: true },
    ),
  )
  // Left by the person: nothing to bring back. A control that goes away also says it lost the focus, just before it goes.
  const onFocusOut = () => {
    const left = held
    setTimeout(() => {
      if (left && held === left && usable(left.element) && document.activeElement !== left.element) held = undefined
    })
  }

  // Popped out, the pane hangs under the session header and stands clear of an open side panel while the chat leaves
  // room for it. The edges are measured, and measured again when they move without the window resizing. The right edge
  // glides only once placed (`settled`), so the pane never slides in from the window's edge.
  const [float, setFloat] = createStore<{ top?: number; right: number; settled: boolean }>({
    right: FLOAT_GAP,
    settled: false,
  })
  createEffect(() => {
    if (!pane.floating() || !tasks.rootID()) return
    const find = () => document.querySelector<HTMLElement>("[data-vector-session-header]")
    const place = () => {
      const bottom = find()?.getBoundingClientRect().bottom ?? 0
      const panel = document.getElementById("review-panel")
      const edge = panel?.getAttribute("aria-hidden") === "true" ? undefined : panel?.getBoundingClientRect()
      const start = document.querySelector("[data-vector-session-conversation]")?.getBoundingClientRect().left ?? 0
      const clear =
        edge !== undefined && edge.width > 0 && edge.left - 2 * FLOAT_GAP - (aside?.offsetWidth ?? 0) >= start
      setFloat({
        top: bottom > 0 ? Math.round(bottom) + FLOAT_TOP : undefined,
        right: clear ? Math.round(window.innerWidth - edge.left + FLOAT_GAP) : FLOAT_GAP,
      })
    }
    let observer: ResizeObserver | undefined
    // A frame later, once a new session's header has rendered.
    const frame = requestAnimationFrame(() => {
      place()
      setFloat("settled", true)
      if (typeof ResizeObserver === "undefined") return
      const resize = new ResizeObserver(place)
      observer = resize
      const header = find()
      const stage = header?.closest<HTMLElement>("[data-vector-main-stage]")
      const panel = document.getElementById("review-panel")
      for (const element of [header, stage, panel, aside]) if (element) resize.observe(element)
    })
    place()
    window.addEventListener("resize", place)
    onCleanup(() => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener("resize", place)
      setFloat("settled", false)
    })
  })

  const close = () => {
    pane.close()
    focusLauncher()
  }
  // Esc closes in both modes; the dock button is the way to dock.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }

  // An inline chip asks for its card: open it, expand the phase, bring it into view.
  createEffect(
    on(pane.reveal, (target) => {
      if (!target) return
      pane.clearReveal()
      const card = tasks.cards().find((item) => item.key === target.cardKey)
      if (!card) return
      const row = !card.live && card.agents[0] && lost(card) ? interruptedKey(card.agents[0]) : undefined
      if (row) setCardOpen(row, true)
      if (!card.live && !row) {
        // The Finished list leaves out cards the trash hid; bring this one back.
        tasks.undismiss(card.key)
        setFinishedOpen(true)
        setCardOpen(card.key, true)
      }
      if (target.phaseKey) setPhaseOpen(`${card.key}\n${target.phaseKey}`, true)
      requestAnimationFrame(() => {
        const element = document.getElementById(cardDomID(row ?? card.key))
        element?.scrollIntoView({ block: "nearest" })
        const toggle = target.phaseKey ? document.getElementById(phaseDomID(card.key, target.phaseKey)) : undefined
        ;(toggle ?? element)?.focus({ preventScroll: true })
      })
    }),
  )

  // Announce transitions only, never the ticking clock, and only for cards already seen in this conversation.
  let previous: { root: string | undefined; statuses: Map<string, TaskStatus> } | undefined
  createEffect(() => {
    const root = tasks.rootID()
    const cards = tasks.cards()
    const known = previous?.root === root ? previous?.statuses : undefined
    cards.forEach((card) => {
      const before = known?.get(card.key)
      if (before === undefined || before === card.status) return
      if (card.status === "running" || card.status === "pending") return
      setAnnouncement(t(`vxs.tasks.${card.status}`, { title: card.title }))
    })
    previous = { root, statuses: new Map(cards.map((card) => [card.key, card.status] as const)) }
  })

  const [stoppingAll, setStoppingAll] = createSignal(false)
  const stopAll = async () => {
    if (stoppingAll()) return
    setStoppingAll(true)
    await tasks.stopAllBackground().finally(() => setStoppingAll(false))
  }
  const toggleFinished = () => {
    const next = !finishedOpen()
    setFinishedOpen(next)
    if (!next) return
    requestAnimationFrame(() =>
      document.getElementById("vector-bg-tasks-finished")?.scrollIntoView({ block: "nearest" }),
    )
  }
  // Clearing takes the Finished row, and the button that had focus, with it; the pane's title takes focus instead.
  const clearFinished = () => {
    tasks.clearFinished()
    setFinishedOpen(undefined)
    requestAnimationFrame(() => {
      const current = document.activeElement
      if (!current || current === document.body)
        document.getElementById("vector-bg-tasks-title")?.focus({ preventScroll: true })
    })
  }

  const sample = signatureSample().tasks
  const card = (item: TaskCard, finished: boolean) => (
    <li>
      <TaskCardView
        card={withSample(item, sample)}
        finished={finished}
        fresh={!seen.has(item.key)}
        tasks={tasks}
        open={!!cardOpen[item.key]}
        onToggle={() => setCardOpen(item.key, !cardOpen[item.key])}
        phase={(phase: Phase) => {
          const key = `${item.key}\n${phase.key}`
          return { open: !!phaseOpen[key], toggle: () => setPhaseOpen(key, !phaseOpen[key]) }
        }}
      />
    </li>
  )

  // Built once and moved between the session row and the portal, so open cards and the scroll position survive.
  const view = (
    <aside
      ref={(element) => {
        aside = element
      }}
      id="vector-bg-tasks"
      data-vxs-tasks=""
      data-docked={pane.floating() ? undefined : ""}
      data-floating={pane.floating() ? "" : undefined}
      data-expanded={pane.expanded() ? "" : undefined}
      data-settled={float.settled ? "" : undefined}
      style={{
        "--vxs-tasks-top": float.top === undefined ? undefined : `${float.top}px`,
        "--vxs-tasks-right": `${float.right}px`,
      }}
      aria-labelledby="vector-bg-tasks-title"
      onKeyDown={onKeyDown}
      onFocusIn={onFocusIn}
      onFocusOut={onFocusOut}
    >
      <header class="vxs-tasks-header">
        <h2 id="vector-bg-tasks-title" tabIndex={-1}>
          {t("vxs.tasks.title")}
        </h2>
        {/* The board draws no Race button; it stays for engines that run workflows until ⌘K has it. */}
        <Show when={tasks.capabilities().workflows}>
          <VxsIconButton label={t("vxs.tasks.race")} title={t("vxs.tasks.race")} name="runs" onClick={race} />
        </Show>
        {/* The names are today's, which tests and people's scripts use; the tooltips are the board's. */}
        {/* Without room beside the chat there is nothing to dock to. */}
        <Show when={!pane.crowded()}>
          <VxsIconButton
            label={pane.floating() ? "Dock background tasks" : "Pop out background tasks"}
            title={t(pane.floating() ? "vxs.tasks.dock" : "vxs.tasks.popOut")}
            aria-pressed={pane.floating()}
            onClick={() => pane.setFloating(!pane.floating())}
          >
            <Show when={pane.floating()} fallback={<PopOutGlyph />}>
              <DockGlyph />
            </Show>
          </VxsIconButton>
        </Show>
        <Show when={!pane.floating()}>
          <VxsIconButton
            label={pane.expanded() ? "Collapse panel" : "Expand panel"}
            title={t(pane.expanded() ? "vxs.tasks.collapse" : "vxs.tasks.expand")}
            aria-pressed={pane.expanded()}
            onClick={() => pane.setExpanded(!pane.expanded())}
          >
            <VxsIcon name={pane.expanded() ? "collapse" : "expand"} size={14} />
          </VxsIconButton>
        </Show>
        <VxsIconButton label="Close background tasks" title={t("vxs.tasks.close")} onClick={close}>
          <CloseGlyph />
        </VxsIconButton>
      </header>
      <Show when={tasks.error()}>
        <p class="vxs-tasks-notice" data-pane="" role="status">
          {tasks.error()}
        </p>
      </Show>
      <Show when={listed()}>
        {/* The conversation's limits and this request's delegated spend; only the owner's engine sends them. */}
        <div class="vxs-tasks-limits">
          <Show when={tasks.limits()}>{(limits) => <p data-component="task-limits">{limitsLine(limits(), t)}</p>}</Show>
          <Show when={total() > 0}>
            <p>{t("vxs.tasks.spend", { spend: taskCost(tasks.cards().flatMap((item) => item.agents)) })}</p>
          </Show>
        </div>
      </Show>

      <div class="vxs-tasks-scroll">
        <Show when={listed() || computers()}>
          <div class="vxs-tasks-list">
            <Show when={computers()}>
              <div class="vxs-tasks-computers" role="group" aria-label={t("vxs.tasks.computers")}>
                <Show
                  when={hands()}
                  fallback={
                    <Show when={outcome() === "over" && press()}>
                      {(pressed) => <HandsStopped press={pressed()} onOpen={openHolder} />}
                    </Show>
                  }
                >
                  {(shown) => (
                    <HandsCard
                      view={shown()}
                      rootID={tasks.rootID()!}
                      run={run}
                      onWatch={watch}
                      onOpen={openHolder}
                      onReview={reviewAsk}
                      onPress={setPress}
                    />
                  )}
                </Show>
                <Show when={cloud()}>
                  {(computer) => (
                    <CloudCards
                      computer={computer()}
                      stops={cloudStops()}
                      onStops={setCloudStops}
                      onOpen={openSession}
                    />
                  )}
                </Show>
              </div>
            </Show>
            <Show when={tasks.live().length > 0}>
              <section aria-labelledby="vector-bg-tasks-running">
                <div class="vxs-tasks-section-head">
                  <h3 id="vector-bg-tasks-running">{t("vxs.tasks.running")}</h3>
                  {/* Stop on the main turn leaves background agents running, so they are stopped together here. */}
                  <Show when={tasks.liveBackground().length > 0}>
                    <VxsIconButton
                      label="Stop all background tasks"
                      title={t("vxs.tasks.stopAll")}
                      aria-busy={stoppingAll()}
                      onClick={stopAll}
                    >
                      <StopAllGlyph />
                    </VxsIconButton>
                  </Show>
                </div>
                <ul class="vxs-tasks-cards" aria-label="Running tasks">
                  <For each={tasks.live()}>{(item) => card(item, false)}</For>
                </ul>
              </section>
            </Show>
            <Show when={tasks.shells().length > 0}>
              <Commands tasks={tasks} />
            </Show>
            <Show when={tasks.interrupted().length > 0}>
              <Interrupted
                tasks={tasks}
                open={(key) => !!cardOpen[key]}
                onToggle={(key) => setCardOpen(key, !cardOpen[key])}
              />
            </Show>
            <Show when={finished().length > 0}>
              <section aria-labelledby="vector-bg-tasks-finished-label">
                <div class="vxs-tasks-section-head" data-finished="">
                  <h3 id="vector-bg-tasks-finished-label">
                    <button
                      type="button"
                      data-component="vxs-tasks-button"
                      class="vxs-tasks-finished-toggle"
                      aria-expanded={finishedOpen()}
                      aria-controls="vector-bg-tasks-finished"
                      aria-label={`Finished ${finished().length}`}
                      onClick={toggleFinished}
                    >
                      {t("vxs.tasks.finished")}
                      <span>{finished().length}</span>
                      <VxsIcon name="chevron-right" size={12} />
                    </button>
                  </h3>
                  <Show when={!finished().every(readyForReview)}>
                    <VxsIconButton
                      label="Clear finished tasks"
                      title={t("vxs.tasks.clearFinished")}
                      onClick={clearFinished}
                    >
                      <TrashGlyph />
                    </VxsIconButton>
                  </Show>
                </div>
                <Show when={finishedOpen()}>
                  <ul id="vector-bg-tasks-finished" class="vxs-tasks-cards" aria-label="Finished tasks">
                    <For each={finished()}>{(item) => card(item, true)}</For>
                  </ul>
                </Show>
              </section>
            </Show>
          </div>
        </Show>
        <ConnectTaskRows rootID={tasks.rootID()} connections={tasks.capabilities().connections} />
        <Show when={!listed() && !computers()}>
          <div class="vxs-tasks-empty" role="status">
            <p>{t("vxs.tasks.empty")}</p>
            <p>{t("vxs.tasks.emptyLine")}</p>
          </div>
        </Show>
      </div>

      <div class="vxs-tasks-sr" aria-live="polite">
        {announcement()}
      </div>
    </aside>
  )

  return (
    <>
      <Suspense>
        <CloudReader sessionID={tasks.rootID} onReady={(value) => setCloud(() => value)} />
      </Suspense>
      <Show when={portaled()} fallback={view}>
        <Portal mount={document.querySelector("[data-vxs-shell]") ?? undefined}>{view}</Portal>
      </Show>
    </>
  )
}
