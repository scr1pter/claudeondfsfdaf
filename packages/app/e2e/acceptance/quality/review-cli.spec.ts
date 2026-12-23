import { execFile, execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, harness, lastUserText, test } from "../helpers"
import { CHANGED, reviewerHits, reviewerReply, reviewProject, type Finding } from "./support"

// `vector review` (feature 42's CLI). Each test runs the real command, the engine's own entry point under Bun as the
// harness starts the engine, in a test project. It gets a data and config folder of its own inside the run's temporary
// folder (two engines never share a database), the harness's model catalog, no proxy but loopback, and one provider: the
// scripted model server the rest of the suite uses. Its reviewer turns reach that server like the app's do.

const engineDir = fileURLToPath(new URL("../../../../engine/", import.meta.url))

const OFF_BY_ONE: Finding = {
  path: "src/list.ts",
  line: 3,
  severity: "concern",
  category: "bug",
  title: "Off by one in last()",
  body: "items[index] reads one past the end, so last() returns undefined for every array.",
  confidence: 0.9,
  suggestion: "  return items[index - 1]",
}

/** Runs `vector review <args>` in `project` and returns its exit code and output. */
async function vectorReview(project: string, name: string, args: string[]) {
  const root = harness().root
  const own = path.join(root, "cli", name)
  const dirs = {
    XDG_CONFIG_HOME: path.join(own, "config"),
    XDG_DATA_HOME: path.join(own, "data"),
    XDG_STATE_HOME: path.join(own, "state"),
    XDG_CACHE_HOME: path.join(own, "cache"),
    TMPDIR: path.join(own, "tmp"),
  }
  await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })))
  const dead = "http://127.0.0.1:9"
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: path.join(root, "home"),
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    ...dirs,
    HTTP_PROXY: dead,
    HTTPS_PROXY: dead,
    ALL_PROXY: dead,
    http_proxy: dead,
    https_proxy: dead,
    all_proxy: dead,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: root,
    VECTOR_CONFIG_CONTENT: JSON.stringify(providerConfig(harness().model)),
    VECTOR_DISABLE_MODELS_FETCH: "true",
    VECTOR_MODELS_PATH: path.join(root, "models-api.json"),
    VECTOR_DISABLE_AUTOUPDATE: "true",
    VECTOR_DISABLE_LSP_DOWNLOAD: "true",
    VECTOR_BRAIN_EMBED: "off",
  }
  const command = [
    "--no-install",
    ...preloads(env).map((file) => `--preload=${file}`),
    "run",
    "--conditions=browser",
    path.join(engineDir, "src/index.ts"),
    "review",
    ...args,
  ]
  // A command that had to be killed reports -1, never an exit code a test expects.
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      "bun",
      command,
      { cwd: project, env, timeout: 90_000, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (error as { code?: unknown }).code : 0
        resolve({ code: typeof code === "number" ? code : -1, stdout, stderr })
      },
    )
  })
}

/** The engine's bunfig.toml preloads by absolute path, resolved from the engine's folder as the harness does. */
function preloads(env: Record<string, string>) {
  const script = `
    const dir = process.argv.at(-1)
    const config = Bun.TOML.parse(await Bun.file(dir + "/bunfig.toml").text())
    console.log([config.preload ?? []].flat().map((name) => Bun.resolveSync(name, dir)).join("\\n"))
  `
  return execFileSync("bun", ["--no-install", "-e", script, engineDir], { cwd: env.HOME, env, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
}

/** One OpenAI-compatible provider, the scripted model server, as the harness configures the engine. */
function providerConfig(modelURL: string) {
  return {
    model: "scripted/test-model",
    small_model: "scripted/test-model",
    provider: {
      scripted: {
        name: "Scripted",
        id: "scripted",
        env: [],
        npm: "@ai-sdk/openai-compatible",
        models: {
          "test-model": {
            id: "test-model",
            name: "Test Model",
            attachment: false,
            reasoning: false,
            temperature: false,
            tool_call: true,
            release_date: "2025-01-01",
            limit: { context: 100_000, output: 10_000 },
            cost: { input: 0, output: 0 },
            options: {},
          },
        },
        options: { apiKey: "acceptance", baseURL: `${modelURL}/v1` },
      },
    },
  }
}

test("vector review --uncommitted --json reviews the working tree on the chosen model", async ({ model }) => {
  const project = await reviewProject("cli-review")
  await writeFile(path.join(project, "src/list.ts"), CHANGED)
  await model.queue(
    reviewerReply({ summary: "last() reads one past the end.", files: ["src/list.ts"], findings: [OFF_BY_ONE] }),
  )
  const result = await vectorReview(project, "json", [
    "--uncommitted",
    "--json",
    "--yes",
    "--model",
    "scripted/test-model",
  ])
  expect(result.code, result.stderr).toBe(0)
  const output = JSON.parse(result.stdout) as {
    version: number
    target: Record<string, unknown>
    outcome: { report: { summary: string }; selection: Record<string, { title: string; path: string; line: number }[]> }
  }
  expect(output.version).toBe(1)
  expect(output.outcome.report.summary).toBe("last() reads one past the end.")
  const listed = Object.values(output.outcome.selection)
    .filter((value) => Array.isArray(value))
    .flat()
  expect(listed).toContainEqual(expect.objectContaining({ title: "Off by one in last()", path: "src/list.ts", line: 3 }))
  const hits = await reviewerHits(model)
  expect(hits).toHaveLength(1)
  expect(hits[0].body.model).toBe("test-model")
  expect(lastUserText(hits[0].body)).toContain("return items[index]")
})

test("vector review --fail-on concern exits 1 while a concern is open and prints it", async ({ model }) => {
  const project = await reviewProject("cli-fail-on")
  await writeFile(path.join(project, "src/list.ts"), CHANGED)
  await model.queue(
    reviewerReply({ summary: "last() reads one past the end.", files: ["src/list.ts"], findings: [OFF_BY_ONE] }),
  )
  const result = await vectorReview(project, "fail-on", [
    "--uncommitted",
    "--yes",
    "--model",
    "scripted/test-model",
    "--fail-on",
    "concern",
  ])
  expect(result.code, result.stderr).toBe(1)
  // The report lists findings under their file, each on its line number.
  expect(result.stdout).toMatch(/^src\/list\.ts$/m)
  expect(result.stdout).toMatch(/^\s+3\s+Concern\s+Off by one in last\(\)/m)
  expect(await reviewerHits(model)).toHaveLength(1)
})
