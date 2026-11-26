import { describe, expect, test } from "bun:test"
import { createServer } from "node:http"
import path from "node:path"
import { HostedGit } from "@/hosted/git"
import { tmpdir } from "../fixture/fixture"

// git for a job on a cloud computer (item 23): clone, fetch and push are `POST /v1/git` on hostd's Unix socket. hostd
// here is a fake listening on a socket in the test's own folder; nothing reaches GitHub or any other host.

type Seen = { method?: string; url?: string; body: Record<string, unknown> }

async function fakeHostd(socket: string, answer: (body: Record<string, unknown>) => { status: number; body: unknown }) {
  const seen: Seen[] = []
  const server = createServer(async (request, response) => {
    let text = ""
    for await (const chunk of request) text += chunk
    const body = JSON.parse(text) as Record<string, unknown>
    seen.push({ method: request.method, url: request.url, body })
    const reply = answer(body)
    const out = JSON.stringify(reply.body)
    response
      .writeHead(reply.status, { "content-type": "application/json", "content-length": Buffer.byteLength(out) })
      .end(out)
  })
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  return { seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

const repository = { owner: "octo-org", name: "app" }

describe("git through hostd on a cloud computer", () => {
  test("clone, fetch and push reach hostd's /v1/git with exactly its bodies", async () => {
    await using dir = await tmpdir()
    const socket = path.join(dir.path, "hostd.sock")
    const hostd = await fakeHostd(socket, (body) => ({
      status: 200,
      body: body.op === "clone" ? { ok: true, path: "/data/work/app" } : { ok: true },
    }))
    try {
      // Only the repository's owner and name go to hostd, whatever else a caller's object holds.
      const held = { ...repository, token: "never-sent" }
      expect(await HostedGit.run({ socket }, { op: "clone", repository: held, directory: "app" })).toEqual({
        ok: true,
        path: "/data/work/app",
      })
      expect(await HostedGit.run({ socket }, { op: "fetch", repository, directory: "app" })).toEqual({ ok: true })
      expect(
        await HostedGit.run({ socket }, { op: "push", repository, directory: "app", branch: "vector/fix-login" }),
      ).toEqual({ ok: true })
      expect(hostd.seen).toEqual([
        { method: "POST", url: "/v1/git", body: { op: "clone", repository, directory: "app" } },
        { method: "POST", url: "/v1/git", body: { op: "fetch", repository, directory: "app" } },
        {
          method: "POST",
          url: "/v1/git",
          body: { op: "push", repository, directory: "app", branch: "vector/fix-login" },
        },
      ])
    } finally {
      await hostd.close()
    }
  })

  test("a push hostd refuses surfaces as one fixed line; a clone or fetch keeps hostd's reason", async () => {
    // The fixed line itself, word for word (lead ruling for item 23): a push refusal never varies with hostd's answer.
    expect(HostedGit.PUSH_REFUSED).toBe(
      "The cloud computer did not push this branch: pushing from a cloud computer is not set up yet.",
    )
    await using dir = await tmpdir()
    const socket = path.join(dir.path, "hostd.sock")
    const answers: { status: number; body: unknown }[] = [
      // What hostd answers while the owner's git-token route does not exist (hostd.ts tokenSource).
      { status: 200, body: { ok: false, message: "Vector did not hand out a token for this repository." } },
      { status: 409, body: { ok: false, message: "The agent is not working right now." } },
      { status: 200, body: { ok: false, message: "Vector pushes only to branches named vector/…" } },
      { status: 200, body: { ok: false, message: "That folder already exists." } },
      { status: 200, body: { ok: false, message: "There is no\nrepository in that folder." } },
      { status: 500, body: { unexpected: true } },
    ]
    const hostd = await fakeHostd(socket, () => answers.shift()!)
    try {
      const push = { op: "push", repository, directory: "app", branch: "vector/fix-login" } as const
      for (let index = 0; index < 3; index++)
        expect(await HostedGit.run({ socket }, push)).toEqual({ ok: false, message: HostedGit.PUSH_REFUSED })
      expect(await HostedGit.run({ socket }, { op: "clone", repository, directory: "app" })).toEqual({
        ok: false,
        message: "That folder already exists.",
      })
      expect(await HostedGit.run({ socket }, { op: "fetch", repository, directory: "app" })).toEqual({
        ok: false,
        message: "There is no repository in that folder.",
      })
      expect(await HostedGit.run({ socket }, { op: "fetch", repository, directory: "app" })).toEqual({
        ok: false,
        message: HostedGit.UNAVAILABLE,
      })
      expect(hostd.seen).toHaveLength(6)
    } finally {
      await hostd.close()
    }
    // With no hostd to answer, a push is still the fixed line, and a clone says git is not available.
    const missing = path.join(dir.path, "nobody.sock")
    const unanswered = { op: "push", repository, directory: "app", branch: "vector/x" } as const
    expect(await HostedGit.run({ socket: missing }, unanswered)).toEqual({ ok: false, message: HostedGit.PUSH_REFUSED })
    expect(await HostedGit.run({ socket: missing }, { op: "clone", repository, directory: "app" })).toEqual({
      ok: false,
      message: HostedGit.UNAVAILABLE,
    })
  })
})
