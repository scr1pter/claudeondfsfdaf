import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { spawn } from "../../src/pty/pty.bun"

const library = path.join(import.meta.dir, "../../src/pty/pty.bun.ts")

// What a program in a terminal of a process has as its environment, where that process was started with `started`.
async function shown(program: string, started: Record<string, string>, given: Record<string, string>) {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { spawn } from ${JSON.stringify(library)}
       process.env.LATER = "set since"
       delete process.env.DROPPED
       const terminal = spawn(${JSON.stringify(program)}, [], { name: "xterm", cols: 1000, env: ${JSON.stringify(given)} })
       terminal.onData((text) => process.stdout.write(text))
       terminal.onExit(() => setTimeout(() => process.exit(), 100))`,
    ],
    { env: { PATH: process.env.PATH, HOME: os.tmpdir(), ...started }, stderr: "inherit" },
  )
  const lines = (await new Response(child.stdout).text()).split("\r\n").filter(Boolean)
  // The library adds the person's own shell where none is given.
  return lines.filter((line) => !line.startsWith("SHELL=")).toSorted()
}

test.skipIf(process.platform === "win32")("a terminal gets the environment it is given and nothing else", async () => {
  const started = {
    PLAIN: "from the start",
    DROPPED: "from the start",
    GIVEN: "from the start",
    "BASH_FUNC_odd%%": "() { echo odd; }",
    "ODD 'NAME": "from the start",
  }
  expect(await shown("/usr/bin/env", started, { GIVEN: "a value of its own", EMPTY: "" })).toEqual([
    "EMPTY=",
    "GIVEN=a value of its own",
  ])
  expect(await shown("/usr/bin/env", {}, { GIVEN: "a b", PLAIN: "it's" })).toEqual(["GIVEN=a b", "PLAIN=it's"])
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "vector-pty-environment-"))
  try {
    // Where the names cannot be taken away, nothing is left in them.
    const program = path.join(folder, "a=b")
    await fs.symlink("/usr/bin/env", program)
    const lines = await shown(program, started, { GIVEN: "a value of its own" })
    expect(lines).toContain("GIVEN=a value of its own")
    expect(lines.filter((line) => line.includes("from the start"))).toEqual([])
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
})

test.skipIf(process.platform === "win32")("a program that is not there does not start", () => {
  const start = (file: string, PATH: string) => () =>
    spawn(file, [], { name: "xterm", cwd: os.tmpdir(), env: { PATH } })
  expect(start("/nowhere/vector-program", "/usr/bin:/bin")).toThrow()
  expect(start("vector-program", "/usr/bin:/bin")).toThrow()
  expect(start("env", "/nowhere")).toThrow()
})
