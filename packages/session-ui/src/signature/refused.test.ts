import { expect, test } from "bun:test"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { refusal, refusedTitle } from "./refused"

const failed = (error: string) => refusal({ status: "error", error })

test("the engine's own refusals are told apart, and from a step that failed", () => {
  expect(failed(new PermissionV1.RejectedError().message)).toBe("person")
  expect(failed(`Error: ${new PermissionV1.RejectedError().message}`)).toBe("person")
  expect(failed(new PermissionV1.CorrectedError({ feedback: "No one answered in time." }).message)).toBe("unanswered")
  expect(failed(new PermissionV1.DeniedError({ ruleset: [], permission: "read", pattern: ".env" }).message)).toBe(
    "rule",
  )
  expect(failed("File not found: main.py")).toBeUndefined()
  expect(refusal({ status: "completed" })).toBeUndefined()
})

test("a refused step says what did not happen, and who refused it", () => {
  expect(refusedTitle("read", "person")).toBe("Not read: you denied it")
  expect(refusedTitle("grep", "rule")).toBe("Not searched: a permission rule denies it")
  expect(refusedTitle("some_server_tool", "unanswered")).toBe("Not run: it was declined")
})
