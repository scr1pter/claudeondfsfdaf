import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const root = new URL("../../..", import.meta.url).pathname
const read = (file: string) => Bun.file(`${root}/${file}`).text()

type Step = {
  name?: string
  run?: string
  if?: string
  env?: Record<string, string>
  "working-directory"?: string
}
type Concurrency = { group: string; "cancel-in-progress": boolean }
type Workflow = {
  on: Record<string, { inputs?: Record<string, Record<string, unknown>> } | null>
  concurrency?: Concurrency
  permissions?: Record<string, string>
  env?: Record<string, string>
  jobs: Record<
    string,
    {
      environment?: string
      permissions?: Record<string, string>
      needs?: string | string[]
      concurrency?: Concurrency
      "timeout-minutes"?: number
      env?: Record<string, string>
      steps?: Step[]
    }
  >
}
const readWorkflow = async (file: string) => Bun.YAML.parse(await read(`.github/workflows/${file}`)) as Workflow
const findStep = (workflow: Workflow, job: string, name: string) => {
  const found = workflow.jobs[job]?.steps?.find((step) => step.name === name)
  if (!found?.run) throw new Error(`${job} has no "${name}" step`)
  return { ...found, run: found.run }
}

const DOWNLOAD_ORIGIN = "https://downloads.vectordev.ai"
const DOWNLOAD_ORIGIN_EXPRESSION = "${{ vars.VECTOR_DOWNLOAD_ORIGIN || 'https://downloads.vectordev.ai' }}"
const BLOB_ORIGIN = "https://42qryducihx01gl0.public.blob.vercel-storage.com"
const R2_SECRETS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"]
const SHA512 = "lOlQ7aSocOZWXUThS5DxbAo4HNaTBFKcgfa9QIrxPFFVFrhBfgBfwxCT+qSxPekkNkVt0lKJqyhnw6V2+pSESQ=="
const secretsOf = (env: Record<string, string> | undefined) =>
  Object.keys(env ?? {}).filter((name) => env?.[name] === `\${{ secrets.${name} }}`)

// Run the actual workflow shell; the caller substitutes only remote commands such as gh and curl.
async function shell(script: string, env: Record<string, string>) {
  const child = Bun.spawn(["bash", "-c", script], {
    cwd: root,
    env: { PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}`, ...env },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, stdout, stderr }
}

// A secret GitHub cannot find reaches the step as an empty string.
async function expectEachRequired(script: string, env: Record<string, string>, names: string[]) {
  expect(await shell(script, env)).toMatchObject({ code: 0 })
  for (const name of names) {
    const result = await shell(script, { ...env, [name]: "" })
    expect({ name, code: result.code, named: result.stdout.includes(name) }).toEqual({ name, code: 1, named: true })
  }
}

// The downgrade guard's shell, with curl answering only for the channel's pointer: stable reads the download manifest,
// beta the Windows update feed. FIXTURE_R2 and FIXTURE_BLOB are each store's status; the body names FIXTURE_CURRENT.
function runDowngradeGuard(
  script: string,
  fixture: { prerelease?: string; r2: string; blob: string; current?: string },
) {
  const pointer =
    fixture.prerelease === "true" ? "releases/vector-beta-updates/latest.yml" : "releases/vector-downloads/latest.json"
  return shell(
    `curl() {
      local output="" url="" status
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --output) output=$2; shift ;;
          https://*) url=$1 ;;
        esac
        shift
      done
      case "$url" in
        "$RELEASE_ORIGIN/$FIXTURE_POINTER?"*) status=$FIXTURE_R2 ;;
        "$FEED_BRIDGE_ORIGIN/$FIXTURE_POINTER?"*) status=$FIXTURE_BLOB ;;
        *) return 99 ;;
      esac
      case "$FIXTURE_POINTER" in
        *.yml) printf 'version: %s\nfiles: []\n' "$FIXTURE_CURRENT" > "$output" ;;
        *) printf '{"version":"%s"}' "$FIXTURE_CURRENT" > "$output" ;;
      esac
      printf '%s' "$status"
    }
    ${script}`,
    {
      TAG: "v1.99.111",
      PRERELEASE: fixture.prerelease ?? "false",
      RELEASE_ORIGIN: DOWNLOAD_ORIGIN,
      FEED_BRIDGE_ORIGIN: BLOB_ORIGIN,
      GITHUB_RUN_ID: "1",
      GITHUB_RUN_ATTEMPT: "1",
      FIXTURE_POINTER: pointer,
      FIXTURE_R2: fixture.r2,
      FIXTURE_BLOB: fixture.blob,
      FIXTURE_CURRENT: fixture.current ?? "",
    },
  )
}

async function expectOriginWarning(script: string, env: Record<string, string>) {
  expect((await shell(script, env)).stdout).not.toContain("::warning::")
  // The engine reads one trailing slash as the same origin.
  expect((await shell(script, { ...env, VECTOR_DOWNLOAD_ORIGIN: `${DOWNLOAD_ORIGIN}/` })).stdout).not.toContain(
    "::warning::",
  )
  const fork = await shell(script, { ...env, VECTOR_DOWNLOAD_ORIGIN: "https://downloads.example.test" })
  expect(fork.code).toBe(0)
  expect(fork.stdout).toContain("::warning::VECTOR_DOWNLOAD_ORIGIN is https://downloads.example.test")
}

describe("release workflow supply-chain policy", () => {
  for (const [file, guard] of [
    ["vector-cli-release.yml", "validate"],
    ["vector-desktop-release.yml", "prepare"],
    ["vector-download-backfill.yml", "validate"],
  ] as const) {
    test(`${file} rejects unprotected environments before any environment-bound job`, async () => {
      const workflow = await readWorkflow(file)
      const preflight = workflow.jobs[guard]
      expect(preflight?.environment).toBeUndefined()
      expect(preflight?.permissions).toEqual({ contents: "read", actions: "read" })
      const ancestors = (name: string): string[] => {
        const needs = workflow.jobs[name]?.needs
        return [needs]
          .flat()
          .filter((value): value is string => typeof value === "string")
          .flatMap((value) => [value, ...ancestors(value)])
      }
      for (const [name, job] of Object.entries(workflow.jobs)) {
        if (job.environment === "production-release") expect(ancestors(name)).toContain(guard)
      }
      const script = findStep(workflow, guard, "Require protected release environment").run
      // Run the actual workflow shell; only the remote GitHub response is substituted.
      for (const response of ["1", "2", "0", "", "invalid", "missing", "forbidden"]) {
        const command = `gh() {
          test "$1" = api && test "$2" = repos/fixture/repo/environments/production-release || return 99
          case "$FIXTURE_RESPONSE" in missing|forbidden) return 1;; esac
          printf '%s\\n' "$FIXTURE_RESPONSE"
        }
        ${script}`
        const result = await shell(command, { GITHUB_REPOSITORY: "fixture/repo", FIXTURE_RESPONSE: response })
        expect(result.code).toBe(["1", "2"].includes(response) ? 0 : 1)
      }
    })
  }

  test("CLI publication requires protected-main ancestry and production approval", async () => {
    const workflow = await read(".github/workflows/vector-cli-release.yml")
    expect(workflow.match(/environment: production-release/g)?.length).toBeGreaterThanOrEqual(2)
    expect(workflow.match(/git merge-base --is-ancestor "\$VECTOR_SOURCE_REVISION" origin\/main/g)?.length).toBe(2)
    expect(workflow).toContain("fetch-depth: 0")
    expect(workflow).toContain("actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02")
  })

  test("desktop publication consumes immutable workflow artifacts rather than draft assets", async () => {
    const workflow = await read(".github/workflows/vector-desktop-release.yml")
    expect(workflow).toContain("environment: production-release")
    expect(workflow).toContain('git merge-base --is-ancestor "$source_commit" origin/main')
    expect(workflow).not.toContain("gh release download")
    expect(workflow.match(/id: platform-artifact/g)).toHaveLength(3)
    expect(workflow.match(/artifact_digest:/g)).toHaveLength(3)
    expect(
      workflow.match(/actions\/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093/g)?.length,
    ).toBeGreaterThanOrEqual(4)
  })

  test("desktop releases never touch a GitHub Release and still gate the platform builds", async () => {
    // Downloads and updates come from R2, so the source repository gets no GitHub Release and no job writes to it.
    const source = await read(".github/workflows/vector-desktop-release.yml")
    const workflow = Bun.YAML.parse(source) as Workflow
    expect(source).not.toContain("contents: write")
    expect(workflow.jobs.draft).toBeUndefined()
    for (const name of ["mac", "windows", "linux"]) {
      expect({ name, needs: [workflow.jobs[name]?.needs].flat() }).toEqual({
        name,
        needs: expect.arrayContaining(["credentials", "typecheck", "test", "build"]),
      })
    }
    const touchesRelease = /\bgh release\b|repos\/[^\s"']*\/releases\b/
    for (const [name, job] of Object.entries(workflow.jobs)) {
      for (const step of job.steps ?? []) {
        if (!step.run) continue
        expect({ job: name, step: step.name, release: touchesRelease.test(step.run) }).toEqual({
          job: name,
          step: step.name,
          release: false,
        })
        for (const script of step.run.match(/[\w./-]+\.ts\b/g) ?? []) {
          const file = path.join(step["working-directory"] ?? ".", script)
          const exists = await Bun.file(`${root}/${file}`).exists()
          const release = exists && touchesRelease.test(await read(file))
          expect({ job: name, file, exists, release }).toEqual({ job: name, file, exists: true, release: false })
        }
      }
    }
  })

  test("release actions and runner images are commit/version pinned", async () => {
    for (const file of [
      ".github/workflows/vector-cli-release.yml",
      ".github/workflows/vector-container-release.yml",
      ".github/workflows/vector-desktop-release.yml",
      ".github/workflows/vector-download-backfill.yml",
      ".github/workflows/vector-site-smoke.yml",
      ".github/workflows/vector-standalone-installers.yml",
      ".github/workflows/verify.yml",
    ]) {
      const workflow = await read(file)
      expect(workflow).not.toMatch(/runs-on: (?:ubuntu|macos|windows)-latest/)
      const actions = workflow
        .split("\n")
        .map((line) => line.match(/^\s*uses:\s*([^\s#]+)/)?.[1])
        .filter((value): value is string => typeof value === "string" && !value.startsWith("./"))
      expect(actions.filter((action) => !/@[a-f0-9]{40}$/.test(action))).toEqual([])
    }
  })

  test("desktop publishing selects an exact Vercel CLI version", async () => {
    const source = await read("packages/desktop/src/main/publish.ts")
    expect(source).toMatch(/VERCEL_CLI_VERSION = "\d+\.\d+\.\d+"/)
    expect(source).toContain("vercel@${VERCEL_CLI_VERSION}")
    expect(source).not.toContain('"vercel@latest"')
    expect(await Bun.file(`${root}/script/deploy-cloud.sh`).exists()).toBe(false)
  })
})

describe("downloads on R2", () => {
  test("desktop credentials preflight requires every R2 secret for signed and unsigned releases", async () => {
    const workflow = await readWorkflow("vector-desktop-release.yml")
    const job = workflow.jobs.credentials
    expect(secretsOf(job?.env)).toEqual(expect.arrayContaining([...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"]))
    const script = findStep(workflow, "credentials", "Require signing, notarization, and feed credentials").run
    const present = Object.fromEntries(secretsOf(job?.env).map((name) => [name, "fixture"]))
    for (const unsigned of ["true", "false"]) {
      const env = { ...present, VECTOR_DOWNLOAD_ORIGIN: DOWNLOAD_ORIGIN, RELEASE_UNSIGNED: unsigned }
      await expectEachRequired(script, env, [...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"])
    }
    expect(job?.env?.VECTOR_DOWNLOAD_ORIGIN).toBe(DOWNLOAD_ORIGIN_EXPRESSION)
    await expectOriginWarning(script, {
      ...present,
      VECTOR_DOWNLOAD_ORIGIN: DOWNLOAD_ORIGIN,
      RELEASE_UNSIGNED: "false",
    })
  })

  test("desktop staging writes only R2 and the commit also bridges Blob from the validated local files", async () => {
    const workflow = await readWorkflow("vector-desktop-release.yml")
    const stage = findStep(workflow, "release", "Stage Vector download and update artifacts")
    expect(secretsOf(stage.env).sort()).toEqual([...R2_SECRETS].sort())
    expect(stage.env?.VECTOR_DOWNLOAD_ORIGIN).toBe(DOWNLOAD_ORIGIN_EXPRESSION)
    const commit = findStep(workflow, "release", "Commit Vector download and update pointers")
    expect(secretsOf(commit.env).sort()).toEqual([...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"].sort())
    expect(commit.env?.VECTOR_DOWNLOAD_ORIGIN).toBe(DOWNLOAD_ORIGIN_EXPRESSION)
    expect(commit.run).toContain('VECTOR_RELEASE_DIR="$PWD/release-assets"')
  })

  test("desktop release checks staged and committed downloads on R2, never on the Blob host", async () => {
    const workflow = await readWorkflow("vector-desktop-release.yml")
    const origins = Object.values(workflow.jobs).flatMap((job) =>
      (job.steps ?? []).flatMap((step) => (step.env?.RELEASE_ORIGIN ? [step.env.RELEASE_ORIGIN] : [])),
    )
    expect(origins).toEqual(Array(4).fill(DOWNLOAD_ORIGIN_EXPRESSION))
    // WSL setup installs the required CLI from the download origin, so the gate decodes it for that origin.
    expect(findStep(workflow, "prepare", "Verify exact standalone CLI required by WSL").env).toEqual({
      VECTOR_DOWNLOAD_ORIGIN: DOWNLOAD_ORIGIN_EXPRESSION,
    })
  })

  test("an empty R2 bucket cannot let an older tag replace the stable release Blob still serves", async () => {
    const guard = findStep(await readWorkflow("vector-desktop-release.yml"), "release", "Prevent release downgrade")
    expect(guard.env?.FEED_BRIDGE_ORIGIN).toBe(BLOB_ORIGIN)
    const run = (r2: string, blob: string, current = "1.99.110") => runDowngradeGuard(guard.run, { r2, blob, current })
    const blobOnly = await run("404", "200")
    expect(blobOnly.code).toBe(1)
    expect(blobOnly.stdout).toContain(
      "R2 has no stable manifest but Blob does; run the Vector download backfill in copy mode first",
    )
    expect(await run("404", "404")).toMatchObject({ code: 0 })
    expect(await run("404", "503")).toMatchObject({ code: 1 })
    // R2 answers first; Blob is not consulted once R2 has a stable manifest.
    expect(await run("200", "503")).toMatchObject({ code: 0 })
    expect(await run("200", "503", "1.99.112")).toMatchObject({ code: 1 })
  })

  test("a superseded tag stops in prepare and again before the release job's first write, on either channel", async () => {
    const workflow = await readWorkflow("vector-desktop-release.yml")
    const prepare = findStep(workflow, "prepare", "Prevent release downgrade")
    const release = findStep(workflow, "release", "Prevent release downgrade")
    expect(prepare).toEqual(release)
    expect(release.if).toBeUndefined()
    for (const name of ["mac", "windows", "linux"]) expect([workflow.jobs[name]?.needs].flat()).toContain("prepare")
    // The catalog step overwrites Blob's shared models/api.json, so it must not run for a superseded tag.
    const steps = (workflow.jobs.release?.steps ?? []).map((step) => step.name)
    const guard = steps.indexOf("Prevent release downgrade")
    expect(guard).toBeLessThan(steps.indexOf("Publish Vector model catalog beside installers"))
    expect(guard).toBeLessThan(steps.indexOf("Stage Vector download and update artifacts"))

    for (const channel of [
      { prerelease: "false", name: "stable" },
      { prerelease: "true", name: "beta" },
    ]) {
      const run = (current: string) =>
        runDowngradeGuard(release.run, { prerelease: channel.prerelease, r2: "200", blob: "503", current })
      const older = await run("1.99.112")
      expect(older.code).toBe(1)
      expect(older.stdout).toContain(`Refusing to replace ${channel.name} Vector 1.99.112 with older release 1.99.111.`)
      // The current release may be retried.
      expect(await run("1.99.111")).toMatchObject({ code: 0 })
      expect(await run("1.99.110")).toMatchObject({ code: 0 })
    }
    expect(await runDowngradeGuard(release.run, { prerelease: "true", r2: "404", blob: "404" })).toMatchObject({
      code: 0,
    })
  })

  test("committing a release verifies that Blob's feed sends installed builds to the R2 payloads", async () => {
    const workflow = await readWorkflow("vector-desktop-release.yml")
    const verify = findStep(workflow, "release", "Verify committed release pointers and production downloads")
    expect(verify.env?.FEED_BRIDGE_ORIGIN).toBe(BLOB_ORIGIN)
    const staged = [
      "version: 1.99.111",
      "files:",
      "  - url: vector-desktop-1.99.111-linux-x86_64.AppImage",
      `    sha512: ${SHA512}`,
      "    size: 177775512",
      "    blockMapSize: 185260",
      "path: vector-desktop-1.99.111-linux-x86_64.AppImage",
      `sha512: ${SHA512}`,
      "releaseDate: '2026-10-24T00:00:00.000Z'",
      "",
    ].join("\n")
    const bridge = [
      "version: 1.99.111",
      "files:",
      "  - url: https://downloads.vectordev.ai/releases/vector-beta-updates/vector-desktop-1.99.111-linux-x86_64.AppImage",
      `    sha512: ${SHA512}`,
      "    size: 177775512",
      "    blockMapSize: 185260",
      "path: https://downloads.vectordev.ai/releases/vector-beta-updates/vector-desktop-1.99.111-linux-x86_64.AppImage",
      `sha512: ${SHA512}`,
      "releaseDate: '2026-10-24T00:00:00.000Z'",
      "",
    ].join("\n")
    const fixtures = await mkdtemp(path.join(tmpdir(), "vector-bridge-"))
    const serve = (url: string, contents: string) =>
      Bun.write(path.join(fixtures, url.replace("https://", "")), contents)
    // A beta commit stops after the feeds, before the production API checks.
    const command = `sleep() { :; }
    curl() {
      local output="" url=""
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --output) output=$2; shift ;;
          https://*) url=$1 ;;
        esac
        shift
      done
      local file="$FIXTURES/\${url#https://}"
      file="\${file%%\\?*}"
      test -f "$file" || return 22
      cp "$file" "$output"
    }
    ${verify.run}`
    const env = {
      TAG: "v1.99.111",
      PRERELEASE: "true",
      RELEASE_ORIGIN: DOWNLOAD_ORIGIN,
      FEED_BRIDGE_ORIGIN: BLOB_ORIGIN,
      API_ORIGIN: "https://vectordev.ai",
      GITHUB_RUN_ID: "1",
      GITHUB_RUN_ATTEMPT: "1",
      FIXTURES: fixtures,
    }
    const feeds = ["latest-mac.yml", "latest.yml", "latest-linux.yml", "latest-linux-arm64.yml"]
    await serve(`${DOWNLOAD_ORIGIN}/releases/vector-v1.99.111/downloads.json`, "{}")
    for (const feed of feeds) {
      await serve(`${DOWNLOAD_ORIGIN}/releases/vector-v1.99.111/updater/${feed}`, staged)
      await serve(`${DOWNLOAD_ORIGIN}/releases/vector-beta-updates/${feed}`, staged)
      await serve(`${BLOB_ORIGIN}/releases/vector-beta-updates/${feed}`, staged)
    }
    const unbridged = await shell(command, env)
    expect(unbridged.code).toBe(1)
    expect(unbridged.stdout).toContain(
      "Committed Blob bridge for releases/vector-beta-updates/latest-mac.yml does not match",
    )
    for (const feed of feeds) await serve(`${BLOB_ORIGIN}/releases/vector-beta-updates/${feed}`, bridge)
    const bridged = await shell(command, env)
    await rm(fixtures, { recursive: true, force: true })
    expect(bridged.code).toBe(0)
    expect(bridged.stdout).toContain(
      "Verified committed Blob bridge for releases/vector-beta-updates/latest-linux-arm64.yml",
    )
  })

  test("CLI staging and commit require R2, and Blob only while the bridge is on", async () => {
    const workflow = await readWorkflow("vector-cli-release.yml")
    expect(workflow.env?.VECTOR_DOWNLOAD_ORIGIN).toBe(DOWNLOAD_ORIGIN_EXPRESSION)
    expect(workflow.env?.VECTOR_CLI_BLOB_BRIDGE).toBe("${{ vars.VECTOR_CLI_BLOB_BRIDGE || 'true' }}")
    for (const name of [
      "Stage and verify immutable release bytes",
      "Verify every staged archive and advance the channel",
    ]) {
      const env = findStep(workflow, "release", name).env
      expect({ name, secrets: secretsOf(env).sort() }).toEqual({
        name,
        secrets: [...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"].sort(),
      })
    }
    const credentials = findStep(workflow, "validate", "Require download storage credentials")
    expect(credentials.if).toBe("inputs.phase == 'stage' || inputs.phase == 'commit'")
    const present = Object.fromEntries(secretsOf(credentials.env).map((name) => [name, "fixture"]))
    const env = { ...present, VECTOR_DOWNLOAD_ORIGIN: DOWNLOAD_ORIGIN, VECTOR_CLI_BLOB_BRIDGE: "true" }
    await expectEachRequired(credentials.run, env, [...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"])
    await expectEachRequired(credentials.run, { ...env, VECTOR_CLI_BLOB_BRIDGE: "false" }, R2_SECRETS)
    expect(
      await shell(credentials.run, { ...env, VECTOR_CLI_BLOB_BRIDGE: "false", BLOB_READ_WRITE_TOKEN: "" }),
    ).toMatchObject({ code: 0 })
    expect(await shell(credentials.run, { ...env, VECTOR_CLI_BLOB_BRIDGE: "yes" })).toMatchObject({ code: 1 })
    await expectOriginWarning(credentials.run, env)
  })

  test("the CLI container build decodes the prepared manifest for the download origin", async () => {
    const workflow = await readWorkflow("vector-container-release.yml")
    expect(workflow.env?.VECTOR_DOWNLOAD_ORIGIN).toBe(DOWNLOAD_ORIGIN_EXPRESSION)
  })

  test("the download backfill is dispatched by hand, needs every store's credentials and never overlaps a publisher", async () => {
    const workflow = await readWorkflow("vector-download-backfill.yml")
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"])
    expect(workflow.on.workflow_dispatch?.inputs?.mode).toMatchObject({
      type: "choice",
      options: ["plan", "copy"],
      default: "plan",
    })
    expect(workflow.permissions).toEqual({ contents: "read" })
    const desktop = await readWorkflow("vector-desktop-release.yml")
    const cli = await readWorkflow("vector-cli-release.yml")
    expect(workflow.concurrency).toEqual({ group: desktop.concurrency?.group ?? "", "cancel-in-progress": false })
    const backfill = workflow.jobs.backfill
    expect(backfill?.concurrency).toEqual({ group: cli.concurrency?.group ?? "", "cancel-in-progress": false })
    expect(backfill?.needs).toBe("validate")
    expect(backfill?.environment).toBe("production-release")
    expect(backfill?.["timeout-minutes"]).toBe(360)
    const copy = backfill?.steps?.at(-1)
    expect(copy?.run).toBe('bun packages/cloud/src/backfill-downloads.ts "$MODE"')
    expect(copy?.env?.MODE).toBe("${{ inputs.mode }}")
    expect(secretsOf(copy?.env).sort()).toEqual([...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"].sort())
    expect(workflow.env?.VECTOR_DOWNLOAD_ORIGIN).toBe(DOWNLOAD_ORIGIN_EXPRESSION)
    const credentials = findStep(workflow, "validate", "Require download storage credentials")
    const env = {
      ...Object.fromEntries(secretsOf(credentials.env).map((name) => [name, "fixture"])),
      VECTOR_DOWNLOAD_ORIGIN: DOWNLOAD_ORIGIN,
    }
    await expectEachRequired(credentials.run, env, [...R2_SECRETS, "BLOB_READ_WRITE_TOKEN"])
    await expectOriginWarning(credentials.run, env)
  })
})

// GitHub moves ubuntu-latest to new Ubuntu releases before tools such as Playwright support them, so a check that
// passed yesterday fails while installing. Vector's own workflows name the Ubuntu they were checked on.
test("Vector's workflows pin their Ubuntu runner", async () => {
  const files = [...new Bun.Glob("*.yml").scanSync(`${root}/.github/workflows`)]
  expect(files.length).toBeGreaterThan(0)
  const floating = (
    await Promise.all(
      files.map(async (file) => ((await read(`.github/workflows/${file}`)).includes("ubuntu-latest") ? [file] : [])),
    )
  ).flat()
  expect(floating).toEqual([])
})
