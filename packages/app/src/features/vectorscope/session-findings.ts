import { createRoot, createSignal, getOwner, type Accessor } from "solid-js"
import { createStore, produce } from "solid-js/store"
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
  rulesApi,
  type FindingActions,
  type FixStatus,
  type Held,
} from "@/features/pull-requests/finding-actions"
import { requestComposerPrompt } from "@/utils/composer-handoff"
import { Persist, persisted } from "@/utils/persist"
import { ScopedKey, ServerScope } from "@/utils/server-scope"
import { showToast } from "@/utils/toast"
import type { SessionReview } from "./session-reviews-model"

/** What was done with the findings of one review: why each was dismissed, the rule that was saved, the fixes applied. */
type Done = { dismissed: Record<string, string>; applied: string[]; rules?: Record<string, string> }

type Screen = {
  directory: Accessor<string>
  reviews: Accessor<readonly SessionReview[]>
  serverSDK: ReturnType<typeof useServerSDK>
}

/**
 * What was done in each conversation, for as long as the window is open. It outlives the conversation's screen: a fix or
 * a rule that is being written when the person goes elsewhere is kept as it ends, and Undo is there when they are back.
 */
const conversations = new Map<string, ReturnType<typeof createDone>>()

function createDone(target: ReturnType<typeof Persist.serverSession>, first: Screen) {
  const [kept, setKept, , ready] = persisted(target, createStore<{ runs: Record<string, Done> }>({ runs: {} }))
  const screen = { current: first }
  const open = new Map<string, FindingActions>()

  const start = (runID: string) => {
    // Under way, or how it ended when nothing was done: known here only.
    const [saving, setSaving] = createSignal<readonly string[]>([])
    const [status, setStatus] = createSignal<Record<string, FixStatus>>({})
    const done = () => kept.runs[runID]
    // One finding at a time: another window may have done something with the others.
    const keep = (change: (done: Done) => void) =>
      setKept(produce((all) => change((all.runs[runID] ??= { dismissed: {}, applied: [] }))))
    const dismissed: Held<string> = [
      () => ({ ...done()?.dismissed, ...Object.fromEntries(saving().map((id) => [id, REMEMBER])) }),
      (change) => {
        const before = dismissed[0]()
        const after = typeof change === "function" ? change(before) : change
        const ids = changed(before, after)
        keep((done) =>
          ids.forEach((id) => {
            // A rule that is still being saved may never be: until it is, the finding is only dismissed.
            if (after[id] !== undefined) done.dismissed[id] = after[id] === REMEMBER ? "Dismissed" : after[id]
            if (after[id] === undefined) delete done.dismissed[id]
          }),
        )
        setSaving(Object.keys(after).filter((id) => after[id] === REMEMBER))
      },
    ]
    const applied: Held<FixStatus> = [
      () => ({ ...status(), ...Object.fromEntries((done()?.applied ?? []).map((id) => [id, "applied" as const])) }),
      (change) => {
        const before = applied[0]()
        const after = typeof change === "function" ? change(before) : change
        const ids = changed(before, after).filter((id) => after[id] === "applied")
        if (ids.length) keep((done) => done.applied.push(...ids))
        setStatus(after)
      },
    ]
    const rules: Held<string> = [
      () => done()?.rules ?? {},
      (change) => {
        const before = rules[0]()
        const after = typeof change === "function" ? change(before) : change
        if (changed(before, after).length) keep((done) => (done.rules = { ...after }))
      },
    ]
    return createFindingActions({
      directory: () => screen.current.directory(),
      findings: () => screen.current.reviews().find((review) => review.runID === runID)?.issues ?? [],
      applyFix: () => (fix, directory) => {
        if (!directory) return Promise.reject(new Error("Open a repository before applying a fix."))
        return applyReviewFix(
          screen.current.serverSDK().createClient({ directory, throwOnError: true }),
          directory,
          fix,
        )
      },
      fail: (description) => showToast({ variant: "error", title: "Vectorscope", description }),
      held: { dismissed, applied, rules },
    })
  }

  return {
    ready,
    screen,
    of(runID: string) {
      const actions = open.get(runID) ?? start(runID)
      open.set(runID, actions)
      return actions
    },
  }
}

const changed = <T>(before: Record<string, T>, after: Record<string, T>) =>
  Object.keys({ ...before, ...after }).filter((id) => before[id] !== after[id])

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
  const [whole, setWhole] = createSignal<readonly string[]>([])
  const screen = { directory: input.root, reviews: input.reviews, serverSDK }
  const key = ScopedKey.from(sdk().scope, sdk().directory, input.sessionID)
  const done =
    conversations.get(key) ??
    // The contexts of this screen, and not its end. Without the argument Solid gives the root no contexts.
    createRoot(
      (_dispose) =>
        createDone(
          Persist.serverSession(sdk().scope, sdk().directory, input.sessionID, "vectorscope.findings"),
          screen,
        ),
      getOwner(),
    )
  done.screen.current = screen
  conversations.set(key, done)
  // Rules and workspaces are made by the desktop app, on this computer: not for a repository on another server.
  const here = () => sdk().scope === ServerScope.local

  return {
    /** What was done before has been read, so a finding can be shown as it was left. */
    ready: done.ready,
    of: done.of,
    /**
     * Puts the finding in the message box of this conversation, or of a new one while this one's holds a draft. The
     * person reads it there and sends it.
     */
    ask: (finding: ReviewFindingView) => {
      const text = askAgentPrompt(undefined, finding)
      if (requestComposerPrompt({ text, send: false })) return
      tabs.newDraft({ server: ServerConnection.key(serverSDK().server), directory: sdk().directory }, text)
    },
    canFix: () => here() && canFixInWorkspace(),
    fix: (finding: ReviewFindingView) => fixInWorkspace(undefined, finding),
    /** Whether "Don't flag this again" can save its rule. */
    canRemember: () => here() && rulesApi() !== undefined,
    /** Whether every finding of a long review shows. */
    whole: (runID: string) => whole().includes(runID),
    showWhole: (runID: string) => setWhole((runs) => [...runs, runID]),
  }
}

export type SessionFindings = ReturnType<typeof createSessionFindings>
