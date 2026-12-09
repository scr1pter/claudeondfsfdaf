import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { generateKeyPairSync } from "node:crypto"
import { readConfig } from "../../../api/_lib/everywhere/config"
import { createGithubAdapter } from "../../../api/_lib/everywhere/github/adapter"
import { APP_STATUS_PAGES, createAppStatusPort } from "../../../api/_lib/everywhere/github/app-status"
import type { GithubStatusTarget } from "../../../api/_lib/everywhere/github/status"
import { claimJob, createJob, offerJob, openReply, readJob, reportJob, settleJob } from "../../../api/_lib/everywhere/jobs"
import { configuredPlatforms, productionHandoffDeps } from "../../../api/_lib/everywhere/runtime"
import type { GithubAppConfiguration } from "../../../api/_lib/github-app"
import { everywhereEnv } from "./lib/everywhere-account"
import { installFetchGuard } from "./lib/everywhere-fetch-guard"
import { routerFixture } from "./lib/everywhere-router"

// R-C5: the App's GitHub status port (github/app-status.ts) over A48's `status` token, driven through the real
// githubStatus and createGithubAdapter. GitHub and the App audit's store are an in-process fake fetch; nothing leaves
// the process. The store's address is a fixture that only that fake answers.

installFetchGuard()

const KV = "https://kv.fixture.invalid"
const saved = { url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN }
beforeAll(() => {
  process.env.KV_REST_API_URL = KV
  process.env.KV_REST_API_TOKEN = "fixture-only"
})
afterAll(() => {
  for (const [name, value] of [["KV_REST_API_URL", saved.url], ["KV_REST_API_TOKEN", saved.token]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const APP: GithubAppConfiguration = {
  id: "4242",
  clientId: "Iv23fixture",
  slug: "vector-fixture",
  privateKey: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
}
const REPOSITORY = { id: 101, fullName: "acme/app" }
const ISSUE = 7

type Comment = { id: number; body: string; user: { type: string }; performed_via_github_app: { id: number } | null }

/** GitHub's API for one App installed on acme/app (installation 77), and the audit store's EVAL. */
function fakeGithub() {
  const state = {
    installed: true,
    comments: [] as Comment[],
    requests: [] as string[],
    minted: [] as Record<string, string>[],
    live: new Set<string>(),
    /** Answers every issues request with this status instead. */
    failIssues: undefined as number | undefined,
  }
  let serial = 0
  let posted = 0
  const own = (body: string): Comment => ({ id: 0, body, user: { type: "Bot" }, performed_via_github_app: { id: Number(APP.id) } })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    if (url.origin === KV) return Response.json({ result: Array.isArray(body) && body[0] === "EVAL" ? 1 : null })
    expect(url.origin).toBe("https://api.github.com")
    state.requests.push(`${method} ${url.pathname}${url.search}`)
    const authorization = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "") ?? ""
    if (url.pathname === "/app/installations/77/access_tokens" && method === "POST") {
      if (!state.installed || JSON.stringify(body.repository_ids) !== JSON.stringify([REPOSITORY.id])) return new Response(null, { status: 404 })
      const token = `ghs_fixture${String(++serial).padStart(12, "0")}`
      state.minted.push(body.permissions)
      state.live.add(token)
      return Response.json({ token, expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions: body.permissions }, { status: 201 })
    }
    if (!state.live.has(authorization)) return new Response(null, { status: 401 })
    if (url.pathname === "/installation/token" && method === "DELETE") {
      state.live.delete(authorization)
      return new Response(null, { status: 204 })
    }
    if (url.pathname === "/installation/repositories")
      return Response.json({ total_count: 1, repositories: [{ id: REPOSITORY.id, full_name: REPOSITORY.fullName, default_branch: "main", private: true }] })
    if (state.failIssues !== undefined) return new Response(null, { status: state.failIssues })
    const root = `/repos/${REPOSITORY.fullName}`
    if (url.pathname === `${root}/issues/${ISSUE}/comments` && method === "GET") {
      const page = Number(url.searchParams.get("page"))
      expect(url.searchParams.get("per_page")).toBe("100")
      return Response.json(state.comments.slice((page - 1) * 100, page * 100))
    }
    if (url.pathname === `${root}/issues/${ISSUE}/comments` && method === "POST") {
      const created = { ...own(body.body), id: 9000 + ++posted }
      state.comments.push(created)
      return Response.json(created, { status: 201 })
    }
    const edit = new RegExp(`^${root}/issues/comments/(\\d+)$`).exec(url.pathname)
    const found = edit && state.comments.find((comment) => comment.id === Number(edit[1]))
    if (found && method === "PATCH") {
      found.body = body.body
      return Response.json(found)
    }
    return new Response(null, { status: 404 })
  }) as typeof fetch
  const port = createAppStatusPort({ fetcher, configuration: () => APP })
  return { state, fetcher, port, own }
}

const target = (account: string): GithubStatusTarget => ({ account, repositoryId: REPOSITORY.id, repository: REPOSITORY.fullName, installationId: 77, issue: ISSUE })

async function running() {
  const f = routerFixture()
  const created = await createJob(f.context(), { platform: "github", installation: "github:77", kind: "mention", sponsor: f.account,
    requester: { account: f.account, userId: "42" }, repository: { ...REPOSITORY, shared: false }, shared: false, task: "", context: [],
    github: { kind: "issue", number: ISSUE, commentId: 99, actorId: 42, event: "issue_comment" }, reply: { ref: `acme/app#${ISSUE}` } })
  if (!created.ok) throw new Error("Fixture job was not created")
  await offerJob(f.context(), created.job.jid)
  const claim = await claimJob(f.context(), { account: f.account, jid: created.job.jid, device: f.computer })
  if (!claim.ok) throw new Error("Fixture claim failed")
  await reportJob(f.context(), { account: f.account, device: f.computer,
    report: { jid: created.job.jid, lease: claim.job.lease.id, seq: 0, milestone: "started" } })
  const github = fakeGithub()
  const view = { jid: created.job.jid, platform: "github" as const, installation: "github:77", shared: false, reply: {} }
  const settle = () => settleJob(f.context(), { account: f.account, device: f.computer,
    settle: { jid: created.job.jid, lease: claim.job.lease.id, outcome: "no-changes", summary: "Done." } })
  const marker = `<!-- vector:job ${created.job.jid} -->`
  return { f, jid: created.job.jid, github, view, settle, marker, adapter: createGithubAdapter({ context: f.context, status: github.port }) }
}

describe("findOwnComment", () => {
  test("finds only the App's own comment ending with the exact marker, across pages", async () => {
    const github = fakeGithub()
    const marker = "<!-- vector:job vej_fixture -->"
    const decoys: Comment[] = [
      // A person quoting the marker, also through the App (a user-to-server token).
      { id: 11, body: `Copied\n\n${marker}`, user: { type: "User" }, performed_via_github_app: { id: Number(APP.id) } },
      { id: 12, body: `Copied\n\n${marker}`, user: { type: "User" }, performed_via_github_app: null },
      // Another App's bot.
      { id: 13, body: `Other\n\n${marker}`, user: { type: "Bot" }, performed_via_github_app: { id: 99 } },
      // The App's own comment for another job, and one where the marker is not at the end.
      { ...github.own(`Other job\n\n<!-- vector:job vej_other -->`), id: 14 },
      { ...github.own(`${marker}\n\nlater text`), id: 15 },
    ]
    const filler = Array.from({ length: 100 - decoys.length }, (_, index) => ({ ...github.own(`Filler ${index}`), id: 100 + index }))
    github.state.comments.push(...decoys, ...filler)
    expect(await github.port.findOwnComment(target("acct"), marker)).toBeUndefined()
    expect(github.state.requests.filter((request) => request.includes("/comments"))).toEqual([
      `GET /repos/acme/app/issues/${ISSUE}/comments?per_page=100&page=1`,
      `GET /repos/acme/app/issues/${ISSUE}/comments?per_page=100&page=2`,
    ])
    github.state.comments.push({ ...github.own(`Working\n\n${marker}`), id: 777 })
    expect(await github.port.findOwnComment(target("acct"), marker)).toEqual({ id: 777 })
    expect(github.state.minted).toEqual([
      { issues: "write", metadata: "read" },
      { issues: "write", metadata: "read" },
    ])
    expect(github.state.live.size).toBe(0)
  })

  test("reads a bounded number of pages on a busy thread", async () => {
    const github = fakeGithub()
    github.state.comments.push(...Array.from({ length: (APP_STATUS_PAGES + 2) * 100 }, (_, index) => ({ ...github.own(`Filler ${index}`), id: 100 + index })))
    expect(await github.port.findOwnComment(target("acct"), "<!-- vector:job vej_fixture -->")).toBeUndefined()
    expect(github.state.requests.filter((request) => request.includes("/comments"))).toHaveLength(APP_STATUS_PAGES)
  })
})

describe("status posts through the App", () => {
  test("a progress post creates the App's comment beside a person's copy of the marker, then edits it in place every 30 s", async () => {
    const s = await running()
    const copy = { id: 50, body: `Copied\n\n${s.marker}`, user: { type: "User" }, performed_via_github_app: null }
    s.github.state.comments.push(copy)
    await s.adapter.progress(s.view, "laptop")
    expect(s.github.state.comments).toHaveLength(2)
    const posted = s.github.state.comments[1]!
    expect(posted.body).toBe(`Working on your computer\n\n${s.marker}`)
    expect(copy.body).toBe(`Copied\n\n${s.marker}`)
    expect(openReply(s.f.context(), (await readJob(s.f.store, s.jid))!)?.statusCommentId).toBe(posted.id)
    // Within 30 s a progress post sends nothing, not even a token request.
    const before = s.github.state.requests.length
    await s.adapter.progress(s.view, "editing")
    expect(s.github.state.requests).toHaveLength(before)
    s.f.fake.clock.advance(31_000)
    await createGithubAdapter({ context: s.f.context, status: s.github.port }).progress(s.view, "editing")
    expect(s.github.state.requests.filter((request) => request.startsWith("PATCH "))).toEqual([`PATCH /repos/acme/app/issues/comments/${posted.id}`])
    expect(posted.body).toContain("Working on your computer: ")
    await s.settle()
    await s.adapter.finish(s.view, { text: "Done." })
    expect(s.github.state.comments).toHaveLength(2)
    expect(posted.body).toBe(`Done.\n\n${s.marker}`)
    expect(s.github.state.requests.filter((request) => request.startsWith("POST /repos/"))).toHaveLength(1)
    expect(s.github.state.live.size).toBe(0)
  })

  test("a lost comment id is found again by the App's own marker, not a person's copy", async () => {
    const s = await running()
    s.github.state.comments.push(
      { id: 50, body: `Copied\n\n${s.marker}`, user: { type: "User" }, performed_via_github_app: { id: Number(APP.id) } },
      { ...s.github.own(`Working on your computer\n\n${s.marker}`), id: 60 },
    )
    await s.adapter.progress(s.view, "laptop")
    expect(s.github.state.requests.filter((request) => request.startsWith("PATCH "))).toEqual(["PATCH /repos/acme/app/issues/comments/60"])
    expect(s.github.state.comments).toHaveLength(2)
    expect(openReply(s.f.context(), (await readJob(s.f.store, s.jid))!)?.statusCommentId).toBe(60)
  })

  test("a status comment deleted after its post is posted again, so the result still reaches the thread", async () => {
    const s = await running()
    await s.adapter.progress(s.view, "laptop")
    const first = s.github.state.comments[0]!
    // Someone deletes the App's comment; the job still holds its id.
    s.github.state.comments.splice(0, 1)
    await s.settle()
    await s.adapter.finish(s.view, { text: "Done." })
    expect(s.github.state.requests.filter((request) => request.startsWith("PATCH "))).toEqual([`PATCH /repos/acme/app/issues/comments/${first.id}`])
    expect(s.github.state.comments.map((comment) => comment.body)).toEqual([`Done.\n\n${s.marker}`])
    const reposted = s.github.state.comments[0]!
    expect(reposted.id).not.toBe(first.id)
    expect(openReply(s.f.context(), (await readJob(s.f.store, s.jid))!)?.statusCommentId).toBe(reposted.id)
    expect(s.github.state.live.size).toBe(0)
  })

  test("a terminal post throws while GitHub is unavailable, so the outbox retries it", async () => {
    const s = await running()
    await s.settle()
    s.github.state.failIssues = 503
    await expect(s.adapter.finish(s.view, { text: "Done." })).rejects.toMatchObject({ kind: "unavailable" })
    expect(openReply(s.f.context(), (await readJob(s.f.store, s.jid))!)?.statusCommentId).toBeUndefined()
    s.github.state.failIssues = undefined
    await s.adapter.finish(s.view, { text: "Done." })
    expect(s.github.state.comments.map((comment) => comment.body)).toEqual([`Done.\n\n${s.marker}`])
  })

  test("without the App on the repository a progress post is skipped quietly and a terminal post throws", async () => {
    const s = await running()
    s.github.state.installed = false
    await s.adapter.progress(s.view, "laptop")
    expect(s.github.state.comments).toEqual([])
    await s.settle()
    await expect(s.adapter.finish(s.view, { text: "Done." })).rejects.toMatchObject({ kind: "not-installed" })
    // A refusal is quiet for progress only, too.
    s.github.state.installed = true
    s.github.state.failIssues = 403
    await expect(s.adapter.finish(s.view, { text: "Done." })).rejects.toMatchObject({ kind: "refused" })
    expect(s.github.state.comments).toEqual([])
  })

  test("a progress post refused by GitHub is skipped quietly and sets no throttle", async () => {
    const s = await running()
    s.github.state.failIssues = 403
    await s.adapter.progress(s.view, "laptop")
    s.github.state.failIssues = undefined
    await s.adapter.progress(s.view, "editing")
    expect(s.github.state.comments).toHaveLength(1)
  })

  test("a progress post while GitHub is unavailable throws", async () => {
    const s = await running()
    s.github.state.failIssues = 503
    await expect(s.adapter.progress(s.view, "laptop")).rejects.toMatchObject({ kind: "unavailable" })
  })
})

describe("production wiring (runtime.ts)", () => {
  test("with the flag off there is no status port and the App settings are never read", () => {
    let reads = 0
    const env = new Proxy({}, { get: () => { reads++; return "true" } })
    expect(productionHandoffDeps(readConfig({}), env)).toEqual({})
    const f = routerFixture()
    let built = 0
    const platforms = configuredPlatforms({ config: () => ({ ...f.config, enabled: false }), context: f.context, ports: f.ports,
      githubStatus: () => { built++; return undefined } })
    expect(platforms).toEqual({})
    expect([reads, built]).toEqual([0, 0])
  })

  test("with the flag on the handoff has the status port only where the App is switched on for production", () => {
    const config = readConfig(everywhereEnv())
    expect(Object.keys(productionHandoffDeps(config, { VECTOR_GITHUB_APP_ENABLED: "true" })).sort()).toEqual(["binding", "ports", "status", "verify"])
    expect(Object.keys(productionHandoffDeps(config, { VECTOR_GITHUB_APP_ENABLED: "true", VERCEL_ENV: "production" })).sort()).toEqual(["binding", "ports", "status", "verify"])
    for (const env of [{}, { VECTOR_GITHUB_APP_ENABLED: "1" }, { VECTOR_GITHUB_APP_ENABLED: "true", VERCEL_ENV: "preview" }])
      expect(Object.keys(productionHandoffDeps(config, env)).sort()).toEqual(["binding", "ports", "verify"])
  })

  test("with GitHub listed the platforms carry a github adapter built with the status port", async () => {
    const s = await running()
    let built = 0
    const platforms = configuredPlatforms({ config: () => s.f.config, context: s.f.context, ports: s.f.ports,
      githubStatus: () => { built++; return s.github.port } })
    expect(platforms.github?.id).toBe("github")
    expect(built).toBe(1)
    await platforms.github!.progress(s.view, "laptop")
    expect(s.github.state.comments.map((comment) => comment.body)).toEqual([`Working on your computer\n\n${s.marker}`])
    const unlisted = configuredPlatforms({ config: () => readConfig(everywhereEnv("slack")), context: s.f.context, ports: s.f.ports,
      githubStatus: () => { built++; return s.github.port } })
    expect(unlisted.github).toBeUndefined()
    expect(built).toBe(1)
  })
})
