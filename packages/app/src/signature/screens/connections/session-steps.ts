// The three things this screen can only do inside a session: open the browser beside it, run a saved workflow in it, and
// hand a review's findings to the one that asked for the review. Each goes to the session first and does the rest there,
// so these are plain functions: the screen is gone by then. They give up when the session does not come.
import type { Connect } from "@vectordevai/schema/connect"
import { WORKFLOW_COMMAND } from "@/components/prompt-input/slash-popover"
import { WORKFLOW_EVENT, type WorkflowOpenDetail } from "@/features/background-tasks/workflow-model"
import type { createConnectClient } from "@/features/connect/client"
import { actOnFindings } from "@/features/connect/findings-card-model"
import { requestComposerPrompt } from "@/utils/composer-handoff"
import { showToast } from "@/utils/toast"
import type { FrameContext } from "../../registry/context"

const WAIT = 10_000

/** The session a path shows. */
export const sessionOf = (path: string) => /\/session\/([^/?#]+)/.exec(path)?.[1]

/** Resolves true once `ready` holds, false when it does not in time. */
export function until(ready: () => boolean, limit = WAIT) {
  const started = performance.now()
  return new Promise<boolean>((resolve) => {
    const check = () => {
      if (ready()) return resolve(true)
      if (performance.now() - started > limit) return resolve(false)
      setTimeout(check, 100)
    }
    check()
  })
}

const unopened = () => new Error("The session did not open. Try again.")

export async function openBrowser(ctx: FrameContext) {
  // Without a session under this screen the opener itself says what is missing.
  if (!ctx.bridge.sessionDirectory()) return ctx.bridge.open.browser()
  ctx.bridge.open.mainAgent()
  await until(() => !!sessionOf(ctx.pathname()) && ctx.has("vector.preview.open"), 5_000)
  // It says so too when the window is too narrow for the browser, which is when its command never comes. Whoever has
  // gone somewhere else by now is left alone.
  if (sessionOf(ctx.pathname())) ctx.bridge.open.browser()
}

/** `rootOf` gives the session a subagent's session belongs to: workflows run in that one. */
export async function runWorkflow(ctx: FrameContext, name: string, rootOf: (sessionID: string) => string) {
  // Without a session under this screen it says what is missing, and nothing must wait for one that opens later.
  if (!ctx.bridge.sessionDirectory())
    return void showToast({
      title: ctx.t("vxs.connections.openRepository.title"),
      description: ctx.t("vxs.connections.openRepository.workflow"),
    })
  ctx.bridge.open.mainAgent()
  if (!(await until(() => !!sessionOf(ctx.pathname()) && ctx.has(WORKFLOW_COMMAND)))) throw unopened()
  const sessionID = rootOf(sessionOf(ctx.pathname())!)
  window.dispatchEvent(new CustomEvent<WorkflowOpenDetail>(WORKFLOW_EVENT, { detail: { sessionID, name } }))
}

/**
 * Sends a review's open findings to its session's message box, as today's card does. Throws what went wrong.
 * `signal` and `current` end it while the findings are still being checked: when the screen closes, or the engine's
 * owner has to be verified again, nothing is sent later.
 */
export async function fixInSession(input: {
  ctx: FrameContext
  run: Connect.Run
  action: "fix" | "worktree"
  href: (sessionID: string) => string
  client: Pick<ReturnType<typeof createConnectClient>, "get">
  signal: AbortSignal
  current: () => boolean
  /**
   * The session, or one of its subagents, waits for a permission or an answer. A message its box takes then goes out
   * only after that, and what was checked here is not sent later.
   */
  waits: () => boolean
}) {
  const sessionID = input.run.request.requester.sessionID
  if (!sessionID) throw new Error("These findings are no longer available in this conversation.")
  const prompt = { text: "" }
  // Checked before anything moves: a run that cannot be fixed leaves the person where they are.
  const checked = await actOnFindings(
    { run: input.run.id, sessionID, action: input.action },
    {
      load: (id, session) =>
        input.client.get(id, session, AbortSignal.any([input.signal, AbortSignal.timeout(30_000)])).catch(() => {
          throw new Error("Connected review access could not be verified.")
        }),
      send: (text) => {
        prompt.text = text
        return true
      },
      dismiss: async () => {
        throw new Error("A repair does not dismiss findings.")
      },
    },
  ).then(
    () => true,
    (error: unknown) => {
      if (input.current()) throw error
      return false
    },
  )
  if (!checked || !input.current()) return
  input.ctx.navigate(input.href(sessionID))
  const there = () => sessionOf(input.ctx.pathname()) === sessionID
  if (!(await until(there))) throw unopened()
  // The message box comes once the session's saved draft is in it. It is asked once: a draft it holds is the person's,
  // and nothing may be sent after they have dealt with it.
  const ready = await until(() => !there() || !!document.querySelector('[data-component="prompt-input"]'), 3_000)
  if (!there()) return
  if (ready && !input.waits() && requestComposerPrompt({ text: prompt.text, send: true })) return
  throw new Error(
    !ready || input.waits()
      ? "This conversation is waiting for you. Answer it first, then try the review action again."
      : "Keep or send your current draft, then try the review action again.",
  )
}
