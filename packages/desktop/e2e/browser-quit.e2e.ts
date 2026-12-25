import { spawn, spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"

// Vector quits whatever the agent's browsers hold. Their pages wait in one hidden window, and only a real Electron
// closes it with pages in it. Needs a display: `xvfb-run -a bun run test:computer-e2e browser-quit` on Linux.

const directory = fileURLToPath(new URL("../", import.meta.url))

for (const [what, tabs, closes] of [
  ["one agent browser", ["ses_a"]],
  ["two agent browsers", ["ses_a", "ses_b"]],
  ["two tabs in one agent browser", ["ses_a", "ses_a"]],
  ["two agent browsers of two tabs", ["ses_a", "ses_b", "ses_a", "ses_b"]],
  ["a page that closed itself and one still", ["ses_a"], true],
] as const)
  test(`Vector quits with ${what} open, and opens no window on the way`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "vector-browser-quit-"))
    const server = createServer((request, response) => {
      response.setHeader("content-type", "text/html")
      const closing = request.url === "/closes" ? "<script>setTimeout(() => window.close(), 300)</script>" : ""
      response.end(`<title>Page</title><p>A page</p>${closing}`)
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("The page's server did not start.")
    const main = path.join(root, "main.cjs")
    const built = spawnSync(
      "bun",
      [
        "build",
        "e2e/fixtures/browser-quit.ts",
        "--target=node",
        "--format=cjs",
        "--external=electron",
        `--outfile=${main}`,
      ],
      { cwd: directory, encoding: "utf8" },
    )
    expect(built.status, built.stderr).toBe(0)
    const electron = createRequire(import.meta.url)("electron") as unknown as string
    const child = spawn(
      electron,
      [
        ...(process.platform === "linux" && process.env.VECTOR_COMPUTER_E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
        main,
      ],
      {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: root,
          DISPLAY: process.env.DISPLAY,
          XAUTHORITY: process.env.XAUTHORITY,
          VECTOR_QUIT_CASE: JSON.stringify({
            userData: path.join(root, "data"),
            url: `http://127.0.0.1:${address.port}/`,
            tabs,
            closes,
          }),
        },
      },
    )
    const said: string[] = []
    child.stdout.on("data", (data) => said.push(String(data)))
    child.stderr.on("data", (data) => said.push(String(data)))
    const ended = new Promise<number | null>((resolve) => child.once("exit", resolve))
    try {
      await expect.poll(() => said.join(""), { timeout: 30_000 }).toContain("QUIT windows 2")
      const late = new Promise<"still open">((resolve) => setTimeout(() => resolve("still open"), 10_000))
      expect(await Promise.race([ended, late]), said.join("")).toBe(0)
      expect(said.join("")).not.toContain("QUIT opened a window")
      expect(said.join("")).not.toMatch(/JavaScript error|TypeError/)
    } finally {
      child.kill("SIGKILL")
      await ended
      server.close()
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })
