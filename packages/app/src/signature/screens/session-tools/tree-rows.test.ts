import { describe, expect, test } from "bun:test"
import type { FileNode } from "@vectordevai/sdk/v2"
import { foldersOf, treeKey, treeRows } from "./tree-rows"

const node = (path: string, type: FileNode["type"]): FileNode => ({
  name: path.split("/").at(-1)!,
  path,
  absolute: `/p/${path}`,
  type,
  ignored: false,
})
const files: Record<string, FileNode[]> = {
  "": [node("node_modules", "directory"), node("src", "directory"), node("README.md", "file")],
  src: [node("src/ui", "directory"), node("src/a.ts", "file")],
  "src/ui": [node("src/ui/b.ts", "file")],
}
const rows = (...open: string[]) =>
  treeRows({
    children: (path) => files[path] ?? [],
    expanded: (path) => open.includes(path),
    hidden: (item) => item.name === "node_modules",
  })

describe("treeRows", () => {
  test("lists only what is open, with its depth", () => {
    expect(rows().map((row) => row.node.path)).toEqual(["src", "README.md"])
    expect(rows("src").map((row) => [row.node.path, row.depth])).toEqual([
      ["src", 0],
      ["src/ui", 1],
      ["src/a.ts", 1],
      ["README.md", 0],
    ])
  })

  test("a folder left open inside a closed one stays out", () => {
    expect(rows("src/ui").map((row) => row.node.path)).toEqual(["src", "README.md"])
  })

  test("the folders of a file, outermost first", () => {
    expect(foldersOf("src/ui/b.ts")).toEqual(["src", "src/ui"])
    expect(foldersOf("README.md")).toEqual([])
  })
})

describe("treeKey", () => {
  test("right opens a folder, then steps into it", () => {
    expect(treeKey(rows(), 0, "ArrowRight")).toEqual({ expand: "src" })
    expect(treeKey(rows("src"), 0, "ArrowRight")).toEqual({ focus: 1 })
  })

  test("left closes a folder, or goes to the parent", () => {
    expect(treeKey(rows("src"), 0, "ArrowLeft")).toEqual({ collapse: "src" })
    expect(treeKey(rows("src"), 2, "ArrowLeft")).toEqual({ focus: 0 })
    expect(treeKey(rows("src"), 3, "ArrowLeft")).toBeUndefined()
  })

  test("up and down stop at the ends, and other keys do nothing", () => {
    expect(treeKey(rows(), 0, "ArrowUp")).toEqual({ focus: 0 })
    expect(treeKey(rows(), 1, "ArrowDown")).toEqual({ focus: 1 })
    expect(treeKey(rows("src"), 0, "End")).toEqual({ focus: 3 })
    expect(treeKey(rows(), 0, "a")).toBeUndefined()
  })
})
