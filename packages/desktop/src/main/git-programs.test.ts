import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitState } from "@vectordevai/core/git-state"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { KINDS, naming, person, trust } from "../../../core/test/fixture/git-programs"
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
