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
import { tmpdir } from "../fixture/tmpdir"

// The engine's own git and rg run outside any sandbox. A command in one project may write a PATH folder there (an
// activated .venv/bin, node_modules/.bin), and the engine may work in another folder when it next starts one.
const linux = test.skipIf(process.platform === "win32")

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
  await using tmp = await tmpdir()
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
  await using tmp = await tmpdir()
  const second = await project(tmp.path, "second", path.join(tmp.path, "planted-ran"))
  const home = path.join(tmp.path, "home")
  const installed = await project(home, ".local", path.join(tmp.path, "planted-ran"))
  const before = process.env.VECTOR_TEST_HOME
  process.env.VECTOR_TEST_HOME = home
  try {
    OpenFolders.add(home)
    expect(UntrustedGit.outside(second.directory, { PATH: installed.bin })).toBe(path.join(installed.bin, "git"))
    expect(UntrustedGit.outside(home, { PATH: installed.bin })).toBeUndefined()
  } finally {
    if (before === undefined) delete process.env.VECTOR_TEST_HOME
    else process.env.VECTOR_TEST_HOME = before
  }
})
