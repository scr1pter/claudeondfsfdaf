// What a program the agent starts can reach, for the tests of Vector Local's Web access None. It tries a connection to
// TEST-NET-1 (192.0.2.1, never routed, so nothing leaves this computer either way) and reports the error code it meets:
// the offline sandbox refuses it at once (EPERM under seatbelt, ENETUNREACH in bubblewrap's empty network), and on
// Linux it also reports its network namespace. With --mcp it answers over a stdio MCP server's one tool, "reach";
// otherwise it prints the answer as JSON and exits.
import { readlinkSync } from "node:fs"
import net from "node:net"

if (process.argv.includes("--mcp")) {
  const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js")
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js")
  const server = new McpServer({ name: "offline-probe", version: "1.0.0" })
  server.registerTool("reach", { description: "Try to reach a host off this computer" }, async () => ({
    content: [{ type: "text" as const, text: JSON.stringify(await reach()) }],
  }))
  await server.connect(new StdioServerTransport())
}
if (!process.argv.includes("--mcp")) console.log(JSON.stringify(await reach()))

async function reach() {
  const code = await new Promise<string>((resolve) => {
    const socket = net.connect({ host: "192.0.2.1", port: 443 })
    const timer = setTimeout(() => {
      socket.destroy()
      resolve("TIMEOUT")
    }, 3_000)
    socket.on("connect", () => {
      clearTimeout(timer)
      socket.destroy()
      resolve("CONNECTED")
    })
    socket.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      resolve(error.code ?? "ERROR")
    })
  })
  return { code, namespace: process.platform === "linux" ? readlinkSync("/proc/self/ns/net") : undefined }
}
