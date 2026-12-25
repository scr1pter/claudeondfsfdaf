type Settings = {
  readonly mcp?: Readonly<Record<string, { readonly type?: string; readonly enabled?: boolean } | undefined>>
  readonly plugin?: readonly unknown[]
}

/**
 * What the person set up that an agent in its own workspace goes without: the engine it runs on connects to no MCP
 * server and runs no plugin made for normal sessions. The launcher says so, since such a plugin may be there to refuse
 * something. `settings` are the ones of all folders, then the opened folder's.
 */
export function unusedByAgents(...settings: readonly (Settings | undefined)[]) {
  const servers = Object.assign({}, ...settings.map((item) => item?.mcp)) as NonNullable<Settings["mcp"]>
  return {
    servers: Object.entries(servers).flatMap(([name, server]) =>
      server?.type && server.enabled !== false ? [name] : [],
    ),
    plugins: settings.some((item) => Boolean(item?.plugin?.length)),
  }
}

/** So many names stand in the launcher's line; the rest are counted, so the line stays beside the launch button. */
export const NAMED = 3
