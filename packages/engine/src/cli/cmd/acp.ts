import path from "node:path"
import { Effect } from "effect"
import { CliError, effectCmd } from "../effect-cmd"
import { withNetworkOptions, resolveNetworkOptions } from "../network"
import { ACPProfile } from "@/acp/profile"

export const AcpCommand = effectCmd({
  command: "acp",
  describe: "start ACP (Agent Client Protocol) server",
  builder: (yargs) => {
    return withNetworkOptions(yargs).option("cwd", {
      describe: "working directory",
      type: "string",
      default: process.cwd(),
    })
  },
  // The working directory the agent starts in: its instance, and the directory a request that names none (such as
  // session/list without a cwd) is read in. Sessions still run in the cwd the client sends for each one.
  directory: (args) => path.resolve(args.cwd),
  handler: Effect.fn("Cli.acp")(function* (args) {
    // A --cwd that names no directory is a mistyped flag, not an internal error.
    yield* Effect.try({
      try: () => process.chdir(path.resolve(args.cwd)),
      catch: () => new CliError({ message: `Failed to change directory to ${args.cwd}` }),
    })
    const { AgentSideConnection, ndJsonStream } = yield* Effect.promise(() => import("@agentclientprotocol/sdk"))
    const { ServerAuth } = yield* Effect.promise(() => import("@/server/auth"))
    const { createVectorClient } = yield* Effect.promise(() => import("@vectordevai/sdk/v2"))
    const { Server } = yield* Effect.promise(() => import("@/server/server"))
    const { ACP } = yield* Effect.promise(() => import("@/acp/agent"))
    ACPProfile.mark("cli.acp.handler")
    process.env.VECTOR_CLIENT = "acp"
    const opts = yield* resolveNetworkOptions(args)
    const server = yield* Effect.promise(() => ACPProfile.measure("cli.acp.server.listen", () => Server.listen(opts)))

    const sdk = createVectorClient({
      baseUrl: `http://${server.hostname}:${server.port}`,
      headers: ServerAuth.headers(),
    })

    const input = new WritableStream<Uint8Array>({
      write(chunk) {
        return new Promise<void>((resolve, reject) => {
          process.stdout.write(chunk, (err) => {
            if (err) {
              reject(err)
            } else {
              resolve()
            }
          })
        })
      },
    })
    const output = new ReadableStream<Uint8Array>({
      start(controller) {
        process.stdin.on("data", (chunk: Buffer) => {
          controller.enqueue(new Uint8Array(chunk))
        })
        process.stdin.on("end", () => controller.close())
        process.stdin.on("error", (err) => controller.error(err))
      },
    })

    const stream = ndJsonStream(input, output)
    const agent = ACP.init({ sdk })

    new AgentSideConnection((conn) => {
      ACPProfile.mark("cli.acp.connection.create")
      return agent.create(conn)
    }, stream)

    yield* Effect.logInfo("setup connection")
    process.stdin.resume()
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          process.stdin.on("end", () => resolve())
          process.stdin.on("error", reject)
        }),
    )
  }),
})
