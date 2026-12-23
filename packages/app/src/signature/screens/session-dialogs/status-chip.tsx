// The header's status chip and its popover (SessionTools board, overlay=status): what this session is doing, and one
// click away the servers, MCP servers, language servers and plugins behind it. Data and switches are today's status
// popover's (components/status-popover-body.tsx).
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { useMutation } from "@tanstack/solid-query"
import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js"
import { listServersByHealth, useDefaultServerKey } from "@/components/status-servers"
import { useSessionHeaderState } from "@/components/session/use-session-header-state"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useMcpToggle } from "@/context/mcp"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { ServerConnection, useServer } from "@/context/server"
import { useSync } from "@/context/sync"
import { openDoor } from "@/signature/frame/doors"
import { showToast } from "@/utils/toast"
import { useHostName } from "../../composer/where-chips"
import { LiveOrbit } from "../../header/live-popover"

type Tab = "servers" | "mcp" | "lsp" | "plugins"

export function StatusChip() {
  const language = useLanguage()
  const state = useSessionHeaderState()
  const [open, setOpen] = createSignal(false)
  return (
    <VxsPopover open={open()} onOpenChange={setOpen} placement="bottom-start" gutter={7}>
      <VxsPopoverTrigger
        data-component="vxs-header-control"
        data-vxs-part="header-status"
        data-status={state.activity().status}
        aria-label={language.t("vxs.dialogs.status.chip", { status: state.activity().label })}
        title={language.t("status.popover.ariaLabel")}
      >
        <Show
          when={state.activity().status === "ready"}
          fallback={
            <span data-vxs-part="header-status-orbit" aria-hidden="true">
              <LiveOrbit size={10} spin />
            </span>
          }
        >
          <span data-vxs-part="header-status-dot" aria-hidden="true" />
        </Show>
        <span role="status">{state.activity().label}</span>
      </VxsPopoverTrigger>
      <VxsPopoverContent
        width={300}
        aria-label={language.t("status.popover.ariaLabel")}
        data-vxs-header-surface
        data-vxs-status-popover
      >
        <StatusBody onDone={() => setOpen(false)} />
      </VxsPopoverContent>
    </VxsPopover>
  )
}

function StatusBody(props: { onDone: () => void }) {
  const language = useLanguage()
  const sync = useSync()
  const id = createUniqueId()
  const [tab, setTab] = createSignal<Tab>("mcp")
  const plugins = createMemo(() =>
    (sync().data.config.plugin ?? []).map((item) => (typeof item === "string" ? item : item[0])),
  )
  // The board draws three tabs. Plugins, which it does not draw, come fourth for a project that has any.
  const tabs = (): Tab[] => ["servers", "mcp", "lsp", ...(plugins().length ? (["plugins"] as const) : [])]
  const step = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const list = tabs()
    const at = list.indexOf(tab())
    const next = {
      ArrowRight: list[(at + 1) % list.length],
      ArrowLeft: list[(at + list.length - 1) % list.length],
      Home: list[0],
      End: list.at(-1),
    }[event.key]
    if (!next) return
    event.preventDefault()
    setTab(next)
    event.currentTarget.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }
  return (
    <>
      <div role="tablist" aria-label={language.t("status.popover.ariaLabel")} data-part="tabs" onKeyDown={step}>
        <For each={tabs()}>
          {(item) => (
            <button
              type="button"
              role="tab"
              id={`${id}-${item}`}
              data-component="vxs-dialog-tab"
              aria-selected={tab() === item}
              aria-controls={`${id}-panel`}
              tabIndex={tab() === item ? 0 : -1}
              onClick={() => setTab(item)}
            >
              {language.t(`status.popover.tab.${item}` as const)}
            </button>
          )}
        </For>
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab()}`} data-part="panel">
        <Switch>
          <Match when={tab() === "servers"}>
            <Servers onDone={props.onDone} />
          </Match>
          <Match when={tab() === "mcp"}>
            <Mcp />
          </Match>
          <Match when={tab() === "lsp"}>
            <For each={sync().data.lsp ?? []}>
              {(item) => (
                <div data-part="row" data-size="lsp">
                  <span data-part="dot" data-tone={item.status === "connected" ? "ready" : "failed"} aria-hidden="true" />
                  <span data-part="row-name">{item.name || item.id}</span>
                  <span data-part="row-word">
                    {language.t(
                      item.status === "connected" ? "vxs.dialogs.status.connected" : "vxs.dialogs.status.lspError",
                    )}
                  </span>
                </div>
              )}
            </For>
            <div data-part="foot">{language.t("dialog.lsp.empty")}</div>
          </Match>
          <Match when={tab() === "plugins"}>
            <For each={plugins()}>
              {(plugin) => (
                <div data-part="row" data-size="lsp">
                  <span data-part="dot" data-tone="ready" aria-hidden="true" />
                  <span data-part="row-name" title={plugin}>
                    {plugin}
                  </span>
                </div>
              )}
            </For>
            <div data-part="foot">{language.t("dialog.plugins.empty")}</div>
          </Match>
        </Switch>
      </div>
    </>
  )
}

const MCP = {
  connected: { word: "vxs.dialogs.status.connected", tone: "ready" },
  needs_auth: { word: "vxs.dialogs.status.needsAuth", tone: "needs" },
  needs_client_registration: { word: "vxs.dialogs.status.needsRegistration", tone: "needs" },
  failed: { word: "vxs.dialogs.status.failed", tone: "failed" },
  disabled: { word: "vxs.dialogs.status.disabled", tone: "off" },
} as const

function Mcp() {
  const language = useLanguage()
  const sync = useSync()
  const sdk = useSDK()
  const toggle = useMcpToggle()
  // A server that waits for its sign-in is on: its words start today's sign-in, and its switch turns it off.
  const off = useMutation(() => ({
    mutationFn: async (name: string) => {
      await sdk().client.mcp.disconnect({ name })
      await sync().mcp.refresh()
    },
    onError: (error) =>
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))
  const busy = () => toggle.isPending || off.isPending
  // In the configuration's own order. Name and status are read apart, so a status that changes keeps its row, and the
  // focus on its switch.
  const names = createMemo(() => Object.keys(sync().data.mcp ?? {}))
  return (
    <For
      each={names()}
      fallback={<div data-part="foot">{language.t("dialog.mcp.empty")}</div>}
    >
      {(name) => {
        const status = () => sync().data.mcp?.[name]
        const look = () => MCP[status()?.status ?? "disabled"]
        const error = () => {
          const current = status()
          return current && "error" in current ? current.error : undefined
        }
        return (
          <div data-part="row" data-size="mcp">
            <div data-part="row-text">
              <div data-part="row-name">{name}</div>
              <div data-part="row-state" title={error()}>
                <span data-part="dot" data-tone={look().tone} aria-hidden="true" />
                <Show when={status()?.status === "needs_auth"} fallback={language.t(look().word)}>
                  <button
                    type="button"
                    data-component="vxs-dialog-link"
                    title={language.t("mcp.auth.clickToAuthenticate")}
                    disabled={busy()}
                    onClick={() => toggle.mutate(name)}
                  >
                    {language.t(look().word)}
                  </button>
                </Show>
              </div>
            </div>
            <VxsSwitch
              ariaLabel={language.t("vxs.dialogs.status.use", { name })}
              checked={status()?.status === "connected" || status()?.status === "needs_auth"}
              disabled={(toggle.isPending && toggle.variables === name) || (off.isPending && off.variables === name)}
              onChange={() => {
                if (busy()) return
                if (status()?.status === "needs_auth") return off.mutate(name)
                toggle.mutate(name)
              }}
            />
          </div>
        )
      }}
    </For>
  )
}

function Servers(props: { onDone: () => void }) {
  const language = useLanguage()
  const global = useGlobal()
  const server = useServer()
  const platform = usePlatform()
  const dialog = useDialog()
  const hostName = useHostName()
  const fallback = useDefaultServerKey(platform.getDefaultServer)
  const servers = createMemo(() => listServersByHealth(global.servers.list(), server.key, global.servers.health))
  const healthy = (conn: ServerConnection.Any) => global.servers.health[ServerConnection.key(conn)]?.healthy
  const manage = () => {
    props.onDone()
    openDoor("settings", { rest: "servers" }, () => {
      void import("@/components/dialog-select-server").then((x) =>
        dialog.show(() => <x.DialogSelectServer />, fallback.refresh),
      )
    })
  }
  return (
    <>
      <For each={servers()}>
        {(conn) => (
          <div data-part="row" data-size="server">
            <span data-part="dot" data-tone={healthy(conn) ? "ready" : "off"} aria-hidden="true" />
            <span data-part="row-name" title={hostName(conn).label}>
              {hostName(conn).label}
            </span>
            <Show when={ServerConnection.key(conn) === fallback.key()}>
              <span data-part="row-tag">{language.t("common.default")}</span>
            </Show>
            <span data-part="row-word">
              {language.t(
                healthy(conn) === undefined
                  ? "vxs.dialogs.status.checking"
                  : healthy(conn)
                    ? "vxs.dialogs.status.ready"
                    : "vxs.dialogs.status.offline",
              )}
            </span>
          </div>
        )}
      </For>
      <VxsButton kind="ghost" size={24} data-part="manage" onClick={manage}>
        {language.t("status.popover.action.manageServers")}
      </VxsButton>
    </>
  )
}
