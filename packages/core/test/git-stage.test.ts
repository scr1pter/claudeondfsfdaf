import { expect, test } from "bun:test"
import { $ } from "bun"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { GitStage } from "@vectordevai/core/git-stage"
import { tmpdir } from "./fixture/tmpdir"

const id = ["-c", "user.name=T", "-c", "user.email=t"]
const env = { ...process.env, GIT_AUTHOR_DATE: "@1 +0000", GIT_COMMITTER_DATE: "@1 +0000" }

async function repository(at: string) {
  await $`git init -q ${at} && echo inner > ${path.join(at, "f")}`.quiet()
  await $`git add f && git ${id} commit -qm inner`.cwd(at).env(env).quiet()
}

/** Stages as a caller of the plan does, and returns the commands it ran. */
async function stage(cwd: string) {
  const print = (args: string[]) =>
    $`git ${args}`
      .cwd(cwd)
      .quiet()
      .then((done) => done.stdout)
  const plan = GitStage.plan(cwd, GitStage.names(await print(GitStage.FILES)))
  const commands = plan.commands(plan.folders.length ? await print(GitStage.INDEX) : Buffer.alloc(0))
  for (const command of commands) await $`git ${command.args} < ${command.stdin}`.cwd(cwd).quiet()
  return commands
}

const index = (cwd: string) => $`git ls-files --stage`.cwd(cwd).quiet().text()

test.skipIf(process.platform === "win32")("the plan leaves the index git add -A does", async () => {
  await using tmp = await tmpdir()
  const make = async (name: string) => {
    const root = path.join(tmp.path, name)
    const file = (name: string) => path.join(root, name)
    await $`git init -q ${root}`.quiet()
    await $`mkdir ${file("dir")} ${file("becomes-file")} ${file("linked-away")}`.quiet()
    for (const name of ["same", "changed", "gone", "mode", "[a]*?", "a\tb", "becomes-dir", "becomes-repo", "sparse"])
      await fs.writeFile(file(name), `${name}\n`)
    for (const name of ["dir/a", "dir/b", "becomes-file/x", "crlf", "linked-away/x"])
      await fs.writeFile(file(name), `${name}\n`)
    await fs.writeFile(file(".gitignore"), "ignored\nlinked-away\n")
    await fs.writeFile(file(".gitattributes"), "crlf text eol=crlf\n")
    for (const name of ["held", "held-gone", "held-files"]) await repository(file(name))
    await $`git add -A && git add -f linked-away/x && git ${id} commit -qm all`.cwd(root).env(env).quiet()
    await $`git update-index --skip-worktree sparse && rm sparse gone`.cwd(root).quiet()

    await fs.writeFile(file("changed"), "changed again\n")
    await fs.writeFile(file("[a]*?"), "glob\n")
    await fs.writeFile(file("a\tb"), "tab\n")
    await fs.writeFile(file("crlf"), "crlf\r\nmore\r\n")
    await fs.chmod(file("mode"), 0o755)
    await $`rm becomes-dir becomes-repo && mkdir becomes-dir && echo x > becomes-dir/x`.cwd(root).quiet()
    await $`rm -r becomes-file && echo x > becomes-file`.cwd(root).quiet()
    await repository(file("becomes-repo"))
    await repository(file("new-repo"))
    for (const name of ["dir", "linked-away"]) await $`mv ${file(name)} ${`${root}-${name}`}`.quiet()
    await $`ln -s same dir && ln -s same linked-away && echo x > ignored && mkdir new && echo x > new/x`
      .cwd(root)
      .quiet()
    await $`git ${id} commit -q --allow-empty -m next`.cwd(file("held")).env(env).quiet()
    await $`rm -rf held-gone held-files/.git`.cwd(root).quiet()
    return root
  }
  const added = await make("added")
  const planned = await make("planned")
  await $`git add -A`.cwd(added).quiet()
  await stage(planned)
  expect(await index(planned)).toBe(await index(added))
  expect(await index(planned)).toMatch(/^160000 .*\tbecomes-repo$/m)
  expect(await index(planned)).toMatch(/^120000 .*\tdir$/m)
  expect(await index(planned)).toMatch(/\tsparse$/m)
  // Nothing is left to do, so there is nothing to run.
  expect(await stage(planned)).toEqual([])
})

test.skipIf(process.platform === "win32")("staging runs nothing a repository inside names", async () => {
  await using tmp = await tmpdir()
  const outer = path.join(tmp.path, "outer")
  const inner = path.join(outer, "inner")
  const marker = path.join(tmp.path, "planted-ran")
  await repository(outer)
  await repository(inner)
  await $`git add inner && git ${id} commit -qm inner`.cwd(outer).quiet()
  await $`git config filter.x.clean ${`touch '${marker}'; cat`}`.cwd(inner).quiet()
  await fs.writeFile(path.join(inner, ".git", "info", "attributes"), "* filter=x\n")
  // As long as what is committed, so git has to read it to know that it changed.
  await fs.writeFile(path.join(inner, "f"), "other\n")
  await fs.writeFile(path.join(outer, "new"), "new\n")
  await stage(outer)
  expect(await index(outer)).toMatch(/\tnew$/m)
  expect(existsSync(marker)).toBe(false)
  // What this is about: `git add` does run it.
  await $`git add -A`.cwd(outer).quiet()
  expect(existsSync(marker)).toBe(true)
})

test.skipIf(process.platform !== "linux")("a name that is not text is staged by its bytes", async () => {
  await using tmp = await tmpdir()
  const make = async (name: string) => {
    const root = path.join(tmp.path, name)
    const file = (name: string) => Buffer.concat([Buffer.from(`${root}/`), Buffer.from(name, "latin1")])
    await $`git init -q ${root}`.quiet()
    await fs.mkdir(file("d\xe9"))
    await fs.mkdir(file("becomes-file\xe9"))
    for (const name of ["changed\xe9", "gone\xe9", "d\xe9/x", "becomes-file\xe9/x"])
      await fs.writeFile(file(name), name)
    await $`git add -A && git ${id} commit -qm all`.cwd(root).env(env).quiet()
    await fs.writeFile(file("changed\xe9"), "changed again")
    await fs.rm(file("gone\xe9"))
    await fs.writeFile(file("d\xe9/new\xe9"), "new")
    await fs.rm(file("becomes-file\xe9"), { recursive: true })
    await fs.writeFile(file("becomes-file\xe9"), "file")
    return root
  }
  const added = await make("added")
  const planned = await make("planned")
  await $`git add -A`.cwd(added).quiet()
  await stage(planned)
  expect(await index(planned)).toBe(await index(added))
  expect(await $`git status --porcelain`.cwd(planned).quiet().text()).not.toMatch(/^.[^ ]/m)
})

test.skipIf(process.platform === "win32")("a name git does not store is told from one it staged", async () => {
  await using tmp = await tmpdir()
  await $`git init -q ${tmp.path} && ln -s x ${path.join(tmp.path, ".gitmodules")}`.quiet()
  await fs.writeFile(path.join(tmp.path, "x"), "x\n")
  const ran = await $`git update-index --add -z --stdin < ${Buffer.from(".gitmodules\0x\0")}`.cwd(tmp.path).quiet()
  expect(ran.exitCode).toBe(0)
  expect(GitStage.refused(ran.stderr.toString())).toContain(".gitmodules")
  const fine = await $`git update-index --add -z --stdin < ${Buffer.from("x\0")}`.cwd(tmp.path).quiet()
  expect(GitStage.refused(fine.stderr.toString())).toBeUndefined()
})

test.skipIf(process.platform === "win32")(
  "a file staged without its filter is told from one that needed none",
  async () => {
    await using tmp = await tmpdir()
    await $`git init -q ${tmp.path}`.quiet()
    await fs.writeFile(path.join(tmp.path, ".gitattributes"), "x filter=gone\n")
    for (const name of ["x", "y"]) await fs.writeFile(path.join(tmp.path, name), "x\n")
    const ran = async (name: string) =>
      (
        await $`git update-index --add -z --stdin < ${Buffer.from(`${name}\0`)}`
          .cwd(tmp.path)
          .env({ ...process.env, ...GitStage.LANGUAGE })
          .quiet()
      ).stderr.toString()
    expect(GitStage.unfiltered(await ran("y"))).toBeUndefined()
    // git starts the first through a shell and the second itself.
    for (const program of ["no-such-program --it", "no-such-program"]) {
      await $`git config filter.gone.clean ${program}`.cwd(tmp.path).quiet()
      expect(GitStage.unfiltered(await ran("x"))).toStartWith(`Git did not find the program of the filter "${program}"`)
    }
    // A filter that fails for a reason of its own is the owner's to judge, as before.
    await $`git config filter.gone.clean "exit 3"`.cwd(tmp.path).quiet()
    expect(GitStage.unfiltered(await ran("x"))).toBeUndefined()
  },
)
