import { expect, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { readVcsChanges } from "./vcs-changes"

const answering = (status: number, body: unknown) =>
  createVectorClient({
    baseUrl: "http://engine.test",
    throwOnError: true,
    fetch: async () => Response.json(body, { status }),
  })

test("changes the engine lists are shown as they are", async () => {
  const file = { file: "a.ts", patch: "", additions: 1, deletions: 0, status: "modified" as const }
  expect(await readVcsChanges(() => answering(200, [file]).vcs.diff({ mode: "git" }))).toEqual({
    files: [file],
    problem: undefined,
  })
})

test("a repository that Vector does not read says why", async () => {
  const message = "Vector did not run git here. To use it, delete /state/repositories/a.json."
  const client = answering(400, { name: "VcsReadError", data: { message } })
  expect(await readVcsChanges(() => client.vcs.diff({ mode: "git" }))).toEqual({ files: [], problem: message })
})
