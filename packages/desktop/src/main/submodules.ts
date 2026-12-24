import { existsSync } from "node:fs"
import { join } from "node:path"
import { app } from "electron"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitSubmodule } from "@vectordevai/core/git-submodule"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { WorkTree } from "@vectordevai/core/util/work-tree"
import { desktopLocalFolders } from "./local-policy"

/*
 * What an agent left in the submodules of its folder, which a merge must not lose. git says so itself, but to do that it
 * runs in each of them with their own settings, and with Vector Local on those may be a command's (core git-guard.ts).
 * So then git compares only the commit each is at, and Vector looks inside without their settings (GitSubmodule).
 */

type Git = (
  args: string[],
  cwd: string,
  options?: { env?: Record<string, string> },
) => Promise<{ readonly stdout: string }>

/** Has a diff also list the submodules with changes of their own, as far as git may look inside one. */
export const submoduleChanges = () => `--ignore-submodules=${Egress.policy().enabled ? "dirty" : "none"}`

/** The submodules in `folder` with changes of their own that `submoduleChanges` leaves out: with Vector Local on. */
export async function changedSubmodules(folder: string, git: Git, env?: Record<string, string>) {
  if (!Egress.policy().enabled) return []
  const changed: { file: string; commit: string }[] = []
  for (const module of await checkedOut(folder, git, env)) {
    const top = join(folder, module.file)
    const work = await inside(top, async (own) => {
      const status = await git(["--no-optional-locks", "status", "--porcelain", "-z"], top, { env: own })
      return status.stdout !== "" || (await changedSubmodules(top, git, own)).length > 0
    })
    if (work) changed.push(module)
  }
  return changed
}

/** The files that the submodules in `folder` ignore. Git looks into one only when asked there. */
export async function ignoredBySubmodules(folder: string, git: Git, env?: Record<string, string>): Promise<string[]> {
  const found: string[] = []
  for (const { file } of await checkedOut(folder, git, env)) {
    const top = join(folder, file)
    const inner = await inside(top, async (own) => {
      const args = ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]
      const listed = await git(args, top, { env: own })
      return [...listed.stdout.split("\0").filter(Boolean), ...(await ignoredBySubmodules(top, git, own))]
    })
    found.push(...inner.map((name) => `${file}/${name}`))
  }
  return found
}

/** A submodule with changes of its own, as git prints one. */
export function changedSubmoduleBlock(module: { file: string; commit: string }) {
  return [
    `diff --git a/${module.file} b/${module.file}`,
    `index ${module.commit}..${module.commit} 160000`,
    `--- a/${module.file}`,
    `+++ b/${module.file}`,
    "@@ -1 +1 @@",
    `-Subproject commit ${module.commit}`,
    `+Subproject commit ${module.commit}-dirty`,
  ].join("\n")
}

// One that was never fetched is an empty folder, where git would answer for the repository around it.
async function checkedOut(folder: string, git: Git, env?: Record<string, string>) {
  const listed = await git(["ls-files", "-s", "-z"], folder, { env })
  return GitGuard.submodules(listed.stdout).filter((module) => existsSync(join(folder, module.file, ".git")))
}

async function inside<T>(top: string, look: (env?: Record<string, string>) => Promise<T>) {
  if (!Egress.policy().enabled) return look()
  const gitFolder = WorkTree.gitFolder(top)
  if (!gitFolder) throw new Error(`Vector could not read the Git repository in ${top}.`)
  const state = desktopLocalFolders(app.getPath("userData")).state
  const own = await GitSubmodule.withoutSettings({ top, gitFolder, state })
  return look(own.env).finally(own.release)
}
