import { installFetchGuard } from "../../../web/test/lib/everywhere-fetch-guard"
import { afterEach, expect, test } from "bun:test"
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { createJobId, randomId, type EverywhereJob } from "@vectordevai/schema/everywhere"
import { offerPublicKey, signOffer } from "../../../../api/_lib/everywhere/offer"
import type { RunnerGit } from "./everywhere-git"
import { createLedger, type RunnerLedger } from "./everywhere-ledger"
import type { RunnerDeps, SafeWorktree } from "./everywhere-runner"
import { createEverywhereJobs, type EverywhereLink } from "./everywhere-wiring"
import type { GithubAccess } from "./github-api"
import type { RemoteStatus } from "./remote-link"

// #150's production wiring (everywhere-wiring.ts `githubThread`): a claimed GitHub issue job's thread is read through
// readAuthorizedGithubThread with the wired jobs client's hosted proof, the runner's signal and the injected GitHub
// sign-in. The GitHub API and the jobs service are one loopback server; nothing else is reached.

installFetchGuard()
afterEach(() => Egress.configure(LocalPolicy.OFF))

const ENGINE = "http://127.0.0.1:4096"
const ACCOUNT = randomUUID()
const TOKEN = `vct_${Buffer.from(JSON.stringify({ v: 1, sub: ACCOUNT })).toString("base64url")}.fixture-signature`
const SIGNING = { kid: "test-signing-key", key: generateKeyPairSync("ed25519").privateKey }
const KEYS = { [SIGNING.kid]: offerPublicKey(SIGNING).publicKey }
const THREAD = "/api/everywhere/jobs/github-thread"
/** The GitHub routes that return thread text: the issue, the trigger comment and the comment list. */
const BODIES = ["/repos/acme/app/issues/7", "/repos/acme/app/issues/comments/99", "/repos/acme/app/issues/7/comments"]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(condition: () => boolean, ms = 5_000) {
  const end = Date.now() + ms
  while (!condition()) {
    if (Date.now() > end) throw new Error("condition never held")
    await sleep(5)
  }
}

type Seen = { path: string; method: string; device: string | null; authorization: string | null; body?: unknown }

/** One loopback server for the jobs routes and the GitHub API, recording every request in order. */
function service(input: { lease: string; proof: { status: number } }) {
  const seen: Seen[] = []
  const timestamp = "2026-11-12T01:00:00Z"
  const requester = { id: 42, login: "requester", type: "User" }
  const writer = { id: 43, login: "writer", type: "User" }
  const trigger = {
    id: 99, body: "@vector Fix retry handling.", user: requester, created_at: timestamp, updated_at: timestamp,
    issue_url: "https://api.github.com/repos/acme/app/issues/7",
  }
  const issue = { id: 700, number: 7, title: "Retries", body: "Retry three times.", user: writer, created_at: timestamp, updated_at: timestamp }
  const repository = { id: 101, node_id: "R_fixture101", full_name: "acme/app", visibility: "private", private: true }
  const jobFor = (jid: string): EverywhereJob => {
    const now = Date.now()
    return {
      v: 1, jid, platform: "github", kind: "mention", requester: { label: "Requester", self: true },
      repository: { id: 101, fullName: "acme/app", shared: false }, task: "", context: [],
      github: { kind: "issue", number: 7, commentId: 99, actorId: 42, event: "issue_comment" },
      limits: { maxUsd: 1, minutes: 5, deadline: now + 300_000 }, reply: { format: "markdown", maxChars: 1500 },
      lease: { id: input.lease, expiresAt: now + 300_000 },
    }
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const text = request.method === "POST" ? await request.text() : ""
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined
      seen.push({
        path: url.pathname,
        method: request.method,
        device: request.headers.get("x-vector-device"),
        authorization: request.headers.get("authorization"),
        ...(body ? { body } : {}),
      })
      switch (url.pathname) {
        case "/api/everywhere/jobs/pending":
          return Response.json({ offers: [], waiting: 0 })
        case "/api/everywhere/jobs/claim":
          return Response.json({ job: jobFor(String(body?.jid)) })
        case THREAD:
          return Response.json({ expiresAt: Date.now() + 10_000 }, { status: input.proof.status })
        case "/api/everywhere/jobs/decline":
          return Response.json({ recorded: true })
        // The first report stops the job, so nothing after the thread read (git, worktree, session) is reached.
        case "/api/everywhere/jobs/report":
          return Response.json({ action: "stop" })
        case "/api/everywhere/jobs/settle":
          return Response.json({ settled: true })
        case "/graphql":
          return Response.json({ data: { node: { __typename: "Repository", id: repository.node_id,
            nameWithOwner: repository.full_name, issue: { number: 7 } } } })
        case "/user":
          return Response.json(requester)
        case "/repositories/101":
          return Response.json(repository)
        case "/repos/acme/app/issues/7":
          return Response.json(issue)
        case "/repos/acme/app/issues/comments/99":
          return Response.json(trigger)
        case "/repos/acme/app/issues/7/comments":
          return Response.json([])
        case "/repos/acme/app/collaborators/writer/permission":
          return Response.json({ permission: "write", user: { id: 43 } })
      }
      return Response.json({ message: "Not Found" }, { status: 404 })
    },
  })
  return { seen, origin: server.url.origin, stop: () => server.stop(true) }
}

/** The runner's git, enough to map the listed folder; the job never gets as far as a fetch. */
function mappedGit(): RunnerDeps["git"] {
  const unused = () => {
    throw new Error("Not reached in these cases")
  }
  return () => {
    const git: RunnerGit = {
      run: async (args) => (args[0] === "symbolic-ref" ? "origin/main\n" : ""),
      unchanged: async () => true,
      mapping: async () => "mapped",
      snapshot: unused,
      fetch: unused,
      stage: unused,
      commit: unused,
      push: unused,
    }
    return git
  }
}

const WORKTREE: SafeWorktree = {
  policy: "unattended-v1",
  create: async () => {
    throw new Error("Not reached in these cases")
  },
}

/** createEverywhereJobs as remote-runtime.ts builds it, on a Remote link that is on and online. */
async function computer(githubAccess: () => Promise<GithubAccess | undefined>, proof = { status: 200 }) {
  const root = await mkdtemp(path.join(tmpdir(), "ev150-"))
  const project = path.join(root, "app")
  await mkdir(project)
  const lease = randomId()
  const jobs = service({ lease, proof })
  const device = randomBytes(16).toString("base64url")
  const stored: { value?: RunnerLedger } = {}
  const config = { everywhere: { enabled: true, projects: [{ directory: project, repository: "acme/app" }] }, locked: [] }
  const status: RemoteStatus = { enabled: true, state: "online", phones: [], limit: 0, viewers: 0, pairing: { state: "idle" } }
  const link: EverywhereLink = { status: () => status, device: () => device, jobsChanged: async () => {} }
  const engineFetcher = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (url.pathname !== "/global/config" || init?.method) throw new Error("Only GET /global/config is read")
      return Response.json(config)
    },
    { preconnect: () => undefined },
  ) as typeof fetch
  const wiring = createEverywhereJobs({
    engine: { url: ENGINE, password: "owner-secret" },
    token: async () => TOKEN,
    events: (signal) =>
      (async function* () {
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }))
      })(),
    ledgerPath: "/fixture/user-data/everywhere/runner.json",
    keys: KEYS,
    ledger: createLedger({
      read: async () => stored.value,
      write: async (state) => void (stored.value = state),
      now: () => Date.now(),
    }),
    service: { url: jobs.origin },
    fetcher: engineFetcher,
    git: mappedGit(),
    githubAccess,
    runnerEngine: () => {
      throw new Error("No unattended session is created in these cases")
    },
    safeWorktree: WORKTREE,
    localPolicy: () => LocalPolicy.OFF,
  })
  wiring.start(link)
  await until(() => wiring.state() === "on" && jobs.seen.some((item) => item.path === "/api/everywhere/jobs/pending"))
  return {
    jobs,
    wiring,
    lease,
    device,
    /** Every request after the claim, without the waiting-job asks that run beside it. */
    afterClaim: () => {
      const paths = jobs.seen.map((item) => item.path).filter((item) => item !== "/api/everywhere/jobs/pending")
      return paths.slice(paths.indexOf("/api/everywhere/jobs/claim") + 1)
    },
    async [Symbol.asyncDispose]() {
      wiring.stop()
      await jobs.stop()
      await rm(root, { recursive: true, force: true })
    },
  }
}

const offer = (jid: string) => signOffer(SIGNING, { account: ACCOUNT, jid, now: Date.now() }).offer

test("a claimed GitHub job's thread read goes through the wired proof, with the claim's jid and lease, before any body", async () => {
  const githubToken = randomBytes(32).toString("hex")
  const access: string[] = []
  await using env = await computer(async () => {
    access.push("read")
    return { token: githubToken, source: "vector", apiUrl: env.jobs.origin }
  })
  const jid = createJobId(Date.now())
  expect(await env.wiring.offer(offer(jid))).toBe(true)
  await until(() => env.jobs.seen.some((item) => item.path === "/api/everywhere/jobs/settle"))
  expect(env.afterClaim()).toEqual([
    "/user",
    "/repositories/101",
    "/graphql",
    THREAD,
    ...BODIES,
    "/repos/acme/app/collaborators/writer/permission",
    "/api/everywhere/jobs/report",
    "/api/everywhere/jobs/settle",
  ])
  // The hosted proof is the wired jobs client's: this device, the desktop sign-in and the claim's own jid and lease.
  expect(env.jobs.seen.filter((item) => item.path === THREAD)).toEqual([
    { path: THREAD, method: "POST", device: env.device, authorization: `Bearer ${TOKEN}`, body: { jid, lease: env.lease } },
  ])
  // Every GitHub read used the injected Vector sign-in, which was read once before the proof and once after it.
  for (const item of env.jobs.seen.filter((entry) => !entry.path.startsWith("/api/")))
    expect(item.authorization).toBe(`Bearer ${githubToken}`)
  expect(access).toEqual(["read", "read"])
  expect(env.jobs.seen.some((item) => item.path === "/api/everywhere/jobs/decline")).toBe(false)
})

test.each([
  { mode: "no GitHub sign-in", access: undefined },
  { mode: "the GitHub CLI's login", access: "gh" as const },
  { mode: "a refused hosted proof", access: "vector" as const, status: 404 },
])("with $mode the claimed GitHub job declines trigger-changed and no thread body is read", async (input) => {
  await using env = await computer(
    async () => (input.access ? { token: randomBytes(32).toString("hex"), source: input.access, apiUrl: env.jobs.origin } : undefined),
    { status: input.status ?? 200 },
  )
  const jid = createJobId(Date.now())
  expect(await env.wiring.offer(offer(jid))).toBe(true)
  await until(() => env.jobs.seen.some((item) => item.path === "/api/everywhere/jobs/decline"))
  expect(env.jobs.seen.filter((item) => item.path === "/api/everywhere/jobs/decline").map((item) => item.body)).toEqual([
    { jid, device: env.device, reason: "trigger-changed", lease: env.lease },
  ])
  const after = env.afterClaim()
  expect(after.filter((item) => BODIES.includes(item))).toEqual([])
  // Only a Vector sign-in reaches GitHub or the proof at all; a refused proof stops right after it.
  expect(after).toEqual(
    input.access === "vector"
      ? ["/user", "/repositories/101", "/graphql", THREAD, "/api/everywhere/jobs/decline"]
      : ["/api/everywhere/jobs/decline"],
  )
})
