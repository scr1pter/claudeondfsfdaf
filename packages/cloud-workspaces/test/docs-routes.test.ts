import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { validateEngineCommand, type EngineCommand } from "../src/protocol"

// docs/vector/build/cloud-workspaces.md says which engine routes the browser may reach through a workspace. Each
// connected-tools route CW-24b allows is named there, and each one named is a route validateEngineCommand allows, so
// the doc and the gateway cannot drift apart without this test failing.
const doc = readFileSync(join(import.meta.dir, "../../../docs/vector/build/cloud-workspaces.md"), "utf8")
const workspaceId = "f0b91863-7c08-409d-bbfa-81452f5f3a65"
const run = "cr_0123456789abABCDEFGHIJKLMN"
const engine = (method: EngineCommand["method"], path: string, body?: unknown): EngineCommand => ({
  action: "engine",
  workspaceId,
  method,
  path,
  ...(body === undefined ? {} : { body }),
})
const routes: { readonly named: string; readonly sample: EngineCommand }[] = [
  {
    named: "`GET /experimental/connect?sessionID=`",
    sample: engine("GET", "/experimental/connect?sessionID=ses_example"),
  },
  {
    named: "`GET /experimental/connect/runs?sessionID=`",
    sample: engine("GET", "/experimental/connect/runs?sessionID=ses_example"),
  },
  { named: "`GET /experimental/connect/runs/:runID`", sample: engine("GET", `/experimental/connect/runs/${run}`) },
  {
    named: "`POST /experimental/connect/runs/:runID/cancel`",
    sample: engine("POST", `/experimental/connect/runs/${run}/cancel`),
  },
  {
    named: "`POST /experimental/session/:sessionID/connect`",
    sample: engine("POST", "/experimental/session/ses_example/connect", {
      to: "vectorscope",
      target: { kind: "uncommitted" },
      background: true,
    }),
  },
]

test("the workspaces doc names each connected-tools route the engine gateway allows (CW-24b)", () => {
  for (const route of routes) {
    expect(() => validateEngineCommand(route.sample), route.named).not.toThrow()
    expect(doc, route.named).toContain(route.named)
  }
})
