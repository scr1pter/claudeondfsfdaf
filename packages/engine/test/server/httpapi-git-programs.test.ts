import { afterEach, describe, expect } from "bun:test"
import { Effect } from "effect"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { git, repository, trust } from "../../../core/test/fixture/git-programs"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const it = testEffect(httpApiLayer)
const posix = process.platform === "win32" ? it.live.skip : it.live

const ask = (directory: string, url: string, init?: RequestInit) =>
  requestInDirectory(url, directory, init).pipe(
    Effect.flatMap((response) =>
      response.json.pipe(Effect.map((body) => ({ status: response.status, body: body as any }))),
    ),
  )

// A repository with one changed file, whose own settings name a program for everything a load of the Changes could run.
const project = Effect.gen(function* () {
  const place = yield* tmpdirScoped()
  const root = yield* Effect.promise(() => repository(path.join(place, "repository")))
  const ran = path.join(place, "ran")
  const run = `echo ran >> '${ran}'`
  yield* Effect.promise(async () => {
    git(root, "config", "diff.external", `${run}; true`)
    git(root, "config", "diff.y.textconv", `${run}; cat`)
    git(root, "config", "core.fsmonitor", `${run}; false`)
    git(root, "config", "filter.x.clean", `${run}; cat`)
    await fs.writeFile(path.join(root, ".git", "hooks", "post-index-change"), `#!/bin/sh\n${run}\n`, { mode: 0o755 })
    await fs.writeFile(path.join(root, ".git", "info", "attributes"), "f diff=y\n")
    await fs.writeFile(path.join(root, "f"), "1111\n")
    await fs.rm(ran, { force: true })
  })
  return { root, ran: () => existsSync(ran) }
})
const READS = ["/vcs", "/vcs/status", "/vcs/diff?mode=git", "/vcs/branches"]

describe("the Changes of a repository whose own settings name programs", () => {
  posix("are shown without running one", () =>
    Effect.gen(function* () {
      const { root, ran } = yield* project
      for (const url of READS) expect((yield* ask(root, url)).status).toBe(200)
      expect((yield* ask(root, "/vcs/status")).body).toEqual([
        { file: "f", additions: 1, deletions: 1, status: "modified" },
      ])
      expect((yield* ask(root, "/vcs/status?stats=false")).body).toEqual([
        { file: "f", additions: 0, deletions: 0, status: "modified" },
      ])
      expect((yield* ask(root, "/vcs/diff?mode=git")).body[0].patch).toContain("+1111")
      expect(ran()).toBe(false)
    }),
  )

  posix("say in one line why there is no count where a file goes through its filter, until the person trusts it", () =>
    Effect.gen(function* () {
      const { root, ran } = yield* project
      yield* Effect.promise(() => fs.writeFile(path.join(root, ".git", "info", "attributes"), "f filter=x\n"))
      const message = expect.stringMatching(
        /^Vector does not show changes here yet\..*Trust this repository in Settings/,
      )
      for (const url of ["/vcs/status", "/vcs/diff?mode=git"])
        expect(yield* ask(root, url)).toEqual({ status: 400, body: { name: "VcsReadError", data: { message } } })
      const commit = { method: "POST", headers: { "content-type": "application/json" }, body: '{"message":"all"}' }
      expect((yield* ask(root, "/vcs/commit", commit)).body).toMatchObject({
        name: "VcsCommitError",
        data: { message },
      })
      expect(ran()).toBe(false)

      yield* Effect.promise(() => trust(root))
      expect((yield* ask(root, "/vcs/status")).body).toEqual([
        { file: "f", additions: 1, deletions: 1, status: "modified" },
      ])
      expect(ran()).toBe(true)
    }),
  )
})
