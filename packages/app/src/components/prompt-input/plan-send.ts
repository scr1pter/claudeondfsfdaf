// How the Plan pane, which is drawn beside the composer and not inside it, sends a message: through the composer's own
// submit, so the model, the free-model consent, the run budget and every other check are the ones a typed message gets.
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { createSignal, onCleanup } from "solid-js"
import type { ContextItem, Prompt, usePrompt } from "@/context/prompt"
import type { buildRequestParts } from "./build-request-parts"

type PromptTarget = ReturnType<ReturnType<typeof usePrompt>["capture"]>

export type PlanMessage = {
  /** The session of the plan. Another can be open by the time this is sent, and then it is not. */
  sessionID: string
  text: string
  op: SessionPlan.Op
  /** Comments that go with it. */
  context: (ContextItem & { key: string })[]
}

export type PlanComposer = {
  sessionID: () => string | undefined
  /** Sends this message and leaves the draft in the editor alone. False when it was not sent. */
  send: (message: PlanMessage) => Promise<boolean>
  /** Sends what the composer holds, as Enter does. */
  submit: () => Promise<boolean>
  focus: () => void
  /** Stops the turn, as the Stop button does. False when the engine could not be told. */
  stop: () => Promise<boolean>
  /** Gives up a message that still waits to go out. Its words stay in the editor, and the person is told. */
  giveUp: () => void
}

const [composers, setComposers] = createSignal<PlanComposer[]>([])

/** The composer on screen for this session. */
export function planComposer(sessionID: string) {
  return composers().findLast((item) => item.sessionID() === sessionID)
}

export function providePlanComposer(composer: PlanComposer) {
  setComposers((list) => [...list, composer])
  onCleanup(() => setComposers((list) => list.filter((item) => item !== composer)))
}

/** A prompt that is not the editor's: clearing it after a send, or restoring it after a failure, changes no draft. */
export function planTarget(message: PlanMessage): PromptTarget {
  const prompt: Prompt = [{ type: "text", content: message.text, start: 0, end: message.text.length }]
  const target: PromptTarget = {
    current: () => prompt,
    cursor: () => undefined,
    dirty: () => true,
    terminal: () => false,
    shell: () => false,
    setShell: () => {},
    context: {
      items: () => message.context,
      add: () => {},
      remove: () => {},
      removeComment: () => {},
      updateComment: () => {},
      replaceComments: () => {},
    },
    set: () => {},
    reset: () => {},
    capture: () => target,
  }
  return target
}

/** Puts the plan's marker on the typed text, on the request and on its echo. */
export function withPlan(
  built: ReturnType<typeof buildRequestParts>,
  op: SessionPlan.Op | undefined,
): ReturnType<typeof buildRequestParts> {
  if (!op) return built
  const [typed, ...rest] = built.requestParts
  const [echo, ...echoed] = built.optimisticParts
  if (typed?.type !== "text" || echo?.type !== "text") return built
  return {
    ...built,
    requestParts: [{ ...typed, metadata: { ...typed.metadata, [SessionPlan.KEY]: op } }, ...rest],
    optimisticParts: [{ ...echo, metadata: { ...echo.metadata, [SessionPlan.KEY]: op } }, ...echoed],
  }
}
