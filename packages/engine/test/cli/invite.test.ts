import { expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { cliIt } from "../lib/cli-process"

// Without a word of its own, `vector invite` would open a folder named invite in the terminal app.
cliIt.live(
  "vector invite says that invitations are no longer part of Vector, and starts nothing",
  ({ home, vector }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => fs.mkdir(path.join(home, "invite")))
      for (const args of [
        ["invite"],
        ["invite", "--open"],
        ["invite", "--url", "https://vector.example", "--port", "0"],
        ["invite", "someone"],
      ]) {
        const result = yield* vector.spawn(args)
        expect([args, result.exitCode, result.timedOut]).toEqual([args, 1, false])
        expect(result.stdout).toBe("")
        expect(result.stderr.trim().split("\n")).toHaveLength(1)
        expect(result.stderr).toContain("Invitations are no longer part of Vector.")
      }
      const help = yield* vector.spawn(["--help"])
      expect(help.stdout + help.stderr).not.toContain("invite")
    }),
  60_000,
)
