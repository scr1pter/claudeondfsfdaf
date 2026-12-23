import { realpathSync, statSync } from "fs"
import path from "path"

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
  if (stat(path.join(dir, ".git"))) return dir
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
  const info = stat(file)
  return info?.isFile() === true && (platform === "win32" || (info.mode & 0o111) !== 0)
}

// Any error means "not here", as a shell reads PATH: an entry can be a file (ENOTDIR), a folder this user may not enter
// (EACCES, EPERM) or a link to itself (ELOOP), and the program is then further along.
function stat(file: string) {
  try {
    return statSync(file)
  } catch {
    return undefined
  }
}

function within(file: string, folder: string) {
  const relative = path.relative(folder, file)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
