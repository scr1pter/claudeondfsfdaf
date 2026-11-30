import { expect } from "bun:test"
import { Effect } from "effect"
import { cliIt } from "../../lib/cli-process"

// `vector run --interactive` is the split-footer interface `vector --mini` starts, so it refuses what that interface
// cannot do instead of running the one-shot prompt.

cliIt.live("run --interactive starts the split-footer interface, which needs a terminal", ({ vector }) =>
  Effect.gen(function* () {
    for (const flag of ["--interactive", "-i"]) {
      const result = yield* vector.spawn(["run", flag, "hello"])

      vector.expectExit(result, 1)
      expect(result.stderr).toContain("--interactive requires a TTY stdout")
    }
  }),
)

cliIt.live(
  "run --interactive refuses --auto and --stop-helpers, which the split-footer interface cannot apply",
  ({ vector }) =>
    Effect.gen(function* () {
      const auto = yield* vector.spawn(["run", "-i", "--auto", "hello"])
      vector.expectExit(auto, 1)
      expect(auto.stderr).toContain("--auto cannot be used with --interactive")

      const helpers = yield* vector.spawn(["run", "-i", "--stop-helpers", "hello"])
      vector.expectExit(helpers, 1)
      expect(helpers.stderr).toContain("--stop-helpers cannot be used with --interactive")
    }),
)
