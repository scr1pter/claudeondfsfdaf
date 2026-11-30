import { afterEach, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { checkAppExists } from "./apps"
import { openPathApplicationCommand } from "./open-path"

// The session header lists an "Open in" editor only when checkAppExists says it is installed. On Linux that is an
// executable of the command's name on PATH; a fixture directory stands in for an install.
const path = process.env.PATH
let directory = ""
afterEach(async () => {
  process.env.PATH = path
  if (directory) await rm(directory, { recursive: true, force: true })
  directory = ""
})

describe.skipIf(process.platform !== "linux")("Open in availability on Linux", () => {
  test("lists an editor only when its command is an executable on PATH", async () => {
    directory = await mkdtemp(join(tmpdir(), "vector-open-in-"))
    await writeFile(join(directory, "zed"), "#!/bin/sh\n")
    await chmod(join(directory, "zed"), 0o755)
    await writeFile(join(directory, "cursor"), "not executable")
    process.env.PATH = [join(directory, "missing"), directory].join(delimiter)

    expect(await checkAppExists(openPathApplicationCommand("zed", "linux")!)).toBe(true)
    expect(await checkAppExists(openPathApplicationCommand("cursor", "linux")!)).toBe(false)
    expect(await checkAppExists("vector-no-such-editor")).toBe(false)
  })

  test("Sublime Text is found by its subl command", async () => {
    directory = await mkdtemp(join(tmpdir(), "vector-open-in-"))
    await writeFile(join(directory, "subl"), "#!/bin/sh\n")
    await chmod(join(directory, "subl"), 0o755)
    process.env.PATH = directory

    const command = openPathApplicationCommand("sublime-text", "linux")
    expect(command).toBe("subl")
    expect(await checkAppExists(command!)).toBe(true)
  })
})
