import { createEffect, createSignal, getOwner, on, runWithOwner, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useTabs } from "@/context/tabs"
import { applyReviewFix, askAgentPrompt, type ReviewFindingView } from "@/features/pull-requests/ai-review"
import {
  canFixInWorkspace,
  createFindingActions,
  fixInWorkspace,
  REMEMBER,
  type FindingActions,
} from "@/features/pull-requests/finding-actions"
import { requestComposerPrompt } from "@/utils/composer-handoff"
import { Persist, persisted } from "@/utils/persist"
import { showToast } from "@/utils/toast"
import type { SessionReview } from "./session-reviews-model"

/** What was done with the findings of one review: why each was dismissed, and which fixes were applied. */
type Done = { dismissed: Record<string, string>; applied: string[] }

/**
 * What a person does with the findings a conversation's reviews show. It is kept with the conversation, by review, so a
 * dismissed finding stays dismissed after they were in another one. A finding's text is not kept.
 */
export function createSessionFindings(input: {
  sessionID: string
  /** The repository's root in this checkout, where a review's paths begin. */
  root: Accessor<string>
  reviews: Accessor<readonly SessionReview[]>
}) {
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const tabs = useTabs()
  const owner = getOwner()
  const [kept, setKept, , ready] = persisted(
    Persist.serverSession(sdk().scope, sdk().directory, input.sessionID, "vectorscope.findings"),
    createStore<{ runs: Record<string, Done> }>({ runs: {} }),
  )
  const [whole, setWhole] = createSignal<readonly string[]>([])
  const open = new Map<string, FindingActions>()

  const start = (runID: string) =>
    runWithOwner(owner, () => {
      const actions = createFindingActions({
        directory: input.root,
        findings: () => input.reviews().find((review) => review.runID === runID)?.issues ?? [],
        applyFix: () => (fix, directory) => {
          if (!directory) return Promise.reject(new Error("Open a repository before applying a fix."))
          return applyReviewFix(serverSDK().createClient({ directory, throwOnError: true }), directory, fix)
        },
        fail: (description) => showToast({ variant: "error", title: "Vectorscope", description }),
      })
      const done = kept.runs[runID]
      if (done) {
        actions.setDismissed({ ...done.dismissed })
        actions.setApplied(Object.fromEntries(done.applied.map((id) => [id, "applied" as const])))
      }
      createEffect(
        on(
          [actions.dismissed, actions.applied],
          ([dismissed, applied]) =>
            setKept("runs", runID, {
              // A rule that is still being saved may never be: until it is, the finding is only dismissed.
              dismissed: Object.fromEntries(
                Object.entries(dismissed).map(([id, reason]) => [id, reason === REMEMBER ? "Dismissed" : reason]),
              ),
              applied: Object.keys(applied).filter((id) => applied[id] === "applied"),
            }),
          { defer: true },
        ),
      )
      return actions
    })!

  return {
    /** What was done before has been read, so a finding can be shown as it was left. */
    ready,
    of: (runID: string) => {
      const actions = open.get(runID) ?? start(runID)
      open.set(runID, actions)
      return actions
    },
    /**
     * Puts the finding in the message box of this conversation, or of a new one while this one's holds a draft. The
     * person reads it there and sends it.
     */
    ask: (finding: ReviewFindingView) => {
      const text = askAgentPrompt(undefined, finding)
      if (requestComposerPrompt({ text, send: false })) return
      tabs.newDraft({ server: ServerConnection.key(serverSDK().server), directory: sdk().directory }, text)
    },
    canFix: canFixInWorkspace,
    fix: (finding: ReviewFindingView) => fixInWorkspace(undefined, finding),
    /** Whether every finding of a long review shows. */
    whole: (runID: string) => whole().includes(runID),
    showWhole: (runID: string) => setWhole((runs) => [...runs, runID]),
  }
}

export type SessionFindings = ReturnType<typeof createSessionFindings>
