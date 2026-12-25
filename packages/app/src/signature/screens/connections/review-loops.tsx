// The right column of Vectorscope's details: when reviews run on their own, and the reviews that ran. The state and
// every rule are use-connected-tools.ts's, today's Connected tools card's own.
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import type { Connect } from "@vectordevai/schema/connect"
import { createEffect, createSignal, For, Show, untrack } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { actionableFindings, taskReviewFixGuidance, verdictLabel } from "@/features/connect/connect-model"
import type { Translate } from "./connections-model"
import { ChevronDown } from "./glyphs"
import type { ConnectedReader } from "./tool-sources"

type Setting = "before_commit" | "after_run" | "max_rounds" | "max_cost_usd"
type Option = { id: string; label: string; disabled?: string }

export function ReviewLoops(props: {
  tools: ConnectedReader
  /** Reviews run on a priced model, so the cap has an effect. */
  priced: boolean
  t: Translate
}) {
  const [held, setHeld] = createStore<Partial<Record<Setting, string>>>({})
  const value = (field: Setting) => held[field] ?? props.tools.state[field]
  // A change is being saved, or the engine is starting again after one: nothing can be changed until it is back.
  const waiting = () => props.tools.state.saving || !props.tools.loaded()
  // What was typed, or picked in a menu that was open already, is saved then.
  const pick = (field: Setting, value: string) => {
    if (waiting()) return setHeld(field, value)
    if (props.tools.state[field] === value) return
    props.tools.setState(field, value)
    props.tools.save()
  }
  createEffect(() => {
    if (waiting()) return
    untrack(() => {
      const later = Object.entries(held).filter(([field, value]) => props.tools.state[field as Setting] !== value)
      setHeld(reconcile({}))
      if (!later.length) return
      props.tools.setState(Object.fromEntries(later))
      props.tools.save()
    })
  })
  return (
    <div data-part="loops">
      <div data-part="heading">{props.t("vxs.connections.loops")}</div>
      <Loop
        t={props.t}
        title={props.t("vxs.connections.loops.before")}
        text={props.t("vxs.connections.loops.before.text")}
        value={value("before_commit")}
        waiting={waiting()}
        options={[
          { id: "off", label: props.t("vxs.connections.loops.off") },
          { id: "offer", label: props.t("vxs.connections.loops.offer") },
          { id: "run", label: props.t("vxs.connections.loops.run") },
        ]}
        onPick={(value) => pick("before_commit", value)}
      />
      <Loop
        t={props.t}
        title={props.t("vxs.connections.loops.after")}
        text={props.t("vxs.connections.loops.after.text")}
        value={value("after_run")}
        waiting={waiting()}
        options={[
          { id: "off", label: props.t("vxs.connections.loops.off") },
          { id: "report", label: props.t("vxs.connections.loops.report") },
          {
            id: "repair",
            label: props.t("vxs.connections.loops.repair"),
            disabled: props.t("vxs.connections.loops.repair.off"),
          },
        ]}
        onPick={(value) => pick("after_run", value)}
      />
      <Loop
        t={props.t}
        title={props.t("vxs.connections.loops.rounds")}
        // The engine counts the same number in both ways of working after a run.
        text={props.t(
          value("after_run") === "report" ? "vxs.connections.loops.rounds.report" : "vxs.connections.loops.rounds.text",
        )}
        value={value("max_rounds")}
        waiting={waiting()}
        disabled={value("after_run") === "off"}
        tip={value("after_run") === "off" ? props.t("vxs.connections.loops.rounds.off") : undefined}
        options={["1", "2", "3"].map((value) => ({ id: value, label: value }))}
        onPick={(value) => pick("max_rounds", value)}
      />
      <Show when={props.priced || props.tools.saved().max_cost_usd !== 2}>
        <div data-part="loop">
          <div>
            <div data-part="title">{props.t("vxs.connections.loops.cap")}</div>
            <div data-part="text">{props.t("vxs.connections.loops.cap.text")}</div>
          </div>
          <span data-part="cap">
            <input
              data-ct="field"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              aria-label={props.t("vxs.connections.loops.cap.label")}
              value={value("max_cost_usd")}
              readOnly={waiting()}
              onChange={(event) => pick("max_cost_usd", event.currentTarget.value.trim())}
            />
          </span>
        </div>
      </Show>
      <Problem tools={props.tools} />
    </div>
  )
}

const Problem = (props: { tools: ConnectedReader }) => (
  <Show when={props.tools.state.error}>
    <p role="alert" data-part="problem">
      {props.tools.state.error}
    </p>
  </Show>
)

function Loop(props: {
  title: string
  text: string
  value: string
  options: Option[]
  /** The menu stays shut while this is true, and its button keeps the focus. */
  waiting: boolean
  disabled?: boolean
  tip?: string
  onPick: (value: string) => void
  t: Translate
}) {
  const [open, setOpen] = createSignal(false)
  const label = () => props.options.find((option) => option.id === props.value)?.label ?? props.value
  return (
    <div data-part="loop">
      <div>
        <div data-part="title">{props.title}</div>
        <div data-part="text">{props.text}</div>
      </div>
      {/* The reason a control waits sits on the wrapper: a disabled button shows no tooltip of its own. */}
      <span title={props.tip}>
        <VxsMenu
          placement="bottom-end"
          gutter={4}
          modal={false}
          open={open()}
          onOpenChange={(next) => setOpen(next && !props.waiting)}
        >
          <VxsMenuTrigger
            type="button"
            data-part="select"
            data-h=""
            disabled={props.disabled}
            aria-disabled={props.waiting ? "true" : undefined}
            aria-label={props.t("vxs.connections.loops.value", { title: props.title, value: label() })}
          >
            <span>{label()}</span>
            <ChevronDown />
          </VxsMenuTrigger>
          <VxsMenuContent data-values="" width={168} label={props.title}>
            <VxsMenuRadioGroup value={props.value} onChange={props.onPick}>
              <For each={props.options}>
                {(option) => (
                  <VxsMenuRadioItem value={option.id} mark="fine" disabled={!!option.disabled} title={option.disabled}>
                    {option.label}
                  </VxsMenuRadioItem>
                )}
              </For>
            </VxsMenuRadioGroup>
          </VxsMenuContent>
        </VxsMenu>
      </span>
    </div>
  )
}

/** The engine's reviews of this workspace, newest first, with what can be done about each. */
export function ReviewRuns(props: {
  tools: ConnectedReader
  runs: readonly Connect.Run[]
  /** The review settings are not shown, so what went wrong is said here. */
  alone: boolean
  onFix: (run: Connect.Run, action: "fix" | "worktree") => void
  t: Translate
}) {
  return (
    <Show when={props.runs.length > 0}>
      <div data-part="runs">
        <h4 data-part="heading">{props.t("vxs.connections.runs")}</h4>
        <Show when={props.alone}>
          <Problem tools={props.tools} />
        </Show>
        <For each={props.runs}>
          {(run) => {
            const guidance = () => taskReviewFixGuidance(run)
            return (
              <div data-part="run">
                <div data-part="title">
                  {run.result ? verdictLabel(run.result) : props.t("vxs.connections.runs.progress")}
                </div>
                <div data-part="text">
                  {run.result?.summary ?? run.progress?.message ?? props.t("vxs.connections.runs.queued")}
                </div>
                <Show when={actionableFindings(run, run.request.requester.sessionID, true).length > 0}>
                  <Show when={guidance()}>{(text) => <div data-part="text">{text()}</div>}</Show>
                  <div data-part="buttons">
                    <For each={["fix", "worktree"] as const}>
                      {(action) => (
                        <button
                          type="button"
                          data-ct="button"
                          data-kind="secondary"
                          data-h=""
                          disabled={!!guidance()}
                          aria-disabled={props.tools.state.acting || !props.tools.loaded() ? "true" : undefined}
                          title={guidance()}
                          onClick={() => props.onFix(run, action)}
                        >
                          {props.t(`vxs.connections.runs.${action}`)}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={run.status !== "done"}>
                  <div data-part="buttons">
                    <button
                      type="button"
                      data-ct="button"
                      data-kind="ghost"
                      data-h=""
                      aria-disabled={props.tools.loaded() ? undefined : "true"}
                      onClick={() => props.tools.cancel(run)}
                    >
                      {props.t("vxs.connections.runs.cancel")}
                    </button>
                  </div>
                </Show>
              </div>
            )
          }}
        </For>
      </div>
    </Show>
  )
}
