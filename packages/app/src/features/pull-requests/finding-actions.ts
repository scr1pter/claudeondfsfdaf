// What a person does with a finding of a review: dismiss it, apply its suggested change, or hand it to an agent. One set
// of these per review on screen: the Pull Requests panel, Vectorscope, and a review in the conversation.
import { createSignal, type Accessor } from "solid-js"
import {
  afterFixes,
  dismissalRule,
  fixMission,
  REMEMBER_COPY,
  rememberedRules,
  type RepoRulesApi,
  type ReviewFindingView,
  type ReviewFix,
} from "./ai-review"
import { pullRequestErrorMessage } from "./pull-request-actions"

export const DISMISS_REASONS = ["Not a bug", "Intended behaviour", "Fixed elsewhere"]
export const REMEMBER = REMEMBER_COPY.action
export const REMEMBERED = REMEMBER_COPY.saved

/** Where applying a finding's fix stands. */
export type FixStatus = "applying" | "applied" | "changed" | "failed"

export function rulesApi(): RepoRulesApi | undefined {
  return (globalThis.window as unknown as { api?: { repoRules?: RepoRulesApi } } | undefined)?.api?.repoRules
}

export const canFixInWorkspace = () =>
  Boolean(
    (globalThis.window as unknown as { api?: { parallelWorkspaces?: unknown } } | undefined)?.api?.parallelWorkspaces,
  )

export type FindingActions = ReturnType<typeof createFindingActions>

/** Something kept for each finding, by its id. */
export type Held<T> = readonly [
  Accessor<Record<string, T>>,
  (change: Record<string, T> | ((current: Record<string, T>) => Record<string, T>)) => unknown,
]

export function createFindingActions(input: {
  /** The checkout the review read, as it is when an action is pressed. */
  directory: () => string | undefined
  /** Every finding of the review: a fix allows for the lines the ones before it moved. */
  findings: () => readonly ReviewFindingView[]
  applyFix: () => ((fix: ReviewFix, directory: string | undefined) => Promise<"applied" | "changed">) | undefined
  fail: (message: string) => void
  /** Where what was done is kept. Without it, these actions know it for as long as they live. */
  held?: { dismissed: Held<string>; applied: Held<FixStatus>; rules: Held<string> }
}) {
  // Finding id → why it was dismissed. Dismissed findings stay visible, struck through, and are never posted.
  const [dismissed, setDismissed]: Held<string> = input.held?.dismissed ?? createSignal<Record<string, string>>({})
  // Finding id → where applying its fix stands.
  const [applied, setApplied]: Held<FixStatus> = input.held?.applied ?? createSignal<Record<string, FixStatus>>({})
  // The repository rules "Don't flag this again" saved, so Undo can delete them: also one that is still being saved.
  const remembered = rememberedRules()
  // Finding id → the rule that was saved for it, where that is kept for longer than these actions live.
  const rules = input.held?.rules
  // The last press for each finding: after Undo and a second press, the first one's answer is not the second one's.
  const presses = new Map<string, symbol>()

  /** Returns the reason it ends with: a rule that could not be saved leaves the finding dismissed. */
  const dismiss = async (finding: ReviewFindingView, reason: string) => {
    const directory = input.directory()
    setDismissed((current) => ({ ...current, [finding.id]: reason }))
    if (reason !== REMEMBER) return reason
    const api = rulesApi()
    if (!api || !directory) return reason
    rules?.[1]((current) => without(current, finding.id))
    const press = Symbol()
    presses.set(finding.id, press)
    // Undo may have been pressed meanwhile: it takes the rule back, and the finding is not dismissed any more.
    const stands = () => presses.get(finding.id) === press && dismissed()[finding.id] === REMEMBER
    // The rule lands in .vector/RULES.md, which every later review reads as the repository's instructions.
    return remembered
      .save(finding.id, api, {
        description: dismissalRule(finding),
        repositoryPath: directory,
        filePatterns: [finding.path],
      })
      .then(
        (rule) => {
          if (!stands()) return REMEMBERED
          if (rule) rules?.[1]((current) => ({ ...current, [finding.id]: rule }))
          setDismissed((current) => ({ ...current, [finding.id]: REMEMBERED }))
          return REMEMBERED
        },
        (cause: unknown) => {
          if (stands()) setDismissed((current) => ({ ...current, [finding.id]: "Dismissed" }))
          input.fail(`${REMEMBER_COPY.failed}: ${pullRequestErrorMessage(cause)}`)
          return "Dismissed"
        },
      )
  }

  const restore = (finding: ReviewFindingView) => {
    const reason = dismissed()[finding.id]
    const rule = rules?.[0]()[finding.id]
    setDismissed((current) => without(current, finding.id))
    rules?.[1]((current) => without(current, finding.id))
    if (reason !== REMEMBER && reason !== REMEMBERED) return
    void Promise.resolve(rule ? rulesApi()?.remove(rule) : remembered.undo(finding.id)).catch((cause: unknown) =>
      input.fail(`${REMEMBER_COPY.undoFailed}: ${pullRequestErrorMessage(cause)}`),
    )
  }

  // Writes the finding's suggested change into the user's checkout, once the lines still read as they were reviewed.
  // Fixes apply one at a time, so each reads the file the one before it wrote, and each allows for the lines the
  // review's earlier fixes moved or rewrote next to it.
  let applying: Promise<unknown> = Promise.resolve()
  const applyFix = async (finding: ReviewFindingView) => {
    const fix = finding.apply
    const apply = input.applyFix()
    const directory = input.directory()
    const state = applied()[finding.id]
    if (!fix || !apply || state === "applying" || state === "applied") return
    setApplied((current) => ({ ...current, [finding.id]: "applying" }))
    const turn = applying.then(async () => {
      const earlier = input
        .findings()
        .flatMap((other) => (other.apply && applied()[other.id] === "applied" ? [other.apply] : []))
      const edit = afterFixes(fix, earlier)
      const result = edit
        ? await apply(edit, directory).catch((cause: unknown) => {
            input.fail(`Vector could not apply the fix: ${pullRequestErrorMessage(cause)}`)
            return "failed" as const
          })
        : ("changed" as const)
      setApplied((current) => ({ ...current, [finding.id]: result }))
      return result
    })
    applying = turn
    return turn
  }

  return {
    dismissed,
    setDismissed,
    applied,
    setApplied,
    dismiss,
    restore,
    applyFix,
    /** Whether Undo can take back what "Don't flag this again" saved: only where the rule is known. */
    canRestore: (id: string) => dismissed()[id] !== REMEMBERED || remembered.has(id) || Boolean(rules?.[0]()[id]),
  }
}

const without = <T>(all: Record<string, T>, id: string) =>
  Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))

type Reviewed = Parameters<typeof fixMission>[0]

/** Hands a finding to an isolated agent workspace: the launcher opens with the task in it, and the person starts it. */
export function fixInWorkspace(pr: Reviewed, finding: ReviewFindingView) {
  globalThis.window?.dispatchEvent(
    new CustomEvent("vector:delegate-parallel", { detail: { missions: [fixMission(pr, finding)] } }),
  )
}
