import { expect, test } from "bun:test"
import { Effect } from "effect"
import { cliIt, withCliFixture } from "../../lib/cli-process"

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

// Bun's pseudo-terminals are POSIX only.
test.skipIf(process.platform === "win32")(
  "run --interactive names itself when it has a terminal to draw on but none to read from",
  () =>
    Effect.runPromise(
      Effect.scoped(
        withCliFixture(({ vector }) =>
          Effect.gen(function* () {
            const result = yield* vector.spawnWithoutInputTerminal(["run", "-i", "hello"])

            vector.expectExit(result, 1)
            expect(result.stderr).toContain("--interactive requires a controlling terminal for input")
            expect(result.stderr).not.toContain("--mini")
          }),
        ),
      ),
    ),
)

cliIt.live("run names --interactive, not --mini, for the options only the split-footer interface takes", ({ vector }) =>
  Effect.gen(function* () {
    for (const option of [["--demo"], ["--replay-limit", "5"]]) {
      const refused = yield* vector.spawn(["run", ...option, "hello"])
      vector.expectExit(refused, 1)
      expect(refused.stderr).toContain(`${option[0]} requires --interactive`)

      // The flag the message names gets past that refusal, to the interface's own need for a terminal.
      const accepted = yield* vector.spawn(["run", "-i", ...option, "hello"])
      vector.expectExit(accepted, 1)
      expect(accepted.stderr).not.toContain(`${option[0]} requires`)
      expect(accepted.stderr).toContain("--interactive requires a TTY stdout")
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
