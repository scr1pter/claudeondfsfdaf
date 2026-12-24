import os from "os"
import path from "path"
import { OpenFolders } from "../open-folders"
import { SharedFolders } from "./shared-folders"
import { WorkTree } from "./work-tree"

/*
 * Which programs Vector may start by name outside any sandbox. A folder an agent may write is `cwd` with the checkout
 * around it and the one a linked checkout belongs to, and every folder Vector has open: a PATH folder in a repository
 * (an activated .venv/bin, node_modules/.bin) stays the project's to write under Vector Local's sandbox, and the next
 * program may start in another project or in an agent's own checkout. An agent may also put a link in one to a folder
 * outside, so what counts is every folder that decides what a path leads to (WorkTree.route), not only where it ends.
 *
 * The temporary folder and the package caches (SharedFolders) are open to every command too, so a program that lies in
 * one is not taken either. The sandbox keeps a PATH folder there, and each link on the way to it, as it is (engine
 * sandbox.ts, programFolders): so a link that only passes through one (Nix keeps its profile's in ~/.local/state) is no
 * reason to refuse, and `installed` takes a program that lies in such a PATH folder itself (~/.cargo/bin/rg).
 */

type Options = { readonly platform?: NodeJS.Platform; readonly installed?: boolean }

/**
 * A program Vector runs itself outside any sandbox in `cwd` (git, rg): the first of `names` in an absolute PATH entry
 * that no agent could have put there, or undefined where PATH has none. A relative entry names a folder of whichever
 * directory the lookup starts from. Without `cwd` only the folders Vector has open count.
 */
export function outsideRepository(
  names: readonly string[],
  cwd: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  options: Options = {},
) {
  return entries(env.PATH ?? env.Path ?? "")
    .map(unquoted)
    .filter((dir) => path.isAbsolute(dir))
    .flatMap((dir) => names.map((name) => path.join(dir, name)))
    .find(outside(cwd, options))
}

/** Whether the program at `file`, found before, may still run in `cwd`: a folder opened since may hold it. */
export function stillOutside(file: string, cwd: string | undefined, options: Options = {}) {
  return outside(cwd, options)(file)
}

/**
 * `search`, a PATH, for a program that starts others by name itself in `cwd`: without the entries an agent may write or
 * replace, those in the temporary folder and the package caches, and those where one of `names` is no program Vector
 * would start itself. An agent can write in none of the rest while the program runs.
 */
export function outsidePath(search: string, cwd: string | undefined, names: readonly string[] = []) {
  const agents = agentFolders(cwd)
  const shared = SharedFolders.all()
  const taken = outside(cwd)
  return entries(search)
    .filter((entry) => {
      const folder = unquoted(entry)
      if (!path.isAbsolute(folder)) return false
      const way = WorkTree.route(folder)
      return (
        !way.some((place) => inside(place, agents)) &&
        !inside(way.at(-1)!, shared) &&
        names.map((name) => path.join(folder, name)).every((file) => !WorkTree.entry(file) || taken(file))
      )
    })
    .join(path.delimiter)
}

/** The folders an agent may write that a program run in `cwd` must not come from, by real path. */
function agentFolders(cwd: string | undefined): readonly string[] {
  // The home folder opens where a request names no folder, and programs are installed in it (~/.local/bin, Homebrew on
  // Linux), so while Vector works elsewhere, having it open leaves none of them out.
  const home = WorkTree.real(process.env.VECTOR_TEST_HOME ?? os.homedir())
  return [
    ...(cwd === undefined ? [] : WorkTree.around(cwd)),
    ...OpenFolders.all().filter((folder) => !WorkTree.within(home, folder)),
  ]
}

/** Tells whether the program at a path is one no agent could have put there, for a program that runs in `cwd`. */
export function outside(cwd: string | undefined, options: Options = {}) {
  const agents = agentFolders(cwd)
  const shared = SharedFolders.all()
  return (file: string) => {
    if (!executable(file, options.platform ?? process.platform)) return false
    const folder = WorkTree.route(path.dirname(file))
    // What the program itself is a link through, or lies in, beyond its PATH folder.
    const beyond = [...WorkTree.route(file), path.dirname(WorkTree.real(file))].filter(
      (place) => !folder.includes(place),
    )
    return (
      ![...folder, ...beyond].some((place) => inside(place, agents)) &&
      !(options.installed ? beyond : [folder.at(-1)!, ...beyond]).some((place) => inside(place, shared))
    )
  }
}

const entries = (search: string) => search.split(path.delimiter)

const unquoted = (entry: string) => entry.trim().replace(/^"(.*)"$/, "$1")

const inside = (place: string, folders: readonly string[]) => folders.some((folder) => WorkTree.within(place, folder))

function executable(file: string, platform: NodeJS.Platform) {
  const info = WorkTree.stat(file)
  return info?.isFile() === true && (platform === "win32" || (info.mode & 0o111) !== 0)
}
