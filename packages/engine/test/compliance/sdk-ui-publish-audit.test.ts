import { expect, test } from "bun:test"
import { chmod, mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// The SDK and UI publishers run the same byte audit as the CLI and plugin publishers (cli-packaging.test.ts) before
// npm sees their package. Nothing here publishes: npm is a fake, and the registry it would reach is a local fake.
const root = path.resolve(import.meta.dir, "../../../..")
const notices = ["LICENSE", "THIRD_PARTY_NOTICES.md", "DEPENDENCY_NOTICES.md"]
const version = "1.2.3"
// The publisher's byte audit derives the former product name from this real notice, as cli-packaging.test.ts does.
const realNotices = await Bun.file(path.join(root, "THIRD_PARTY_NOTICES.md")).text()
const formerName = realNotices
  .split("<!-- vector-upstream-attribution -->")[1]
  ?.match(/^Copyright \(c\) \d{4} (.+)$/m)?.[1]
  ?.trim()
  .toLowerCase()

async function run(command: string[], cwd: string, env: Record<string, string | undefined>) {
  const proc = Bun.spawn(command, { cwd, env, stdout: "pipe", stderr: "pipe" })
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { stdout, stderr, code }
  } finally {
    proc.kill()
    await proc.exited
  }
}

test("the SDK publisher audits its staged package and refuses the former product name before npm runs", async () => {
  expect(formerName).toBeTruthy()
  const dir = await mkdtemp(path.join(os.tmpdir(), "vector-sdk-publish-audit-"))
  // Even a real npm found on PATH (a shebang fake does not run on Windows) reaches only this local registry.
  const requests: string[] = []
  const registry = Bun.serve({
    port: 0,
    fetch(request) {
      requests.push(request.url)
      return new Response("not found", { status: 404 })
    },
  })
  try {
    const sdk = path.join(dir, "packages/sdk/js")
    // The real publisher and stage check, with the real audit at the same relative path as in the repository.
    for (const script of ["publish.ts", "stage.ts"])
      await Bun.write(path.join(sdk, "script", script), Bun.file(path.join(root, "packages/sdk/js/script", script)))
    await Bun.write(path.join(dir, "script/artifact-audit.ts"), Bun.file(path.join(root, "script/artifact-audit.ts")))
    for (const notice of notices)
      await Bun.write(
        path.join(dir, notice),
        notice === "THIRD_PARTY_NOTICES.md" ? `Fixture ${notice}\n${realNotices}` : `Fixture ${notice}\n`,
      )
    await Bun.write(path.join(dir, "packages/desktop/package.json"), JSON.stringify({ version }))
    await Bun.write(
      path.join(sdk, "package.json"),
      JSON.stringify({ name: "@vectordevai/sdk", private: true, exports: { ".": "./src/index.ts" } }),
    )
    // A stage verifySdk accepts (this release, the reviewed license, the source's exports, byte-equal notices) whose
    // compiled file carries the former name.
    const stage = path.join(sdk, "dist-publish")
    await Bun.write(
      path.join(stage, "package.json"),
      JSON.stringify({
        name: "@vectordevai/sdk",
        version,
        type: "module",
        private: false,
        license: "SEE LICENSE IN LICENSE",
        exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
        dependencies: {},
        files: ["dist", "README.md", ...notices],
      }),
    )
    for (const notice of notices) await Bun.write(path.join(stage, notice), Bun.file(path.join(dir, notice)))
    await Bun.write(path.join(stage, "README.md"), "Fixture SDK\n")
    await Bun.write(path.join(stage, "dist/index.d.ts"), "export {}\n")
    await Bun.write(path.join(stage, "dist/index.js"), `export const agent = "${formerName?.toUpperCase()}"\n`)
    await Bun.write(path.join(dir, "user.npmrc"), "")
    await Bun.write(path.join(dir, "global.npmrc"), "")
    const npm = path.join(dir, "fake-bin/npm")
    await Bun.write(
      npm,
      `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "npm-ran"))}, process.argv.slice(2).join(" "))
process.exit(1)
`,
    )
    await chmod(npm, 0o755)
    const result = await run([process.execPath, "script/publish.ts", "--skip-build", "--publish"], sdk, {
      PATH: path.dirname(npm) + path.delimiter + process.env.PATH,
      HOME: path.join(dir, "home"),
      NPM_CONFIG_USERCONFIG: path.join(dir, "user.npmrc"),
      NPM_CONFIG_GLOBALCONFIG: path.join(dir, "global.npmrc"),
      NPM_CONFIG_CACHE: path.join(dir, "npm-cache"),
      NPM_CONFIG_FETCH_RETRIES: "0",
      NPM_CONFIG_FETCH_TIMEOUT: "1000",
      NPM_CONFIG_UPDATE_NOTIFIER: "false",
      NPM_CONFIG_REGISTRY: registry.url.toString(),
      // The publisher's own approval gate, which stands before the stage check; npm stays a fake either way.
      VECTOR_SDK_PUBLISH_APPROVED: "true",
    })
    expect(result.code).not.toBe(0)
    expect(result.stdout + result.stderr).toContain("artifact audit violation")
    // One violation: the compiled file's name. The notice lines the stage carries are the allowed license text.
    expect(result.stderr).toContain("Refusing to publish: 1 artifact audit violation(s)")
    expect(await Bun.file(path.join(dir, "npm-ran")).exists()).toBe(false)
    expect(requests).toEqual([])
  } finally {
    registry.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})

// The UI publisher imports @vectordevai/script, which reads the git branch or the public registry when it loads, and
// pack() runs the real build and `bun pm pack`, so its order is pinned in the source instead of run from a copy.
test("the UI publisher audits the tarball pack() made before npm publish runs", async () => {
  const source = await Bun.file(path.join(root, "packages/ui/script/publish.ts")).text()
  expect(source).toContain('import { assertCleanArtifacts } from "../../../script/artifact-audit"')
  const packed = source.indexOf("const packed = await pack()")
  const audit = source.indexOf("await assertCleanArtifacts([packed])")
  const publish = source.indexOf("await $`npm publish")
  expect(packed).toBeGreaterThan(-1)
  expect(audit).toBeGreaterThan(packed)
  expect(publish).toBeGreaterThan(audit)
  // Inside the try, so the finally still removes the tarball when the audit refuses it.
  const attempt = source.indexOf("try {")
  expect(attempt).toBeGreaterThan(-1)
  expect(attempt).toBeLessThan(packed)
  expect(source.indexOf("} finally {")).toBeGreaterThan(publish)
  // pack() returns the absolute path of the tarball it wrote, so the audit reads the file npm publishes.
  expect(await Bun.file(path.join(root, "packages/ui/script/pack.ts")).text()).toContain("path.resolve(`${pkg.name")
})
