import { expect, test } from "bun:test"
import { $ } from "bun"
import fs from "node:fs/promises"
import path from "node:path"
import { GitConfig } from "@vectordevai/core/git-config"
import { tmpdir } from "./fixture/tmpdir"

// The answer has to be git's own, whatever a person wrote.
test("reads a setting as git does", async () => {
  await using tmp = await tmpdir()
  const file = path.join(tmp.path, "config")
  const text = [
    "# hooksPath = commented",
    "[core] hooksPath = one ; two",
    '[CORE]\n\tHooksPath="a b"/c  # comment',
    "\thooksPath = with\\\n space",
    '\thooksPath = "quoted # ; \\" \\\\ \\t"',
    "\tother = hooksPath = no",
    '[remote "core"]\n\thooksPath = other section',
    "[core]\r\n\thooksPath = crlf\r",
    "\thooksPath =",
    '[other "x]y"]\n\tpath = no\n[core]\n\thooksPath=~/last',
    "",
  ].join("\n")
  await fs.writeFile(file, text)
  const listed = await $`git config --file ${file} -z --get-all core.hooksPath`.quiet().text()
  expect(listed.split("\0")).toHaveLength(8)
  expect(GitConfig.values(text, "core", "hookspath")).toEqual(listed.split("\0").slice(0, -1))
})

test("finds every hooks folder git may use, through what a config includes", async () => {
  await using tmp = await tmpdir()
  const at = (...names: string[]) => path.join(tmp.path, ...names)
  await fs.mkdir(at("repo", ".git"), { recursive: true })
  await fs.writeFile(
    at("repo", ".git", "config"),
    '[include]\n\tpath = ../more\n[includeIf "gitdir:/never/"]\n\tpath = ~/never\n',
  )
  await fs.writeFile(at("repo", "more"), "[core]\n\thooksPath = hooks\n[include]\n\tpath = more\n\tpath = missing\n")
  await fs.writeFile(at("never"), "[core]\n\thooksPath = ~/own\n")
  const input = { settings: at("repo", ".git"), folder: at("repo", ".git"), cwd: at("repo"), env: { HOME: tmp.path } }
  const found = GitConfig.sources(input)
  expect(found.hooks).toEqual([at("repo", ".git", "hooks"), at("repo", "hooks"), at("own")])
  expect(found.files.filter((file) => file.startsWith(tmp.path)).sort()).toEqual(
    [
      at("repo", ".git", "config"),
      at("repo", "more"),
      at("repo", "missing"),
      at("never"),
      at(".gitconfig"),
      at(".config", "git", "config"),
    ].sort(),
  )
  expect(found.unknown).toBe(false)
  expect(GitConfig.sources({ ...input, cwd: undefined }).unknown).toBe(true)
  await fs.writeFile(at(".gitconfig"), "[core]\n\thooksPath = ~someone/hooks\n")
  expect(GitConfig.sources(input).unknown).toBe(true)
})
