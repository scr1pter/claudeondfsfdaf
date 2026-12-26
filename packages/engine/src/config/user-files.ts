export * as ConfigUserFiles from "./user-files"

import path from "path"
import { createHash } from "node:crypto"
import { existsSync } from "fs"
import { Flag } from "@vectordevai/core/flag/flag"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import { NetworkPath } from "@vectordevai/core/network-path"
import { ConfigPaths } from "./paths"

// Where the user's own config files are, for the settings only those files set: Vector Local (config.ts) and zero
// data retention (zdr/state.ts). Kept apart from config.ts so zdr/state.ts, which the transport reads on every model
// call, can find them without loading the config service.

// Machine-local config layer inside .vector directories. Runtime MCP installs (and their
// tokens/headers) are written here instead of the committable vector.json, so the files
// must stay gitignored.
export const LOCAL_CONFIG_FILES = ["vector.local.json", "vector.local.jsonc"]

const GLOBAL_FILES = ["config.json", "vector.json", "vector.jsonc"]
const DIRECTORY_FILES = ["vector.json", "vector.jsonc", ...LOCAL_CONFIG_FILES]

/**
 * The config files Vector Local reads. `user`: the user's own, in the order the config loader merges them, which set
 * it. `overrides`: VECTOR_AGENT_CONFIG, and a VECTOR_AGENT_CONFIG_DIR that is not the desktop's own config folder
 * (the desktop names itself with VECTOR_CLIENT=desktop), which may only tighten it. `ignored`: either of those inside
 * the repository Vector started in, which the repository's .envrc can name, and which is not read at all. `shared`:
 * those of the `.vector` folder in the user's home, which the desktop and the terminal both read. Vector Local takes
 * nothing from them, and zero data retention only what makes it stricter: the shell sandbox does not keep commands
 * from writing there, as it does for the config folders (localProtected).
 */
export function files() {
  const repository = startRepository()
  const inside = (file: string) => repository !== undefined && ConfigPaths.projectContains(file, repository)
  const agentConfig = localPath(Flag.VECTOR_AGENT_CONFIG)
  const agentDirectory = localPath(Flag.VECTOR_AGENT_CONFIG_DIR)
  const directoryFiles = agentDirectory ? DIRECTORY_FILES.map((file) => path.join(agentDirectory, file)) : []
  const desktop =
    agentDirectory && Flag.VECTOR_CLIENT === "desktop" && !inside(agentDirectory) ? agentDirectory : undefined
  const user = [...GLOBAL_FILES.map((file) => path.join(Global.Path.config, file)), ...(desktop ? directoryFiles : [])]
  return {
    desktop,
    user,
    shared: DIRECTORY_FILES.map((file) => path.join(Global.Path.home, ".vector", file)).filter(
      (file) => !user.includes(file),
    ),
    overrides: [
      ...(agentConfig && !inside(agentConfig) ? [agentConfig] : []),
      ...(agentDirectory && !desktop && !inside(agentDirectory) ? directoryFiles : []),
    ],
    ignored: [agentConfig, agentDirectory].filter((item): item is string => item !== undefined && inside(item)),
  }
}

/**
 * One key per user config location, for what Vector keeps between runs about those files in its state folder, so
 * the desktop and the CLI, which read different config folders, never hold back each other's settings.
 */
export function key() {
  return createHash("sha256")
    .update(JSON.stringify([Global.Path.config, files().desktop ?? ""]))
    .digest("hex")
    .slice(0, 16)
}

// The folder Vector started in and the git worktree above it, leaving out a folder that holds the user's home: the
// desktop starts in the filesystem root, and a home folder is not a repository.
function startRepository() {
  const directory = process.cwd()
  if (FSUtil.contains(directory, Global.Path.home)) return undefined
  const worktree = gitRoot(directory, NetworkPath.skip([directory]))
  return { directory, worktree: worktree && !FSUtil.contains(worktree, Global.Path.home) ? worktree : undefined }
}

// A `.git` that a link leads to another computer for is one too, without a look there.
function gitRoot(directory: string, linked: (file: string) => boolean): string | undefined {
  const marker = path.join(directory, ".git")
  if (linked(marker) || existsSync(marker)) return directory
  const parent = path.dirname(directory)
  if (parent === directory) return undefined
  return gitRoot(parent, linked)
}

// A path an environment variable names, spelled as the config loader spells it (ConfigPaths.environmentPath).
function localPath(input: string | undefined) {
  if (!input) return undefined
  return path.resolve(FSUtil.windowsPath(input))
}
