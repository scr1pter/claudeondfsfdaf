import whichPkg from "which"
import { realpathSync, statSync } from "fs"
import path from "path"
import { Global } from "../global"

export function which(cmd: string, env?: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform) {
  const base = env?.PATH ?? env?.Path ?? process.env.PATH ?? process.env.Path ?? ""
  const full = base ? base + path.delimiter + Global.Path.bin : Global.Path.bin
  const pathExt = env?.PATHEXT ?? env?.PathExt ?? process.env.PATHEXT ?? process.env.PathExt
  if (platform === "win32" && !/[\\/]/.test(cmd)) return windows(cmd, full, pathExt)
  const result = whichPkg.sync(cmd, { nothrow: true, path: full, pathExt })
  return typeof result === "string" ? result : null
}

// Windows looks for a bare name in the current folder before PATH, and resolves a relative PATH entry against it.
// Vector runs from inside the repository it works on (the CLI changes into it), so a pwsh.exe or git.cmd committed to
// a repository's root would be found in place of the installed one. There a bare name comes from an absolute PATH
// entry only, which is how `which` reads a name that holds a folder.
function windows(cmd: string, dirs: string, pathExt: string | undefined) {
  return dirs
    .split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter((dir) => path.isAbsolute(dir))
    .reduce<string | null>((found, dir) => {
      if (found) return found
      const result = whichPkg.sync(path.join(dir, cmd), { nothrow: true, pathExt })
      return typeof result === "string" ? result : null
    }, null)
}

/**
 * A program the engine runs itself outside any sandbox in `cwd` (git, rg), by the first of `names` in an absolute PATH
 * entry outside `cwd` and the repository around it, by real path, or undefined where PATH has none there. A PATH folder
 * in the repository (an activated .venv/bin, node_modules/.bin) stays the project's to write under Vector Local's
 * sandbox, and a relative entry names a folder of whichever directory the lookup starts from, so a program an agent
 * left in either never runs in place of the installed one.
 */
export function outsideRepository(
  names: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
) {
  const excluded = [real(cwd), repository(real(cwd))].filter(
    (folder): folder is string => folder !== undefined && folder !== path.parse(folder).root,
  )
  return (env.PATH ?? env.Path ?? "")
    .split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter((dir) => path.isAbsolute(dir))
    .flatMap((dir) => names.map((name) => path.join(dir, name)))
    .find(
      (file) =>
        executable(file, platform) &&
        [real(path.dirname(file)), real(file)].every((place) => !excluded.some((folder) => within(place, folder))),
    )
}

// The folder holding `.git` at or above `dir`: the work tree a command in `dir` may write.
function repository(dir: string): string | undefined {
  if (statSync(path.join(dir, ".git"), { throwIfNoEntry: false })) return dir
  const parent = path.dirname(dir)
  return parent === dir ? undefined : repository(parent)
}

function real(file: string) {
  try {
    return realpathSync.native(file)
  } catch {
    return path.resolve(file)
  }
}

function executable(file: string, platform: NodeJS.Platform) {
  const info = statSync(file, { throwIfNoEntry: false })
  return info?.isFile() === true && (platform === "win32" || (info.mode & 0o111) !== 0)
}

function within(file: string, folder: string) {
  const relative = path.relative(folder, file)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
