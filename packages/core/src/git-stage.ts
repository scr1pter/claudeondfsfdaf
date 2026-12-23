export * as GitStage from "./git-stage"

import { lstatSync } from "node:fs"
import path from "node:path"
import { GitGuard } from "./git-guard"

/** What lists every file `git add -A` would stage, run at the top of the work tree. */
export const FILES = ["ls-files", "-z", "--modified", "--others", "--exclude-standard"]

/** What lists the index, with the repositories it holds. */
export const INDEX = ["ls-files", "--stage", "-z"]

/**
 * How to stage `files`, as `git ls-files -z` lists them in `cwd`, as `git add -A` does and through the same filters, but
 * without looking inside a repository among them, which `git add` does (git-guard.ts): of one, git takes the commit it
 * is at. It is a plan for whoever starts git: where `folders` holds something, `commands` needs what INDEX prints, and
 * each command it returns runs in `cwd` in turn, with its names on stdin, until one fails.
 */
export function plan(cwd: string, files: readonly string[]) {
  const listed = new Set(files)
  // git lists a repository no index holds yet with a slash at its end.
  const names = Array.from(new Set(files.map((file) => file.replace(/\/$/, ""))))
  const at = (file: string) => lstat(path.join(cwd, file))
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
  const folders = names.filter((file) => listed.has(file) && at(file)?.isDirectory())
  return {
    folders,
    commands: (index: string) => {
      const held = new Set(GitGuard.submodules(index).map((item) => item.file))
      // Updating the index takes no file that has become a folder, and none whose own folder has become a link. Such a
      // folder's own files are listed, unless it is a repository.
      const replaced = new Set(folders.filter((file) => !held.has(file)))
      return [
        { options: ["--force-remove"], names: names.filter((file) => replaced.has(file) || beyondLink(file)) },
        {
          options: ["--add", "--remove", "--replace"],
          names: names.filter((file) => !beyondLink(file) && (!replaced.has(file) || at(path.join(file, ".git")))),
        },
      ]
        .filter((step) => step.names.length > 0)
        .map((step) => ({
          args: ["update-index", ...step.options, "-z", "--stdin"],
          stdin: step.names.map((file) => `${file}\0`).join(""),
        }))
    },
  }
}

function lstat(file: string) {
  try {
    return lstatSync(file)
  } catch {
    return undefined
  }
}
