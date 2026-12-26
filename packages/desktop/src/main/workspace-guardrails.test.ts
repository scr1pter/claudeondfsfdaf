import { afterAll, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { formatValidationForRepair, validateWorkspace } from "./workspace-guardrails"

const root = await mkdtemp(join(tmpdir(), "vector-guardrails-"))
afterAll(() => rm(root, { recursive: true, force: true }))

async function project(name: string, typecheck: string) {
  const directory = join(root, name)
  await Bun.write(join(directory, "package.json"), JSON.stringify({ name, scripts: { typecheck } }))
  await writeFile(join(directory, "bun.lock"), "")
  return directory
}

test("a check that fails is reported as failed", async () => {
  const report = await validateWorkspace(await project("failing", "exit 3"))
  expect(report.checks.map((check) => check.status)).toEqual(["failed"])
  expect(report.passed).toBe(false)
})

// cmd.exe runs package scripts on Windows and reports a missing local tool this way, where a POSIX shell exits 127.
test("a check whose tool is missing from the workspace on Windows is skipped, not failed", async () => {
  const report = await validateWorkspace(
    await project(
      "windows-missing-tool",
      `echo "'tsc' is not recognized as an internal or external command," && exit 1`,
    ),
  )
  expect(report.checks.map((check) => check.status)).toEqual(["skipped"])
  expect(report.passed).toBe(true)
})

test("a failed check's output goes on without its secrets, and what it takes to repair the failure stays", async () => {
  const ordinary = [
    "src/auth/token.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "packages/app/src/session-key.test.ts:48:21 - error TS2339: Property 'apiKey' does not exist on type 'Config'.",
    "(fail) refreshes the access token when it has expired [12.40ms]",
    "(pass) password reset > asks for the old password first [0.31ms]",
    "    at refreshToken (/work/repo/src/auth/refresh.ts:88:15)",
    'Expected: "signed-in"',
    'Received: "signed-out"',
    "tokens: 4096",
    "left-pad@1.3.0 sha512-XI5MPzVNApjAyhQzphX8BkmKsKUxD4LdyK24iZeQGinBN9yTQT3bFlCBy/aVx2HrNcqQGsdot8ghrjyrvMCoEA==",
    "image sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "dist/assets/index-4f1c2a9b.js  212.40 kB",
    "https://github.com/acme/app/commit/2fcf551f5a0c4e8b9d7e6f5a4b3c2d1e0f9a8b7c",
    "FAILED tests/test_password.py::TestPassword::test_reset - assert 1 == 2",
    "3 fail, 118 pass, 9 snapshots",
  ]
  // Assembled here, so no text of a token's shape stands in the source.
  const token = ["ghp", "r1E2".repeat(9)].join("_")
  const directory = await project("printing", "bun print.ts")
  await writeFile(
    join(directory, "print.ts"),
    `console.log(${JSON.stringify(
      [
        ...ordinary,
        "DATABASE_PASSWORD=made-up-pass-7oaks",
        "\u001b[33mSTRIPE_API_KEY\u001b[0m=made-up-key-9pines",
        `fatal: could not read from https://ci:${token}@example.test/repo.git`,
      ].join("\n"),
    )}); process.exit(1)`,
  )
  const report = await validateWorkspace(directory)
  expect(report.checks.map((check) => check.status)).toEqual(["failed"])
  for (const text of [formatValidationForRepair(report), report.failureSummary, report.checks[0]!.output]) {
    for (const secret of ["made-up-pass-7oaks", "made-up-key-9pines", token]) expect(text).not.toContain(secret)
    expect(text).toContain("DATABASE_PASSWORD=[redacted]")
    for (const line of ordinary) expect(text).toContain(line)
  }
})
