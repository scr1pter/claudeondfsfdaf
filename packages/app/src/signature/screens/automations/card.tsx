// One automation: what it does, when it runs next, what its last run came to in each repository, and Pause and Delete.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, createSignal, Index, on, Show, type ParentProps } from "solid-js"
import { Dynamic } from "solid-js/web"
import {
  automationTargetResults,
  describeMissedRuns,
  describeRecurrence,
  type AutomationRecord,
  type AutomationTarget,
} from "@/features/scheduled/schedule-model"
import type { FrameContext } from "../../registry/context"
import { DiamondGlyph, OrbitGlyph } from "../../sidebar/glyphs"
import { DoneGlyph, FailedGlyph, NothingGlyph, PauseGlyph, PlayGlyph, WaitingGlyph } from "./glyphs"
import { momentWords, nextWords, overdue, runTimeWords, standing } from "./model"

const GLYPH = {
  none: WaitingGlyph,
  running: OrbitGlyph,
  completed: DoneGlyph,
  failed: FailedGlyph,
  canceled: NothingGlyph,
}

export function AutomationCard(props: {
  ctx: FrameContext
  record: AutomationRecord
  now: Date
  /** Just created: the card lights up once. */
  isNew: boolean
  confirming: boolean
  /** The engine refuses every run: zero data retention is on, or could not be read. */
  refused?: "on" | "unread"
  repositoryName: (directory: string) => string
  sessionTitle: (id: string) => string | undefined
  onPause: (paused: boolean) => void
  onAsk: () => void
  onKeep: () => void
  onDelete: () => void
  onOpenRun: (directory: string, session: string) => void
}) {
  const title = () => props.record.title ?? props.ctx.t("vxs.automations.untitled")
  const state = createMemo(() => standing(props.record, props.now))
  const paused = () => state().kind === "paused"
  // The list's clock moves every half minute, and Resume must not start a run whose moment passed since it did.
  const [pressed, setPressed] = createSignal<Date>()
  const late = () => overdue(props.record, props.now) || overdue(props.record, pressed() ?? props.now)
  const press = (event: MouseEvent) => {
    // A paused card goes to the end of the list and the next one takes its place, under the second click of a double
    // click.
    if (event.detail > 1) return
    const now = new Date()
    if (!late() && overdue(props.record, now)) return setPressed(now)
    props.onPause(!paused())
  }
  const pauseWords = () => (paused() ? (late() ? "runNow" : "resume") : "pause")
  const targets = createMemo(() => automationTargetResults(props.record))
  const meta = () =>
    [
      props.record.recurrence ? describeRecurrence(props.record.recurrence) : props.ctx.t("vxs.automations.runsOnce"),
      nextWords(props.record, props.now, props.ctx.t),
      targets().length === 1
        ? props.ctx.t("vxs.automations.repository")
        : props.ctx.t("vxs.automations.repositories", { count: targets().length }),
    ].join(" · ")
  const mode = (target: AutomationTarget) => {
    if (!target.sessionId) return props.ctx.t("vxs.automations.run.newSession")
    const session = props.sessionTitle(target.sessionId)
    return session
      ? props.ctx.t("vxs.automations.run.continue", { title: session })
      : props.ctx.t("vxs.automations.run.existing")
  }
  /** The first run of an automation that has not run: the tooltip of its lines. */
  const first = () => {
    const now = state()
    return now.kind === "waiting"
      ? props.ctx.t("vxs.automations.run.first", { first: momentWords(now.at, props.now) })
      : undefined
  }

  let keep: HTMLButtonElement | undefined
  // Asking takes Pause and Delete away, so the answer that changes nothing takes the focus.
  createEffect(
    on(
      () => props.confirming,
      (confirming) => confirming && queueMicrotask(() => keep?.focus()),
      { defer: true },
    ),
  )

  return (
    <article data-vxs-auto="card" data-automation={props.record.id} aria-labelledby={`vxs-auto-${props.record.id}`}>
      <Show when={props.isNew}>
        <span data-slot="flash" aria-hidden="true" />
      </Show>
      <div data-slot="head">
        <h4 id={`vxs-auto-${props.record.id}`} title={title()}>
          {title()}
        </h4>
        <Show when={paused()}>
          <span data-slot="tag">{props.ctx.t("vxs.automations.paused")}</span>
        </Show>
        <span data-slot="space" />
        <Show when={!props.confirming}>
          <div data-slot="acts">
            {/* One that has run for the last time has nothing to pause. */}
            <Show when={state().kind !== "done"}>
              <VxsButton
                kind="ghost"
                size={24}
                data-vxs-auto="pause"
                aria-label={props.ctx.t(`vxs.automations.${pauseWords()}Label`, { title: title() })}
                title={late() ? props.ctx.t("vxs.automations.runNowTip") : undefined}
                onClick={press}
              >
                <Show when={paused()} fallback={<PauseGlyph />}>
                  <PlayGlyph />
                </Show>
                {props.ctx.t(`vxs.automations.${pauseWords()}`)}
              </VxsButton>
            </Show>
            <VxsButton
              kind="ghost"
              size={24}
              data-vxs-auto="delete"
              aria-label={props.ctx.t("vxs.automations.deleteLabel", { title: title() })}
              onClick={() => props.onAsk()}
            >
              {props.ctx.t("vxs.automations.delete")}
            </VxsButton>
          </div>
        </Show>
      </div>

      <div data-slot="meta">{meta()}</div>
      <p data-slot="prompt">{props.record.prompt}</p>

      <ul data-slot="targets" aria-label={props.ctx.t("vxs.automations.targets")}>
        {/* By place, not by value: every refresh brings new results, and a row must not lose the focus over it. */}
        <Index each={targets()}>
          {(entry) => {
            const result = () => entry().result
            const status = () => result()?.status ?? "none"
            const repository = () => props.repositoryName(entry().target.directory)
            return (
              <li title={result() ? runTimeWords(result()!, props.now, props.ctx.t) : first()}>
                <div data-slot="target">
                  <span data-slot="glyph" data-status={status()} aria-hidden="true">
                    <Dynamic component={GLYPH[status()]} />
                  </span>
                  <span data-slot="words">
                    <span data-slot="repository">{repository()}</span> · {mode(entry().target)} ·{" "}
                    {props.ctx.t(`vxs.automations.run.${status()}`)}
                  </span>
                  <Show when={status() === "failed" && result()?.sessionId}>
                    {(session) => (
                      <VxsButton
                        kind="ghost"
                        size={20}
                        data-vxs-auto="open-run"
                        aria-label={props.ctx.t("vxs.automations.run.openLabel", {
                          title: title(),
                          repository: repository(),
                        })}
                        title={props.ctx.t("vxs.automations.run.openTip")}
                        onClick={() => props.onOpenRun(result()?.directory ?? entry().target.directory, session())}
                      >
                        {props.ctx.t("vxs.automations.run.open")}
                      </VxsButton>
                    )}
                  </Show>
                </div>
                <Show when={status() === "failed" && result()?.error}>
                  {(error) => <div data-slot="error">{error()}</div>}
                </Show>
              </li>
            )
          }}
        </Index>
      </ul>

      <Show when={describeMissedRuns(props.record.missedRuns)}>{(caught) => <Caution>{caught()}</Caution>}</Show>
      <Show when={(state().kind === "waiting" || late()) && props.refused}>
        {(refused) => <Caution>{props.ctx.t(`vxs.automations.zdr.next.${refused()}`)}</Caution>}
      </Show>

      <Show when={props.confirming}>
        <div data-slot="confirm" role="group" aria-label={props.ctx.t("vxs.automations.confirm")}>
          <span>
            {props.ctx.t(
              props.record.status === "running" ? "vxs.automations.confirmRunning" : "vxs.automations.confirmBody",
            )}
          </span>
          <VxsButton kind="danger" size={24} onClick={() => props.onDelete()}>
            {props.ctx.t("vxs.automations.delete")}
          </VxsButton>
          <VxsButton ref={keep} kind="ghost" size={24} onClick={() => props.onKeep()}>
            {props.ctx.t("vxs.automations.cancel")}
          </VxsButton>
        </div>
      </Show>
    </article>
  )
}

const Caution = (props: ParentProps) => (
  <div data-slot="caution">
    <span data-slot="mark" aria-hidden="true">
      <DiamondGlyph />
    </span>
    <span>{props.children}</span>
  </div>
)
