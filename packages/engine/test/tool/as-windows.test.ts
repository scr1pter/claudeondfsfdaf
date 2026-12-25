// What Windows does with a path, told on any computer: each file of test/windows changes the path module and the disk
// for its whole process, so it runs in one of its own.
import { expect, test } from "bun:test"
import path from "node:path"

const root = path.join(import.meta.dir, "../..")

for (const name of ["files", "scan", "settings", "shell"])
  test(`on an emulated Windows: ${name}`, async () => {
    const child = Bun.spawn([process.execPath, "test", "--timeout", "30000", `./test/windows/${name}.ts`], {
      cwd: root,
      env: process.env,
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    // The child says which of its tests failed.
    expect(code === 0 ? "" : out + error).toBe("")
  })
