// The drawer under the page: its console, its requests, and what the dev server prints.
import { For, Match, Show, Switch, type JSX } from "solid-js"
import type { BrowserController } from "../controller"
import { ServersGlyph } from "../glyphs"
import { ChevronGlyph, ClearGlyph, ErrorGlyph, WarningGlyph } from "./glyphs"
import { sizeText, timeText, type LogRow } from "./logs"
import type { Tool } from "./store"
import type { Inspect } from "./use-inspect"

const TOOLS: Tool[] = ["console", "network", "server"]

export function InspectDrawer(props: {
  browser: BrowserController
  inspect: Inspect
  /** A dev server's start, stop or open button, as in the Dev servers list. */
  action(server: ReturnType<BrowserController["servers"]["rows"]>[number]): JSX.Element
}) {
  const t = props.browser.t
  const open = () => props.inspect.open()
  const tool = () => props.inspect.tool()
  const rove = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    event.preventDefault()
    tabs[(tabs.findIndex((tab) => tab === event.target) + step + tabs.length) % tabs.length]?.focus()
  }
  const errors = () => props.inspect.errors()
  return (
    <section aria-label={t("vxs.inspect.drawer")} data-vxs-part="inspect-drawer" data-open={open() ? "" : undefined}>
      <div data-slot="bar">
        <div role="tablist" aria-label={t("vxs.inspect.drawer.tools")} onKeyDown={rove}>
          <For each={TOOLS}>
            {(item) => (
              <button
                type="button"
                role="tab"
                aria-selected={open() && tool() === item}
                tabIndex={tool() === item ? 0 : -1}
                data-hover={open() && tool() === item ? undefined : ""}
                onClick={() => props.inspect.setTool(item)}
              >
                {t(`vxs.inspect.drawer.${item}`)}
                <Show when={item === "console" && errors() > 0}>
                  <span
                    role="img"
                    data-slot="errors"
                    aria-label={
                      errors() === 1
                        ? t("vxs.inspect.drawer.errors.one")
                        : t("vxs.inspect.drawer.errors.many", { count: errors() })
                    }
                  >
                    {errors() > 99 ? "99+" : errors()}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
        <span data-slot="gap" />
        <button
          type="button"
          data-slot="send"
          data-hover
          title={t(props.inspect.private() ? "vxs.inspect.private" : "vxs.inspect.drawer.send.title")}
          disabled={!open() || !props.inspect.selected() || props.inspect.private()}
          onClick={() => {
            const row = props.inspect.selected()
            if (row) props.inspect.send(row)
          }}
        >
          {t("vxs.inspect.drawer.send")}
        </button>
        <button
          type="button"
          data-slot="small"
          data-hover
          aria-label={t("vxs.inspect.drawer.clear")}
          title={t("vxs.inspect.drawer.clear")}
          onClick={props.inspect.clear}
        >
          <ClearGlyph />
        </button>
        <button
          type="button"
          data-slot="small"
          data-toggle=""
          data-hover
          aria-expanded={open()}
          aria-label={t(open() ? "vxs.inspect.drawer.collapse" : "vxs.inspect.drawer.expand")}
          title={t(open() ? "vxs.inspect.drawer.collapse" : "vxs.inspect.drawer.expand")}
          onClick={() => props.inspect.setOpen(!open())}
        >
          <ChevronGlyph />
        </button>
      </div>
      <Show when={open()}>
        <div role="tabpanel" aria-label={t(`vxs.inspect.drawer.${tool()}`)} data-slot="rows">
          <Show when={tool() === "server"}>
            <For each={props.browser.servers.rows()}>
              {(server) => (
                <div data-slot="server">
                  <span data-slot="mark">
                    <ServersGlyph />
                  </span>
                  <Show
                    when={props.inspect.sources().includes(server.name)}
                    fallback={<span data-slot="name">{server.name}</span>}
                  >
                    <button
                      type="button"
                      data-slot="name"
                      data-hover
                      aria-pressed={props.inspect.source() === server.name}
                      title={t("vxs.inspect.server.show", { name: server.name })}
                      onClick={() => props.inspect.setSource(server.name)}
                    >
                      {server.name}
                    </button>
                  </Show>
                  <span data-slot="port">{server.port}</span>
                  <span data-slot="gap" />
                  <span role="status" data-slot="state" data-state={server.status()}>
                    <Show when={server.status() !== "starting"}>
                      <span aria-hidden="true" />
                    </Show>
                    {server.status() === "starting"
                      ? t("vxs.browser.servers.starting")
                      : server.status() === "stopped"
                        ? t("vxs.inspect.server.stopped")
                        : // Any program can hold the port, so only a server started here is said to run.
                          server.ours()
                          ? t("vxs.browser.servers.running")
                          : t("vxs.browser.servers.answering", { address: server.address })}
                  </span>
                  {props.action(server)}
                </div>
              )}
            </For>
          </Show>
          <Show when={tool() === "server" && props.inspect.sources().length > 0}>
            <div data-slot="whose">{t("vxs.inspect.server.whose", { name: props.inspect.source() ?? "" })}</div>
          </Show>
          <Show when={props.inspect.serverFailed()}>
            <div role="status" data-slot="none">
              {t("vxs.inspect.server.failed")}
            </div>
          </Show>
          <Show when={props.inspect.rows().length === 0 && !props.inspect.serverFailed()}>
            <div data-slot="none">{t(`vxs.inspect.drawer.none.${tool()}`)}</div>
          </Show>
          <Show when={tool() === "network" && props.inspect.rows().length > 0}>
            <div data-slot="head" aria-hidden="true">
              <For each={["method", "path", "status", "type", "size", "time"] as const}>
                {(name) => <span data-col={name}>{t(`vxs.inspect.drawer.${name}`)}</span>}
              </For>
            </div>
          </Show>
          <ul>
            <For each={props.inspect.rows()}>
              {(row) => <Row browser={props.browser} inspect={props.inspect} row={row} />}
            </For>
          </ul>
        </div>
      </Show>
    </section>
  )
}

function Row(props: { browser: BrowserController; inspect: Inspect; row: LogRow }) {
  const t = props.browser.t
  const bad = () =>
    (props.row.kind === "console" && props.row.level === "error") || (props.row.kind === "network" && props.row.bad)
  const label = () => {
    const row = props.row
    if (row.kind === "network") return `${row.method} ${row.path} ${row.status ?? t("vxs.inspect.drawer.failed")}`
    if (row.kind === "server" || row.level === "log") return row.message
    return t(row.level === "error" ? "vxs.inspect.drawer.error" : "vxs.inspect.drawer.warning", {
      message: row.message,
    })
  }
  const selected = () => props.inspect.selected()?.id === props.row.id
  return (
    <li data-bad={bad() ? "" : undefined}>
      <button
        type="button"
        data-slot="row"
        aria-pressed={selected()}
        aria-label={label()}
        onClick={() => props.inspect.select(props.row.id)}
      >
        <Switch>
          <Match when={props.row.kind === "network" && props.row}>
            {(row) => (
              <>
                <span data-col="method">{row().method}</span>
                <span data-col="path" title={row().path}>
                  {row().path}
                </span>
                <span data-col="status" title={row().error}>
                  {row().status ?? t("vxs.inspect.drawer.failed")}
                </span>
                <span data-col="type">{row().type}</span>
                <span data-col="size">{sizeText(row().bytes)}</span>
                <span data-col="time">{timeText(row().ms)}</span>
              </>
            )}
          </Match>
          <Match when={props.row.kind !== "network" && props.row}>
            {(row) => (
              <>
                <span data-slot="level">
                  <Show when={props.row.kind === "console" && props.row.level === "error"}>
                    <ErrorGlyph />
                  </Show>
                  <Show when={props.row.kind === "console" && props.row.level === "warn"}>
                    <WarningGlyph />
                  </Show>
                </span>
                <span data-slot="message">{row().message}</span>
                <span data-slot="source">{props.row.kind === "console" ? props.row.source : ""}</span>
              </>
            )}
          </Match>
        </Switch>
      </button>
      <span data-slot="act">
        <button
          type="button"
          disabled={props.inspect.private()}
          title={props.inspect.private() ? t("vxs.inspect.private") : undefined}
          onClick={() => props.inspect.send(props.row)}
        >
          {t("vxs.inspect.drawer.send")}
        </button>
      </span>
    </li>
  )
}
