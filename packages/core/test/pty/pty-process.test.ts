import { afterEach, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { PtyProcess } from "../../src/pty/process"

// F8: a terminal's foreground group is read with the fixed /bin/ps, never a `ps` found on PATH, which a repository's
// folder may lead with. POSIX only, as foreground() is.
describe.skipIf(process.platform === "win32")("PtyProcess.foreground", () => {
  test("reads a positive group for a running pid with /bin/ps, never a ps found on PATH", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vector-pty-process-"))
    try {
      const marker = path.join(dir, "ran")
      await fs.writeFile(path.join(dir, "ps"), `#!/bin/sh\ntouch "${marker}"\necho 1\n`, { mode: 0o755 })
      // A child of its own, started with the fake first on PATH: the runtime resolves a bare name from the PATH it
      // started with, so changing this process's PATH would not reach it.
      const child = spawnSync(
        process.execPath,
        [
          "-e",
          `const { PtyProcess } = await import(${JSON.stringify(path.join(import.meta.dir, "../../src/pty/process.ts"))}); console.log(PtyProcess.foreground(process.pid))`,
        ],
        {
          encoding: "utf8",
          env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}` },
          timeout: 10_000,
        },
      )
      expect(child.status).toBe(0)
      const group = Number(child.stdout.trim())
      expect(Number.isInteger(group) && group > 0).toBe(true)
      expect(await Bun.file(marker).exists()).toBe(false)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  test("returns a pid that is not usable unchanged", () => {
    expect(PtyProcess.foreground(-1)).toBe(-1)
    expect(PtyProcess.foreground(0)).toBe(0)
  })
})

describe.skipIf(process.platform === "win32")("PtyProcess.prompting", () => {
  test("is true for a shell that holds its terminal, and false while a job of it does", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vector-pty-process-"))
    try {
      const look = path.join(dir, "look.ts")
      const lines = path.join(dir, "lines.sh")
      await fs.writeFile(
        look,
        `import { PtyProcess } from ${JSON.stringify(path.join(import.meta.dir, "../../src/pty/process.ts"))}\nconsole.log("seen", PtyProcess.prompting(process.ppid, "bash"))\n`,
      )
      // With job control on, as in an interactive shell, a program the shell starts takes the terminal.
      await fs.writeFile(lines, `"${process.execPath}" "${look}"\nset -m\n"${process.execPath}" "${look}"\ntrue\n`)
      // `script` gives the shell a terminal of its own.
      const child = spawnSync(
        "script",
        process.platform === "darwin"
          ? ["-q", "/dev/null", "/bin/bash", lines]
          : ["-qec", `exec /bin/bash ${lines}`, "/dev/null"],
        { encoding: "utf8", timeout: 20_000 },
      )
      expect(Bun.stripANSI(child.stdout).match(/seen \w+/g)).toEqual(["seen true", "seen false"])
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  test("is false for another program in the shell's place, and for a pid that is not usable", () => {
    expect(PtyProcess.prompting(process.pid, "bash")).toBe(false)
    expect(PtyProcess.prompting(-1, "bash")).toBe(false)
  })
})

describe.skipIf(process.platform === "win32")("PtyProcess.waiting", () => {
  for (const line of ["", "sleep 30 &"])
    test(`is true for a shell that waits for a line${line && " beside a job in the background"}`, async () => {
      const shell = interactive(line)
      expect(await until(() => PtyProcess.waiting(shell.pid, "bash"))).toBe(true)
      expect(PtyProcess.waiting(shell.pid, "zsh")).toBe(false)
    })

  // What `wait` waits for is known only on Linux.
  for (const line of [
    "sleep 30",
    "x=$(sleep 30)",
    "while :; do :; done",
    ...(process.platform === "linux" ? ["sleep 30 & wait"] : []),
  ])
    test(`is false for a shell that has not come to the end of ${line}`, async () => {
      const shell = interactive("")
      expect(await until(() => PtyProcess.waiting(shell.pid, "bash"))).toBe(true)
      shell.terminal?.write(`${line}\n`)
      expect(await until(() => !PtyProcess.waiting(shell.pid, "bash"))).toBe(true)
      expect(Array.from({ length: 5 }, () => PtyProcess.waiting(shell.pid, "bash"))).toEqual(Array(5).fill(false))
    })

  test("is false for a pid that is not usable", () => {
    expect(PtyProcess.waiting(-1, "bash")).toBe(false)
  })

  const shells: Bun.Subprocess[] = []
  afterEach(() => shells.splice(0).forEach((shell) => PtyProcess.signal(shell.pid, "SIGKILL")))

  function interactive(line: string) {
    const shell = Bun.spawn(["/bin/bash", "--norc", "--noprofile", "-i"], { terminal: { cols: 80, rows: 24 } })
    shells.push(shell)
    if (line) shell.terminal?.write(`${line}\n`)
    return shell
  }

  async function until(done: () => boolean, tries = 100): Promise<boolean> {
    if (done()) return true
    if (tries === 0) return false
    await Bun.sleep(50)
    return until(done, tries - 1)
  }
})
