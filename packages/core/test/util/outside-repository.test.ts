import { afterEach, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { outsideRepository } from "@vectordevai/core/util/outside-repository"
import { tmpdir } from "../fixture/tmpdir"

// No program in the temporary folder is taken (SharedFolders), so each test names one beside its programs.
// Windows calls it TEMP.
const variable = process.platform === "win32" ? "TEMP" : "TMPDIR"
const temporary = process.env[variable]
afterEach(() => {
  delete process.env[variable]
  if (temporary !== undefined) process.env[variable] = temporary
})

test("looks past a PATH entry it cannot search to the program further along", async () => {
  await using tmp = await tmpdir()
  process.env[variable] = path.join(tmp.path, "tmp")
  const cwd = path.join(tmp.path, "repo")
  const tools = path.join(tmp.path, "tools")
  const file = path.join(tmp.path, "a-file")
  await fs.mkdir(path.join(cwd, ".git"), { recursive: true })
  await fs.mkdir(tools)
  await fs.writeFile(file, "")
  await fs.writeFile(path.join(tools, "git"), "#!/bin/sh\n", { mode: 0o755 })
  const find = (...entries: string[]) => outsideRepository(["git"], cwd, { PATH: entries.join(path.delimiter) })

  expect(find(file, tools)).toBe(path.join(tools, "git"))
  expect(find(path.join(tmp.path, "missing"), tools)).toBe(path.join(tools, "git"))
  expect(find(file)).toBeUndefined()
  if (process.platform === "win32") return

  const locked = path.join(tmp.path, "locked")
  await fs.mkdir(locked, { mode: 0o000 })
  const past = find(locked, tools)
  // Opened again before the check, so an ordinary user can delete the temporary folder however the check ends.
  await fs.chmod(locked, 0o700)
  expect(past).toBe(path.join(tools, "git"))
  // Root may enter a folder of any mode, so a link to itself stands in for one it cannot: that fails for root too.
  const loop = path.join(tmp.path, "loop")
  await fs.symlink(loop, loop)
  await expect(fs.stat(path.join(loop, "git"))).rejects.toMatchObject({ code: "ELOOP" })
  expect(find(loop, tools)).toBe(path.join(tools, "git"))
})

test("a .git it cannot read does not stop the lookup, and the repository above it still counts", async () => {
  if (process.platform === "win32") return
  await using tmp = await tmpdir()
  process.env[variable] = path.join(tmp.path, "tmp")
  const cwd = path.join(tmp.path, "repo", "nested")
  const inside = path.join(tmp.path, "repo", "bin")
  const tools = path.join(tmp.path, "tools")
  await fs.mkdir(path.join(tmp.path, "repo", ".git"), { recursive: true })
  for (const dir of [cwd, inside, tools]) await fs.mkdir(dir)
  for (const dir of [inside, tools]) await fs.writeFile(path.join(dir, "git"), "#!/bin/sh\n", { mode: 0o755 })
  await fs.symlink(path.join(cwd, ".git"), path.join(cwd, ".git"))

  expect(outsideRepository(["git"], cwd, { PATH: [inside, tools].join(path.delimiter) })).toBe(path.join(tools, "git"))
})
