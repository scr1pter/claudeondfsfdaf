import { describe, test, expect } from "bun:test"
import { Effect, FileSystem } from "effect"
import { LayerNodePlatform } from "@vectordevai/core/effect/app-node-platform"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { testEffect } from "../lib/effect"
import path from "path"
import fs from "fs/promises"
import os from "os"

const live = LayerNode.compile(LayerNode.group([FSUtil.node, LayerNodePlatform.filesystem]))
const { effect: it } = testEffect(live)

describe("FSUtil", () => {
  describe("isDir", () => {
    it(
      "returns true for directories",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        expect(yield* fs.isDir(tmp)).toBe(true)
      }),
    )

    it(
      "returns false for files",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "test.txt")
        yield* filesys.writeFileString(file, "hello")
        expect(yield* fs.isDir(file)).toBe(false)
      }),
    )

    it(
      "returns false for non-existent paths",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        expect(yield* fs.isDir("/tmp/nonexistent-" + Math.random())).toBe(false)
      }),
    )
  })

  describe("isFile", () => {
    it(
      "returns true for files",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "test.txt")
        yield* filesys.writeFileString(file, "hello")
        expect(yield* fs.isFile(file)).toBe(true)
      }),
    )

    it(
      "returns false for directories",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        expect(yield* fs.isFile(tmp)).toBe(false)
      }),
    )
  })

  describe("readFileStringSafe", () => {
    it(
      "returns file contents when file exists",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "exists.txt")
        yield* filesys.writeFileString(file, "hello")

        const result = yield* fs.readFileStringSafe(file)
        expect(result).toBe("hello")
      }),
    )

    it(
      "returns undefined for missing file (NotFound)",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()

        const result = yield* fs.readFileStringSafe(path.join(tmp, "does-not-exist.txt"))
        expect(result).toBeUndefined()
      }),
    )
  })

  describe("readJson / writeJson", () => {
    it(
      "round-trips JSON data",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "data.json")
        const data = { name: "test", count: 42, nested: { ok: true } }

        yield* fs.writeJson(file, data)
        const result = yield* fs.readJson(file)

        expect(result).toEqual(data)
      }),
    )

    it(
      "fails invalid JSON through the error channel",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "broken.json")
        yield* filesys.writeFileString(file, "{")

        const result = yield* fs.readJson(file).pipe(Effect.catch((error) => Effect.succeed(error)))

        expect(result).toHaveProperty("_tag", "FileSystemError")
      }),
    )
  })

  describe("ensureDir", () => {
    it(
      "creates nested directories",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const nested = path.join(tmp, "a", "b", "c")

        yield* fs.ensureDir(nested)

        const info = yield* filesys.stat(nested)
        expect(info.type).toBe("Directory")
      }),
    )

    it(
      "is idempotent",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const dir = path.join(tmp, "existing")
        yield* filesys.makeDirectory(dir)

        yield* fs.ensureDir(dir)

        const info = yield* filesys.stat(dir)
        expect(info.type).toBe("Directory")
      }),
    )
  })

  describe("writeWithDirs", () => {
    it(
      "creates parent directories if missing",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "deep", "nested", "file.txt")

        yield* fs.writeWithDirs(file, "hello")

        expect(yield* filesys.readFileString(file)).toBe("hello")
      }),
    )

    it(
      "writes directly when parent exists",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "direct.txt")

        yield* fs.writeWithDirs(file, "world")

        expect(yield* filesys.readFileString(file)).toBe("world")
      }),
    )

    it(
      "writes Uint8Array content",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "binary.bin")
        const content = new Uint8Array([0x00, 0x01, 0x02, 0x03])

        yield* fs.writeWithDirs(file, content)

        const result = yield* filesys.readFile(file)
        expect(new Uint8Array(result)).toEqual(content)
      }),
    )
  })

  describe("findUp", () => {
    it(
      "finds target in start directory",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        yield* filesys.writeFileString(path.join(tmp, "target.txt"), "found")

        const result = yield* fs.findUp("target.txt", tmp)
        expect(result).toEqual([path.join(tmp, "target.txt")])
      }),
    )

    it(
      "finds target in parent directories",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        yield* filesys.writeFileString(path.join(tmp, "marker"), "root")
        const child = path.join(tmp, "a", "b")
        yield* filesys.makeDirectory(child, { recursive: true })

        const result = yield* fs.findUp("marker", child, tmp)
        expect(result).toEqual([path.join(tmp, "marker")])
      }),
    )

    it(
      "returns empty array when not found",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const result = yield* fs.findUp("nonexistent", tmp, tmp)
        expect(result).toEqual([])
      }),
    )
  })

  describe("up", () => {
    it(
      "finds multiple targets walking up",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        yield* filesys.writeFileString(path.join(tmp, "a.txt"), "a")
        yield* filesys.writeFileString(path.join(tmp, "b.txt"), "b")
        const child = path.join(tmp, "sub")
        yield* filesys.makeDirectory(child)
        yield* filesys.writeFileString(path.join(child, "a.txt"), "a-child")

        const result = yield* fs.up({ targets: ["a.txt", "b.txt"], start: child, stop: tmp })

        expect(result).toContain(path.join(child, "a.txt"))
        expect(result).toContain(path.join(tmp, "a.txt"))
        expect(result).toContain(path.join(tmp, "b.txt"))
      }),
    )
  })

  describe("glob", () => {
    it(
      "finds files matching pattern",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        yield* filesys.writeFileString(path.join(tmp, "a.ts"), "a")
        yield* filesys.writeFileString(path.join(tmp, "b.ts"), "b")
        yield* filesys.writeFileString(path.join(tmp, "c.json"), "c")

        const result = yield* fs.glob("*.ts", { cwd: tmp })
        expect(result.sort()).toEqual(["a.ts", "b.ts"])
      }),
    )

    it(
      "supports absolute paths",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        yield* filesys.writeFileString(path.join(tmp, "file.txt"), "hello")

        const result = yield* fs.glob("*.txt", { cwd: tmp, absolute: true })
        expect(result).toEqual([path.join(tmp, "file.txt")])
      }),
    )
  })

  describe("globMatch", () => {
    it(
      "matches patterns",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        expect(fs.globMatch("*.ts", "foo.ts")).toBe(true)
        expect(fs.globMatch("*.ts", "foo.json")).toBe(false)
        expect(fs.globMatch("src/**", "src/a/b.ts")).toBe(true)
      }),
    )
  })

  describe("globUp", () => {
    it(
      "finds files walking up directories",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        yield* filesys.writeFileString(path.join(tmp, "root.md"), "root")
        const child = path.join(tmp, "a", "b")
        yield* filesys.makeDirectory(child, { recursive: true })
        yield* filesys.writeFileString(path.join(child, "leaf.md"), "leaf")

        const result = yield* fs.globUp("*.md", child, tmp)
        expect(result).toContain(path.join(child, "leaf.md"))
        expect(result).toContain(path.join(tmp, "root.md"))
      }),
    )

    it(
      "lists the files of a folder by name, the nearest folder first",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const child = path.join(tmp, "child")
        yield* filesys.makeDirectory(child)
        const names = ["f", "b", "h", "d", "a", "g", "c", "e"].map((name) => `${name}.md`)
        yield* Effect.forEach([tmp, child], (folder) =>
          Effect.forEach(names, (name) => filesys.writeFileString(path.join(folder, name), name)),
        )

        expect(yield* fs.globUp("*.md", child, tmp)).toEqual(
          [child, tmp].flatMap((folder) => names.toSorted().map((name) => path.join(folder, name))),
        )
      }),
    )

    it(
      "stops at the folder it is given, however that is written",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = path.resolve(yield* filesys.makeTempDirectoryScoped())
        const repository = path.join(tmp, "repository")
        const child = path.join(repository, "child")
        yield* filesys.makeDirectory(child, { recursive: true })
        yield* Effect.forEach([tmp, repository], (folder) =>
          filesys.writeFileString(path.join(folder, "notes.md"), "notes"),
        )
        const inside = [path.join(repository, "notes.md")]
        // As git prints a folder on Windows, with a slash at its end, and by a longer way.
        for (const stop of [repository.replaceAll("\\", "/"), `${repository}/`, `${child}/..`]) {
          expect(yield* fs.globUp("*.md", child, stop)).toEqual(inside)
          expect(yield* fs.findUp("notes.md", child, stop)).toEqual(inside)
          expect(yield* fs.up({ targets: ["notes.md"], start: child, stop })).toEqual(inside)
        }
      }),
    )

    it(
      "leaves out what it is told to skip, and what lies behind it",
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = path.resolve(yield* filesys.makeTempDirectoryScoped())
        const child = path.join(tmp, "child")
        for (const folder of ["child", "own", "other"]) {
          yield* filesys.makeDirectory(path.join(tmp, folder))
          yield* filesys.writeFileString(path.join(tmp, folder, "notes.md"), "notes")
        }
        yield* filesys.writeFileString(path.join(tmp, "notes.md"), "notes")
        const own = path.join(tmp, "own", "notes.md")
        const skip = (file: string) => FSUtil.contains(path.join(tmp, "other"), path.resolve(file))
        for (const pattern of ["*/notes.md", "**/own/*.md", "{own,other}/notes.md", "o*/notes.md"])
          expect({ pattern, found: yield* fs.globUp(pattern, tmp, tmp, skip) }).toMatchObject({
            pattern,
            found: pattern === "*/notes.md" ? [path.join(child, "notes.md"), own] : [own],
          })
        for (const pattern of ["other/notes.md", "other/*.md", "own/../other/*.md"])
          expect({ pattern, found: yield* fs.globUp(pattern, tmp, tmp, skip) }).toEqual({ pattern, found: [] })
        const nearest = (file: string) => file === path.join(child, "notes.md")
        const above = [path.join(tmp, "notes.md")]
        expect(yield* fs.findUp("notes.md", child, tmp, nearest)).toEqual(above)
        expect(yield* fs.up({ targets: ["notes.md"], start: child, stop: tmp, skip: nearest })).toEqual(above)
        expect(yield* fs.globUp("notes.md", child, tmp, nearest)).toEqual(above)
      }),
    )
  })

  describe("built-in passthrough", () => {
    it(
      "exists works",
      Effect.gen(function* () {
        yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "exists.txt")
        yield* filesys.writeFileString(file, "yes")

        expect(yield* filesys.exists(file)).toBe(true)
        expect(yield* filesys.exists(file + ".nope")).toBe(false)
      }),
    )

    it(
      "remove works",
      Effect.gen(function* () {
        yield* FSUtil.Service
        const filesys = yield* FileSystem.FileSystem
        const tmp = yield* filesys.makeTempDirectoryScoped()
        const file = path.join(tmp, "delete-me.txt")
        yield* filesys.writeFileString(file, "bye")

        yield* filesys.remove(file)

        expect(yield* filesys.exists(file)).toBe(false)
      }),
    )
  })

  describe("pure helpers", () => {
    test("mimeType returns correct types", () => {
      expect(FSUtil.mimeType("file.json")).toBe("application/json")
      expect(FSUtil.mimeType("image.png")).toBe("image/png")
      expect(FSUtil.mimeType("unknown.qzx")).toBe("application/octet-stream")
    })

    test("contains checks path containment", () => {
      expect(FSUtil.contains("/a/b", "/a/b/c")).toBe(true)
      expect(FSUtil.contains("/a/b", "/a/b")).toBe(true)
      expect(FSUtil.contains("/a/b", "/a/c")).toBe(false)
      expect(FSUtil.contains("/a/b", "/a/bad")).toBe(false)
      if (process.platform === "win32") expect(FSUtil.contains("C:\\a", "D:\\b")).toBe(false)
    })

    test("relativePath is path.relative, asked once or again", () => {
      const names = [
        ...[
          "/",
          "/a",
          "/a/",
          "/a/b",
          "/a/../b",
          "/a//b",
          "/A/b",
          "",
          ".",
          "..",
          "b",
          "a/b",
          "//srv/share/a",
          "\\\\srv\\share",
        ],
        ...[
          "C:",
          "C:\\",
          "C:\\a",
          "c:\\A\\b",
          "C:/a/b",
          "C:a",
          "D:\\a",
          "\\a\\b",
          process.cwd(),
          path.join(process.cwd(), "a"),
        ],
      ]
      for (const from of [...names, ...names])
        for (const to of names)
          expect({ from, to, is: FSUtil.relativePath(from, to) }).toEqual({ from, to, is: path.relative(from, to) })
    })

    test("within finds a path under every spelling of a root", async () => {
      const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vector-within-")))
      const linkType = process.platform === "win32" ? "junction" : "dir"
      try {
        const root = path.join(base, "root")
        const outside = path.join(base, "outside")
        await fs.mkdir(root)
        await fs.mkdir(outside)
        await fs.symlink(root, path.join(base, "alias"), linkType)
        await fs.symlink(outside, path.join(root, "away"), linkType)
        await fs.symlink(path.join(root, "away"), path.join(base, "chain"), linkType)

        expect(FSUtil.within([root], path.join(root, "a.json"))).toBe(path.join(root, "a.json"))
        // Another spelling of the root, a link of the root's own that points out, and a link to that link.
        expect(FSUtil.within([root], path.join(base, "alias", "a.json"))).toBe(path.join(root, "a.json"))
        expect(FSUtil.within([root], path.join(base, "alias", "away", "a.json"))).toBe(
          path.join(root, "away", "a.json"),
        )
        expect(FSUtil.within([root], path.join(base, "chain", "a.json"))).toBe(path.join(root, "away", "a.json"))
        expect(FSUtil.within([root], path.join(outside, "a.json"))).toBeUndefined()
        expect(FSUtil.within([root], path.join(base, "alias", "..", "outside", "a.json"))).toBeUndefined()
      } finally {
        await fs.rm(base, { recursive: true, force: true })
      }
    })

    test("writableInside allows only a plain file that really lands inside the root", async () => {
      const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vector-writable-")))
      const linkType = process.platform === "win32" ? "junction" : "dir"
      try {
        const root = path.join(base, "root")
        const outside = path.join(base, "outside")
        await fs.mkdir(path.join(root, "inner"), { recursive: true })
        await fs.mkdir(outside)
        await fs.writeFile(path.join(root, "plain.json"), "{}")
        await fs.writeFile(path.join(outside, "victim.json"), "{}")
        await fs.symlink(outside, path.join(root, "away"), linkType)
        await fs.symlink(path.join(root, "inner"), path.join(root, "here"), linkType)
        await fs.symlink(root, path.join(base, "alias"), linkType)
        await fs.link(path.join(outside, "victim.json"), path.join(root, "hard.json"))

        expect(FSUtil.writableInside(root, path.join(root, "plain.json"))).toBe(true)
        expect(FSUtil.writableInside(root, path.join(root, "new.json"))).toBe(true)
        expect(FSUtil.writableInside(root, path.join(root, "here", "new.json"))).toBe(true)
        expect(FSUtil.writableInside(path.join(base, "alias"), path.join(root, "plain.json"))).toBe(true)
        expect(FSUtil.writableInside(root, path.join(base, "alias", "plain.json"))).toBe(true)
        // A directory link pointing out, a directory, another hard link to an outside file, and a path outside.
        expect(FSUtil.writableInside(root, path.join(root, "away", "victim.json"))).toBe(false)
        expect(FSUtil.writableInside(root, path.join(root, "away", "new.json"))).toBe(false)
        expect(FSUtil.writableInside(root, path.join(root, "inner"))).toBe(false)
        expect(FSUtil.writableInside(root, path.join(root, "hard.json"))).toBe(false)
        expect(FSUtil.writableInside(root, path.join(outside, "victim.json"))).toBe(false)
        expect(FSUtil.writableInside(root, path.join(root, "..", "outside", "victim.json"))).toBe(false)

        // File links, which Windows creates only with a privilege that CI runners hold.
        const linked = await fs
          .symlink(path.join(root, "plain.json"), path.join(root, "inside-link.json"), "file")
          .then(() => fs.symlink(path.join(outside, "missing.json"), path.join(root, "dangling.json"), "file"))
          .then(() => true)
          .catch((error) => {
            if (process.platform === "win32" && error?.code === "EPERM") return false
            throw error
          })
        if (!linked) return
        expect(FSUtil.writableInside(root, path.join(root, "inside-link.json"))).toBe(false)
        expect(FSUtil.writableInside(root, path.join(root, "dangling.json"))).toBe(false)
      } finally {
        await fs.rm(base, { recursive: true, force: true })
      }
    })

    test("overlaps detects overlapping paths", () => {
      expect(FSUtil.overlaps("/a/b", "/a/b/c")).toBe(true)
      expect(FSUtil.overlaps("/a/b/c", "/a/b")).toBe(true)
      expect(FSUtil.overlaps("/a", "/b")).toBe(false)
      expect(FSUtil.overlaps("/a/b", "/a/bad")).toBe(false)
      if (process.platform === "win32") expect(FSUtil.overlaps("C:\\a", "D:\\b")).toBe(false)
    })
  })
})
