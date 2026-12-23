import { Billing } from "@vectordevai/schema/billing"
import type { McpStatus, SessionContext } from "@vectordevai/sdk/v2/client"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { SelectV2 } from "@vectordevai/ui/v2/select-v2"
import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import {
  compactChoices,
  contextFormat,
  contextRows,
  contextUsage,
  contextWhole,
  largeServers,
  SENT,
  type ContextKey,
  type ContextRow,
} from "./session-context-model"
import "./session-context-panel.css"

export type SessionContextPanelProps = {
  /** The engine's measurement, or undefined while it is read. */
  info: SessionContext | undefined
  supported: boolean
  failed: boolean
  /** The session has requests, but none that Vector measured. */
  unmeasured: boolean
  onRetry: () => void
  model: string | undefined
  /** A subagent's session: what it was told came from another agent, not from you. */
  subagent: boolean
  running: boolean
  compacting: boolean
  onCompact: () => void
  mcp: Record<string, McpStatus | undefined>
  /** The server whose switch is being changed. */
  switching: string | undefined
  onSwitch: (server: string) => void
  /** Where auto-compact runs; left out where the choice cannot be offered. */
  limit?: { blocked: boolean; saving: boolean; onChange: (limit: number | undefined) => void }
}

/** What the session's context is made of, and what can be done about it. */
export function SessionContextPanel(props: SessionContextPanelProps) {
  const language = useLanguage()
  const heading = createUniqueId()
  const measured = createMemo(() => (props.info && props.info.state !== "empty" ? props.info : undefined))

  return (
    <section class="vector-context-panel" aria-labelledby={heading}>
      <h3 id={heading} class="vector-context-panel-title">
        {language.t("context.parts.title")}
      </h3>
      <Switch
        fallback={
          <div class="vector-context-panel-loading" role="status" aria-label={language.t("context.parts.loading")}>
            <span />
            <span />
            <span />
          </div>
        }
      >
        <Match when={!props.supported}>
          <p class="vector-context-panel-note">{language.t("context.parts.unsupported")}</p>
        </Match>
        <Match when={props.failed}>
          <div class="vector-context-panel-failed" role="alert">
            <span>{language.t("context.parts.failed")}</span>
            <ButtonV2 size="small" variant="neutral" onClick={() => props.onRetry()}>
              {language.t("context.parts.retry")}
            </ButtonV2>
          </div>
        </Match>
        <Match when={props.info?.state === "empty"}>
          <p class="vector-context-panel-empty">
            {language.t(props.unmeasured ? "context.parts.noBreakdown" : "context.parts.empty")}
          </p>
          <p class="vector-context-panel-note">
            {language.t(props.unmeasured ? "context.parts.noBreakdownNote" : "context.parts.emptyNote")}
          </p>
        </Match>
        <Match when={measured()}>{(info) => <Measured {...props} info={info()} />}</Match>
      </Switch>
    </section>
  )
}

function Measured(props: SessionContextPanelProps & { info: SessionContext }) {
  const language = useLanguage()
  const format = createMemo(() => contextFormat(language.intl()))
  const rows = createMemo(() => contextRows(props.info))
  const whole = createMemo(() => contextWhole(props.info))
  const share = (tokens: number) => format().share(tokens, whole())
  const [lit, setLit] = createSignal<ContextKey>()
  // The servers turned off here, whose rows offer to undo it.
  const [undoable, setUndoable] = createSignal<readonly string[]>([])

  const label = (key: ContextKey) =>
    language.t(key === "prompts" && props.subagent ? "context.parts.instructions" : `context.parts.${key}`)
  const list = (sent: boolean) =>
    rows()
      .filter((row) => SENT.includes(row.key) === sent)
      .toSorted((a, b) => b.tokens - a.tokens)
  const parts = () => [...list(true), ...list(false)].map((row) => `${label(row.key)} ${share(row.tokens)}`).join(", ")
  const status = (server: string) => props.mcp[server]?.status
  const off = (server: string) => status(server) === "disabled"
  const flip = (server: string) => {
    setUndoable((current) =>
      off(server) ? current.filter((name) => name !== server) : [...current.filter((name) => name !== server), server],
    )
    props.onSwitch(server)
  }
  const time = () =>
    props.info.last &&
    new Intl.DateTimeFormat(language.intl(), { hour: "numeric", minute: "2-digit" }).format(props.info.last.time)
  const at = () => props.info.compact.at
  // The gauge's own percentage, so the two never differ by a rounding.
  const used = () => format().percent(contextUsage(props.info) ?? 0)

  const Toggle = (item: { server: string }) => (
    <Show when={status(item.server) === "connected" || off(item.server)}>
      <ButtonV2
        size="small"
        variant="ghost"
        class="vector-context-panel-toggle"
        disabled={props.switching !== undefined}
        aria-label={language.t(
          !off(item.server)
            ? "context.parts.turnOffServer"
            : undoable().includes(item.server)
              ? "context.parts.undoServer"
              : "context.parts.turnOnServer",
          { server: item.server },
        )}
        onClick={() => flip(item.server)}
      >
        {language.t(
          !off(item.server)
            ? "context.parts.turnOff"
            : undoable().includes(item.server)
              ? "context.parts.undo"
              : "context.parts.turnOn",
        )}
      </ButtonV2>
    </Show>
  )

  const Amount = (item: { tokens: number }) => (
    <>
      <Show when={!props.info.codium}>
        <span class="vector-context-panel-tokens">{format().short(item.tokens)}</span>
      </Show>
      <span class="vector-context-panel-share">{share(item.tokens)}</span>
    </>
  )

  const Row = (item: { row: ContextRow }) => {
    const [open, setOpen] = createSignal(false)
    const details = createUniqueId()
    const name = () => (
      <>
        <i class="vector-context-panel-swatch" data-part={item.row.key} aria-hidden="true" />
        <span class="vector-context-panel-name">
          {label(item.row.key)}
          <Show when={item.row.tools}>
            {(tools) => (
              <small>
                {tools() === 1
                  ? language.t("context.parts.tool")
                  : language.t("context.parts.toolCount", { count: format().tokens(tools()) })}
              </small>
            )}
          </Show>
        </span>
      </>
    )
    return (
      <li onPointerEnter={() => setLit(item.row.key)} onPointerLeave={() => setLit(undefined)}>
        <Show
          when={item.row.items.length > 0}
          fallback={
            <div class="vector-context-panel-row">
              {name()}
              <Amount tokens={item.row.tokens} />
            </div>
          }
        >
          <button
            type="button"
            class="vector-context-panel-row"
            aria-expanded={open()}
            aria-controls={details}
            onFocus={() => setLit(item.row.key)}
            onBlur={() => setLit(undefined)}
            onClick={() => setOpen(!open())}
          >
            {name()}
            <svg class="vector-context-panel-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M6 4l4 4-4 4"
                stroke="currentColor"
                stroke-width="1.25"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <Amount tokens={item.row.tokens} />
          </button>
          <ul id={details} class="vector-context-panel-items" hidden={!open()} aria-label={label(item.row.key)}>
            <For each={item.row.items}>
              {(part) => (
                <li class="vector-context-panel-item">
                  <span class="vector-context-panel-name">
                    {part.name}
                    <Show when={part.tools !== undefined}>
                      <small>
                        {part.tools === 1
                          ? language.t("context.parts.tool")
                          : language.t("context.parts.toolCount", { count: format().tokens(part.tools!) })}
                      </small>
                    </Show>
                  </span>
                  <Show when={item.row.key === "mcp"}>
                    <Toggle server={part.name} />
                  </Show>
                  <Amount tokens={part.tokens} />
                </li>
              )}
            </For>
          </ul>
        </Show>
      </li>
    )
  }

  return (
    <>
      <div class="vector-context-panel-total">
        <Show
          when={props.info.window !== undefined}
          fallback={
            <strong>
              {props.info.codium
                ? Billing.LABEL
                : language.t("context.parts.used", { tokens: format().tokens(props.info.tokens) })}
            </strong>
          }
        >
          <strong>{used()}</strong>
          <span>
            {props.info.codium
              ? language.t("context.parts.usedOfWindow")
              : language.t("context.parts.usedOf", {
                  tokens: format().tokens(props.info.tokens),
                  window: format().tokens(props.info.window!),
                })}
          </span>
        </Show>
      </div>

      <div
        class="vector-context-panel-bar"
        data-lit={lit()}
        role="img"
        aria-label={
          props.info.window === undefined
            ? language.t("context.parts.barUsed", { parts: parts() })
            : language.t("context.parts.bar", { percent: used(), parts: parts() })
        }
      >
        <For each={rows()}>
          {(row) => (
            <span
              data-part={row.key}
              data-dim={lit() !== undefined && lit() !== row.key ? "" : undefined}
              style={{ "flex-grow": row.tokens }}
              title={`${label(row.key)} ${share(row.tokens)}`}
              onPointerEnter={() => setLit(row.key)}
              onPointerLeave={() => setLit(undefined)}
            />
          )}
        </For>
        <Show when={(props.info.free ?? 0) > 0}>
          <span
            data-part="free"
            style={{ "flex-grow": props.info.free }}
            title={`${language.t("context.parts.free")} ${share(props.info.free ?? 0)}`}
          />
        </Show>
        <Show when={props.info.compact.reserved > 0}>
          <span
            data-part="reserved"
            style={{ "flex-grow": props.info.compact.reserved }}
            title={`${language.t("context.parts.reserved")} ${share(props.info.compact.reserved)}`}
          />
        </Show>
      </div>

      <p class="vector-context-panel-note">
        <Show when={time()}>
          {(value) => (
            <>
              {language.t("context.parts.last", {
                time: value(),
                model: props.model ?? props.info.last?.modelID ?? "",
              })}
              .{" "}
            </>
          )}
        </Show>
        {language.t(props.info.state === "estimated" ? "context.parts.estimated" : "context.parts.measured")}
        <Show when={props.info.window === undefined}> {language.t("context.parts.noWindow")}</Show>
      </p>

      <For each={largeServers(props.info)}>
        {(server) => (
          <div class="vector-context-panel-callout" role="status">
            <span>
              {off(server.name)
                ? language.t("context.parts.off", { server: server.name })
                : props.info.codium
                  ? language.t(
                      props.info.window === undefined ? "context.parts.largeShareUsed" : "context.parts.largeShare",
                      { server: server.name, percent: share(server.tokens) },
                    )
                  : language.t("context.parts.large", {
                      server: server.name,
                      tokens: format().short(server.tokens),
                    })}
            </span>
            <Toggle server={server.name} />
          </div>
        )}
      </For>

      <For each={[true, false]}>
        {(sent) => (
          <Show when={list(sent).length > 0}>
            <h4 class="vector-context-panel-subtitle">
              {language.t(sent ? "context.parts.sent" : "context.parts.spoken")}
            </h4>
            <ul class="vector-context-panel-list">
              <For each={list(sent).map((row) => row.key)}>
                {(key) => <Show when={rows().find((row) => row.key === key)}>{(row) => <Row row={row()} />}</Show>}
              </For>
            </ul>
          </Show>
        )}
      </For>

      <Show when={props.info.window !== undefined}>
        <h4 class="vector-context-panel-subtitle">{language.t("context.parts.room")}</h4>
        <ul class="vector-context-panel-list" data-muted="">
          <li class="vector-context-panel-row">
            <i class="vector-context-panel-swatch" data-part="free" aria-hidden="true" />
            <span class="vector-context-panel-name">{language.t("context.parts.free")}</span>
            <Amount tokens={props.info.free ?? 0} />
          </li>
          <Show when={props.info.compact.reserved > 0}>
            <li class="vector-context-panel-row">
              <i class="vector-context-panel-swatch" data-part="reserved" aria-hidden="true" />
              <span class="vector-context-panel-name">{language.t("context.parts.reserved")}</span>
              <Amount tokens={props.info.compact.reserved} />
            </li>
          </Show>
        </ul>
      </Show>

      <div class="vector-context-panel-actions">
        <div>
          <ButtonV2
            size="normal"
            variant="neutral"
            disabled={props.running || props.compacting}
            onClick={() => props.onCompact()}
          >
            {language.t(props.compacting ? "context.parts.compacting" : "context.parts.compact")}
          </ButtonV2>
          <span class="vector-context-panel-note">
            {language.t(props.running && !props.compacting ? "context.parts.compactBusy" : "context.parts.compactNote")}
          </span>
        </div>
        {/* On, but the engine could not say where: nothing is claimed about it. */}
        <Show when={props.info.window !== undefined && (at() !== undefined || !props.info.compact.auto)}>
          <p class="vector-context-panel-note">
            <Show when={at() !== undefined} fallback={language.t("context.parts.autoOff")}>
              {props.info.codium
                ? language.t("context.parts.autoAtShare", { percent: share(at() ?? 0) })
                : language.t("context.parts.autoAt", {
                    tokens: format().tokens(at() ?? 0),
                    percent: format().share(at() ?? 0, props.info.window ?? 0),
                  })}
            </Show>
          </p>
        </Show>
        <Show when={props.limit}>
          {(limit) => (
            <div class="vector-context-panel-limit">
              <span id="vector-context-limit">{language.t("context.parts.limit")}</span>
              <SelectV2
                appearance="inline"
                aria-labelledby="vector-context-limit"
                options={compactChoices(props.info).map((value) => ({
                  value,
                  label:
                    value === undefined
                      ? language.t("context.parts.limitDefault")
                      : value === 0
                        ? language.t("context.parts.limitWhole")
                        : language.t("context.parts.limitWithin", { tokens: format().short(value) }),
                }))}
                current={{
                  value: props.info.compact.limit,
                  label:
                    props.info.compact.limit === undefined
                      ? language.t("context.parts.limitDefault")
                      : props.info.compact.limit === 0
                        ? language.t("context.parts.limitWhole")
                        : language.t("context.parts.limitWithin", { tokens: format().short(props.info.compact.limit) }),
                }}
                value={(option) => String(option.value ?? "default")}
                label={(option) => option.label}
                disabled={limit().blocked || limit().saving}
                onSelect={(option) => {
                  if (option && option.value !== props.info.compact.limit) limit().onChange(option.value)
                }}
              />
              <span class="vector-context-panel-note">
                {language.t(limit().blocked ? "context.parts.limitBusy" : "context.parts.limitNote")}
              </span>
            </div>
          )}
        </Show>
      </div>
    </>
  )
}
