export * as UntrustedGitEnvironment from "./untrusted-git-environment"

import path from "node:path"
import { UntrustedGit } from "./untrusted-git"
import { outsideRepository } from "./util/outside-repository"

/**
 * The environment a shell command that only reads runs in, from `env`, so that nothing the repository's Git settings
 * name starts: fsmonitor, hooks, filters and signature programs. A repository's settings lose to the ones git finds in
 * the environment, and the git that gh starts finds them there too. External diffs and textconv have no such setting;
 * the caller refuses or switches them off by flag (--no-ext-diff, --no-textconv).
 *
 * `programs` are the ones the command names. Each is found outside the project, and its folder comes first in PATH, so
 * one a repository keeps under the same name does not run. Undefined when any of this cannot be done.
 */
export async function make(cwd: string, programs: readonly string[], env: NodeJS.ProcessEnv) {
  const windows = process.platform === "win32"
  const git = programs.some((name) => name !== "ls")
  // PowerShell answers `ls` itself.
  const names = [...new Set([...(git ? ["git"] : []), ...programs])].filter((name) => !windows || name !== "ls")
  const found = names.flatMap((name) => {
    const file =
      name === "git"
        ? UntrustedGit.outside(cwd, env)
        : outsideRepository(windows ? [`${name}.com`, `${name}.exe`] : [name], cwd, env)
    return file ? [path.dirname(file)] : []
  })
  if (found.length !== names.length) return undefined
  const base = {
    ...Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== "PATH")),
    PATH: [...found, env.PATH ?? env.Path ?? ""].join(path.delimiter),
    // cmd.exe looks in the current folder before PATH without this.
    NoDefaultCurrentDirectoryInExePath: "1",
  }
  if (!git) return base

  // Lists names only, which starts no program. The settings it is given are always among them, so without them it failed.
  const listed = await UntrustedGit.run(cwd, ["config", "--list", "--name-only", "-z", "--includes"], { env: base })
  const own = [...new Set(listed.split("\0"))]
  if (!own.some((name) => name.toLowerCase() === "core.hookspath")) return undefined
  // A name that is not valid text cannot be named back to git.
  if (own.some((name) => name.includes("\ufffd"))) return undefined
  const taken = Number(env.GIT_CONFIG_COUNT ?? 0)
  if (!Number.isInteger(taken) || taken < 0) return undefined
  const settings = [
    ...UntrustedGit.SETTINGS,
    // A submodule is a repository of its own, whose settings none of this reaches.
    ["diff.submodule", "short"],
    ["status.submoduleSummary", "false"],
    ["log.diffMerges", "separate"],
    // A diff would write the index again after a file was touched.
    ["diff.autoRefreshIndex", "false"],
    ...own.flatMap(off),
  ]
  return {
    ...base,
    ...Object.fromEntries(
      settings.flatMap(([name, value], index) => [
        [`GIT_CONFIG_KEY_${taken + index}`, name],
        [`GIT_CONFIG_VALUE_${taken + index}`, value],
      ]),
    ),
    GIT_CONFIG_COUNT: String(taken + settings.length),
    // What a git command above this process passed down would come after the settings here and win.
    GIT_CONFIG_PARAMETERS: "",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    GH_PAGER: "cat",
    GH_PROMPT_DISABLED: "1",
  }
}

/** What switches off the filter, the hook or the kind of remote this setting is about. */
function off(name: string): [name: string, value: string][] {
  if (/^filter\..*\.(clean|smudge|process)$/is.test(name)) return [[name, ""]]
  if (/^filter\..*\.required$/is.test(name)) return [[name, "false"]]
  // One the repository allows by name would beat the general "never", and a fetch can start a credential program.
  if (/^protocol\..*\.allow$/is.test(name)) return [[name, "never"]]
  const hook = /^(hook\..+)\.(command|event)$/is.exec(name)
  return hook ? [[`${hook[1]}.enabled`, "false"]] : []
}
