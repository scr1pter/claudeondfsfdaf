export * as GitConfig from "./git-config"

import { readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { WorkTree } from "./util/work-tree"

/*
 * What git's config files say, read without git, which would run what they name. Every condition on an include counts as
 * met and every value counts, not only the last one, so what git uses is always among the answers.
 */

/**
 * The config files a git may read that works in the Git folder `folder`, whose settings lie in `settings`, with the ones
 * those include, also where such a file is not there yet; and the folders it may take hooks from. A relative one starts
 * from `cwd`, the folder git runs in. `unknown` says that a hooks folder is named in a way only git can follow.
 */
export function sources(input: {
  readonly settings: string
  readonly folder: string
  readonly cwd: string | undefined
  readonly env: NodeJS.ProcessEnv
}) {
  const home = input.env.HOME ?? os.homedir()
  const found = included(
    [
      path.join(input.settings, "config"),
      ...global(input.env),
      // Of these most are never there: git reads the first only where the repository's config turns it on.
      ...[path.join(input.folder, "config.worktree"), ...system(input.env)].filter(WorkTree.entry),
    ],
    home,
  )
  const named = found
    .flatMap((item) => values(item.text, "core", "hookspath"))
    .filter((value) => value !== "")
    .map((value) => place(value, input.cwd, home))
  return {
    files: found.map((item) => item.file),
    hooks: Array.from(
      new Set([
        path.join(input.settings, "hooks"),
        ...named.filter((folder): folder is string => folder !== undefined),
      ]),
    ),
    unknown:
      named.includes(undefined) ||
      Object.entries(input.env).some(
        ([name, value]) => name.startsWith("GIT_CONFIG_") && /hookspath/i.test(value ?? ""),
      ),
  }
}

// The person's own config files.
function global(env: NodeJS.ProcessEnv) {
  const home = env.HOME ?? os.homedir()
  return [
    path.join(home, ".gitconfig"),
    path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "git", "config"),
    ...(env.GIT_CONFIG_GLOBAL ? [env.GIT_CONFIG_GLOBAL] : []),
  ]
}

// The computer's config lies in the `etc` beside the `bin` git was installed in (Homebrew, MacPorts, one built from its
// source), but for the system's own git and, on macOS, Apple's.
function system(env: NodeJS.ProcessEnv) {
  if (env.GIT_CONFIG_SYSTEM) return [env.GIT_CONFIG_SYSTEM]
  return Array.from(
    new Set([
      "/etc/gitconfig",
      ...(env.PATH ?? env.Path ?? "")
        .split(path.delimiter)
        .filter((folder) => path.isAbsolute(folder))
        .map((folder) => path.join(path.dirname(folder), "etc", "gitconfig")),
      ...["/Library/Developer/CommandLineTools", "/Applications/Xcode.app/Contents/Developer"].map((folder) =>
        path.join(folder, "usr", "share", "git-core", "gitconfig"),
      ),
    ]),
  )
}

// `files` and the ones they include, each with its text, or an empty one where it is not there. git follows ten.
function included(files: readonly string[], home: string) {
  const found = new Map<string, string>()
  const visit = (file: string, depth: number) => {
    if (found.has(file)) return
    const text = read(file)
    found.set(file, text)
    if (depth === 10) return
    ;["include", "includeif"]
      .flatMap((section) => values(text, section, "path"))
      .flatMap((value) => place(value, path.dirname(file), home) ?? [])
      .forEach((next) => visit(next, depth + 1))
  }
  files.forEach((file) => visit(file, 0))
  return Array.from(found, ([file, text]) => ({ file, text }))
}

// Where git finds a path a config names. Another person's home folder, or the one git was installed in, only it knows.
function place(value: string, cwd: string | undefined, home: string) {
  const named = value.replace(/^:\(optional\)/, "")
  if (/^(?:~[^/]|%\(prefix\))/.test(named)) return undefined
  if (named === "~" || named.startsWith("~/")) return path.join(home, named.slice(1))
  if (path.isAbsolute(named)) return path.normalize(named)
  return cwd === undefined ? undefined : path.resolve(cwd, named)
}

// A section's header, a comment, or a setting with its value, whose line may go on after a backslash.
const TOKEN =
  /\[([-.\w]+)(?:[ \t]+"(?:[^"\\\n]|\\.)*")?\]|[#;].*|([a-z][-a-z0-9]*)[ \t]*(?:=[ \t]*((?:"(?:[^"\\\n]|\\(?:\r?\n|.))*"|\\(?:\r?\n|.)|[^"\\\n#;])*))?/gi

/** The values the setting `name` has in the sections `section`, both in lower case, in the text of a config file. */
export function values(text: string, section: string, name: string) {
  const at = { section: "" }
  return Array.from(text.matchAll(TOKEN)).flatMap((token) => {
    if (token[1] !== undefined) at.section = token[1].toLowerCase()
    if (at.section !== section || token[2]?.toLowerCase() !== name) return []
    return [plain(token[3] ?? "")]
  })
}

const ESCAPED: Readonly<Record<string, string>> = { n: "\n", t: "\t", b: "\b" }

// A value as git takes it: without the quotes, and with what a backslash stands for.
function plain(value: string) {
  return value
    .trimEnd()
    .replace(/\\(\r?\n|[^])|"/g, (_, escaped?: string) =>
      escaped === undefined || escaped.endsWith("\n") ? "" : (ESCAPED[escaped] ?? escaped),
    )
}

function read(file: string) {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
