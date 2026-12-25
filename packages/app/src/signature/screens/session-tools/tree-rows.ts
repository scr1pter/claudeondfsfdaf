// The Explorer's rows: the loaded part of the file tree, flat, in drawing order.
import type { FileNode } from "@vectordevai/sdk/v2"

export type TreeRow = { node: FileNode; depth: number; expanded: boolean }

export function treeRows(input: {
  children: (path: string) => FileNode[]
  expanded: (path: string) => boolean
  hidden: (node: FileNode) => boolean
}) {
  const walk = (path: string, depth: number): TreeRow[] =>
    input
      .children(path)
      .filter((node) => !input.hidden(node))
      .flatMap((node) => {
        const expanded = node.type === "directory" && input.expanded(node.path)
        return [{ node, depth, expanded }, ...(expanded ? walk(node.path, depth + 1) : [])]
      })
  return walk("", 0)
}

/** The folders a file is in, outermost first. */
export function foldersOf(path: string) {
  const parts = path.split("/").slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"))
}

/** What an arrow key does on a row: another row to focus, or a folder to open or close. */
export function treeKey(rows: TreeRow[], index: number, key: string) {
  const row = rows[index]
  if (!row) return
  if (key === "ArrowDown") return { focus: Math.min(rows.length - 1, index + 1) }
  if (key === "ArrowUp") return { focus: Math.max(0, index - 1) }
  if (key === "Home") return { focus: 0 }
  if (key === "End") return { focus: rows.length - 1 }
  if (key === "ArrowRight" && row.node.type === "directory") {
    if (!row.expanded) return { expand: row.node.path }
    return (rows[index + 1]?.depth ?? 0) > row.depth ? { focus: index + 1 } : undefined
  }
  if (key === "ArrowLeft") {
    if (row.expanded) return { collapse: row.node.path }
    const parent = rows.slice(0, index).findLastIndex((item) => item.depth < row.depth)
    return parent < 0 ? undefined : { focus: parent }
  }
}
