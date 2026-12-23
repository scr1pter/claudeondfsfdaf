import { describe, expect, test } from "bun:test"
import { join } from "node:path"

// Every git desktop main starts goes through ./git, which never runs one from a repository and asks core's git-guard.ts
// first (see there). This is a lint over main's source that keeps it so: every file that can start a process is listed
// below with what it starts and in how many places, and none but ./git may name git as the program. A file that starts
// one more process fails here until someone has read it, and so does a listed file that no longer does. If the new
// process is git, use execGit (or gitCommand, for a caller that must hold the process) instead of changing a count.
//
// Each file is transpiled first, so comments and types drop out. A program held in a variable cannot be told apart from
// any other, which is why the places are counted. What a dependency starts is not covered.

const MAIN = import.meta.dir

// How a file starts git: `helper` is ./git itself, `command` starts what gitCommand returns, `none` starts none.
type Entry = { git: "helper" | "command" | "none"; starts: number; why: string }

const INVENTORY: Record<string, Entry> = {
  "apps.ts": { git: "none", starts: 1, why: "where or which, to find an installed app." },
  "computer-helper.ts": { git: "none", starts: 2, why: "The computer-use helper, and codesign to check whose it is." },
  "computer-startup.ts": { git: "none", starts: 1, why: "whoami.exe, to know whether Vector runs elevated." },
  "external-agents.ts": {
    git: "none",
    starts: 4,
    why: "The coding agents' and editors' CLIs by the path found for each, and taskkill.",
  },
  "git.ts": { git: "helper", starts: 1, why: "execGit, which every other git goes through." },
  "github-access.ts": { git: "none", starts: 1, why: "gh auth token, in no project." },
  "github-clone.ts": {
    git: "command",
    starts: 2,
    why: "git clone, which reports progress and is stopped with everything it started, and taskkill for that.",
  },
  "github.ts": {
    git: "none",
    starts: 1,
    why: "gh, which starts git by name itself, so in a project with gitEnvironment.",
  },
  "image-convert.ts": { git: "none", starts: 1, why: "The system's image converter." },
  "ipc.ts": { git: "none", starts: 1, why: "The system's opener for a file or an app." },
  "mac-update-installer.ts": { git: "none", starts: 1, why: "The macOS update installer script." },
  "publish.ts": { git: "none", starts: 1, why: "The project's build and the hosting service's CLI." },
  "runtime-bootstrap.ts": {
    git: "none",
    starts: 1,
    why: "which or where, to find uvx and npx.",
  },
  "shell-env.ts": { git: "none", starts: 1, why: "The person's login shell, for its environment." },
  "vault-github.ts": {
    git: "command",
    starts: 1,
    why: "Brain Vault's git, which core reads as bytes and feeds on stdin.",
  },
  "voice-synthesis.ts": { git: "none", starts: 1, why: "The system's speech program." },
  "workspace-guardrails.ts": { git: "none", starts: 1, why: "The project's own check commands." },
  "wsl/runtime.ts": {
    git: "none",
    starts: 3,
    why: "wsl.exe and the Windows tools that set WSL up, one in a terminal.",
  },
  "wsl/sidecar.ts": { git: "none", starts: 1, why: "The engine inside WSL." },
}

// `git` as a word of its own in a string that is not the program of a process.
const NAMED: Record<string, readonly string[]> = {
  // The candidates for git, of which only one outside every repository is taken; and the account in an SSH address.
  "github-clone.ts": ['agentCandidatePaths("git"', 'url.username !== "git"'],
}

const PROCESS_MODULE =
  /["'`](?:(?:node:)?child_process|(?:@lydell\/)?node-pty|bun-pty|cross-spawn|execa|simple-git)["'`]/
const BUN = /\bBun\s*\.\s*(?:spawn|spawnSync|\$)(?![\w$])|\bfrom\s*["'`]bun["'`]/
const BINDING = /\bimport\s*\{([^{}]*)\}\s*from\s*["'`](?:node:)?child_process["'`]\s*;?/g
const GIT_WORD = /["'`]git(?:\.exe|\.com|\.cmd)?["'`]/g
const GIT_LINE = /(?:\b(?:exec|execSync|spawn|spawnSync)\s*\(|["'`]-l?i?c["'`]\s*,)\s*["'`]git(?:\.exe)?\s/
const TS = new Bun.Transpiler({ loader: "ts" })

/** What is wrong with a file of main's, as sentences for whoever added it. */
function problems(file: string, source: string, entry: Entry | undefined = INVENTORY[file], named = NAMED[file] ?? []) {
  const code = TS.transformSync(source)
  const starts = countStarts(code)
  const stray = named.reduce((rest, text) => rest.replace(text, ""), code)
  return [
    ...(starts > 0 && !entry ? [`${file} starts a process and is not listed`] : []),
    ...(entry && starts !== entry.starts ? [`${file} starts ${starts} processes, not ${entry.starts}`] : []),
    ...(opaque(code) ? [`${file} reaches a process module other than by importing plain names from it`] : []),
    ...(stray.match(GIT_WORD) || GIT_LINE.test(stray) ? [`${file} names git itself, not through ./git`] : []),
    ...(entry?.git === "command" && !/\bgitCommand\s*\(/.test(code) ? [`${file} does not ask gitCommand`] : []),
  ]
}

// Every use of a name bound from child_process, called or handed on, and a terminal's or Bun's own spawn.
function countStarts(code: string) {
  const names = [...code.matchAll(BINDING)].flatMap((match) => match[1]!.split(",").map((name) => name.trim()))
  const rest = code.replace(BINDING, "")
  return [
    ...names.filter(Boolean).map((name) => `(?<![\\w$."'\`])${name}(?![\\w$"'\`:])`),
    "\\bpty\\.spawn\\(",
    BUN.source,
  ]
    .map((pattern) => rest.match(new RegExp(pattern, "g"))?.length ?? 0)
    .reduce((sum, count) => sum + count, 0)
}

// A renamed or a whole-module import would hide a start from the count. A terminal's module is loaded late by name.
function opaque(code: string) {
  const bound = [...code.matchAll(BINDING)].some((match) => /\bas\b/.test(match[1]!))
  const rest = code.replace(BINDING, "").replace(/\bload\(["'`]@lydell\/node-pty["'`]\)/g, "")
  return bound || PROCESS_MODULE.test(rest)
}

const sources = (await Array.fromAsync(new Bun.Glob("**/*.{ts,tsx,mts,cts,js,mjs,cjs}").scan({ cwd: MAIN })))
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => !/\.(?:test|fixture)\.\w+$/.test(file))
  .sort()

describe("git starts in desktop main", () => {
  test("every file that starts a process is listed, and only ./git starts git", async () => {
    const found = await Promise.all(
      sources.map(async (file) => problems(file, await Bun.file(join(MAIN, file)).text())),
    )
    expect(sources.length).toBeGreaterThan(100)
    expect(found.flat()).toEqual([])
  })

  test("no entry is stale", () => {
    expect([...Object.keys(INVENTORY), ...Object.keys(NAMED)].filter((file) => !sources.includes(file))).toEqual([])
  })

  test.each([
    ["by name", `import { execFile } from "node:child_process"\nexecFile("git", ["status"], () => {})`],
    [
      "by name with a promise",
      `import { execFile } from "child_process"\nconst run = promisify(execFile)\nrun("git", [])`,
    ],
    ["as a default", `import { spawn } from "node:child_process"\nspawn(options.command ?? "git", args)`],
    ["in a shell line", `import { exec } from "node:child_process"\nexec("git status", () => {})`],
    ["through a shell", `import { spawn } from "node:child_process"\nspawn("sh", ["-c", "git status"])`],
    ["on Windows", `import { spawnSync } from "node:child_process"\nspawnSync("git.exe", [])`],
    ["through Bun", `Bun.spawn(["git", "status"])`],
    ["through a list", `const command = ["git", "status"]\nrun(command)`],
  ])("a git started %s is found, in a new file and in a listed one", (_, source) => {
    expect(problems("new.ts", source)).toContain("new.ts names git itself, not through ./git")
    expect(problems("github-clone.ts", source)).toContain("github-clone.ts names git itself, not through ./git")
  })

  test("a start whose program is a variable is found by the count", () => {
    const source = `import { execFile } from "node:child_process"\nexecFile(program, args, done)`
    expect(problems("new.ts", source)).toEqual(["new.ts starts a process and is not listed"])
    const twice = `${source}\nexecFile(other, args, done)`
    expect(problems("image-convert.ts", source)).toEqual([])
    expect(problems("image-convert.ts", twice)).toEqual(["image-convert.ts starts 2 processes, not 1"])
  })

  test.each([
    `import { execFile as run } from "node:child_process"\nrun(program)`,
    `import * as processes from "node:child_process"\nprocesses.execFile(program)`,
    `import processes from "node:child_process"\nprocesses.execFile(program)`,
    `const { execFile } = await import("node:child_process")\nexecFile(program)`,
    `const processes = require("child_process")\nprocesses.execFile(program)`,
  ])("a process module reached another way is refused: %s", (source) => {
    expect(problems("new.ts", source)).toContain(
      "new.ts reaches a process module other than by importing plain names from it",
    )
  })

  test("types, comments and words about git are not starts", () => {
    const source = `import type { ChildProcess } from "node:child_process"
// execFile("git", ["status"]) is what this file must not do.
export const message = "git took too long and was stopped."
export const run = (git: Deps["git"], child: ChildProcess) => git(child)`
    expect(problems("new.ts", source)).toEqual([])
  })
})
