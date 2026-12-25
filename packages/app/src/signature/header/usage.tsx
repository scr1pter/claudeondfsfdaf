// The context ring and the session's usage with their hover cards. They stand at the end of the row under the typing bar,
// or under the note in its place, and nowhere else in a chat (the owner, 2026-12-25). The figures are the ones today's readout
// and ring show (components/session-cost-readout.tsx, session-context-usage.tsx), built from the same helpers: the
// task's spend with its subagents and helpers, the run guard's figure while a capped run goes, and the engine's own
// reading of the context. A Codium session reads "Codium", never tokens or a price. The pill opens the Context pane,
// the ring the small pop-up of what fills the context (components/session/session-context-popup.tsx).
import { Tooltip } from "@kobalte/core/tooltip"
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { Billing } from "@vectordevai/schema/billing"
import { createEffect, createMemo, For, onCleanup, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { contextPopup } from "@/components/session/session-context-popup-state"
import { useSessionContext } from "@/components/session/use-session-context"
import { createDelegatedSpend } from "@/components/session-delegated-spend"
import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { desktopSpendAgents, taskCost } from "@/features/background-tasks/task-board-model"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import {
  capTooltip,
  lastAssistantModel,
  sessionReading,
  SPEND_TOOLTIP,
  spendKind,
  spendPill,
} from "@/features/economics/format-spend"
import { useProviders } from "@/hooks/use-providers"
import { createSessionTabs } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { compactTokens, formatSessionCost, sessionSpend, sessionTokens } from "@/utils/session-cost"
import { useChipRow } from "../composer/chip-row"
import { AFTER_CLOSE, handFocus } from "../frame/hand-focus"

type CardRow = { label: string; value?: string; head?: boolean; indent?: number }

/** The ring's circumference at r 5.5, as the board rounds it. */
const RING = 34.6

function Card(props: {
  part: "usage" | "ring"
  label: string
  state?: string
  rows: CardRow[]
  notes?: string[]
  onShown?(shown: boolean): void
  onClick?(control: HTMLElement): void
  /** For a control that opens a dialog: whether it is open, and the control itself as it comes. */
  dialog?: { opened(): boolean; ref(control: HTMLElement): void }
  children: JSX.Element
}) {
  const [card, setCard] = createStore({ open: false })
  // A click comes before a slow card: it stays away while the control's dialog is open, or it would lie over that and
  // take its first Escape.
  const shown = () => card.open && !props.dialog?.opened()
  return (
    <Tooltip
      placement="top-end"
      gutter={6}
      openDelay={300}
      closeDelay={0}
      skipDelayDuration={300}
      ignoreSafeArea
      open={shown()}
      onOpenChange={(open) => {
        setCard("open", open && !props.dialog?.opened())
        props.onShown?.(shown())
      }}
    >
      <Tooltip.Trigger
        as="button"
        type="button"
        data-component="vxs-header-control"
        data-vxs-part={props.part}
        data-state={props.state}
        aria-label={props.label}
        aria-haspopup={props.dialog ? "dialog" : undefined}
        aria-expanded={props.dialog?.opened()}
        ref={(control: HTMLElement) => props.dialog?.ref(control)}
        onClick={(event: MouseEvent & { currentTarget: HTMLElement }) => props.onClick?.(event.currentTarget)}
      >
        {props.children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content data-vxs-header-surface data-vxs-part={`${props.part}-tip`}>
          <For each={props.rows}>
            {(row) => (
              <div
                data-vxs-part="tip-row"
                data-head={row.head ? "" : undefined}
                style={row.indent ? { "padding-left": `${row.indent}px` } : undefined}
              >
                <span data-vxs-part="tip-label" title={row.indent ? row.label : undefined}>
                  {row.label}
                </span>
                <Show when={row.value}>
                  <span data-vxs-part="tip-value">{row.value}</span>
                </Show>
              </div>
            )}
          </For>
          <For each={props.notes}>{(note) => <div data-vxs-part="tip-note">{note}</div>}</For>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip>
  )
}

export function SessionUsage() {
  const sync = useSync()
  const file = useFile()
  const layout = useLayout()
  const language = useLanguage()
  const sdk = useSDK()
  const providers = useProviders(() => sdk().directory)
  const tasks = useBackgroundTasks()
  const { params, tabs, view } = useSessionLayout()
  const row = useChipRow()
  const [state, setState] = createStore({ shown: false })

  const info = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))
  const messages = createMemo(() => (params.id ? (sync().data.message[params.id] ?? []) : []))
  // The breakdown behind the card is only read while the card shows.
  const delegated = createDelegatedSpend(info, () => state.shown, messages)
  const children = () => [
    ...delegated().sessions,
    ...sync().data.session.filter((child) => child.parentID !== undefined && child.parentID === info()?.id),
  ]
  // The task's spend, so a session that delegated most of its work does not read as cheap.
  const spend = createMemo(() => sessionSpend(info(), messages(), children()))
  const codium = () => spend().codiumSteps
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
  // The guard keys a run by its root session, so a subagent's pill reads its root's run.
  const runID = createMemo(() => {
    const session = info()
    if (!session) return undefined
    if (sync().data.session_spend[session.id]) return session.id
    if (session.parentID && sync().data.session_spend[session.parentID]) return session.parentID
    return undefined
  })
  const pill = createMemo(() => {
    const model = lastAssistantModel(messages())
    const id = runID()
    return spendPill({
      session: sessionReading({
        ...spend(),
        tokens: tokens(),
        kind: spendKind(providers.all(), model?.providerID, model?.modelID),
        format: (value) => usd().format(value),
        t: language.t,
      }),
      run: id ? sync().data.session_spend[id] : undefined,
      running: id ? sync().data.session_working(id) : false,
    })
  })
  const spent = () => spend().cost > 0 || (tokens() ?? 0) > 0 || codium() > 0
  const label = () => (spent() ? pill().label : `Desktop ${taskCost(desktop())}`)
  const shown = () => spent() || desktop().length > 0
  const tokenText = () =>
    (tokens() ?? 0) > 0 ? CodiumUsage.withCodium(compactTokens(tokens() ?? 0), codium()) : undefined
  // The row under the typing bar counts these words, and says how many of them it has room for (chip-fit.ts).
  createEffect(() => row?.setUsage(shown() ? { word: label(), tokens: tokenText() } : {}))
  onCleanup(() => row?.setUsage(undefined))
  const step = () => row?.fit().step ?? 0
  const partText = (part: { cost: number; unpricedSteps: number; codiumSteps: number; tokens: number }) =>
    `${formatSessionCost({
      cost: part.cost,
      unpricedSteps: part.unpricedSteps,
      codiumSteps: part.codiumSteps,
      format: (value) => usd().format(value),
      t: language.t,
    })}${part.tokens ? ` · ${CodiumUsage.withCodium(compactTokens(part.tokens), part.codiumSteps)}` : ""}`

  const usageRows = createMemo((): CardRow[] => {
    const run = pill().run
    const subagents = delegated().subagents
    // Each helper by name, then whatever the subagents spent.
    const parts = [
      ...delegated().helpers,
      ...(subagents
        ? [
            {
              label: language.t(
                delegated().split ? "vxs.header.usage.subagents" : "vxs.header.usage.subagentsAndHelpers",
              ),
              ...subagents,
            },
          ]
        : []),
    ]
    return [
      { label: language.t("vxs.header.usage.session"), value: pill().session },
      ...(run ? [{ label: language.t("vxs.header.usage.run"), value: run }] : []),
      {
        label: language.t("vxs.header.usage.tokens"),
        value: CodiumUsage.withCodium(
          tokens() === undefined
            ? codium()
              ? undefined
              : language.t("vxs.header.usage.unavailable")
            : tokens() || !codium()
              ? tokens()?.toLocaleString(language.intl())
              : undefined,
          codium(),
        ),
      },
      ...(parts.length > 0
        ? [
            { label: language.t("vxs.header.usage.ofWhich"), head: true },
            ...parts.map((part) => ({ label: part.label, value: partText(part), indent: 10 })),
            ...delegated()
              .children.slice(0, 8)
              .map((child) => ({ label: child.label, value: partText(child), indent: 20 })),
          ]
        : []),
      ...(desktop().length > 0 ? [{ label: language.t("vxs.header.usage.desktop"), value: taskCost(desktop()) }] : []),
    ]
  })
  const usageNotes = createMemo(() => {
    const capUsd = pill().capUsd
    const more = delegated().children.length - 8
    return [
      ...(more > 0 ? [language.t("vxs.header.usage.more", { count: more })] : []),
      ...(desktop().length > 0 ? [language.t("vxs.header.usage.desktopNote")] : []),
      ...(CodiumUsage.ownUnpricedSteps(spend().unpricedSteps, codium()) > 0
        ? [language.t("session.cost.unpricedNote")]
        : []),
      // A Codium session carries the board's one line; a session that only used Codium for part of its work keeps
      // today's two.
      ...(pill().kind === "codium"
        ? [language.t("vxs.header.usage.codiumNote")]
        : [...(codium() > 0 ? [language.t("session.cost.codiumNote")] : []), SPEND_TOOLTIP[pill().kind]]),
      ...(capUsd ? [capTooltip(capUsd)] : []),
    ]
  })

  const context = useSessionContext().reading
  const share = () => Math.min(1, Math.max(0, (context()?.usage ?? 0) / 100))
  const tabState = createSessionTabs({
    tabs,
    pathFromTab: file.pathFromTab,
    normalizeTab: (tab) => (tab.startsWith("file://") ? file.tab(tab) : tab),
  })
  // The usage pill opens the Context pane, and closes it again when it is the pane on screen.
  const toggleContext = () => {
    if (view().reviewPanel.opened() && tabState.activeTab() === "context") {
      tabs().close("context")
      const others = tabs()
        .all()
        .some((tab) => tab !== "context" && tab !== "review")
      if (view().reviewPanel.source() === "context-button" && !others) view().reviewPanel.close()
      return
    }
    view().reviewPanel.open(view().reviewPanel.opened() ? "other" : "context-button")
    layout.fileTree.close()
    void tabs().open("context")
    tabs().setActive("context")
  }

  return (
    <div data-part="usage">
      <Card
        part="ring"
        label={language.t("context.usage.view")}
        rows={[
          { label: language.t("context.usage.cost"), value: pill().session },
          // Null for a model that lists no window, of which nothing can be a share.
          {
            label: language.t("context.usage.usage"),
            value: context()?.usage === null ? language.t("vxs.header.usage.unavailable") : `${context()?.usage ?? 0}%`,
          },
          {
            label: language.t("context.usage.tokens"),
            value: context()?.codium
              ? Billing.LABEL
              : (context()?.tokens.toLocaleString(language.intl()) ?? language.t("vxs.header.usage.unavailable")),
          },
        ]}
        dialog={{ opened: contextPopup.opened, ref: (ring) => onCleanup(contextPopup.watch(ring)) }}
        onClick={contextPopup.toggle}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle data-vxs-part="ring-track" cx="7" cy="7" r="5.5" fill="none" stroke-width="1.5" />
          <Show when={share() > 0}>
            <circle
              data-vxs-part="ring-value"
              cx="7"
              cy="7"
              r="5.5"
              fill="none"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-dasharray={`${(share() * RING).toFixed(1)} ${RING}`}
              transform="rotate(-90 7 7)"
            />
          </Show>
        </svg>
      </Card>
      <Show when={shown() && step() < 2}>
        <Card
          part="usage"
          label={language.t("vxs.header.usage.label", { value: label() })}
          state={pill().warn ? "warn" : undefined}
          rows={usageRows()}
          notes={usageNotes()}
          onShown={(shown) => setState("shown", shown)}
          // On the chat card of the browser's full view this leaves the full view, and the card with it.
          onClick={() => handFocus(toggleContext, AFTER_CLOSE)}
        >
          <span data-vxs-part="usage-pill">
            <span data-vxs-part="usage-label">{label()}</span>
            <Show when={step() < 1 && tokenText()}>
              {(text) => (
                <>
                  <span data-vxs-part="usage-dot" aria-hidden="true">
                    ·
                  </span>
                  <span data-vxs-part="usage-tokens">{text()}</span>
                </>
              )}
            </Show>
          </span>
        </Card>
      </Show>
    </div>
  )
}

/** The usage under a note that stands in the typing bar's place: a subagent's session, or an agent at work. */
export function UsageRow() {
  return (
    <div data-component="vxs-chip-row">
      <div data-part="how">
        <SessionUsage />
      </div>
    </div>
  )
}
