import type { McpLocalConfig, McpRemoteConfig, McpStatus, VectorClient } from "@vectordevai/sdk/v2/client"

export async function toggleMcp(input: {
  status: McpStatus["status"]
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  authenticate: () => Promise<void>
  refresh: () => Promise<void>
}) {
  await {
    connected: input.disconnect,
    needs_auth: input.authenticate,
    disabled: input.connect,
    failed: input.connect,
    needs_client_registration: input.connect,
  }[input.status]()
  await input.refresh()
}

export async function addMcp(input: {
  mcp: Pick<VectorClient["mcp"], "add" | "connect">
  name: string
  config: McpLocalConfig | McpRemoteConfig
  secrets?: Record<string, string>
  refresh: () => Promise<void>
  status: () => McpStatus | undefined
}) {
  // The engine answers with the server's status once it has tried to start it, or, for a refused add (a bad name, a
  // plain-HTTP URL, a raw credential header), with the reason and nothing stored. That answer is what to report: the
  // status query would read nothing for a refused server, or a running server's old status for a refused change.
  const added = (await input.mcp.add({ name: input.name, config: input.config, secrets: input.secrets })).data?.[
    input.name
  ]
  // The add starts an enabled server itself; connecting again would start it a second time, and ask a server that
  // needs sign-in to sign in twice. Only a server the add left disabled, or an engine that answered without its
  // status, still needs the connect, and then the status read back afterwards is the one to report.
  if (added && added.status !== "disabled") {
    await input.refresh()
    return added
  }
  await input.mcp.connect({ name: input.name }).catch(() => undefined)
  await input.refresh()
  return input.status()
}
