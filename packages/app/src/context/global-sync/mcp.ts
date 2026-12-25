import type { Event, McpLocalConfig, McpRemoteConfig, McpStatus, VectorClient } from "@vectordevai/sdk/v2/client"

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

/**
 * Sign-in for a server on an engine that runs on this computer: the engine opens the sign-in page itself, and answers
 * once the browser came back to it. One that cannot open a browser reports the link instead, for `show` to offer while
 * the engine still waits.
 */
export async function authenticateMcp(input: {
  mcp: { auth: Pick<VectorClient["mcp"]["auth"], "authenticate"> }
  name: string
  listen: (heard: (event: Event) => void) => () => void
  show: (url: string) => void
}) {
  const unsubscribe = input.listen((event) => {
    if (event.type !== "mcp.browser.open.failed" || event.properties.mcpName !== input.name) return
    input.show(event.properties.url)
  })
  await input.mcp.auth.authenticate({ name: input.name }).finally(unsubscribe)
}

/**
 * Sign-in for a server on an engine that runs on another computer. The engine would open the sign-in page on its own
 * computer and wait for the browser to come back to that computer's loopback address, so instead this computer opens
 * the page, and the person pastes back the address the browser could not load, which carries the code (`ask`).
 * Nothing is sent when they cancel.
 */
export async function signInMcp(input: {
  mcp: Pick<VectorClient["mcp"], "auth" | "connect">
  name: string
  open: (url: string) => void
  ask: (url: string, state: string) => Promise<string | undefined>
  refresh: () => Promise<void>
}) {
  const started = (await input.mcp.auth.start({ name: input.name })).data
  if (!started?.authorizationUrl) {
    // The server already accepts the sign-in this engine saved. The engine closed the client that found that out, so
    // the server starts only here.
    await input.mcp.connect({ name: input.name })
    await input.refresh()
    return
  }
  input.open(started.authorizationUrl)
  const code = await input.ask(started.authorizationUrl, started.oauthState)
  if (code === undefined) return
  const status = (await input.mcp.auth.callback({ name: input.name, code })).data
  await input.refresh()
  if (status?.status === "failed") throw new Error(status.error)
}

/**
 * The authorization code in the address a sign-in sent the browser to, or why there is none: not an address, the
 * server reported an error (the person declined), no code, or the state of a different sign-in.
 */
export function redirectCode(pasted: string, state: string) {
  const text = pasted.trim()
  if (!URL.canParse(text)) return { problem: "invalid" } as const
  const params = new URL(text).searchParams
  if (params.has("error")) return { problem: "declined" } as const
  const code = params.get("code")
  if (!code) return { problem: "missing" } as const
  if (params.get("state") !== state) return { problem: "state" } as const
  return { code }
}
