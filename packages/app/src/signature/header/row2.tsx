// Header row 2 (FRAME 5): the 32 px strip at the top of the conversation, session routes only. Left: the sub-agent
// breadcrumb (child sessions). Right: the usage chip, the context ring and the session menu. message-timeline.tsx
// renders it inside its sticky `[data-session-title]` block (SESSION 8.2 option a) and passes the crumb data.
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { useSessionActions } from "@/components/session/session-actions"
import { getSessionContext } from "@/components/session/session-context-metrics"
import { useSessionHeaderState } from "@/components/session/use-session-header-state"
import { createDelegatedSpend } from "@/components/session-delegated-spend"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { desktopSpendAgents, taskCost } from "@/features/background-tasks/task-board-model"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { lastAssistantModel, sessionReading, spendKind, spendPill } from "@/features/economics/format-spend"
import { useProviders } from "@/hooks/use-providers"
import { compactTokens, formatSessionCost, sessionSpend, sessionTokens } from "@/utils/session-cost"
import { ContextRing } from "./glyphs"
import { SessionMenu } from "./session-menu"

const [scrolled, setScrolled] = createSignal(false)
/** True once the transcript has scrolled: header row 1 draws its hairline then (FRAME 4, B15). */
export const transcriptScrolled = scrolled

function scrollParent(node: HTMLElement | null): HTMLElement | undefined {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY
    if (overflow === "auto" || overflow === "scroll") return el
  }
}

/** A 300 ms hover or focus tooltip hung under its trigger (`.vxs-tiph`, FRAME 5.3). */
function HoverTip(props: { id: string; width: number; tip: JSX.Element; children: JSX.Element }) {
  const [shown, setShown] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const show = () => {
    clearTimeout(timer)
    timer = setTimeout(() => setShown(true), 300)
  }
  const hide = () => {
    clearTimeout(timer)
    setShown(false)
  }
  onCleanup(() => clearTimeout(timer))
  return (
    <span
      data-vxs-part="tiph"
      onPointerEnter={show}
      onPointerLeave={hide}
      onFocusIn={show}
      onFocusOut={hide}
      onPointerDown={hide}
    >
      {props.children}
      <Show when={shown()}>
        <div id={props.id} role="tooltip" data-vxs-part="tip" style={{ width: `${props.width}px` }}>
          {props.tip}
        </div>
      </Show>
    </span>
  )
}

function TipRow(props: { label: string; value?: string; heading?: boolean; indent?: boolean }) {
  return (
    <div data-vxs-part="tip-row" data-indent={props.indent ? "" : undefined}>
      <span data-vxs-part="tip-label" data-heading={props.heading ? "" : undefined}>
        {props.label}
      </span>
      <Show when={props.value !== undefined}>
        <span data-vxs-part="tip-value">{props.value}</span>
      </Show>
    </div>
  )
}

export type Row2Props = {
  /** The parent session's title, for child sessions. */
  parentTitle?: string
  /** The child session's own name (its task description or title). */
  childTitle?: string
  onParent?: () => void
}

export function SignatureRow2(props: Row2Props) {
  const language = useLanguage()
  const sync = useSync()
  const sdk = useSDK()
  const layout = useLayout()
  const providers = useProviders(() => sdk().directory)
  const state = useSessionHeaderState()
  const actions = useSessionActions()
  const tasks = useBackgroundTasks()
  let root: HTMLDivElement | undefined

  onMount(() => {
    const scroller = scrollParent(root ?? null)
    if (!scroller) return
    const update = () => setScrolled(scroller.scrollTop > 0)
    update()
    scroller.addEventListener("scroll", update, { passive: true })
    onCleanup(() => {
      scroller.removeEventListener("scroll", update)
      setScrolled(false)
    })
  })

  const id = () => state.params.id
  const info = createMemo(() => state.session())
  const child = () => !!info()?.parentID
  const messages = createMemo(() => (id() ? (sync().data.message[id()!] ?? []) : []))
  const [hovered, setHovered] = createSignal(false)
  const delegated = createDelegatedSpend(info, hovered, messages)
  const children = () => [
    ...delegated().sessions,
    ...sync().data.session.filter((item) => item.parentID !== undefined && item.parentID === info()?.id),
  ]
  const spend = createMemo(() => sessionSpend(info(), messages(), children()))
  const tokens = createMemo(() => sessionTokens(info(), messages(), children()))
  const desktop = createMemo(() =>
    tasks?.rootID() === info()?.id ? desktopSpendAgents(tasks?.cards().flatMap((card) => card.agents) ?? []) : [],
  )
  const usd = createMemo(
    () =>
      new Intl.NumberFormat(language.intl(), {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: spend().cost > 0 && spend().cost < 0.01 ? 4 : 2,
        maximumFractionDigits: 4,
      }),
  )
  const runID = createMemo(() => {
    const session = info()
    if (!session) return undefined
    if (sync().data.session_spend[session.id]) return session.id
    if (session.parentID && sync().data.session_spend[session.parentID]) return session.parentID
    return undefined
  })
  const pill = createMemo(() => {
    const model = lastAssistantModel(messages())
    const run = runID()
    return spendPill({
      session: sessionReading({
        ...spend(),
        tokens: tokens(),
        kind: spendKind(providers.all(), model?.providerID, model?.modelID),
        format: (value) => usd().format(value),
        t: language.t,
      }),
      run: run ? sync().data.session_spend[run] : undefined,
      running: run ? sync().data.session_working(run) : false,
    })
  })
  const tokenText = () => {
    const value = tokens()
    const codium = spend().codiumSteps
    return CodiumUsage.withCodium(
      value === undefined ? (codium ? undefined : "Unavailable") : value || !codium ? value.toLocaleString(language.intl()) : undefined,
      codium,
    )
  }
  const partText = (part: { cost: number; unpricedSteps: number; codiumSteps: number; tokens: number }) =>
    `${formatSessionCost({ ...part, format: (value) => usd().format(value), t: language.t })}${
      part.tokens ? ` · ${CodiumUsage.withCodium(compactTokens(part.tokens), part.codiumSteps)}` : ""
    }`
  const showUsage = () =>
    !!id() && (spend().cost > 0 || (tokens() ?? 0) > 0 || spend().codiumSteps > 0 || desktop().length > 0)

  const context = createMemo(() => getSessionContext(messages(), [...providers.all().values()]))
  const contextCost = () => pill().session
  const contextTokens = () => (context()?.codium ? "Codium" : (context()?.tokens ?? 0).toLocaleString(language.intl()))
  const toggleContext = () => {
    if (!id()) return
    const view = state.view()
    const tabs = state.tabs()
    if (view.reviewPanel.opened() && tabs.active() === "context") {
      tabs.close("context")
      if (view.reviewPanel.source() === "context-button" && !tabs.all().some((tab) => tab !== "context"))
        view.reviewPanel.close()
      return
    }
    view.reviewPanel.open(view.reviewPanel.opened() ? "other" : "context-button")
    layout.fileTree.close()
    void tabs.open("context")
    tabs.setActive("context")
  }

  return (
    <div ref={root} data-vxs-row2>
      <Show when={child() && props.childTitle}>
        <nav aria-label={language.t("vxs.header.crumb")} data-vxs-part="crumb">
          <button type="button" data-vxs-part="crumb-parent" onClick={() => props.onParent?.()}>
            {props.parentTitle}
          </button>
          <span data-vxs-part="crumb-separator" aria-hidden="true">
            /
          </span>
          <span
            data-vxs-part="crumb-child"
            title={language.t("vxs.header.rename")}
            role="button"
            tabIndex={0}
            onClick={() => id() && actions.rename(id()!)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && id()) actions.rename(id()!)
            }}
          >
            {props.childTitle}
          </span>
        </nav>
      </Show>
      <span data-vxs-part="flex" />
      <Show when={showUsage()}>
        <HoverTip
          id="vxs-usage-tip"
          width={230}
          tip={
            <>
              <TipRow label={language.t("vxs.header.usage.session")} value={pill().session} />
              <Show when={pill().run}>{(run) => <TipRow label={language.t("vxs.header.usage.run")} value={run()} />}</Show>
              <TipRow label={language.t("vxs.header.usage.tokens")} value={tokenText()} />
              <Show when={delegated().helpers.length > 0 || delegated().subagents}>
                <TipRow label={language.t("vxs.header.usage.ofWhich")} heading />
                <For each={delegated().helpers}>{(part) => <TipRow label={part.label} value={partText(part)} indent />}</For>
                <Show when={delegated().subagents}>
                  {(part) => <TipRow label={language.t("vxs.header.usage.subagents")} value={partText(part())} indent />}
                </Show>
              </Show>
              <Show when={desktop().length > 0}>
                <TipRow label={language.t("vxs.header.usage.desktop")} value={taskCost(desktop())} />
              </Show>
              <Show when={spend().codiumSteps > 0}>
                <div data-vxs-part="tip-foot">{language.t("vxs.header.usage.codiumNote")}</div>
              </Show>
            </>
          }
        >
          <button
            type="button"
            data-vxs-part="usage"
            aria-label={language.t("vxs.header.usage.aria", { label: pill().session })}
            aria-describedby="vxs-usage-tip"
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
          >
            <span data-vxs-part="usage-pill">{pill().session}</span>
          </button>
        </HoverTip>
      </Show>
      <Show when={context()}>
        <HoverTip
          id="vxs-context-tip"
          width={120}
          tip={
            <>
              <TipRow label={language.t("vxs.header.context.cost")} value={contextCost()} />
              <TipRow label={language.t("vxs.header.context.usage")} value={`${context()?.usage ?? 0}%`} />
              <TipRow label={language.t("vxs.header.usage.tokens")} value={contextTokens()} />
            </>
          }
        >
          <button
            type="button"
            data-vxs-part="context-ring"
            aria-label={language.t("vxs.header.context")}
            aria-describedby="vxs-context-tip"
            onClick={toggleContext}
          >
            <ContextRing share={(context()?.usage ?? 0) / 100} />
          </button>
        </HoverTip>
      </Show>
      <Show when={!child() && id()}>{(sessionID) => <SessionMenu sessionID={sessionID()} actions={actions} state={state} />}</Show>
    </div>
  )
}

