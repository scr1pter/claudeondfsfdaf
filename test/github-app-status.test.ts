import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  GITHUB_SERVER_PERMISSIONS,
  readGithubAudit,
  withRepositoryToken,
  type GithubRepoClient,
  type GithubServerPurpose,
} from "../api/_lib/github-app-server"
import { MAX, OpsWorld } from "./ops-fixture"

// R-C5: a `status` token, Vector everywhere's status comment on an issue or pull request. It asks for exactly Issues
// write and Metadata read, writes only a new comment or an edit of one, sends no GraphQL, and is revoked and audited
// like every A48 token. `revert` keeps writing where release-guard.ts decides (S9). GitHub's API is a fake
// (test/ops-fixture.ts); nothing reaches GitHub.

let world: OpsWorld
beforeEach(() => {
  world = new OpsWorld()
  world.github.addRepo(REPO, FULL)
})
afterEach(() => world.close())

const REPO = 42
const FULL = `octo-fixture/repo-${REPO}`

function token<T>(purpose: GithubServerPurpose, use: (client: GithubRepoClient) => Promise<T>) {
  return withRepositoryToken(
    { account: MAX, repositoryId: REPO, installationId: 77, purpose, reason: "everywhere-status" },
    use,
    { fetcher: world.fetcher(), now: world.now },
  )
}

describe("the status token (R-C5)", () => {
  test("asks for exactly Issues write and Metadata read, creates and edits one comment, then is revoked and audited", async () => {
    expect(GITHUB_SERVER_PERMISSIONS.status).toEqual({ issues: "write", metadata: "read" })
    const id = await token("status", async (client) => {
      const created = (await client.write(
        "POST",
        "/issues/7/comments",
        { body: "Working" },
        { kind: "status-comment", number: 7 },
      )) as { id: number }
      await client.write(
        "PATCH",
        `/issues/comments/${created.id}`,
        { body: "Done" },
        { kind: "status-comment", number: 7 },
      )
      return created.id
    })
    expect(world.github.minted).toEqual([
      { repositoryId: REPO, installationId: 77, permissions: { issues: "write", metadata: "read" } },
    ])
    expect(world.github.writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      "POST /issues/7/comments",
      `PATCH /issues/comments/${id}`,
    ])
    expect(world.github.comments.get(`${REPO}#7`)).toEqual([expect.objectContaining({ id, body: "Done" })])
    expect(world.github.live()).toEqual([])
    expect(await readGithubAudit(MAX, world.fetcher())).toEqual([
      expect.objectContaining({
        state: "done",
        purpose: "status",
        reason: "everywhere-status",
        repository: FULL,
        writes: [
          { kind: "status-comment", number: 7 },
          { kind: "status-comment", number: 7 },
        ],
        revoked: true,
        outcome: "ok",
      }),
    ])
  })

  test("any other write, and any GraphQL, is refused before it is sent", async () => {
    const refused: [method: "POST" | "PATCH", path: string][] = [
      ["POST", "/pulls"],
      ["POST", "/git/refs"],
      ["POST", "/git/commits"],
      ["PATCH", "/issues/7"],
      ["POST", "/issues/7/labels"],
      ["PATCH", "/issues/7/comments"],
      ["POST", "/issues/comments/5000"],
      ["POST", "/issues/7/comments?page=2"],
      ["POST", "/issues/7/comments/"],
      ["POST", "/issues/0/comments"],
      ["POST", "/issues/07/comments"],
      ["PATCH", "/issues/comments/5000/reactions"],
      ["PATCH", "/pulls/comments/5000"],
      ["POST", "/issues/7/comments/../../../pulls"],
      // Paths that only end like an allowed one.
      ["POST", "/pulls/9/issues/7/comments"],
      ["PATCH", "/git/refs/heads/issues/comments/5000"],
    ]
    for (const [method, path] of refused)
      await expect(
        token("status", (client) => client.write(method, path, { body: "x" }, { kind: "status-comment" })),
      ).rejects.toMatchObject({ kind: "refused" })
    await expect(
      token("status", (client) => client.graphql("mutation { addComment(input: {}) { clientMutationId } }", {})),
    ).rejects.toMatchObject({ kind: "refused" })
    await expect(
      token("status", (client) => client.graphql("query { viewer { login } }", {}, { kind: "status-comment" })),
    ).rejects.toMatchObject({ kind: "refused" })
    expect(world.github.writes).toEqual([])
    expect(
      world.github.requests.filter((request) => request.method !== "GET" && request.path.startsWith("/repos/")),
    ).toEqual([])
    expect(world.github.requests.some((request) => request.path === "/graphql")).toBe(false)
    expect(world.github.live()).toEqual([])
  })

  test("reads its issue's comments", async () => {
    world.github.comments.set(`${REPO}#7`, [{ id: 1, body: "Hello" }])
    expect(await token("status", (client) => client.get("/issues/7/comments?per_page=100&page=1"))).toEqual([
      { id: 1, body: "Hello" },
    ])
  })
})

describe("the other tokens are unchanged", () => {
  test("a revert token still writes outside the status paths; check and ship tokens cannot write a status comment", async () => {
    await token("revert", (client) =>
      client.write(
        "POST",
        "/git/refs",
        { ref: "refs/heads/vector-revert", sha: world.github.newSha() },
        { kind: "branch" },
      ),
    )
    expect(world.github.writes.map((write) => `${write.method} ${write.path}`)).toEqual(["POST /git/refs"])
    for (const purpose of ["check", "ship"] as const)
      await expect(
        token(purpose, (client) =>
          client.write("POST", "/issues/7/comments", { body: "x" }, { kind: "status-comment" }),
        ),
      ).rejects.toMatchObject({ kind: "refused" })
    expect(world.github.writes).toHaveLength(1)
    expect(world.github.live()).toEqual([])
  })
})
