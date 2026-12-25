// Watch (SessionTools board, overlay=watch): the live run of Hands.NAME. The holder's card with its controls, then every
// step of the run with its screenshot and click marker. State, controls and labels are today's (computer-holder.ts,
// computer-card-model.ts, session-ui's computer-labels.ts): each step's words are Vector-built, and the model's own
// only ever stand under a step, quieter, with "The agent: …" as their tooltip and their name for a screen reader.
import {
  computerRing,
  agentNote,
  computerRun,
  computerRunTitle,
  computerShot,
  computerStepStatus,
  computerSteps,
} from "@vectordevai/session-ui/computer-labels"
import { isComputerTool } from "@vectordevai/session-ui/message-part-group"
import { Hands } from "@vectordevai/schema/hands"
import type { FilePart, Part, PermissionRequest, ToolPart } from "@vectordevai/sdk/v2"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useI18n } from "@vectordevai/ui/context/i18n"
import { ImagePreview } from "@vectordevai/ui/image-preview"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody } from "@vectordevai/ui/signature/recipes/dialog"
import { useParams } from "@solidjs/router"
import { createMemo, createSignal, For, Index, Match, mergeProps, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { cardModel, type HolderCard, type QueuedCard } from "@/features/background-tasks/computer-card-model"
import { createAppAsk, createClock, createHolder } from "@/features/background-tasks/computer-holder"
import type { ComputerWatchProps } from "@/features/background-tasks/computer-watch"
import { formatDuration } from "@/features/background-tasks/subagent-model"
import { useComputerState } from "@/features/computer/use-computer-state"
import { showToast } from "@/utils/toast"
import { SessionDialog } from "./frame"
import { RunGlyph, type RunState } from "./glyphs"
import { clock } from "./run-clock"

/** The step picture's inside, in px. The marker keeps its size whatever the screenshot's. */
const SHOT = { width: 94, height: 58 }

export function WatchDialog(props: ComputerWatchProps) {
  const language = useLanguage()
  const computer = useComputerState()
  const card = createMemo(() => cardModel(computer?.state(), props.rootID))
  // The run under way. Its count and its time are the desktop's, so the heading of the steps says what the card says.
  const live = () => {
    const current = card()
    return current?.kind === "holder" && current.stop ? current : undefined
  }
  const title = () => language.t("computer.tasks.title", { name: Hands.NAME })
  // The desktop forgets the holder with the end of its run. This window stays open, so it keeps what it showed last.
  const last = createMemo<{ card: HolderCard; title: string } | undefined>((before) => {
    const current = live()
    return current ? { card: current, title: computer?.state()?.holder?.title ?? "" } : before
  })
  /** The start of the run that Stop was pressed for, here. */
  const [stopping, setStopping] = createSignal<number>()
  const end = createMemo<RunEnd | undefined>((before) => {
    const run = last()
    const phase = computer?.state()?.phase
    if (!run || card() || !phase) return
    if (before) return before
    const byYou = stopping() === run.card.startedAt
    const stopped = byYou || phase === "stopped"
    return {
      ...run,
      byYou,
      at: Date.now(),
      card: {
        ...run.card,
        phase: stopped ? "stopped" : "done",
        status: stopped ? "computer.status.stopped" : "computer.status.done",
        step: undefined,
        pause: undefined,
        ask: undefined,
        dot: false,
        stop: false,
        takeOver: false,
        resume: false,
        checkInput: false,
      },
    }
  })
  // When the person took the computer. A window opened later cannot know.
  const pausedAt = createMemo<{ paused: boolean; at?: number }>(
    (before) => {
      const paused = live()?.pause?.key === "computer.pause.control"
      if (paused === before.paused) return before
      return { paused, at: paused ? Date.now() : undefined }
    },
    { paused: live()?.pause?.key === "computer.pause.control" },
  )
  return (
    <SessionDialog name="watch" width={720} maxHeight="86%" title={title()}>
      <VxsDialogBody>
        <Switch>
          <Match when={card()?.kind === "holder" && (card() as HolderCard)}>
            {(holder) => <Holder {...props} card={holder()} onStop={() => setStopping(holder().startedAt)} />}
          </Match>
          <Match when={end()}>{(run) => <Holder {...props} card={run().card} end={run()} />}</Match>
          <Match when={card()?.kind === "queued" && (card() as QueuedCard)}>
            {(queued) => <Queued {...props} card={queued()} />}
          </Match>
        </Switch>
        <Show when={props.run?.()}>
          {(parts) => <Steps parts={parts()} live={live()} end={end()} pausedAt={pausedAt()} />}
        </Show>
      </VxsDialogBody>
    </SessionDialog>
  )
}

/** The run that ended while its window was open: its card as it was, when it ended, and whether Stop here ended it. */
type RunEnd = { card: HolderCard; title: string; at: number; byYou: boolean }

/** What the run is doing, for the card's border and the glyph beside its status. */
function tone(card: HolderCard): RunState {
  if (card.status === "computer.status.needsYou") return "needs"
  if (card.status === "computer.status.paused") return "paused"
  if (card.status === "computer.status.done") return "done"
  return card.stop ? "working" : "stopped"
}

function Holder(props: ComputerWatchProps & { card: HolderCard; end?: RunEnd; onStop?: () => void }) {
  const language = useLanguage()
  const sync = useSync()
  const params = useParams<{ id?: string }>()
  const computer = useComputerState()
  const holder = createHolder(mergeProps(props, { anyFolder: true }))
  // The open conversation or one of its subagents: then there is no other task to open.
  const elsewhere = () => {
    const open = params.id && sync().session.get(params.id)
    return props.card.holder.sessionID === params.id || (open && open.parentID === props.card.holder.sessionID)
      ? undefined
      : (props.end?.title ?? computer?.state()?.holder?.title)
  }
  const app = () => props.card.apps.at(-1)
  const actions = () =>
    holder.t(props.card.actions === 1 ? "computer.tasks.action" : "computer.tasks.actions", {
      count: props.card.actions,
    })
  const ended = () => {
    if (props.end)
      return [
        props.end.byYou ? language.t("vxs.dialogs.watch.stopped") : holder.t(props.card.status),
        formatDuration(props.end.at - props.card.startedAt),
        actions(),
      ].join(" · ")
    const run = computerRun((props.run?.() ?? []).filter((part): part is ToolPart => isComputerTool(part)))
    return [holder.t(props.card.status), ...(run.ms === undefined ? [] : [formatDuration(run.ms)]), actions()].join(
      " · ",
    )
  }
  const tag = () => language.t(props.card.phase === "paused" ? "vxs.dialogs.watch.you" : "vxs.dialogs.watch.live")

  return (
    <article
      data-part="hands"
      data-computer-card="holder"
      data-phase={props.card.phase}
      data-tone={tone(props.card)}
      aria-label={`${holder.t("computer.tasks.title")}, ${holder.t(props.card.status)}`}
    >
      <div data-part="hands-head">
        <VxsIcon name="hands" size={14} />
        <h3>{holder.t("computer.tasks.title")}</h3>
        <span role="status" data-part="hands-status">
          <RunGlyph state={tone(props.card)} />
          {holder.t(props.card.status)}
        </span>
      </div>
      <Show when={elsewhere()}>
        {(title) => (
          <div data-part="hands-from">
            <span title={title()}>{language.t("vxs.dialogs.watch.from", { title: title() })}</span>
            <VxsButton
              kind="ghost"
              size={20}
              title={language.t("vxs.dialogs.watch.openTitle", { title: title() })}
              onClick={() => props.onOpen(props.card.holder)}
            >
              {holder.t("computer.action.openTask")}
            </VxsButton>
          </div>
        )}
      </Show>
      <Switch>
        <Match when={holder.pause()}>
          {(pause) => (
            <>
              <p data-part="hands-line" data-quiet="" data-computer-pause>
                {pause().text}
              </p>
              <Show when={pause().detail}>{(detail) => <p data-part="note">{detail()}</p>}</Show>
            </>
          )}
        </Match>
        <Match when={!props.card.stop}>
          <p data-part="hands-line" data-quiet="">
            {ended()}
          </p>
        </Match>
        <Match when={!props.card.ask && props.card.step}>
          <p data-part="hands-line">{props.card.step}</p>
        </Match>
      </Switch>
      <Show when={props.card.stop}>
        <div data-part="hands-media">
          <Show when={holder.shot()}>
            {(shot) => (
              <Show
                when={shot().image}
                fallback={<p data-part="note">{holder.t("computer.timeline.screenshotRemoved")}</p>}
              >
                {(image) => (
                  <div data-part="hands-shot" role="img" aria-label={[app()?.name, tag()].filter(Boolean).join(", ")}>
                    <img src={image().url} alt="" decoding="async" />
                    <span data-part="hands-tag" data-paused={props.card.phase === "paused" ? "" : undefined}>
                      {tag()}
                    </span>
                  </div>
                )}
              </Show>
            )}
          </Show>
          <div data-part="hands-facts">
            <For each={props.card.apps}>
              {(item) => (
                <span data-part="hands-app">
                  <Show when={item.icon} fallback={<AppGlyph />}>
                    {(icon) => <img src={icon()} alt="" width="12" height="12" />}
                  </Show>
                  {item.name}
                </span>
              )}
            </For>
            <span data-part="hands-meta">
              {[
                formatDuration(holder.now() - props.card.startedAt),
                actions(),
                ...(props.card.waiting > 0
                  ? [holder.t("computer.tasks.waitingCount", { count: props.card.waiting })]
                  : []),
              ].join(" · ")}
            </span>
          </div>
        </div>
      </Show>
      <Switch>
        <Match when={holder.appRequest()}>
          {(request) => (
            <Show when={request().id} keyed>
              {(id) => <AppAsk request={request()} requestID={id} directory={props.card.ask!.directory} />}
            </Show>
          )}
        </Match>
        {/* The pointer ask is answered only by the banner's own Hand over and Not now. */}
        <Match when={props.card.ask?.kind === "pointer" && props.card.ask}>
          {(ask) => <p data-part="hands-line">{ask().title}</p>}
        </Match>
        <Match when={props.card.ask}>
          {(ask) => (
            <>
              <p data-part="hands-line">{ask().title}</p>
              <div data-part="hands-actions">
                <VxsButton size={24} data-computer-review onClick={() => props.onReview(props.card.holder)}>
                  {holder.t("computer.tasks.reviewAsk")}
                </VxsButton>
              </div>
            </>
          )}
        </Match>
      </Switch>
      <Show when={props.card.stop}>
        <div data-part="hands-actions">
          <Show when={holder.desktop && props.card.takeOver}>
            <VxsButton size={24} title={holder.t("vxs.dialogs.watch.takeOverTitle")} onClick={holder.takeOver}>
              {holder.t("computer.action.takeOver")}
            </VxsButton>
          </Show>
          <Show when={holder.desktop && props.card.resume}>
            <VxsButton
              kind="primary"
              size={24}
              title={holder.t("vxs.dialogs.watch.resumeTitle")}
              disabled={!holder.resumeReady()}
              onClick={holder.resume}
            >
              {holder.t("computer.action.resume")}
            </VxsButton>
          </Show>
          <Show when={holder.checkInput()}>
            {(check) => (
              <VxsButton kind="primary" size={24} onClick={() => check()()}>
                {holder.t("computer.action.checkInput")}
              </VxsButton>
            )}
          </Show>
          <VxsButton
            kind="accent"
            size={24}
            title={holder.t("vxs.dialogs.watch.stopTitle")}
            onClick={() => {
              props.onStop?.()
              holder.stop()
            }}
          >
            {holder.t("computer.action.stop")}
          </VxsButton>
        </div>
      </Show>
    </article>
  )
}

/** Deny and Allow (once) for the app ask the holder waits on. The rules are today's (createAppAsk). */
function AppAsk(props: { request: PermissionRequest; requestID: string; directory: string }) {
  const language = useLanguage()
  const ask = createAppAsk(props)
  return (
    <div data-computer-ask={props.requestID}>
      <p data-part="hands-line">{ask.model()?.title ?? language.t("computer.name", { name: Hands.NAME })}</p>
      <Show when={ask.model()?.body}>{(body) => <p data-part="note">{body()}</p>}</Show>
      <For each={ask.model()?.warnings ?? []}>
        {(warning) => (
          <p data-part="note" data-warning="">
            {warning}
          </p>
        )}
      </For>
      <div data-part="hands-actions">
        <VxsButton
          kind="ghost"
          size={24}
          disabled={ask.state.decided}
          onClick={(event: MouseEvent) => ask.decide("reject", event)}
        >
          {language.t("computer.action.deny")}
        </VxsButton>
        <Show when={ask.model()?.kind === "app"}>
          <VxsButton
            kind="primary"
            size={24}
            data-computer-arming={!ask.state.armed ? "true" : undefined}
            disabled={ask.state.decided || !ask.state.armed}
            onClick={(event: MouseEvent) => ask.decide("once", event)}
          >
            {language.t("computer.action.allow")}
          </VxsButton>
        </Show>
      </div>
    </div>
  )
}

/** This conversation waits for the computer: who has it, the way there, and Stop for this wait alone. */
function Queued(props: ComputerWatchProps & { card: QueuedCard }) {
  const language = useLanguage()
  const desktop = useComputerState()?.desktop
  const t = (key: Parameters<typeof language.t>[0], params?: Record<string, string>) =>
    language.t(key, { name: Hands.NAME, ...params })
  return (
    <article data-part="hands" data-computer-card="queued" data-tone="stopped" aria-label={t("computer.tasks.title")}>
      <div data-part="hands-head">
        <VxsIcon name="hands" size={14} />
        <h3>{t("computer.tasks.title")}</h3>
      </div>
      <p data-part="hands-line">{t(props.card.status, { title: props.card.title ?? "" })}</p>
      <div data-part="hands-actions">
        <Show when={props.card.holder}>
          {(holder) => (
            <VxsButton size={24} onClick={() => props.onOpen(holder())}>
              {t("computer.action.openTask")}
            </VxsButton>
          )}
        </Show>
        <Show when={desktop}>
          {(computer) => (
            <VxsButton
              kind="accent"
              size={24}
              onClick={() =>
                void computer()
                  .command("stop-session", { sessionID: props.rootID })
                  .catch(() => showToast({ variant: "error", title: language.t("common.requestFailed") }))
              }
            >
              {t("computer.action.stop")}
            </VxsButton>
          )}
        </Show>
      </div>
    </article>
  )
}

type Row = {
  part: ToolPart
  /** The step in today's words, for the tooltip and the picture. */
  label: string
  text: string
  state: ReturnType<typeof computerSteps>[number]["state"]
  first: boolean
}

function Steps(props: { parts: Part[]; live?: HolderCard; end?: RunEnd; pausedAt: { paused: boolean; at?: number } }) {
  const language = useLanguage()
  const ui = useI18n()
  const dialog = useDialog()
  const t: Parameters<typeof computerSteps>[1] = (key, params) => ui.t(key, { name: Hands.NAME, ...params })
  const tools = createMemo(() => props.parts.filter((part): part is ToolPart => isComputerTool(part)))
  const card = () => props.live ?? props.end?.card
  // The run's clock starts with the run, or with its first step when the desktop no longer says.
  const start = createMemo(() => {
    const first = Math.min(
      ...tools().flatMap((part) => (part.state.status === "pending" ? [] : [part.state.time.start])),
    )
    return Math.min(first, card()?.startedAt ?? first)
  })
  const time = (part: ToolPart) => {
    if (part.state.status === "pending" || part.state.status === "running") return language.t("vxs.dialogs.watch.now")
    return clock(part.state.time.start - start())
  }
  // The agent's last note says what it is doing now, so it stands under the heading; earlier ones stay in their place.
  const note = createMemo(() => props.parts.findLast((part) => !isComputerTool(part) && noteText(part)))
  const latest = createMemo(() => tools().findLast((part) => computerShot(part)?.image))
  const preview = (part: ToolPart, image: FilePart, label: string) =>
    // Over this window, not in its place: closing the picture comes back to the run.
    dialog.push(() => (
      <ImagePreview src={image.url} alt={label}>
        <Show when={computerRing(part)}>
          {(ring) => (
            <svg
              data-slot="computer-ring"
              data-x={ring().x}
              data-y={ring().y}
              viewBox={`0 0 ${ring().width} ${ring().height}`}
              aria-hidden="true"
            >
              <circle cx={ring().x} cy={ring().y} r={Math.max(ring().width, ring().height) * 0.015} />
            </svg>
          )}
        </Show>
      </ImagePreview>
    ))
  const now = createClock(() => !!props.live)
  const heading = () => {
    const run = card()
    if (!run) return computerRunTitle(tools(), t)
    const count = run.actions
    return [
      Hands.NAME,
      computerRun(tools()).apps.join(", "),
      t(count === 1 ? "ui.tool.computer.actions.one" : "ui.tool.computer.actions.other", { count }),
      formatDuration((props.end?.at ?? now()) - run.startedAt),
    ]
      .filter(Boolean)
      .join(" · ")
  }
  // The heading names the app, so a run in one app does not repeat it at every step.
  const place = createMemo(() => {
    const apps = computerRun(tools()).apps
    return apps.length === 1 ? language.t("vxs.dialogs.watch.inApp", { app: apps[0]! }) : undefined
  })
  const short = (label: string) => {
    const end = place()
    return end && label.endsWith(end) ? label.slice(0, -end.length) : label
  }
  // Take over and Stop end the list with the person's own row, in the place of the step they cut short.
  const closing = () => {
    if (props.end?.byYou) return { state: "stopped" as const, at: props.end.at }
    if (props.pausedAt.paused) return { state: "paused" as const, at: props.pausedAt.at }
  }
  const rows = (part: Part): Row[] => {
    if (!isComputerTool(part)) return []
    const steps = computerSteps((part as ToolPart).state, t).map((step) => ({
      ...step,
      // A call that runs has no result to name yet; the desktop says what it does right now.
      label: (step.state === "running" && props.live?.phase === "working" && props.live.step) || step.label,
    }))
    // One call that does the same thing several times, such as four Tabs, is one line.
    const same = (index: number) => {
      const before = steps[index - 1]
      return before?.label === steps[index]!.label && before.state === steps[index]!.state
    }
    return steps.flatMap((step, index) => {
      if (same(index) || (closing() && (step.state === "running" || step.state === "stopped"))) return []
      const next = steps.findIndex((_, at) => at > index && !same(at))
      const count = (next === -1 ? steps.length : next) - index
      const said = (label: string) =>
        count > 1 ? language.t("vxs.dialogs.watch.times", { step: label, count }) : label
      return [
        {
          part: part as ToolPart,
          label: said(step.label),
          text: said(short(step.label)),
          state: step.state,
          first: index === 0,
        },
      ]
    })
  }

  return (
    <section data-part="steps" aria-label={language.t("vxs.dialogs.watch.steps")}>
      <div data-part="steps-head">
        <VxsIcon name="hands" size={14} />
        <span>{heading()}</span>
      </div>
      <Show when={note()}>
        {(part) => <p data-part="steps-note">{t("ui.tool.computer.agent", { text: noteText(part()) })}</p>}
      </Show>
      <ol>
        <Index each={props.parts}>
          {(part) => (
            <Show
              when={isComputerTool(part())}
              fallback={
                <Show when={part().id !== note()?.id && noteText(part())}>
                  {(text) => <li data-part="step-note">{t("ui.tool.computer.agent", { text: text() })}</li>}
                </Show>
              }
            >
              <Index each={rows(part())}>
                {(row) => (
                  <li data-part="step" data-state={row().state}>
                    <Shot
                      from={row().first ? (row().state === "running" ? latest() : row().part) : undefined}
                      marker={row().state !== "running"}
                      label={row().label}
                      onOpen={preview}
                      t={t}
                    />
                    <RunGlyph state={row().state} />
                    <div data-part="step-text">
                      <div data-part="step-label" title={row().label}>
                        {row().text}
                        <Show when={computerStepStatus(row().state, t)}>
                          {(status) => <span data-part="step-status"> · {status()}</span>}
                        </Show>
                      </div>
                      <Show when={row().first && intent(row().part)}>
                        {(text) => (
                          <div
                            data-part="step-sub"
                            title={t("ui.tool.computer.agent", { text: text() })}
                            aria-label={t("ui.tool.computer.agent", { text: text() })}
                            role="note"
                          >
                            {text()}
                          </div>
                        )}
                      </Show>
                    </div>
                    <span data-part="time">{time(row().part)}</span>
                  </li>
                )}
              </Index>
            </Show>
          )}
        </Index>
        <Show when={closing()}>
          {(row) => {
            const label = () =>
              language.t(row().state === "paused" ? "vxs.dialogs.watch.paused" : "vxs.dialogs.watch.stopped")
            return (
              <li data-part="step" data-state={row().state}>
                <Shot from={latest()} label={label()} onOpen={preview} t={t} />
                <RunGlyph state={row().state} />
                <div data-part="step-text">
                  <div data-part="step-label">{label()}</div>
                  <div data-part="step-sub">
                    {language.t(
                      row().state === "paused" ? "vxs.dialogs.watch.pausedNote" : "vxs.dialogs.watch.stoppedNote",
                    )}
                  </div>
                </div>
                <Show when={row().at}>{(at) => <span data-part="time">{clock(at() - start())}</span>}</Show>
              </li>
            )
          }}
        </Show>
      </ol>
    </section>
  )
}

const noteText = (part: Part) => (part.type === "text" || part.type === "reasoning" ? agentNote(part.text) : "")

const intent = (part: ToolPart) =>
  part.state.status === "completed" || part.state.status === "running" ? agentNote(part.state.metadata?.intent) : ""

/** A step's screenshot with the click marker. The step under way shows the last one taken, without its marker. */
function Shot(props: {
  from: ToolPart | undefined
  marker?: boolean
  label: string
  onOpen: (part: ToolPart, image: FilePart, label: string) => void
  t: Parameters<typeof computerSteps>[1]
}) {
  const shot = () => (props.from ? computerShot(props.from) : undefined)
  const ring = () => (props.marker && props.from ? computerRing(props.from) : undefined)
  const scale = (frame: { width: number; height: number }) =>
    Math.min(SHOT.width / frame.width, SHOT.height / frame.height)
  return (
    <Show
      when={shot()?.image}
      fallback={
        <span data-part="step-shot" data-empty="">
          {shot()?.removed ? props.t("ui.tool.computer.screenshotRemoved") : ""}
        </span>
      }
    >
      {(image) => (
        <button
          type="button"
          data-part="step-shot"
          aria-label={`${props.t("ui.tool.computer.viewScreenshot")}: ${props.label}`}
          onClick={() => props.onOpen(props.from!, image(), props.label)}
        >
          <img src={image().url} alt="" decoding="async" />
          <Show when={ring()}>
            {(at) => (
              <svg viewBox={`0 0 ${at().width} ${at().height}`} aria-hidden="true" data-part="step-marker">
                <circle
                  cx={at().x}
                  cy={at().y}
                  r={5.25 / scale(at())}
                  style={{ "stroke-width": String(1.5 / scale(at())) }}
                />
              </svg>
            )}
          </Show>
        </button>
      )}
    </Show>
  )
}

/** The board's own mark for an app without an icon; no other icon in the set is this one. */
const AppGlyph = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="7" y="7" width="10" height="10" rx="2.5" />
    <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
  </svg>
)
