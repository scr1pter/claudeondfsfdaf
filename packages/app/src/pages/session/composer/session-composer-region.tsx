import { createMemo, Show, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import type { QuestionRequest } from "@vectordevai/sdk/v2"
import { useLanguage } from "@/context/language"
import { isManagedAgentWorkspacePath } from "@/context/server"
import { modelWait } from "@/pages/session/model-wait"
import { useSync } from "@/context/sync"
import { ResearchPlanCard } from "@/features/research/plan-card"
import { planCard, planPart, stickyMode } from "@/features/research/research-model"
import { SessionPermissionDock } from "@/pages/session/composer/session-permission-dock"
import { SessionQuestionDock } from "@/pages/session/composer/session-question-dock"
import { SessionFollowupDock } from "@/pages/session/composer/session-followup-dock"
import { SessionInterruptedDock } from "@/pages/session/composer/session-interrupted-dock"
import { SessionRevertDock } from "@/pages/session/composer/session-revert-dock"
import { SessionWorkingStatus } from "@/pages/session/composer/session-working-status"
import { SessionTodoDock } from "@/pages/session/composer/session-todo-dock"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { workingLine } from "@/features/background-tasks/computer-card-model"
import { computerAsk } from "@/features/computer/ask-model"
import { useComputerState } from "@/features/computer/use-computer-state"
import { Hands } from "@vectordevai/schema/hands"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { getFilename } from "@vectordevai/core/util/path"
import { canAlwaysAllowPermission, readable } from "@/context/permission-policy"
import { useSDK } from "@/context/sdk"
import { displayName } from "@/pages/layout/helpers"
import { runningTool, runningToolWords } from "@/pages/session/running-tool"
import { useSessionKey } from "@/pages/session/session-layout"
import { setWatchOffer, watchOffer } from "@/pages/session/watch-offer"
import { pathKey } from "@/utils/path-key"
import {
  SignatureChildNotice,
  SignatureCommandDock,
  SignatureQueueDock,
  SignatureWatch,
  SignatureWorkLine,
} from "@/signature/composer/docks"
import {
  SignatureAsk,
  SignatureInterruptedDock,
  SignatureQuestionDock,
  SignatureRevertDock,
  SignatureSaid,
  SignatureTodoDock,
  SignatureToolAsk,
} from "@/signature/composer/docks-session"
import {
  SignatureAgentClosed,
  SignatureAgentNotice,
  useChatAgent,
  writtenByAgent,
} from "@/signature/composer/agent-notice"
import { siteAsk } from "@/signature/composer/asked-site"
import { useSignature } from "@/signature/flag"
import { useShellBridge } from "@/signature/frame/shell-bridge"
import { UsageRow } from "@/signature/header/usage"
import { SignaturePromptSourceAsk } from "@/signature/screens/brain/in-session"
import { browserControl } from "@/signature/screens/browser/control-store"
import { isBrowserTool, plain, rowCall } from "@/signature/screens/browser/steps"
import { PlanDock } from "@/signature/screens/plan/plan-dock"
import { shownPlan } from "@/signature/screens/plan/plan-shown"
import { alwaysScope } from "./always-scope"
import { createAnswerGuard } from "./answer-guard"
import { commandReason } from "./terminal-permission-scope"
import type { SessionComposerRegionController } from "./session-composer-region-controller"

export function SessionComposerRegion(props: {
  controller: SessionComposerRegionController
  promptInput: JSX.Element
}) {
  const language = useLanguage()
  const sync = useSync()
  const sdk = useSDK()
  const signature = useSignature()
  const session = useSessionKey()
  const controller = props.controller
  const agent = useChatAgent(controller.sessionID)
  const bridge = useShellBridge()
  // A chat in one of Vector's own workspaces is an agent's, and its line comes with the desktop's records. The box must
  // not stand there first: what is typed in it would go with it.
  const unread = () => signature() && !bridge.recordsRead() && isManagedAgentWorkspacePath(sdk().directory)
  // An agent that has run again works in another chat. This one takes no message any more.
  const closed = () =>
    signature() && bridge.recordsRead() && !agent() && writtenByAgent(sync().session.get(controller.sessionID() ?? ""))
  // A research_plan question is the plan card: the plan as Vector would run it is on its running part.
  const plan = (request: QuestionRequest) => {
    const part = planPart(sync().data.part?.[request.tool?.messageID ?? ""], request.tool)
    return part && "metadata" in part.state ? planCard(part.state.metadata) : undefined
  }
  // The same count as the header's Tasks button, so the two never disagree.
  const backgroundTasks = useBackgroundTasks()
  const runningTasks = () => backgroundTasks?.runningCount() ?? controller.runningTasks()
  // "Using Numbers" while this conversation holds the computer, "Waiting for the computer" while it is queued.
  const computerState = useComputerState()
  const computer = () => {
    const line = workingLine(computerState?.state(), controller.sessionID())
    return line && language.t(line.key, { name: Hands.NAME, ...line.params })
  }
  const rolled = () => {
    const revert = controller.revert()
    return revert?.items.length ? revert : undefined
  }
  // What the one running helper says it is doing, in the engine's own words ("Double-checking 1 finding").
  const step = () => {
    if (runningTasks() !== 1) return undefined
    const agents = backgroundTasks?.cards().flatMap((card) => card.agents) ?? []
    return agents.find((agent) => agent.status === "running")?.task?.currentStep
  }
  // "Writing the plan", or the file a running plan is editing (U44).
  const planLine = () => {
    const plan = shownPlan(controller.sessionID())
    if (plan?.view.state === "drafting") return language.t("vxs.plan.work")
    return plan?.editing && language.t("vxs.plan.step.editing", { file: getFilename(plan.editing) })
  }
  // The turn went to Deep research. Its researchers have rows of their own in the chat, so the line does not count them.
  const researching = () =>
    signature() && stickyMode(sync().data.message[controller.sessionID() ?? ""] ?? []) === "research"
  const running = () => {
    const last = sync().data.message[controller.sessionID() ?? ""]?.findLast((message) => message.role === "assistant")
    if (!last || last.role !== "assistant" || typeof last.time.completed === "number") return
    const parts = sync().data.part[last.id] ?? []
    return { parts, call: runningTool(parts) }
  }
  // The page Vector is on was made private: what it does there stands still.
  const onPrivate = () => {
    const call = signature() && browserControl(session.sessionKey()).held && running()?.call
    return !!call && isBrowserTool(call)
  }
  // The tool the turn runs now, in the words of its own row ("Editing ai-review.ts"). The template reads "$" in a value
  // as a replacement pattern, so a command's own is doubled.
  const tool = () => {
    if (onPrivate()) return language.t("vxs.browser.card.private")
    const now = running()
    if (!now) return
    const call =
      now.call?.state.status === "running" && isBrowserTool(now.call)
        ? rowCall(
            sync().data.message[controller.sessionID() ?? ""] ?? [],
            (message) => sync().data.part[message] ?? [],
            now.call.state.input,
          )
        : undefined
    if (call?.verb) return [language.t(call.verb), plain(call.target)].filter(Boolean).join(" ")
    const words = runningToolWords(now.parts)
    return words && language.t(words.key, { target: words.target.replaceAll("$", "$$$$") })
  }
  // The person has the browser's page: the run was stopped for them and goes on with "Give back".
  const paused = () => {
    const held = signature() && browserControl(session.sessionKey()).takenOver
    return (
      !!held && sync().data.message[controller.sessionID() ?? ""]?.findLast((item) => item.role === "user")?.id === held
    )
  }
  // The browser's boards draw no work line over an ask of its own: nothing goes on until it is answered.
  const browserAsk = () => !!controller.state.permissionRequest()?.permission.startsWith("browser_")
  const waiting = () =>
    signature() ? modelWait(sync().data.session_status[controller.sessionID() ?? ""], language.t) : undefined
  // The Signature work line always ends with what is happening: the retry notice, the computer line, what it waits for,
  // "Researching", what the plan is at, the running helper's step, the running tool, or "Thinking".
  const phrase = (running?: string) =>
    controller.phrase() ??
    waiting() ??
    (signature() && !computer()
      ? researching()
        ? language.t("vxs.research.working")
        : (planLine() ?? step() ?? running ?? language.t("ui.sessionTurn.status.thinking"))
      : undefined)
  const tasks = () => (researching() ? 0 : runningTasks())
  // Signature keeps the box under a permission ask and under a question, a research plan's too, as the boards draw them.
  const boxed = () => signature() && (!!controller.state.permissionRequest() || !!controller.state.questionRequest())
  // An open ask goes first: the offer to watch stands back until it is answered.
  const watch = () => {
    const offer = boxed() ? undefined : watchOffer()
    return offer?.page === controller.sessionID() ? offer : undefined
  }
  const status = () => (
    <SessionWorkingStatus
      silent={signature()}
      working={controller.working}
      startedAt={controller.startedAt}
      tokens={controller.tokens}
      codium={controller.codium}
      runningTasks={tasks}
      computer={computer}
      phrase={() => phrase(tool())}
    />
  )
  // What a screen reader hears of the work line: that it started, and each new count of tasks or thing it does. Not
  // each tool: a turn runs dozens, some for less than a second.
  const spoken = createMemo(() => {
    if (paused()) return `${language.t("vxs.browser.work.paused")} · ${language.t("vxs.browser.work.control")}`
    if (!signature() || !controller.working()) return ""
    const count = tasks()
    const offer = watch()
    return [
      count > 0 && `${count} running task${count === 1 ? "" : "s"}`,
      computer(),
      phrase(),
      offer && language.t("vxs.composer.watch.said", { agent: offer.agent, file: offer.file }),
    ]
      .filter(Boolean)
      .join(" · ")
  })
  // A permission ask in words: the command, or what the tool does. The patterns of other asks are keys, not words.
  const asked = () => {
    const request = controller.state.permissionRequest()
    if (!request) return ""
    if (PermissionPolicy.handsAsk(request.permission))
      return computerAsk(request, { t: language.t })?.title ?? language.t("notification.permission.title")
    const site = siteAsk(request)
    if (site)
      return `${language.t("notification.permission.title")}: ${language.t(`vxs.browser.ask.${site.words}`, { site: site.site })}`
    const key = `settings.permissions.tool.${request.permission}.description`
    const tool = language.t(key as Parameters<typeof language.t>[0])
    const command = [PermissionPolicy.asked(request).map(readable).join(", "), commandReason(request)]
    const what = request.permission === "bash" ? command.filter(Boolean).join(". ") : tool === key ? "" : tool
    return [language.t("notification.permission.title"), what].filter(Boolean).join(": ")
  }
  const questioned = () =>
    [language.t("vxs.composer.question.title"), controller.state.questionRequest()?.questions[0]?.question]
      .filter(Boolean)
      .join(": ")
  const planned = () => {
    const request = controller.state.questionRequest()
    return !!request && !!plan(request)
  }
  // Signature stacks every dock 8 px above the next (FRAME 7.0); the ones that keep the old skin are marked for it.
  const legacy = () => (signature() ? "legacy" : undefined)
  const project = () => {
    const current = sync().project
    return current ? displayName(current) : getFilename(sdk().directory) || sdk().directory
  }
  // An Allow always counts in the folder the session works in: a worktree has its own.
  const place = () => {
    const current = sync().project
    const folder = getFilename(sdk().directory) || sdk().directory
    if (!current || current.id === "global") return folder
    if (pathKey(current.worktree) === pathKey(sdk().directory)) return displayName(current)
    return `${displayName(current)} (${folder})`
  }

  return (
    <div
      ref={controller.setDockRef}
      data-component="session-prompt-dock"
      classList={{
        "w-full shrink-0 flex flex-col justify-center items-center pointer-events-none": true,
        "bg-transparent": true,
      }}
    >
      <div
        data-component="session-composer-region"
        classList={{
          "w-full pointer-events-auto": true,
          "md:max-w-200 md:mx-auto 2xl:max-w-[1000px]": controller.centered(),
        }}
      >
        <Show when={signature()}>
          <PlanDock
            sessionID={controller.sessionID()}
            hidden={
              controller.child() || !!controller.state.questionRequest() || !!controller.state.permissionRequest()
            }
          />
          <div role="status" class="sr-only">
            {spoken()}
          </div>
          {/* The turn stands still until an ask is answered. Its dock takes the focus only from someone who is not doing
              anything else, so it is said as well: here, and nowhere else. */}
          <div role="alert" class="sr-only">
            <Show when={controller.state.questionRequest()?.id} keyed>
              <SignatureSaid>{questioned()}</SignatureSaid>
            </Show>
            <Show when={controller.state.permissionRequest()?.id} keyed>
              <SignatureSaid>{asked()}</SignatureSaid>
            </Show>
          </div>
        </Show>
        <Show when={signature()} fallback={status()}>
          <Show
            when={paused()}
            fallback={
              <Show when={controller.working() && !planned() && !browserAsk()}>
                <SignatureWorkLine paused={onPrivate()}>
                  {status()}
                  <Show when={watch()} keyed>
                    {(offer) => <SignatureWatch offer={offer} onOver={() => setWatchOffer(undefined)} />}
                  </Show>
                </SignatureWorkLine>
              </Show>
            }
          >
            <SignatureWorkLine paused>
              <div>
                {[
                  language.t("vxs.browser.work.paused"),
                  controller.codium() && "Codium",
                  language.t("vxs.browser.work.control"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </SignatureWorkLine>
          </Show>
        </Show>

        <Show when={controller.state.questionRequest()} keyed>
          {(request) => (
            <div data-vxs-dock={plan(request) ? legacy() : undefined}>
              <Show
                when={plan(request)}
                fallback={
                  <Show
                    when={signature()}
                    fallback={<SessionQuestionDock request={request} onSubmit={controller.onResponseSubmit} />}
                  >
                    <SignatureQuestionDock request={request} onSubmit={controller.onResponseSubmit} />
                  </Show>
                }
              >
                {(data) => {
                  const card = () => (
                    <ResearchPlanCard request={request} data={data()} onSubmit={controller.onResponseSubmit} />
                  )
                  return (
                    <Show when={signature()} fallback={card()}>
                      <SignatureAsk kind="question">{card()}</SignatureAsk>
                    </Show>
                  )
                }}
              </Show>
            </div>
          )}
        </Show>

        <Show when={controller.state.permissionRequest()?.id} keyed>
          {(requestID) => {
            const request = () => controller.state.permissionRequest()!
            const early = createAnswerGuard()
            const decide = (response: "once" | "always" | "reject") => {
              // The question about the screen and the keyboard keeps a delay of its own.
              if (!PermissionPolicy.handsAsk(request().permission) && early()) return
              controller.onResponseSubmit()
              return controller.state.decide(response, requestID)
            }
            return (
              // Under the Signature shell a command ask is the board's dock; any other one is today's, in the same look.
              <Show
                when={signature() && request().permission === "bash"}
                fallback={
                  <div>
                    <Dynamic
                      component={
                        !signature()
                          ? SessionPermissionDock
                          : request().permission === PermissionPolicy.PROMPT_SOURCE
                            ? SignaturePromptSourceAsk
                            : SignatureToolAsk
                      }
                      request={request()}
                      repository={place()}
                      responding={controller.state.permissionResponding()}
                      onDecide={decide}
                    />
                  </div>
                }
              >
                <SignatureAsk kind="permission">
                  <SignatureCommandDock
                    request={request()}
                    project={project()}
                    responding={controller.state.permissionResponding()}
                    always={
                      canAlwaysAllowPermission(request().permission, request().always)
                        ? alwaysScope(request(), place(), language.t)
                        : undefined
                    }
                    onDecide={(response) => void decide(response)}
                  />
                </SignatureAsk>
              </Show>
            )
          }}
        </Show>

        <Show when={controller.showComposer() || boxed()}>
          <Show when={controller.dock()}>
            <div
              classList={{
                "overflow-hidden": true,
                "pointer-events-none": controller.dockProgress() < 0.98,
              }}
              style={{
                "max-height": `${controller.dockHeight() * controller.dockProgress()}px`,
              }}
            >
              <div ref={controller.setDockBodyRef}>
                <Dynamic
                  component={signature() ? SignatureTodoDock : SessionTodoDock}
                  todos={controller.state.todos()}
                  collapsed={controller.todo.collapsed()}
                  onToggle={controller.todo.onToggle}
                  collapseLabel={language.t("session.todo.collapse")}
                  expandLabel={language.t("session.todo.expand")}
                  dockProgress={controller.dockProgress()}
                />
              </div>
            </div>
          </Show>
          <Show when={signature() && rolled()}>
            {(revert) => (
              <SignatureRevertDock
                items={revert().items}
                restoring={revert().restoring}
                disabled={revert().disabled}
                note={revert().note}
                onRestore={(id) => revert().onRestore(id)}
              />
            )}
          </Show>
          <Show
            when={controller.promptReady()}
            fallback={
              <>
                <Show when={!signature() && rolled()} keyed>
                  {(revert) => (
                    <div class="pb-2">
                      <SessionRevertDock
                        items={revert.items}
                        restoring={revert.restoring}
                        disabled={revert.disabled}
                        note={revert.note}
                        onRestore={revert.onRestore}
                      />
                    </div>
                  )}
                </Show>
                <div
                  class="w-full min-h-32 md:min-h-40 rounded-md border border-border-weak-base bg-background-base/50 px-4 py-3 text-text-weak whitespace-pre-wrap pointer-events-none"
                  style={{ "margin-top": `${-36 * controller.dockProgress()}px` }}
                >
                  {controller.handoffPrompt() || language.t("prompt.loading")}
                </div>
              </>
            }
          >
            <Show when={!signature() && rolled()} keyed>
              {(revert) => (
                <div
                  style={{
                    "margin-top": `${-36 * controller.dockProgress()}px`,
                  }}
                >
                  <SessionRevertDock
                    items={revert.items}
                    restoring={revert.restoring}
                    disabled={revert.disabled}
                    note={revert.note}
                    onRestore={revert.onRestore}
                  />
                </div>
              )}
            </Show>
            <div
              // The old shell tucks the docks above under the box. Signature stacks them, and its popover hangs from
              // the whole column, so this wrapper neither lifts nor positions.
              classList={{
                "relative z-[70]": !signature(),
              }}
              style={{
                "margin-top": signature() ? undefined : `${-controller.lift()}px`,
              }}
            >
              <Show when={signature() && controller.interrupted()}>
                {(dock) => <SignatureInterruptedDock {...dock()} />}
              </Show>
              <Show when={!signature() && controller.interrupted()} keyed>
                {(dock) => (
                  <SessionInterruptedDock
                    count={dock.count}
                    resumable={dock.resumable}
                    resuming={dock.resuming}
                    onResumeAll={dock.onResumeAll}
                    onDismiss={dock.onDismiss}
                  />
                )}
              </Show>
              <Show when={controller.followup()?.items.length}>
                <Show
                  when={signature()}
                  fallback={
                    <SessionFollowupDock
                      items={controller.followup()!.items}
                      sending={controller.followup()!.sending}
                      paused={controller.followup()!.paused}
                      onSend={controller.followup()!.onSend}
                      onDelete={controller.followup()!.onDelete}
                      onResume={controller.followup()!.onResume}
                    />
                  }
                >
                  <SignatureQueueDock
                    items={controller.followup()!.items}
                    sending={controller.followup()!.sending}
                    paused={controller.followup()!.paused}
                    onSend={controller.followup()!.onSend}
                    onDelete={controller.followup()!.onDelete}
                    onResume={controller.followup()!.onResume}
                  />
                </Show>
              </Show>
              <Show
                when={controller.child()}
                fallback={
                  <Show
                    when={signature() && agent()}
                    fallback={
                      <Show
                        when={closed()}
                        fallback={
                          <Show when={(controller.state.promptAllowed() || boxed()) && !unread()}>
                            {props.promptInput}
                          </Show>
                        }
                      >
                        <SignatureAgentClosed ref={controller.setPromptRef} />
                      </Show>
                    }
                  >
                    {(agent) => <SignatureAgentNotice ref={controller.setPromptRef} agent={agent()} />}
                  </Show>
                }
              >
                <Show
                  when={!signature()}
                  fallback={
                    <SignatureChildNotice
                      ref={controller.setPromptRef}
                      onTalk={backgroundTasks ? controller.talkToChild : undefined}
                      onBack={controller.parentID() ? controller.openParent : undefined}
                    />
                  }
                >
                  <div
                    ref={controller.setPromptRef}
                    data-component="session-child-notice"
                    class="w-full rounded-[12px] border border-border-weak-base bg-background-base p-3 text-16-regular text-text-weak"
                  >
                    <span>{language.t("session.child.notice")} </span>
                    <Show when={backgroundTasks}>
                      <button
                        type="button"
                        class="text-text-base transition-colors hover:text-text-strong"
                        onClick={controller.talkToChild}
                      >
                        {language.t("session.child.talk")}
                      </button>
                      <span aria-hidden="true"> · </span>
                    </Show>
                    <Show when={controller.parentID()}>
                      <button
                        type="button"
                        class="text-text-base transition-colors hover:text-text-strong"
                        onClick={controller.openParent}
                      >
                        {language.t("session.child.backToParent")}
                      </button>
                    </Show>
                  </div>
                </Show>
              </Show>
              <Show when={signature() && (controller.child() || agent() || closed())}>
                <UsageRow />
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  )
}
