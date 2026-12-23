// A stdio MCP server for the mcp-plugins specs: newline-delimited JSON-RPC on stdin and stdout, answered by
// mcp-protocol.ts. It records its start, every method it gets and its exit as JSON lines in the --log file, so a spec
// can tell how often the engine started it, what it called and what environment the server got.
//
//   bun mcp-stdio.ts --log <file> [--label <name>] [--env-name <VAR>]...

import { appendFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { answer, type Rpc } from "./mcp-protocol"

const args = process.argv.slice(2)
const option = (name: string) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const log = option("--log")
const label = option("--label") ?? "echo"
const record = (entry: Record<string, unknown>) => {
  if (log) appendFileSync(log, JSON.stringify({ at: Date.now(), pid: process.pid, ...entry }) + "\n")
}

record({
  event: "start",
  argv: args,
  cwd: process.cwd(),
  env: Object.fromEntries(
    args.flatMap((value, index) => (args[index - 1] === "--env-name" ? [[value, process.env[value] ?? null]] : [])),
  ),
})

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return
  const message = JSON.parse(line) as Rpc
  record({ event: "message", method: message.method, params: message.params })
  const reply = answer(message, label)
  if (reply) process.stdout.write(JSON.stringify(reply) + "\n")
})

process.stdin.on("end", () => {
  record({ event: "exit" })
  process.exit(0)
})
