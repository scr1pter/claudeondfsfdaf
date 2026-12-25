import { Effect } from "effect"
import { effectCmd } from "../effect-cmd"
import { withNetworkOptions, resolveNetworkOptions } from "../network"
import { Flag } from "@vectordevai/core/flag/flag"

export const ServeCommand = effectCmd({
  command: "serve",
  builder: (yargs) => withNetworkOptions(yargs),
  describe: "starts a headless vector server",
  // Server loads instances per-request via x-vector-directory header — no
  // need for an ambient project InstanceContext at startup.
  instance: false,
  handler: Effect.fn("Cli.serve")(function* (args) {
    const { Server } = yield* Effect.promise(() => import("../../server/server"))
    const opts = yield* resolveNetworkOptions(args)
    const server = yield* Effect.promise(() => Server.listen(opts))
    if (!Flag.VECTOR_SERVER_PASSWORD) {
      console.log("Warning: VECTOR_SERVER_PASSWORD is not set; server is unsecured.")
    }
    console.log(`vector server listening on http://${server.hostname}:${server.port}`)

    yield* Effect.never
  }),
})
