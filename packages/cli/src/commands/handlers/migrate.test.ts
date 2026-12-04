import { describe, expect, test } from "bun:test"
import path from "node:path"

const entry = path.join(import.meta.dir, "../../index.ts")

describe("migrate", () => {
  test("says what v2 does with v1 data and that it changes nothing", async () => {
    const child = Bun.spawn([process.execPath, entry, "migrate"], { stdout: "pipe", stderr: "pipe" })
    const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited])

    expect(code).toBe(0)
    expect(output).toContain("This command changes nothing.")
    expect(output).toContain("v1 sessions share v2's database")
    expect(output).toContain("are not copied")
    expect(output).toContain("The files are not rewritten.")
    expect(output).not.toContain("No migrations to run.")
  })
})
