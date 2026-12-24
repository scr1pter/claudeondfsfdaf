import { expect, test } from "bun:test"
import { ImportProblem } from "./chrome"
import { chromePassword, type RunTool } from "./keychain"

// A made-up tool in place of Apple's: no test opens a keychain.
const answer =
  (failure: Parameters<Parameters<RunTool>[2]>[0], output = ""): RunTool =>
  (_file, _args, done) =>
    done(failure, output)
const problem = (tool: RunTool) =>
  chromePassword(tool).then(
    () => "none",
    (error: unknown) =>
      error instanceof ImportProblem ? { reason: error.reason, text: String(error.stack) } : "other",
  )

test("asks macOS for Chrome's own item and nothing else", async () => {
  const asked: unknown[] = []
  const password = await chromePassword((file, args, done) => {
    asked.push(file, args)
    done(null, "made-up password\n")
  })
  expect(password).toBe("made-up password")
  expect(asked).toEqual([
    "/usr/bin/security",
    ["find-generic-password", "-w", "-s", "Chrome Safe Storage", "-a", "Chrome"],
  ])
})

test("a refused keychain, one without the item, and an empty answer", async () => {
  // 128 is what the tool ends with when the person presses Deny, 51 when this Mac allows no question.
  for (const code of [128, 51, 1, null]) expect(await problem(answer({ code }))).toMatchObject({ reason: "refused" })
  expect(await problem(answer({ code: 44 }))).toMatchObject({ reason: "missing" })
  expect(await problem(answer(null, "\n"))).toMatchObject({ reason: "missing" })
})

test("what the tool printed is in no error", async () => {
  const failure = Object.assign(new Error("Command failed: made-up password"), { code: 1 })
  expect(JSON.stringify(await problem(answer(failure, "made-up password")))).not.toContain("made-up password")
})
