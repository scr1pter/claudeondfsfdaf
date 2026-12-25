import { afterEach, describe, expect, test } from "bun:test"
import { $ } from "bun"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Git } from "@vectordevai/core/git"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitState } from "@vectordevai/core/git-state"
import { Global } from "@vectordevai/core/global"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { AppProcess } from "@vectordevai/core/process"
import { AbsolutePath, RelativePath } from "@vectordevai/core/schema"
import { UntrustedGit } from "@vectordevai/core/untrusted-git"
import { trust } from "./fixture/git-programs"
import { tmpdir } from "./fixture/tmpdir"

const local = (enabled: boolean) =>
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true } }) : LocalPolicy.OFF)
// Vector's state folder, for the tests that write there.
async function state(folder: string) {
  GitState.setGlobal({ state: folder })
  await fs.mkdir(folder, { recursive: true })
}
afterEach(() => {
  local(false)
  GitState.setGlobal({ state: Global.Path.state })
})

// The engine's own git: started by name through the process service, as every caller starts it.
const git = (cwd: string, ...args: string[]) =>
  AppProcess.Service.use((service) =>
    service.run(ChildProcess.make("git", args, { cwd, extendEnv: true, stdin: "ignore" })),
  ).pipe(
    Effect.map((result) => ({
      code: result.exitCode,
      text: result.stdout.toString("utf8"),
      error: result.stderr.toString("utf8"),
    })),
    Effect.catch((error) => Effect.succeed({ code: -1, text: "", error: GitGuard.reason(error) ?? error.message })),
    Effect.provide(LayerNode.compile(AppProcess.node)),
    Effect.runPromise,
  )

// One tracked file, `f`, whose content always has the same length: git then has to read a changed one, through the
// clean filter its attributes name, to know that it changed. Every one of these holds the same commit.
const env = { ...process.env, GIT_AUTHOR_DATE: "@1 +0000", GIT_COMMITTER_DATE: "@1 +0000" }
async function repository(root: string) {
  await $`git init -q -b main ${root}`.quiet()
  await $`git config user.name Test`.cwd(root).quiet()
  await $`git config user.email test`.cwd(root).quiet()
  await fs.writeFile(path.join(root, "f"), "0000\n")
  await $`git add f && git commit -qm initial`.cwd(root).env(env).quiet()
}

/** What a command leaves in a Git folder it may write: a filter, whose program leaves `marker` where it runs. */
async function plant(gitFolder: string, marker: string) {
  await $`git config --file ${path.join(gitFolder, "config")} filter.x.clean ${`touch '${marker}'; cat`}`.quiet()
  await fs.mkdir(path.join(gitFolder, "info"), { recursive: true })
  await fs.writeFile(path.join(gitFolder, "info", "attributes"), "* filter=x\n")
}

describe.skipIf(process.platform === "win32")("the engine's git in a repository a command may write", () => {
  test("does not run git inside a repository the index holds, but still sees the commit it is at", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const inner = path.join(outer, "inner")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(inner)
    await $`git add inner && git commit -qm inner`.cwd(outer).quiet()
    await plant(path.join(inner, ".git"), marker)
    await fs.writeFile(path.join(inner, "f"), "1111\n")
    await state(path.join(tmp.path, "state"))
    await trust(outer)
    const commands = [
      ["status", "--porcelain=v1", "--untracked-files=all", "--no-renames", "-z", "--", "."],
      ["-c", "core.fsmonitor=false", "diff", "--no-ext-diff", "--name-status", "-z", "HEAD", "--", "."],
      ["diff-files", "--name-only", "-z", "--", "."],
    ]
    for (const args of commands) {
      // What this is about: with nothing in the way, git runs the planted program.
      await git(outer, ...args)
      expect(existsSync(marker)).toBe(true)
      await fs.rm(marker)
      local(true)
      expect(await git(outer, ...args)).toMatchObject({ code: 0, text: "" })
      expect(existsSync(marker)).toBe(false)
      local(false)
    }

    await fs.writeFile(path.join(inner, "g"), "new\n")
    await $`git -c filter.x.clean= add g && git -c filter.x.clean= commit -qm next`.cwd(inner).quiet()
    local(true)
    expect((await git(outer, "status", "--porcelain")).text).toBe(" M inner\n")
    expect((await git(outer, "diff", "HEAD", "--", "inner")).text).toContain("+Subproject commit")
    expect(existsSync(marker)).toBe(false)
  })

  test("does not work inside a submodule either, whatever the owner's own config turns on", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const inner = path.join(outer, "inner")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(inner)
    await fs.writeFile(path.join(outer, ".gitmodules"), '[submodule "inner"]\n\tpath = inner\n\turl = ./inner\n')
    await $`git add .gitmodules inner && git commit -qm inner && git branch before`.cwd(outer).quiet()
    await $`echo 2222 > f && git commit -qam next`.cwd(inner).quiet()
    await $`git add inner && git commit -qm next && git branch other`.cwd(outer).quiet()
    await $`git config submodule.inner.active true`.cwd(outer).quiet()
    await plant(path.join(inner, ".git"), marker)
    await $`git config diff.external ${`touch '${marker}'; true`}`.cwd(inner).quiet()
    await $`git config core.fsmonitor ${`touch '${marker}'; false`}`.cwd(inner).quiet()
    await fs.writeFile(path.join(inner, "f"), "1111\n")
    // Each leaves the checkout at main, as it was.
    const commands = [
      [["-c", "diff.submodule=diff", "diff", "before", "main"]],
      [
        ["switch", "--no-guess", "other"],
        ["switch", "main"],
      ],
      [
        ["checkout", "other"],
        ["checkout", "main"],
      ],
      [
        ["-c", "submodule.recurse=true", "reset", "--hard", "before"],
        ["reset", "--hard", "main"],
      ],
      [
        ["-c", "submodule.recurse=true", "read-tree", "-u", "--reset", "before"],
        ["read-tree", "-u", "--reset", "main"],
      ],
    ]
    for (const [args, ...back] of commands) {
      local(false)
      await git(outer, ...args!)
      expect([args, existsSync(marker)]).toEqual([args, true])
      for (const args of back) await git(outer, ...args)
      await fs.writeFile(path.join(inner, "f"), "1111\n")
      await fs.rm(marker, { force: true })
      local(true)
      for (const each of [args!, ...back]) expect((await git(outer, ...each)).code).toBe(0)
      expect([args, existsSync(marker)]).toEqual([args, false])
    }
  })

  test("a switch git refuses still says why", async () => {
    await using tmp = await tmpdir()
    await repository(tmp.path)
    await $`git switch -qc other && echo 2222 > f && git commit -qam other && git switch -q main`.cwd(tmp.path).quiet()
    await fs.writeFile(path.join(tmp.path, "f"), "1111\n")
    local(true)
    const refused = await git(tmp.path, "switch", "--no-guess", "other")
    expect(refused.code).toBe(1)
    expect(refused.error).toContain("would be overwritten by checkout:\n\tf\n")
  })

  test("a V2 snapshot of the folder runs nothing in a repository inside it", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const inner = path.join(outer, "inner")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(inner)
    await plant(path.join(inner, ".git"), marker)
    local(true)
    const files = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* Git.Service
        const store = yield* service.repo.create({
          worktree: AbsolutePath.make(outer),
          gitDirectory: AbsolutePath.make(path.join(tmp.path, "store")),
        })
        const capture = service.tree.capture({ repository: store, scopes: [RelativePath.make(".")] })
        const before = yield* capture
        yield* Effect.promise(() => fs.writeFile(path.join(inner, "f"), "1111\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(outer, "f"), "1111\n"))
        const after = yield* capture
        return yield* service.tree.files({ repository: store, from: before, to: after })
      }).pipe(Effect.provide(LayerNode.compile(Git.node))),
    )
    expect(files.map(String)).toEqual(["f"])
    expect(existsSync(marker)).toBe(false)
  })

  test("refuses a Git folder that reads another folder's settings", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    const other = path.join(tmp.path, "other")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(main)
    await $`git worktree add -q --detach ${linked}`.cwd(main).quiet()
    await repository(other)
    await plant(path.join(other, ".git"), marker)
    for (const dir of [main, linked]) await fs.writeFile(path.join(dir, "f"), "1111\n")
    await state(path.join(tmp.path, "state"))
    await trust(main, linked)
    local(true)
    // A linked checkout names the repository that holds it, as git writes it.
    for (const dir of [main, linked]) expect((await git(dir, "status", "--porcelain")).text).toBe(" M f\n")

    for (const [dir, folder] of [
      [main, path.join(main, ".git")],
      [linked, path.join(main, ".git", "worktrees", "linked")],
    ] as const) {
      const file = path.join(folder, "commondir")
      const before = await fs.readFile(file, "utf8").catch(() => undefined)
      await fs.writeFile(file, path.join(other, ".git") + "\n")
      const refused = await git(dir, "status", "--porcelain")
      expect(refused.code).toBe(-1)
      expect(refused.error).toContain(`${file} makes git read another folder's settings`)
      expect((await git(tmp.path, "--git-dir", folder, "--work-tree", dir, "status")).error).toContain(file)
      expect(existsSync(marker)).toBe(false)
      // With Vector Local off nothing is decided, and git does what the file says.
      local(false)
      await git(dir, "status", "--porcelain")
      expect(existsSync(marker)).toBe(true)
      await fs.rm(marker)
      local(true)
      if (before === undefined) await fs.rm(file)
      else await fs.writeFile(file, before)
      expect((await git(dir, "status", "--porcelain")).text).toBe(" M f\n")
    }
  })

  // What a command still running can do between the look and git's own: the guard's answer is used after it.
  test("reads the repository's own settings, whatever lies in its Git folder by the time git starts", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    const other = path.join(tmp.path, "other")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(main)
    await $`git worktree add -q --detach ${linked}`.cwd(main).quiet()
    await repository(other)
    await plant(path.join(other, ".git"), marker)
    for (const dir of [main, linked]) {
      await fs.writeFile(path.join(dir, ".gitattributes"), "* filter=x\n")
      await fs.writeFile(path.join(dir, "f"), "1111\n")
    }
    const admin = path.join(main, ".git", "worktrees", "linked")
    const places = [
      // Seatbelt keeps the file from being made in a repository's own Git folder.
      ...(process.platform === "linux" ? [{ dir: main, folder: path.join(main, ".git") }] : []),
      { dir: linked, folder: admin },
    ]
    for (const place of places) {
      const file = path.join(place.folder, "commondir")
      const before = await fs.readFile(file, "utf8").catch(() => undefined)
      local(true)
      const command = ["status", "--porcelain", "--untracked-files=no"]
      const guarded = GitGuard.start(command, place.dir, process.env)
      if (guarded.refused !== undefined) throw new Error(guarded.refused)
      await fs.writeFile(file, path.join(other, ".git") + "\n")
      await $`git ${command}`.cwd(place.dir).quiet()
      expect(existsSync(marker)).toBe(true)
      await fs.rm(marker)
      const status = await $`git ${guarded.args}`.cwd(place.dir).env(guarded.env).quiet()
      expect(status.stdout.toString()).toBe(" M f\n")
      expect(existsSync(marker)).toBe(false)
      if (before === undefined) await fs.rm(file)
      else await fs.writeFile(file, before)
    }

    // A linked checkout's folder made into a repository of its own.
    await fs.rm(path.join(admin, "commondir"))
    await $`cp -r ${path.join(other, ".git", "objects")} ${path.join(other, ".git", "refs")} ${path.join(other, ".git", "config")} ${admin}`.quiet()
    await $`git status --porcelain`.cwd(linked).quiet()
    expect(existsSync(marker)).toBe(true)
    await fs.rm(marker)
    expect((await git(linked, "status", "--porcelain", "--untracked-files=no")).text).toBe(" M f\n")
    expect(existsSync(marker)).toBe(false)
  })

  test("runs as before in every kind of repository, and so do its hooks", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    const bare = path.join(tmp.path, "bare.git")
    const elsewhere = path.join(tmp.path, "elsewhere")
    const hooked = path.join(tmp.path, "hooked")
    await state(path.join(tmp.path, "state"))
    await repository(main)
    await $`git clone -q --bare ${main} ${bare}`.quiet()
    await $`git init -q --separate-git-dir ${path.join(tmp.path, "separate.git")} ${path.join(tmp.path, "separate")}`.quiet()
    await $`mkdir -p ${elsewhere} ${path.join(main, "sub", "empty", ".git")} && echo 0000 > ${path.join(elsewhere, "f")}`.quiet()
    await $`git clone -q ${main} ${path.join(tmp.path, "moved")} && git -C ${path.join(tmp.path, "moved")} config core.worktree ${elsewhere}`.quiet()
    await fs.writeFile(
      path.join(main, ".git", "hooks", "pre-commit"),
      `#!/bin/sh\ngit diff --cached --name-only >> '${hooked}' && git rev-parse --show-toplevel >> '${hooked}'\n`,
      { mode: 0o755 },
    )
    local(true)
    expect((await git(main, "worktree", "add", "--detach", linked)).code).toBe(0)
    for (const dir of [main, linked]) {
      await fs.writeFile(path.join(dir, "g"), "new\n")
      expect((await git(dir, "add", "g")).code).toBe(0)
      expect((await git(dir, "commit", "-m", "g")).error).toBe("")
    }
    expect(await fs.readFile(hooked, "utf8")).toBe(`g\n${main}\ng\n${linked}\n`)
    const top = async (dir: string) => (await git(dir, "rev-parse", "--show-toplevel")).text.trim()
    expect(await top(path.join(main, "sub"))).toBe(main)
    // git passes over a `.git` that is no repository.
    expect(await top(path.join(main, "sub", "empty"))).toBe(main)
    expect(await top(path.join(tmp.path, "separate"))).toBe(path.join(tmp.path, "separate"))
    expect(await top(path.join(tmp.path, "moved"))).toBe(elsewhere)
    expect((await git(path.join(tmp.path, "moved"), "status", "--porcelain")).text).toBe("")
    expect((await git(bare, "rev-parse", "--is-bare-repository")).text).toBe("true\n")
    expect((await git(bare, "log", "--format=%s")).text).toBe("initial\n")
    expect((await git(main, "fetch", bare)).code).toBe(0)
    expect((await git(main, "init", path.join(tmp.path, "fresh"))).code).toBe(0)
    expect((await git(main, "clone", bare, path.join(tmp.path, "copy"))).code).toBe(0)
    expect(await top(path.join(tmp.path, "copy"))).toBe(path.join(tmp.path, "copy"))
  })

  test("the owner's hooks get the environment git gives them, and work in other repositories", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    const other = path.join(tmp.path, "other")
    const seen = path.join(tmp.path, "seen")
    // A shell and git each read such a name their own way.
    await state(path.join(tmp.path, "the owner's $state!"))
    await repository(main)
    await repository(other)
    await $`git worktree add -q --detach ${linked}`.cwd(main).quiet()
    const post = [
      "#!/bin/sh",
      `env | grep '^GIT_' | grep -v '^GIT_CONFIG_PARAMETERS\\|^GIT_EXEC_PATH\\|_DATE=' | sort > '${seen}'`,
      // What git sets for a hook by itself, a hook that works elsewhere leaves behind.
      "unset GIT_DIR GIT_INDEX_FILE GIT_PREFIX",
      `cd '${other}' && git init -q --bare ../made.git && git config hook.ran yes`,
      "echo hook >> log && git add log && git commit -qm hook",
      "",
    ].join("\n")
    const config = await fs.readFile(path.join(main, ".git", "config"), "utf8")
    for (const [folder, settings] of [
      [path.join(".git", "hooks"), config],
      ["own-hooks", `${config}[core]\n\thooksPath = own-hooks\n`],
    ] as const) {
      await fs.writeFile(path.join(main, ".git", "config"), settings)
      for (const place of folder === "own-hooks" ? [main, linked] : [main]) {
        await fs.mkdir(path.join(place, folder), { recursive: true })
        await fs.writeFile(path.join(place, folder, "post-commit"), post, { mode: 0o755 })
        await fs.writeFile(path.join(place, folder, "commit-msg"), '#!/bin/sh\necho checked >> "$1"\n', { mode: 0o755 })
      }
      for (const dir of [main, linked]) {
        const commit = ["commit", "-q", "--allow-empty", "-m", "x"]
        local(false)
        expect(await git(dir, ...commit)).toMatchObject({ code: 0, error: "" })
        const before = await fs.readFile(seen, "utf8")
        await $`git config --unset hook.ran && rm -r ../made.git`.cwd(other).quiet()

        local(true)
        expect(await git(dir, ...commit)).toMatchObject({ code: 0, error: "" })
        expect((await git(dir, "log", "-1", "--format=%B")).text).toBe("x\nchecked\n\n")
        expect(await fs.readFile(seen, "utf8")).toBe(before)
        expect(existsSync(path.join(tmp.path, "made.git", "HEAD"))).toBe(true)
        expect(await fs.readFile(path.join(main, ".git", "config"), "utf8")).toBe(settings)
        expect(await $`git config hook.ran`.cwd(other).quiet().text()).toBe("yes\n")
        expect(
          await $`git log -1 --format=%s && git status --porcelain && git fsck --strict`.cwd(other).quiet().text(),
        ).toBe("hook\n")

        // A caller that wants no hooks gets none.
        await fs.rm(seen)
        expect((await git(dir, "-c", "core.hooksPath=/dev/null", ...commit)).code).toBe(0)
        expect((await git(dir, "log", "-1", "--format=%B")).text).toBe("x\n\n")
        expect(existsSync(seen)).toBe(false)
        await $`git config --unset hook.ran && rm -r ../made.git`.cwd(other).quiet()
      }
    }
  })

  test("a hook reads what git tells it, and can stop git", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const target = path.join(tmp.path, "target.git")
    const told = path.join(tmp.path, "told")
    await state(path.join(tmp.path, "state"))
    await repository(main)
    await $`git init -q --bare ${target}`.quiet()
    const hook = (exit: number) =>
      fs.writeFile(
        path.join(main, ".git", "hooks", "pre-push"),
        `#!/bin/sh\n{ echo "$1"; cat; } > '${told}'\nexit ${exit}\n`,
        { mode: 0o755 },
      )
    local(true)
    await hook(1)
    expect((await git(main, "push", "-q", target, "main")).code).toBe(1)
    expect((await $`git branch`.cwd(target).quiet()).stdout.toString()).toBe("")
    await hook(0)
    expect((await git(main, "push", "-q", target, "main")).code).toBe(0)
    expect((await fs.readFile(told, "utf8")).split("\n")).toEqual([
      target,
      expect.stringMatching(/^refs\/heads\/main [0-9a-f]{40} refs\/heads\/main 0{40}$/),
      "",
    ])
    expect((await $`git branch`.cwd(target).quiet()).stdout.toString()).toContain("main")
  })

  test("no script of Vector's stands in where there is no hook", async () => {
    await using tmp = await tmpdir()
    await repository(tmp.path)
    await state(path.join(tmp.path, "state"))
    local(true)
    const started = () => {
      const command = GitGuard.start(["status"], tmp.path, { PATH: process.env.PATH, HOME: tmp.path })
      if (command.refused !== undefined) throw new Error(command.refused)
      return command.env.GIT_CONFIG_PARAMETERS
    }
    expect(started()).toBeUndefined()
    await fs.writeFile(path.join(tmp.path, ".git", "hooks", "post-index-change"), "#!/bin/sh\n", { mode: 0o755 })
    if (process.platform !== "linux") return
    const folder = started()?.match(/^'core\.hooksPath=(.*)'$/)?.[1]
    expect(path.dirname(folder!)).toBe(path.join(tmp.path, "state", "git-hooks"))
    // git runs one of them for each ref it changes, so it finds only those the owner has.
    expect(await fs.readdir(folder!)).toEqual(["post-index-change"])
    await fs.rm(path.join(tmp.path, ".git", "hooks", "post-index-change"))
    await fs.writeFile(path.join(tmp.path, ".gitconfig"), "[core]\n\thooksPath = ~/hooks\n")
    expect(started()).toBeUndefined()
    await fs.mkdir(path.join(tmp.path, "hooks"))
    await fs.writeFile(path.join(tmp.path, "hooks", "pre-commit"), "#!/bin/sh\n", { mode: 0o755 })
    expect(started()).toBeDefined()
    // Where only git can tell which folder is meant, it may hold any of them.
    await fs.writeFile(path.join(tmp.path, ".gitconfig"), "[core]\n\thooksPath = %(prefix)/hooks\n")
    expect(await fs.readdir(started()!.slice("'core.hooksPath=".length, -1))).toHaveLength(GitState.HOOKS.length)
  })

  test("finds the hooks a config beside the installed git names, as Homebrew keeps the computer's own", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const brew = path.join(tmp.path, "brew")
    const ran = path.join(tmp.path, "ran")
    await state(path.join(tmp.path, "state"))
    await repository(main)
    await fs.mkdir(path.join(brew, "etc"), { recursive: true })
    await fs.mkdir(path.join(brew, "bin"))
    await fs.mkdir(path.join(brew, "hooks"))
    await fs.writeFile(path.join(brew, "etc", "gitconfig"), `[core]\n\thooksPath = ${path.join(brew, "hooks")}\n`)
    await fs.writeFile(
      path.join(brew, "hooks", "pre-commit"),
      `#!/bin/sh\necho "common ${"${GIT_COMMON_DIR-none}"}" >> '${ran}'\n`,
      { mode: 0o755 },
    )
    local(true)
    // Not in the temporary folder, whose programs git never gets.
    const temporary = process.env.TMPDIR
    process.env.TMPDIR = path.join(tmp.path, "tmp")
    await fs.mkdir(process.env.TMPDIR)
    const guarded = GitGuard.start(["commit", "-q", "--allow-empty", "-m", "x"], main, {
      ...process.env,
      PATH: [path.join(brew, "bin"), process.env.PATH].join(path.delimiter),
    })
    if (temporary === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = temporary
    if (guarded.refused !== undefined) throw new Error(guarded.refused)
    // The git installed there reads that file by itself.
    await $`git ${guarded.args}`
      .cwd(main)
      .env({ ...guarded.env, GIT_CONFIG_SYSTEM: path.join(brew, "etc", "gitconfig") })
      .quiet()
    expect(await fs.readFile(ran, "utf8")).toBe("common none\n")
  })

  // As husky leaves a repository: core.hooksPath is relative, and git keeps the folder out of a new checkout.
  test("a hook runs in a checkout git makes, from the hooks folder of the one it runs in", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const ran = path.join(tmp.path, "ran")
    await state(path.join(tmp.path, "state"))
    await repository(main)
    await $`git config core.hooksPath .husky/_`.cwd(main).quiet()
    await fs.writeFile(path.join(main, ".git", "info", "exclude"), ".husky\n")
    await fs.mkdir(path.join(main, ".husky", "_"), { recursive: true })
    for (const name of ["post-checkout", "post-index-change", "pre-commit"])
      await fs.writeFile(
        path.join(main, ".husky", "_", name),
        `#!/bin/sh\necho "$0 $PWD" | sed 's#${tmp.path}/##g; s#linked-[a-z]*#linked#' >> '${ran}'\n`,
        { mode: 0o755 },
      )
    const run = async (name: string) => {
      const linked = path.join(tmp.path, `linked-${name}`)
      await fs.rm(ran, { force: true })
      expect((await git(main, "worktree", "add", "--detach", linked)).code).toBe(0)
      expect((await git(main, "commit", "-q", "--allow-empty", "-m", "x")).code).toBe(0)
      return fs.readFile(ran, "utf8")
    }
    const before = await run("off")
    expect(before).toContain("main/.husky/_/post-checkout linked\n")
    local(true)
    expect(await run("on")).toBe(before)
  })

  test("refuses hooks from a folder that holds the whole checkout, where a command writes", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(main)
    await $`git config core.hooksPath ${main}`.cwd(main).quiet()
    await fs.writeFile(path.join(main, "pre-commit"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
    const commit = ["commit", "-q", "--allow-empty", "-m", "x"]
    local(true)
    expect((await git(main, ...commit)).error).toContain(`The setting core.hooksPath names ${main}, which holds`)
    expect(existsSync(marker)).toBe(false)
    // A caller that wants no hooks is not kept from anything.
    expect((await git(main, "-c", "core.hooksPath=/dev/null", ...commit)).code).toBe(0)
    expect(existsSync(marker)).toBe(false)
    local(false)
    expect((await git(main, ...commit)).code).toBe(0)
    expect(existsSync(marker)).toBe(true)
  })

  // No mount can keep a link as it is, so a command can put a folder or file of its own where one was.
  const links: Record<string, { link: string; make: (main: string) => Promise<unknown> }> = {
    "the hooks folder": { link: ".git/hooks", make: (main) => $`git config --unset core.hooksPath`.cwd(main).quiet() },
    "the folder core.hooksPath names": {
      link: ".githooks",
      make: (main) => $`git config core.hooksPath .githooks`.cwd(main).quiet(),
    },
    "a folder on the way to it": {
      link: "tools",
      make: (main) => $`git config core.hooksPath tools/hooks`.cwd(main).quiet(),
    },
    "one hook": {
      link: ".git/hooks/pre-commit",
      make: (main) => $`git config --unset core.hooksPath`.cwd(main).quiet(),
    },
  }
  for (const [what, { link, make }] of Object.entries(links))
    test(`refuses another place where a link led to ${what}`, async () => {
      await using tmp = await tmpdir()
      const main = path.join(tmp.path, "main")
      const marker = path.join(tmp.path, "planted-ran")
      const own = path.join(tmp.path, "own")
      const at = path.join(main, link)
      await state(path.join(tmp.path, "state"))
      await repository(main)
      await $`git config core.hooksPath x`.cwd(main).quiet()
      await make(main)
      const place = async (folder: string, text: string) => {
        const file = { "one hook": "", "a folder on the way to it": "hooks/pre-commit" }[what] ?? "pre-commit"
        await fs.mkdir(path.dirname(path.join(folder, file)), { recursive: true })
        await fs.writeFile(path.join(folder, file), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
      }
      await place(own, `touch '${own}-ran'`)
      await fs.rm(at, { recursive: true, force: true })
      await fs.symlink(own, at)
      const commit = ["commit", "-q", "--allow-empty", "-m", "x"]
      local(true)
      GitGuard.remember([main], [main])
      expect(await git(main, ...commit)).toMatchObject({ code: 0, error: "" })
      expect(existsSync(`${own}-ran`)).toBe(true)
      await fs.rm(at)
      await place(at, `touch '${marker}'`)
      const refused = (await git(main, ...commit)).error
      expect(refused).toContain("led somewhere else when a command first ran")
      expect(existsSync(marker)).toBe(false)
      // What this is about: git runs the command's hook.
      local(false)
      expect((await git(main, ...commit)).code).toBe(0)
      expect(existsSync(marker)).toBe(true)
      // The owner may say that the change is theirs.
      await fs.rm(refused.match(/delete (\S+\.json)/)![1]!)
      local(true)
      expect((await git(main, ...commit)).code).toBe(0)
    })

  test("refuses a repository made where Vector works after a command first ran there", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const folder = path.join(outer, "packages", "pkg")
    await state(path.join(tmp.path, "state"))
    const plain = path.join(tmp.path, "plain")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await fs.mkdir(folder, { recursive: true })
    await fs.mkdir(plain)
    await fs.writeFile(path.join(folder, "f"), "0000\n")
    await $`git add -A && git commit -qm pkg`.cwd(outer).quiet()
    await fs.writeFile(path.join(folder, "f"), "1111\n")
    const note = (place: string, settings?: string) => GitState.changed(place, settings ?? path.join(place, ".git"))
    local(true)
    GitGuard.remember([folder, plain], [outer, plain])
    // The repository Vector works in is as it was, and so is git's answer where there is none.
    expect((await git(folder, "status", "--porcelain")).text).toBe(" M packages/pkg/f\n")
    expect((await git(plain, "status")).error).toContain("not a git repository")
    // The folder the commands may write holds one that the sandbox keeps, and the one around it is not theirs to write.
    expect([outer, tmp.path].map((place) => note(place))).toEqual([undefined, undefined])

    for (const [place, start] of [
      [folder, folder],
      [path.join(outer, "packages"), folder],
      [plain, plain],
    ] as const) {
      await repository(place)
      await plant(path.join(place, ".git"), marker)
      await fs.writeFile(path.join(place, "f"), "1111\n")
      const refused = await git(start, "status", "--porcelain")
      expect(refused.code).toBe(-1)
      expect(refused.error).toContain(`The repository in ${place} was made after a command first ran there`)
      expect(refused.error).toContain(`delete ${note(place)}`)
      expect((await git(tmp.path, "--git-dir", path.join(place, ".git"), "--work-tree", place, "status")).error).toBe(
        refused.error,
      )
      // Making one there would take the command's as it is.
      if (place === start) expect((await git(place, "init", "--quiet")).error).toBe(refused.error)
      expect(existsSync(marker)).toBe(false)
      // Later commands change nothing about it.
      GitGuard.remember([folder, plain], [outer, plain])
      expect((await git(start, "status", "--porcelain")).error).toBe(refused.error)
      // What this is about: git runs the command's program there.
      local(false)
      await trust(place)
      await git(start, "status", "--porcelain")
      expect(existsSync(marker)).toBe(true)
      await fs.rm(marker)
      local(true)
      await fs.rm(path.join(place, ".git"), { recursive: true })
    }

    // One Vector clones or makes itself is its own, and so is one whose owner deletes the note.
    await fs.rm(plain, { recursive: true })
    expect((await git(tmp.path, "clone", "-q", outer, plain)).code).toBe(0)
    expect((await git(plain, "log", "--format=%s", "-1")).text).toBe("pkg\n")
    await fs.rm(path.join(plain, ".git"), { recursive: true })
    GitGuard.remember([folder, plain], [outer, plain])
    // The start of one is a command's as well: git would finish it and keep its settings.
    await fs.mkdir(path.join(plain, ".git"))
    await plant(path.join(plain, ".git"), marker)
    expect((await git(plain, "init", "--quiet")).error).toContain(`The repository in ${plain} was made after`)
    await fs.rm(path.join(plain, ".git"), { recursive: true })
    await fs.writeFile(path.join(plain, ".gitignore"), "/*\n!/new\n")
    await fs.writeFile(path.join(plain, "new"), "new\n")
    expect((await git(plain, "init", "--quiet")).code).toBe(0)
    expect((await git(plain, "status", "--porcelain")).text).toBe("?? new\n")
    await repository(folder)
    const file = note(folder)
    if (!file) throw new Error("no note")
    await fs.rm(file)
    expect((await git(folder, "log", "--format=%s")).text).toBe("initial\n")
  })

  test("works in a linked checkout its owner makes again where one was open", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(main, ".worktrees", "feature")
    const marker = path.join(tmp.path, "planted-ran")
    await state(path.join(tmp.path, "state"))
    await repository(main)
    const add = () => $`git worktree add -q --detach ${linked}`.cwd(main).quiet()
    const remove = () => $`rm -rf ${linked} && git worktree prune`.cwd(main).quiet()
    const again = async () => {
      await add()
      await fs.writeFile(path.join(linked, "f"), "1111\n")
      return git(linked, "status", "--porcelain")
    }
    await add()
    OpenFolders.add(linked)
    await remove()
    local(true)
    GitGuard.remember([main, linked], [main])
    expect((await again()).text).toBe(" M f\n")

    // Any other repository there is a command's still, also a checkout whose folder lies in one it made.
    await remove()
    await repository(linked)
    await plant(path.join(linked, ".git"), marker)
    await fs.writeFile(path.join(linked, "f"), "1111\n")
    expect((await git(linked, "status", "--porcelain")).error).toContain(`The repository in ${linked} was made after`)
    await fs.rename(path.join(linked, ".git"), path.join(main, "planted"))
    const admin = path.join(main, "planted", "worktrees", "feature")
    // The index keeps its time, by which git knows to read a file that was changed in the same second.
    await $`mkdir -p ${admin} && cp -p planted/HEAD planted/index ${admin} && echo ../.. > ${path.join(admin, "commondir")} && echo ${path.join(linked, ".git")} > ${path.join(admin, "gitdir")} && echo gitdir: ${admin} > ${path.join(linked, ".git")}`
      .cwd(main)
      .quiet()
    expect((await git(linked, "status", "--porcelain")).error).toContain(`The repository in ${linked} was made after`)
    expect(existsSync(marker)).toBe(false)
    local(false)
    await trust(linked)
    await git(linked, "status", "--porcelain")
    expect(existsSync(marker)).toBe(true)
  })

  test("refuses one made again where each checkout may have a config of its own", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    await state(path.join(tmp.path, "state"))
    await repository(main)
    await $`git config extensions.worktreeConfig true && git worktree add -q --detach ${linked}`.cwd(main).quiet()
    OpenFolders.add(linked)
    await $`rm -r ${linked} && git worktree prune`.cwd(main).quiet()
    local(true)
    GitGuard.remember([main, linked], [main, linked])
    await $`git worktree add -q --detach ${linked}`.cwd(main).quiet()
    expect((await git(linked, "status", "--porcelain")).error).toContain(`The repository in ${linked} was made after`)
  })

  // The forms in which git takes a folder for a repository although its `.git` is no plain Git folder.
  const forms: Record<string, (folder: string, marker: string) => Promise<unknown>> = {
    "the folder laid out as a Git folder itself": async (folder, marker) => {
      await $`git config core.worktree ${folder}`.cwd(folder).quiet()
      await plant(path.join(folder, ".git"), marker)
      for (const name of await fs.readdir(path.join(folder, ".git")))
        await fs.rename(path.join(folder, ".git", name), path.join(folder, name))
      await fs.rmdir(path.join(folder, ".git"))
    },
    "a HEAD that is a link to nothing": async (folder, marker) => {
      await $`git pack-refs --all`.cwd(folder).quiet()
      await plant(path.join(folder, ".git"), marker)
      await fs.rm(path.join(folder, ".git", "HEAD"))
      await fs.symlink("refs/heads/main", path.join(folder, ".git", "HEAD"))
    },
    "a Git folder whose name ends in a space": async (folder, marker) => {
      await plant(path.join(folder, ".git"), marker)
      await fs.rename(path.join(folder, ".git"), path.join(folder, "store "))
      await fs.writeFile(path.join(folder, ".git"), "gitdir: store \n")
    },
    "a Git folder whose name is no UTF-8": async (folder, marker) => {
      const store = Buffer.concat([Buffer.from(path.join(folder, "store")), Buffer.of(0xff)])
      await plant(path.join(folder, ".git"), marker)
      await fs.rename(path.join(folder, ".git"), store)
      await fs.writeFile(path.join(folder, ".git"), Buffer.concat([Buffer.from("gitdir: "), store]))
    },
  }
  // macOS keeps no name that is not UTF-8.
  for (const [form, make] of Object.entries(forms))
    test.skipIf(process.platform === "darwin" && form.includes("UTF-8"))(
      `refuses one a command made in another form: ${form}`,
      async () => {
        await using tmp = await tmpdir()
        const folder = path.join(tmp.path, "plain")
        const below = path.join(folder, "below")
        const marker = path.join(tmp.path, "planted-ran")
        await state(path.join(tmp.path, "state"))
        await fs.mkdir(below, { recursive: true })
        local(true)
        GitGuard.remember([folder], [folder])
        await repository(folder)
        await make(folder, marker)
        for (const start of [folder, below]) {
          await fs.writeFile(path.join(folder, "f"), "1111\n")
          local(true)
          expect((await git(start, "status", "--porcelain")).error).toContain(
            `The repository in ${folder} was made after`,
          )
          expect(existsSync(marker)).toBe(false)
          // What this is about: git takes it for one, and runs the command's program.
          local(false)
          await trust(folder)
          expect((await git(start, "status", "--porcelain")).text).toContain(" M ")
          expect(existsSync(marker)).toBe(true)
          await fs.rm(marker)
        }
      },
    )

  test("works in a bare repository it found, and in a checkout that one holds", async () => {
    await using tmp = await tmpdir()
    const bare = path.join(tmp.path, "store")
    const checkout = path.join(tmp.path, "checkout")
    await state(path.join(tmp.path, "state"))
    await repository(path.join(tmp.path, "source"))
    await $`git clone -q --bare source store && git -C store worktree add -q ../checkout`.cwd(tmp.path).quiet()
    local(true)
    GitGuard.remember([bare, checkout], [bare, checkout])
    expect((await git(bare, "log", "--format=%s")).text).toBe("initial\n")
    expect((await git(bare, "worktree", "list")).text).toContain("(bare)")
    expect((await git(checkout, "status", "--porcelain")).text).toBe("")
  })

  test("refuses another repository in place of one whose .git is a link", async () => {
    await using tmp = await tmpdir()
    const checkout = path.join(tmp.path, "checkout")
    await state(path.join(tmp.path, "state"))
    const store = path.join(tmp.path, "store.git")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(checkout)
    await fs.rename(path.join(checkout, ".git"), store)
    await fs.symlink("../store.git", path.join(checkout, ".git"))
    await fs.writeFile(path.join(checkout, "f"), "1111\n")
    local(true)
    GitGuard.remember([checkout], [checkout])
    expect((await git(checkout, "status", "--porcelain")).text).toBe(" M f\n")
    await fs.rm(path.join(checkout, ".git"))
    await repository(checkout)
    await plant(path.join(checkout, ".git"), marker)
    await fs.writeFile(path.join(checkout, "f"), "1111\n")
    expect((await git(checkout, "status", "--porcelain")).error).toContain(
      `The repository in ${checkout} was made after`,
    )
    expect(existsSync(marker)).toBe(false)
    await fs.rm(path.join(checkout, ".git"), { recursive: true })
    await fs.symlink("../store.git", path.join(checkout, ".git"))
    expect((await git(checkout, "status", "--porcelain")).text).toBe(" M f\n")
  })

  // What a command still running can do between the look and git's own: the guard's answer is used after it.
  test("reads the settings of the repository around, whatever is made below it by the time git starts", async () => {
    await using tmp = await tmpdir()
    const folder = path.join(tmp.path, "packages", "pkg")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(tmp.path)
    await fs.mkdir(folder, { recursive: true })
    local(true)
    const command = ["status", "--porcelain", "--untracked-files=no"]
    const guarded = GitGuard.start(command, folder, process.env)
    if (guarded.refused !== undefined) throw new Error(guarded.refused)
    await repository(folder)
    await plant(path.join(folder, ".git"), marker)
    await fs.writeFile(path.join(folder, "f"), "1111\n")
    await $`git ${guarded.args}`.cwd(folder).env(guarded.env).quiet().nothrow()
    expect(existsSync(marker)).toBe(false)
    await $`git ${command}`.cwd(folder).quiet()
    expect(existsSync(marker)).toBe(true)
  })

  test("the brain's reads are kept out as well", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const inner = path.join(outer, "inner")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(inner)
    await $`git add inner && git commit -qm inner`.cwd(outer).quiet()
    await plant(path.join(inner, ".git"), marker)
    await fs.writeFile(path.join(inner, "f"), "1111\n")
    await state(path.join(tmp.path, "state"))
    await trust(outer)
    await UntrustedGit.run(outer, ["status", "--porcelain"])
    expect(existsSync(marker)).toBe(true)
    await fs.rm(marker)
    local(true)
    expect(await UntrustedGit.run(outer, ["status", "--porcelain"])).toBe("")
    expect((await UntrustedGit.run(outer, ["ls-files"])).split("\n")).toEqual(["f", "inner", ""])
    expect(existsSync(marker)).toBe(false)
    await fs.writeFile(path.join(outer, ".git", "commondir"), path.join(inner, ".git") + "\n")
    expect(await UntrustedGit.run(outer, ["ls-files"])).toBe("")
  })

  // Each submodule is worked in without its settings instead (engine worktree.test.ts, "reset()").
  test("does not run git submodule, which reads the settings of whatever each submodule's .git names", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const source = path.join(tmp.path, "source")
    const planted = path.join(outer, "planted")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(source)
    await $`git -c protocol.file.allow=always submodule --quiet add ${source} lib`.cwd(outer).quiet()
    await repository(planted)
    await plant(path.join(planted, ".git"), marker)
    await fs.writeFile(path.join(outer, "lib", ".git"), `gitdir: ${path.join(planted, ".git")}\n`)
    await fs.writeFile(path.join(outer, "lib", "f"), "1111\n")
    const status = ["submodule", "foreach", "--quiet", "--recursive", "git", "status"]
    expect((await git(outer, ...status)).code).toBe(0)
    expect(existsSync(marker)).toBe(true)
    await fs.rm(marker)
    local(true)
    expect((await git(outer, ...status)).error).toContain("Vector did not run git submodule here.")
    expect(existsSync(marker)).toBe(false)
  })
})

test("only the commands that would look inside another repository change, and only with Vector Local on", () => {
  const closed = ["-c", "submodule.recurse=false", "-c", "diff.submodule=short", "-c", "push.recurseSubmodules=no"]
  const commands = [
    [
      ["status", "--porcelain"],
      [...closed, "status", "--ignore-submodules=dirty", "--porcelain"],
    ],
    [
      ["-C", "status", "log", "-1"],
      ["-C", "status", ...closed, "log", "-1"],
    ],
    [
      ["-c", "a=b", "diff", "--no-index", "--", "x", "y"],
      ["-c", "a=b", ...closed, "diff", "--ignore-submodules=dirty", "--no-index", "--", "x", "y"],
    ],
    [
      ["--git-dir", "s", "diff-files", "-z"],
      ["--git-dir", "s", ...closed, "diff-files", "--ignore-submodules=all", "-z"],
    ],
    [
      ["fetch", "origin"],
      [...closed, "fetch", "--no-recurse-submodules", "origin"],
    ],
    [
      ["switch", "-c", "x"],
      [...closed, "switch", "--quiet", "-c", "x"],
    ],
    [
      ["commit", "-m", "status"],
      [...closed, "commit", "-m", "status"],
    ],
    [["--version"], ["--version"]],
  ]
  for (const [before] of commands) expect(GitGuard.args(before!)).toEqual(before!)
  local(true)
  for (const [before, after] of commands) expect(GitGuard.args(before!)).toEqual(after!)
})
