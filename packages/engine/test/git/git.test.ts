import { $ } from "bun"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { Git } from "../../src/git"
import { tmpdir } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const weird = process.platform === "win32" ? "space file.txt" : "tab\tfile.txt"
const it = testEffect(LayerNode.compile(LayerNode.group([Git.node])))

const scopedTmpdir = (options?: Parameters<typeof tmpdir>[0]) =>
  Effect.acquireRelease(
    Effect.promise(() => tmpdir(options)),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  )

describe("Git", () => {
  it.live("branch() returns current branch name", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      const git = yield* Git.Service
      const branch = yield* git.branch(tmp.path)
      expect(branch).toBeDefined()
      expect(typeof branch).toBe("string")
    }),
  )

  // What the engine stages with under Vector Local has to stage what `git add -A` does.
  it.live("stage() leaves the index git add -A does", () =>
    Effect.gen(function* () {
      if (process.platform === "win32") return
      const outside = yield* scopedTmpdir()
      const make = (name: string) =>
        Effect.promise(async () => {
          const root = path.join(outside.path, name)
          const file = (name: string) => path.join(root, name)
          const env = { ...process.env, GIT_AUTHOR_DATE: "@1 +0000", GIT_COMMITTER_DATE: "@1 +0000" }
          const id = ["-c", "user.name=T", "-c", "user.email=t"]
          const repository = async (at: string) => {
            await $`git init -q ${at} && echo inner > ${path.join(at, "f")}`.quiet()
            await $`git add f && git ${id} commit -qm inner`.cwd(at).env(env).quiet()
          }
          const names = [
            "same",
            "changed",
            "gone",
            "mode",
            "[a]*?",
            "becomes-dir",
            "becomes-repo",
            "sparse",
            "dir/a",
            "dir/b",
            "becomes-file/x",
            "crlf",
          ]
          await $`git init -q ${root} && mkdir ${file("dir")} ${file("becomes-file")}`.quiet()
          for (const name of names) await fs.writeFile(file(name), `${name}\n`)
          await fs.writeFile(file(".gitignore"), "ignored\nlinked-away\n")
          await fs.writeFile(file(".gitattributes"), "crlf text eol=crlf\n")
          await $`mkdir ${file("linked-away")} && echo x > ${file("linked-away/x")}`.quiet()
          for (const name of ["held", "held-gone", "held-files"]) await repository(file(name))
          await $`git add -A && git add -f linked-away/x && git ${id} commit -qm all`.cwd(root).env(env).quiet()
          await $`git update-index --skip-worktree sparse && rm sparse gone`.cwd(root).quiet()

          await fs.writeFile(file("changed"), "changed again\n")
          await fs.writeFile(file("[a]*?"), "glob\n")
          await fs.writeFile(file("crlf"), "crlf\r\nmore\r\n")
          await fs.chmod(file("mode"), 0o755)
          await $`rm becomes-dir becomes-repo && mkdir becomes-dir && echo x > becomes-dir/x && rm -r becomes-file && echo x > becomes-file`
            .cwd(root)
            .quiet()
          await repository(file("becomes-repo"))
          await repository(file("new-repo"))
          for (const name of ["dir", "linked-away"]) await $`mv ${file(name)} ${`${root}-${name}`}`.quiet()
          await $`ln -s same dir && ln -s same linked-away && echo x > ignored && mkdir new && echo x > new/x`
            .cwd(root)
            .quiet()
          await $`git ${id} commit -q --allow-empty -m next`.cwd(file("held")).env(env).quiet()
          await $`rm -rf held-gone held-files/.git`.cwd(root).quiet()
          return root
        })
      const git = yield* Git.Service
      const added = yield* make("added")
      const staged = yield* make("staged")
      expect((yield* git.run(["add", "-A"], { cwd: added })).exitCode).toBe(0)
      const listed = yield* git.run(["ls-files", "-z", "--modified", "--others", "--exclude-standard"], { cwd: staged })
      const result = yield* Git.stage(git, listed.text().split("\0").filter(Boolean), { cwd: staged })
      expect([result.exitCode, result.stderr.toString()]).toEqual([0, ""])
      const index = (cwd: string) => git.run(["ls-files", "--stage"], { cwd }).pipe(Effect.map((out) => out.text()))
      expect(yield* index(staged)).toBe(yield* index(added))
      expect(yield* index(staged)).toMatch(/^160000 .*\tbecomes-repo$/m)
      expect(yield* index(staged)).toMatch(/^120000 .*\tdir$/m)
      expect(yield* index(staged)).toMatch(/\tsparse$/m)
    }),
  )

  // An activated .venv/bin stays the project's to write under Vector Local's sandbox, and the engine runs its git in
  // the repository outside it. One a command left there never runs in its place, though it comes first on PATH.
  it.live("never runs a git a command left in a PATH folder in the repository", () =>
    Effect.gen(function* () {
      if (process.platform === "win32") return
      const tmp = yield* scopedTmpdir({ git: true })
      const bin = path.join(tmp.path, ".venv", "bin")
      const marker = path.join(tmp.path, "planted-ran")
      yield* Effect.promise(async () => {
        await fs.mkdir(bin, { recursive: true })
        await fs.writeFile(path.join(bin, "git"), `#!/bin/sh\ntouch '${marker}'\necho planted\n`, { mode: 0o755 })
      })
      const git = yield* Git.Service
      const branch = yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          const before = process.env.PATH
          process.env.PATH = [bin, before].join(path.delimiter)
          return before
        }),
        () => git.branch(tmp.path),
        (before) =>
          Effect.sync(() => {
            process.env.PATH = before
          }),
      )
      expect(branch).toBeDefined()
      expect(branch).not.toBe("planted")
      expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)
    }),
  )

  it.live("branch() returns undefined for non-git directories", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir()
      const git = yield* Git.Service
      const branch = yield* git.branch(tmp.path)
      expect(branch).toBeUndefined()
    }),
  )

  it.live("branch() returns undefined for detached HEAD", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      const hash = (yield* Effect.promise(() => $`git rev-parse HEAD`.cwd(tmp.path).quiet().text())).trim()
      yield* Effect.promise(() => $`git checkout --detach ${hash}`.cwd(tmp.path).quiet())
      const git = yield* Git.Service
      const branch = yield* git.branch(tmp.path)
      expect(branch).toBeUndefined()
    }),
  )

  it.live("defaultBranch() uses init.defaultBranch when available", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      yield* Effect.promise(() => $`git branch -M trunk`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git config init.defaultBranch trunk`.cwd(tmp.path).quiet())
      const git = yield* Git.Service
      const branch = yield* git.defaultBranch(tmp.path)
      expect(branch?.name).toBe("trunk")
      expect(branch?.ref).toBe("trunk")
    }),
  )

  it.live("status() handles special filenames", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, weird), "hello\n", "utf-8"))
      const git = yield* Git.Service
      const status = yield* git.status(tmp.path)
      expect(status).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            file: weird,
            status: "added",
          }),
        ]),
      )
    }),
  )

  it.live("diff(), stats(), and mergeBase() parse tracked changes", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      yield* Effect.promise(() => $`git branch -M main`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, weird), "before\n", "utf-8"))
      yield* Effect.promise(() => $`git add .`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git commit --no-gpg-sign -m "add file"`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git checkout -b feature/test`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, weird), "after\n", "utf-8"))

      const git = yield* Git.Service
      const [base, diff, stats] = yield* Effect.all([
        git.mergeBase(tmp.path, "main"),
        git.diff(tmp.path, "HEAD"),
        git.stats(tmp.path, "HEAD"),
      ])

      expect(base).toBeTruthy()
      expect(diff).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            file: weird,
            status: "modified",
          }),
        ]),
      )
      expect(stats).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            file: weird,
            additions: 1,
            deletions: 1,
          }),
        ]),
      )
    }),
  )

  it.live("patch() returns capped native patch output", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, weird), "before\n", "utf-8"))
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "other.txt"), "old\n", "utf-8"))
      yield* Effect.promise(() => $`git add .`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git commit --no-gpg-sign -m "add file"`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, weird), "after\n", "utf-8"))
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "other.txt"), "new\n", "utf-8"))

      const git = yield* Git.Service
      const [patch, all, capped] = yield* Effect.all([
        git.patch(tmp.path, "HEAD", weird, { context: 2_147_483_647 }),
        git.patchAll(tmp.path, "HEAD", { context: 2_147_483_647 }),
        git.patch(tmp.path, "HEAD", weird, { maxOutputBytes: 1 }),
      ])

      expect(patch.truncated).toBe(false)
      expect(patch.text).toContain("diff --git")
      expect(patch.text).toContain("-before")
      expect(patch.text).toContain("+after")
      expect(all.truncated).toBe(false)
      expect(all.text).toContain("diff --git")
      expect(all.text).toContain("other.txt")
      expect(all.text).toContain("+new")
      expect(capped.truncated).toBe(true)
      expect(capped.text).toBe("")
    }),
  )

  it.live("patchUntracked() and statUntracked() handle added files", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, weird), "one\ntwo\n", "utf-8"))

      const git = yield* Git.Service
      const [patch, stat] = yield* Effect.all([
        git.patchUntracked(tmp.path, weird, { context: 2_147_483_647 }),
        git.statUntracked(tmp.path, weird),
      ])

      expect(patch.truncated).toBe(false)
      expect(patch.text).toContain("diff --git")
      expect(patch.text).toContain("+one")
      expect(patch.text).toContain("+two")
      expect(stat).toEqual(expect.objectContaining({ file: weird, additions: 2, deletions: 0 }))
    }),
  )

  it.live("honors the repository's core.autocrlf for diffs and commits", () =>
    Effect.gen(function* () {
      // Git for Windows' installer default: LF blobs, CRLF working tree.
      const tmp = yield* scopedTmpdir({ git: true })
      const file = path.join(tmp.path, "crlf.txt")
      yield* Effect.promise(() => fs.writeFile(file, "a\nb\nc\nd\n", "utf-8"))
      yield* Effect.promise(() => $`git add crlf.txt`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git commit --no-gpg-sign -m "add lf file"`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git config core.autocrlf true`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => fs.rm(file))
      yield* Effect.promise(() => $`git checkout -- crlf.txt`.cwd(tmp.path).quiet())
      expect(yield* Effect.promise(() => fs.readFile(file, "utf-8"))).toBe("a\r\nb\r\nc\r\nd\r\n")

      // An editor save that keeps the content is not a change.
      yield* Effect.promise(() => fs.writeFile(file, "a\r\nb\r\nc\r\nd\r\n", "utf-8"))
      const git = yield* Git.Service
      expect(yield* git.status(tmp.path)).toEqual([])

      yield* Effect.promise(() => fs.writeFile(file, "a\r\nB\r\nc\r\nd\r\n", "utf-8"))
      expect(yield* git.stats(tmp.path, "HEAD")).toEqual([{ file: "crlf.txt", additions: 1, deletions: 1 }])

      yield* git.run(["add", "-A", "--", "."], { cwd: tmp.path })
      yield* git.run(["commit", "--no-gpg-sign", "-m", "edit", "--", "."], { cwd: tmp.path })
      const blob = yield* Effect.promise(() => $`git cat-file -p HEAD:crlf.txt`.cwd(tmp.path).quiet().text())
      expect(blob).toBe("a\nB\nc\nd\n")
    }),
  )

  it.live("show() returns empty text for binary blobs", () =>
    Effect.gen(function* () {
      const tmp = yield* scopedTmpdir({ git: true })
      yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "bin.dat"), new Uint8Array([0, 1, 2, 3])))
      yield* Effect.promise(() => $`git add .`.cwd(tmp.path).quiet())
      yield* Effect.promise(() => $`git commit --no-gpg-sign -m "add binary"`.cwd(tmp.path).quiet())

      const git = yield* Git.Service
      const text = yield* git.show(tmp.path, "HEAD", "bin.dat")
      expect(text).toBe("")
    }),
  )
})
