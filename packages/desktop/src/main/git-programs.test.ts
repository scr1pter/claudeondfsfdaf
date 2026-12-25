import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitState } from "@vectordevai/core/git-state"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { KINDS, naming, person, repository, trust } from "../../../core/test/fixture/git-programs"
import { execGit } from "./git"
import { temporary } from "./git.fixture"

const names = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_NOSYSTEM"] as const
const before = Object.fromEntries(names.map((name) => [name, process.env[name]]))
beforeEach(() => void Egress.configure(LocalPolicy.OFF))
afterEach(() => {
  for (const name of names)
    if (before[name] === undefined) delete process.env[name]
    else process.env[name] = before[name]
})

async function place() {
  const tmp = await temporary()
  GitState.setGlobal({ state: join(tmp.path, "state") })
  Object.assign(process.env, await person(join(tmp.path, "home")))
  return tmp
}

// As the caller sees it: git's answer, or why there is none.
const ask = (cwd: string, args: readonly string[]) =>
  execGit(args, { cwd }).then(
    (result) => ({ text: result.stdout, error: result.stderr }),
    (error: unknown) => ({ text: "", error: GitGuard.reason(error) ?? String(error) }),
  )

describe.skipIf(process.platform === "win32")(
  "the git desktop main starts in a repository whose own settings name",
  () => {
    for (const [what, kind] of Object.entries(KINDS))
      test(`${what}: runs it only once the person trusts the repository`, async () => {
        await using tmp = await place()
        const { root, ran } = await naming(tmp.path, kind)
        const answer = await ask(root, kind.ask)
        expect(ran()).toBe("")
        if (kind.answers !== undefined) expect(answer.text).toContain(kind.answers)
        if (kind.refused !== undefined)
          expect(answer).toEqual({ text: "", error: expect.stringContaining(kind.refused) })
        if (kind.unused !== undefined) expect(answer.error).toContain(`did not use ${kind.unused} from`)
        await trust(root)
        await ask(root, kind.ask)
        expect(ran()).toContain("ran")
      })
  },
)

test.skipIf(process.platform === "win32")(
  "a git that is stopped while its settings are asked for ends at once",
  async () => {
    await using tmp = await place()
    const root = await repository(join(tmp.path, "repository"))
    const bin = join(tmp.path, "bin")
    await mkdir(bin)
    // Vector takes no git that lies in the temporary folder, so here that is another one.
    const own = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }
    await mkdir((process.env.TMPDIR = join(tmp.path, "temporary")))
    await writeFile(join(bin, "git"), `#!/bin/sh\ntouch '${tmp.path}/asked'\nsleep 4\n`, { mode: 0o755 })
    process.env.PATH = `${bin}:${own.PATH}`
    const stop = new AbortController()
    const answer = execGit(["log"], { cwd: root, signal: stop.signal })
    while (!(await Bun.file(join(tmp.path, "asked")).exists())) await Bun.sleep(20)
    const stopped = performance.now()
    stop.abort()
    const result = await answer.finally(() => {
      process.env.PATH = own.PATH
      if (own.TMPDIR === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = own.TMPDIR
    })
    expect(result).toMatchObject({ stdout: "", failed: true, code: null, error: { name: "AbortError" } })
    expect(performance.now() - stopped).toBeLessThan(1_500)
  },
  20_000,
)

test.skipIf(process.platform === "win32")(
  "what a failed fetch did not use is asked for beside the other work",
  async () => {
    await using tmp = await place()
    const { root } = await naming(tmp.path, KINDS["an ssh command"]!)
    const bin = join(tmp.path, "bin")
    await mkdir(bin)
    const own = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }
    await mkdir((process.env.TMPDIR = join(tmp.path, "temporary")))
    const real = Bun.which("git")!
    // The settings change as it connects, so they are asked for once more, and that takes a while.
    await writeFile(
      join(bin, "git"),
      `#!/bin/sh
case " $* " in
*" config --list "*) [ ! -e '${tmp.path}/connected' ] || sleep 1 ;;
*" ls-remote "*) touch '${tmp.path}/connected'; echo '# more' >> '${root}/.git/config'; exit 128 ;;
esac
exec '${real}' "$@"
`,
      { mode: 0o755 },
    )
    process.env.PATH = `${bin}:${own.PATH}`
    const ticks = [Date.now()]
    const timer = setInterval(() => ticks.push(Date.now()), 20)
    const answer = await ask(root, ["ls-remote", "origin"]).finally(() => {
      clearInterval(timer)
      ticks.push(Date.now())
      process.env.PATH = own.PATH
      if (own.TMPDIR === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = own.TMPDIR
    })
    expect(answer.error).toContain("did not use core.sshcommand from")
    expect(Math.max(...ticks.slice(1).map((at, index) => at - ticks[index]!))).toBeLessThan(700)
  },
  20_000,
)
