import { describe, expect, test } from "bun:test"
import { join } from "node:path"

// Every git desktop main starts goes through ./git, which never runs one from a repository and asks core's git-guard.ts
// first (see there). This is a lint over main's source that keeps it so: every file that can start a process is listed
// below with what it starts and in how many places, and none but ./git may name git as the program. A file that starts
// one more process fails here until someone has read it, and so does a listed file that no longer does. If the new
// process is git, use execGit (or gitCommand, for a caller that must hold the process) instead of changing a count. If
// it starts git by name itself, it is `inside`: it takes its environment from ./git, and must not run in a repository a
// git that looks inside the ones in it (gitEnvironment).
//
// Each file is transpiled first, so comments and types drop out. Every text that names git as a program or starts a
// command line with it counts, wherever it stands, so a call of a helper that starts what it is given is found too. A
// program held in a variable cannot be told apart from any other, which is why the places are counted; one whose name
// is put together from pieces is not found. What a dependency starts is not covered.

const MAIN = import.meta.dir

// How a file starts git: `helper` is ./git itself, `command` starts what gitCommand returns, `inside` starts a program
// that starts git itself, with an environment from ./git, and `none` starts none. A process is out of sight of what
// holds back Vector Local's requests, so each says too how Vector Local decides where it goes (`asks`, ASKS).
type Entry = { git: "helper" | "command" | "inside"; asks: keyof typeof ASKS; starts: number; why: string }
type Other = { git: "none"; starts: number; why: string }

// The question each kind of start asks before it: git by the address it would really use, the GitHub CLI as GitHub, and
// Brain Vault by the one address it has. The Vercel CLI asks as Vector Cloud. `never` is for a program that connects
// nowhere.
const ASKS = {
  connect: /\bconnectRefusal\(/,
  gh: /\bghRefusal\(/,
  vercel: /\bEgress\.decide\(\{\s*source: "vector-cloud"/,
  vault: /\bEgress\.decide\(\{\s*source: "git-remote"/,
  never: /^/,
}

const INVENTORY: Record<string, Entry | Other> = {
  "apps.ts": { git: "none", starts: 1, why: "where or which, to find an installed app." },
  "computer-helper.ts": { git: "none", starts: 2, why: "The computer-use helper, and codesign to check whose it is." },
  "computer-startup.ts": { git: "none", starts: 1, why: "whoami.exe, to know whether Vector runs elevated." },
  "cookie-import/keychain.ts": {
    git: "none",
    starts: 1,
    why: "macOS's security tool by its path, for the password of a browser's cookies the person asked to import.",
  },
  "external-agents.ts": {
    git: "none",
    starts: 4,
    why: "The coding agents' and editors' CLIs by the path found for each, whose git is their own, and taskkill.",
  },
  "git.ts": { git: "helper", asks: "connect", starts: 1, why: "execGit, which every other git goes through." },
  "github-access.ts": {
    git: "inside",
    asks: "never",
    starts: 1,
    why: "gh auth token, in no project, which reads this computer's own sign-in and connects nowhere.",
  },
  "github-clone.ts": {
    git: "command",
    asks: "connect",
    starts: 2,
    why: "git clone, which reports progress and is stopped with everything it started, and taskkill for that.",
  },
  "github.ts": {
    git: "inside",
    asks: "gh",
    starts: 1,
    why: "gh, which reads the project's remotes and pushes with git; with Vector Local on never gh pr create, whose git status looks inside the repositories in it.",
  },
  "github-target.ts": { git: "none", starts: 1, why: "ssh -G, for the server a name in the ssh settings stands for." },
  "image-convert.ts": { git: "none", starts: 1, why: "The system's image converter." },
  "ipc.ts": { git: "none", starts: 1, why: "The system's opener for a file or an app." },
  "mac-update-installer.ts": { git: "none", starts: 1, why: "The macOS update installer script." },
  "publish.ts": {
    git: "inside",
    asks: "vercel",
    starts: 1,
    why: "The project's build, whose git is its own, and the Vercel CLI, which runs git status in the project: with Vector Local on it finds no repository.",
  },
  "runtime-bootstrap.ts": {
    git: "none",
    starts: 1,
    why: "which or where, to find uvx and npx.",
  },
  "shell-env.ts": { git: "none", starts: 1, why: "The person's login shell, for its environment." },
  "vault-github.ts": {
    git: "command",
    asks: "vault",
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

// Texts that name git as a program would be named, or as a command line starts, and start none: each stands for one place.
const NAMED: Record<string, readonly string[]> = {
  // Commands the person may run in a terminal.
  "ci-watch.ts": [
    'command: "git init"',
    'command: "git remote add origin https://github.com/<owner>/<repo>.git"',
    'command: "git remote set-url origin https://github.com/<owner>/<repo>.git"',
    'command: "git switch -c <branch>"',
  ],
  "cloud-console.ts": ["Stop tracking it with \\`git rm --cached .env\\`"],
  "cloud-supabase-keys.ts": ["Stop tracking it with `git rm --cached .env`"],
  // What the search for a git outside every repository is for, what git says of its version, and the account in an SSH
  // address.
  "github-clone.ts": ['outsideAgentPath("git"', "/git version (", 'url.username !== "git"'],
  "github.ts": Array(2).fill("`git push exited with code"),
  "gitlab.ts": ["`git push exited with code"],
  // Which way a file's change is shown (submodules and files the review names).
  "parallel-workspaces.ts": Array(2).fill('kind: "git"'),
  "vault-github.ts": ['"git took too long and was stopped."'],
}
// An execGit that is told not to ask: only for the background jobs' git, which asks about its one address itself.
const DECIDED = /\bdecided:\s*true\b/
// A line of a log that says which git ./git ran.
const LOGGED = /\brecord\(\s*["'`]git /g

const PROCESS_MODULE =
  /["'`](?:(?:node:)?child_process|(?:@lydell\/)?node-pty|bun-pty|cross-spawn|execa|simple-git)["'`]/
const BUN = /\bBun\s*\.\s*(?:spawn|spawnSync|\$)(?![\w$])|\bfrom\s*["'`]bun["'`]/
const BINDING = /\bimport\s*\{([^{}]*)\}\s*from\s*["'`](?:node:)?child_process["'`]\s*;?/g
const GIT = "git(?:\\.(?:exe|com|cmd|bat))?"
const NAMES_GIT = new RegExp(
  [
    // As a whole text, or as the first word of one.
    `["'\`]${GIT}["'\`\\s]`,
    // By a path.
    `[\\\\/]${GIT}["'\`\\s]`,
    // Further on in a command line: after another command, a variable's value or a program that starts the one it names.
    `(?:(?:[;&|\n]|\\$\\()\\s*|\\w=\\S*\\s+|\\b(?:command|do|else|env|exec|nohup|sudo|then|time|xargs)\\s+)${GIT}\\s+[a-z-]`,
  ].join("|"),
)
const IMPORTED = /\bfrom\s*"[^"]*"|\bimport\(\s*"[^"]*"\s*\)/g
const TS = new Bun.Transpiler({ loader: "ts" })

/** What is wrong with a file of main's, as sentences for whoever added it. */
function problems(
  file: string,
  source: string,
  entry: Entry | Other | undefined = INVENTORY[file],
  named = NAMED[file] ?? [],
) {
  const code = TS.transformSync(source)
  const starts = countStarts(code)
  const stray = named
    .reduce((rest, text) => rest.replace(text, ""), code)
    .replace(LOGGED, "")
    .replace(IMPORTED, "")
    .replace(/\\[nrt]/g, " ; ")
  return [
    ...(starts > 0 && !entry ? [`${file} starts a process and is not listed`] : []),
    ...(entry && starts !== entry.starts ? [`${file} starts ${starts} processes, not ${entry.starts}`] : []),
    ...(opaque(code) ? [`${file} reaches a process module other than by importing plain names from it`] : []),
    ...(entry?.git !== "helper" && NAMES_GIT.test(stray) ? [`${file} names git itself, not through ./git`] : []),
    ...(entry?.git === "command" && !startsCommand(code) ? [`${file} does not start what gitCommand returned`] : []),
    ...(entry?.git === "inside" && !/\b(?:gitEnvironment|outsideEnvironment)\(/.test(code)
      ? [`${file} does not take the environment of a program that starts git from ./git`]
      : []),
    ...(entry && entry.git !== "none" && !ASKS[entry.asks].test(code)
      ? [`${file} does not ask Vector Local where its git or GitHub CLI goes`]
      : []),
    ...(DECIDED.test(code) && file !== "everywhere-git.ts"
      ? [`${file} tells execGit that it has asked Vector Local itself`]
      : []),
  ]
}

// Whether every answer of gitCommand's is started with its own arguments and environment.
function startsCommand(code: string) {
  const asked = [...code.matchAll(/(?:\bconst (\w+) = (?:await GitPrograms\.aside\(\(\) => )?)?\bgitCommand\(/g)].map(
    (match) => match[1],
  )
  return (
    asked.length > 0 &&
    asked.every((name) =>
      new RegExp(`\\bspawn\\([\\w.]+, ${name}\\.args, \\{[^{}]*\\benv: ${name}\\.env\\b`).test(code),
    )
  )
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

  test.each(Object.entries(NAMED))("%s still has each text listed for it", async (file, named) => {
    const code = TS.transformSync(await Bun.file(join(MAIN, file)).text())
    const places = (text: string) => code.split(text).length - 1
    expect(named.filter((text) => places(text) !== named.filter((other) => other === text).length)).toEqual([])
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
    ["by its path", `import { runCli } from "./external-agents"\nrunCli("/usr/bin/git", ["status"], 1000)`],
    ["by its path on Windows", String.raw`runCli("C:\\Program Files\\Git\\cmd\\git.exe", ["status"], 1000)`],
    ["in a folder found before", "runCli(`${folder}/git`, ['status'], 1000)"],
    ["in a line handed to a helper", `runBuild("git status --porcelain", directory)`],
    ["in a line held for a helper", `runProcess({ command: "git diff --check", cwd: directory, shell: true })`],
    ["after another command", `runBuild("cd app && git status", directory)`],
    ["after a variable's value", `runBuild("LC_ALL=C git status", directory)`],
    ["on a later line", "runBuild(`set -e\n  git status`, directory)"],
    ["in a shell of Bun's", "Bun.$`git status`"],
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

  test("a git started with other arguments or another environment than gitCommand gave is found", () => {
    const file = "vault-github.ts"
    const start = (args: string, env: string) =>
      problems(
        file,
        `import { spawn } from "node:child_process"
Egress.decide({ source: "git-remote", url })
const command = gitCommand(args, cwd, env)
spawn(command.file, ${args}, { cwd, env: ${env}, windowsHide: true })`,
        INVENTORY[file],
        [],
      )
    const found = [`${file} does not start what gitCommand returned`]
    expect(start("command.args", "command.env")).toEqual([])
    expect(start("[...args]", "command.env")).toEqual(found)
    expect(start("command.args", "env")).toEqual(found)
  })

  test("a git or a GitHub CLI that starts without asking Vector Local where it goes is found", async () => {
    const without = async (file: string, question: string) => {
      const source = await Bun.file(join(MAIN, file)).text()
      expect(source).toContain(question)
      return problems(file, source.replaceAll(question, "nothing("))
    }
    const found = (file: string) => [`${file} does not ask Vector Local where its git or GitHub CLI goes`]
    expect(await without("git.ts", "connectRefusal(")).toEqual(found("git.ts"))
    expect(await without("github-clone.ts", "connectRefusal(")).toEqual(found("github-clone.ts"))
    expect(await without("github.ts", "ghRefusal(")).toEqual(found("github.ts"))
    expect(await without("vault-github.ts", "Egress.decide(")).toEqual(found("vault-github.ts"))
    expect(problems("ci-watch.ts", 'execGit(["fetch"], { cwd, decided: true })', undefined, [])).toEqual([
      "ci-watch.ts tells execGit that it has asked Vector Local itself",
    ])
  })

  test("a program that starts git itself with an environment of its own is found", () => {
    const source = `import { execFile } from "node:child_process"\nexecFile(gh, args, { env: ENV }, done)`
    expect(problems("github-access.ts", source.replace("ENV", "outsideEnvironment(project, env)"))).toEqual([])
    expect(problems("github-access.ts", source.replace("ENV", "agentEnvironment()"))).toEqual([
      "github-access.ts does not take the environment of a program that starts git from ./git",
    ])
  })

  test("types, comments and words about git are not starts", () => {
    const source = `import type { ChildProcess } from "node:child_process"
// execFile("git", ["status"]) is what this file must not do.
export const message = "The git remote is not the allowed one."
export const label = "GitHub's git"
export const run = (git: Deps["git"], child: ChildProcess) => git(child)`
    expect(problems("new.ts", source)).toEqual([])
  })
})
