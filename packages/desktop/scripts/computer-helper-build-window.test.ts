import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

// What the Windows helper's build-window report measures (windows-helper-compile-headroom). computer-workflow.test.ts
// ("the per-architecture native build window report runs after the build, reads only and cannot fail the job") pins
// where the step runs, that it reads only and that it cannot fail the job; this file pins how it measures. The
// PowerShell runs only on the Windows runner, so these are pins of the step's own lines.

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a workflow mapping.")
  return value as Record<string, unknown>
}

const helper = record(
  Bun.YAML.parse(readFileSync(new URL("../../../.github/workflows/computer-helper.yml", import.meta.url), "utf8")),
)
const build = record(record(helper.jobs)["windows-build"])
if (!Array.isArray(build.steps)) throw new Error("Expected executable workflow steps.")
const report = build.steps.map(record).find((step) => step.name === "Report the per-architecture native build window")
const script = String(report?.run)
const lines = script
  .trimEnd()
  .split("\n")
  .map((line) => line.trim())
const at = (line: string) => {
  const index = lines.indexOf(line)
  expect(index, line).toBeGreaterThan(-1)
  return index
}

test("the build window starts when CMake makes the tree, not at the earliest file time in it", () => {
  expect(report).toBeDefined()
  // PR #62's report took the earliest CreationTimeUtc of any file, and one file carries 2001-01-01, so every
  // configureSeconds since has read about 817 million. CMakeCache.txt is no start either: CMake first writes it after
  // the project's configure has run (and again after generation).
  expect(script).not.toContain("Sort-Object CreationTimeUtc")
  const present = at("$present = Test-Path -LiteralPath $tree -PathType Container")
  const start = at("$start = if ($present) { (Get-Item -LiteralPath $tree).CreationTimeUtc } else { $null }")
  expect(present).toBeLessThan(start)
  expect(at("$configure = & $seconds $start $generated")).toBeGreaterThan(start)
  expect(lines).toContain('configureStart = if ($start) { $start.ToString("o") } else { $null }')
})

test("the configure and build boundary is the last project write no later than the first object", () => {
  expect(report).toBeDefined()
  // On main the newest project write landed 1.7 to 4.5 s after the first object, so firstObjectSeconds read negative.
  const firstObject = at(
    '$firstObject = ($files | Where-Object { $_.Extension -eq ".obj" } | Sort-Object LastWriteTimeUtc | Select-Object -First 1).LastWriteTimeUtc',
  )
  const projects = at('$projects = @($files | Where-Object { $_.Extension -in ".sln", ".vcxproj" })')
  const generated = at(
    "$generated = ($projects | Where-Object { -not $firstObject -or $_.LastWriteTimeUtc -le $firstObject } | Sort-Object LastWriteTimeUtc | Select-Object -Last 1).LastWriteTimeUtc",
  )
  const fallback = at(
    'if (-not $generated) { $generated = ($projects | Where-Object { $_.Extension -eq ".sln" } | Sort-Object LastWriteTimeUtc | Select-Object -Last 1).LastWriteTimeUtc }',
  )
  expect(firstObject).toBeLessThan(generated)
  expect(projects).toBeLessThan(generated)
  expect(generated).toBeLessThan(fallback)
  // buildSeconds = lastOutput - min(generated, firstObject).
  const buildStart = at(
    "$buildStart = if ($firstObject -and (-not $generated -or $firstObject -lt $generated)) { $firstObject } else { $generated }",
  )
  expect(buildStart).toBeGreaterThan(fallback)
  expect(at("$build = & $seconds $buildStart $lastOutput")).toBeGreaterThan(buildStart)
  expect(at("$firstObjectSeconds = & $seconds $generated $firstObject")).toBeGreaterThan(fallback)
})

test("a window counts only when every phase lies within 0-3600 s, and a phase over 80% of the 300 s cap warns", () => {
  expect(report).toBeDefined()
  // The report's cap is the helper build's own per-call limit, which stays 300 s (lead ruling: never raised).
  expect(readFileSync(new URL("./build-computer-helper.ts", import.meta.url), "utf8")).toContain(
    "const settings = { cwd: directory, env: environment, timeoutMs: 300_000 }",
  )
  expect(lines).toContain("$cap = 300")
  expect(lines).toContain("$warnAt = 240")
  const valid = at(
    "foreach ($value in $configure, $build, $firstObjectSeconds) { if ($null -eq $value -or $value -lt 0 -or $value -gt 3600) { $valid = $false } }",
  )
  expect(lines[valid - 1]).toBe("$valid = $true")
  for (const line of [
    "buildHeadroomSeconds = if ($null -ne $build) { [math]::Round($cap - $build, 1) } else { $null }",
    "capSeconds = $cap",
    "warnSeconds = $warnAt",
    "valid = $valid",
  ])
    expect(lines).toContain(line)
  // The warnings are annotations on the job's output, only for a valid window, after the window is printed.
  const printed = at('Write-Output ("computer-helper-build-window " + ($window | ConvertTo-Json -Compress))')
  for (const phase of ["configure", "build"])
    expect(
      at(
        `if ($valid -and $${phase} -gt $warnAt) { Write-Output "::warning title=Windows helper build window::$arch ${phase} took $${phase} s of the $cap s CMake limit (over 80%)." }`,
      ),
    ).toBeGreaterThan(printed)
})
