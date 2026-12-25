import { spawn, spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"

// Vector types in a web page while the person writes in the message box, or in another program. Only a real Electron
// moves the keyboard. Needs a display: `xvfb-run -a bun run test:computer-e2e browser-keyboard` on Linux.

const directory = fileURLToPath(new URL("../", import.meta.url))
const form = `<title>Form</title><form><input id="name"><input id="next"><button>Send</button></form><script>
  const said = []
  document.forms[0].addEventListener("submit", (event) => {
    event.preventDefault()
    said.push("sent " + document.querySelector("#name").value + "/" + document.querySelector("#next").value)
  })
</script>`

for (const [where, away] of [
  ["the message box", false],
  ["another program", true],
] as const)
  test(`Vector fills in a form and the keyboard stays in ${where}`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "vector-browser-keyboard-"))
    const server = createServer((request, response) => {
      response.setHeader("content-type", "text/html")
      response.end(request.url === "/form" ? form : "<title>Vector</title><textarea></textarea>")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("The page's server did not start.")
    const main = path.join(root, "main.cjs")
    const built = spawnSync(
      "bun",
      [
        "build",
        "e2e/fixtures/browser-keyboard.ts",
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
          VECTOR_KEYBOARD_CASE: JSON.stringify({
            userData: path.join(root, "data"),
            url: `http://127.0.0.1:${address.port}/`,
            away,
          }),
        },
      },
    )
    const said: string[] = []
    child.stdout.on("data", (data) => said.push(String(data)))
    child.stderr.on("data", (data) => said.push(String(data)))
    const ended = new Promise<number | null>((resolve) => child.once("exit", resolve))
    try {
      await expect.poll(() => said.join(""), { timeout: 30_000 }).toContain("KEYBOARD")
      const line = said
        .join("")
        .split("\n")
        .find((item) => item.startsWith("KEYBOARD"))!
      expect(JSON.parse(line.slice("KEYBOARD".length))).toEqual({ page: ["sent Ada/x"], moved: 0, kept: true })
    } finally {
      child.kill("SIGKILL")
      await ended
      server.close()
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })
