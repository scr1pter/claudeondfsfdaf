import { expect, test } from "bun:test"
import { unusedByAgents } from "./agent-settings"

test("an agent in its own workspace goes without the MCP servers and plugins that are on", () => {
  expect(unusedByAgents(undefined, {})).toEqual({ servers: [], plugins: false })
  expect(
    unusedByAgents(
      { mcp: { house: { type: "local" }, off: { type: "remote", enabled: false }, later: { type: "remote" } } },
      // A folder may switch off one of them, and an entry without a server starts nothing.
      { mcp: { later: { type: "remote", enabled: false }, gone: { enabled: true } }, plugin: ["guard"] },
    ),
  ).toEqual({ servers: ["house"], plugins: true })
})
