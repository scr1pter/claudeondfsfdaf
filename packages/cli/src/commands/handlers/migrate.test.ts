import { describe, expect, test } from "bun:test"
import { EOL } from "node:os"
import path from "node:path"

const entry = path.join(import.meta.dir, "../../index.ts")

describe("migrate", () => {
  test("says what v2 does with v1 data and that it changes nothing", async () => {
    const child = Bun.spawn([process.execPath, entry, "migrate"], { stdout: "pipe", stderr: "pipe" })
    const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited])

    expect(code).toBe(0)
    // It opens with what it does, not with a claim that v1 data needs no migration: v2 shows no v1 messages.
    expect(output.split(EOL)[0]).toBe("This command changes nothing.")
    expect(output).toContain("What v2 does with v1 data:")
    expect(output).toContain("v1 sessions share v2's database")
    expect(output).toContain("are not copied: v2 shows none of them")
    expect(output).toContain("The files are not rewritten.")
    expect(output).not.toContain("No migrations to run.")
    expect(output).not.toContain("Nothing to migrate")
  })
})
