export * as SessionArtifacts from "./artifacts"

import type { Artifact } from "@vectordevai/schema/artifact"
import { isLocalBrowserUrl } from "@vectordevai/schema/local-url"

// Decides which tool calls made an artifact. Pure and free of platform APIs: the app runs it over live messages and the
// engine over stored rows, and both must give the same ids. Computer use pictures never count: they show the person's
// own screen. Neither do files that were only edited or read, nor files a shell command made, which nothing records.

/** The tools whose completed calls can make or change an artifact. */
export const TOOLS = ["write", "edit", "apply_patch", "browser", "research_report"] as const

/** A completed tool call. */
export type PartRow = {
  id: string
  messageID: string
  sessionID: string
  tool: string
  input: Record<string, unknown>
  metadata: Record<string, unknown>
  title: string
  at: number
  /** Whether the call has an image attached. */
  image: boolean
}

const KINDS: Record<string, Artifact.Kind> = {
  html: "page",
  htm: "page",
  md: "document",
  txt: "document",
  pdf: "document",
  svg: "diagram",
  mmd: "diagram",
  mermaid: "diagram",
  dot: "diagram",
  png: "screenshot",
  jpg: "screenshot",
  jpeg: "screenshot",
  webp: "screenshot",
  gif: "screenshot",
}

type Made = { path: string; sessionID: string; messageID: string; partID: string; created: number; updated: number }

/**
 * The artifacts the calls leave behind, in the order they were made. `rows` are in time order. `root` is the project
 * directory, and `parent` maps a helper session to the session it is listed under. Unknown or malformed rows are skipped.
 */
export function collect(
  rows: readonly PartRow[],
  options: { root: string; parent?: Record<string, string> },
): Artifact.Info[] {
  const within = relativeTo(options.root)
  // Every file a session created, whatever its type: a move can turn one into an artifact later.
  const files = new Map<string, Made>()
  const others = new Map<string, Artifact.Info>()

  for (const row of rows) {
    const sessionID = options.parent?.[row.sessionID] ?? row.sessionID
    const base = { sessionID, messageID: row.messageID, partID: row.id }
    const key = (path: string) => `file:${sessionID}:${path}`
    const create = (path: string) => files.set(key(path), { ...base, path, created: row.at, updated: row.at })
    const touch = (path: string) => {
      const made = files.get(key(path))
      if (made) files.set(key(path), { ...made, ...base, updated: row.at })
    }

    if (row.tool === "write") {
      const path = within(row.metadata.filepath)
      if (path === undefined) continue
      if (row.metadata.exists === false) create(path)
      if (row.metadata.exists === true) touch(path)
      continue
    }

    if (row.tool === "edit") {
      const path = within(record(row.metadata.filediff)?.file)
      if (path === undefined) continue
      if (row.metadata.exists === false) create(path)
      if (row.metadata.exists !== false) touch(path)
      continue
    }

    if (row.tool === "apply_patch") {
      for (const item of Array.isArray(row.metadata.files) ? row.metadata.files : []) {
        const change = record(item)
        const path = within(change?.filePath)
        if (!change || path === undefined) continue
        if (change.type === "add") create(path)
        if (change.type === "update") touch(path)
        if (change.type === "delete") files.delete(key(path))
        if (change.type !== "move") continue
        const made = files.get(key(path))
        files.delete(key(path))
        const target = within(change.movePath)
        if (made && target !== undefined) files.set(key(target), { ...made, ...base, path: target, updated: row.at })
      }
      continue
    }

    if (row.tool === "browser") {
      if (row.input.action !== "screenshot" || !row.image || sessionID !== row.sessionID) continue
      const url = address(row.metadata.url)
      const title = row.title.replace(/^screenshot — /, "").trim()
      const name = title && title !== "browser" ? title : url && place(url)
      others.set(`shot:${row.id}`, {
        ...base,
        id: `shot:${row.id}`,
        kind: "screenshot",
        title: name || "Screenshot",
        created: row.at,
        updated: row.at,
        source: { type: "part", ...(url ? { url } : {}) },
      })
      if (!url || !isLocalBrowserUrl(url)) continue
      const id = `page:${sessionID}:${url}`
      others.set(id, {
        ...base,
        id,
        kind: "page",
        title: name || place(url),
        detail: place(url),
        created: others.get(id)?.created ?? row.at,
        updated: row.at,
        source: { type: "url", url, shotPartID: row.id },
      })
      continue
    }

    if (row.tool === "research_report") {
      const run = row.metadata.runID
      const version = row.metadata.version
      if (row.metadata.refused === true || typeof run !== "string" || !run) continue
      if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) continue
      const id = `report:${run}`
      const before = others.get(id)
      if (before?.source.type === "report" && before.source.version > version) continue
      others.set(id, {
        ...base,
        id,
        kind: "report",
        title: row.title || "Report",
        created: before?.created ?? row.at,
        updated: row.at,
        source: { type: "report", runID: run, version },
      })
    }
  }

  return [
    ...[...files].flatMap(([id, made]): Artifact.Info[] => {
      const name = made.path.split("/").at(-1) ?? made.path
      const kind = kindOf(name)
      if (!kind || hidden(made.path)) return []
      const { path, ...info } = made
      return [{ ...info, id, kind, title: name, detail: name, source: { type: "file", path } }]
    }),
    ...others.values(),
  ].toSorted((a, b) => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The kind a file name stands for, or undefined when the pane does not show such files. */
export function kindOf(name: string): Artifact.Kind | undefined {
  const dot = name.lastIndexOf(".")
  const extension = dot < 0 ? "" : name.slice(dot + 1).toLowerCase()
  return Object.hasOwn(KINDS, extension) ? KINDS[extension] : undefined
}

// Vector's own files (plans among them) and installed packages are not something the session made to be looked at.
function hidden(path: string) {
  return path.split("/").some((part) => part === ".vector" || part === "node_modules")
}

function record(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

// Origin and path only: a query or a hash can hold a token, and user names never belong in a list.
function address(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined
  const url = new URL(value)
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  return url.origin + url.pathname
}

function place(url: string) {
  const parsed = new URL(url)
  return parsed.host + (parsed.pathname === "/" ? "" : parsed.pathname)
}

// The path inside the project with forward slashes, or undefined when it is outside. Written by hand because the app
// has no path module, and because the engine may run on another system than the app: the root says which rules apply.
function relativeTo(root: string) {
  const windows = /^(?:[a-z]:|\\\\)/i.test(root)
  const split = (value: string) =>
    (windows ? value.replaceAll("\\", "/") : value).split("/").reduce<string[]>((parts, part) => {
      if (part === "" || part === ".") return parts
      if (part === "..") return parts.slice(0, -1)
      return [...parts, part]
    }, [])
  const same = (a: string, b: string | undefined) =>
    windows ? a.toLowerCase() === b?.toLowerCase() : a === b
  const base = split(root)
  return (value: unknown) => {
    if (typeof value !== "string" || !value || value.includes("\0")) return undefined
    const absolute = windows ? /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(value) : value.startsWith("/")
    const parts = absolute ? split(value) : split(`${root}/${value}`)
    if (parts.length <= base.length || !base.every((part, index) => same(part, parts[index]))) return undefined
    return parts.slice(base.length).join("/")
  }
}
