// The MCP servers of the current repository and the two forms that add one: the state behind today's MCP dialog and
// the Signature Connected tools screen. Needs an SDKProvider (or the session page) around it, like useSync.
import { createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import type { McpLocalConfig, McpRemoteConfig } from "@vectordevai/sdk/v2/client"
import { useMcpAdd, useMcpRemove, useMcpToggle } from "@/context/mcp"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"

export const MCP_STATUS_LABELS = {
  connected: "mcp.status.connected",
  failed: "mcp.status.failed",
  needs_auth: "mcp.status.needs_auth",
  needs_client_registration: "mcp.status.needs_client_registration",
  disabled: "mcp.status.disabled",
} as const

export function useMcpServers() {
  const sync = useSync()
  const add = useMcpAdd()
  const toggle = useMcpToggle()
  const remove = useMcpRemove()
  const [form, setForm] = createStore({
    localName: "",
    localCommand: "",
    remoteName: "",
    remoteUrl: "",
    remoteAuth: "",
  })

  const items = createMemo(() =>
    Object.entries(sync().data.mcp ?? {})
      .map(([name, status]) => ({ name, status: status.status }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  )
  const status = (name: string) => sync().data.mcp[name]
  const error = (name: string) => {
    const s = status(name)
    if (s?.status === "failed" || s?.status === "needs_client_registration") return s.error
  }

  const addServer = async (name: string, config: McpLocalConfig | McpRemoteConfig) => {
    try {
      const status = await add.mutateAsync({ name, config })
      await sync().mcp.refresh()
      // useMcpAdd shows why the server failed; keep what the user typed so they can correct it.
      return status?.status !== "failed"
    } catch {
      return false
    }
  }

  const localReady = () => Boolean(form.localName.trim() && form.localCommand.trim())
  const remoteReady = () => Boolean(form.remoteName.trim() && form.remoteUrl.trim())

  const addLocal = async (event: SubmitEvent) => {
    event.preventDefault()
    const command = splitCommandLine(form.localCommand.trim())
    if (!form.localName.trim() || command.length === 0 || add.isPending) return
    const sent = { localName: form.localName, localCommand: form.localCommand }
    const ok = await addServer(form.localName.trim(), {
      type: "local",
      command,
      enabled: true,
      timeout: 120_000,
    })
    // A first start can take a minute: what was typed meanwhile is the next server's.
    if (!ok || form.localName !== sent.localName || form.localCommand !== sent.localCommand) return
    setForm({ localName: "", localCommand: "" })
  }

  const addRemote = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!remoteReady() || add.isPending) return
    const auth = form.remoteAuth.trim()
    if (auth && !/^[A-Z_][A-Z0-9_]*$/i.test(auth)) {
      showToast({
        variant: "error",
        title: "Invalid environment variable",
        description:
          "Use a variable name such as GITHUB_TOKEN. Vector will never store the token in MCP configuration.",
      })
      return
    }
    const sent = { remoteName: form.remoteName, remoteUrl: form.remoteUrl, remoteAuth: form.remoteAuth }
    const ok = await addServer(form.remoteName.trim(), {
      type: "remote",
      url: form.remoteUrl.trim(),
      enabled: true,
      headers: auth ? { Authorization: `Bearer {env:${auth}}` } : undefined,
      timeout: 120_000,
    })
    if (!ok || form.remoteName !== sent.remoteName || form.remoteUrl !== sent.remoteUrl) return
    if (form.remoteAuth !== sent.remoteAuth) return
    setForm({ remoteName: "", remoteUrl: "", remoteAuth: "" })
  }

  return {
    items,
    connected: createMemo(() => items().filter((item) => item.status === "connected").length),
    status,
    error,
    form,
    setForm,
    localReady,
    remoteReady,
    addLocal,
    addRemote,
    add,
    toggle,
    remove,
  }
}

function splitCommandLine(value: string) {
  const parts: string[] = []
  let current = ""
  let quote: '"' | "'" | undefined

  for (let i = 0; i < value.length; i++) {
    const char = value[i]
    if ((char === `"` || char === "'") && !quote) {
      quote = char
      continue
    }
    if (char === quote) {
      quote = undefined
      continue
    }
    if (/\s/.test(char) && !quote) {
      if (current) {
        parts.push(current)
        current = ""
      }
      continue
    }
    current += char
  }

  if (current) parts.push(current)
  return parts
}
