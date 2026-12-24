import { expect, test } from "bun:test"
import { $ } from "bun"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { UntrustedGit } from "@vectordevai/core/untrusted-git"
import { outsidePath, outsideRepository } from "@vectordevai/core/util/outside-repository"
import { tmpdir } from "../fixture/tmpdir"

// The engine's own git and rg run outside any sandbox. A command in one project may write a PATH folder there (an
// activated .venv/bin, node_modules/.bin), and the engine may work in another folder when it next starts one.
const linux = test.skipIf(process.platform === "win32")

// A computer of its own in `tmp`: every command may write its temporary folder and its home's package caches, and
// nothing else in it.
async function computer() {
  const tmp = await tmpdir()
  const before = { TMPDIR: process.env.TMPDIR, VECTOR_TEST_HOME: process.env.VECTOR_TEST_HOME }
  const place = (name: string) => path.join(tmp.path, name)
  await Promise.all(["tmp", "home"].map((name) => fs.mkdir(place(name))))
  Object.assign(process.env, { TMPDIR: place("tmp"), VECTOR_TEST_HOME: place("home") })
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
  await $`git -c user.name=Test -c user.email=test commit -q --allow-empty -m initial`
    .cwd(directory)
    .quiet()
  await fs.mkdir(bin, { recursive: true })
  await fs.writeFile(path.join(bin, "git"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
  return { directory, bin, PATH: [bin, process.env.PATH].join(path.delimiter) }
}

// As the engine starts git: by name, through the process service.
const version = (cwd: string, PATH: string) =>
  ChildProcessSpawner.use((spawner) =>
    spawner.string(ChildProcess.make("git", ["--version"], { cwd, env: { PATH }, extendEnv: true })),
  ).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)), Effect.runPromise)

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
