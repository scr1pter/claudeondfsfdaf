import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { appendFile, chmod, mkdir, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { GitState } from "@vectordevai/core/git-state"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"

// A repository whose own settings name a program of each kind git can start as it reads one. Every program is harmless:
// it adds its kind to the file `ran`. For the tests of the engine's git and of the desktop's.

/** Trusts each of `folders`, as the person does in Settings. */
export async function trust(...folders: string[]) {
  const state = GitState.place()!
  for (const folder of folders) await WorkspaceTrust.approve(state, await WorkspaceTrust.snapshot(folder, []))
}

export function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

type Kind = {
  /** Names the program `run` in the repository at `root`: `run` is a line for a shell, `file` a program. */
  readonly name: (root: string, run: string, file: string) => unknown
  /** What Vector then asks git. */
  readonly ask: readonly string[]
  /** git answers this rather than nothing, also without the program. */
  readonly answers?: string
  /** Or why Vector does not ask. */
  readonly refused?: string
  /** What the error of a connection that fails without the program says was not used. */
  readonly unused?: string
}

const attributes = (root: string, text: string) => writeFile(path.join(root, ".git", "info", "attributes"), text)
const STATUS = ["status", "--porcelain"]
// An address on this computer where nothing listens.
const remote = (root: string, url: string) => git(root, "remote", "add", "origin", url)
// git writes its index, and runs the hook for that, each time it looks while a file is newer than the index. It compares
// whole seconds, so a file written just now is newer only until the next one begins.
const stale = (root: string) => {
  const later = new Date(Date.now() + 3_600_000)
  return utimes(path.join(root, "g"), later, later)
}
const partial = (root: string) => {
  // A clone that lacks a file's content, which git fetches once it reads it.
  const from = `${root}-from`
  git(path.dirname(root), "clone", "-q", "--bare", root, from)
  git(from, "config", "uploadpack.allowFilter", "true")
  git(root, "remote", "add", "origin", `file://${from}`)
  git(root, "config", "remote.origin.promisor", "true")
  git(root, "config", "extensions.partialClone", "origin")
  git(root, "config", "core.repositoryFormatVersion", "1")
  const blob = git(root, "rev-parse", "HEAD:f").trim()
  rmSync(path.join(root, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true })
}

export const KINDS: Readonly<Record<string, Kind>> = {
  "a filter": {
    name: async (root, run) => {
      git(root, "config", "filter.x.clean", `${run}; cat`)
      await attributes(root, "f filter=x\n")
    },
    ask: STATUS,
    refused: "converts its files (x)",
  },
  "a filter that stays running": {
    name: async (root, run) => {
      git(root, "config", "filter.x.process", run)
      git(root, "config", "filter.x.required", "true")
      await attributes(root, "f filter=x\n")
    },
    ask: ["diff", "HEAD"],
    refused: "converts its files (x)",
  },
  "a filter in an included file": {
    name: async (root, run) => {
      await writeFile(path.join(root, "more"), `[filter "x"]\n\tclean = "${run}; cat"\n`)
      git(root, "config", "include.path", "../more")
      await writeFile(path.join(root, ".gitattributes"), "f filter=x\n")
    },
    ask: ["diff-files", "-p"],
    refused: "converts its files (x)",
  },
  "a file watcher": {
    name: (root, _, file) => git(root, "config", "core.fsmonitor", file),
    ask: STATUS,
    answers: " M f\n",
  },
  "a hook": {
    name: async (root, run) => {
      const hook = path.join(root, ".git", "hooks", "post-index-change")
      await mkdir(path.dirname(hook), { recursive: true })
      await writeFile(hook, `#!/bin/sh\n${run}\n`)
      await chmod(hook, 0o755)
      await stale(root)
    },
    ask: STATUS,
    answers: " M f\n",
  },
  "a hooks folder": {
    name: async (root, run) => {
      await mkdir(path.join(root, ".checks"))
      await writeFile(path.join(root, ".checks", "post-index-change"), `#!/bin/sh\n${run}\n`)
      await chmod(path.join(root, ".checks", "post-index-change"), 0o755)
      git(root, "config", "core.hooksPath", ".checks")
      await stale(root)
    },
    ask: ["status", "--porcelain", "--untracked-files=no"],
    answers: " M f\n",
  },
  "an external diff": {
    name: (root, run) => git(root, "config", "diff.external", `${run}; true`),
    ask: ["diff"],
    answers: "+1111",
  },
  "a diff driver": {
    name: async (root, run) => {
      git(root, "config", "diff.y.command", `${run}; true`)
      await attributes(root, "f diff=y\n")
    },
    ask: ["diff", "HEAD"],
    answers: "+1111",
  },
  "a text converter": {
    name: async (root, run) => {
      git(root, "config", "diff.y.textconv", `${run}; cat`)
      await attributes(root, "f diff=y\n")
    },
    ask: ["show", "HEAD"],
    answers: "+0000",
  },
  "a merge driver": {
    name: async (root, run) => {
      git(root, "config", "merge.m.driver", `${run}; false`)
      await attributes(root, "f merge=m\n")
      for (const branch of ["one", "two"]) {
        git(root, "switch", "-qC", branch, "main", "--discard-changes")
        await writeFile(path.join(root, "f"), `${branch}\n`)
        git(root, "commit", "-qam", branch)
      }
    },
    ask: ["merge-tree", "--write-tree", "one", "two"],
    answers: "CONFLICT",
  },
  "a signature check": {
    name: (root, _, file) => {
      git(root, "config", "log.showSignature", "true")
      git(root, "config", "gpg.format", "openpgp")
      git(root, "config", "gpg.program", file)
      const signed = git(root, "cat-file", "commit", "HEAD").replace(
        "\n\n",
        "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n AAAA\n -----END PGP SIGNATURE-----\n\n",
      )
      const commit = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: root, input: signed })
      git(root, "update-ref", "HEAD", commit.toString().trim())
    },
    ask: ["log"],
    answers: "    initial\n",
  },
  "an ssh command": {
    name: (root, run) => {
      git(root, "config", "core.sshCommand", `${run}; false`)
      git(root, "config", "ssh.variant", "ssh")
      remote(root, "ssh://127.0.0.1:9/none")
    },
    ask: ["ls-remote", "origin"],
    unused: "core.sshcommand",
  },
  "a proxy command": {
    name: (root, _, file) => {
      git(root, "config", "core.gitProxy", file)
      remote(root, "git://127.0.0.1:9/none")
    },
    ask: ["ls-remote", "origin"],
    unused: "core.gitproxy",
  },
  "a program for the far side": {
    name: (root, run) => {
      remote(root, `file://${root}`)
      git(root, "config", "remote.origin.uploadpack", `${run}; git-upload-pack`)
    },
    ask: ["ls-remote", "origin"],
    answers: "refs/heads/main",
  },
  "a program for the far side of a file that is not here yet": {
    name: (root, run) => {
      partial(root)
      git(root, "config", "remote.origin.uploadpack", `${run}; git-upload-pack`)
    },
    ask: ["cat-file", "blob", "HEAD:f"],
  },
  "an address that is a command": {
    name: (root, _, file) => {
      git(root, "config", "protocol.ext.allow", "always")
      remote(root, `ext::${file}`)
    },
    ask: ["ls-remote", "origin"],
    unused: "protocol.allow",
  },
  "a list of what another repository has": {
    name: async (root, run) => {
      const from = `${root}-from`
      git(path.dirname(root), "clone", "-q", "--bare", root, from)
      await writeFile(path.join(root, ".git", "objects", "info", "alternates"), `${path.join(from, "objects")}\n`)
      // A clone does not take over who the person is, and a computer need not say it.
      const author = ["-c", "user.name=Test", "-c", "user.email=test@example.com"]
      const next = git(from, ...author, "commit-tree", "-m", "next", "HEAD^{tree}").trim()
      git(from, "update-ref", "refs/heads/next", next)
      git(root, "config", "core.alternateRefsCommand", `${run}; true`)
      remote(root, `file://${from}`)
    },
    ask: ["fetch", "origin"],
    answers: "",
  },
  "a repository inside": {
    name: async (root, run) => {
      const inner = await repository(path.join(root, "inner"))
      git(root, "add", "inner")
      git(root, "commit", "-qm", "inner")
      git(inner, "config", "core.fsmonitor", `${run}; false`)
      await writeFile(path.join(inner, "f"), "1111\n")
    },
    ask: STATUS,
    refused: "inner, a repository inside this one",
  },
}

/** The settings of `git` that say who the person is, in a home folder of its own, and nothing of this computer's. */
export async function person(home: string) {
  await mkdir(home, { recursive: true })
  const file = path.join(home, ".gitconfig")
  await writeFile(file, "[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n")
  return { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1" }
}

/** A repository on `main` with `f` and `g`, whose content always has the same length, as one of old. */
export async function repository(root: string) {
  await mkdir(root, { recursive: true })
  git(root, "init", "-q", "-b", "main")
  git(root, "config", "user.name", "Test")
  git(root, "config", "user.email", "test@example.com")
  git(root, "config", "commit.gpgSign", "false")
  for (const name of ["f", "g"]) await writeFile(path.join(root, name), "0000\n")
  git(root, "add", "f", "g")
  git(root, "commit", "-qm", "initial")
  return root
}

/** A repository in `folder` with `f` changed, whose settings name a program of `kind`, and what ran since. */
export async function naming(folder: string, kind: Kind) {
  const root = await repository(path.join(folder, "repository"))
  const ran = path.join(folder, "ran")
  const file = path.join(root, "program")
  await writeFile(file, `#!/bin/sh\necho ran >> '${ran}'\n`)
  await chmod(file, 0o755)
  await appendFile(path.join(root, ".git", "info", "exclude"), "program\n.checks\nmore\n.gitattributes\n")
  await kind.name(root, `echo ran >> '${ran}'`, file)
  await writeFile(path.join(root, "f"), "1111\n")
  rmSync(ran, { force: true })
  return { root, ran: () => (existsSync(ran) ? readFileSync(ran, "utf8") : "") }
}
