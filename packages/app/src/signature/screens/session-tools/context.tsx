// The Context pane (U34A, SessionTools view=context): how full the model's context is, what fills it, Compact now and
// what the session used. Every figure comes from the functions today's Context tab uses. What that tab also lists (the
// session's ledger, the token mix, model economics) is behind "Session details" in the pane's first line: the board
// has no place for it, and nothing it says may be lost.
import { VxsBadge } from "@vectordevai/ui/signature/recipes/badge"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsCard } from "@vectordevai/ui/signature/recipes/card"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { Billing } from "@vectordevai/schema/billing"
import type { AssistantMessage, Message } from "@vectordevai/sdk/v2/client"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Index,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { createDelegatedSpend } from "@/components/session-delegated-spend"
import { createSessionContextFormatter } from "@/components/session/session-context-format"
import { contextReading, contextWhole } from "@/components/session/session-context-model"
import { rankModelsForCategory } from "@/components/session/session-model-economics"
import { useSessionContext } from "@/components/session/use-session-context"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { createOutcomes } from "@/features/economics/economics-repository"
import { lastAssistantModel, sessionReading, spendKind } from "@/features/economics/format-spend"
import { categorizeTask } from "@/features/economics/task-categorizer"
import { useProviders } from "@/hooks/use-providers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { same } from "@/utils/same"
import { formatSessionCost, sessionSpend, sessionTokens } from "@/utils/session-cost"
import { getRelativeTime } from "@/utils/time"
import { shownTitle } from "../../data/session-title"
import { compactsAt, contextFill, isSummary, measuredFill, sentMessages, wholePercents } from "./context.model"

const none: Message[] = []
// The length of the ring's circle (radius 27).
const ROUND = 169.6

// Whether Session details is open. It stays as it was while the pane is closed or another tab is in front.
const [details, setDetails] = createSignal(false)
// The compactions asked for here, by session: the newest message at the press, and whether the request failed. One goes
// when its request ends well. The engine can take seconds to report that it started.
const [asked, setAsked] = createSignal<Record<string, { after: string; failed: boolean } | undefined>>({})

/** The open session as today's Context tab reads it. */
function createReading() {
  const sync = useSync()
  const sdk = useSDK()
  const language = useLanguage()
  const providers = useProviders(() => sdk().directory)
  const { params } = useSessionLayout()

  const info = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))
  const messages = createMemo(() => (params.id && sync().data.message[params.id]) || none, none, { equals: same })
  // The message an undo goes back to and what follows are still loaded, but no longer part of the conversation.
  const current = createMemo(
    () => {
      const undone = info()?.revert?.messageID
      return undone ? messages().filter((message) => message.id < undone) : messages()
    },
    none,
    { equals: same },
  )
  // The engine's own measurement, which the ring and its pop-up show too.
  const session = useSessionContext()
  const measured = createMemo(() => {
    const known = session.info()
    return known?.last && known.state !== "empty" ? known : undefined
  })
  // Without one the messages say it. A compaction's reply carries the size of the request that wrote it: neither the
  // old context nor the new one.
  const context = createMemo(() =>
    measured()
      ? session.reading()
      : contextReading({
          info: undefined,
          messages: current().filter((message) => message.role !== "assistant" || !message.summary),
          undone: undefined,
          providers: [...providers.all().values()],
        }),
  )
  const delegated = createDelegatedSpend(info, undefined, messages)
  const children = () => [
    ...delegated().sessions,
    ...sync().data.session.filter((child) => child.parentID !== undefined && child.parentID === info()?.id),
  ]
  const spend = createMemo(() => sessionSpend(info(), messages(), children()))
  const tokens = createMemo(() => sessionTokens(info(), messages(), children()))
  const usd = createMemo(() => new Intl.NumberFormat(language.intl(), { style: "currency", currency: "USD" }))
  const cost = createMemo(() => {
    const model = lastAssistantModel(messages())
    return sessionReading({
      ...spend(),
      tokens: tokens(),
      kind: spendKind(providers.all(), model?.providerID, model?.modelID),
      format: (value) => usd().format(value),
      t: language.t,
    })
  })

  return {
    info,
    messages,
    current,
    measured,
    context,
    /** The model that answered last, when the app knows it. */
    model: () => {
      const last = measured()?.last ?? context()?.message
      return last && providers.all().get(last.providerID)?.models[last.modelID]
    },
    delegated,
    codium: () => spend().codiumSteps,
    tokens,
    cost,
    usd: (value: number) => usd().format(value),
    format: createMemo(() => createSessionContextFormatter(language.intl())),
    providers: () => providers.all(),
    directory: () => sdk().directory,
    /** The conversation is here. Until then, no message says nothing about it. */
    read: () => !params.id || sync().session.whole(params.id),
    older: () => (params.id ? sync().session.history.more(params.id) : false),
    working: () => (params.id ? sync().data.session_working(params.id) : false),
    /** Replies came, and none says how large its request was. */
    unsized: () => !context() && current().some((message) => message.role === "assistant" && answered(message)),
  }
}

type Reading = ReturnType<typeof createReading>

/** A reply of the model. A command the person ran themselves (`!`) leaves a message too, without a finish. */
const answered = (message: AssistantMessage) => !!message.finish && !message.error

export function ContextPane() {
  const sync = useSync()
  const language = useLanguage()
  const command = useCommand()
  const { view } = useSessionLayout()
  const reading = createReading()
  const context = reading.context
  const region = createUniqueId()
  const refs: { scroll?: HTMLDivElement; details?: HTMLElement } = {}

  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(clock))

  const usage = () => context()?.usage
  const percent = (value: number | null | undefined) => reading.format().percent(value)

  const rows = createMemo(() => {
    const last = context()
    if (!last) return []
    const known = reading.measured()
    const sent = sentMessages({
      messages: reading.current(),
      parts: sync().data.part,
      last: last.message?.id ?? "",
      older: reading.older(),
    })
    const guess = contextFill({ messages: sent.messages, parts: sync().data.part, total: last.tokens })
    const size = (key: string) => guess.find((part) => part.key === key)?.tokens ?? 0
    // Only the messages tell files read from other tool output: all that were sent, and as they were sent. After a
    // compaction the engine's parts are of a conversation that no request was made of yet. Right after an undo the
    // measured reply is one that no longer counts.
    const told = sent.messages.length > 0 && sent.whole && known?.state !== "estimated"
    const fill = known
      ? measuredFill(known, told ? size("files") / (size("files") + size("output") || 1) : undefined)
      : guess
    const percents = wholePercents(
      fill.map((part) => part.tokens),
      // A model that lists no size has none or 0.
      known ? contextWhole(known) : last.usage === null ? last.tokens : (last.limit ?? 0),
      // The engine's whole is never less than what is in use, also when that is more than the window.
      known ? Math.min(100, last.usage ?? 100) : (last.usage ?? 100),
    )
    const left = Math.max(0, 100 - (last.usage ?? 100))
    // The room auto-compact keeps for itself is not free: the pop-up lists the two apart as well.
    const kept = known?.compact.reserved ?? 0
    const spare = kept + (known?.free ?? 0)
    const [reserved = 0, free = left] = kept > 0 ? wholePercents([kept, spare - kept], (spare * 100) / left, left) : []
    return [
      ...fill
        .map((part, index) => ({ ...part, percent: percents[index] ?? 0 }))
        // What the system prompt holds of memory cannot be told apart here, so memory is only listed when a message
        // carried some, and the system only when the messages leave room for it: "0%" would not be true. The pop-up
        // lists no part that holds nothing either.
        .filter(
          (part) => part.tokens > 0 || part.key === "conversation" || part.key === "files" || part.key === "output",
        )
        .map((part) => ({
          key: part.key,
          label: language.t(
            part.key === "attached"
              ? "context.parts.files"
              : part.key === "results"
                ? "context.parts.results"
                : part.key === "system" && !known && !sent.whole
                  ? "vxs.context.fill.systemOlder"
                  : `vxs.context.fill.${part.key}`,
          ),
          width: part.percent,
          // A small part does not read as nothing.
          text: part.tokens > 0 && part.percent === 0 ? `<${percent(1)}` : percent(part.percent),
        })),
      ...(last.usage === null || reserved === 0
        ? []
        : [{ key: "reserved", label: language.t("context.parts.reserved"), width: 0, text: percent(reserved) }]),
      ...(last.usage === null
        ? []
        : [{ key: "free", label: language.t("vxs.context.fill.free"), width: 0, text: percent(free) }]),
    ]
  })

  // The last compaction, as long as no reply was measured after it: until then every size here is the old one.
  const compacted = createMemo(() => {
    const summary = reading.current().findLast(isSummary)
    const measured = reading.measured()?.last?.messageID ?? context()?.message?.id
    return summary && (!measured || summary.id > measured) ? summary : undefined
  })

  const title = () => {
    if (!context()) return language.t(compacted() ? "vxs.context.compactedEmpty" : "vxs.context.empty")
    if (usage() === null) return language.t(reading.model() ? "vxs.context.noLimit" : "vxs.context.unknownLimit")
    return language.t("vxs.context.used", { percent: percent(usage()) })
  }
  const subtitle = () => {
    const summary = compacted()
    if (summary) {
      const at = summary.time.completed ?? now()
      const unsized = replies(summary.id).some(answered)
      return [
        now() - at < 60_000
          ? language.t("vxs.context.compactedNow")
          : language.t("vxs.context.compactedAgo", { ago: getRelativeTime(new Date(at).toISOString(), language.t) }),
        language.t(
          reading.measured()?.state === "estimated"
            ? "vxs.context.compactedEstimate"
            : unsized
              ? "vxs.context.compactedUnsized"
              : "vxs.context.compactedNext",
        ),
      ].join(" ")
    }
    if (!context()) return language.t(reading.unsized() ? "vxs.context.unsizedNote" : "vxs.context.emptyNote")
    return [
      language.t(
        usage() === null
          ? "vxs.context.noLimitNote"
          : (reading.measured()?.compact ?? sync().data.config.compaction)?.auto === false
            ? "vxs.context.autoOff"
            : early()
              ? "vxs.context.autoEarly"
              : "vxs.context.auto",
      ),
      ...(reading.measured()?.state === "estimated" ? [language.t("vxs.context.compactedEstimate")] : []),
    ].join(" ")
  }
  // Many models are compacted long before the ring is full, so "nears the limit" is only said when that is so.
  const early = () => {
    const known = reading.measured()
    const model = reading.model()
    const at = known ? known.compact.at : model && compactsAt(model, sync().data.config.compaction)
    return at !== undefined && at < (context()?.limit ?? 0) * 0.8
  }

  const ask = () => asked()[reading.info()?.id ?? ""]
  const replies = (after: string) =>
    reading
      .current()
      .filter((message): message is AssistantMessage => message.role === "assistant" && message.id > after)
  const compacting = createMemo(() => {
    const open = ask()
    // Once its summary began the session itself says how it goes: the request ends only with the whole run.
    if (open && !open.failed && !replies(open.after).some((message) => message.summary)) return true
    const last = reading.current().findLast((message) => message.role === "assistant")
    return reading.working() && last?.summary === true && last.time.completed === undefined
  })
  // Today's command: the ⌘K row and /compact run the same one.
  const compact = () => command.options.find((option) => option.id === "session.compact")
  const blocked = () =>
    !compact() || compact()?.disabled || reading.working() || compacting() || isSummary(reading.current().at(-1))
  // A reply since then, a summary too, means that the engine did start. Why it failed is the engine's own notice.
  const failed = () => {
    const open = ask()
    return !!open?.failed && !reading.working() && replies(open.after).length === 0
  }
  const start = () => {
    const id = reading.info()?.id
    if (!id || blocked()) return
    const after = reading.current().at(-1)?.id ?? ""
    setAsked({ ...asked(), [id]: { after, failed: false } })
    // Run here and not through command.trigger, which drops the answer: a request that failed has to be said.
    void Promise.resolve(compact()?.onSelect?.()).then(
      () => setAsked({ ...asked(), [id]: undefined }),
      () => setAsked({ ...asked(), [id]: { after, failed: true } }),
    )
  }
  // For a screen reader: what happened while the pane is open, and not what it found.
  const opened = Date.now()
  const news = () => {
    if (failed()) return language.t("vxs.context.compactFailed")
    return (compacted()?.time.completed ?? 0) > opened ? language.t("vxs.context.compacted") : ""
  }

  const restore = () => {
    const saved = view().scroll("context")
    if (!refs.scroll || !saved) return
    refs.scroll.scrollTop = saved.y
  }
  onMount(restore)
  createEffect(
    on(
      () => reading.messages().length,
      () => requestAnimationFrame(restore),
      { defer: true },
    ),
  )

  return (
    <div data-vxs-context>
      <div data-slot="bar">
        <span data-slot="turn">
          {context()
            ? language.t("vxs.context.turnModel", { model: context()?.modelLabel ?? "" })
            : language.t("vxs.context.turn")}
        </span>
        <VxsTooltip label={language.t("vxs.context.details")} placement="bottom-end">
          <VxsIconButton
            label={language.t("vxs.context.details")}
            name="report"
            tone="quiet"
            open={details()}
            aria-expanded={details()}
            aria-controls={details() ? region : undefined}
            onClick={() => {
              setDetails(!details())
              // It opens under what the board draws, which can be below the pane's edge. Only the pane scrolls:
              // scrollIntoView would also move the clipped boxes around it.
              if (details())
                requestAnimationFrame(() => {
                  if (!refs.scroll || !refs.details) return
                  refs.scroll.scrollTop +=
                    refs.details.getBoundingClientRect().top - refs.scroll.getBoundingClientRect().top
                })
            }}
          />
        </VxsTooltip>
      </div>
      <div
        data-slot="scroll"
        // The keys scroll it, as they do today's tab.
        tabIndex={0}
        role="region"
        aria-label={language.t("vxs.panels.context")}
        ref={(el) => {
          refs.scroll = el
        }}
        onScroll={(event) => view().setScroll("context", { x: 0, y: event.currentTarget.scrollTop })}
      >
        <div data-slot="column">
          <div data-slot="summary">
            <div data-slot="ring" role="img" aria-label={title()}>
              <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
                <circle cx="32" cy="32" r="27" data-part="track" />
                <Show when={usage()}>
                  {(value) => (
                    <circle
                      cx="32"
                      cy="32"
                      r="27"
                      data-part="arc"
                      stroke-dasharray={`${(Math.min(100, value()) / 100) * ROUND} ${ROUND}`}
                      transform="rotate(-90 32 32)"
                    />
                  )}
                </Show>
              </svg>
              <span aria-hidden="true">{percent(usage())}</span>
            </div>
            <div data-slot="words">
              <div data-slot="title">{title()}</div>
              <div data-slot="subtitle">{subtitle()}</div>
              <span role="status" data-slot="said">
                {news()}
              </span>
            </div>
          </div>

          <Show when={rows().length > 0}>
            <h3 data-slot="heading" title={language.t("vxs.context.details.estimate")}>
              {language.t("vxs.context.fill")}
            </h3>
            <div role="list" aria-label={language.t("vxs.context.fill.list")} data-slot="fill">
              {/* By place, so a bar moves to its new length and is not drawn anew. */}
              <Index each={rows()}>
                {(row) => (
                  <div
                    role="listitem"
                    data-slot="part"
                    data-part={row().key}
                    aria-label={language.t(
                      usage() === null ? "vxs.context.fill.shareInUse" : "vxs.context.fill.share",
                      { part: row().label, percent: row().text },
                    )}
                  >
                    <span data-slot="name">{row().label}</span>
                    <span data-slot="bar-track" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, row().width)}%` }} />
                    </span>
                    <span data-slot="percent">{row().text}</span>
                  </div>
                )}
              </Index>
            </div>
          </Show>

          <div data-slot="compact">
            <VxsButton
              // It stays in the tab order while it waits, so the reason beside it can be read from the keyboard too.
              aria-disabled={blocked() ? "true" : undefined}
              aria-describedby={`${region}-compact`}
              onClick={start}
            >
              {language.t(compacting() ? "vxs.context.compacting" : "vxs.context.compact")}
            </VxsButton>
            <span id={`${region}-compact`}>
              {language.t(
                reading.working() && !compacting()
                  ? "vxs.context.compactBusy"
                  : reading.info()?.revert
                    ? "vxs.context.compactUndone"
                    : !reading.read()
                      ? "session.messages.loading"
                      : reading.current().length === 0
                        ? "vxs.context.compactEmpty"
                        : failed()
                          ? "vxs.context.compactFailed"
                          : isSummary(reading.current().at(-1))
                            ? "vxs.context.compactDone"
                            : "vxs.context.compactNote",
              )}
            </span>
          </div>

          <Facts
            rows={[
              { label: language.t("vxs.context.usage"), value: percent(usage()) },
              {
                label: language.t("vxs.context.messages"),
                // Only the newest messages of a long session are loaded.
                value: reading.read()
                  ? `${reading.format().number(reading.messages().length)}${reading.older() ? "+" : ""}`
                  : reading.format().number(undefined),
              },
              { label: language.t("vxs.context.cost"), value: reading.cost().label },
            ]}
          />
          <Show when={reading.cost().kind === "codium"}>
            <p data-slot="note">{language.t("vxs.context.codiumNote")}</p>
          </Show>

          <Show when={details()}>
            <section
              id={region}
              aria-label={language.t("vxs.context.details")}
              data-slot="details"
              ref={(el) => {
                refs.details = el
              }}
            >
              <Details reading={reading} />
            </section>
          </Show>
        </div>
      </div>
    </div>
  )
}

function Facts(props: { rows: { label: string; value: string }[] }) {
  return (
    <VxsCard as="dl" data-slot="facts">
      <Index each={props.rows}>
        {(row) => (
          <div>
            <dt>{row().label}</dt>
            <dd>{row().value}</dd>
          </div>
        )}
      </Index>
    </VxsCard>
  )
}

/** What today's Context tab lists and the board leaves out. It exists only while it is open, so it asks for nothing before. */
function Details(props: { reading: Reading }) {
  const language = useLanguage()
  const reading = props.reading
  const info = reading.info
  const codium = reading.codium
  const number = (value: number | null | undefined) => reading.format().number(value)
  // Only the newest messages of a long session are loaded.
  const said = (role: Message["role"]) =>
    `${number(reading.messages().filter((message) => message.role === role).length)}${reading.older() ? "+" : ""}`
  const own = () => (info()?.tokensOwnOnly === true ? info()?.tokens : undefined)
  // Without trusted own-only totals, or with none recorded, the mix is the latest measured turn's.
  const recorded = createMemo(() => {
    const used = own()
    if (!used) return undefined
    return used.input + used.output + used.reasoning + used.cache.read + used.cache.write > 0 ? used : undefined
  })

  const rows = createMemo(() => [
    {
      label: language.t("vxs.context.details.session"),
      value:
        shownTitle(info()?.title ?? "", language.t("vxs.frame.newSession")) ||
        language.t("vxs.context.details.untitled"),
    },
    {
      label: language.t("vxs.context.details.provider"),
      value:
        reading.context()?.providerLabel ??
        language.t(reading.unsized() ? "vxs.context.details.unavailable" : "vxs.context.details.noProvider"),
    },
    {
      label: language.t("vxs.context.details.model"),
      value:
        reading.context()?.modelLabel ??
        language.t(reading.unsized() ? "vxs.context.details.unavailable" : "vxs.context.details.noModel"),
    },
    ...(reading.context()?.codium
      ? []
      : [{ label: language.t("vxs.context.details.limit"), value: number(reading.context()?.limit) }]),
    {
      label: language.t(
        codium() && !reading.tokens() ? "vxs.context.details.tokens" : "vxs.context.details.totalTokens",
      ),
      value: CodiumUsage.withCodium(
        reading.tokens() || (reading.tokens() === 0 && !codium())
          ? number(reading.tokens())
          : codium()
            ? undefined
            : language.t("vxs.context.details.unavailable"),
        codium(),
      ),
    },
    ...(!own() || (codium() && !reading.tokens())
      ? []
      : [
          { label: language.t("context.scope.chatInputTokens"), value: number(own()?.input) },
          { label: language.t("context.scope.chatOutputTokens"), value: number(own()?.output) },
          { label: language.t("context.scope.chatReasoningTokens"), value: number(own()?.reasoning) },
          {
            label: language.t("context.scope.chatCacheTokens"),
            value: `${number(own()?.cache.read)} / ${number(own()?.cache.write)}`,
          },
        ].map((row) => ({ ...row, value: CodiumUsage.withCodium(row.value, codium()) }))),
    { label: language.t("vxs.context.details.userMessages"), value: said("user") },
    { label: language.t("vxs.context.details.assistantMessages"), value: said("assistant") },
    // Work Vector ran for this session under the hood, by helper, then its subagents; both are in the cost above.
    ...[
      ...reading.delegated().helpers,
      ...[reading.delegated().subagents].flatMap((part) =>
        part
          ? [
              {
                ...part,
                label: language.t(
                  reading.delegated().split ? "vxs.context.details.subagents" : "vxs.context.details.subagentsHelpers",
                ),
              },
            ]
          : [],
      ),
    ].map((part) => ({
      label: language.t("vxs.context.details.ofWhich", { part: part.label }),
      value: [
        formatSessionCost({ ...part, format: reading.usd, t: language.t }),
        ...(part.tokens
          ? [
              CodiumUsage.withCodium(
                language.t("vxs.context.details.tokenCount", { count: number(part.tokens) }),
                part.codiumSteps,
              ),
            ]
          : []),
      ].join(" · "),
    })),
    { label: language.t("vxs.context.details.created"), value: reading.format().time(info()?.time.created) },
    {
      label: language.t("vxs.context.details.activity"),
      value: reading.format().time(info()?.time.updated ?? info()?.time.created),
    },
  ])

  // The numbers of a Codium turn stay in here: only their shares are shown.
  const mix = createMemo(() => {
    const used = recorded() ?? reading.context()?.message?.tokens
    const parts = [
      { key: "input" as const, tokens: used?.input ?? 0 },
      { key: "output" as const, tokens: used?.output ?? 0 },
      { key: "reasoning" as const, tokens: used?.reasoning ?? 0 },
      { key: "cache" as const, tokens: (used?.cache.read ?? 0) + (used?.cache.write ?? 0) },
    ]
    const total = parts.reduce((sum, part) => sum + part.tokens, 0)
    return parts.map((part) => ({
      ...part,
      name: language.t(`vxs.context.mix.${part.key}`),
      share: total ? (part.tokens / total) * 100 : 0,
    }))
  })

  // The models Vector has verified for this kind of task, learned from real parallel-workspace outcomes.
  const outcomes = createOutcomes(reading.directory)
  const category = createMemo(() => categorizeTask(info()?.title ?? ""))
  const models = createMemo(() =>
    rankModelsForCategory(outcomes() ?? [], category(), reading.context()?.tokens ?? 0, reading.providers()),
  )
  // Per-run prices of cheap models are often below a cent, where two decimals would read as free.
  const price = (value: number) => {
    const digits = value > 0 && value < 0.01 ? 4 : 2
    return new Intl.NumberFormat(language.intl(), {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value)
  }
  const time = (ms: number | undefined) => {
    if (ms === undefined) return language.t("vxs.context.models.timeUnknown")
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`
  }
  const facts = (row: ReturnType<typeof models>[number]) => {
    const count = row.sampleSize
    return [
      { text: count === 1 ? language.t("vxs.context.models.run") : language.t("vxs.context.models.runs", { count }) },
      { text: language.t("vxs.context.models.completed", { count: row.completedSamples }) },
      { text: language.t("vxs.context.models.failed", { count: row.unsuccessfulSamples }) },
      {
        text: language.t("vxs.context.models.checks", {
          percent: row.checkPassRate === undefined ? "-" : `${Math.round(row.checkPassRate * 100)}%`,
        }),
      },
      {
        text: language.t("vxs.context.models.time", {
          time: time(row.medianLatencyMs),
          timed: row.timedSamples,
          count,
        }),
        note: language.t("vxs.context.models.timeNote"),
      },
      ...(row.medianCostUsd === undefined
        ? []
        : [{ text: language.t("vxs.context.models.median", { cost: price(row.medianCostUsd) }) }]),
      { text: language.t("vxs.context.models.priced", { priced: row.pricedSamples, count }) },
      {
        text:
          row.projectedCostUsd === undefined
            ? language.t("vxs.context.models.noRate")
            : language.t("vxs.context.models.next", { cost: price(row.projectedCostUsd) }),
      },
    ]
  }
  const effort = (variant: ReturnType<typeof models>[number]["variant"]) => {
    if (variant?.kind === "named") return language.t("vxs.context.models.effort", { name: variant.name })
    return language.t(variant?.kind === "mixed" ? "vxs.context.models.mixedEffort" : "vxs.context.models.unknownEffort")
  }

  return (
    <>
      <h3 data-slot="heading">{language.t("vxs.context.details")}</h3>
      <p data-slot="text">
        {language.t("context.scope.summary")} {language.t("vxs.context.details.estimate")}
      </p>
      <Facts rows={rows()} />

      <Show when={recorded() || reading.context()?.message}>
        <h3 data-slot="heading">{language.t("context.scope.breakdownTitle")}</h3>
        <p data-slot="text">{language.t(recorded() ? "context.scope.breakdownNote" : "vxs.context.mix.latest")}</p>
        <div data-slot="mix" aria-hidden="true">
          <For each={mix()}>
            {(part) => (
              <span
                data-part={part.key}
                style={{ width: `${part.share}%` }}
                title={
                  reading.context()?.codium || !recorded()
                    ? language.t("vxs.context.mix.share", { part: part.name, percent: `${part.share.toFixed(1)}%` })
                    : language.t("vxs.context.mix.tokens", { part: part.name, count: number(part.tokens) })
                }
              />
            )}
          </For>
        </div>
        <ul data-slot="legend">
          <For each={mix()}>
            {(part) => (
              <li>
                <i data-part={part.key} aria-hidden="true" />
                {part.name} {part.share.toFixed(1)}%
              </li>
            )}
          </For>
        </ul>
      </Show>

      <h3 data-slot="heading">
        {language.t("vxs.context.models")} <VxsBadge>{category()}</VxsBadge>
      </h3>
      <Show when={models().length > 0} fallback={<p data-slot="text">{language.t("vxs.context.models.empty")}</p>}>
        <ul data-slot="models">
          <For each={models()}>
            {(row) => (
              <VxsCard as="li">
                <div data-slot="model">
                  <span>
                    {language.t("vxs.context.models.name", {
                      model: row.mixedModels
                        ? language.t("vxs.context.models.mixed")
                        : (row.model ?? language.t("vxs.context.models.unknown")),
                      effort: effort(row.variant),
                    })}
                  </span>
                  <span>{Billing.isCodium(row.provider) ? language.t("vxs.context.models.codium") : row.provider}</span>
                </div>
                <div data-slot="model-facts">
                  <Show when={!Billing.isCodium(row.provider)} fallback={<span>{Billing.LABEL}</span>}>
                    <For each={facts(row)}>{(fact) => <span title={fact.note}>{fact.text}</span>}</For>
                  </Show>
                </div>
              </VxsCard>
            )}
          </For>
        </ul>
      </Show>
    </>
  )
}
