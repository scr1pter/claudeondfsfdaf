import { afterEach, beforeEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { ghRefusal, refusal } from "../src/git"
import { Egress } from "../src/local-mode/egress"
import { LocalPolicy } from "../src/local-mode/policy"

// Which address one of Vector's own git commands is decided on under Vector Local. A real repository answers what git
// would use; nothing connects.

let work: string
const env = { PATH: process.env.PATH, HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }
const git = (...args: string[]) => execFileSync("git", args, { cwd: work, env, stdio: "pipe" }).toString()
const decide = async (...args: string[]) => {
  const before = new Set(Egress.events().map((event) => event.id))
  const query = (words: string[]) =>
    Effect.sync(() => Bun.spawnSync(["git", ...words], { cwd: work, env }).stdout.toString())
  const refused = await Effect.runPromise(refusal(args, query))
  const lines = Egress.events().filter((event) => !before.has(event.id))
  return { refused, hosts: lines.map((event) => `${event.decision} ${event.source} ${new URL(event.origin).hostname}`) }
}
const local = (...allow: string[]) =>
  Egress.configure(
    LocalPolicy.resolve({
      global: {
        enabled: true,
        allow: allow.map((source) => ({ source, reason: "a test", added_at: 1, added_by: "app" as const })),
      },
    }),
  )

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "vector-git-refusal-"))
  git("init", "-q", "-b", "main")
  git("remote", "add", "origin", "https://fetch.example.test/o/r.git")
  local()
})

afterEach(async () => {
  Egress.configure(LocalPolicy.OFF)
  await rm(work, { recursive: true, force: true })
})

test("a push is decided on where it goes, a fetch on where it asks", async () => {
  git("remote", "set-url", "--push", "origin", "https://push.example.test/o/r.git")
  expect((await decide("push", "origin", "main")).hosts).toEqual(["block git-remote push.example.test"])
  expect((await decide("fetch", "origin")).hosts).toEqual(["block git-remote fetch.example.test"])
})

test("git's own rewriting of an address is applied before it is decided", async () => {
  git("config", "url.https://real.example.test/.insteadOf", "gh:")
  git("config", "url.https://pushed.example.test/.pushInsteadOf", "https://typed.example.test/")
  expect((await decide("clone", "gh:o/r.git")).hosts).toEqual(["block git-remote real.example.test"])
  expect((await decide("push", "https://typed.example.test/o/r.git", "main")).hosts).toEqual([
    "block git-remote pushed.example.test",
  ])
  expect((await decide("fetch", "https://typed.example.test/o/r.git")).hosts).toEqual([
    "block git-remote typed.example.test",
  ])
})

test("ssh and short addresses are decided by their host, and one on this computer runs", async () => {
  expect((await decide("push", "git@short.example.test:o/r.git", "main")).hosts).toEqual([
    "block git-remote short.example.test",
  ])
  expect((await decide("ls-remote", "ssh://git@ssh.example.test:2222/o/r.git")).hosts).toEqual([
    "block git-remote ssh.example.test",
  ])
  expect((await decide("push", join(work, "copy.git"), "main")).refused).toBeUndefined()
  expect((await decide("push", `file://${work}/copy.git`, "main")).refused).toBeUndefined()
  expect(await decide("status")).toEqual({ refused: undefined, hosts: [] })
})

test("an allowed service runs, and the GitHub CLI asks for git too when it pushes or fetches", async () => {
  expect(ghRefusal(["pr", "view", "1"])).toContain("Vector Local blocked the GitHub CLI.")
  expect(ghRefusal(["--version"])).toBeUndefined()
  local("github")
  expect(ghRefusal(["pr", "view", "1"])).toBeUndefined()
  expect(ghRefusal(["pr", "checkout", "1"])).toContain("Vector Local blocked a git request to github.com.")
  local("github", "git-remote")
  expect(ghRefusal(["pr", "checkout", "1"])).toBeUndefined()
  expect((await decide("push", "origin", "main")).refused).toBeUndefined()
})

test("nothing is decided or logged while Vector Local is off", async () => {
  Egress.configure(LocalPolicy.OFF)
  expect(await decide("push", "origin", "main")).toEqual({ refused: undefined, hosts: [] })
  expect(ghRefusal(["pr", "view", "1"])).toBeUndefined()
})
