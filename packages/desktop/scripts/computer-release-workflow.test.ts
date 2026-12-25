import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { runInNewContext } from "node:vm"

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a workflow mapping.")
  return value as Record<string, unknown>
}
const source = readFileSync(new URL("../../../.github/workflows/vector-desktop-release.yml", import.meta.url), "utf8")
const nativeSource = readFileSync(new URL("../../../.github/workflows/computer-helper.yml", import.meta.url), "utf8")
const release = record(Bun.YAML.parse(source))
const jobs = record(release.jobs)
const nativeJobs = record(record(Bun.YAML.parse(nativeSource)).jobs)
const job = (name: string) => record(jobs[name])
const steps = (value: Record<string, unknown>) => {
  if (!Array.isArray(value.steps)) throw new Error("Expected workflow steps.")
  return value.steps.map(record)
}
const commands = (value: Record<string, unknown>) =>
  steps(value)
    .flatMap((step) => (typeof step.run === "string" ? [step.run] : []))
    .join("\n")
const expression = (value: string, dryRun: boolean, secrets: object = {}, prerelease = false) =>
  runInNewContext(
    value.replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1"),
    { inputs: { dry_run: dryRun, prerelease }, secrets },
    { timeout: 100 },
  ) as unknown

test("only a trial run makes the Windows installer without the Mac helper, and a release needs every part", () => {
  const windows = job("windows")
  // One line and nothing after it: GitHub takes an expression with a line break behind it for a text, which is always true.
  expect(String(windows.if)).toMatch(/^\$\{\{[^\n]*\}\}$/)
  const runs = (dryRun: boolean, results: Record<string, string>, cancelled = false) =>
    runInNewContext(
      String(windows.if).replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1"),
      {
        inputs: { dry_run: dryRun },
        needs: Object.fromEntries(
          (windows.needs as string[]).map((name) => [name, { result: results[name] ?? "success" }]),
        ),
        cancelled: () => cancelled,
      },
      { timeout: 100 },
    ) as unknown
  for (const dryRun of [true, false]) {
    expect(runs(dryRun, {})).toBe(true)
    expect(runs(dryRun, {}, true)).toBe(false)
    for (const result of ["failure", "cancelled", "skipped"])
      expect(runs(dryRun, { "computer-helper": result })).toBe(dryRun)
    for (const name of windows.needs as string[]) {
      if (name === "computer-helper") continue
      for (const result of ["failure", "cancelled", "skipped"]) expect(runs(dryRun, { [name]: result })).toBe(false)
    }
  }
  const restore = steps(windows).find((step) => step.name === "Restore the exact tested native Windows helper source")
  expect(restore?.run).toContain("--required")
  expect(job("mac").if).toBeUndefined()
  expect(job("windows-arm64-helper").if).toBe(
    "${{ !cancelled() && needs.prepare.result == 'success' && needs.windows.result == 'success' }}",
  )
  expect(job("release").if).toBe("${{ !inputs.dry_run }}")
  for (const name of ["mac", "windows", "windows-arm64-helper", "linux"]) expect(job("release").needs).toContain(name)
})

test("release builds depend on tested immutable helper artifacts without attempt-specific names", () => {
  const helper = job("computer-helper")
  expect(helper.needs).toBe("prepare")
  expect(helper.uses).toBe("./.github/workflows/computer-helper.yml")
  expect(helper.permissions).toEqual({ contents: "read", actions: "read" })
  expect(helper.secrets).toBeUndefined()
  expect(helper.with).toEqual({
    "artifact-suffix": "${{ inputs.tag || github.ref_name }}",
    "helper-channel": "${{ inputs.prerelease && 'beta' || 'prod' }}",
    "reuse-artifacts": true,
    "full-desktop-e2e": false,
    "privileged-required": false,
    "isolated-desktop": false,
  })
  for (const name of ["mac", "windows"]) expect(job(name).needs).toContain("computer-helper")
  for (const value of Object.values(jobs)) {
    const current = record(value)
    if (!Array.isArray(current.steps)) continue
    for (const step of steps(current)) {
      if (typeof step.uses === "string" && step.uses.startsWith("actions/cache"))
        expect(JSON.stringify(step.with)).not.toMatch(/native\/out|resources\/computer/)
      const settings = step.with === undefined ? undefined : record(step.with)
      if (typeof settings?.name === "string" && settings.name.startsWith("computer-helper-"))
        expect(settings.name).not.toContain("run_attempt")
    }
  }
})

test("native reuse restores first, retains fresh required checks and prevents immutable helper overwrites", () => {
  for (const name of ["mac-build", "windows-build"]) {
    const native = record(nativeJobs[name])
    expect(native.permissions).toEqual({ contents: "read", actions: "read" })
    const restore = steps(native).find((step) => step.id === "restore")!
    expect(restore.if).toContain("inputs['reuse-artifacts']")
    expect(restore.run).toContain("computer-helper-artifact.ts")
    const checks = steps(native).filter((step) => typeof step.run === "string" && /--privileged\s+off/.test(step.run))
    expect(checks).toHaveLength(1)
    expect(checks[0]!["continue-on-error"]).toBeUndefined()
    expect(String(checks[0]!.if)).not.toContain("restore")
    expect(commands(native)).toContain("--format=ustar --no-xattrs --no-acls --no-fflags")
    for (const step of steps(native)) {
      const settings = step.with === undefined ? undefined : record(step.with)
      if (typeof settings?.path !== "string" || !settings.path.endsWith(".tar")) continue
      if (typeof settings.name !== "string" || !settings.name.startsWith("computer-helper-")) continue
      expect(step.if).toContain("steps.restore.outputs.restored")
      expect(settings.overwrite).toBe("${{ !inputs['reuse-artifacts'] }}")
    }
  }
  for (const [name, value] of Object.entries(nativeJobs))
    if (record(value).permissions !== undefined)
      expect(record(value).permissions).toEqual(
        name === "mac-build" || name === "windows-build" ? { contents: "read", actions: "read" } : { contents: "read" },
      )
})

test("Windows signing and immutable restoration finish before Main pins compile", () => {
  const windows = steps(job("windows"))
  const signing = windows.findIndex((step) => String(step.name).startsWith("Sign or verify both final helper copies"))
  const build = windows.findIndex((step) => step.name === "Build desktop app")
  expect(signing).toBeGreaterThan(0)
  expect(signing).toBeLessThan(build)
  expect(windows[signing]!.run).toContain("computer-helper-sign-windows.ts")
  expect(windows[signing]!.run).toContain("VECTOR_COMPUTER_HELPER_SHA256=")
  expect(windows.findIndex((step) => step.id === "helper-final")).toBeLessThan(signing)
  const immutable = windows.find((step) => step.name === "Preserve immutable final Windows helper bytes")!
  expect(record(immutable.with).overwrite).toBe(false)
  expect(immutable.if).toContain("steps.helper-final.outputs.restored")
  const packageStep = windows.find((step) => step.name === "Package signed installer")!
  expect(record(packageStep.env).VECTOR_COMPUTER_HELPER_PREBUILT).toBe("true")
  expect(readFileSync(new URL("../electron-builder.config.ts", import.meta.url), "utf8")).toContain(
    'signExts: ["!vector-computer.exe"]',
  )
  expect(commands(job("windows"))).toContain(
    "SignerCertificate.Subject -cne $env:VECTOR_COMPUTER_HELPER_PUBLISHER_SUBJECT",
  )
})

test("final verification runs for every platform and ARM64 executes its exact package on ARM64", () => {
  const mac = steps(job("mac"))
  for (const step of mac.filter((step) => String(step.name).startsWith("Package signed and notarized")))
    expect(record(step.env).VECTOR_COMPUTER_HELPER_PREBUILT).toBe("true")
  expect(commands(job("mac"))).toContain("--check-lock")
  expect(commands(job("mac"))).toContain(
    'verify-computer-helper.ts --app "$app" --channel "$VECTOR_CHANNEL" --expect-signing "$signing"',
  )
  expect(commands(job("mac"))).toContain(
    'spctl --assess --type execute --verbose=4 "$app/Contents/Helpers/VectorComputer.app"',
  )
  const arm = job("windows-arm64-helper")
  expect(arm["runs-on"]).toBe("windows-11-arm")
  expect(arm.needs).toEqual(["prepare", "windows"])
  // Bun's executable cache can restore without bun.exe on this runner, which fails the job before it checks anything.
  const setup = steps(arm).find((step) => step.uses === "./.github/actions/setup-bun")!
  expect(record(setup.with)["no-cache"]).toBe(true)
  expect(commands(arm)).toContain("--expected-id $env:PROOF_ID --expected-digest $env:PROOF_DIGEST")
  expect(commands(arm)).toContain('"--arch", "arm64"')
  expect(commands(arm)).toContain("verify-computer-helper.ts")
  expect(steps(arm).every((step) => step["continue-on-error"] === undefined)).toBe(true)
  expect(job("release").needs).toContain("windows-arm64-helper")
  expect(commands(job("windows"))).toContain("resources/app.asar resources/computer")
  expect(commands(job("linux"))).toContain("test ! -e packages/desktop/dist/linux-unpacked/resources/computer")
  expect(commands(job("linux"))).toContain("test ! -e packages/desktop/dist/linux-arm64-unpacked/resources/computer")
})

test("the actual preview guard permits only explicit unsigned same-repository dispatches on main or redesign", () => {
  const validation = steps(job("prepare")).find((step) => step.name === "Validate tag, version, and release notes")!
  const guard = String(validation.run).match(
    /# HANDS_DRY_RUN_GUARD_BEGIN\n([\s\S]*?)\n\s*# HANDS_DRY_RUN_GUARD_END/,
  )?.[1]
  expect(guard).toBeDefined()
  const environment = {
    DRY_RUN: "true",
    REQUESTED_UNSIGNED: "true",
    PRERELEASE: "false",
    GITHUB_REPOSITORY: "fixture/repo",
    EVENT_REPOSITORY: "fixture/repo",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: "refs/heads/main",
  }
  const status = (changed: Record<string, string>) =>
    spawnSync("bash", ["--noprofile", "--norc", "-c", `set -euo pipefail\n${guard}`], {
      env: { ...process.env, ...environment, ...changed },
      encoding: "utf8",
      timeout: 5000,
    }).status
  expect(status({})).toBe(0)
  expect(status({ GITHUB_REF: "refs/heads/redesign" })).toBe(0)
  // As Vector Beta it leaves the installed Vector and its data alone.
  expect(status({ GITHUB_REF: "refs/heads/redesign", PRERELEASE: "true" })).toBe(0)
  for (const changed of [
    { REQUESTED_UNSIGNED: "false" },
    { REQUESTED_UNSIGNED: "false", PRERELEASE: "true" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REF: "refs/heads/hands" },
    { GITHUB_REF: "refs/heads/main-preview" },
    { GITHUB_REF: "refs/heads/redesign-u60c" },
    { GITHUB_REF: "refs/tags/v1.99.112" },
    { GITHUB_REF: "refs/heads/ci/computer-example" },
    { EVENT_REPOSITORY: "fork/repo" },
    { GITHUB_REPOSITORY: "" },
  ])
    expect(status(changed)).not.toBe(0)
  expect(status({ DRY_RUN: "false", GITHUB_REF: "refs/tags/v1.99.112", GITHUB_EVENT_NAME: "push" })).toBe(0)
})

test("a practice run is built without update checks, and no release is", () => {
  const flag = String(record(release.env).VECTOR_PRACTICE_BUILD)
  for (const prerelease of [false, true]) {
    expect(expression(flag, true, {}, prerelease)).toBe(true)
    expect(expression(flag, false, {}, prerelease)).toBe(false)
  }
  expect(source.match(/VECTOR_PRACTICE_BUILD:/g)).toHaveLength(1)
  expect(readFileSync(new URL("../electron.vite.config.ts", import.meta.url), "utf8")).toContain(
    'process.env.VECTOR_PRACTICE_BUILD === "true"',
  )
})

test("an unsigned beta stays impossible outside a practice run", () => {
  const policy = steps(job("prepare")).find((step) => step.name === "Resolve the release signing policy")!
  const script = String(policy.run)
  const practice = script.indexOf('if [ "$RELEASE_DRY_RUN" = "true" ]; then')
  const beta = script.indexOf('[ "$PRERELEASE" != "true" ] || {')
  expect(practice).toBeGreaterThan(0)
  expect(beta).toBeGreaterThan(practice)
  expect(script.slice(beta)).toContain("exit 1")
})

test("missing release notes stop a release, and only warn in a practice run", async () => {
  const validation = steps(job("prepare")).find((step) => step.name === "Validate tag, version, and release notes")!
  const folder = await mkdtemp(join(tmpdir(), "vector-notes-"))
  const files = {
    "packages/desktop/package.json": JSON.stringify({ version: "9.9.9" }),
    "packages/web/public/changelog.json": JSON.stringify({ releases: [{ tag: "v9.9.8" }] }),
    "packages/web/src/data/vector-releases.ts": 'version: "9.9.8"\n',
  }
  const write = (changed: Record<string, string>) =>
    Promise.all(
      Object.entries({ ...files, ...changed }).map(async ([file, content]) => {
        await mkdir(dirname(join(folder, file)), { recursive: true })
        await writeFile(join(folder, file), content)
      }),
    )
  // The step's own script up to the look at tags and branches, which a real release makes after the notes.
  const script = String(validation.run).split('if [ "$DRY_RUN" != "true" ]; then')[0]!
  const check = (dry: string, tag = "v9.9.9") => {
    const result = spawnSync("bash", ["--noprofile", "--norc", "-c", script], {
      cwd: folder,
      env: {
        ...process.env,
        TAG: tag,
        DRY_RUN: dry,
        REQUESTED_UNSIGNED: "true",
        PRERELEASE: "false",
        GITHUB_REPOSITORY: "fixture/repo",
        EVENT_REPOSITORY: "fixture/repo",
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_REF: "refs/heads/redesign",
      },
      encoding: "utf8",
      timeout: 5000,
    })
    return { status: result.status, output: result.stdout }
  }
  try {
    await write({})
    const practice = check("true")
    expect(practice.status).toBe(0)
    expect(practice.output.match(/^::warning::.*9\.9\.9.*$/gm)).toHaveLength(2)
    // Everything else a practice run was held to still holds.
    expect(check("true", "v9.9.8").status).not.toBe(0)
    for (const dry of ["false", "", "TRUE", "1"]) expect(check(dry).status).not.toBe(0)
    const changelog = { "packages/web/public/changelog.json": JSON.stringify({ releases: [{ tag: "v9.9.9" }] }) }
    const site = { "packages/web/src/data/vector-releases.ts": 'version: "9.9.9"\n' }
    await write(changelog)
    expect(check("false").status).not.toBe(0)
    await write(site)
    expect(check("false").status).not.toBe(0)
    await write({ ...changelog, ...site })
    expect(check("false")).toEqual({ status: 0, output: "" })
    expect(check("true")).toEqual({ status: 0, output: "" })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a practice run from an accepted branch can never publish", () => {
  // Publishing is one job: it alone may use the protected environment, and it never starts for a practice run.
  expect(Object.keys(jobs).filter((name) => job(name).environment !== undefined)).toEqual(["release"])
  expect(String(job("release").if)).toBe("${{ !inputs.dry_run }}")
  // No job may write to the repository, so no tag, release or website change can come out of any other job.
  for (const permissions of [release.permissions, ...Object.values(jobs).map((value) => record(value).permissions)])
    if (permissions !== undefined)
      expect(Object.values(record(permissions)).filter((value) => value !== "read")).toEqual([])
  // The feed and download store is written only with its token, which a practice run never holds.
  for (const line of source.split("\n").filter((line) => line.includes("secrets.")))
    expect(line).toContain("!inputs.dry_run && secrets.")
  expect(source).not.toContain("secrets: inherit")
  // It waits its turn behind a release: the helper workflow cancels in progress, so the two must never overlap.
  expect(record(release.concurrency)).toEqual({
    group: "vector-desktop-release-publisher",
    "cancel-in-progress": false,
  })
})

test("preview jobs cannot consume production secrets or reach the protected publishing job", () => {
  const publish = job("release")
  expect(publish.environment).toBe("production-release")
  expect(expression(String(publish.if), true)).toBe(false)
  expect(expression(String(publish.if), false)).toBe(true)
  const unreadable = new Proxy(
    {},
    {
      get() {
        throw new Error("A preview attempted to read a production secret")
      },
    },
  )
  const configured = new Proxy(
    {},
    {
      get() {
        return "configured-fixture-secret"
      },
    },
  )
  for (const value of source.match(/\$\{\{[^}]*\bsecrets\.[^}]*\}\}/g) ?? []) {
    expect(expression(value, true, unreadable)).toBe("")
    expect(expression(value, false, configured)).toBe("configured-fixture-secret")
  }
  const protectedEnvironment = steps(job("prepare")).find(
    (step) => step.name === "Require protected release environment",
  )!
  expect(expression(String(protectedEnvironment.if), true)).toBe(false)
  expect(commands(job("credentials"))).toContain('if [ "$RELEASE_DRY_RUN" = "true" ]; then exit 0; fi')
  expect(commands(job("prepare"))).toContain('if [ "$DRY_RUN" != "true" ]; then')
  expect(commands(job("prepare"))).toContain('git merge-base --is-ancestor "$source_commit" origin/main')
  expect(commands(job("prepare"))).toContain('[ "$allowlisted" = "true" ]')
})

test("release checks bind helper changes to notes while the public asset allowlist remains unchanged", () => {
  const prepare = commands(job("prepare"))
  expect(prepare).toContain("native/computer-helper/macos/identity.lock.json")
  expect(prepare).toContain("release-caveat.ts --tag")
  const allowlist = steps(job("release")).find((step) => step.name === "Validate assets and create checksums")!
  expect(allowlist.run).not.toContain("computer-helper")
  expect(source).toContain("VECTOR_COMPUTER_HELPER_PUBLISHER_SUBJECT")
  for (const [name, value] of Object.entries(jobs)) {
    const current = record(value)
    if (!Array.isArray(current.steps) || name === "release") continue
    expect(commands(current)).not.toMatch(
      /\bgit\s+push\b|\bgh\s+release\s+(?:create|upload|edit)\b|\b(?:sst|vercel)\s+deploy\b/,
    )
  }
})

test("the release and reusable native lane keep channel identities, source checks and artifacts aligned", () => {
  const environment = record(release.env)
  const helper = record(job("computer-helper").with)
  for (const prerelease of [false, true]) {
    const channel = prerelease ? "beta" : "prod"
    expect(expression(String(environment.VECTOR_CHANNEL), false, {}, prerelease)).toBe(channel)
    expect(expression(String(helper["helper-channel"]), false, {}, prerelease)).toBe(channel)
    expect(expression(String(environment.VECTOR_PRODUCT_NAME), false, {}, prerelease)).toBe(
      prerelease ? "Vector Beta" : "Vector",
    )
  }
  expect(environment.HELPER_ARTIFACT_SUFFIX).toBe(
    "${{ inputs.tag || github.ref_name }}${{ inputs.prerelease && '-beta' || '' }}",
  )
  for (const name of ["mac", "windows", "linux"]) {
    const current = steps(job(name))
    for (const step of current)
      if (step.env && record(step.env).VECTOR_CHANNEL !== undefined)
        expect(record(step.env).VECTOR_CHANNEL).toBe("${{ env.VECTOR_CHANNEL }}")
    expect(commands(job(name))).not.toMatch(/--channel\s+prod|"--channel",\s+"prod"|VECTOR_CHANNEL="prod"/)
  }
  for (const name of ["mac", "windows", "windows-arm64-helper"])
    expect(commands(job(name))).toContain("HELPER_ARTIFACT_SUFFIX")
  expect(commands(job("mac"))).toContain('-name "$VECTOR_PRODUCT_NAME.app"')
  expect(commands(job("mac"))).toContain('if [ "$VECTOR_CHANNEL" = prod ]; then helper_args+=(--check-lock); fi')
  expect(commands(job("mac"))).toContain(
    "lock.helperVersion !== manifest.helperVersion || lock.toolchain !== manifest.toolchain",
  )
  const verifyPackage = steps(job("mac")).find(
    (step) => step.name === "Verify packaged apps can reach the update feed and pass the byte audit",
  )!
  expect(record(verifyPackage.env).VECTOR_SIGN_MAC).toBe(
    "${{ needs.prepare.outputs.unsigned != 'true' && 'true' || 'false' }}",
  )
  const nativeDocument = record(Bun.YAML.parse(nativeSource))
  const events = record(nativeDocument.on)
  expect(record(record(record(events.workflow_call).inputs)["helper-channel"])).toMatchObject({
    type: "string",
    default: "prod",
  })
  expect(record(record(record(events.workflow_dispatch).inputs)["helper-channel"])).toMatchObject({
    type: "choice",
    default: "prod",
    options: ["prod", "beta", "dev"],
  })
  const nativePlan = commands(record(nativeJobs.plan))
  const guard = nativePlan.match(/# HELPER_CHANNEL_GUARD_BEGIN\n([\s\S]*?)\n\s*# HELPER_CHANNEL_GUARD_END/)?.[1]
  expect(guard).toBeDefined()
  const channelGuard = (channel: string) =>
    spawnSync("bash", ["--noprofile", "--norc", "-c", `set -euo pipefail\n${guard}\nprintf '%s' "$ARTIFACT_SUFFIX"`], {
      env: { ...process.env, VECTOR_CHANNEL: channel, ARTIFACT_SUFFIX: "fixture" },
      encoding: "utf8",
      timeout: 5000,
    })
  for (const channel of ["prod", "beta", "dev"]) {
    const result = channelGuard(channel)
    expect(result.status).toBe(0)
    expect(result.stdout).toBe(channel === "prod" ? "fixture" : `fixture-${channel}`)
  }
  for (const invalid of ["", "stable", "PROD", "prod;exit 0", "beta/../prod"])
    expect(channelGuard(invalid).status).not.toBe(0)
  const nativeMac = record(nativeJobs["mac-build"])
  const lock = steps(nativeMac).find((step) => step.id === "lock")!
  const candidate = steps(nativeMac).find((step) => step.name === "Preserve measured lock candidate")!
  for (const step of [lock, candidate]) {
    expect(String(step.if)).toContain("(inputs['helper-channel'] || 'prod') == 'prod'")
    expect(step["continue-on-error"]).toBeUndefined()
  }
  expect(commands(nativeMac)).toContain(
    "lock.helperVersion !== manifest.helperVersion || lock.toolchain !== manifest.toolchain",
  )
  for (const name of ["mac-build", "mac-test"])
    expect(commands(record(nativeJobs[name]))).toContain('--channel "$VECTOR_CHANNEL"')
  for (const name of ["windows-build", "windows-arm64-test"])
    expect(commands(record(nativeJobs[name]))).toContain("--channel $env:VECTOR_CHANNEL")
})

test("the preview caveat adapter receives explicit guarded context without changing production notes", () => {
  const caveat = steps(job("prepare")).find(
    (step) => step.name === "Require the access re-ask caveat after a measured helper change",
  )!
  expect(caveat.env).toEqual({
    TAG: "${{ env.RELEASE_TAG }}",
    REQUESTED_UNSIGNED: "${{ inputs.allow_unsigned || false }}",
    EVENT_REPOSITORY: "${{ github.event.repository.full_name }}",
  })
  expect(caveat.run).toContain('--hands-preview "$RELEASE_DRY_RUN"')
  expect(record(release.env).RELEASE_DRY_RUN).toBe("${{ inputs.dry_run || false }}")
  expect(record(release.env).RELEASE_PRERELEASE).toBe("${{ inputs.prerelease || false }}")
  expect(record(release.env).VECTOR_CHANNEL).toBe("${{ inputs.prerelease && 'beta' || 'prod' }}")
  expect(caveat["continue-on-error"]).toBeUndefined()
})
