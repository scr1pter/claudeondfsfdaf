// "Review {name}" (Workflows board, surface=review): everything today's review sheet shows about one agent's isolated
// work, and what can be done with it. NewLayout picks the agent and keeps its record fresh; the sheet stays on the
// agent it was opened for, whatever that list does. The rules for merging are in actions.ts.
import { Dialog } from "@kobalte/core/dialog"
import {
  batch,
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { agentReviewCopy, agentRuntimeLabel } from "@/features/agents/agent-runtime-copy"
import { ExternalAgentTranscript } from "@/features/agents/external-agent-transcript"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import { useFrameContext } from "@/signature/frame/frame-context"
import type { OverlayProps } from "@/signature/registry/overlays"
import { desktopErrorText } from "@/utils/desktop-error"
import {
  discardAll,
  finish,
  readAgain,
  branchAsked,
  mergeAll,
  mergeApproved,
  openPullRequest,
  pendingStep,
  report,
  reviewNote,
  readTarget,
  SECOND_PRESS_MS,
  reviewRecord,
  setReviewNote,
  watchReview,
  type ReviewStep,
  type Target,
} from "./actions"
import { Nothing, ReadOnlyDiff, SelectiveDiff } from "./diff"
import { ApprovedGlyph, ChevronGlyph, NeedsGlyph } from "./glyphs"
import { approvedLabel, intoLabel } from "./labels"
import {
  changesOf,
  checksOf,
  comparable,
  costLabel,
  diffStats,
  elapsedSeconds,
  isClosed,
  isInPlace,
  isWorking,
  sameChanges,
  webLink,
  type Changes,
} from "./model"
import { ActionButton, ReviewClose, ReviewModal, ReviewNoteLine } from "./parts"
import { createApprovals } from "./selection"

type Agent = ParallelWorkspaceRecord
type Mode = "agent" | "main" | "split"
type Confirmed = Exclude<ReviewStep, "selection">
const MODES: Mode[] = ["agent", "main", "split"]

/** Today's time to answer "Confirm …", and the shortest time that counts as a second press, not a double click. */
const CONFIRM_MS = 3500
const REFRESHED_MS = 2_000

export function ReviewSheet(props: OverlayProps) {
  const ctx = useFrameContext()
  const [id, setID] = createSignal(ctx.bridge.workspaces.selected()?.id ?? "")
  const live = createMemo(() => reviewRecord(ctx.bridge, id()))
  // One failed list empties the bridge's records for a moment. The sheet then keeps the last one and offers nothing.
  const record = createMemo<Agent | undefined>((last) => live() ?? (last?.id === id() ? last : undefined))
  let panel: HTMLElement | undefined

  return (
    <ReviewModal kind="sheet" close={props.close} ref={(element) => (panel = element)}>
      <Show
        when={record()}
        fallback={
          <>
            <header class="vxs-rv-head">
              <div>
                <Dialog.Title>{ctx.t("vxs.review.titleNone")}</Dialog.Title>
              </div>
              <ReviewClose label={ctx.t("vxs.review.close")} />
            </header>
            <div class="vxs-rv-scroll">
              <Nothing card>{ctx.t("vxs.review.missing")}</Nothing>
            </div>
          </>
        }
      >
        {(shown) => (
          <Review
            record={shown()}
            missing={!live()}
            panel={() => panel}
            close={props.close}
            pick={(next) => {
              setID(next)
              ctx.bridge.workspaces.select(next)
              void readAgain(ctx.bridge, next)
            }}
          />
        )}
      </Show>
    </ReviewModal>
  )
}

function Review(props: {
  record: Agent
  missing: boolean
  panel: () => HTMLElement | undefined
  close: () => void
  pick: (id: string) => void
}) {
  const ctx = useFrameContext()
  const t = ctx.t
  const ids = {
    compare: createUniqueId(),
    summary: createUniqueId(),
    checks: createUniqueId(),
    log: createUniqueId(),
    selective: createUniqueId(),
  }
  const id = createMemo(() => props.record.id)
  const changes = createMemo(() => changesOf(props.record), undefined, { equals: sameChanges })
  const stats = createMemo(() => diffStats(changes().diff))
  const validation = () => checksOf(props.record)
  const working = createMemo(() => isWorking(props.record))
  const closed = createMemo(() => isClosed(props.record))
  const inPlace = createMemo(() => isInPlace(props.record))
  const external = createMemo(() => props.record.runtime !== "vector")
  const copy = createMemo(() =>
    agentReviewCopy(props.record.runtime, { running: working(), resumable: !!props.record.externalSessionId }),
  )
  const approvals = createApprovals(id, changes)
  const step = () => pendingStep(id())
  createRenderEffect(on(id, (shown) => onCleanup(watchReview(shown))))
  /** Nothing can be sent for this agent now. */
  const locked = () => props.missing || closed() || working() || !!step()

  const model = () =>
    ctx.bridge.launcher.model
      .list()
      .find((item) => item.id === props.record.model && item.provider.id === props.record.provider)?.name ??
    props.record.model
  // Where a merge goes, named before it happens. Read again for each question, as a checkout elsewhere changes it.
  const [target, setTarget] = createSignal<Target & { id: string }>()
  const readBranch = async () => {
    const owner = id()
    const read = await readTarget(() => ctx.bridge.workspaces.branch(owner))
    if (owner === id()) setTarget({ id: owner, ...read })
  }
  createEffect(on(id, () => void readBranch()))
  const named = () => (target()?.id === id() ? target() : undefined)
  const goesTo = () => {
    if (props.record.swarmRole === "worker") return t("vxs.review.intoRun")
    return intoLabel(t, props.record.sourcePath, named()?.branch)
  }
  const otherBranch = () => {
    const note = reviewNote(id())
    return !!note && "key" in note && note.key === "vxs.review.branchChanged"
  }
  const files = (count: number) => t(count === 1 ? "vxs.review.fileOne" : "vxs.review.fileMany", { count })

  // Confirming: the second press counts only for the same action, agent and diff as the first.
  const [armed, setArmed] = createSignal<{ step: Confirmed; id: string; shown: Changes }>()
  let ready = false
  /** A question that new changes took away: the press on its way was meant for the old changes, so it does nothing. */
  let withdrawn: Confirmed | undefined
  let timers: ReturnType<typeof setTimeout>[] = []
  const disarm = () => {
    timers.forEach(clearTimeout)
    timers = []
    ready = false
    withdrawn = undefined
    setArmed(undefined)
  }
  onCleanup(disarm)
  createEffect(
    on([id, changes], (_, before) => {
      const question = armed()
      if (!before || !question) return
      disarm()
      if (before[0] !== id()) return
      setReviewNote(id(), { key: "vxs.review.changed", tone: "warning" })
      withdrawn = question.step
      timers = [setTimeout(disarm, CONFIRM_MS)]
    }),
  )
  const act = { pullRequest: openPullRequest, discard: discardAll }
  const confirm = (next: Confirmed) => {
    if (withdrawn === next) return disarm()
    const current = armed()
    if (current?.step !== next) {
      disarm()
      // That the changes are new stays on screen until something is done with them.
      const note = reviewNote(id())
      // So does what the desktop asked before it removes: that is what the next presses answer.
      // And its question about the branch, for the merge that asked.
      const kept = branchAsked(id(), next) || (note && "key" in note && note.key === "vxs.review.changed")
      if (next !== "remove" && !kept) setReviewNote(id())
      setArmed({ step: next, id: id(), shown: changes() })
      const question = armed()
      const wait = () => {
        timers = [setTimeout(() => (ready = true), SECOND_PRESS_MS), setTimeout(disarm, CONFIRM_MS)]
      }
      if (next !== "merge") return wait()
      // Its answer counts from when the branch is named.
      setTarget(undefined)
      void readBranch().then(() => armed() === question && wait())
      return
    }
    if (!ready) return
    disarm()
    if (next === "remove")
      return void finish(ctx.bridge, current.id).then((removed) => (removed ? props.close() : keepFocus()))
    const done =
      next === "merge"
        ? mergeAll(ctx.bridge, current.id, current.shown, named())
        : act[next](ctx.bridge, current.id, current.shown)
    void done.then(() => {
      keepFocus()
      // The desktop asked about the branch: the next press answers it.
      if (next === "merge" && current.id === id() && !armed() && branchAsked(id(), next)) confirm(next)
    })
  }
  const mergeSelected = async () => {
    const owner = id()
    const chosen = approvals.chosen()
    disarm()
    if (await mergeApproved(ctx.bridge, owner, chosen.selection, chosen.keys, named()))
      approvals.forget(owner, chosen.keys)
    // Until it is read again the button is off: after a refusal the line below names the new branch first.
    setTarget(undefined)
    void readBranch()
    keepFocus()
  }
  // The pressed button may be gone: the keyboard then stays in the sheet, so Escape and Tab still work.
  const keepFocus = () =>
    requestAnimationFrame(() => {
      const panel = props.panel()
      if (panel?.isConnected && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
    })
  createEffect(on([working, closed], keepFocus, { defer: true }))

  // The main working tree's own diff, read when a view first needs it, again for another agent and on Refresh main.
  const [mode, setMode] = createSignal<Mode>("agent")
  const [main, setMain] = createSignal<{ state: "loading" | "failed" | "ready"; diff: string; reason?: string }>({
    state: "loading",
    diff: "",
  })
  let asked = 0
  const readMain = async () => {
    const turn = ++asked
    setMain((value) => ({ state: "loading", diff: value.diff }))
    // Without the agent the bridge has no folder to read, and answers as if nothing had changed there.
    if (props.missing) return setMain({ state: "failed", diff: "" })
    const next = await ctx.bridge.workspaces.mainDiff(id()).then(
      (value) => ({ state: "ready" as const, diff: value }),
      (error: unknown) => ({ state: "failed" as const, diff: "", reason: desktopErrorText(error, "") }),
    )
    if (turn === asked) setMain(next)
  }
  // The agent's turn can have changed that tree.
  createEffect(on(working, () => mode() !== "agent" && void readMain(), { defer: true }))
  createEffect(
    on(
      id,
      () => {
        asked++
        batch(() => {
          setMode("agent")
          setMain({ state: "loading", diff: "" })
        })
      },
      { defer: true },
    ),
  )
  // An unchanged tree looks the same after a read, which is often over at once: the button says that it was read.
  const [refreshed, setRefreshed] = createSignal(false)
  let settle: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(settle))
  const refreshMain = async () => {
    clearTimeout(settle)
    setRefreshed(false)
    const owner = id()
    await readMain()
    if (owner !== id() || main().state !== "ready") return
    setRefreshed(true)
    clearTimeout(settle)
    settle = setTimeout(() => setRefreshed(false), REFRESHED_MS)
  }
  createEffect(on(id, () => setRefreshed(false), { defer: true }))
  const show = (next: Mode) => {
    const before = mode()
    setMode(next)
    if (before === "agent" && next !== "agent") void readMain()
  }

  const Main = () => (
    <Show
      when={main().diff.trim()}
      fallback={
        <Nothing card role="status">
          {t(
            main().state === "loading"
              ? "vxs.review.mainLoading"
              : main().state === "failed"
                ? "vxs.review.mainFailed"
                : props.record.isolation === "git-worktree"
                  ? "vxs.review.mainNone"
                  : "vxs.review.mainNoneCopy",
          )}
          <Show when={main().reason}>{(reason) => ` ${reason()}`}</Show>
          <Show when={main().state === "failed"}>
            <VxsButton
              size={24}
              onClick={() => {
                void readMain()
                keepFocus()
              }}
            >
              {t("vxs.review.mainAgain")}
            </VxsButton>
          </Show>
        </Nothing>
      }
    >
      <ReadOnlyDiff changes={{ diff: main().diff, changedFiles: [] }} label={t("vxs.review.mainTree")} />
    </Show>
  )

  return (
    <>
      <header class="vxs-rv-head">
        <div>
          <div class="vxs-rv-title">
            <Dialog.Title title={props.record.name}>{t("vxs.review.title", { name: props.record.name })}</Dialog.Title>
            <Status status={closed() ? props.record.status : (props.record.live ?? props.record.status)} />
          </div>
          <Dialog.Description title={props.record.gitBranch}>
            {[
              copy().label,
              props.record.isolation === "git-worktree" ? props.record.gitBranch : t("vxs.review.copy"),
              model(),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Dialog.Description>
        </div>
        <ReviewClose label={t("vxs.review.close")} />
      </header>

      <div class="vxs-rv-scroll">
        <div class="vxs-rv-tiles">
          <Tile label={t("vxs.review.files")} value={String(props.record.changedFilesCount)} />
          <Tile label={t("vxs.review.added")} value={`+${stats().added}`} tone="add" />
          <Tile label={t("vxs.review.removed")} value={`−${stats().removed}`} tone="del" />
          <Tile label={t("vxs.review.risk")} value={t(`vxs.review.risk.${props.record.riskLevel}`)} />
        </div>

        <Compare id={ids.compare} current={props.record} pick={props.pick} files={files} />

        <Show when={props.record.error && noteText(id()) !== props.record.error}>
          <div class="vxs-rv-error">{props.record.error}</div>
        </Show>

        <Show when={props.record.finalSummary}>
          <section class="vxs-rv-card vxs-rv-section" aria-labelledby={ids.summary}>
            <h3 id={ids.summary} data-quiet="">
              {t("vxs.review.summary")}
            </h3>
            <p class="vxs-rv-summary">{props.record.finalSummary}</p>
          </section>
        </Show>

        <Show when={props.record.validationReport}>
          {(report) => (
            <section class="vxs-rv-card vxs-rv-section" aria-labelledby={ids.checks}>
              <div class="vxs-rv-section-head">
                <h3 id={ids.checks}>{t("vxs.review.validation")}</h3>
                <span data-tone={validation()}>{t(`vxs.review.validation.${validation()}`)}</span>
              </div>
              <Show when={report().checks.length}>
                <ul class="vxs-rv-checks" aria-label={t("vxs.review.validation.list")}>
                  <For each={report().checks}>
                    {(check) => (
                      <li>
                        <span class="vxs-rv-dot" data-tone={check.status} aria-hidden="true" />
                        <span>
                          {check.label}
                          <span class="vxs-rv-sr">, {t(`vxs.review.check.${check.status}`)}</span>
                        </span>
                        <code>{check.command}</code>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </section>
          )}
        </Show>

        <Show when={external() && props.record.turns?.length}>
          <div class="vxs-rv-transcript">
            <ExternalAgentTranscript
              turns={props.record.turns ?? []}
              runtimeLabel={copy().label}
              ownership={copy().ownership}
            />
          </div>
        </Show>

        <Activity
          id={ids.log}
          label={copy().activityLabel}
          logs={props.record.logs}
          terminal={props.record.terminalOutput}
          open={external() && working() && !props.record.turns?.length}
        />

        <div class="vxs-rv-modes">
          <div
            role="radiogroup"
            aria-label={t("vxs.review.modes")}
            onKeyDown={(event) => {
              const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
              if (!move) return
              event.preventDefault()
              const next = MODES[(MODES.indexOf(mode()) + move + MODES.length) % MODES.length]!
              show(next)
              event.currentTarget.querySelector<HTMLElement>(`[data-mode="${next}"]`)?.focus()
            }}
          >
            <For each={MODES}>
              {(item) => (
                <button
                  type="button"
                  role="radio"
                  data-mode={item}
                  aria-checked={mode() === item}
                  tabIndex={mode() === item ? 0 : -1}
                  onClick={() => show(item)}
                >
                  {t(`vxs.review.mode.${item}`)}
                </button>
              )}
            </For>
          </div>
          <Show when={mode() !== "agent"}>
            <VxsButton kind="ghost" size={24} class="vxs-rv-refresh" onClick={() => void refreshMain()}>
              {t(
                main().state === "loading"
                  ? "vxs.review.refreshingMain"
                  : refreshed()
                    ? "vxs.review.refreshedMain"
                    : "vxs.review.refreshMain",
              )}
            </VxsButton>
          </Show>
        </div>

        <Show when={mode() === "agent"}>
          <section class="vxs-rv-card vxs-rv-selective" aria-labelledby={ids.selective}>
            <div class="vxs-rv-selective-head">
              <div>
                <h3 id={ids.selective}>{t("vxs.review.selective")}</h3>
                <p>{t("vxs.review.selectiveLine")}</p>
              </div>
              <span role="status">{approvedLabel(t, approvals.count())}</span>
              <ActionButton
                size={24}
                class="vxs-rv-merge-approved"
                title={named() && goesTo()}
                off={locked() || inPlace() || !named() || !approvals.count().approved}
                press={() => void mergeSelected()}
              >
                {t(step() === "selection" ? "vxs.review.merging" : "vxs.review.mergeApproved")}
              </ActionButton>
            </div>
            <Show when={approvals.files().length} fallback={<Nothing>{t("vxs.review.noDiff")}</Nothing>}>
              <SelectiveDiff
                files={approvals.files()}
                approved={approvals.approved()}
                onToggle={approvals.toggle}
                locked={locked()}
              />
            </Show>
          </section>
        </Show>
        <Show when={mode() === "main"}>
          <div class="vxs-rv-main">
            <Main />
          </div>
        </Show>
        <Show when={mode() === "split"}>
          <div class="vxs-rv-main" data-split="">
            <ReadOnlyDiff changes={changes()} label={t("vxs.review.agentTree")} />
            <Main />
          </div>
        </Show>
      </div>

      <Show when={external() && !closed()}>
        <FollowUp record={props.record} copy={copy()} working={working()} missing={props.missing} />
      </Show>

      <ReviewNoteLine
        id={id()}
        retry={() => void readAgain(ctx.bridge, id()).then(keepFocus)}
        fallback={
          <Show when={props.missing}>
            <div class="vxs-rv-note" data-tone="warning" role="status">
              {t("vxs.review.missingNow")}
            </div>
          </Show>
        }
      />

      <Show when={inPlace() && !closed() && !reviewNote(id())}>
        <div class="vxs-rv-note" role="status">
          {t("vxs.review.inPlace")}
        </div>
      </Show>
      {/* A group shares one folder: discarding one member leaves its edits there, and the desktop says so. */}
      <Show when={props.record.mergeState === "discarded" && props.record.teamId && props.record.lastAction}>
        <div class="vxs-rv-note" role="status">
          {props.record.lastAction}
        </div>
      </Show>

      <Show when={armed()?.step === "remove" && !inPlace()}>
        <div class="vxs-rv-note" role="status">
          {t("vxs.review.removeLine", { folder: props.record.isolatedPath })}
        </div>
      </Show>
      <Show when={armed()?.step === "pullRequest" && props.record.skipsCommitCheck}>
        <div class="vxs-rv-note" role="status">
          {t("vxs.review.skipsCheck")}
        </div>
      </Show>
      <Show when={(armed()?.step === "merge" || otherBranch()) && named()}>
        <div class="vxs-rv-note" role="status">
          {goesTo()}
        </div>
      </Show>

      <footer class="vxs-rv-foot">
        <Show
          when={external()}
          fallback={
            <ActionButton
              kind="ghost"
              title={t("vxs.review.openVectorTip")}
              off={props.missing}
              press={() => ctx.bridge.open.workspace(id())}
            >
              {t("vxs.review.openVector")}
            </ActionButton>
          }
        >
          <VxsButton
            kind="ghost"
            onClick={() => {
              if (!step()) setReviewNote(id())
              void readAgain(ctx.bridge, id())
            }}
          >
            {copy().refreshActivityLabel}
          </VxsButton>
        </Show>
        <Show when={working()}>
          <ActionButton
            kind="danger"
            off={props.missing}
            press={() => void report(ctx.bridge, id(), () => ctx.bridge.workspaces.stop(id()))}
          >
            {copy().stopLabel}
          </ActionButton>
        </Show>
        <Show when={webLink(props.record.pullRequestUrl)}>
          {(url) => (
            <a class="vxs-rv-link" href={url()} target="_blank" rel="noopener noreferrer" title={url()}>
              {t("vxs.review.viewPr")}
            </a>
          )}
        </Show>
        <Show when={webLink(props.record.previewUrl)}>
          {(url) => (
            <a class="vxs-rv-link" href={url()} target="_blank" rel="noreferrer" title={url()}>
              {t("vxs.review.viewPreview")}
            </a>
          )}
        </Show>
        <span class="vxs-rv-space" />
        <Show when={inPlace() && !closed() && !working()}>
          <ActionButton
            kind="primary"
            title={t("vxs.review.doneTip")}
            off={props.missing || !!step()}
            press={() => void finish(ctx.bridge, id()).then((done) => done && props.close())}
          >
            {t("vxs.review.done")}
          </ActionButton>
        </Show>
        {/* Not for a discarded one: its folder is gone, or it is the folder its group still works in. */}
        <Show when={props.record.mergeState === "merged" && !props.record.swarmRunId}>
          <ActionButton
            kind={armed()?.step === "remove" ? "danger" : undefined}
            title={t("vxs.review.removeTip")}
            off={props.missing || !!step()}
            press={() => confirm("remove")}
          >
            {t(armed()?.step === "remove" ? "vxs.review.confirmRemove" : "vxs.review.remove")}
          </ActionButton>
        </Show>
        <Show when={!inPlace() && !closed() && !working()}>
          <Show when={props.record.isolation === "git-worktree" && !props.record.pullRequestUrl}>
            <ActionButton
              off={locked() || !props.record.changedFilesCount || ctx.bridge.workspaces.busy()}
              press={() => confirm("pullRequest")}
            >
              {t(
                step() === "pullRequest"
                  ? "vxs.review.openingPr"
                  : armed()?.step === "pullRequest"
                    ? "vxs.review.confirmPr"
                    : "vxs.review.openPr",
              )}
            </ActionButton>
          </Show>
          <ActionButton
            kind={armed()?.step === "discard" ? "danger" : "ghost"}
            off={locked()}
            press={() => confirm("discard")}
          >
            {t(
              step() === "discard"
                ? "vxs.review.discarding"
                : armed()?.step === "discard"
                  ? "vxs.review.confirmDiscard"
                  : "vxs.review.discard",
            )}
          </ActionButton>
          <ActionButton
            kind="primary"
            data-vector-merge-action=""
            off={locked() || !props.record.changedFilesCount || ctx.bridge.workspaces.busy()}
            press={() => confirm("merge")}
          >
            {t(
              step() === "merge"
                ? "vxs.review.merging"
                : armed()?.step === "merge"
                  ? "vxs.review.confirmMerge"
                  : "vxs.review.mergeAll",
            )}
          </ActionButton>
        </Show>
      </footer>
    </>
  )
}

const noteText = (id: string) => {
  const note = reviewNote(id)
  return note && "text" in note ? note.text : undefined
}

function Status(props: { status: Agent["status"] | NonNullable<Agent["live"]> }) {
  const ctx = useFrameContext()
  const tone = () => {
    if (props.status === "needs review" || props.status === "waiting for approval") return "needs"
    if (props.status === "merged" || props.status === "complete") return "ready"
    if (props.status === "failed") return "failed"
    return props.status === "discarded" || props.status === "stopped" ? "quiet" : "running"
  }
  return (
    <span class="vxs-rv-status" role="status">
      <span data-tone={tone()} aria-hidden="true">
        <Show when={tone() === "needs"}>
          <NeedsGlyph />
        </Show>
        <Show when={tone() === "ready"}>
          <ApprovedGlyph size={10} />
        </Show>
        <Show when={tone() !== "needs" && tone() !== "ready"}>
          <span />
        </Show>
      </span>
      <span>{ctx.t(`vxs.review.status.${props.status}`)}</span>
    </span>
  )
}

const Tile = (props: { label: string; value: string; tone?: "add" | "del" }) => (
  <div class="vxs-rv-tile">
    <div>{props.label}</div>
    <div data-tone={props.tone}>{props.value}</div>
  </div>
)

function Compare(props: { id: string; current: Agent; pick: (id: string) => void; files: (count: number) => string }) {
  const ctx = useFrameContext()
  // By id: every poll brings new records, and a card must keep its place under the keyboard.
  const results = createMemo(() =>
    comparable(ctx.bridge.parallelRecords().map((record) => reviewRecord(ctx.bridge, record.id) ?? record)),
  )
  const order = createMemo(() => results().map((record) => record.id), undefined, {
    equals: (left, right) => left.join() === right.join(),
  })
  return (
    <Show when={order().length > 1}>
      <section class="vxs-rv-card vxs-rv-compare" aria-labelledby={props.id}>
        <div class="vxs-rv-compare-head">
          <div>
            <h3 id={props.id}>{ctx.t("vxs.review.compare")}</h3>
            <p>{ctx.t("vxs.review.compareLine")}</p>
          </div>
          <span>{ctx.t("vxs.review.results", { count: order().length })}</span>
        </div>
        <div class="vxs-rv-results">
          <For each={order()}>
            {(id) => {
              const record = createMemo<Agent>((last) => results().find((item) => item.id === id) ?? last!)
              const stats = createMemo(() => diffStats(record().diff))
              const checks = () => checksOf(record())
              const risk = () => ctx.t("vxs.review.riskOf", { level: ctx.t(`vxs.review.risk.${record().riskLevel}`) })
              const runtime = () => agentRuntimeLabel(record().runtime)
              return (
                <button
                  type="button"
                  class="vxs-rv-result"
                  aria-current={id === props.current.id ? "true" : "false"}
                  aria-label={[
                    record().name,
                    runtime(),
                    ctx.t(`vxs.review.checks.${checks()}`),
                    props.files(record().changedFilesCount),
                    risk(),
                  ].join(", ")}
                  onClick={() => id !== props.current.id && props.pick(id)}
                >
                  <span class="vxs-rv-result-head">
                    <span>{runtime()}</span>
                    <span class="vxs-rv-dot" data-tone={checks()} aria-hidden="true" />
                  </span>
                  <span class="vxs-rv-result-name">{record().name}</span>
                  <span class="vxs-rv-result-facts">
                    <span>{props.files(record().changedFilesCount)}</span>
                    <span>{elapsedSeconds(record())}s</span>
                    <span data-tone="add">+{stats().added}</span>
                    <span data-tone="del">−{stats().removed}</span>
                    <span>{risk()}</span>
                    <span>{costLabel(record())}</span>
                  </span>
                </button>
              )
            }}
          </For>
        </div>
      </section>
    </Show>
  )
}

function Activity(props: { id: string; label: string; logs: string[]; terminal: string[]; open: boolean }) {
  const ctx = useFrameContext()
  const [toggled, setToggled] = createSignal<boolean>()
  const open = () => toggled() ?? props.open
  const events = () => props.logs.length + props.terminal.length
  return (
    <Show when={events()}>
      <section class="vxs-rv-card vxs-rv-activity">
        <button type="button" aria-expanded={open()} aria-controls={props.id} onClick={() => setToggled(!open())}>
          <span>{props.label}</span>
          <span>{ctx.t(events() === 1 ? "vxs.review.eventOne" : "vxs.review.eventMany", { count: events() })}</span>
          <span class="vxs-rv-chevron" aria-hidden="true">
            <ChevronGlyph />
          </span>
        </button>
        <Show when={open()}>
          <div id={props.id} class="vxs-rv-log" role="group" tabIndex={0} aria-label={props.label}>
            <For each={[...props.logs.slice(0, 40), ...props.terminal.slice(0, 80)]}>{(line) => <div>{line}</div>}</For>
          </div>
        </Show>
      </section>
    </Show>
  )
}

/** A message to an agent that runs on the person's own tools. */
function FollowUp(props: {
  record: Agent
  copy: ReturnType<typeof agentReviewCopy>
  working: boolean
  missing: boolean
}) {
  const ctx = useFrameContext()
  const draft = () => ctx.bridge.workspaces.draft(props.record.id)
  const resting = () => props.working || ctx.bridge.workspaces.sending()
  const held = () => resting() || props.missing || !!pendingStep(props.record.id)
  const send = () => {
    const id = props.record.id
    if (held() || !draft().trim()) return
    void report(ctx.bridge, id, () => ctx.bridge.workspaces.sendDraft(id))
  }
  return (
    <form
      class="vxs-rv-follow"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <textarea
        placeholder={props.copy.followUpPlaceholder}
        aria-label={props.copy.followUpAriaLabel}
        value={draft()}
        // Not `disabled`, which would throw the keyboard out of the sheet while a message is on its way.
        readOnly={resting()}
        aria-disabled={resting() || undefined}
        onInput={(event) => ctx.bridge.workspaces.setDraft(props.record.id, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
          event.preventDefault()
          send()
        }}
      />
      <div>
        <span>{props.copy.followUpHelp}</span>
        <VxsButton
          type="submit"
          aria-label={props.copy.sendFollowUpAriaLabel}
          aria-disabled={held() || !draft().trim() || undefined}
        >
          {ctx.t("vxs.review.send")}
        </VxsButton>
      </div>
    </form>
  )
}
