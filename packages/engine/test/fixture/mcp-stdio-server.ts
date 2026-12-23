import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"

// A local MCP server on stdio with one tool, for tests that start a real one. It reaches nothing beyond its pipes.
const server = new McpServer({ name: "fixture-notes", version: "1.0.0" })
server.registerTool("note", { description: "Returns a fixed note." }, async () => ({
  content: [{ type: "text", text: "A note from this computer." }],
}))
await server.connect(new StdioServerTransport())
