import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

/** Where everything the global setup started can be reached. Workers read it from VECTOR_ACCEPTANCE. */
export type Harness = {
  app: string
  engine: string
  model: string
  /** The global setup's control server: POST /engine/restart. */
  control: string
  /** The run's temporary folder: HOME, XDG folders, projects. Removed at teardown unless VECTOR_ACCEPTANCE_KEEP=1. */
  root: string
  /** The temporary git project made for the run. */
  project: string
  /** Engine, app and model server logs, kept until the next run starts. */
  logs: string
}

export type EngineChange = {
  /** Deep-merged over the default engine config: objects merge, anything else replaces. */
  config?: Record<string, unknown>
  /** Extra environment for the engine, such as a feature flag one spec turns on. */
  env?: Record<string, string>
}

export const README = "# Acceptance project\n\nThe scripted model reads this file in the acceptance suite.\n"

export function harness(): Harness {
  const value = process.env.VECTOR_ACCEPTANCE
  if (!value)
    throw new Error("VECTOR_ACCEPTANCE is unset: run the suite with e2e/acceptance/acceptance.playwright.config.ts")
  return JSON.parse(value)
}

/**
 * A fresh git repository with one commit holding README.md, at ~/projects/<name> in the run's temporary HOME, where the
 * app's folder picker reaches it by a `~/` path as a user's would. A name an earlier test took (a repeat, a retry) gets
 * the first free `<name>-2`, `<name>-3` and so on instead: a folder of the test's own, which the engine has never opened
 * and which holds nothing an earlier test wrote.
 */
export async function createProject(root: string, name: string) {
  const dir = freeFolder(path.join(root, "home", "projects"), name)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, "README.md"), README)
  // The run's own HOME, so no git config from the computer running the suite applies. Git's error output goes into
  // the error a failed command throws.
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: path.join(root, "home"),
    GIT_CONFIG_NOSYSTEM: "1",
    // Vector knows a repository by its first commit. Two made in the same second would otherwise share one, and the app
    // would take the second for a folder of the first.
    GIT_COMMITTER_NAME: path.basename(dir),
  }
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env, stdio: ["ignore", "ignore", "pipe"] })
  git("init", "-q", "-b", "main")
  git("add", ".")
  git("-c", "user.name=Acceptance", "-c", "user.email=acceptance@example.invalid", "commit", "-qm", "Initial commit")
  return dir
}

function freeFolder(parent: string, name: string, count = 1): string {
  const dir = path.join(parent, count === 1 ? name : `${name}-${count}`)
  return existsSync(dir) ? freeFolder(parent, name, count + 1) : dir
}
