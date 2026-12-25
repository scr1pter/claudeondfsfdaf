import { afterEach, describe, expect } from "bun:test"
import { Effect } from "effect"
import fs from "fs/promises"
import path from "path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

afterEach(async () => {
  Egress.configure(LocalPolicy.OFF)
  await disposeAllInstances()
  await resetDatabase()
})

const it = testEffect(httpApiLayer)

const post = (body?: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const ask = (directory: string, url: string, init?: RequestInit) =>
  requestInDirectory(url, directory, init).pipe(
    Effect.flatMap((response) => response.text.pipe(Effect.map((text) => ({ status: response.status, text })))),
  )

// A repository that is there although there was none when a command first ran in the folder with Vector Local on.
const refuse = Effect.fnUntraced(function* (directory: string) {
  const aside = path.join(yield* tmpdirScoped(), "git")
  yield* Effect.promise(() => fs.rename(path.join(directory, ".git"), aside))
  Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
  GitGuard.remember([directory], [directory], process.env)
  yield* Effect.promise(() => fs.rename(aside, path.join(directory, ".git")))
})

describe("a repository that Vector's git may not use", () => {
  it.instance(
    "is said so by each route that reads or changes it",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        yield* Effect.promise(() => fs.writeFile(path.join(test.directory, "new"), "new\n"))
        const before = yield* ask(test.directory, "/vcs/status")
        expect(before.status).toBe(200)
        expect(JSON.parse(before.text)).toMatchObject([{ file: "new", status: "added" }])

        yield* refuse(test.directory)
        const reason = expect.stringMatching(/^Vector did not run git here\. .*delete .*\.json/s)
        for (const url of ["/vcs/status", "/vcs/diff?mode=git", "/vcs/diff?mode=branch", "/vcs/diff/raw"]) {
          const read = yield* ask(test.directory, url)
          expect({ url, status: read.status }).toEqual({ url, status: 400 })
          expect(JSON.parse(read.text)).toEqual({ name: "VcsReadError", data: { message: reason } })
        }
        const undone = yield* ask(
          test.directory,
          "/file/undo",
          post({ file: "new", source: "git", block: { line: 1, before: "", after: "new\n" } }),
        )
        expect(undone.status).toBe(400)
        expect(JSON.parse(undone.text)).toEqual({ name: "FileUndoError", data: { message: reason, reason: "failed" } })
        const applied = yield* ask(test.directory, "/vcs/apply", post({ patch: "" }))
        expect(applied.status).toBe(400)
        expect(JSON.parse(applied.text)).toEqual({
          name: "VcsApplyError",
          data: { message: reason, reason: "refused" },
        })
        const switched = yield* ask(test.directory, "/vcs/switch", post({ branch: "next", create: true }))
        expect(switched.status).toBe(400)
        expect(JSON.parse(switched.text)).toEqual({
          name: "VcsSwitchError",
          data: { message: reason, reason: "switch-failed" },
        })
        const committed = yield* ask(test.directory, "/vcs/commit", post({ message: "all" }))
        expect(JSON.parse(committed.text)).toMatchObject({ name: "VcsCommitError", data: { message: reason } })
      }),
    { git: true },
  )

  it.instance("is said so when the owner asks for one in a folder that has it already", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
      GitGuard.remember([test.directory], [test.directory], process.env)
      expect((yield* ask(test.directory, "/vcs/status")).text).toBe("[]")
      Bun.spawnSync(["git", "init", "--quiet"], { cwd: test.directory })

      const init = yield* ask(test.directory, "/project/git/init", post())
      expect(init.status).toBe(400)
      expect(JSON.parse(init.text)).toEqual({
        name: "ProjectGitInitError",
        data: { message: expect.stringMatching(/delete .*\.json/s) },
      })
    }),
  )
})
