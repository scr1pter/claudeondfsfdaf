import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { SharedFolders } from "@vectordevai/core/util/shared-folders"
import { WorkTree } from "@vectordevai/core/util/work-tree"
import { tmpdir } from "../fixture/tmpdir"

test("a decision sees each path once, and the next one sees what changed since", async () => {
  await using tmp = await tmpdir()
  const file = path.join(tmp.path, "config")
  const before = WorkTree.once(() => WorkTree.read(file))
  await Bun.write(file, "first")
  const first = WorkTree.once(() => WorkTree.read(file))
  await Bun.write(file, "second")
  const second = WorkTree.once(() => [WorkTree.read(file), WorkTree.once(() => WorkTree.read(file))])
  await fs.rm(file)
  expect([before, first, second]).toEqual([undefined, "first", ["second", "second"]])
  expect([WorkTree.once(() => WorkTree.stat(file)), WorkTree.read(file)]).toEqual([undefined, undefined])
})

test("a decision that throws leaves nothing seen behind", async () => {
  await using tmp = await tmpdir()
  const file = path.join(tmp.path, "config")
  expect(() =>
    WorkTree.once(() => {
      throw new Error(String(WorkTree.entry(file)))
    }),
  ).toThrow("undefined")
  await Bun.write(file, "made")
  expect(WorkTree.entry(file)?.isFile()).toBe(true)
  expect(WorkTree.once(() => WorkTree.entry(file))?.isFile()).toBe(true)
})

test("the package caches are named by where each really lies, made or not", async () => {
  await using tmp = await tmpdir()
  const home = path.join(tmp.path, "home")
  const elsewhere = path.join(tmp.path, "elsewhere")
  await Promise.all(
    [".cargo", path.join(".local", "state")].map((name) => fs.mkdir(path.join(home, name), { recursive: true })),
  )
  await fs.mkdir(path.join(elsewhere, "pkg", "mod"), { recursive: true })
  await fs.symlink(elsewhere, path.join(home, "go"), process.platform === "win32" ? "junction" : "dir")
  const real = (...parts: string[]) => WorkTree.real(path.join(...parts))
  const found = SharedFolders.all(home)
  expect(found).toContain(real(home, ".cargo"))
  expect(found).toContain(real(home, ".local", "state"))
  expect(found).toContain(real(elsewhere, "pkg", "mod"))
  expect(found).toContain(path.join(home, ".npm"))
  expect(found).toHaveLength(SharedFolders.all(path.join(tmp.path, "none")).length)
  // The next look finds what was made since.
  await fs.symlink(elsewhere, path.join(home, ".npm"), process.platform === "win32" ? "junction" : "dir")
  expect(SharedFolders.all(home)).toContain(real(elsewhere))
})

test("a file lies among folders where it lies within one of them", () => {
  const root = path.parse(process.cwd()).root
  const folders = [path.join(root, "work", "a"), path.join(root, "work", "a", "..b"), path.join(root, "Other", "c")]
  const files = [
    ...folders,
    root,
    path.join(root, "work"),
    path.join(root, "work", "a", "deep", "file"),
    path.join(root, "work", "ab"),
    path.join(root, "work", "a.txt"),
    path.join(root, "work", "..b"),
    path.join(root, "work", "a") + path.sep,
    path.join(root, "WORK", "A", "file"),
    path.join(root, "other", "c", "file"),
    ...(process.platform === "win32" ? ["Q:\\work\\a", "\\\\server\\share\\work\\a"] : []),
  ]
  for (const held of [folders, [root], []]) {
    const among = WorkTree.among(held)
    expect(files.map((file) => [file, among(file)])).toEqual(
      files.map((file) => [file, held.some((folder) => WorkTree.within(file, folder))]),
    )
  }
})
