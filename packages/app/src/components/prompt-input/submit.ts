import { leftOutForLaunch } from "@/signature/data/session-title"
import { completionPolicy } from "@/features/judge/verified-completion"
import type { Message, Part, Session } from "@vectordevai/sdk/v2/client"
import { showToast } from "@/utils/toast"
import { showSessionErrorOnce } from "@vectordevai/core/util/session-error-once"
import { base64Encode } from "@vectordevai/core/util/encode"
import { Binary } from "@vectordevai/core/util/binary"
import { getFilename } from "@vectordevai/core/util/path"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { batch, createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js"
import { sameRepository } from "@/context/draft-tab"
import { useTabs, type DraftTab } from "@/context/tabs"
import { useServerSync, type ServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useLocal } from "@/context/local"
import { usePermission } from "@/context/permission"
import { mayLeave } from "@/context/permission-mode"
import { usePlanMode } from "@/context/plan-mode"
import { usePlatform } from "@/context/platform"
import { type ContextItem, type ImageAttachmentPart, type Prompt, type usePrompt } from "@/context/prompt"
import { useSDK, type DirectorySDK } from "@/context/sdk"
import { useSync, type DirectorySync } from "@/context/sync"
import { Identifier } from "@/utils/id"
import { Worktree as WorktreeState } from "@/utils/worktree"
import { buildRequestParts, withSyntheticText } from "./build-request-parts"
import { getCursorPosition, setCursorPosition } from "./editor-dom"
import { formatServerError } from "@/utils/server-errors"
import { ScopedKey, ServerScope } from "@/utils/server-scope"
import { sharedPageLocks } from "@/utils/page-locks"
import { stopped, stopSignal, stopWaits } from "@/utils/stop-signal"
import {
  blank,
  cameInFront,
  createPromptSubmissionState,
  inFront,
  ownWords,
  promptWords,
  same,
} from "./submission-state"
import { waitingCopies, waitingKey } from "./waiting-copy"
import { initialSessionTitle } from "./session-title"
import {
  classifyTaskDifficulty,
  isFreeModelSelection,
  planPending,
  supportsImageInput,
  routeModelForImages,
  routeModelForTask,
  routeVariantForTask,
  type TaskDifficulty,
  workOpen,
} from "@/utils/task-intelligence"
import { modelDisplayName } from "@/utils/provider-brand"
import { freeModelMayTrain, type FreeModelChoice } from "@vectordevai/core/free-model-choice"
import { NO_VISION } from "@/features/local/local-model"
import { followupBackend, navigatorLocks } from "@/features/followup/followup-store"
import { cachedSpendPolicy, promptRunBudget } from "@/features/economics/spend-limits-api"
import { AGENT as RESEARCH, requireResearch, sizeOf, type Depth } from "@/features/research/research-model"
import type { Research } from "@vectordevai/schema/research"
import type { SessionPlan } from "@vectordevai/schema/session-plan"
import { planTarget, providePlanComposer, withPlan, type PlanMessage } from "./plan-send"
import { requireLocalEngine } from "@/features/local/engine-compatibility"
import { BrainSchema } from "@vectordevai/core/brain/schema"
import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { ComputerSendGate } from "@/features/computer/send-gate"
import { ZDR_UNKNOWN } from "@/features/zdr/ask"
import { stopComputer } from "@/features/computer/stop-computer"
import type { FollowupPreference } from "@/context/settings"
import { withoutShots, withShots } from "@/features/preview-inspect/preview-inspect-model"
import { NO_CAPABILITIES, type EngineCapabilities } from "@/features/background-tasks/engine-capabilities"
import { NO_HELPERS, stopSession, type HelperTargets, type StopScope } from "@/features/background-tasks/stop-helpers"
import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { beforeStop, forgetSent, noteSent, type UnreadQueue } from "@/features/followup/unread"
import { WORKFLOW_EVENT, workflowOpen, type WorkflowOpenDetail } from "@/features/background-tasks/workflow-model"
import { sendsHere } from "./chip-state"
import { readSignatureMirror } from "@/signature/flag"
import { messageSent } from "@/signature/frame/sent"
import { fromToast, MESSAGE_BOX, TASKS_PANE } from "@/signature/frame/toast-focus"

// Sessions whose first message waits for its worktree: the engine has nothing to stop there yet.
const pending = new Set<string>()

export function resolveSubmissionAgent(input: {
  planMode: boolean
  current: string
  available: Array<{ name: string; mode: string; hidden?: boolean }>
}) {
  if (input.planMode) return "plan"
  if (input.current !== "plan") return input.current

  return (
    input.available.find((item) => item.name !== "plan" && item.mode !== "subagent" && !item.hidden)?.name ?? "build"
  )
}

export function resolveExecutionAgent(input: {
  planMode: boolean
  quickRequested: boolean
  /** The composer's Deep research mode: every message goes to the research agent, a greeting aside. */
  researchRequested?: boolean
  difficulty: TaskDifficulty
  current: string
}) {
  // A greeting in Deep research still takes the quick lane, so "hi" plans no research and recalls nothing.
  if (input.researchRequested) return input.difficulty === "trivial" ? "quick" : RESEARCH
  if (input.planMode) return input.current
  if (input.quickRequested) return "quick"
  // A greeting, thanks or a farewell takes the quick lane from here on every agent, with or without the judge, so an
  // engine that does not size requests itself (an older Vector, a remote server) also answers it with one small
  // request. A current engine sizes it as a build request and offers escalate there, so a message misread as social
  // still goes on as Work. "yes" or "continue", a bare "ok" after a plan from Plan mode, and anything sent while work
  // waits on the user, are not trivial: they continue the work before them, which the engine sizes.
  if (input.difficulty === "trivial") return "quick"
  // A session can remember the quick lane or the research agent from its last message; outside their modes neither
  // takes ordinary work.
  return input.current === "quick" || input.current === RESEARCH ? "build" : input.current
}

export type FollowupDraft = {
  sessionID: string
  sessionDirectory: string
  prompt: Prompt
  context: (ContextItem & { key: string })[]
  agent: string
  model: { providerID: string; modelID: string }
  variant?: string
  difficulty?: TaskDifficulty
  executionMode?: "normal" | "fast"
  // When LLM-as-a-judge is on: which runs Vector judges. A draft queued before this field existed carries llmJudge.
  judge?: "thorough" | "changes"
  llmJudge?: boolean
  // Second opinion (WP A35): with the judge on, Vector Codium work is judged on the plan's judge from another lab.
  secondOpinion?: boolean
  // Code review after each task: VectorScope reviews the changes once the run, and the judge, are done.
  codeReview?: boolean
  // The composer's Quick mode: the person picked the quick lane, so the engine answers there and never escalates it.
  // In Deep research the Depth chip sets it: Focused is Work and Deep is Thorough.
  size?: "chat" | "standard" | "thorough"
  // Deep research's Sources chip: where the run may look, which the plan the model proposes keeps.
  research?: { scope?: Research.Scope }
  // Where the prompt's text holds what the user pasted, as `[start, end]` offsets, so Vector never learns from it.
  pasted?: [number, number][]
  // Shell-mode input queued while Vector worked: it runs as a shell command when sent, never as a prompt.
  shell?: true
  // What this message does to the session's plan (the Signature shell's Plan pane).
  plan?: SessionPlan.Op
  // Set when the draft is queued, always mid-session: it goes out without the desktop's repository file map, even when
  // the page that sends it has not loaded the session's replies (5.I.1).
  replied?: true
}

/**
 * Whether a message sent while Vector works waits in the queue instead of steering the running turn (5.I.1). Enter
 * steers unless the user picked Queue or the engine is too old to steer; Alt+Enter (`alternate`) does the other for
 * that one message. Nothing queues while the session is idle, blocked on a permission or question, or a subagent's.
 */
export function queueEnabled(input: {
  busy: boolean
  blocked: boolean
  child: boolean
  followup: FollowupPreference
  /** steerSupported(engine version) */
  steer: boolean
  alternate: boolean
}) {
  if (!input.busy || input.blocked || input.child) return false
  return (input.followup === "queue" || !input.steer) !== input.alternate
}

/**
 * Whether this submission queues. `shouldQueue(alternate)` is queueEnabled for the open session; slash commands and
 * shell input always queue while it is open, whatever the mode, because the engine refuses them during a run. The queue
 * is open exactly when one of the two answers is yes, since `alternate` only flips the mode.
 */
export function queues(
  shouldQueue: ((alternate: boolean) => boolean) | undefined,
  input: { alternate: boolean; command: boolean },
) {
  if (!shouldQueue) return false
  if (input.command) return shouldQueue(false) || shouldQueue(true)
  return shouldQueue(input.alternate)
}

type FollowupSendInput = {
  client: DirectorySDK["client"]
  /** The server `client` asks. Only this computer's own engine is told the full path of an attached file. */
  scope: ServerScope
  serverSync: ServerSync
  sync: DirectorySync
  draft: FollowupDraft
  /** The desktop's computer platform, if any. Required, so a caller that forgets it refuses a computer mention. */
  computer: Computer.ComputerPlatform | undefined
  messageID?: string
  /** The message is in the chat already (`showDraft`). */
  shown?: DraftEcho
  optimisticBusy?: boolean
  before?: () => Promise<boolean> | boolean
  /** The last question before the words leave, asked once more when a file map was made after `before`. */
  leave?: () => Promise<boolean>
  /** Its conversation was stopped since it was sent, so it does not go (stop-signal.ts). */
  stop?: AbortSignal
}

export const draftText = (prompt: Prompt) => prompt.map((part) => ("content" in part ? part.content : "")).join("")

const runsPlan = (op: SessionPlan.Op | undefined) => op?.op === "approve" || op?.op === "continue"

/** A slash command the engine knows, as sendFollowupDraft and the composer send it: `/name` followed by its arguments. */
export function isCommand(text: string, commands: readonly { name: string }[]) {
  const head = text.split(" ")[0]
  if (!head?.startsWith("/")) return false
  const name = head.slice(1)
  return commands.some((item) => item.name === name)
}

const draftImages = (prompt: Prompt) =>
  withShots(prompt.filter((part): part is ImageAttachmentPart => part.type === "image"))

// What a message carries besides its text, as the engine counts it when it sizes the message: a greeting with a
// screenshot, a file, a named subagent or a computer pill is never a bare reply.
const attachments = (prompt: Prompt, context: readonly unknown[]) => {
  const images = draftImages(prompt).filter((part) => part.mime.startsWith("image/")).length
  return {
    images,
    files: prompt.filter((part) => part.type === "file" || part.type === "image").length - images + context.length,
    agents: prompt.flatMap((part) => (part.type === "agent" ? [part.name] : [])),
    computer: ComputerSendGate.marked(prompt),
  }
}

// Task preparation and the judge policy for older engines can each add one hidden instruction after the typed text.
const SYNTHETIC_SLOTS = 2

// Messages on screen whose words have not gone to the engine yet.
const echoes = new Set<string>()
// Settles once every message on its way out of a conversation has left or was taken back. The engine answers messages in
// the order of their ids: one that came after a younger one had been answered would never be.
const leaving = new Map<string, Promise<unknown>>()

// A place behind all that is on its way out of the conversation. One that was stopped does not go any more, whatever it
// still waits for.
function queueToLeave(sessionID: string, stop?: AbortSignal) {
  const earlier = leaving.get(sessionID)
  const own = Promise.withResolvers<void>()
  const halted = stop ? [stopped(stop)] : []
  const all = Promise.all([earlier, Promise.race([own.promise, ...halted])])
  leaving.set(sessionID, all)
  return {
    waits: earlier !== undefined,
    turn: () => Promise.race([earlier, ...halted]),
    left: () => {
      own.resolve()
      void all.then(() => {
        if (leaving.get(sessionID) === all) leaving.delete(sessionID)
      })
    },
  }
}

/**
 * Whether a message on screen still waits to go out, for its worktree or its file map. The engine has not heard of it:
 * once its conversation is stopped, it goes back by itself to where it was sent from, so there is nothing to undo.
 */
export const stillWaits = (messageID: string) => echoes.has(messageID)

type DraftEcho = { directory: string; message: Message & { role: "user" }; parts: ReturnType<typeof buildRequestParts> }

/** A draft as the chat shows it until the engine has it, and the parts it is sent with. */
function draftEcho(input: {
  draft: FollowupDraft
  scope: ServerScope
  agent: string
  images: ReturnType<typeof draftImages>
  text: string
  messageID: string
}): DraftEcho {
  sendsHere(input.messageID)
  const parts = withPasted(
    withPlan(
      withResearchOptions(
        buildRequestParts({
          prompt: input.draft.prompt,
          context: input.draft.context,
          images: input.images,
          text: input.text,
          sessionID: input.draft.sessionID,
          messageID: input.messageID,
          sessionDirectory: input.draft.sessionDirectory,
          paths: input.scope === ServerScope.local,
          syntheticSlots: SYNTHETIC_SLOTS,
        }),
        input.agent === RESEARCH ? input.draft.research : undefined,
      ),
      input.draft.plan,
    ),
    input.draft.pasted,
  )
  return {
    directory: input.draft.sessionDirectory,
    parts,
    message: {
      id: input.messageID,
      sessionID: input.draft.sessionID,
      role: "user",
      time: { created: Date.now() },
      agent: input.agent,
      model: { ...input.draft.model, variant: input.draft.variant },
      executionMode: input.draft.executionMode,
    },
  }
}

const addEcho = (sync: DirectorySync, echo: DraftEcho) => {
  echoes.add(echo.message.id)
  sync.session.optimistic.add({
    directory: echo.directory,
    sessionID: echo.message.sessionID,
    message: echo.message,
    parts: echo.parts.optimisticParts,
  })
}

const removeEcho = (sync: DirectorySync, echo: DraftEcho) => {
  echoes.delete(echo.message.id)
  sync.session.optimistic.remove({
    directory: echo.directory,
    sessionID: echo.message.sessionID,
    messageID: echo.message.id,
  })
}

/** Resolves false when `before` held it back or it was stopped: nothing went out, and its echo is gone. */
export async function sendFollowupDraft(input: FollowupSendInput) {
  if (input.messageID) sendsHere(input.messageID)
  requireResearch(input.draft.agent === RESEARCH, input.sync.data.agent)
  await requireLocalEngine(input.client)
  const text = draftText(input.draft.prompt)
  const images = draftImages(input.draft.prompt)
  const messages = (input.sync.data.message?.[input.draft.sessionID] ?? []).filter(
    (message) => message.id !== input.shown?.message.id,
  )
  const difficulty =
    // "Approve and run" and "Continue the plan" start real work, however short they are.
    (runsPlan(input.draft.plan) ? ("standard" as const) : undefined) ??
    // A cached composer hint can predate computer-aware sizing. The structured draft is authoritative at dispatch.
    (ComputerSendGate.marked(input.draft.prompt) ? undefined : input.draft.difficulty) ??
    classifyTaskDifficulty(text, {
      open: workOpen(messages, (id) => input.sync.data.part?.[id]),
      plan: planPending(messages),
      ...attachments(input.draft.prompt, input.draft.context),
    })
  const agent = resolveExecutionAgent({
    planMode: input.draft.agent === "plan",
    quickRequested: input.draft.agent === "quick",
    researchRequested: input.draft.agent === RESEARCH,
    difficulty,
    current: input.draft.agent,
  })
  // A current engine decides whether a run is judged, from the request's size and this setting.
  const judge = input.draft.judge ?? (input.draft.llmJudge ? ("thorough" as const) : undefined)
  // An engine from before Vector ran the judge itself ignores that setting and runs the judge only when its model is
  // told to, so a build prompt still carries the policy. A current engine reads the setting, drops the policy before
  // the model sees it, and judges only large tasks.
  const legacyJudge = judge !== undefined && agent === "build"
  // Only with the judge on: the engine reads it when it launches the judge, and an older engine ignores it.
  const secondOpinion = judge !== undefined && input.draft.secondOpinion === true
  // With the judge on or off. A queued draft keeps the choice it was queued with.
  const codeReview = input.draft.codeReview === true
  const setBusy = () => {
    if (!input.optimisticBusy) return
    input.serverSync.session.set("session_status", input.draft.sessionID, { type: "busy" })
  }

  const setIdle = () => {
    if (!input.optimisticBusy) return
    input.serverSync.session.set("session_status", input.draft.sessionID, { type: "idle" })
  }

  // A computer mention is checked once, on the engine that will receive it.
  const gate = async () => {
    const refusal = await ComputerSendGate.check({
      prompt: input.draft.prompt,
      computer: input.computer,
      client: input.client,
    })
    if (refusal) throw refusal
  }

  const wait = async () => {
    const ok = await input.before?.()
    if (ok === false) return false
    // A queued draft may wait while the engine or its policy changes. Recheck at dispatch, before any model call.
    requireResearch(input.draft.agent === RESEARCH, input.sync.data.agent)
    await requireLocalEngine(input.client)
    // A new worktree's checkout must be populated before its engine is probed, so its mention is checked here.
    if (input.before) await gate()
    return true
  }

  // A shell line or a command has no echo to take back. True once it is its turn and it may still go.
  const goes = async (place: ReturnType<typeof queueToLeave>, ready: boolean) => {
    if (!ready) return false
    if (place.waits) await place.turn()
    if (input.stop?.aborted) return false
    return !place.waits || !input.leave || (await input.leave())
  }

  if (input.draft.shell) {
    setBusy()
    const place = queueToLeave(input.draft.sessionID, input.stop)
    try {
      if (!(await goes(place, await wait()))) {
        setIdle()
        return false
      }
      // Only a message writes its agent and model into the session. A command would leave one that was made for an
      // agent's launch out of the lists.
      const session = input.sync.session.get(input.draft.sessionID)
      if (leftOutForLaunch(session)) {
        const { vector: _, ...metadata } = session?.metadata ?? {}
        await input.client.session.update({ sessionID: input.draft.sessionID, metadata }).catch(() => undefined)
        if (input.stop?.aborted) {
          setIdle()
          return false
        }
      }
      const running = input.client.session.shell({
        sessionID: input.draft.sessionID,
        // A queued item's claim names this ID, so a reload finds the command it already ran and never runs it again.
        ...(input.messageID ? { messageID: input.messageID } : {}),
        agent: input.draft.agent,
        model: input.draft.model,
        command: text,
      })
      // The answer comes once the command has ended, and what is sent meanwhile does not wait for that.
      place.left()
      await running
      return true
    } catch (err) {
      setIdle()
      throw err
    } finally {
      place.left()
    }
  }

  const [head, ...tail] = text.split(" ")
  const cmd = head?.startsWith("/") ? head.slice(1) : undefined
  if (cmd && input.sync.data.command.find((item) => item.name === cmd)) {
    // A command sends its files only, so it would drop the mention's marker: refuse rather than send without it.
    if (ComputerSendGate.marked(input.draft.prompt))
      throw new ComputerSendGate.Refusal("computer.mention.command", "local")
    setBusy()
    const place = queueToLeave(input.draft.sessionID, input.stop)
    try {
      const ready = await wait()
      // A command starts a run like a chat message does, so it gets the same per-run cap.
      const budget = promptRunBudget({
        configured: input.sync.data.config.budget?.run,
        policy: await cachedSpendPolicy(),
      })
      if (!(await goes(place, ready))) {
        setIdle()
        return false
      }
      const args = tail.join(" ")
      const pasted = within(input.draft.pasted ?? [], text.length - args.length, args.length)
      const running = input.client.session.command({
        sessionID: input.draft.sessionID,
        // As for shell input: the claim's ID, so a reload drops a command the engine already took.
        ...(input.messageID ? { messageID: input.messageID } : {}),
        command: cmd,
        arguments: args,
        ...(pasted.length ? { pasted } : {}),
        agent: input.draft.agent,
        model: `${input.draft.model.providerID}/${input.draft.model.modelID}`,
        variant: input.draft.variant,
        executionMode: input.draft.executionMode,
        ...(input.draft.plan?.op === "request" ? { plan: true } : {}),
        ...(budget ? { budget } : {}),
        ...(judge ? { judge } : {}),
        ...(secondOpinion ? { secondOpinion } : {}),
        ...(codeReview ? { codeReview } : {}),
        parts: images.map((attachment) => ({
          id: Identifier.ascending("part"),
          type: "file" as const,
          mime: attachment.mime,
          url: attachment.dataUrl,
          // A message taken back holds the whole path as the name.
          filename: getFilename(attachment.filename),
        })),
      })
      place.left()
      await running
      return true
    } catch (err) {
      setIdle()
      throw err
    } finally {
      place.left()
    }
  }

  const echo =
    input.shown ??
    draftEcho({
      ...input,
      agent,
      images,
      text,
      messageID: input.messageID ?? Identifier.next(input.sync.data.message?.[input.draft.sessionID]),
    })
  const messageID = echo.message.id
  const baseParts = echo.parts

  const takeBack = () =>
    batch(() => {
      setIdle()
      removeEcho(input.sync, echo)
    })

  // With no worktree to wait for, the mention is checked before the session is marked busy or the message echoed, so a
  // refusal never overwrites the status of a run still going on the session (a queued item sent from the dock).
  if (!input.before) await gate()

  batch(() => {
    setBusy()
    if (!input.shown) addEcho(input.sync, echo)
  })
  const place = queueToLeave(input.draft.sessionID, input.stop)

  try {
    if (!(await wait())) {
      takeBack()
      return false
    }

    // The file map is a starting point for a session's real work. On a later message it would stay in the history and
    // be sent again on every request, while the agent already knows the code it has read; a greeting needs none.
    const history = input.sync.data.message?.[input.draft.sessionID] ?? []
    const replied = input.draft.replied === true || history.some((message) => message.role === "assistant")
    // Deep research reads the repository through its own tools when its scope takes the brain and files.
    const mapping =
      difficulty === "trivial" || replied || agent === RESEARCH
        ? undefined
        : globalThis.window?.api?.prepareAgentTask?.(input.draft.sessionDirectory, text).catch(() => undefined)
    // The file map of a large repository takes seconds.
    const preparation = await Promise.race([mapping, ...(mapping && input.stop ? [stopped(input.stop)] : [])])
    const syntheticText = [
      ...(preparation?.instruction ? [preparation.instruction] : []),
      ...(legacyJudge ? [completionPolicy(history, (id) => input.sync.data.part?.[id])] : []),
    ]
    const budget = promptRunBudget({
      configured: input.sync.data.config.budget?.run,
      policy: await cachedSpendPolicy(),
    })
    // Words that need no file map would overtake a first message that still waits for its own.
    if (place.waits) await place.turn()
    if (input.stop?.aborted || ((mapping || place.waits) && input.leave && !(await input.leave()))) {
      takeBack()
      return false
    }
    echoes.delete(messageID)
    noteSent(input.draft, messageID, !input.optimisticBusy)
    await input.client.session.promptAsync({
      sessionID: input.draft.sessionID,
      agent,
      model: input.draft.model,
      messageID,
      // The echo above is already on screen under these part ids. The instructions take the ids
      // held for them, so the parts the engine stores confirm the echo instead of sitting beside it.
      parts: withSyntheticText(baseParts, syntheticText),
      variant: input.draft.variant,
      executionMode: input.draft.executionMode,
      ...(budget ? { budget } : {}),
      ...(judge ? { judge } : {}),
      ...(secondOpinion ? { secondOpinion } : {}),
      ...(codeReview ? { codeReview } : {}),
      ...(input.draft.size && sized(agent, input.draft.size) ? { size: input.draft.size } : {}),
    })
    return true
  } catch (err) {
    forgetSent(input.draft.sessionID, messageID)
    takeBack()
    throw err
  } finally {
    place.left()
  }
}

// The size a draft carries goes with the lane it was picked for: Chat with Quick, Work or Thorough with Deep research.
function sized(agent: string, size: NonNullable<FollowupDraft["size"]>) {
  if (agent === "quick") return size === "chat"
  return agent === RESEARCH && size !== "chat"
}

/**
 * The typed text carries Deep research's Sources chip as `vector.research`, where research_plan reads the scope the
 * user chose (the CLI's --scope goes the same way). The echo carries it too, so the two stay the same part.
 */
function withResearchOptions(built: ReturnType<typeof buildRequestParts>, research: FollowupDraft["research"]) {
  if (!research?.scope) return built
  const metadata = { [RESEARCH_OPTIONS]: { scope: research.scope } }
  const [typed, ...rest] = built.requestParts
  const [echo, ...echoed] = built.optimisticParts
  if (typed?.type !== "text" || echo?.type !== "text") return built
  return {
    ...built,
    requestParts: [{ ...typed, metadata: { ...typed.metadata, ...metadata } }, ...rest],
    optimisticParts: [{ ...echo, metadata: { ...echo.metadata, ...metadata } }, ...echoed],
  }
}

/** Where the engine reads `vector run --research`'s choices and the composer's (engine `ResearchRun.OPTIONS`). */
const RESEARCH_OPTIONS = "vector.research"

/**
 * The typed text carries the spans the user pasted into it as `vector.pasted` (BrainSchema.PASTED), which the engine
 * leaves out of what Vector learns about the user: an email, a log or someone else's message vouches for nothing. The
 * composer puts pastes inline, so they stay in the one text part the message shows and restores, and its mentions keep
 * their offsets. The echo carries them too, so the two stay the same part.
 */
function withPasted(built: ReturnType<typeof buildRequestParts>, pasted: FollowupDraft["pasted"]) {
  if (!pasted?.length) return built
  const metadata = { [BrainSchema.PASTED]: pasted }
  const [typed, ...rest] = built.requestParts
  const [echo, ...echoed] = built.optimisticParts
  if (typed?.type !== "text" || echo?.type !== "text") return built
  return {
    ...built,
    requestParts: [{ ...typed, metadata: { ...typed.metadata, ...metadata } }, ...rest],
    optimisticParts: [{ ...echo, metadata: { ...echo.metadata, ...metadata } }, ...echoed],
  }
}

// The spans of a text that fall in its last `length` characters, from `start`, made relative to them: a slash
// command's arguments.
function within(spans: readonly [number, number][], start: number, length: number) {
  return spans.flatMap(([from, to]): [number, number][] => {
    const begin = Math.max(from, start) - start
    const end = Math.min(to, start + length) - start
    return begin < end ? [[begin, end]] : []
  })
}

// What the user pasted into each draft (the composer's prompt state it went into), newest last, to find in the message
// it goes out with. Kept in memory only, and each draft's own, so a paste never marks a message it did not go into.
const drafts = new WeakMap<object, readonly string[]>()
// What was pasted into the messages this window sent, by their text, so the same message brought back into a composer
// (after a failed send, from history, by Undo or by a fork) marks it again.
const sent = new Map<string, readonly string[]>()
const SENT = 64
const PASTES = 64
const PASTE_CHARS = 4_000_000

/** Notes text the user pasted into a draft, so the message that carries it marks it as pasted. */
export function rememberPaste(draft: object, text: string) {
  const clean = cleanPaste(text)
  if (!clean) return
  drafts.set(draft, newest([...(drafts.get(draft) ?? []), clean]))
}

/**
 * The draft holds a whole message again: what was pasted into it, by this window's record of what it sent or by the
 * session's own copy of the message (`marked`), is marked again when it is sent.
 */
export function restorePastes(draft: object, text: string, marked: readonly string[] = []) {
  const found = [...(sent.get(text) ?? []), ...marked].map(cleanPaste).filter(Boolean)
  if (found.length === 0) return
  const known = drafts.get(draft) ?? []
  drafts.set(draft, newest([...known, ...found.filter((item) => !known.includes(item))]))
}

/** What a draft held stands in another one now, and what was pasted into it with it. */
export function movePastes(from: object, to: object) {
  restorePastes(to, "", drafts.get(from))
  drafts.delete(from)
}

/**
 * An undo puts the message it took back into the box; with none left (`message` undefined) the box is emptied of it.
 * Words that were not sent stay, behind the message, which takes the place of the one an undo before put there (`held`:
 * the messages that can be). A terminal command shares the box with no message: it stays, and the message is the last
 * one in the history.
 *
 * `ran`: the message ran a command in the terminal (`command`), which comes back for the terminal, never as words for
 * the agent. It takes the place of a message, or of a command, that an undo before put there (`before`), and shares
 * the box with no words of the person's own: then it is the last command in the history.
 */
export function putBack(
  box: ReturnType<ReturnType<typeof usePrompt>["capture"]>,
  message: Prompt | undefined,
  held: readonly Prompt[],
  parts: readonly Part[] = [],
  ran: { command?: string; before: readonly string[] } = { before: [] },
) {
  const now = box.current()
  const terminal = terminalBox(box)
  const words = promptWords(now)
  const composer = shown.get(box)?.at(-1)
  const command: Prompt | undefined =
    ran.command === undefined ? undefined : [{ type: "text", content: ran.command, start: 0, end: ran.command.length }]
  const before = terminal && ran.before.includes(words)
  if (terminal && !before && (words.trim() || (!message && !command))) {
    if (command) return composer?.remember(command, "shell")
    if (message) composer?.remember(message, "normal")
    return
  }
  // A picture beside a command is the person's own: it waits there for the next message.
  const pictures = now.filter((part) => part.type === "image")
  const own = ownWords(terminal ? [{ type: "text", content: "", start: 0, end: 0 }, ...pictures] : now, held)
  // In Plan mode what is sent goes to the agent, whatever the box is for.
  const kept = command && ((own && promptWords(own).trim()) || composer?.planning())
  if (command && kept) composer?.remember(command, "shell")
  const put = command ? (kept ? undefined : command) : message
  if (!own) {
    if (put) box.set(put)
    if (!put) box.reset()
    return box.setShell(put !== undefined && put === command)
  }
  const next = put ? inFront(put, own, promptWords(own) ? "\n" : "") : own
  if (!terminal) cameInFront(box, now, next)
  box.set(next, promptWords(next).length)
  box.setShell(put !== undefined && put === command)
  if (!message || command) return
  const marked = parts.flatMap((part) => (part.type === "text" ? pastedIn(part) : []))
  restorePastes(box, promptWords(message), marked)
}

/** What a sent text part says the user pasted into it (BrainSchema.PASTED), as text. */
export function pastedIn(part: { text: string; metadata?: Record<string, unknown> }) {
  const spans = part.metadata?.[BrainSchema.PASTED]
  if (!Array.isArray(spans)) return []
  return spans.flatMap((span: unknown) =>
    Array.isArray(span) &&
    Number.isInteger(span[0]) &&
    Number.isInteger(span[1]) &&
    span[0] >= 0 &&
    span[0] < span[1] &&
    span[1] <= part.text.length
      ? [part.text.slice(span[0], span[1])]
      : [],
  )
}

/**
 * Where the draft's text holds what the user pasted into it. The draft's pastes go with the message: the next message
 * starts with none, and this one, brought back whole, marks them again (`restorePastes`).
 */
export function takePastes(draft: object, text: string) {
  const spans = pastedSpans(text, drafts.get(draft) ?? [])
  drafts.delete(draft)
  if (spans.length === 0) return spans
  sent.delete(text)
  sent.set(
    text,
    spans.map(([start, end]) => text.slice(start, end)),
  )
  fit(sent)
  return spans
}

// The newest pastes that fit what one draft keeps.
function newest(list: readonly string[]) {
  return list.filter(
    (_, index) =>
      list.length - index <= PASTES && list.slice(index).reduce((sum, item) => sum + item.length, 0) <= PASTE_CHARS,
  )
}

// Forgets the oldest sends until what is left fits.
function fit(record: Map<string, readonly string[]>) {
  const size = [...record.keys()].reduce((sum, text) => sum + text.length, 0)
  if (record.size <= SENT && size <= PASTE_CHARS) return
  record.delete(record.keys().next().value!)
  fit(record)
}

function cleanPaste(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u200B/g, "")
    .replaceAll("\u00a0", " ")
    .trim()
}

/**
 * Where a message's text holds what the user pasted, as sorted `[start, end]` spans. A paste is found where it stands
 * as words of its own, never inside a word, whole or, once edited, line by line. Where it cannot be placed (the text
 * holds it more often than it was pasted), or where a pasted line was changed in place and a run of three of its words
 * is left among the typed ones, the whole text is marked: it then vouches for none of its words. Text pasted and
 * deleted again marks nothing.
 */
export function pastedSpans(text: string, pasted: readonly string[]): [number, number][] {
  const plain = text.replaceAll("\u00a0", " ")
  const taken: [number, number][] = []
  // The places `needle` stands as words of its own, outside those taken: taken when there are no more of them than the
  // times it was pasted, and otherwise none of them can be told from the user's own words.
  const place = (needle: string, count: number) => {
    const free = occurrences(plain, needle)
      .map((at): [number, number] => [at, at + needle.length])
      .filter(([start, end]) => bounded(plain, start, end) && !taken.some(([from, to]) => start < to && end > from))
    if (free.length > count) return "unclear"
    taken.push(...free)
    return free.length > 0 ? "found" : "none"
  }
  // Longest first, so a short paste never takes the place of a long one that holds it.
  const missing = tally(pasted.map(cleanPaste).filter(Boolean))
    .toSorted((a, b) => b[0].length - a[0].length)
    .flatMap(([paste, count]) => {
      const whole = place(paste, count)
      if (whole === "unclear") return [WHOLE]
      if (whole === "found") return []
      const lines = paste
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
      // A long log changed somewhere is still that log: found by one of its first long lines, it marks the whole text.
      if (lines.length > MANY_LINES)
        return lines
          .filter((line) => line.length >= 20)
          .slice(0, 50)
          .some((line) => plain.includes(line))
          ? [WHOLE]
          : []
      const placed = tally(lines).map(([line, times]) => ({ line, found: place(line, times * count) }))
      if (placed.some((item) => item.found === "unclear")) return [WHOLE]
      return placed.flatMap((item) => (item.found === "none" ? [item.line] : []))
    })
  if (missing.includes(WHOLE)) return text.length ? [[0, text.length]] : []
  // What is left between the pastes found, each stretch on its own, so no run of words spans a paste.
  const left = gaps(plain, merge(taken)).map((gap) => ` ${words(gap).join(" ")} `)
  const edited = missing.some((line) => {
    const run = words(line)
    return run
      .slice(0, Math.max(0, run.length - 2))
      .some((_, at) => left.some((gap) => gap.includes(` ${run.slice(at, at + 3).join(" ")} `)))
  })
  if (edited) return [[0, text.length]]
  return merge(taken)
}

const MANY_LINES = 400
const WHOLE = "\u0000whole"
const WORD = /[\p{L}\p{N}_]/u

// Where `needle` starts in `text`, without overlaps.
function occurrences(text: string, needle: string) {
  return text
    .split(needle)
    .slice(0, -1)
    .reduce<number[]>((found, piece) => {
      found.push((found.length ? found.at(-1)! + needle.length : 0) + piece.length)
      return found
    }, [])
}

// Whether `[start, end]` neither starts nor ends inside a word: "test" pasted is not the start of "tests".
function bounded(text: string, start: number, end: number) {
  const inside = (at: number) => WORD.test(text[at - 1] ?? "") && WORD.test(text[at] ?? "")
  return !inside(start) && !inside(end)
}

// Each distinct item with the times it appears.
function tally(items: readonly string[]) {
  return [...items.reduce((count, item) => count.set(item, (count.get(item) ?? 0) + 1), new Map<string, number>())]
}

function words(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

// The text outside sorted spans that do not overlap.
function gaps(text: string, spans: readonly [number, number][]) {
  const ends = [0, ...spans.flatMap(([start, end]) => [start, end]), text.length]
  return ends.flatMap((at, index) => (index % 2 === 0 ? [text.slice(at, ends[index + 1])] : []))
}

function merge(spans: readonly [number, number][]) {
  return spans
    .toSorted((a, b) => a[0] - b[0])
    .reduce<[number, number][]>((out, span) => {
      const last = out.at(-1)
      if (last && span[0] <= last[1]) return [...out.slice(0, -1), [last[0], Math.max(last[1], span[1])]]
      return [...out, [span[0], span[1]]]
    }, [])
}

type RefusalCopy =
  | ComputerSendGate.RefusalKey
  | "computer.action.setUp"
  | "computer.action.switchModel"
  | "computer.action.checkInput"
  | "computer.inputCheck.needed"
  | "computer.action.changeShortcut"
  | "computer.action.changeInSettings"

/**
 * Tells the user why a computer-marked message stayed in the composer: the setup toast with [Set up] when onboarding
 * can fix it, the engine's sentence when the destination cannot carry it, and otherwise the situation's fixed sentence,
 * with [Switch model] and [Change in Settings] for a model that may train on prompts (section 1.4).
 */
export function showComputerRefusal(
  refusal: ComputerSendGate.Refusal,
  t: (key: RefusalCopy, params: Record<string, string>) => string,
  openSetup?: (target: ComputerSendGate.SetupTarget) => void,
  switchModel?: () => void,
) {
  const params = { name: Hands.NAME, mention: Hands.MENTION }
  if (refusal.kind === "input")
    return showToast({
      title: t("computer.inputCheck.needed", params),
      ...(openSetup
        ? { actions: [{ label: t("computer.action.checkInput", params), onClick: () => openSetup("input") }] }
        : {}),
    })
  if (refusal.kind === "shortcut")
    return showToast({
      title: t(refusal.key, params),
      ...(openSetup
        ? { actions: [{ label: t("computer.action.changeShortcut", params), onClick: () => openSetup("shortcut") }] }
        : {}),
    })
  if (refusal.kind === "setup")
    return showToast({
      title: t("computer.mention.setupFirst", params),
      ...(refusal.key === "computer.mention.setupFirst" ? {} : { description: t(refusal.key, params) }),
      ...(openSetup
        ? { actions: [{ label: t("computer.action.setUp", params), onClick: () => openSetup("setup") }] }
        : {}),
    })
  if (refusal.kind === "training")
    return showToast({
      title: t(refusal.key, params),
      variant: "error",
      actions: [
        ...(switchModel ? [{ label: t("computer.action.switchModel", params), onClick: switchModel }] : []),
        ...(openSetup
          ? [{ label: t("computer.action.changeInSettings", params), onClick: () => openSetup("training") }]
          : []),
      ],
    })
  if (refusal.kind === "engine")
    return showToast({ title: "This engine cannot run this request", description: t(refusal.key, params) })
  return showToast({ title: t(refusal.key, params), variant: "error" })
}
/** A Ready model the zero data retention banner offers as "Use {name}". */
export type ZdrChoice = { providerID: string; modelID: string; name: string }

/**
 * Zero data retention for this composer (features/zdr/use-zdr.ts): why it refuses a model, the Ready models to offer
 * in its place and Settings. The engine refuses every request it holds before anything is sent, whatever this says.
 */
export type ZdrSend = {
  /** With no model, the composer's own selection: a saved choice the Ready list can't resolve, or none. */
  refusal: (model?: { providerID: string; modelID: string }) => string | undefined
  ready: (model?: { providerID: string; modelID: string }) => readonly ZdrChoice[]
  use: (model: ZdrChoice) => void
  settings?: () => void
}

/**
 * The engine can take seconds to say what zero data retention allows, as it asks each model server on this computer
 * first. Until it has, a message stays in the composer.
 */
export type ZdrGate = {
  /** The answer is in, so a message may be checked and sent. */
  open: () => boolean
  /**
   * Waits for the answer to check `prompt` with, or the Plan pane's own message without one: true once it is in, false
   * when it could not be read.
   */
  wait: (prompt?: Prompt) => Promise<boolean>
  /** The message no longer waits: it goes on, or it was given up. */
  done: () => void
  /**
   * Asks the engine once more, right before the words leave, also when the composer went away meanwhile. True once
   * `zdr` is what the engine says now, false when it did not say.
   */
  now: () => Promise<boolean>
}

/** One message on its way, from its first Enter until its draft is cleared or it is refused. */
type Sending = {
  /** The place it was sent from, once that is known: the newest message of a place is the one that counts. */
  lane: string
  /** Whether the conversation it is for is still the open one. */
  here: () => boolean
  /** Whether an Enter on `prompt` is this same send. */
  same: (prompt: Prompt, mode: "normal" | "shell") => boolean
  /** Whether it waits to hear what zero data retention allows. */
  waiting: boolean
  /** It is the Plan pane's own message, whose words stand in no box. */
  prepared: boolean
  /** Its place among the messages of its session, once it has one, and for a first message the box of that session. */
  slot: { key: string | undefined; box?: object }
  /** Puts what was taken from its draft back, as its words stay in their box. False: only the history has them. */
  back: () => boolean
  /** Aborted once its session is stopped. */
  stop?: AbortSignal
  /**
   * Takes the message back out of the chat of the session it has just made, where it stands before it was sent, and puts
   * its words back in their box.
   */
  unshow?: () => void
}

/**
 * The engine's refusal of a prompt under zero data retention (400 with kind "ZeroDataRetention"), as the SDK threw it
 * (packages/sdk/js/src/error-interceptor.ts keeps the body under `cause`) or as a result's error.
 */
export function zdrRefusal(err: unknown) {
  const body =
    err instanceof Error && err.cause && typeof err.cause === "object" && "body" in err.cause ? err.cause.body : err
  if (!body || typeof body !== "object") return undefined
  const refusal = body as { kind?: unknown; message?: unknown }
  return refusal.kind === "ZeroDataRetention" && typeof refusal.message === "string" ? refusal.message : undefined
}

/**
 * The banner a zero data retention refusal shows: the refusal, then "Use {model}" for up to three Ready models and
 * Settings. The draft stays in the composer.
 */
export function showZdrRefusal(message: string, zdr?: ZdrSend, model?: { providerID: string; modelID: string }) {
  const use = zdr?.use
  const ready = use ? (zdr?.ready(model) ?? []).slice(0, 3) : []
  return showToast({
    title: "Zero data retention is on",
    description: message,
    variant: "error",
    actions: [
      ...ready.map((choice) => ({ label: `Use ${choice.name}`, onClick: () => use?.(choice) })),
      ...(zdr?.settings ? [{ label: "Settings", onClick: zdr.settings }] : []),
    ],
  })
}

/**
 * Foreground subagents holding the open session's turn (5.I.1): a steer joins the run only when they finish their step,
 * so the composer says so. `promote` is Move to background for them, when the engine can move them.
 */
export type ForegroundHold = { promote?: () => Promise<boolean> }

/** How long Stop waits for a research plan to close before it aborts the turn. */
const PLAN_CLOSE_MS = 3_000

// First sends of a new session that are under way, by draft. Kept outside the composer: a draft that is left and opened
// again while its worktree or its session is being made gets a new composer, and must not send a second time.
const [firstSends, setFirstSends] = createSignal<ReadonlySet<string>>(new Set())

/** How many sends of each draft have ended. One that began before the last of them ended is the same send again. */
const endedSends = new Map<string, number>()

function firstSend(key: string) {
  const before = endedSends.get(key) ?? 0
  const own = { held: false }
  return {
    /** False when another send of this draft is under way, or ended since this one began. */
    take: () => {
      if (firstSends().has(key) || (endedSends.get(key) ?? 0) !== before) return false
      own.held = true
      setFirstSends((keys) => new Set([...keys, key]))
      return true
    },
    release: () => {
      if (!own.held) return
      endedSends.set(key, before + 1)
      setFirstSends((keys) => new Set([...keys].filter((item) => item !== key)))
    },
  }
}

// Messages of existing sessions between Enter and the moment they are handed over or refused, by server and session.
// The Plan pane's own message has a place of its own beside the composer's.
const [sessionSends, setSessionSends] = createSignal<ReadonlySet<string>>(new Set())
const sessionSendKey = (scope: Parameters<typeof ScopedKey.from>[0], sessionID: string, prepared = false) =>
  ScopedKey.from(scope, `${prepared ? "plan" : "session"}:${sessionID}`)

// The last question before the words leave, by session, until it has its answer.
const lastAsked = new Map<string, Promise<boolean>>()

// The composers that show each box: a draft can be left and opened again while its message is on its way.
type Shown = {
  mode: Accessor<"normal" | "shell">
  planning: Accessor<boolean>
  remember: (words: Prompt, mode: "normal" | "shell") => void
  /** Its editor while the person writes in it. */
  editor: () => HTMLElement | undefined
  /** Called before a sent message leaves the box. */
  clearing: () => void
}
const shown = new WeakMap<object, readonly Shown[]>()
/** Where the person writes in this box now. A caret moved since the last key is in no store. */
const caretIn = (box: object) => {
  const editor = shown.get(box)?.flatMap((composer) => composer.editor() ?? [])[0]
  return editor?.contains(getSelection()?.anchorNode ?? null) ? getCursorPosition(editor) : undefined
}
/** The box was drawn again with other words in front: the person goes on where they were. */
const goOnAt = (box: object, cursor: number) =>
  shown.get(box)?.forEach((composer) => {
    const editor = composer.editor()
    if (editor) setCursorPosition(editor, cursor)
  })
/**
 * A message comes back to its box; `joined`: in front of what was written there since. `writing`: the person writes in it
 * now, and goes on where they were.
 */
const bringBack = (box: Box, message: Prompt, joined: boolean) => {
  const before = box.current()
  const caret = caretIn(box)
  const cursor = promptWords(message).length - (joined && caret !== undefined ? promptWords(before).length - caret : 0)
  if (joined) cameInFront(box, before, message)
  // A word being composed (IME) keeps the editor from being drawn again, and the next key would lose the message.
  shown.get(box)?.forEach((composer) => composer.clearing())
  box.set(message, cursor)
  if (caret !== undefined) goOnAt(box, cursor)
  return { cursor, writing: caret !== undefined }
}
/** Whether what this box holds, or what is typed into it now, goes to the terminal. */
export const terminalBox = (box: { shell: () => boolean }) =>
  box.shell() || !!shown.get(box)?.some((composer) => composer.mode() === "shell")
// Boxes still shown once their session is made, with what gives the session's box the words and the caret in them.
// `shell`: the box is a terminal's by now. Returns false when the person had written nothing since.
const started = new WeakMap<object, (shell: boolean, caret?: number) => boolean>()
// First messages that wait in the box of the session made for them, which another composer shows by then.
const firstWaits = new WeakMap<object, Sending>()

type Box = ReturnType<ReturnType<typeof usePrompt>["capture"]>
// What still has words to bring to a box, by the box it has now: a draft's may have become its session's by then.
const followers = new WeakMap<Box, Set<{ box: Box }>>()
const boxMoved = (from: Box, to: Box) => {
  const items = followers.get(from)
  if (!items || from === to) return
  followers.delete(from)
  items.forEach((item) => (item.box = to))
  followers.set(to, new Set([...(followers.get(to) ?? []), ...items]))
}

/** Keeps to `box` while something for it is on its way: `take` gives the box its words are in by now, and lets go. */
export function followBox(box: Box) {
  const item = { box }
  followers.set(box, new Set([...(followers.get(box) ?? []), item]))
  return {
    box: () => item.box,
    take: () => {
      followers.get(item.box)?.delete(item)
      return item.box
    },
  }
}

type Made = { id: string; directory: string }
// The composer of each draft on screen: its choices as they are now, to be given to the session made of the draft.
const drafting = new Map<string, () => (session: Made) => void>()

/**
 * The Editor or an agent's launch makes a session of this draft without a message. Until `release` no message can make a
 * second one. `give`: what the composer on screen gives that session. Undefined while the draft's first message is on its
 * way.
 */
export function takeDraft(draftID: string) {
  const first = firstSend(`draft:${draftID}`)
  if (!first.take()) return undefined
  return { give: drafting.get(draftID)?.(), release: first.release }
}

/** `from` is the repository the draft was in when it was sent: it may be in another by now. */
export type NewSessionWorktreeMade = (
  directory: string,
  from: { draft?: { id: string; server: DraftTab["server"] }; directory: string },
) => void

type PromptSubmitInput = {
  prompt: ReturnType<typeof usePrompt>
  info: Accessor<{ id: string; metadata?: Session["metadata"]; revert?: { messageID: string } } | undefined>
  imageAttachments: Accessor<ImageAttachmentPart[]>
  commentCount: Accessor<number>
  autoAccept: Accessor<boolean>
  mode: Accessor<"normal" | "shell">
  working: Accessor<boolean>
  /** The Signature shell is on: a message sent in Plan mode asks for a plan in the Plan pane. */
  signature?: Accessor<boolean>
  editor: () => HTMLDivElement | undefined
  queueScroll: () => void
  promptLength: (prompt: Prompt) => number
  addToHistory: (prompt: Prompt, mode: "normal" | "shell") => void
  resetHistoryNavigation: () => void
  setMode: (mode: "normal" | "shell") => void
  /** Called before a sent message leaves the editor. */
  beforeClear?: () => void
  setPopover: (popover: "at" | "slash" | null) => void
  /** The new session asks before it acts, also in a folder where new sessions do not. */
  askInSession?: Accessor<boolean>
  newSessionWorktree?: Accessor<string | undefined>
  /** The session exists, so the choice of where it starts is used up. */
  onNewSessionWorktreeReset?: (draftID: string | undefined) => void
  /** No session came of it, but its new worktree is there: the next send starts in that one. */
  onNewSessionWorktreeMade?: NewSessionWorktreeMade
  /** queueEnabled for the open session, given whether Alt+Enter flipped the mode for this message. */
  shouldQueue?: (alternate: boolean) => boolean
  queueWhileBlocked?: Accessor<boolean>
  onQueue?: (draft: FollowupDraft) => boolean | void
  /** The research plan this session waits on. Stop closes it, and the turn ends on its own with nothing searched. */
  plan?: { waiting: Accessor<boolean>; close: () => Promise<boolean> }
  onAbort?: () => void
  /** Asked at a Stop: what keeps the messages the run had not read. True once kept; they then leave the conversation. */
  unread?: (sessionID: string) => UnreadQueue | undefined
  /** What Stop, Esc and Ctrl+G stop when no scope is named (Settings → General → Stop button). */
  stopScope?: Accessor<StopScope>
  /** The live background helpers under the root session, for "Stop including helpers" and the toast after a Stop. */
  helpers?: Accessor<HelperTargets>
  /** The root's subagents running in the foreground, which hold the turn; undefined when none run. */
  foreground?: Accessor<ForegroundHold | undefined>
  /** The engine's capability flags, which pick how helpers are stopped; the server sync's copy by default. */
  capabilities?: Accessor<EngineCapabilities>
  onSubmit?: () => void
  /** Enter in the message box, which waits for its files and for the chat before `handleSubmit`. */
  enter?: (event: Event) => Promise<void> | void
  executionMode?: Accessor<"normal" | "quick" | "fast" | "research">
  /** The draft has made its session, whose page is about to open. */
  onBegin?: (sessionID: string) => void
  /** Deep research's Depth and Sources chips. */
  researchDepth?: Accessor<Depth>
  researchScope?: Accessor<Research.Scope>
  llmJudge?: Accessor<boolean>
  judgeScope?: Accessor<"thorough" | "changes">
  /** Second opinion (WP A35), sent only while the judge is on. */
  secondOpinion?: Accessor<boolean>
  /** Code review after each task, sent only while it is on and offered, with the judge on or off. */
  codeReview?: Accessor<boolean>
  autoModelRouting?: Accessor<boolean>
  connectProvider?: () => void
  /** Asks once before the first prompt to a free model whose provider may train on prompts; false keeps it unsent. */
  confirmFreeModelTraining?: (model: FreeModelChoice) => Promise<boolean>
  /** Vector Local is on: the models offered are only those on the servers the user listed. */
  localMode?: Accessor<boolean>
  /** Opens onboarding from the setup toast; the draft stays in the composer. */
  openComputerSetup?: (target: ComputerSendGate.SetupTarget) => void
  /** Opens the model picker from the may-train refusal; the draft stays in the composer. */
  switchModel?: () => void
  /** Zero data retention: a model it refuses keeps the draft in the composer, with Ready models to switch to. */
  zdr?: () => ZdrSend | undefined
  /** Whether what zero data retention allows is known, which every message waits for. */
  zdrGate?: ZdrGate
  /** Whether `model` has no context size, so a message to it is refused; if so, asks for one. */
  unsized?: (model: { providerID: string; modelID: string }) => boolean
  /** Whether the draft is by now for the cloud computer, so nothing may run here. */
  elsewhere?: () => boolean
}

export function createPromptSubmit(input: PromptSubmitInput) {
  const navigate = useNavigate()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const local = useLocal()
  const permission = usePermission()
  const prompt = input.prompt
  const layout = useLayout()
  const language = useLanguage()
  const params = useParams()
  const [search] = useSearchParams<{ draftId?: string }>()
  const tabs = useTabs()
  const planMode = usePlanMode()
  const platform = usePlatform()
  const pendingKey = (sessionID: string) => ScopedKey.from(sdk().scope, sessionID)
  // The newest message on its way from each place, the Plan pane's own beside the composer's. Its draft stays in the
  // editor until everything that may refuse it has answered, so another Enter meanwhile is the same send; an Enter on an
  // edited draft starts a newer one, and only the newest may report or send.
  const onWay = new Map<string, Sending>()
  const newest = (own: Sending) => onWay.get(own.lane) === own
  const release = (own: Sending) => {
    if (newest(own)) onWay.delete(own.lane)
  }
  // The composer's message that waits to hear what zero data retention allows.
  const [zdrWait, setZdrWait] = createSignal<Sending>()
  // Once this composer has left the page its message stays in the box, for the composer that opens there next.
  const left = { gone: false }
  onCleanup(() => (left.gone = true))
  // The message each place has waiting for its project's models. Enter on the same words is the same send; Enter on
  // corrected words takes the place of the first.
  const [modelWaits, setModelWaits] = createSignal<Readonly<Record<string, Prompt>>>({})
  const endModelWait = (lane: string) =>
    setModelWaits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== lane)))
  const place = () => JSON.stringify([sdk().scope, sdk().directory, params.id, search.draftId])

  // A message that waited and is not sent after all: its draft is still where it was written.
  const notSent = (why: string | undefined) => {
    showToast({ title: language.t("prompt.zdr.unknown.title"), description: why, variant: "error" })
  }
  const dropped = (own: Sending, boxed = true) =>
    notSent(own.prepared ? undefined : language.t(boxed ? "prompt.zdr.dropped.description" : "vxs.unsent.history"))
  /** A message no longer waits to hear what zero data retention allows: it goes on, or it was given up. */
  const heard = (own: Sending) => {
    own.waiting = false
    if (zdrWait() !== own) return
    setZdrWait(undefined)
    input.zdrGate?.done()
  }
  // Nothing that waited goes later, once the user stopped it, sent another one or its composer went away.
  const stopWaiting = (which: (own: Sending) => boolean) =>
    [...onWay.values()]
      .filter((own) => own.waiting && which(own))
      .forEach((own) => {
        release(own)
        heard(own)
        dropped(own)
      })
  onCleanup(() => stopWaiting(() => true))
  // The same for whatever else a message waits for, once its session is stopped, wherever that was pressed and whether
  // this composer is still there. One whose words have left the box is taken back where it is sent.
  const giveUp = (own: Sending) => {
    if (!newest(own)) return
    release(own)
    heard(own)
    releaseSlot(own.slot)
    endModelWait(own.lane)
    own.unshow?.()
    dropped(own, own.back())
  }

  // This composer can stay while the page goes from one box to another.
  createEffect(() => {
    const box = prompt.capture()
    const own: Shown = {
      mode: () => input.mode(),
      planning: () => planMode.enabled(),
      remember: (words, mode) => input.addToHistory(words, mode),
      editor: () => {
        const editor = input.editor()
        return editor && document.activeElement === editor ? editor : undefined
      },
      clearing: () => input.beforeClear?.(),
    }
    shown.set(box, [...(shown.get(box) ?? []), own])
    onCleanup(() => {
      const caret = caretIn(box)
      const others = shown.get(box)!.filter((item) => item !== own)
      shown.set(box, others)
      if (others.length) return
      if (!started.get(box)?.(input.mode() === "shell", caret)) return
      // The keyboard goes along: with no box focused, a Space typed next would scroll the page and be missing.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return
        document.querySelector<HTMLElement>('[data-component="prompt-input"]')?.focus()
      })
    })
  })
  createEffect(() => {
    const draftID = search.draftId
    if (!draftID || params.id) return
    // Read at once: the person can be on another page by the time the session is there.
    const take = () => {
      const box = prompt.capture()
      const accept = !planMode.enabled() && input.autoAccept()
      const ask = input.askInSession?.()
      const cloud = input.elsewhere?.()
      const keep = local.session.keep()
      const client = sdk().client
      return (session: Made) => {
        if (accept) permission.startWith(session.id, session.directory, true)
        // Manual chosen since then wins, as in a send.
        if (ask || input.askInSession?.()) permission.startWith(session.id, session.directory, false)
        if (cloud)
          showToast({
            title: language.t("vxs.composer.host.cloud.left"),
            description: language.t("vxs.composer.host.cloud.left.about"),
          })
        const pass = passUnsent(box, session)
        if (!shown.get(box)?.length) {
          keep(session.directory, session.id)
          // Another page of this server has its own copy of these choices by now, but every page asks the engine.
          if (accept || ask) void permission.settle(session.id, session.directory, client)
          return void pass(false)
        }
        local.session.promote(session.directory, session.id)
        // Now, so that the history has the command by the time the session's composer reads it.
        if (box.terminal()) pass(true)
        started.set(box, pass)
      }
    }
    drafting.set(draftID, take)
    onCleanup(() => drafting.get(draftID) === take && drafting.delete(draftID))
  })

  /** Copies of a session's messages that wait. */
  const copies = (scope: ServerScope, sessionID: string) =>
    waitingCopies({
      backend: followupBackend(platform),
      locks: navigatorLocks() ?? sharedPageLocks(),
      key: waitingKey(scope, sessionID),
    })
  // The conversation this box writes in, once both are read.
  const written = createMemo(() => {
    if (!params.id || !prompt.ready() || !sync().data.message?.[params.id]) return undefined
    return params.id
  })
  // A message that waited when the app ended without a word stands in no box. Unless the engine got it, it comes back.
  createEffect(
    on(written, (sessionID) => {
      if (!sessionID) return
      const box = prompt.capture()
      const client = sdk().client
      void copies(sdk().scope, sessionID).left(async (message) => {
        const answer = await client.session
          .message({ sessionID, messageID: message.messageID }, { throwOnError: false })
          .catch(() => undefined)
        if (answer?.data) return true
        if (answer?.response?.status !== 404) return false
        const now = box.current()
        const pictures = new Set(now.flatMap((part) => (part.type === "image" ? [part.id] : [])))
        const there =
          !blank(message.prompt) &&
          promptWords(now).startsWith(promptWords(message.prompt)) &&
          message.prompt.every((part) => part.type !== "image" || pictures.has(part.id))
        if (!there && terminalBox(box)) {
          input.addToHistory(message.prompt, "normal")
          notSent(language.t("vxs.unsent.history"))
          return true
        }
        message.context.forEach(box.context.add)
        if (!there) bringBack(box, blank(now) ? message.prompt : inFront(message.prompt, now), !blank(now))
        return true
      })
    }),
  )

  const errorMessage = (err: unknown) => {
    if (err && typeof err === "object" && "data" in err) {
      const data = (err as { data?: { message?: string } }).data
      if (data?.message) return data.message
    }
    if (err instanceof Error) return err.message
    return language.t("common.requestFailed")
  }

  const workspaceAvailable = async () => {
    if (!params.id) return true
    return sdk()
      .client.file.list({ path: "." })
      .then(() => true)
      .catch((err) => {
        showToast({
          title: "Repository folder unavailable",
          description: formatServerError(err, language.t, "Reopen the repository from its existing folder."),
          variant: "error",
          duration: 10_000,
        })
        return false
      })
  }

  // The session a stop is for, read once: a toast's action may run after the user opened another conversation.
  const stopTarget = (sessionID: string) => ({
    sessionID,
    client: sdk().client,
    capabilities: input.capabilities?.() ?? serverSync().capabilities?.() ?? NO_CAPABILITIES,
    targets: input.helpers?.() ?? NO_HELPERS,
    // What the stopped run had not read waits above the box again.
    queue: input.unread?.(sessionID),
  })

  // "Stop including helpers": the main turn and every helper this conversation started (5.I.2).
  const stopAll = async (target: ReturnType<typeof stopTarget>) => {
    const unread = beforeStop(target)
    const result = await stopSession(target).catch((error: unknown) => {
      showToast({
        variant: "error",
        title: language.t("prompt.toast.stopFailed.title"),
        description: errorMessage(error),
      })
      return undefined
    })
    if (!result || result.goesOn) unread.failed()
    if (!result) return
    if (!result.goesOn) void unread.stopped()
    if (result.failed > 0) {
      showToast({
        variant: "error",
        title: language.t("prompt.toast.stopHelpersFailed.title"),
        description: language.t("prompt.toast.stopHelpersFailed.description"),
      })
      return
    }
    if (result.excluded > 0)
      showToast({
        title: language.t("prompt.toast.workspacesKept.title"),
        description: language.t("prompt.toast.workspacesKept.description"),
      })
  }

  // Sessions whose waiting plan Stop is closing.
  const closing = new Set<string>()

  // The person has just pressed Send, so the one thing missing opens at once; the message stays in the composer.
  const refuseComputer = (refusal: ComputerSendGate.Refusal) => {
    if (refusal.kind === "input" && input.openComputerSetup) return input.openComputerSetup("input")
    showComputerRefusal(refusal, language.t, input.openComputerSetup)
  }

  /**
   * Stops the open session. Without a scope it uses the Stop button setting, so Esc, Ctrl+G and Stop agree. The main
   * turn alone is the unchanged abort; after it, a toast says how many helpers still work and offers to stop them too.
   * `answered` leaves a failure's words to the caller.
   */
  const abort = async (scope: StopScope = input.stopScope?.() ?? "turn", answered = false) => {
    stopWaiting((own) => own.here())
    const sessionID = params.id
    if (!sessionID) return Promise.resolve()
    stopWaits(sessionID)
    // Read before anything is awaited: another session can be open by the time a plan has closed.
    const target = stopTarget(sessionID)
    const todos = serverSync().session
    stopComputer(platform, sessionID)
    // What waits in the queue is held first. After a plan closes the turn goes on to its end by itself.
    input.onAbort?.()
    // A second Stop while the plan is closing goes straight to the abort.
    if (scope !== "all" && input.plan?.waiting() && !closing.has(sessionID)) {
      closing.add(sessionID)
      const closed = await Promise.race([
        input.plan.close(),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), PLAN_CLOSE_MS)),
      ])
      if (!closing.delete(sessionID) || closed) return
    }
    closing.delete(sessionID)

    todos.set("todo", sessionID, [])

    if (pending.has(pendingKey(sessionID))) return Promise.resolve()
    if (scope === "all") return stopAll(target)
    const unread = beforeStop(target)
    const stopped = await target.client.session
      .abort({
        sessionID,
      })
      .then(
        () => true,
        () => false,
      )
    if (!stopped && !answered)
      showToast({
        variant: "error",
        title: language.t("prompt.toast.stopFailed.title"),
        description: language.t("prompt.toast.stopFailed.description"),
      })
    if (!stopped) unread.failed()
    if (stopped) void unread.stopped()
    const left = target.targets.count
    if (left === 0 || !stopped) return stopped
    showToast({
      title: language.t(left === 1 ? "prompt.toast.helpersLeft.title.one" : "prompt.toast.helpersLeft.title.other", {
        count: left,
      }),
      actions: [
        // The session this Stop was for, never whichever one is open when the button is clicked. Its todos were
        // cleared by the Stop above; a message can wait or its queue go on again since.
        {
          label: language.t("prompt.toast.helpersLeft.stopAll"),
          onClick: () =>
            fromNotice(() => {
              stopWaits(sessionID)
              void stopAll(target)
            }, MESSAGE_BOX),
        },
        {
          label: language.t("prompt.toast.helpersLeft.showTasks"),
          onClick: () => fromNotice(() => backgroundTasksPane.open(), TASKS_PANE),
        },
      ],
    })
    return stopped
  }

  const restoreCommentItems = (
    target: ReturnType<ReturnType<typeof usePrompt>["capture"]>,
    items: (ContextItem & { key: string })[],
  ) => {
    for (const item of items) {
      target.context.add({
        type: "file",
        path: item.path,
        selection: item.selection,
        comment: item.comment,
        commentID: item.commentID,
        commentOrigin: item.commentOrigin,
        preview: item.preview,
        diff: item.diff,
        plan: item.plan,
      })
    }
  }

  const seed = (dir: string, info: Session) => {
    serverSync().session.begin(info)
    const [, setStore] = serverSync().child(dir)
    setStore("session", (list: Session[]) => {
      const result = Binary.search(list, info.id, (item) => item.id)
      const next = [...list]
      if (result.found) {
        next[result.index] = info
        return next
      }
      next.splice(result.index, 0, info)
      return next
    })
  }

  /** The folder a new session starts in: the one that is open, the chosen worktree, or one made now. */
  const startFolder = async (destination: ReturnType<typeof sdk>, selection: string) => {
    if (selection === "main") return destination.directory
    if (selection !== "create") return selection
    const failed = (description: string) =>
      void showToast({ title: language.t("prompt.toast.worktreeCreateFailed.title"), description })
    const made = await destination.client.worktree
      .create({ directory: destination.directory })
      .then((answer) => answer.data)
      .catch((error) => failed(errorMessage(error)))
    if (!made?.directory) return failed(language.t("common.requestFailed"))
    WorktreeState.pending(destination.scope, made.directory)
    return made.directory
  }

  /** The page goes on to the session its draft has just made. */
  const openSession = (
    session: Session,
    directory: string,
    draft: { id: string; server: DraftTab["server"] } | undefined,
    box: { full: boolean; plan: boolean },
    model?: { providerID: string; modelID: string },
  ) => {
    seed(directory, session)
    if (box.full && !box.plan) permission.startWith(session.id, directory, true)
    // Manual when it was sent, or chosen since. The folder it starts in may be another one than the box spoke for, with
    // Full access of its own, or have got that since, or have it in stored settings that are not read yet.
    const manual = !box.full || !input.autoAccept()
    const full = !permission.ready() || permission.wantsAutoAccept(session.id, directory)
    if (input.askInSession?.() || (manual && full)) permission.startWith(session.id, directory, false)
    local.session.promote(directory, session.id, model)
    input.onBegin?.(session.id)
    layout.handoff.setTabs(base64Encode(directory), session.id)
    if (draft) return tabs.promoteDraft(draft.id, { server: draft.server, sessionId: session.id })
    navigate(`/${base64Encode(directory)}/session/${session.id}`)
  }

  /** Gives a session that was made without a message what stands in its draft's box. */
  const passUnsent = (box: ReturnType<typeof prompt.capture>, session: Made) => {
    const next = prompt.capture({ dir: base64Encode(session.directory), id: session.id })
    const copy = () => {
      next.set(box.current(), promptWords(box.current()).length)
      next.context.items().forEach((item) => next.context.remove(item.key))
      box.context.items().forEach(next.context.add)
    }
    // Saved with the session at once: Vector can be closed before its page is drawn, and the draft's own copy goes.
    if (!box.shell()) copy()
    return (terminal: boolean) => {
      started.delete(box)
      boxMoved(box, next)
      // The session's box would send a terminal command as a message. The box knows what it holds by now; the composer
      // that asked for the session can be gone.
      const command = terminal || box.shell()
      if (command && box.dirty()) input.addToHistory(box.current(), "shell")
      if (command) next.reset()
      if (!command) {
        copy()
        restorePastes(next, "", drafts.get(box))
      }
      drafts.delete(box)
      box.reset()
      return !command
    }
  }

  /**
   * Makes a draft's session with the draft's words in its box, and sends nothing: a job for the cloud computer starts
   * from an open conversation. `made` is told the session before its page opens.
   */
  const openUnsent = async (made: (sessionID: string) => void) => {
    const key = firstSendKey()
    if (!key || firstSending() || started.has(prompt.capture())) return
    const first = firstSend(key)
    if (!first.take()) return
    const destination = sdk()
    const box = prompt.capture()
    const draftID = search.draftId
    const draft = draftID ? { id: draftID, server: tabs.draft(draftID).server } : undefined
    const from = { ...(draft ? { draft } : {}), directory: destination.directory }
    const selection = input.newSessionWorktree?.() || "main"
    // As the box shows it now: it can change, and leaving the page ends Plan mode, while the session is being made.
    const shows = { full: input.autoAccept(), plan: planMode.enabled() }
    const directory = await startFolder(destination, selection)
    if (!directory) return first.release()
    const client =
      directory === destination.directory
        ? destination.client
        : destination.createClient({ directory, throwOnError: true })
    const session = await client.session
      .create({ title: initialSessionTitle(promptWords(box.current()), []) })
      .then((answer) => answer.data ?? undefined)
      .catch((error) => {
        showToast({ title: language.t("prompt.toast.sessionCreateFailed.title"), description: errorMessage(error) })
        return undefined
      })
      .finally(first.release)
    if (!session) {
      if (selection === "create") input.onNewSessionWorktreeMade?.(directory, from)
      return
    }
    input.onNewSessionWorktreeReset?.(draftID)
    made(session.id)
    // The box stays on screen until the session's page is drawn, so its words go over then.
    const pass = passUnsent(box, { id: session.id, directory })
    const open = !!shown.get(box)?.length
    if (open) started.set(box, pass)
    openSession(session, directory, draft, shows)
    if (!open) pass(false)
  }

  const isCustomCommand = (text: string) => {
    const [head] = text.split(" ")
    return head.startsWith("/") && sync().data.command.some((command) => command.name === head.slice(1))
  }

  // The model a custom command names, its own or its agent's, which the engine runs it with.
  const commandModel = (text: string) => {
    const [head] = text.split(" ")
    const command = head.startsWith("/") ? sync().data.command.find((item) => item.name === head.slice(1)) : undefined
    if (!command) return undefined
    if (!command.model) return local.agent.list().find((item) => item.name === command.agent)?.model
    const [providerID, ...rest] = command.model.split("/")
    return { providerID, modelID: rest.join("/") }
  }

  // A draft keeps its key when it is moved to another repository or server while its message is on its way.
  const firstSendKey = () => {
    if (params.id) return undefined
    return search.draftId ? `draft:${search.draftId}` : ScopedKey.from(sdk().scope, `directory:${sdk().directory}`)
  }

  /** The first message of this draft is on its way: its worktree or its session is being made. */
  const firstSending = () => {
    const key = firstSendKey()
    return !!key && firstSends().has(key)
  }
  /** That, or a message of the open session the engine has not taken yet. */
  const sending = () => {
    const waiting = modelWaits()[place()]
    if (waiting && same(waiting, prompt.current())) return true
    if (zdrWait()?.same(prompt.current(), planMode.enabled() ? "normal" : input.mode())) return true
    return params.id ? sessionSends().has(sessionSendKey(sdk().scope, params.id)) : firstSending()
  }

  /** `alternate`: Alt+Enter, which flips Steer and Queue for this one message. */
  const handleSubmit = async (event: Event, options?: { alternate?: boolean }) => {
    await send(event, options)
  }

  /** `prepared`: the Plan pane's own message, sent in place of what the editor holds. Resolves true once it is sent. */
  const send = (event: Event, options?: { alternate?: boolean; prepared?: PlanMessage }) => {
    event.preventDefault()
    // The composer's own message on its way does not hold back a plan's button.
    if (!options?.prepared && sending()) {
      const before = onWay.get(place()) ?? firstWaits.get(prompt.capture())
      const mode = planMode.enabled() ? "normal" : input.mode()
      // The same words are the same send, and an emptied box asks for nothing. Others wait for this one to go.
      if (before && prompt.dirty() && !before.same(prompt.current(), mode)) notSent(language.t("vxs.unsent.before"))
      return Promise.resolve(undefined)
    }
    // Or it went, and this page is about to be the session's.
    if (firstSending() || started.has(prompt.capture())) return Promise.resolve(undefined)
    const key = firstSendKey()
    const first = key ? firstSend(key) : undefined
    const own: Sending = {
      lane: "",
      here: () => false,
      same: () => false,
      waiting: false,
      prepared: !!options?.prepared,
      slot: { key: undefined },
      back: () => true,
    }
    const stop = () => giveUp(own)
    const watch = (sessionID: string) => {
      own.stop = stopSignal(sessionID)
      own.stop.addEventListener("abort", stop)
    }
    const sessionID = options?.prepared?.sessionID ?? params.id
    if (sessionID) watch(sessionID)
    return submit(options, first, own, watch).finally(() => {
      own.stop?.removeEventListener("abort", stop)
      own.unshow?.()
      first?.release()
      releaseSlot(own.slot)
      release(own)
    })
  }

  const releaseSlot = (slot: Sending["slot"]) => {
    const key = slot.key
    if (!key) return
    slot.key = undefined
    if (slot.box) firstWaits.delete(slot.box)
    setSessionSends((keys) => new Set([...keys].filter((item) => item !== key)))
  }

  const submit = async (
    options: { alternate?: boolean; prepared?: PlanMessage } | undefined,
    first: ReturnType<typeof firstSend> | undefined,
    own: Sending,
    /** The session it goes to is there, which can be stopped from now on. */
    watch: (sessionID: string) => void,
    /** Sent before, and started over once what it waited for was there: `models` once those were. */
    waited?: { models: boolean },
  ): Promise<boolean | undefined | { sending: Promise<boolean> }> => {
    // Read once, before anything is awaited: the chip can change while the message is on its way.
    const worktreeSelection = input.newSessionWorktree?.() || "main"
    const alternate = options?.alternate === true
    const prepared = options?.prepared

    const target = prepared ? planTarget(prepared) : prompt.capture()
    const submission = createPromptSubmissionState({
      target,
      prompt: target.current(),
      context: target.context.items().slice(),
    })
    const currentPrompt = submission.prompt
    const context = submission.context
    const text = currentPrompt.map((part) => ("content" in part ? part.content : "")).join("")
    const isPlanMode = planMode.enabled()
    const mode = isPlanMode || prepared ? "normal" : input.mode()
    // A picture is no part of a terminal command: it waits in the box for the next message.
    const images = prepared || mode === "shell" ? [] : input.imageAttachments().slice()
    const sent = mode === "shell" ? currentPrompt.filter((part) => part.type !== "image") : currentPrompt
    const chosenExecutionMode = input.executionMode?.() ?? "normal"
    // An approved plan is built, whichever lane the composer's next message would take.
    const requestedExecutionMode = prepared && chosenExecutionMode !== "fast" ? "normal" : chosenExecutionMode
    const executionMode = requestedExecutionMode === "fast" ? "fast" : "normal"

    if (text.trim().length === 0 && images.length === 0 && input.commentCount() === 0) {
      // Emptied while it waited: that asked for nothing, least of all to stop the run.
      if (input.working() && !waited) void abort()
      return
    }
    // `/workflow` or `/workflow <name>` opens the saved-workflow form on the session page (5.I.4), unless the engine
    // lists a command of that name. The form checks the plan before anything runs; nothing is sent from here.
    const workflow = workflowOpen({
      text,
      mode,
      sessionID: params.id,
      commands: sync().data.command,
      workflows: (input.capabilities?.() ?? serverSync().capabilities?.() ?? NO_CAPABILITIES).workflows,
      attachments: images.length + input.commentCount(),
    })
    if (workflow) {
      if (ComputerSendGate.marked(currentPrompt)) {
        showComputerRefusal(new ComputerSendGate.Refusal("computer.mention.command", "local"), language.t)
        return
      }
      submission.clear()
      input.setPopover(null)
      window.dispatchEvent(new CustomEvent<WorkflowOpenDetail>(WORKFLOW_EVENT, { detail: workflow }))
      return
    }

    // Shell commands and custom commands carry no mention markers, so a pill there would be dropped silently. Deep
    // research and Quick mode answer with agents that have no computer tool (resolveExecutionAgent), so a pill there
    // would do nothing; Plan mode keeps its own agent in Quick mode.
    const marked = ComputerSendGate.marked(currentPrompt)
    const unsupported = !marked
      ? undefined
      : mode === "shell"
        ? "computer.mention.shell"
        : isCustomCommand(text)
          ? "computer.mention.command"
          : requestedExecutionMode === "research"
            ? "computer.mention.research"
            : requestedExecutionMode === "quick" && !isPlanMode
              ? "computer.mention.quick"
              : undefined
    if (unsupported) {
      showComputerRefusal(new ComputerSendGate.Refusal(unsupported, "local"), language.t)
      return
    }

    const destination = sdk()
    // The session route keeps this composer when only the session changes, so a send that outlasts a switch would
    // otherwise go to the session now open. A draft tab has no session id: its draft id names it instead, and the tab
    // the send started on is the one promoted to the new session.
    const sessionID = prepared?.sessionID ?? params.id
    const draftID = search.draftId
    const from = {
      ...(draftID ? { draft: { id: draftID, server: tabs.draft(draftID).server } } : {}),
      directory: destination.directory,
    }
    const route = params.serverKey ? `server/${params.serverKey}` : base64Encode(destination.directory)
    const page = sessionID && `/${route}/session/${sessionID}`
    const draftTab = () => tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === draftID)
    const elsewhere = () => sdk().client !== destination.client || params.id !== sessionID || search.draftId !== draftID
    // "Use {model}" can be clicked after another session was opened: it is not that one's model to change.
    const zdrNow = () => {
      const zdr = input.zdr?.()
      return zdr && { ...zdr, use: (model: ZdrChoice) => (elsewhere() ? undefined : zdr.use(model)) }
    }
    // A draft moved to another repository keeps its id, and this composer, built again there, cannot see it.
    const rebased = () =>
      !!from.draft && !sameRepository(draftTab(), { server: from.draft.server, directory: from.directory })
    /**
     * Several checks below wait, and the page can show another session by then: the message stays in its own box. The
     * person is told, as nothing on the page they see now shows it; a draft they closed is no box to point to. Today's
     * design says it only after the folder check (`always`).
     */
    const strayed = (always = false) => {
      if (!elsewhere() && !rebased()) return false
      if ((!always && !input.signature?.()) || (from.draft && !draftTab())) return true
      showToast({
        title: language.t("prompt.toast.promptSendFailed.title"),
        description: prepared
          ? undefined
          : rebased()
            ? "Its repository changed before it was sent. It is still in the message box."
            : "You went to another page before it was sent. It is still in its message box.",
        ...(page && !prepared
          ? { actions: [{ label: language.t("followup.toast.openSession"), onClick: () => navigate(page) }] }
          : {}),
      })
      return true
    }
    own.lane = prepared ? `plan:${place()}` : place()
    own.here = () => !elsewhere() && !rebased()
    own.same = (words, other) => own.here() && other === mode && same(words, currentPrompt)
    if (!newest(own)) {
      // The one before this may be past its checks already, and is on its way out.
      if (sessionID && sessionSends().has(sessionSendKey(destination.scope, sessionID, !!prepared))) return
      if (onWay.get(own.lane)?.same(currentPrompt, mode)) return
      // An edited draft takes the place of the one that waited here. One that waits for another conversation is given up.
      const before = onWay.get(own.lane)
      if (before) heard(before)
      endModelWait(own.lane)
      onWay.set(own.lane, own)
      stopWaiting((other) => !other.here())
    }

    // A shell command asks no model. Anything else waits until what zero data retention allows is known, then starts
    // over with the model and settings as they are by then. A draft edited meanwhile, turned into a shell command or
    // left for another conversation, is not sent.
    const zdrGate = mode === "shell" ? undefined : input.zdrGate
    const kept = () =>
      same(target.current(), currentPrompt) && (planMode.enabled() || !!prepared || input.mode() !== "shell")
    const unread = () => notSent(prepared ? ZDR_UNKNOWN : language.t("prompt.zdr.unknown.description"))
    if (zdrGate && !zdrGate.open()) {
      own.waiting = true
      if (!prepared) setZdrWait(own)
      const known = await zdrGate.wait(prepared ? undefined : currentPrompt)
      // Given up meanwhile, which the person was told.
      if (!newest(own)) return
      heard(own)
      if (strayed(true)) return
      if (!kept()) return void dropped(own)
      if (!known) return void unread()
      return submit(options, first, own, watch, waited ?? { models: false })
    }
    if (marked) {
      const refusal = await ComputerSendGate.check({
        prompt: currentPrompt,
        computer: platform.computer,
        client: destination.client,
      })
      if (!newest(own)) return
      if (refusal) {
        refuseComputer(refusal)
        return
      }
      // The user kept editing while the gate read: the composer now holds a newer draft than this message.
      if (!same(target.current(), currentPrompt)) return
    }
    // A second Enter while a slow engine answers is the same send: it must not run the work twice. Taken before the first
    // question to the engine, or two sends wait for its answer side by side.
    if (sessionID) {
      const key = sessionSendKey(destination.scope, sessionID, !!prepared)
      if (sessionSends().has(key)) return
      own.slot.key = key
      setSessionSends((keys) => new Set([...keys, key]))
    }
    // Right after the app has started, the project's lists can still be on their way.
    const unlisted =
      !waited?.models && (!sync().data.provider_ready || (!sync().data.agent_read && sync().data.agent.length === 0))
    try {
      requireResearch(!unlisted && mode !== "shell" && requestedExecutionMode === "research", sync().data.agent)
      await requireLocalEngine(destination.client)
    } catch (error) {
      showToast({ title: "This engine cannot run this request", description: errorMessage(error) })
      return
    }
    if (!newest(own) || strayed()) return

    // Nothing is sent with a model the project's own settings may have closed, or before its agents are known: the lists
    // come first.
    if (unlisted) {
      const waiting = own.lane
      const before = modelWaits()[waiting]
      if (before && same(before, currentPrompt)) return
      setModelWaits((current) => ({ ...current, [waiting]: currentPrompt }))
      // Here a corrected message may take the place of this one, so the session is free until the models are known.
      releaseSlot(own.slot)
      await Promise.all([
        serverSync().providersSettled?.(destination.directory),
        serverSync().agentsSettled?.(destination.directory),
      ])
      if (!newest(own) || modelWaits()[waiting] !== currentPrompt) return
      endModelWait(waiting)
      if (strayed()) return
      // Of a composer that left and came back, or made room for a question, the words stand in the box.
      if (left.gone) return void dropped(own)
      // Edited while it waited: the composer now holds a newer draft than this message. Or Escape or "!" made a message
      // of a command, or the other way round: it must not run as what it was not.
      if (
        !same(target.current(), currentPrompt) ||
        (planMode.enabled() || prepared ? "normal" : input.mode()) !== mode
      ) {
        if (input.signature?.())
          showToast({
            title: language.t("vxs.new.waiting.title"),
            description: language.t("vxs.new.waiting.changed"),
          })
        return
      }
      // The mode, the comments and the worktree may have changed meanwhile, so everything is read again.
      return submit(options, first, own, watch, { models: true })
    }
    const currentModel = local.model.current()
    const currentAgent = local.agent.current()
    const selectedVariant = local.model.variant.current()
    // Under zero data retention the picker lists only Ready models, so a choice none of them resolves (an old
    // conversation's free model, or nothing Ready yet) gets the composer's reason, not the connect flow.
    const unresolved = currentModel || mode === "shell" ? undefined : zdrNow()
    const unresolvedHeld = unresolved?.refusal()
    if (unresolved && unresolvedHeld) {
      showZdrRefusal(unresolvedHeld, unresolved)
      return
    }
    // With no connected provider the model picker is empty, so asking the user
    // to choose a model is a dead end. Send them to the connect flow instead and
    // leave the prompt in the editor so they can send it once a model exists.
    // The list is also empty while the provider catalog is still loading or after
    // it failed to load, so only take this branch once it has loaded successfully.
    if (!currentModel && sync().data.provider_loaded && local.model.list().length === 0) {
      showToast({
        title: language.t("prompt.toast.providerRequired.title"),
        // Only the desktop app can sign in to Vector from here; elsewhere the engine signs in with `vector login`.
        description: language.t(
          platform.vectorAccount
            ? "prompt.toast.providerRequired.description"
            : "prompt.toast.providerRequired.descriptionEngine",
        ),
      })
      input.connectProvider?.()
      return
    }
    if (!currentModel || !currentAgent) {
      showToast({
        title: language.t("prompt.toast.modelAgentRequired.title"),
        description: language.t("prompt.toast.modelAgentRequired.description"),
      })
      return
    }

    // A social message takes the quick lane only when no work waits on the user; then it answers that work. A bare "ok"
    // after a plan from Plan mode carries the plan out.
    const messages = params.id ? (sync().data.message?.[params.id] ?? []) : []
    const difficulty =
      mode === "normal" && !prepared && !text.trim().startsWith("/")
        ? classifyTaskDifficulty(text, {
            open: workOpen(messages, (id) => sync().data.part?.[id]),
            plan: planPending(messages),
            ...attachments([...currentPrompt.filter((part) => part.type !== "image"), ...images], context),
          })
        : ("standard" as const)
    // Hiding a model in Settings is how the first-run tour tells people to
    // control what Vector uses, so routing must not reach past that filter and
    // pick something they deliberately turned off.
    const allModels = typeof local.model.list === "function" ? local.model.list() : [currentModel]
    const availableModels = allModels.filter(
      (item) =>
        item.id === currentModel.id ||
        typeof local.model.visible !== "function" ||
        local.model.visible({ providerID: item.provider.id, modelID: item.id }),
    )
    // Automatic routing upgrades the model for work it judges complex, which
    // spends the user's own key at up to an order of magnitude more per token.
    // Opt-in only. A free selection remains within guarded free models, and
    // unsupported images require the user to explicitly choose another model.
    const taskRoute = input.autoModelRouting?.()
      ? routeModelForTask({ difficulty, current: currentModel, available: availableModels })
      : { model: currentModel, routed: false }
    const hasImageInput = images.some((attachment) => attachment.mime.startsWith("image/"))
    const imageRoute = hasImageInput
      ? routeModelForImages({ current: taskRoute.model, available: availableModels })
      : undefined
    if (hasImageInput && !imageRoute?.model) {
      // With Vector Local on, the models listed are only those on the user's servers; images can go nowhere else.
      if (input.localMode?.()) {
        showToast({ ...NO_VISION, variant: "error", duration: 10_000 })
        return
      }
      showToast({
        title: "Connect an image-capable model",
        description: isFreeModelSelection(currentModel)
          ? "Free models currently accept text only. Remove the image to continue with your free model."
          : availableModels.some((item) => item.provider.id === ModelPlanStatus.PROVIDER_ID && supportsImageInput(item))
            ? "This model accepts text only, and Vector never switches to Vector Codium on its own. Choose a model with image input, then send again."
            : "The connected models only accept text. Choose or connect a model with image input, then send again.",
        variant: "error",
        duration: 10_000,
      })
      return
    }
    const routed = {
      model: imageRoute?.model ?? taskRoute.model,
      task: taskRoute.routed,
      image: imageRoute?.routed ?? false,
    }
    const variant = input.autoModelRouting?.()
      ? routeVariantForTask({
          difficulty,
          selected: selectedVariant,
          variants: Object.keys(routed.model.variants ?? {}),
        })
      : selectedVariant
    const model = {
      modelID: routed.model.id,
      providerID: routed.model.provider.id,
    }
    // The picture of an element picked in Preview goes only to a model that reads images, and never picks the model.
    const shots = routeModelForImages({ current: routed.model, available: [] }).model !== undefined
    // A session can remember the hidden `plan` agent after Plan Mode is turned
    // off. Never carry that read-only agent into an ordinary build submission.
    const resolvedAgent = resolveSubmissionAgent({
      planMode: isPlanMode,
      current: currentAgent.name,
      available: local.agent.list(),
    })
    const judge = input.llmJudge?.() ? (input.judgeScope?.() ?? "thorough") : undefined
    const secondOpinion = judge !== undefined && input.secondOpinion?.() === true
    const codeReview = input.codeReview?.() === true
    const agent = resolveExecutionAgent({
      planMode: isPlanMode,
      quickRequested: requestedExecutionMode === "quick",
      researchRequested: mode !== "shell" && requestedExecutionMode === "research",
      difficulty,
      current: resolvedAgent,
    })
    const researchSize = agent === RESEARCH ? sizeOf(input.researchDepth?.() ?? "auto") : undefined
    const researchScope = agent === RESEARCH ? input.researchScope?.() : undefined

    // A shell command asks no model. Anything else to a model zero data retention refuses stays in the composer.
    const refused = () => {
      const zdr = mode === "shell" ? undefined : zdrNow()
      const held = zdr?.refusal(model)
      if (held) showZdrRefusal(held, zdr, model)
      return held !== undefined
    }
    // The last question before the words leave. What went before it took time, and the settings may have changed since.
    const allowed = async () => {
      const known = !zdrGate || (await zdrGate.now())
      // Stopped meanwhile, which the person was told.
      if (own.stop?.aborted) return false
      if (!known) unread()
      return known && !refused()
    }
    if (refused()) return
    // The engine refuses the model the message really goes to: a command's own, else the routed one. The quick lane
    // answers with a hidden agent, which runs on a model of any size.
    if (mode !== "shell" && agent !== "quick" && input.unsized?.(commandModel(text) ?? model)) return

    // Section 1.4: a model that may train on prompts sees the screen only where the person turned off keeping it from
    // them; elsewhere the engine withholds its tool there, so the pill would do nothing. Routing picks such a model only
    // when it is the one selected.
    if (marked && freeModelMayTrain(routed.model) && !(await ComputerSendGate.training(platform.computer))) {
      showComputerRefusal(
        new ComputerSendGate.Refusal("computer.availability.mayTrain", "training"),
        language.t,
        input.openComputerSetup,
        input.switchModel,
      )
      return
    }
    if (!(await workspaceAvailable())) return
    // Before anything is created or sent: the draft stays in the editor if the user does not accept.
    if (
      freeModelMayTrain(routed.model) &&
      input.confirmFreeModelTraining &&
      !(await input.confirmFreeModelTraining(routed.model))
    )
      return
    // A newer Enter may have taken over, or a Stop.
    if (!newest(own)) return
    // Slow answers and a dialog came between: what is open now may be another session, and it never gets this message.
    if (strayed(true)) return
    // What zero data retention allows may have changed or be on its way again, which starts this over. Nothing is
    // created before this.
    if (zdrGate && !zdrGate.open()) {
      if (!kept()) return void dropped(own)
      releaseSlot(own.slot)
      return submit(options, first, own, watch, waited ?? { models: false })
    }
    if (refused()) return
    if (first && input.elsewhere?.()) {
      showToast({ title: language.t("vxs.new.waiting.title"), description: language.t("vxs.new.waiting.changed") })
      return
    }
    if (first && !first.take()) return

    if (!prepared) {
      input.addToHistory(sent, mode)
      input.resetHistoryNavigation()
    }

    const projectDirectory = destination.directory

    const isNewSession = !!first
    const shows = { full: input.autoAccept(), plan: isPlanMode }

    let sessionDirectory = projectDirectory
    let client = destination.client

    if (isNewSession) {
      const folder = await startFolder(destination, worktreeSelection)
      if (!folder) return
      sessionDirectory = folder

      if (sessionDirectory !== projectDirectory) {
        client = destination.createClient({
          directory: sessionDirectory,
          throwOnError: true,
        })
        serverSync().child(sessionDirectory)
      }
    }

    const upgraded = (routed.image || routed.task) && routed.model.id !== currentModel.id ? model : undefined
    let session = isNewSession ? undefined : input.info()
    let shellBox = false
    if (!session && isNewSession) {
      const created = await client.session
        .create({
          // The engine already titles greetings without a model request and may retitle them for the first real task.
          title:
            difficulty === "trivial"
              ? undefined
              : initialSessionTitle(
                  currentPrompt.flatMap((part) => (part.type === "text" ? [part.content] : [])).join(""),
                  [
                    ...context.flatMap((item) => (item.comment ? [item.comment] : [])),
                    ...images.map((item) => getFilename(item.filename)),
                    ...currentPrompt.flatMap((part) => (part.type === "file" ? [getFilename(part.path)] : [])),
                    ...context.map((item) => getFilename(item.path)),
                  ],
                ),
        })
        .then((x) => x.data ?? undefined)
        .catch((err) => {
          showToast({
            title: language.t("prompt.toast.sessionCreateFailed.title"),
            description: errorMessage(err),
          })
          return undefined
        })
      if (!created && worktreeSelection === "create") input.onNewSessionWorktreeMade?.(sessionDirectory, from)
      if (created) {
        input.onNewSessionWorktreeReset?.(draftID)
        session = created
        // Read before the page changes, which starts the new session's box as a message box.
        shellBox = input.mode() === "shell"
        watch(created.id)
        openSession(created, sessionDirectory, from.draft, shows, upgraded)
        // A command stays where it is: the session's box is a message box, which would send it to the model.
        const command = shellBox || mode === "shell"
        const box = prompt.capture({ dir: base64Encode(sessionDirectory), id: session.id })
        submission.retarget(box, !command)
        if (!command) {
          // The words wait in the session's box from when its page is drawn, where another composer shows them.
          own.slot.key = sessionSendKey(destination.scope, session.id)
          own.slot.box = box
          setSessionSends((keys) => new Set([...keys, own.slot.key!]))
          own.same = (words, other) => other === mode && same(words, currentPrompt)
          firstWaits.set(box, own)
        }
      }
    }
    if (!session) {
      showToast({
        title: language.t("prompt.toast.promptSendFailed.title"),
        description: language.t("prompt.toast.promptSendFailed.description"),
      })
      return
    }

    // A toast disappears; the composer chip is what the user reads before every
    // subsequent prompt. Leaving it on the model they picked while sending to a
    // different one meant they could not tell what they were being billed for.
    // A new session was promoted with the model: the route is still the draft's
    // here, so this alone would leave the session on the model they picked.
    if (upgraded) local.model.set(upgraded, { recent: true })
    if (routed.image) {
      showToast({
        title: "Vector selected an image-capable model",
        description: `Switched to ${modelDisplayName(routed.model)} to inspect the attached image.`,
        duration: 5_000,
      })
    } else if (routed.task) {
      showToast({
        title: "Vector routed a complex task",
        description: `Switched to ${modelDisplayName(routed.model)} for stronger planning and implementation.`,
        duration: 5_000,
      })
    }
    // The new design says when a pick goes without its picture. Today's says beforehand, in the pick's own window.
    const tellLeftOut = (reader: typeof currentModel | string) => {
      const left = images.filter((image) => image.shot).length
      if (!input.signature?.() || !left) return
      const form = left === 1 ? "one" : "other"
      showToast({
        title: language.t(`vxs.inspect.sent.words.title.${form}`),
        description: language.t(`vxs.inspect.sent.words.${form}`, {
          model: typeof reader === "string" ? reader : modelDisplayName(reader),
        }),
        duration: 10_000,
      })
    }
    const marks = drafts.get(target)
    const pasted = takePastes(target, text)
    const plan =
      prepared?.op ?? (input.signature?.() && isPlanMode && agent === "plan" ? { op: "request" as const } : undefined)
    const draft: FollowupDraft = {
      sessionID: session.id,
      sessionDirectory,
      prompt: shots ? sent : withoutShots(sent),
      context,
      agent,
      model,
      variant,
      difficulty,
      executionMode,
      ...(pasted.length ? { pasted } : {}),
      ...(judge ? { judge } : {}),
      ...(secondOpinion ? { secondOpinion } : {}),
      ...(codeReview ? { codeReview } : {}),
      ...(requestedExecutionMode === "quick" && agent === "quick" ? { size: "chat" as const } : {}),
      ...(researchSize ? { size: researchSize } : {}),
      ...(researchScope ? { research: { scope: researchScope } } : {}),
      ...(plan ? { plan } : {}),
    }

    // This box has started its session: what is in it now, or written there later, belongs to that one.
    const follow = (terminal = false) => {
      // Its words have gone there already.
      if (!first || submission.box() !== target) return
      const pass = (left: boolean, caret?: number) => {
        started.delete(target)
        const shell = left || target.shell()
        const words = target.current()
        const there = submission.target()
        boxMoved(target, there)
        const command =
          submission.shared() && (isCustomCommand(promptWords(there.current())) || isCustomCommand(promptWords(words)))
        // As in restoreInput: the session's box would send a terminal command as a message, and a command shares no box.
        if (target.dirty() && (terminal || shell || command || terminalBox(there))) {
          input.addToHistory(words, terminal || shell ? "shell" : "normal")
          target.reset()
        }
        const more = submission.carry(caret)
        movePastes(target, there)
        return more
      }
      if (!shown.get(target)?.length) return void pass(false)
      started.set(target, pass)
    }

    if (first && !shellBox && mode !== "shell") follow()

    const clearInput = () => {
      const box = submission.box()
      const here = prompt.capture() === target
      const caret = caretIn(box)
      if (here && !prepared) input.beforeClear?.()
      // In its session's box, or in a box that was left and opened again, the words are on another composer's screen.
      if (!here || left.gone) shown.get(box)?.forEach((composer) => composer.clearing())
      // The new session's box starts as a message box, where a command would go to the model. It stays in the history.
      const command = isNewSession && shellBox
      const waiting = mode === "shell" ? target.current().filter((part) => part.type === "image") : []
      const cleared = submission.clear({ keep: !command, caret })
      if (waiting.length) {
        const box = submission.target()
        const there = new Set(box.current().flatMap((part) => (part.type === "image" ? [part.id] : [])))
        box.set([...box.current(), ...waiting.filter((part) => !there.has(part.id))], box.cursor())
      }
      // The box is free again: the same words in it from now on are another message. One in the chat still asks.
      if (!own.unshow) release(own)
      if (cleared.left && !command) restorePastes(box, "", marks)
      if (cleared.left && !command && caret !== undefined) goOnAt(box, box.cursor() ?? 0)
      if (cleared.left && command) input.addToHistory(cleared.left, "shell")
      follow()
      // The page can show another session by now, or the new one with words in its box: that box is not this one's.
      if (prepared || (!here && (cleared.used || !submission.current(prompt.capture())))) return
      if (cleared.left && !command) return
      input.setMode("normal")
      input.setPopover(null)
    }

    const restoreInput = () => {
      const restored = submission.restore()
      // A composer that has left the page still names the box it showed.
      const open = !left.gone && submission.current(prompt.capture())
      // Another composer can show the box by now.
      const terminal = (open && input.mode() === "shell") || terminalBox(submission.target())
      // A command never shares the box, nor goes into one that would send it as a message. The history has it.
      const command =
        mode === "shell" ||
        isCustomCommand(text) ||
        isCustomCommand(promptWords(submission.target().current())) ||
        terminal
      if (restored.joined && command) return false
      if (mode === "shell" && !open) return false
      if (mode !== "shell" && terminal && !open) return false
      const back = bringBack(restored.target, restored.prompt, !!restored.joined)
      restorePastes(restored.target, text)
      if (prepared) return true
      if (!open) return true
      input.setMode(mode)
      input.setPopover(null)
      requestAnimationFrame(() => {
        const editor = input.editor()
        if (!editor) return
        // Whoever writes in it already has their caret, and may be further on by now.
        if (!back.writing) {
          editor.focus()
          setCursorPosition(editor, back.cursor)
        }
        input.queueScroll()
      })
      return true
    }

    const commentItems = context.filter((item) => item.type === "file" && !!item.comment?.trim())

    /** The words are back in the box, with their comments: nothing went out. False: the box had no place for them. */
    const restoreMessage = () => {
      const boxed = restoreInput()
      restoreCommentItems(submission.target(), commentItems)
      return boxed
    }

    /** The words leave their box. Until the message is with the engine or back in the box, a copy is kept (`settled`). */
    const takeOut = (messageID: string) => {
      // It can wait for its worktree or its file map, which are for a conversation's start.
      const replied =
        draft.replied || (sync().data.message?.[session.id] ?? []).some((message) => message.role === "assistant")
      const settled = replied
        ? undefined
        : copies(destination.scope, session.id).keep({ messageID, prompt: currentPrompt, context: commentItems })
      for (const item of commentItems) submission.target().context.remove(item.key)
      clearInput()
      return settled
    }

    // Its page opens now, while the engine is still asked whether the message may leave: the words stand in the chat
    // meanwhile, and only there. A computer mention and a command are looked at first.
    const synced = sync()
    const conversation = serverSync().session
    const shownFirst =
      isNewSession && input.signature?.() && mode === "normal" && !marked && !text.startsWith("/")
        ? draftEcho({
            draft,
            scope: destination.scope,
            agent,
            images: draftImages(draft.prompt),
            text: draftText(draft.prompt),
            messageID: Identifier.ascending("message"),
          })
        : undefined
    const chat = { out: false, boxed: true, settled: undefined as (() => void) | undefined }
    /** The chat is on screen with the message in it: the words leave the box. */
    const toChat = (messageID: string) => {
      if (chat.out) return
      chat.out = true
      // What is written in the box from now on is another message, also with the same words.
      own.same = () => false
      chat.settled = takeOut(messageID)
    }
    if (shownFirst) {
      addEcho(synced, shownFirst)
      own.unshow = () => {
        own.unshow = undefined
        removeEcho(synced, shownFirst)
        if (!chat.out) return
        chat.boxed = restoreMessage()
        chat.settled?.()
      }
      // The box it was written in stays on screen until the session's page is drawn.
      const pass = started.get(target)
      if (!pass) toChat(shownFirst.message.id)
      if (pass)
        started.set(target, (shell, caret) => {
          const more = pass(shell, caret)
          if (own.unshow) toChat(shownFirst.message.id)
          return more
        })
    }

    const stop = stopSignal(session.id)
    // Unless they stand in the chat, the words never left their box. Those of a first message go on to its session.
    own.back = () => {
      own.unshow?.()
      if (chat.out) return chat.boxed
      restorePastes(submission.box(), "", marks)
      follow(mode === "shell")
      return !first || mode !== "shell"
    }
    // Queued or sent, now or later: from here on the engine asks as the mode on the box says. A plan's button and a typed
    // message can both be here: the engine is told for one after the other, and they go out in that order.
    const taken = await permission.settle(session.id, sessionDirectory, client)
    // What follows asks the page for its queue, its plan and its comments, and they are those of the session open now: a
    // message whose page is gone stays in its box. A first message left its page itself, and goes to its own session.
    const astray = () => !isNewSession && strayed(true)
    // Stopped meanwhile: that was said, and another message can be on its way from this box by now.
    if (!newest(own)) return
    if (!taken || astray()) return void own.back()

    // Shell and slash commands bypass sendFollowupDraft, so recheck their destination after asynchronous setup too.
    const reachable = async () => {
      if (mode !== "shell" && !text.startsWith("/")) return true
      try {
        await requireLocalEngine(client)
        return true
      } catch (error) {
        if (newest(own)) showToast({ title: "This engine cannot run this request", description: errorMessage(error) })
        return false
      }
    }
    const leave = () => mayLeave(allowed, () => permission.changing(session.id, sessionDirectory))
    // Asked only once the message before it has its answers, or the one that is answered sooner would go out first.
    const answer = (lastAsked.get(session.id) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        if (!(await reachable())) return false
        // Right after its page opened, the conversation is still being read, and this message goes after all of it.
        if (mode === "normal") await Promise.race([conversation.readLastID(session.id), stopped(stop)])
        return leave()
      })
      .finally(() => {
        if (lastAsked.get(session.id) === answer) lastAsked.delete(session.id)
      })
    lastAsked.set(session.id, answer)
    const free = await answer
    // Stopped meanwhile: that was said, and another message can be on its way from this box by now.
    if (!newest(own)) return
    if (!free || astray()) return void own.back()
    // Plan mode belongs to the page. Chosen there meanwhile, it is not what this message was made for: it would build.
    const open = params.id ? params.id === session.id : search.draftId === draftID
    if (!prepared && open && planMode.enabled() && !isPlanMode) {
      own.back()
      showToast({ title: language.t("vxs.new.waiting.title"), description: language.t("vxs.new.waiting.changed") })
      return
    }

    const slash = mode === "normal" && isCommand(text, sync().data.command)
    // Sent while the agent works: it steers the running turn, unless it queues below. Read now: a plan's button pressed
    // a moment earlier can have started the run since.
    const busy = input.working()
    // The engine refuses a shell command during a run and while a plan waits, so one typed there waits in the queue too.
    const blockedQueue = (mode === "normal" || busy || input.plan?.waiting()) && input.queueWhileBlocked?.()
    // A plan's button never waits in the queue: the plan would still offer it, and a second press would add another.
    if (
      !prepared &&
      !isNewSession &&
      (blockedQueue || (!isPlanMode && queues(input.shouldQueue, { alternate, command: mode === "shell" || slash })))
    ) {
      // A command carries no comments and no files from the box: they stay there, as when it is sent at once.
      const queued = mode === "shell" || slash ? { ...draft, context: [] } : draft
      if (input.onQueue?.(mode === "shell" ? { ...queued, shell: true } : queued) === false) {
        restorePastes(target, "", marks)
        return
      }
      for (const item of queued.context) submission.target().context.remove(item.key)
      clearInput()
      messageSent()
      if (!shots) tellLeftOut(routed.model)
      return true
    }
    // A failed steer leaves the run it was joining as it was: still busy, never shown as idle.
    const steering = busy && !isNewSession
    // Read now: the toast after the send is about the subagents that held this turn.
    const hold = steering ? input.foreground?.() : undefined

    input.onSubmit?.()
    // A first message has a session of its own, and another one may be open by now.
    if (!isNewSession) messageSent()

    // A shell line or a command goes once all that was sent before it has left. Stopped by then, or not allowed any
    // more, it comes back as a message does.
    const inTurn = async (send: () => Promise<unknown>) => {
      const place = queueToLeave(session.id, stop)
      try {
        if (place.waits) await place.turn()
        if (stop.aborted || (place.waits && !(await leave()))) {
          const boxed = restoreInput()
          if (stop.aborted) dropped(own, boxed)
          return
        }
        const running = send()
        // The answer comes once it has ended, and what is sent meanwhile does not wait for that.
        place.left()
        await running
      } finally {
        place.left()
      }
    }

    if (mode === "shell") {
      clearInput()
      inTurn(() => {
        // As for a queued one: a command would leave a session made for an agent's launch out of the lists.
        if (leftOutForLaunch(session)) {
          const { vector: _, ...metadata } = session.metadata ?? {}
          void client.session.update({ sessionID: session.id, metadata }).catch(() => undefined)
        }
        return client.session.shell({ sessionID: session.id, agent, model, command: text })
      }).catch((err) => {
        showToast({
          title: language.t("prompt.toast.shellSendFailed.title"),
          description: errorMessage(err),
        })
        restoreInput()
      })
      return
    }

    if (text.startsWith("/")) {
      const [cmdName, ...args] = text.split(" ")
      const commandName = cmdName.slice(1)
      const customCommand = sync().data.command.find((c) => c.name === commandName)
      if (customCommand) {
        clearInput()
        const typed = args.join(" ")
        const spans = within(pasted, text.length - typed.length, typed.length)
        // The engine runs a command on the model it or its agent names, but never moves a free choice off its model.
        const agentModel = local.agent.list().find((item) => item.name === customCommand.agent)?.model
        const named = isFreeModelSelection(routed.model)
          ? undefined
          : (customCommand.model ?? (agentModel && `${agentModel.providerID}/${agentModel.modelID}`))
        const reader = named ? allModels.find((item) => `${item.provider.id}/${item.id}` === named) : routed.model
        const seen = !!reader && routeModelForImages({ current: reader, available: [] }).model !== undefined
        if (!seen) tellLeftOut(reader ?? named ?? routed.model)
        // A command can run on an agent of its own, which says nothing about the speed picked here.
        const messageID = input.signature?.() ? conversation.nextID(session.id) : undefined
        if (messageID) sendsHere(messageID)
        inTurn(() =>
          client.session.command({
            sessionID: session.id,
            ...(messageID ? { messageID } : {}),
            command: commandName,
            arguments: typed,
            ...(spans.length ? { pasted: spans } : {}),
            agent,
            model: `${model.providerID}/${model.modelID}`,
            variant,
            executionMode,
            ...(plan ? { plan: true } : {}),
            ...(judge ? { judge } : {}),
            ...(secondOpinion ? { secondOpinion } : {}),
            ...(codeReview ? { codeReview } : {}),
            parts: (seen ? withShots(images) : images).map((attachment) => ({
              id: Identifier.ascending("part"),
              type: "file" as const,
              mime: attachment.mime,
              url: attachment.dataUrl,
              filename: getFilename(attachment.filename),
            })),
          }),
        ).catch((err) => {
          showToast({
            title: language.t("prompt.toast.commandSendFailed.title"),
            description: formatServerError(err, language.t, language.t("common.requestFailed")),
          })
          restoreInput()
        })
        return
      }
    }

    const messageID = shownFirst?.message.id ?? conversation.nextID(session.id)
    if (shownFirst) toChat(messageID)
    // From here on the send itself takes it back.
    own.unshow = undefined
    if (shownFirst) release(own)
    const settled = shownFirst ? chat.settled : takeOut(messageID)

    const waitForWorktree = async () => {
      const worktree = WorktreeState.get(sdk().scope, sessionDirectory)
      if (!worktree || worktree.status !== "pending") return true

      pending.add(pendingKey(session.id))

      const timeoutMs = 5 * 60 * 1000
      const timer = { id: undefined as number | undefined }
      const timeout = new Promise<Awaited<ReturnType<typeof WorktreeState.wait>>>((resolve) => {
        timer.id = window.setTimeout(() => {
          resolve({
            status: "failed",
            message: language.t("workspace.error.stillPreparing"),
          })
        }, timeoutMs)
      })

      const result = await Promise.race([
        WorktreeState.wait(sdk().scope, sessionDirectory),
        stopped(stop),
        timeout,
      ]).finally(() => {
        if (timer.id === undefined) return
        clearTimeout(timer.id)
      })
      pending.delete(pendingKey(session.id))
      if (!result) return false
      if (result.status === "failed") throw new Error(result.message)
      // The worktree can take minutes.
      return leave()
    }

    const sending = sendFollowupDraft({
      client,
      scope: destination.scope,
      sync: sync(),
      serverSync: serverSync(),
      draft,
      computer: platform.computer,
      messageID,
      shown: shownFirst,
      optimisticBusy: !steering,
      before: waitForWorktree,
      leave,
      stop,
    }).then(
      (sent) => {
        const boxed = sent || restoreMessage()
        if (!sent && stop.aborted) dropped(own, boxed)
        if (sent && !shots) tellLeftOut(routed.model)
        // A steer joins the run at its next step boundary, which a foreground subagent holds until it finishes its own
        // step (5.I.1).
        if (!sent || !hold) return sent
        const promote = hold.promote
        showToast({
          title: language.t("prompt.toast.steerWaits.title"),
          ...(promote
            ? { actions: [{ label: language.t("prompt.toast.steerWaits.background"), onClick: () => void promote() }] }
            : {}),
        })
        return sent
      },
      (err) => {
        pending.delete(pendingKey(session.id))
        if (shownFirst) removeEcho(synced, shownFirst)
        const refused = zdrRefusal(err)
        if (err instanceof ComputerSendGate.Refusal) refuseComputer(err)
        // Zero data retention refused it before anything was saved or sent.
        else if (refused) showZdrRefusal(refused, zdrNow(), model)
        // A prompt the engine refused is also the session's error, which the notifications show.
        else if (showSessionErrorOnce("reply", session.id, errorMessage(err)))
          showToast({
            title: language.t("prompt.toast.promptSendFailed.title"),
            description: errorMessage(err),
          })
        restoreMessage()
        return false
      },
    )
    void sending.finally(settled)
    // The composer is ready for the next message at once; only the Plan pane waits for this one to go out.
    return { sending }
  }

  providePlanComposer({
    sessionID: () => params.id,
    send: async (message) => {
      const result = await send(new Event("submit", { cancelable: true }), { prepared: message })
      return typeof result === "object" ? result.sending : result === true
    },
    submit: () => (input.enter ?? handleSubmit)(new Event("submit", { cancelable: true })),
    focus: () => input.editor()?.focus({ preventScroll: true }),
    stop: async () => (await abort("turn", true)) !== false,
  })

  return {
    abort,
    handleSubmit,
    openUnsent,
    sending,
  }
}

// Today's app leaves the focus where the notice's button did.
function fromNotice(act: () => void, next: string[]) {
  if (!readSignatureMirror()) return act()
  fromToast(act, next)
}
