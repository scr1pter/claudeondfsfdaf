import os from "os"
import path from "path"
import { OpenFolders } from "../open-folders"
import { WorkTree } from "./work-tree"

/**
 * A program the engine runs itself outside any sandbox in `cwd` (git, rg), by the first of `names` in an absolute PATH
 * entry outside every folder an agent may write, by real path, or undefined where PATH has none there: `cwd` with the
 * checkout around it and the one a linked checkout belongs to, and every folder Vector has open. A PATH folder in a
 * repository (an activated .venv/bin, node_modules/.bin) stays the project's to write under Vector Local's sandbox, and
 * the engine's next git may run in another project or in an agent's own checkout. A relative entry names a folder of
 * whichever directory the lookup starts from. So a program an agent left in either never runs in place of the installed
 * one.
 */
export function outsideRepository(
  names: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
) {
  return (env.PATH ?? env.Path ?? "")
    .split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter((dir) => path.isAbsolute(dir))
    .flatMap((dir) => names.map((name) => path.join(dir, name)))
    .find(outside(cwd, platform))
}

/** Whether the program at `file`, found before, may still run in `cwd`: a folder opened since may hold it. */
export function stillOutside(file: string, cwd: string, platform: NodeJS.Platform = process.platform) {
  return outside(cwd, platform)(file)
}

/** The folders an agent may write that a program run in `cwd` must not come from, by real path. */
export function agentFolders(cwd: string): readonly string[] {
  // The home folder opens where a request names no folder, and programs are installed in it (~/.local/bin, Homebrew on
  // Linux), so while Vector works elsewhere, having it open leaves none of them out.
  const home = WorkTree.real(process.env.VECTOR_TEST_HOME ?? os.homedir())
  return [...WorkTree.around(cwd), ...OpenFolders.all().filter((folder) => !WorkTree.within(home, folder))]
}

function outside(cwd: string, platform: NodeJS.Platform) {
  const excluded = agentFolders(cwd)
  return (file: string) =>
    executable(file, platform) &&
    [WorkTree.real(path.dirname(file)), WorkTree.real(file)].every(
      (place) => !excluded.some((folder) => WorkTree.within(place, folder)),
    )
}

function executable(file: string, platform: NodeJS.Platform) {
  const info = WorkTree.stat(file)
  return info?.isFile() === true && (platform === "win32" || (info.mode & 0o111) !== 0)
}
