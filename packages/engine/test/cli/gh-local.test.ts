// `vector pr` and `vector review --pr` start the GitHub CLI, a child process the guard never sees. With Vector Local on
// neither starts it, unless the owner allowed GitHub. gh is a script here that writes down its arguments.
import { expect } from "bun:test"
import { Effect } from "effect"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { cliIt } from "../lib/cli-process"

const setup = (home: string) =>
  Effect.promise(async () => {
    const bin = path.join(home, "bin")
    const calls = path.join(home, "gh-calls")
    const repo = path.join(home, "repo")
    await Promise.all([bin, repo].map((folder) => mkdir(folder)))
    await writeFile(path.join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${calls}"\nexit 1\n`)
    await chmod(path.join(bin, "gh"), 0o755)
    await Bun.$`git init -q -b main && git remote add origin https://github.invalid/octo/hello.git && git -c user.name=t -c user.email=t@t.test commit -q --allow-empty -m start`
      .cwd(repo)
      .quiet()
    return {
      cwd: repo,
      env: { VECTOR_LOCAL: "1", PATH: `${bin}:${process.env.PATH}` },
      calls: Effect.promise(() => readFile(calls, "utf8").catch(() => "")),
    }
  })

cliIt.live(
  "vector pr asks GitHub nothing with Vector Local on, and says why",
  ({ home, vector }) =>
    Effect.gen(function* () {
      const gh = yield* setup(home)
      const result = yield* vector.spawn(["pr", "7"], { cwd: gh.cwd, env: gh.env })
      expect(yield* gh.calls).toBe("")
      vector.expectExit(result, 1)
      expect(result.stderr).toContain("While Vector Local is on, it does not start the GitHub CLI")
    }),
  60_000,
)

cliIt.live(
  "vector review --pr asks GitHub nothing with Vector Local on",
  ({ home, vector }) =>
    Effect.gen(function* () {
      const gh = yield* setup(home)
      const result = yield* vector.spawn(["review", "--pr", "7"], { cwd: gh.cwd, env: gh.env })
      expect(yield* gh.calls).toBe("")
      expect(result.stderr).toContain("Vector Local blocked a git request to github.invalid.")
    }),
  60_000,
)
