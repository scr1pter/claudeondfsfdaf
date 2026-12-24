import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { temporary } from "./git.fixture"

// Vector Local holds back the git and gh commands the desktop app starts itself. git's proxy here is a server on this
// computer that writes down every request and serves bare repositories, so what would have left is seen and nothing
// does; gh is a script that writes down its arguments.

// Vector starts no program from the temporary folder, which an agent may write, so the stand-ins need another place.
const temporaryFolder = await temporary()
const root = temporaryFolder.path
const electronMock = {
  app: { getPath: () => join(root, "data") },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  // No engine runs to check the words of a pull request, so Vector asks: Post anyway.
  dialog: { showMessageBox: async () => ({ response: 0 }) },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => {} },
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))

const { createPullRequest, publishToGithub, pushWithOauth } = await import("./github")
const { cloneGithubRepository } = await import("./github-clone")
const gitlab = await import("./gitlab")
const { refreshAgentEnvironment, resolveAgentPath } = await import("./external-agents")
const { getStore } = await import("./store")
const { vaultSecrets } = await import("./vault-secrets")

const ENVIRONMENT = ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "PATH", "SHELL"] as const
const previous = ENVIRONMENT.map((name) => [name, process.env[name]] as const)
const REASON = "Vector Local blocks Vector's own git requests to internet servers unless you allow one."
let asked: string[] = []
let work: string

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.test", ...args], { cwd }).toString()

const proxy = createServer(async (request, response) => {
  const url = new URL(request.url!, "http://proxy.invalid")
  asked.push(`${request.method} ${url.origin}`)
  const body = Buffer.concat(await Array.fromAsync(request))
  const answer = Bun.spawnSync([join(git(root, "--exec-path").trim(), "git-http-backend")], {
    stdin: body,
    env: {
      PATH: process.env.PATH,
      GIT_PROJECT_ROOT: join(root, "remotes"),
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1),
      REQUEST_METHOD: request.method,
      CONTENT_TYPE: request.headers["content-type"] ?? "",
      CONTENT_LENGTH: String(body.length),
      REMOTE_USER: "t",
      REMOTE_ADDR: "127.0.0.1",
    },
  }).stdout
  const end = answer.indexOf("\r\n\r\n")
  const headers = answer
    .subarray(0, end)
    .toString()
    .split("\r\n")
    .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)] as const)
  response.statusCode = Number(headers.find(([name]) => name === "Status")?.[1].slice(0, 3) ?? 200)
  headers.filter(([name]) => name !== "Status").forEach(([name, value]) => response.setHeader(name, value))
  response.end(answer.subarray(end + 4))
})
// An https remote asks the proxy for a tunnel, which none gets.
proxy.on("connect", (request, socket) => {
  asked.push(`CONNECT ${request.url}`)
  socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")
})

beforeAll(async () => {
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve))
  await Promise.all(["bin", "data", "remotes"].map((name) => mkdir(join(root, name))))
  await writeFile(
    join(root, "bin", "gh"),
    `#!/bin/sh
echo "$*" >> "${join(root, "gh-calls")}"
case "$1 $2" in
  "auth status") echo "Logged in to git.example.test account octo" ;;
  "api "*) case "$*" in *pulls*) echo "https://git.example.test/octo/hello/pull/7" ;; *) echo main ;; esac ;;
  "pr create") echo "https://git.example.test/octo/hello/pull/7" ;;
  "pr view") exit 1 ;;
esac
`,
  )
  await chmod(join(root, "bin", "gh"), 0o755)
  process.env.PATH = `${join(root, "bin")}:${process.env.PATH}`
  // No login shell, whose PATH would come before the script's.
  process.env.SHELL = "/bin/false"
  process.env.GIT_CONFIG_GLOBAL = join(root, "gitconfig")
  process.env.GIT_CONFIG_NOSYSTEM = "1"
  refreshAgentEnvironment()
  if ((await resolveAgentPath("gh")) !== join(root, "bin", "gh")) throw new Error("The real gh would run.")
  vaultSecrets.setKey(randomBytes(32))
  getStore("github-auth").set("token", vaultSecrets.seal("gho_test", "github-token"))
  getStore("gitlab-auth").set("token", vaultSecrets.seal("glpat_test", "gitlab-token"))
})

beforeEach(async () => {
  asked = []
  await writeFile(join(root, "gh-calls"), "")
  await writeFile(
    join(root, "gitconfig"),
    `[http]\n\tproxy = http://127.0.0.1:${(proxy.address() as AddressInfo).port}\n`,
  )
  await rm(join(root, "remotes"), { recursive: true, force: true })
  await Promise.all(
    ["hello", "other"].map(async (name) => {
      const bare = join(root, "remotes", "octo", `${name}.git`)
      await mkdir(bare, { recursive: true })
      git(bare, "init", "-q", "--bare", "-b", "main")
      git(bare, "config", "http.receivepack", "true")
    }),
  )
  work = await mkdtemp(join(root, "work-"))
  git(work, "init", "-q", "-b", "main")
  await writeFile(join(work, "notes.txt"), "private words")
})

afterEach(() => {
  Egress.configure(LocalPolicy.OFF)
  Egress.configureZdr({ enabled: false, web: false })
})

afterAll(async () => {
  vaultSecrets.setKey(undefined)
  proxy.close()
  previous.forEach(([name, value]) => {
    if (value === undefined) delete process.env[name]
    if (value !== undefined) process.env[name] = value
  })
  refreshAgentEnvironment()
  await temporaryFolder[Symbol.asyncDispose]()
})

const local = (...allow: string[]) =>
  Egress.configure(
    LocalPolicy.resolve({
      global: { enabled: true, allow: allow.map((source) => ({ source, reason: "a test" })) },
    }),
  )
const origin = (url: string) => git(work, "remote", "add", "origin", url)
const logged = async <A>(action: () => Promise<A>) => {
  const before = new Set(Egress.events().map((event) => event.id))
  const result = await action()
  return {
    result,
    lines: Egress.events()
      .filter((event) => !before.has(event.id))
      .map((event) => `${event.decision} ${event.source} ${event.origin}`),
  }
}
const ghCalls = async () => (await readFile(join(root, "gh-calls"), "utf8")).trim().split("\n").filter(Boolean)
const received = (name: string) =>
  git(join(root, "remotes", "octo", `${name}.git`), "for-each-ref", "--format=%(refname)").trim()

test("Commit & push sends nothing with Vector Local on, and says so", async () => {
  origin("http://git.example.test/octo/hello.git")
  local()
  const { result, lines } = await logged(() => publishToGithub({ projectPath: work }))
  expect(asked).toEqual([])
  expect(received("hello")).toBe("")
  expect(result).toMatchObject({
    ok: false,
    error: `Vector Local blocked a git request to git.example.test. ${REASON}`,
  })
  expect(lines).toEqual(["block git-remote http://git.example.test"])
})

test("Commit & push arrives and is logged as sent once git requests are allowed", async () => {
  origin("http://git.example.test/octo/hello.git")
  local("git-remote", "github")
  const { result, lines } = await logged(() => publishToGithub({ projectPath: work }))
  expect(result).toMatchObject({ ok: true })
  expect(received("hello")).toBe("refs/heads/main")
  expect(lines[0]).toBe("allow git-remote http://git.example.test")
  expect(lines.filter((line) => !line.startsWith("allow "))).toEqual([])
})

test("Commit & push arrives and is logged with only zero data retention on", async () => {
  origin("http://git.example.test/octo/hello.git")
  Egress.configureZdr({ enabled: true, web: false })
  const { result, lines } = await logged(() => publishToGithub({ projectPath: work }))
  expect(result).toMatchObject({ ok: true })
  expect(received("hello")).toBe("refs/heads/main")
  expect(lines[0]).toBe("allow git-remote http://git.example.test")
})

test("Commit & push arrives and nothing is logged with both off", async () => {
  origin("http://git.example.test/octo/hello.git")
  const { result, lines } = await logged(() => publishToGithub({ projectPath: work }))
  expect(result).toMatchObject({ ok: true })
  expect(received("hello")).toBe("refs/heads/main")
  expect(lines).toEqual([])
})

test("a push is decided on the pushurl git would use, not the address it fetches from", async () => {
  origin("http://git.example.test/octo/hello.git")
  git(work, "remote", "set-url", "--push", "origin", "http://push.example.test/octo/other.git")
  local()
  const { result, lines } = await logged(() => publishToGithub({ projectPath: work }))
  expect(asked).toEqual([])
  expect(result.error).toBe(`Vector Local blocked a git request to push.example.test. ${REASON}`)
  expect(lines).toEqual(["block git-remote http://push.example.test"])
})

test("a push with the GitHub sign-in sends nothing with Vector Local on", async () => {
  local()
  const { result, lines } = await logged(() =>
    pushWithOauth({ projectPath: work, repo: { owner: "octo", name: "hello" } }),
  )
  expect(asked).toEqual([])
  expect(result).toMatchObject({ ok: false, error: `Vector Local blocked a git request to github.com. ${REASON}` })
  expect(lines).toEqual(["block git-remote https://github.com"])
})

test.each(["insteadOf", "pushInsteadOf"])("a push to an address %s rewrites is decided on the new one", async (key) => {
  git(work, "config", `url.http://mirror.example.test/.${key}`, "https://github.com/")
  local()
  const { result, lines } = await logged(() =>
    pushWithOauth({ projectPath: work, repo: { owner: "octo", name: "hello" } }),
  )
  expect(asked).toEqual([])
  expect(result.error).toBe(`Vector Local blocked a git request to mirror.example.test. ${REASON}`)
  expect(lines).toEqual(["block git-remote http://mirror.example.test"])
})

test("a push with the GitLab sign-in sends nothing with Vector Local on", async () => {
  local()
  const { result, lines } = await logged(() =>
    gitlab.pushWithOauth({
      projectPath: work,
      repo: { pathWithNamespace: "octo/hello", httpUrl: "https://gitlab.com/octo/hello.git" },
    }),
  )
  expect(asked).toEqual([])
  expect(result).toMatchObject({ ok: false, error: `Vector Local blocked a git request to gitlab.com. ${REASON}` })
  expect(lines).toEqual(["block git-remote https://gitlab.com"])
})

const clone = (runId: string, parent: string) =>
  cloneGithubRepository(
    { runId, repo: "octo/hello", parent, folder: "hello" },
    {
      sender: 1,
      parent: async () => ({ path: parent, isDefault: false }),
      emit: () => {},
      token: async () => undefined,
      lookup: async (repo) => ({ ok: true, repo, private: false }),
    },
  )

test("Open from GitHub clones nothing with Vector Local on", async () => {
  local()
  const parent = await mkdtemp(join(root, "clones-"))
  const { result, lines } = await logged(() => clone("11111111-2222-4333-8444-555555555555", parent))
  expect(asked).toEqual([])
  expect(result).toMatchObject({ ok: false, error: `Vector Local blocked a git request to github.com. ${REASON}` })
  expect(await readdir(parent)).toEqual([])
  expect(lines).toEqual(["block git-remote https://github.com"])
})

test("a pull request asks GitHub nothing and pushes nothing with Vector Local on", async () => {
  origin("http://git.example.test/octo/hello.git")
  local()
  const { result, lines } = await logged(() => createPullRequest({ projectPath: work, title: "Notes" }))
  expect(asked).toEqual([])
  expect(await ghCalls()).toEqual(["--version"])
  expect(result.ok).toBe(false)
  expect(result.error).toStartWith("Vector Local blocked the GitHub CLI.")
  expect(lines).toEqual(["block github https://api.github.com"])
})

const agentWork = () => {
  origin("http://git.example.test/octo/hello.git")
  git(work, "add", "-A")
  git(work, "commit", "-q", "-m", "start")
  git(work, "push", "-q", join(root, "remotes", "octo", "hello.git"), "main")
  const commit = git(work, "rev-parse", "HEAD").trim()
  git(work, "checkout", "-q", "-b", "vector/agent")
  return {
    projectPath: work,
    title: "Notes",
    into: {
      branch: "main",
      commit,
      from: "vector/agent",
      tree: async () => {
        await writeFile(join(work, "more.txt"), "more private words")
        git(work, "add", "-A")
        return git(work, "write-tree").trim()
      },
    },
  }
}

test("an agent's pull request pushes nothing while only GitHub is allowed", async () => {
  const input = agentWork()
  local("github")
  const { result, lines } = await logged(() => createPullRequest(input))
  expect(asked).toEqual([])
  expect(result).toMatchObject({
    ok: false,
    error: `Vector Local blocked a git request to git.example.test. ${REASON}`,
  })
  expect(lines).toEqual(["allow github https://api.github.com", "block git-remote http://git.example.test"])
})

test("an agent's pull request arrives once both are allowed", async () => {
  const input = agentWork()
  local("github", "git-remote")
  const { result } = await logged(() => createPullRequest(input))
  expect(result).toMatchObject({ ok: true, url: "https://git.example.test/octo/hello/pull/7" })
  // The one request that writes is listed as one.
  expect(Egress.events().filter((event) => event.source === "github" && event.method === "POST")).toHaveLength(1)
  expect(received("hello").split("\n")).toEqual(["refs/heads/main", "refs/heads/vector/agent"])
})

test("a push whose address git cannot give is held back, not taken for one on this computer", async () => {
  origin("http://git.example.test/octo/hello.git")
  local()
  // Answers everything but the questions about remotes, as a git that times out on them would.
  const bin = await mkdtemp(join(root, "bin-"))
  const real = Bun.which("git")!
  await writeFile(
    join(bin, "git"),
    `#!/bin/sh\ncase "$*" in *"remote get-url origin") ;; *remote | *"remote get-url"* | *"ls-remote --get-url"*) exit 128 ;; esac\nexec "${real}" "$@"\n`,
  )
  await chmod(join(bin, "git"), 0o755)
  const before = process.env.PATH
  process.env.PATH = `${bin}:${before}`
  const { result, lines } = await logged(() => publishToGithub({ projectPath: work })).finally(() => {
    process.env.PATH = before
  })
  expect(asked).toEqual([])
  expect(result.ok).toBe(false)
  expect(result.error).toStartWith("Vector Local blocked a git request")
  expect(lines).toEqual(["block git-remote unknown"])
})
