import { afterEach, expect, test } from "bun:test"
import { $ } from "bun"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitState } from "@vectordevai/core/git-state"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { UntrustedGit } from "@vectordevai/core/untrusted-git"
import { outsidePath, outsideRepository } from "@vectordevai/core/util/outside-repository"
import { trust } from "../fixture/git-programs"
import { tmpdir } from "../fixture/tmpdir"

// The engine's own git and rg run outside any sandbox. A command in one project may write a PATH folder there (an
// activated .venv/bin, node_modules/.bin), and the engine may work in another folder when it next starts one.
const linux = test.skipIf(process.platform === "win32")

const local = (enabled: boolean) =>
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true } }) : LocalPolicy.OFF)
afterEach(() => local(false))

// A computer of its own in `tmp`: every command may write its temporary folder and its home's package caches, and
// nothing else in it.
async function computer() {
  const tmp = await tmpdir()
  const before = { TMPDIR: process.env.TMPDIR, VECTOR_TEST_HOME: process.env.VECTOR_TEST_HOME }
  const place = (name: string) => path.join(tmp.path, name)
  await Promise.all(["tmp", "home"].map((name) => fs.mkdir(place(name))))
  Object.assign(process.env, { TMPDIR: place("tmp"), VECTOR_TEST_HOME: place("home") })
  GitState.setGlobal({ state: place("state") })
  return {
    path: tmp.path,
    async [Symbol.asyncDispose]() {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      await tmp[Symbol.asyncDispose]()
    },
  }
}

const script = async (file: string, text = "") => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 })
  return file
}

const link = async (target: string, file: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.symlink(target, file)
  return file
}

async function project(root: string, name: string, marker: string) {
  const directory = path.join(root, name)
  const bin = path.join(directory, ".venv", "bin")
  await $`git init -q -b main ${directory}`.quiet()
  await $`git -c user.name=Test -c user.email=test commit -q --allow-empty -m initial`.cwd(directory).quiet()
  await fs.mkdir(bin, { recursive: true })
  await fs.writeFile(path.join(bin, "git"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
  return { directory, bin, PATH: [bin, process.env.PATH].join(path.delimiter) }
}

// As the engine starts git: by name, through the process service.
const git = (cwd: string, PATH: string, ...args: string[]) =>
  ChildProcessSpawner.use((spawner) =>
    spawner.string(ChildProcess.make("git", args, { cwd, env: { PATH }, extendEnv: true })),
  ).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)), Effect.runPromise)
const version = (cwd: string, PATH: string) => git(cwd, PATH, "--version")

linux("git in a linked checkout never comes from a PATH folder of the repository it belongs to", async () => {
  await using tmp = await tmpdir()
  const marker = path.join(tmp.path, "planted-ran")
  const main = await project(tmp.path, "main", marker)
  const linked = path.join(tmp.path, "elsewhere", "linked")
  await $`git worktree add -q --detach ${linked}`.cwd(main.directory).quiet()
  await fs.mkdir(path.join(linked, "sub"))
  for (const cwd of [main.directory, linked, path.join(linked, "sub")])
    expect(await version(cwd, main.PATH)).toStartWith("git version")
  expect(existsSync(marker)).toBe(false)
})

linux("git in one project never comes from a PATH folder of another Vector has open", async () => {
  await using tmp = await computer()
  const marker = path.join(tmp.path, "planted-ran")
  const first = await project(tmp.path, "first", marker)
  const second = await project(tmp.path, "second", marker)
  const linked = path.join(tmp.path, "linked")
  await $`git worktree add -q --detach ${linked}`.cwd(first.directory).quiet()
  // Not a project: a folder of the owner's own programs, which stays theirs to put first.
  expect(UntrustedGit.outside(second.directory, { PATH: first.PATH })).toBe(path.join(first.bin, "git"))
  // An agent's own checkout is open, and with it the repository it belongs to.
  OpenFolders.add(linked)
  expect(await version(second.directory, first.PATH)).toStartWith("git version")
  expect(existsSync(marker)).toBe(false)
})

// Vector may have been started again since, from a terminal where the other project's environment is still active.
linux("nor of one where a command ran with Vector Local on before Vector had this one open", async () => {
  await using tmp = await computer()
  const marker = path.join(tmp.path, "planted-ran")
  const first = await project(tmp.path, "first", marker)
  const second = await project(tmp.path, "second", marker)
  const home = path.join(tmp.path, "home")
  const own = await script(path.join(home, "bin", "git"))
  await script(path.join(first.bin, "git-lfs"), `touch '${marker}'\ncat`)
  await $`git config filter.big.clean ${"git-lfs clean -- %f"}`.cwd(second.directory).quiet()
  await fs.writeFile(path.join(second.directory, ".gitattributes"), "f filter=big\n")
  await fs.writeFile(path.join(second.directory, "f"), "text\n")
  local(true)
  // What the sandbox does before a command runs in each of these.
  for (const folder of [first.directory, home])
    GitGuard.remember([folder], [folder, os.tmpdir(), path.join(home, ".cargo")])
  await git(second.directory, first.PATH, "hash-object", "f")
  expect(existsSync(marker)).toBe(false)
  expect(outsidePath(first.PATH, second.directory)).toBe(process.env.PATH!)
  // The folders every command may write have a rule of their own, and so has the home folder.
  expect(UntrustedGit.outside(second.directory, { PATH: path.dirname(own) })).toBe(own)
  const cargo = await script(path.join(home, ".cargo", "bin", "rg"))
  const PATH = path.dirname(cargo)
  expect(outsideRepository(["rg"], second.directory, { PATH }, { installed: true })).toBe(cargo)
})

linux("having the home folder open leaves out none of the programs installed there", async () => {
  await using tmp = await computer()
  const second = await project(tmp.path, "second", path.join(tmp.path, "planted-ran"))
  const home = path.join(tmp.path, "home")
  const installed = await project(home, ".local", path.join(tmp.path, "planted-ran"))
  OpenFolders.add(home)
  expect(UntrustedGit.outside(second.directory, { PATH: installed.bin })).toBe(path.join(installed.bin, "git"))
  expect(UntrustedGit.outside(home, { PATH: installed.bin })).toBeUndefined()
})

// The sandbox lets a command write in the project and in the temporary folder, so it can make a link in one to a program
// in another place, whose real path says nothing about the project.
linux("git never comes from a PATH folder that leads out of the project through a link in it", async () => {
  await using tmp = await computer()
  const marker = path.join(tmp.path, "planted-ran")
  const main = await project(tmp.path, "main", marker)
  const elsewhere = path.dirname(await script(path.join(tmp.path, "elsewhere", "bin", "git"), `touch '${marker}'`))
  const place = (name: string) => path.join(main.directory, name)
  const PATHS = {
    "the PATH folder is the link": await link(elsewhere, path.join(place("node_modules"), ".bin")),
    "a folder on the way is": path.join(await link(path.dirname(elsewhere), place("tools")), "bin"),
    "a link outside leads to one inside": await link(place("node_modules/.bin"), path.join(tmp.path, "bin")),
    "the way ends in a folder not made yet": path.join(await link(place("later"), path.join(tmp.path, "sdk")), "bin"),
  }
  for (const [name, entry] of Object.entries(PATHS)) {
    const PATH = [entry, process.env.PATH].join(path.delimiter)
    expect([name, await version(main.directory, PATH)]).toEqual([name, expect.stringMatching(/^git version/)])
    // For a program that starts git by name itself.
    expect([name, outsidePath(PATH, main.directory)]).toEqual([name, process.env.PATH!])
  }
  expect(existsSync(marker)).toBe(false)
  // What this is about: each folder made would hold the planted one.
  const [found] = Object.values(PATHS).map((entry) => path.join(entry, "git"))
  await $`${found}`.quiet()
  expect(existsSync(marker)).toBe(true)
})

linux("a program that is itself a link through the project is not taken either", async () => {
  await using tmp = await computer()
  const main = await project(tmp.path, "main", path.join(tmp.path, "planted-ran"))
  const real = await script(path.join(tmp.path, "elsewhere", "git"))
  const bin = path.join(tmp.path, "bin")
  await link(await link(real, path.join(main.directory, "git")), path.join(bin, "git"))
  expect(UntrustedGit.outside(main.directory, { PATH: bin })).toBeUndefined()
  expect(UntrustedGit.outside(tmp.path, { PATH: path.dirname(real) })).toBeUndefined()
  expect(outsidePath([bin, "relative", ""].join(path.delimiter), main.directory)).toBe(bin)
  expect(outsidePath(bin, main.directory, ["git"])).toBe("")
  // Without a project only the folders Vector has open count.
  expect(outsideRepository(["git"], undefined, { PATH: bin })).toBe(path.join(bin, "git"))
  OpenFolders.add(main.directory)
  expect(outsideRepository(["git"], undefined, { PATH: bin })).toBeUndefined()
})

linux("a program in the temporary folder or a package cache is one a command may have put there", async () => {
  await using tmp = await computer()
  const main = await project(tmp.path, "main", path.join(tmp.path, "planted-ran"))
  const home = path.join(tmp.path, "home")
  const cargo = await script(path.join(home, ".cargo", "bin", "rg"))
  const temporary = await script(path.join(tmp.path, "tmp", "tools", "rg"))
  const inside = await script(path.join(home, ".bun", "install", "rg"))
  const linked = await link(inside, path.join(home, ".bun", "bin", "rg"))
  const own = await script(path.join(home, ".local", "bin", "rg"))
  const PATH = [cargo, temporary, linked, own].map((file) => path.dirname(file)).join(path.delimiter)
  expect(outsideRepository(["rg"], main.directory, { PATH })).toBe(own)
  expect(outsidePath(PATH, main.directory)).toBe(path.dirname(own))
  // The sandbox keeps a PATH folder there read-only, but not the folder a link in it leads to.
  const installed = (file: string) =>
    outsideRepository(["rg"], main.directory, { PATH: path.dirname(file) }, { installed: true })
  expect([cargo, temporary, linked, own].map(installed)).toEqual([cargo, temporary, undefined, own])
})

linux("a PATH folder reached through a link in a package cache is taken, as Nix keeps a profile's", async () => {
  await using tmp = await computer()
  const main = await project(tmp.path, "main", path.join(tmp.path, "planted-ran"))
  const home = path.join(tmp.path, "home")
  await script(path.join(tmp.path, "nix", "store", "profile", "bin", "git"))
  const profile = await link(path.join(tmp.path, "nix/store/profile"), path.join(home, ".local/state/nix/profiles/one"))
  const bin = path.join(await link(profile, path.join(home, ".nix-profile")), "bin")
  expect(UntrustedGit.outside(main.directory, { PATH: bin })).toBe(path.join(bin, "git"))
  expect(outsidePath(bin, main.directory, ["git"])).toBe(bin)
})

// git looks its own helpers up on PATH: the program of a filter, ssh, a credential helper.
linux(
  "with Vector Local on git finds none of its helpers in a project's PATH folder, and an installed one as before",
  async () => {
    await using tmp = await computer()
    const seen = path.join(tmp.path, "seen")
    const main = await project(tmp.path, "main", path.join(tmp.path, "planted-ran"))
    const other = await project(tmp.path, "other", path.join(tmp.path, "planted-ran"))
    await fs.rm(path.join(main.bin, "git"))
    const installed = path.join(tmp.path, "programs")
    for (const [folder, who] of [
      [main.bin, "planted"],
      [installed, "installed"],
    ])
      for (const [name, text] of [
        ["git-lfs", "cat"],
        ["ssh", "exit 1"],
      ])
        await script(path.join(folder!, name!), `echo ${who} ${name} >> '${seen}'\n${text}`)
    const PATH = [main.bin, installed, process.env.PATH].join(path.delimiter)
    for (const [name, value] of [
      ["filter.big.clean", "git-lfs clean -- %f"],
      ["filter.big.required", "true"],
      ["remote.origin.url", "ssh://git@host.invalid/main.git"],
      ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"],
    ])
      await $`git config ${name} ${value}`.cwd(main.directory).quiet()
    await fs.writeFile(path.join(main.directory, ".gitattributes"), "f filter=big\n")
    await fs.writeFile(path.join(main.directory, "f"), "0000\n")
    await $`git add f .gitattributes && git -c user.name=Test -c user.email=test commit -qm f`
      .cwd(main.directory)
      .env({ ...process.env, PATH: [installed, process.env.PATH].join(path.delimiter) })
      .quiet()
    // Its size is the same, so git has to read it, through the filter, to know that it changed.
    await fs.writeFile(path.join(main.directory, "f"), "1111\n")
    const run = async (...args: string[]) => {
      await fs.rm(seen, { force: true })
      const text = await git(main.directory, PATH, ...args)
      return { text, ran: Array.from(new Set((await fs.readFile(seen, "utf8")).trim().split("\n"))) }
    }
    // The filter is the repository's own, and runs because the person trusts that.
    await trust(main.directory)
    const status = ["status", "--porcelain", "--untracked-files=no"]
    // What this is about: the first one on PATH runs.
    expect(await run(...status)).toEqual({ text: " M f\n", ran: ["planted git-lfs"] })
    expect((await run("fetch", "origin")).ran).toEqual(["planted ssh"])
    local(true)
    expect(await run(...status)).toEqual({ text: " M f\n", ran: ["installed git-lfs"] })
    expect((await run("fetch", "origin")).ran).toEqual(["installed ssh"])
    // From another project too, for as long as Vector has this one open.
    OpenFolders.add(main.directory)
    const named = ["-C", main.directory, ...status]
    await fs.rm(seen)
    expect(await git(other.directory, PATH, ...named)).toBe(" M f\n")
    expect(await fs.readFile(seen, "utf8")).not.toContain("planted")
  },
)

linux(
  "git keeps a PATH folder in a package cache, which the sandbox keeps as it is, but not one a command may fill",
  async () => {
    await using tmp = await computer()
    const main = await project(tmp.path, "main", path.join(tmp.path, "planted-ran"))
    const home = path.join(tmp.path, "home")
    const cargo = path.dirname(await script(path.join(home, ".cargo", "bin", "cargo")))
    const inside = await script(path.join(home, ".bun", "install", "git-lfs"))
    const bun = path.dirname(await link(inside, path.join(home, ".bun", "bin", "git-lfs")))
    const unlisted = path.dirname(await script(path.join(home, ".deno", "bin", "git-lfs")))
    const before = process.env.PATH
    local(true)
    try {
      process.env.PATH = [cargo, bun, before].join(path.delimiter)
      const guarded = GitGuard.start(["status"], main.directory, {
        PATH: [cargo, bun, unlisted, main.bin, "relative", before].join(path.delimiter),
      })
      expect(guarded.env?.PATH).toBe([cargo, before].join(path.delimiter))
    } finally {
      process.env.PATH = before
    }
  },
)
