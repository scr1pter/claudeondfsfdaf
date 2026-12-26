import type { McpStatus, SessionContext } from "@vectordevai/sdk/v2/client"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { SelectV2 } from "@vectordevai/ui/v2/select-v2"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Index,
  Match,
  onCleanup,
  Show,
  Switch,
  type JSX,
} from "solid-js"
import { useLanguage } from "@/context/language"
import { contextUsage } from "./session-context-metrics"
import {
  compactChoices,
  contextAgo,
  contextBar,
  contextColour,
  contextFormat,
  contextLists,
  contextRows,
  contextWhole,
  sharesOnly,
  type ContextKey,
} from "./session-context-model"
import "./session-context-card.css"

export type SessionContextCardProps = {
  /** The engine's measurement, or undefined while it is read. */
  info: SessionContext | undefined
  supported: boolean
  failed: boolean
  /** The session has requests, but none that Vector measured. */
  unmeasured: boolean
  onRetry: () => void
  /** The percentage the messages give, for the states without a measurement. A measurement has its own. */
  usage: number | null | undefined
  /** A subagent's session: what it was told came from another agent, not from you. */
  subagent: boolean
  running: boolean
  compacting: boolean
  /** An undo took messages back, which compacting would delete. */
  undone: boolean
  onCompact: () => void
  mcp: Record<string, McpStatus | undefined>
  /** The server whose switch is being changed. */
  switching: string | undefined
  onSwitch: (server: string) => void
  /** Where auto-compact runs; left out where the choice cannot be offered. */
  limit?: { blocked: boolean; onChange: (limit: number | undefined) => void }
  /** What is left of the person's Codium plan, in words; left out without one, and in today's design. */
  plan?: string
  /** Opens the session's ledger; left out where there is no room or no session for it. */
  onDetails?: () => void
}

/** What fills the session's context, and what can be done about it, in the space of a pop-up. */
export function SessionContextCard(props: SessionContextCardProps) {
  const language = useLanguage()
  const measured = createMemo(() => (props.info && props.info.state !== "empty" ? props.info : undefined))
  // What the messages say about it, where the engine cannot say more.
  const Used = () => (
    <Show when={typeof props.usage === "number"}>
      <p class="vector-context-card-used">
        {language.t("context.parts.percentUsed", {
          percent: contextFormat(language.intl()).percent(props.usage ?? 0),
        })}
      </p>
    </Show>
  )

  return (
    <div class="vector-context-card">
      <h2 class="vector-context-card-title">{language.t("context.parts.title")}</h2>
      <Switch
        fallback={
          <div class="vector-context-card-loading" role="status" aria-label={language.t("context.parts.loading")}>
            <For each={[1, 2, 3, 4, 5, 6]}>{() => <span />}</For>
          </div>
        }
      >
        <Match when={!props.supported}>
          <div class="vector-context-card-state">
            <Used />
            <p class="vector-context-card-note">{language.t("context.parts.unsupported")}</p>
          </div>
        </Match>
        <Match when={props.failed}>
          <div class="vector-context-card-state">
            <Used />
            <div class="vector-context-card-line" role="alert">
              <span>{language.t("context.parts.failed")}</span>
              <ButtonV2
                size="small"
                variant="neutral"
                onClick={(event: MouseEvent & { currentTarget: HTMLElement }) => {
                  // The button goes away while it is read again. The focus stays in the pop-up.
                  event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
                  props.onRetry()
                }}
              >
                {language.t("context.parts.retry")}
              </ButtonV2>
            </div>
          </div>
        </Match>
        <Match when={props.info?.state === "empty"}>
          <div class="vector-context-card-state">
            <Show
              when={props.unmeasured}
              fallback={
                <>
                  <p>{language.t("context.parts.empty")}</p>
                  <p class="vector-context-card-note">{language.t("context.parts.emptyNote")}</p>
                </>
              }
            >
              <Used />
              <p>{language.t("context.parts.noBreakdown")}</p>
              <p class="vector-context-card-note">{language.t("context.parts.noBreakdownNote")}</p>
            </Show>
          </div>
        </Match>
        <Match when={measured()}>{(info) => <Measured {...props} info={info()} />}</Match>
      </Switch>
      <Show when={!measured() && props.onDetails}>
        <div class="vector-context-card-line" data-end="">
          <Details onDetails={() => props.onDetails?.()} />
        </div>
      </Show>
      <Show when={props.plan}>{(plan) => <p class="vector-context-card-note">{plan()}</p>}</Show>
    </div>
  )
}

function Details(props: { onDetails: () => void }) {
  const language = useLanguage()
  return (
    <ButtonV2 size="small" variant="ghost-muted" class="vector-context-card-details" onClick={() => props.onDetails()}>
      {language.t("context.parts.details")}
    </ButtonV2>
  )
}

function Measured(props: SessionContextCardProps & { info: SessionContext }) {
  const language = useLanguage()
  const reason = createUniqueId()
  const setting = createUniqueId()
  const format = createMemo(() => contextFormat(language.intl()))
  const rows = createMemo(() => contextRows(props.info))
  const row = (key: ContextKey) => rows().find((item) => item.key === key)
  const lists = createMemo(() => contextLists(rows()))
  const share = (tokens: number) => format().share(tokens, contextWhole(props.info))
  const shares = createMemo(() => sharesOnly(props.info))
  /** A size where there is room for one figure. A Codium session is never shown a number of tokens. */
  const size = (tokens: number) => (shares() ? share(tokens) : format().tokens(tokens))
  const label = (key: ContextKey) =>
    language.t(key === "prompts" && props.subagent ? "context.parts.instructions" : `context.parts.${key}`)
  const tools = (count: number) =>
    count === 1
      ? language.t("context.parts.tool")
      : language.t("context.parts.toolCount", { count: count.toLocaleString(language.intl()) })

  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(clock))
  const compacted = () => {
    const time = props.info.compact.last
    if (time === undefined) return undefined
    const ago = contextAgo(language.intl(), time, now())
    return ago ? language.t("context.parts.compactedAgo", { ago }) : language.t("context.parts.compactedNow")
  }

  const choices = createMemo(() => {
    const set = props.info.compact.limit
    return compactChoices(props.info).map((value) => {
      const name =
        value === undefined
          ? language.t("context.parts.limitDefault")
          : value === 0
            ? language.t("context.parts.limitWhole")
            : language.t("context.parts.limitWithin", { tokens: format().tokens(value) })
      // The choice in use says where that is on this model.
      return {
        value,
        label:
          value === set && props.info.compact.at !== undefined
            ? language.t("context.parts.limitAt", { choice: name, tokens: format().tokens(props.info.compact.at) })
            : name,
      }
    })
  })
  const offered = () => (choices().length > 0 ? props.limit : undefined)
  // It is on, but the engine could not say where it runs on this model, as when the model lists no window: then nothing
  // is claimed about it.
  const unplaced = () => props.info.compact.auto && props.info.compact.at === undefined && !offered()
  const busy = () => props.running || props.compacting || props.undone
  const compactReason = () => {
    if (props.compacting) return language.t("context.parts.compactNote")
    if (props.running) return language.t("context.parts.compactBusy")
    return language.t(props.undone ? "context.parts.compactUndone" : "context.parts.compactNote")
  }

  const Part = (item: { colour: string; name: string; tokens: number }) => (
    <li class="vector-context-card-row">
      <i class="vector-context-card-swatch" data-part={item.colour} aria-hidden="true" />
      <span class="vector-context-card-name">{item.name}</span>
      <Show when={!shares()}>
        <span class="vector-context-card-tokens">{format().tokens(item.tokens)}</span>
      </Show>
      <span class="vector-context-card-share">{share(item.tokens)}</span>
    </li>
  )

  return (
    <>
      <div class="vector-context-card-line vector-context-card-total">
        <span class="vector-context-card-used">
          {props.info.window !== undefined
            ? language.t("context.parts.percentUsed", {
                percent: format().percent(contextUsage(props.info.tokens, props.info.window) ?? 0),
              })
            : shares()
              ? undefined
              : language.t("context.parts.tokensUsed", { tokens: format().tokens(props.info.tokens) })}
        </span>
        <Show when={!shares() && props.info.window}>
          {(window) => (
            <span class="vector-context-card-quiet">
              {language.t("context.parts.ofWindow", {
                tokens: format().tokens(props.info.tokens),
                window: format().tokens(window()),
              })}
            </span>
          )}
        </Show>
      </div>

      <div
        class="vector-context-card-bar"
        role="img"
        aria-label={language.t("context.parts.bar", {
          parts: rows()
            .map((item) => `${label(item.key)} ${share(item.tokens)}`)
            .join(", "),
        })}
      >
        <For each={contextBar(rows())}>
          {(segment) => <span data-part={segment.colour} style={{ "flex-grow": segment.tokens }} />}
        </For>
        <Show when={props.info.compact.reserved > 0}>
          <span data-part="reserved" style={{ "flex-grow": props.info.compact.reserved }} />
        </Show>
        <Show when={(props.info.free ?? 0) > 0}>
          <span data-part="free" style={{ "flex-grow": props.info.free }} />
        </Show>
      </div>

      <Show when={!unplaced()}>
        <div class="vector-context-card-line vector-context-card-limit">
          <Switch>
            <Match when={!props.info.compact.auto}>
              <span>{language.t("context.parts.auto")}</span>
              <span>{language.t("context.parts.autoOff")}</span>
            </Match>
            <Match when={offered()}>
              {(limit) => (
                <>
                  <span id={setting}>{language.t("context.parts.limit")}</span>
                  <SelectV2
                    appearance="inline"
                    // Over the pop-up it is in, session-context-popup.css.
                    overlayZIndex={150}
                    aria-labelledby={setting}
                    options={choices()}
                    current={choices().find((choice) => choice.value === props.info.compact.limit)}
                    value={(option) => String(option.value ?? "default")}
                    label={(option) => option.label}
                    disabled={limit().blocked}
                    onSelect={(option) => {
                      if (option && option.value !== props.info.compact.limit) limit().onChange(option.value)
                    }}
                  />
                </>
              )}
            </Match>
            <Match when={true}>
              <span>{language.t("context.parts.limit")}</span>
              <span>{size(props.info.compact.at ?? 0)}</span>
            </Match>
          </Switch>
        </div>
      </Show>
      <Show when={props.info.window === undefined || (props.limit && props.info.compact.auto)}>
        <p class="vector-context-card-note">
          {props.info.window === undefined
            ? language.t("context.parts.noWindow")
            : language.t(props.limit?.blocked ? "context.parts.limitBusy" : "context.parts.limitNote")}
        </p>
      </Show>

      <div class="vector-context-card-scroll">
        <ul aria-label={language.t("context.parts.list")}>
          <For each={rows().map((item) => item.key)}>
            {(key) => (
              <Show when={row(key)}>
                {(item) => <Part colour={contextColour(key)} name={label(key)} tokens={item().tokens} />}
              </Show>
            )}
          </For>
          <Show when={props.info.compact.reserved > 0}>
            <Part colour="reserved" name={language.t("context.parts.reserved")} tokens={props.info.compact.reserved} />
          </Show>
          <Show when={props.info.free !== undefined}>
            <Part colour="free" name={language.t("context.parts.free")} tokens={props.info.free ?? 0} />
          </Show>
        </ul>
        <Show when={lists().length > 0}>
          <div class="vector-context-card-lists">
            <For each={lists().map((item) => item.key)}>
              {(key) => (
                <Show when={row(key)}>
                  {(item) => (
                    <Listed name={label(key)} count={(key === "mcp" ? item().tools : undefined) ?? item().items.length}>
                      {/* By name, so a server keeps its Undo when the numbers change. Two rules files may share one. */}
                      <For each={[...new Set(item().items.map((part) => part.name))]}>
                        {(name) => (
                          <Index each={item().items.filter((part) => part.name === name)}>
                            {(part) => (
                              <li class="vector-context-card-item">
                                <span class="vector-context-card-name">
                                  <bdi>{name}</bdi>
                                  <Show when={part().tools !== undefined}>
                                    <small>{tools(part().tools ?? 0)}</small>
                                  </Show>
                                </span>
                                <Show when={key === "mcp"}>
                                  <Toggle
                                    server={name}
                                    status={props.mcp[name]?.status}
                                    switching={props.switching}
                                    onSwitch={props.onSwitch}
                                  />
                                </Show>
                                <span class="vector-context-card-tokens">{size(part().tokens)}</span>
                              </li>
                            )}
                          </Index>
                        )}
                      </For>
                    </Listed>
                  )}
                </Show>
              )}
            </For>
          </div>
        </Show>
      </div>

      <div class="vector-context-card-line vector-context-card-footer">
        <span class="vector-context-card-quiet">
          <Show when={props.info.free !== undefined}>
            {props.info.compact.at === undefined
              ? language.t("context.parts.left", { size: size(props.info.free ?? 0) })
              : props.info.free === 0
                ? language.t("context.parts.due")
                : language.t("context.parts.until", { size: size(props.info.free ?? 0) })}
          </Show>
        </span>
        <TooltipV2 placement="top" value={compactReason()}>
          {/* It stays in the tab order while it waits, so the reason can be read from the keyboard too. */}
          <ButtonV2
            size="small"
            variant="neutral"
            aria-disabled={busy() ? "true" : undefined}
            aria-describedby={reason}
            onClick={() => {
              if (!busy()) props.onCompact()
            }}
          >
            {language.t(props.compacting ? "context.parts.compacting" : "context.parts.compact")}
          </ButtonV2>
        </TooltipV2>
        <span id={reason} class="sr-only">
          {compactReason()}
        </span>
      </div>
      <div class="vector-context-card-line vector-context-card-last">
        <p class="vector-context-card-note">
          <Show when={compacted()}>
            <span>{compacted()}</span>{" "}
          </Show>
          <span>
            {language.t(props.info.state === "estimated" ? "context.parts.estimated" : "context.parts.measured")}
          </span>
        </p>
        <Show when={props.onDetails}>
          <Details onDetails={() => props.onDetails?.()} />
        </Show>
      </div>
    </>
  )
}

/** A row that opens to the names it counts. */
function Listed(props: { name: string; count: number; children: JSX.Element }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const names = createUniqueId()
  return (
    <div>
      <button
        type="button"
        class="vector-context-card-row"
        aria-expanded={open()}
        aria-controls={names}
        onClick={() => setOpen(!open())}
      >
        <svg class="vector-context-card-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M6 4l4 4-4 4"
            stroke="currentColor"
            stroke-width="1.25"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span class="vector-context-card-name">{props.name}</span>
        <span class="vector-context-card-tokens">{props.count.toLocaleString(language.intl())}</span>
      </button>
      <ul id={names} aria-label={props.name} hidden={!open()}>
        {props.children}
      </ul>
    </div>
  )
}

/** Turns an MCP server off for the next message, and back on. */
function Toggle(props: {
  server: string
  status: McpStatus["status"] | undefined
  switching: string | undefined
  onSwitch: (server: string) => void
}) {
  const language = useLanguage()
  // Turned off here, so the way back on is an undo.
  const [undoable, setUndoable] = createSignal(false)
  const off = () => props.status === "disabled"
  // Between the click and the server's new state: after it, the button already offers the way back.
  const busy = () => props.switching === props.server && off() !== undoable()
  const text = () => {
    if (busy()) return off() ? "turningOn" : "turningOff"
    if (!off()) return "turnOff"
    return undoable() ? "undo" : "turnOn"
  }
  return (
    <Show when={props.status === "connected" || off()}>
      <ButtonV2
        size="small"
        variant="ghost"
        class="vector-context-card-toggle"
        aria-disabled={props.switching !== undefined ? "true" : undefined}
        aria-busy={busy() ? "true" : undefined}
        aria-label={language.t(`context.parts.${text()}Server`, { server: props.server })}
        onClick={() => {
          if (props.switching !== undefined) return
          setUndoable(!off())
          props.onSwitch(props.server)
        }}
      >
        {language.t(`context.parts.${text()}`)}
      </ButtonV2>
    </Show>
  )
}
