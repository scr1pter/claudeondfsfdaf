export * as GitSubmodule from "./git-submodule"

import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { WorkTree } from "./util/work-tree"

/**
 * The environment in which git works in the submodule checked out at `top` without reading its config, attributes or
 * hooks, which a command may have written (git-guard.ts): `gitFolder` and `top` by name, and for everything a checkout
 * shares, a folder of Vector's own in `state` that no command in the sandbox may write. That one has empty settings and
 * links to the submodule's objects and refs. `release` takes it away again: the links go, not what they lead to.
 */
export async function withoutSettings(input: {
  readonly top: string
  readonly gitFolder: string
  readonly state: string
}) {
  await mkdir(input.state, { recursive: true })
  const folder = await mkdtemp(path.join(input.state, "submodule-"))
  const release = () => rm(folder, { recursive: true, force: true }).catch(() => undefined)
  await fill(folder, WorkTree.sharedFolder(input.gitFolder) ?? input.gitFolder).catch(async (error: unknown) => {
    await release()
    throw error
  })
  return { env: { GIT_DIR: input.gitFolder, GIT_COMMON_DIR: folder, GIT_WORK_TREE: input.top }, release }
}

async function fill(folder: string, shared: string) {
  for (const name of ["objects", "refs"]) await symlink(path.join(shared, name), path.join(folder, name), "junction")
  for (const name of ["packed-refs", "shallow"])
    await copyFile(path.join(shared, name), path.join(folder, name)).catch(() => undefined)
  const config = await readFile(path.join(shared, "config"), "utf8").catch(() => "")
  // Of the config, git has to know only what the file system can do, how lines end and how objects are named. None of
  // these names a program or a file.
  const plain =
    config.match(
      /^[ \t]*(?:filemode|symlinks|ignorecase|precomposeunicode|longpaths|autocrlf|eol)[ \t]*=[ \t]*\w+[ \t]*$/gim,
    ) ?? []
  const sha256 = /^[ \t]*objectformat[ \t]*=[ \t]*sha256\b/im.test(config)
  await writeFile(
    path.join(folder, "config"),
    [
      "[core]",
      `repositoryformatversion = ${sha256 ? 1 : 0}`,
      ...plain,
      ...(sha256 ? ["[extensions]", "objectformat = sha256"] : []),
      "",
    ].join("\n"),
  )
}
