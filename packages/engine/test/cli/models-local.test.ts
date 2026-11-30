// `vector models` with Vector Local on: a provider whose model servers are not on the list is off, and the command says
// so rather than printing nothing or that the provider does not exist.
import { expect } from "bun:test"
import { Effect } from "effect"
import { cliIt } from "../lib/cli-process"

// The test provider, lmstudio, points at a fake model server on 127.0.0.1 that is not on the model server list.
const env = { VECTOR_LOCAL: "1" }

cliIt.live(
  "vector models names the providers Vector Local keeps off",
  ({ vector }) =>
    Effect.gen(function* () {
      const all = yield* vector.spawn(["models"], { env })
      vector.expectExit(all, 0)
      expect(all.stdout).not.toContain("lmstudio/test-model")
      expect(all.stderr).toContain("lmstudio: off in Vector Local.")

      const one = yield* vector.spawn(["models", "lmstudio"], { env })
      vector.expectExit(one, 1)
      expect(one.stderr).toContain("lmstudio: off in Vector Local.")
      expect(one.stderr).not.toContain("Provider not found")

      // A provider that is not configured at all is still reported as not found.
      const missing = yield* vector.spawn(["models", "nowhere"], { env })
      vector.expectExit(missing, 1)
      expect(missing.stderr).toContain("Provider not found: nowhere")
    }),
  60_000,
)
