// The plugin catalog of the current repository, and connecting, authorizing, switching and removing one: the state
// behind today's Plugins dialog and the Signature Connected tools screen. Needs an SDKProvider (or the session page)
// around it, like useSync. A typed token lives only in `fields` until it is handed to the encrypted vault.
import { createMemo, createSignal } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useMcpAdd, useMcpRemove, useMcpToggle } from "@/context/mcp"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { desktopOwns } from "@/pages/layout-computer-notify"
import { Persist, persisted } from "@/utils/persist"
import { ServerScope } from "@/utils/server-scope"
import { showToast } from "@/utils/toast"
import { assertPluginInstallable, pluginCopy, visiblePlugins, type PluginDef } from "./catalog"
import { pluginAuthValues, securePluginConfig } from "./secure-config"

type RuntimeApi = {
  preparePluginCommand: (
    command: string[],
  ) => Promise<{ command: string[]; status?: { name: string; available: boolean; error?: string } }>
}

// Identity is a plain server-name match: a plugin is "installed" when an
// MCP server with its name exists. A user-created server with the same name
// is treated as the same integration on purpose. Cards that share a `server`
// back onto one MCP entry, so connecting one connects all of them.
export const pluginServerName = (plugin: Pick<PluginDef, "id" | "server">) => plugin.server ?? plugin.id

export function usePlugins() {
  const sync = useSync()
  const add = useMcpAdd()
  const toggle = useMcpToggle()
  const remove = useMcpRemove()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const language = useLanguage()

  const [openForm, setOpenForm] = createSignal<string>()
  const [fields, setFields] = createStore<Record<string, string>>({})
  // On the desktop this storage loads asynchronously; until it has, the notice stays hidden (pluginCopy).
  const [notice, setNotice, , noticeReady] = persisted(
    Persist.global("plugins.computer-use-notice"),
    createStore({ dismissed: false }),
  )

  // The server's effective company computer policy is the block its engine enforces (E11), so the catalog hides
  // exactly what that engine refuses to start. Hands copy shows only where the desktop serves Hands for this server.
  const list = createMemo(() => visiblePlugins(sync().data.config.computer))
  const hands = () => desktopOwns(platform.computer, serverSDK().scope)

  const entry = (plugin: PluginDef) => sync().data.mcp?.[pluginServerName(plugin)]
  const statusError = (plugin: PluginDef) => {
    const s = entry(plugin)
    if (s?.status === "failed" || s?.status === "needs_client_registration") return s.error
    return undefined
  }
  const installedCount = createMemo(
    () => new Set(list().flatMap((plugin) => (!plugin.soon && entry(plugin) ? [pluginServerName(plugin)] : []))).size,
  )
  const availableCount = createMemo(
    () => new Set(list().flatMap((plugin) => (plugin.soon ? [] : [pluginServerName(plugin)]))).size,
  )

  const startConnect = (plugin: PluginDef) => {
    if (plugin.auth.kind === "token") {
      setFields(reconcile({}))
      setOpenForm(openForm() === plugin.id ? undefined : plugin.id)
      return
    }
    void install(plugin, {})
  }

  // Several catalog plugins run through uvx, which most machines do not have.
  // Resolve the runner to an absolute path first — installing it when missing —
  // so connecting a plugin never fails with a bare "command not found" the user
  // has to go fix in a terminal. That path is this computer's, so an engine on
  // another computer or in WSL gets the bare name and finds its own runner.
  const withResolvedRuntime = async (config: ReturnType<NonNullable<PluginDef["build"]>>) => {
    if (config.type !== "local" || !Array.isArray(config.command) || !config.command.length) return config
    if (serverSDK().scope !== ServerScope.local) return config
    const runtime = (globalThis.window as unknown as { api?: { runtime?: RuntimeApi } } | undefined)?.api?.runtime
    if (!runtime) return config
    const prepared = await runtime.preparePluginCommand(config.command).catch(() => undefined)
    if (!prepared) return config
    if (prepared.status && !prepared.status.available) {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: prepared.status.error ?? `Vector could not prepare ${prepared.status.name}.`,
      })
      return undefined
    }
    return { ...config, command: prepared.command }
  }

  const install = async (plugin: PluginDef, values: Record<string, string>) => {
    if (!plugin.build || add.isPending) return
    try {
      const prepared = securePluginConfig(plugin, values)
      if (!prepared) return
      assertPluginInstallable(prepared.config)
      const config = await withResolvedRuntime(prepared.config)
      if (!config) return
      const status = await add.mutateAsync({
        name: pluginServerName(plugin),
        config,
        secrets: prepared.secrets,
      })
      await sync().mcp.refresh()
      // useMcpAdd shows why the plugin failed to connect; keep the form so a mistyped token can be corrected.
      if (status?.status === "failed") return
      // Only clear the form belonging to this plugin — an install started
      // from another card must not wipe a half-typed token elsewhere.
      if (openForm() === plugin.id) {
        setOpenForm(undefined)
        setFields(reconcile({}))
      }
    } catch {
      // useMcpAdd already surfaces the error toast; keep the form open.
    }
  }

  const submitToken = (plugin: PluginDef, event: SubmitEvent) => {
    event.preventDefault()
    const values = pluginAuthValues(plugin, fields)
    if (!values) return
    void install(plugin, values)
  }

  return {
    list,
    entry,
    statusError,
    installedCount,
    availableCount,
    openForm,
    fields,
    setFields,
    startConnect,
    /** Closes the token form and forgets what was typed in it. */
    closeForm: () => {
      setOpenForm(undefined)
      setFields(reconcile({}))
    },
    submitToken,
    formReady: (plugin: PluginDef) => Boolean(pluginAuthValues(plugin, fields)),
    installing: (plugin: PluginDef) => add.isPending && add.variables?.name === pluginServerName(plugin),
    switching: (plugin: PluginDef) => toggle.isPending && toggle.variables === pluginServerName(plugin),
    flip: (plugin: PluginDef) => {
      if (!toggle.isPending) toggle.mutate(pluginServerName(plugin))
    },
    copy: (plugin: PluginDef) =>
      pluginCopy(plugin, {
        installed: !!entry(plugin),
        hands: hands(),
        dismissed: noticeReady() ? notice.dismissed : undefined,
        t: language.t,
      }),
    dismissNotice: () => setNotice("dismissed", true),
    add,
    remove,
  }
}
