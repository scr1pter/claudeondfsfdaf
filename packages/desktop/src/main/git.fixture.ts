import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"

// Repositories an agent has written in, for the tests of desktop main's git. Every one is real, and so is the git.

/**
 * A folder by its real path that stands for a computer, removed when the test ends. Until then its `tmp` is the
 * temporary folder. Every command may write that one, so Vector takes no program from it: a stand-in for an installed
 * one lies elsewhere in the folder, and one planted in a project there is refused for lying in the project.
 */
export async function temporary() {
  const path = await realpath(await mkdtemp(join(tmpdir(), "vector-desktop-git-")))
  const before = process.env.TMPDIR
  await mkdir(join(path, "tmp"))
  process.env.TMPDIR = join(path, "tmp")
  return {
    path,
    async [Symbol.asyncDispose]() {
      if (before === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = before
      await rm(path, { recursive: true, force: true })
    },
  }
}

// Starts git straight, as the person's own terminal does.
export function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

/** A repository on `main` with one committed file, `f`, whose content always has the same length (see `plantFilter`). */
export async function repository(root: string) {
  await mkdir(root, { recursive: true })
  git(root, "init", "-q", "-b", "main")
  git(root, "config", "user.name", "Test")
  git(root, "config", "user.email", "test@example.com")
  await writeFile(join(root, "f"), "0000\n")
  git(root, "add", "f")
  git(root, "commit", "-qm", "initial")
  return root
}

/**
 * Commits a repository in `outer` at `inner` and leaves in it what a command can: a filter whose program makes `marker`,
 * and a changed file, which a git that looks inside reads through that filter to know that it changed.
 */
export async function plantInside(outer: string, marker: string) {
  const inner = await repository(join(outer, "inner"))
  git(outer, "add", "inner")
  git(outer, "commit", "-qm", "inner")
  await plantFilter(inner, marker)
  await writeFile(join(inner, "f"), "1111\n")
  return inner
}

/** Leaves settings in the repository at `inner` that have git run a program that makes `marker` where it reads a file. */
export async function plantFilter(inner: string, marker: string) {
  git(inner, "config", "filter.x.clean", `touch '${marker}'; cat`)
  await mkdir(join(inner, ".git", "info"), { recursive: true })
  await writeFile(join(inner, ".git", "info", "attributes"), "* filter=x\n")
}

/** Leaves a git in the repository's node_modules/.bin that makes `marker`, and returns a PATH that finds it first. */
export async function plantGit(root: string, marker: string) {
  const bin = join(root, "node_modules", ".bin")
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, "git"), `#!/bin/sh\ntouch '${marker}'\necho planted\n`, { mode: 0o755 })
  return [bin, process.env.PATH].join(delimiter)
}

/**
 * Leaves programs that make `marker` in `folder`, outside the repository, and links node_modules/.bin there, as a command
 * can when it may write both. Returns a PATH that finds them first.
 */
export async function plantLinkedBin(root: string, folder: string, marker: string, names: readonly string[]) {
  const bin = join(root, "node_modules", ".bin")
  await Promise.all([folder, join(root, "node_modules")].map((path) => mkdir(path, { recursive: true })))
  for (const name of names)
    await writeFile(join(folder, name), `#!/bin/sh\ntouch '${marker}'\necho planted\n`, { mode: 0o755 })
  await symlink(folder, bin)
  return [bin, process.env.PATH].join(delimiter)
}

/**
 * Installs a git in `folder` that is the real one but for a check whether anything is staged, which fails. Returns a
 * PATH that finds it first.
 */
export async function installFailingCheck(folder: string) {
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, "git"),
    `#!/bin/sh
case " $* " in *" --cached "*"--quiet "*) echo "fatal: the disk is slow" >&2; exit 128;; esac
exec '${real}' "$@"
`,
    { mode: 0o755 },
  )
  return [folder, process.env.PATH].join(delimiter)
}

/** Leaves the file that makes git read its settings from `folder`, which core git-guard.ts refuses to start git over. */
export async function plantCommondir(root: string, folder: string) {
  await mkdir(folder, { recursive: true })
  git(folder, "init", "-q")
  await writeFile(join(root, ".git", "commondir"), `${join(folder, ".git")}\n`)
}
