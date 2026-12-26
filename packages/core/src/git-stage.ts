export * as GitStage from "./git-stage"

import { lstatSync } from "node:fs"
import path from "node:path"
import { GitGuard } from "./git-guard"

/** What lists every file `git add -A` would stage, run at the top of the work tree. */
export const FILES = ["ls-files", "-z", "--modified", "--others", "--exclude-standard"]

/** What lists the index, with the repositories it holds. */
export const INDEX = ["ls-files", "--stage", "-z"]

/**
 * The names in a listing git printed with `-z`, a character for each byte. A name need not be text: one that is not
 * UTF-8, read as text, names no file any more, and git then leaves the file out without a word.
 */
export function names(listing: Buffer) {
  return listing.toString("latin1").split("\0").filter(Boolean)
}

/**
 * The `names` of files whose listing was already read as text. Undefined when one of them was not text, so that no file
 * has its name any more: `git add` stops at such a name.
 */
export function encode(cwd: string, files: readonly string[]) {
  const encoded = files.map((file) => Buffer.from(file).toString("latin1"))
  if (files.some((file, index) => file.includes("\uFFFD") && !lstat(place(cwd, encoded[index])))) return undefined
  return encoded
}

/** Where the file with one of `names` lies in `cwd`. On Windows every name is text. */
export function place(cwd: string, name: string) {
  const bytes = Buffer.from(name, "latin1")
  if (process.platform === "win32") return path.join(cwd, bytes.toString("utf8"))
  return Buffer.concat([Buffer.from(`${cwd}/`), bytes])
}

/** What the commands of a plan get besides: `refused` and `unfiltered` read what git says in its own language. */
export const LANGUAGE = { LANGUAGE: "en" }

/**
 * Why staging failed although git says it did not, from what a command of the plan wrote to stderr: git leaves out a
 * name it does not store, such as `.GIT` or a link named `.gitmodules`, where `git add` stops.
 */
export function refused(stderr: string) {
  const file = stderr.match(/^Ignoring path (.+)$/m)?.[1]
  if (file === undefined) return undefined
  return `Git does not store a file with the name ${file}, so nothing was committed. Rename the file, or add it to .gitignore, then try again.`
}

/**
 * Why what is staged may not be committed, from the same: git did not find the program of a filter and took the file as
 * it is, which it only refuses to do where the filter's settings say so. A shell git starts it through ends with 127.
 */
export function unfiltered(stderr: string) {
  const filter = stderr.match(/^error: (?:cannot fork to run )?external filter '(.+)'(?: failed 127)?$/m)?.[1]
  if (filter === undefined) return undefined
  return `Git did not find the program of the filter "${filter}", so nothing was committed: the files would have gone in without it. While Vector Local is on, Vector's git takes no program from a folder a command may write, such as the project's .venv/bin or node_modules/.bin. Install the program outside the project, or commit from your own terminal.`
}

/**
 * How to stage `files`, the `names` git lists in `cwd`, as `git add -A` does and through the same filters, but without
 * looking inside a repository among them, which `git add` does (git-guard.ts): of one, git takes the commit it is at. It
 * is a plan for whoever starts git: where `folders` holds something, `commands` needs what INDEX prints, and each
 * command it returns runs in `cwd` in turn, with its names on stdin, until one fails or `refused` says why it did.
 */
export function plan(cwd: string, files: readonly string[]) {
  const listed = new Set(files)
  // git lists a repository no index holds yet with a slash at its end.
  const all = Array.from(new Set(files.map((file) => file.replace(/\/$/, ""))))
  const at = (file: string) => lstat(place(cwd, file))
  const links = new Map<string, boolean>()
  const beyondLink = (file: string): boolean => {
    const folder = path.dirname(file)
    if (folder === ".") return false
    const known = links.get(folder)
    if (known !== undefined) return known
    const found = at(folder)?.isSymbolicLink() || beyondLink(folder)
    links.set(folder, found)
    return found
  }
  const folders = all.filter((file) => listed.has(file) && at(file)?.isDirectory())
  return {
    folders,
    commands: (index: Buffer) => {
      const held = new Set(GitGuard.submodules(index.toString("latin1")).map((item) => item.file))
      // Updating the index takes no file that has become a folder, and none whose own folder has become a link. Such a
      // folder's own files are listed, unless it is a repository.
      const replaced = new Set(folders.filter((file) => !held.has(file)))
      return [
        { options: ["--force-remove"], names: all.filter((file) => replaced.has(file) || beyondLink(file)) },
        {
          options: ["--add", "--remove", "--replace"],
          names: all.filter((file) => !beyondLink(file) && (!replaced.has(file) || at(`${file}/.git`))),
        },
      ]
        .filter((step) => step.names.length > 0)
        .map((step) => ({
          args: ["update-index", ...step.options, "-z", "--stdin"],
          stdin: Buffer.from(step.names.map((file) => `${file}\0`).join(""), "latin1"),
        }))
    },
  }
}

function lstat(file: string | Buffer) {
  try {
    return lstatSync(file)
  } catch {
    return undefined
  }
}
