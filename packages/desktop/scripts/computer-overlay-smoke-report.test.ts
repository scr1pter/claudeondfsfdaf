import { describe, expect, test } from "bun:test"
import { Script } from "node:vm"
import { EventEmitter } from "node:events"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { ComputerOverlayPage } from "@vectordevai/app/computer/overlay-page"
import {
  COMPUTER_SMOKE_CHECKS,
  COMPUTER_SMOKE_MARK,
  COMPUTER_SMOKE_PHASE_MARK,
  COMPUTER_SMOKE_CONTROLLER_MARK,
  COMPUTER_SMOKE_CONTROLLER_STEPS,
  parseComputerSmokeController,
  COMPUTER_SMOKE_GEOMETRY_MARK,
  COMPUTER_SMOKE_NATIVE_MARK,
  COMPUTER_SMOKE_DRIVER_STAGES,
  COMPUTER_SMOKE_DRIVER_CAUSES,
  COMPUTER_SMOKE_DRIVER_NATIVE_CODES,
  COMPUTER_SMOKE_DRIVER_HRESULT_CLASSES,
  COMPUTER_SMOKE_DRIVER_REASONS,
  COMPUTER_SMOKE_DRIVER_UIA_ACTORS,
  COMPUTER_SMOKE_DRIVER_UIA_CALLS,
  COMPUTER_SMOKE_DRIVER_UIA_EXPIRIES,
  COMPUTER_SMOKE_DRIVER_UIA_HRESULTS,
  COMPUTER_SMOKE_DRIVER_UIA_LOOKUPS,
  COMPUTER_SMOKE_DRIVER_UIA_ROOT_ATTEMPTS,
  COMPUTER_SMOKE_DRIVER_UIA_ROOT_WAITS,
  COMPUTER_SMOKE_NATIVE_REASONS,
  computerSmokeDriverFailure,
  computerSmokeMoveProbe,
  parseComputerSmokeDriverResultFrame,
  COMPUTER_SMOKE_ASAR_MARK,
  COMPUTER_SMOKE_STOP_EFFECT_MARK,
  COMPUTER_SMOKE_STOP_EFFECT_LISTENER,
  COMPUTER_SMOKE_STOP_EFFECT_PROBE,
  computerSmokeStopEffect,
  parseComputerSmokeStopEffect,
  COMPUTER_SMOKE_PROPERTIES_MARK,
  COMPUTER_SMOKE_PROPERTY_STEPS,
  COMPUTER_SMOKE_BOOTSTRAP_TOKEN_MARK,
  parseComputerSmokePropertiesDiagnostic,
  parseComputerSmokeBootstrapTokenDiagnostic,
  parseComputerSmokeAsarDiagnostic,
  parseComputerSmokeNativeDiagnostic,
  parseComputerSmokeGeometry,
  type ComputerSmokeControllerStep,
  COMPUTER_SMOKE_FAILURE_MARK,
  COMPUTER_SMOKE_PHASES,
  parseComputerSmokePhase,
  parseComputerSmokeFailure,
  computerSmokeRuntimeHint,
  computerSmokeLoaderHint,
  computerSmokeLoaderModule,
  computerSmokeBootstrapSource,
  computerSmokeBannerProbe,
  computerSmokeControllerReady,
  COMPUTER_SMOKE_TRANSPARENCY_PROBE,
  computerSmokeTransparentBackground,
  COMPUTER_SMOKE_LOADER_STARTED,
  type ComputerSmokeLastPhase,
  parseComputerSmokeReport,
  type ComputerSmokeReport,
  COMPUTER_SMOKE_EXCEPTION_MARK,
  computerSmokeException,
  parseComputerSmokeException,
  installComputerSmokeExceptionHooks,
  type ComputerSmokeException,
} from "./computer-overlay-smoke-report"

const report = (platform: ComputerSmokeReport["platform"] = "darwin"): ComputerSmokeReport => ({
  protocol: 1,
  platform,
  electron: "42.11.4",
  checks: COMPUTER_SMOKE_CHECKS.map((name) => ({ name, ok: true })),
})
const parse = (value: unknown, options: { platform?: string; exitCode?: number; requireNative?: boolean } = {}) =>
  parseComputerSmokeReport(COMPUTER_SMOKE_MARK + JSON.stringify(value), {
    electron: "42.11.4",
    platform: options.platform ?? "darwin",
    exitCode: options.exitCode ?? 0,
    requireNative: options.requireNative,
  })

test("geometry diagnostics retain only bounded owned-window rectangles, native sizes and a fixed kind", () => {
  const value = {
    protocol: 1,
    window: 3,
    kind: "left",
    expected: { x: -1920, y: 12, width: 12, height: 1056 },
    actual: { x: -1920, y: 12, width: 64, height: 1056 },
    minimum: [12, 1056],
    maximum: [0, 0],
    content: [64, 1056],
  }
  const line = (value: unknown) => COMPUTER_SMOKE_GEOMETRY_MARK + JSON.stringify(value)
  const parsed = parseComputerSmokeGeometry(line(value))
  expect(parsed).toEqual(value)
  expect(parsed).not.toBe(value)
  expect(parsed.expected).not.toBe(value.expected)
  expect(parsed.minimum).not.toBe(value.minimum)
  expect(parsed.maximum).not.toBe(value.maximum)
  expect(parsed.content).not.toBe(value.content)
  const failed = report("win32")
  failed.checks[1] = { name: "overlay-bounds", ok: false, reason: "assertion_failed" }
  const stdout = line(value) + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 0 }),
  ).toThrow()
  for (const patch of [
    { protocol: 2 },
    { window: -1 },
    { window: 129 },
    { window: 0.5 },
    { kind: "private-window-title" },
    { kind: ["left"] },
    { expected: { ...value.expected, title: "PRIVATE" } },
    { actual: { ...value.actual, path: "PRIVATE" } },
    { expected: { x: 0, y: 0, width: 1 } },
    { actual: { ...value.actual, width: 0 } },
    { actual: { ...value.actual, x: 1_000_001 } },
    { actual: { ...value.actual, y: Number.POSITIVE_INFINITY } },
    { actual: { ...value.actual, width: "64" } },
    { minimum: undefined },
    { minimum: [12] },
    { maximum: [0, 0, 1] },
    { content: [64, "PRIVATE"] },
    { minimum: [-1, 24] },
    { maximum: [0, 1_000_001] },
    { content: [1, Number.NaN] },
    { content: { width: 64, height: 1056 } },
    { display: "PRIVATE" },
  ])
    expect(() => parseComputerSmokeGeometry(line({ ...value, ...patch }))).toThrow()
  expect(() => parseComputerSmokeGeometry(line(value) + " ".repeat(513))).toThrow()
  expect(() => parseComputerSmokeGeometry(COMPUTER_SMOKE_GEOMETRY_MARK + "{")).toThrow()
})

test("caught properties diagnostics retain only the fixed failing operation before cleanup", () => {
  const line = (value: unknown) => COMPUTER_SMOKE_PROPERTIES_MARK + JSON.stringify(value)
  const parseDiagnostic = (line: string) =>
    parseComputerSmokePropertiesDiagnostic(line, { phase: "properties", terminal: false, seen: false })
  for (const step of COMPUTER_SMOKE_PROPERTY_STEPS)
    expect(parseDiagnostic(line({ protocol: 1, step }))).toEqual({ protocol: 1, step })
  for (const value of [
    { protocol: 2, step: "underlay-load" },
    { protocol: 1, step: "PRIVATE" },
    { protocol: 1, step: ["underlay-load"] },
    { protocol: 1, step: "underlay-load", message: "PRIVATE" },
    { protocol: 1, step: "underlay-load", url: "PRIVATE" },
    { protocol: 1 },
  ])
    expect(() => parseDiagnostic(line(value))).toThrow()
  expect(() => parseDiagnostic(line({ protocol: 1, step: "banner" }) + " ".repeat(161))).toThrow()
  for (const input of [
    { phase: "cleanup", terminal: false, seen: false },
    { phase: "properties", terminal: true, seen: false },
    { phase: "properties", terminal: false, seen: true },
  ] as const)
    expect(() => parseComputerSmokePropertiesDiagnostic(line({ protocol: 1, step: "banner" }), input)).toThrow()
  const failed = report("win32")
  failed.checks = failed.checks.map((check) => ({ name: check.name, ok: false, reason: "runtime_failure" }))
  const stdout = line({ protocol: 1, step: "underlay-load" }) + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 0 }),
  ).toThrow()
})

test("bootstrap candidate observations expose only closed route and access letters without native Stop credit", () => {
  const line = (value: unknown) => COMPUTER_SMOKE_BOOTSTRAP_TOKEN_MARK + JSON.stringify(value)
  const parseDiagnostic = (line: string) =>
    parseComputerSmokeBootstrapTokenDiagnostic(line, { bootstrap: true, phase: "none", terminal: false, seen: false })
  const value = { protocol: 1, route: "restricted", owner: "x", access: "d", cause: "s" }
  expect(parseDiagnostic(line(value))).toEqual(value)
  for (const route of ["serving", "linked"]) expect(parseDiagnostic(line({ ...value, route })).route).toBe(route)
  for (const patch of [
    { protocol: 2 },
    { route: "PRIVATE" },
    { route: ["restricted"] },
    { owner: "PRIVATE" },
    { owner: ["x"] },
    { access: "PRIVATE" },
    { access: ["d"] },
    { cause: "PRIVATE" },
    { cause: ["s"] },
    { token: "PRIVATE" },
    { sid: "PRIVATE" },
    { acl: "PRIVATE" },
    { pid: 123 },
  ])
    expect(() => parseDiagnostic(line({ ...value, ...patch }))).toThrow()
  expect(() => parseDiagnostic(line(value) + " ".repeat(257))).toThrow()
  for (const input of [
    { bootstrap: false, phase: "none", terminal: false, seen: false },
    { bootstrap: true, phase: "boot", terminal: false, seen: false },
    { bootstrap: true, phase: "none", terminal: true, seen: false },
    { bootstrap: true, phase: "none", terminal: false, seen: true },
  ] as const)
    expect(() => parseComputerSmokeBootstrapTokenDiagnostic(line(value), input)).toThrow()
  const failed = report("win32")
  failed.checks[16] = { name: "native-os-stop", ok: false, reason: "native_proof_invalid" }
  const stdout = line(value) + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 0 }),
  ).toThrow()
})

test("ASAR capability receipts expose only bounded metadata and cannot convert native report outcomes", () => {
  const value = {
    protocol: 1,
    rawRegular: true,
    rawBounded: true,
    rawBytes: 321,
    rawRead: true,
    virtualDirectory: true,
    virtualRead: false,
  }
  const line = (value: unknown) => COMPUTER_SMOKE_ASAR_MARK + JSON.stringify(value)
  expect(parseComputerSmokeAsarDiagnostic(line(value))).toEqual(value)
  for (const patch of [
    { protocol: 2 },
    { rawRegular: false },
    { rawBounded: false },
    { rawBytes: -1 },
    { rawBytes: 16 * 1024 * 1024 + 1 },
    { rawBytes: 0.5 },
    { rawBytes: "PRIVATE" },
    { rawRead: "PRIVATE" },
    { virtualDirectory: "PRIVATE" },
    { virtualRead: "PRIVATE" },
    { path: "PRIVATE" },
    { hash: "PRIVATE" },
    { content: "PRIVATE" },
  ])
    expect(() => parseComputerSmokeAsarDiagnostic(line({ ...value, ...patch }))).toThrow()
  const failed = report("darwin")
  failed.checks[16] = { name: "native-os-stop", ok: false, reason: "native_proof_invalid" }
  const stdout = line(value) + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "darwin", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "darwin", exitCode: 0 }),
  ).toThrow()
})

test("native proof diagnostics retain fixed boundary/result facts without changing failed reports or exits", () => {
  const line = (value: unknown) => COMPUTER_SMOKE_NATIVE_MARK + JSON.stringify(value)
  const boundary = { protocol: 1, kind: "boundary", phase: "ready", cause: "stream_invalid" }
  expect(parseComputerSmokeNativeDiagnostic(line(boundary))).toEqual(boundary)
  const artifact = {
    ...boundary,
    phase: "artifact",
    cause: "file_hash",
    role: "fake",
    ordinal: 17,
    architecture: "arm64",
  }
  expect(parseComputerSmokeNativeDiagnostic(line(artifact))).toEqual(artifact)
  for (const patch of [
    { role: "PRIVATE" },
    { ordinal: -1 },
    { ordinal: 8192 },
    { ordinal: 1.5 },
    { ordinal: "PRIVATE" },
    { role: undefined },
    { architecture: "aarch64" },
    { architecture: "PRIVATE" },
    { phase: "ready" },
    { path: "PRIVATE" },
    { hash: "PRIVATE" },
  ])
    expect(() => parseComputerSmokeNativeDiagnostic(line({ ...artifact, ...patch }))).toThrow()
  const result = {
    protocol: 1,
    kind: "result",
    phase: "exit",
    stop: { ok: false, reason: "parent_invalid" },
    exitCode: 1,
  }
  const parsed = parseComputerSmokeNativeDiagnostic(line(result))
  expect(parsed).toEqual(result)
  expect(parsed).not.toBe(result)
  if (parsed.kind !== "result") throw new Error("Expected result diagnostic.")
  expect(parsed.stop).not.toBe(result.stop)
  const skipped = {
    ...result,
    stop: { ok: false, skipped: true, reason: "screen_denied" },
    capture: { ok: false, skipped: true, reason: "screen_denied" },
    exitCode: 77,
  }
  expect(parseComputerSmokeNativeDiagnostic(line(skipped))).toEqual(skipped)
  expect(parseComputerSmokeNativeDiagnostic(line({ ...result, stop: { ok: true }, exitCode: 0 }))).toEqual({
    ...result,
    stop: { ok: true },
    exitCode: 0,
  })
  // A repeated Windows pass keeps its attempt. No other platform or outcome may name one.
  const repeated = { ...result, stop: { ok: true, rootAttempt: "replacement" }, exitCode: 0 }
  expect(parseComputerSmokeNativeDiagnostic(line(repeated), "win32")).toEqual(repeated)
  for (const [value, platform] of [
    [repeated, "darwin"],
    [repeated, undefined],
    [{ ...repeated, stop: { ok: true, rootAttempt: "initial" } }, "win32"],
    [{ ...repeated, stop: { ok: true, rootWait: "exited" } }, "win32"],
    [{ ...result, stop: { ok: false, reason: "native_failure", rootAttempt: "replacement" } }, "win32"],
    [{ ...repeated, capture: { ok: true, rootAttempt: "replacement" } }, "win32"],
  ] as const)
    expect(() => parseComputerSmokeNativeDiagnostic(line(value), platform)).toThrow()
  const failed = report("darwin")
  failed.checks[16] = { name: "native-os-stop", ok: false, reason: "native_proof_invalid" }
  failed.checks[17] = { name: "native-capture-exclusion", ok: false, reason: "native_proof_invalid" }
  const stdout = line(result) + "\n" + line(boundary) + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "darwin", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "darwin", exitCode: 0 }),
  ).toThrow()
  for (const patch of [
    { protocol: 2 },
    { kind: "PRIVATE" },
    { phase: "PRIVATE" },
    { stop: { ok: false, reason: "PRIVATE" } },
    { stop: { ok: false, reason: "artifact_invalid", skipped: true } },
    { stop: { ok: true, reason: "screen_denied" } },
    { stop: { ok: false } },
    { stop: { ok: false, reason: "parent_invalid", path: "PRIVATE" } },
    { capture: { ok: false, reason: "PRIVATE" } },
    { capture: { ok: false, skipped: true, reason: "capture_failed" } },
    { exitCode: -1 },
    { exitCode: 256 },
    { exitCode: "1" },
    { nonce: "PRIVATE" },
    { path: "PRIVATE" },
    { pid: 123 },
    { stderr: "PRIVATE" },
  ])
    expect(() => parseComputerSmokeNativeDiagnostic(line({ ...result, ...patch }))).toThrow()
  for (const patch of [{ cause: "PRIVATE" }, { phase: "PRIVATE" }, { stop: { ok: true } }, { error: "PRIVATE" }])
    expect(() => parseComputerSmokeNativeDiagnostic(line({ ...boundary, ...patch }))).toThrow()
  expect(() => parseComputerSmokeNativeDiagnostic(line(result) + " ".repeat(513))).toThrow()
  expect(() => parseComputerSmokeNativeDiagnostic(COMPUTER_SMOKE_NATIVE_MARK + "{")).toThrow()
})

test("Windows driver failure receipts name only a closed stage and cause on an unskipped failure", () => {
  const line = (value: unknown) => COMPUTER_SMOKE_NATIVE_MARK + JSON.stringify(value)
  const result = {
    protocol: 1,
    kind: "result",
    phase: "exit",
    stop: { ok: false, reason: "native_failure" },
    exitCode: 1,
  }
  const frame = { id: 1, protocol: 1, check: "native-os-stop", ok: false, reason: "native_failure" }
  for (const stage of COMPUTER_SMOKE_DRIVER_STAGES)
    for (const cause of COMPUTER_SMOKE_DRIVER_CAUSES) {
      expect(computerSmokeDriverFailure({ ...frame, stage, cause })).toEqual({ stage, cause })
      const receipt = { ...result, stop: { ...result.stop, ...computerSmokeDriverFailure({ ...frame, stage, cause }) } }
      // The Electron smoke emits its parsed receipt and the parent re-parses and re-emits that same line.
      const emitted =
        COMPUTER_SMOKE_NATIVE_MARK + JSON.stringify(parseComputerSmokeNativeDiagnostic(line(receipt), "win32"))
      expect(emitted.length).toBeLessThanOrEqual(512)
      expect(parseComputerSmokeNativeDiagnostic(emitted, "win32")).toEqual({
        ...receipt,
        stop: { ...result.stop, stage, cause },
      })
      expect(COMPUTER_SMOKE_NATIVE_MARK + JSON.stringify(parseComputerSmokeNativeDiagnostic(emitted, "win32"))).toBe(
        emitted,
      )
    }
  const driver = { ...frame, reason: "parent_invalid", stage: "observe-parent", cause: "driver_failure" }
  expect(computerSmokeDriverFailure(driver)).toEqual({ stage: "observe-parent", cause: "driver_failure" })
  expect(computerSmokeDriverFailure(frame)).toBeUndefined()
  expect(
    parseComputerSmokeNativeDiagnostic(
      line({
        ...result,
        stop: { ok: false, reason: "parent_invalid", stage: "observe-parent", cause: "driver_failure" },
      }),
      "win32",
    ),
  ).toEqual({
    ...result,
    stop: { ok: false, reason: "parent_invalid", stage: "observe-parent", cause: "driver_failure" },
  })
  const valid = { stage: "files", cause: "std_exception" }
  // A driver_failure may accompany only one of the Windows driver's own reasons, never a parent or macOS reason.
  for (const reason of COMPUTER_SMOKE_NATIVE_REASONS) {
    const stop = { ok: false, reason, ...valid, cause: "driver_failure" }
    if ((COMPUTER_SMOKE_DRIVER_REASONS as readonly string[]).includes(reason)) {
      expect(computerSmokeDriverFailure({ ...frame, ...stop })).toEqual({ stage: "files", cause: "driver_failure" })
      expect(parseComputerSmokeNativeDiagnostic(line({ ...result, stop }), "win32")).toEqual({ ...result, stop })
      continue
    }
    expect(() => computerSmokeDriverFailure({ ...frame, ...stop })).toThrow()
    expect(() => parseComputerSmokeNativeDiagnostic(line({ ...result, stop }), "win32")).toThrow()
  }
  // Only a win32 receiver accepts the location; any other or an omitted platform rejects it.
  for (const platform of ["darwin", "linux", undefined]) {
    expect(parseComputerSmokeNativeDiagnostic(line(result), platform)).toEqual(result)
    for (const patch of [{ stage: "files" }, { cause: "std_exception" }, valid])
      expect(() =>
        parseComputerSmokeNativeDiagnostic(line({ ...result, stop: { ...result.stop, ...patch } }), platform),
      ).toThrow()
  }
  for (const patch of [
    { stage: "files" },
    { cause: "std_exception" },
    { ...valid, stage: "PRIVATE" },
    { ...valid, stage: "Files" },
    { ...valid, stage: "observe_parent" },
    { ...valid, stage: "" },
    { ...valid, stage: 1 },
    { ...valid, cause: "driver_skip" },
    { ...valid, cause: "core_failure:PRIVATE" },
    { ...valid, cause: "core_failure:" },
    { ...valid, cause: "core_failure:native_operation_failed" },
    { ...valid, cause: "hresult:0x80070005" },
    { ...valid, cause: "hresult:-2147024891" },
    { ...valid, cause: "hresult:" },
    { ...valid, cause: "Unknown" },
    { ...valid, cause: "std_exception " },
    { ...valid, reason: "parent_invalid" },
    { ...valid, reason: "PRIVATE" },
    { ...valid, ok: true },
    { ...valid, ok: true, reason: undefined },
    { ...valid, skipped: true },
    { ...valid, skipped: true, reason: "screen_denied" },
    { ...valid, cause: "driver_failure", skipped: true, reason: "screen_denied" },
    { ...valid, cause: "driver_failure", reason: "window_changed" },
    { ...valid, cause: "driver_failure", reason: "screen_denied" },
  ]) {
    const stop = { ...result.stop, ...patch }
    expect(() => computerSmokeDriverFailure({ ...frame, ...patch })).toThrow()
    expect(() => parseComputerSmokeNativeDiagnostic(line({ ...result, stop }), "win32")).toThrow()
  }
  for (const patch of [{ stage: "files" }, { cause: "std_exception" }, valid]) {
    expect(() =>
      parseComputerSmokeNativeDiagnostic(
        line({ ...result, capture: { ok: false, reason: "native_failure", ...patch } }),
        "win32",
      ),
    ).toThrow()
    expect(() => parseComputerSmokeNativeDiagnostic(line({ ...result, ...patch }), "win32")).toThrow()
  }
  // Receipts cannot change report rows or exit expectations; the report parser reads only report lines.
  const failed = report("win32")
  failed.checks[16] = { name: "native-os-stop", ok: false, reason: "native_proof_invalid" }
  failed.checks[17] = { name: "native-capture-exclusion", ok: false, reason: "native_proof_invalid" }
  const stdout =
    line({ ...result, stop: { ...result.stop, ...valid } }) + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 0 }),
  ).toThrow()
})

test("Windows Stop UIA lookup failures carry only closed lookup, actor, expiry and HRESULT facts", () => {
  const line = (value: unknown) => COMPUTER_SMOKE_NATIVE_MARK + JSON.stringify(value)
  const frame = { id: 1, protocol: 1, check: "native-os-stop", ok: false, reason: "native_failure" }
  const located = { stage: "uia-root-element", cause: "core_failure:no_ui_tree" }
  const longest = (values: readonly string[]) =>
    values.reduce((left, right) => (right.length > left.length ? right : left))
  const result = {
    protocol: 1,
    kind: "result",
    phase: "exit",
    stop: { ok: false, reason: "native_failure" },
    exitCode: 1,
  }
  const facts = COMPUTER_SMOKE_DRIVER_UIA_LOOKUPS.flatMap((lookup) =>
    COMPUTER_SMOKE_DRIVER_UIA_CALLS.flatMap((call) =>
      COMPUTER_SMOKE_DRIVER_UIA_ACTORS.flatMap((actor) =>
        COMPUTER_SMOKE_DRIVER_UIA_EXPIRIES.flatMap((expiry) =>
          COMPUTER_SMOKE_DRIVER_UIA_HRESULTS.map((hresult) => ({ lookup, call, actor, expiry, hresult })),
        ),
      ),
    ),
  )
  expect(facts).toHaveLength(672)
  for (const uia of facts) {
    // A healthy actor never expired a ticket.
    if (uia.actor === "healthy" && uia.expiry !== "none") {
      expect(() => computerSmokeDriverFailure({ ...frame, ...located, uia })).toThrow()
      expect(() =>
        parseComputerSmokeNativeDiagnostic(line({ ...result, stop: { ...result.stop, ...located, uia } }), "win32"),
      ).toThrow()
      continue
    }
    expect(computerSmokeDriverFailure({ ...frame, ...located, uia })).toEqual({ ...located, uia })
    expect(parseComputerSmokeDriverResultFrame({ ...frame, ...located, uia }, "win32")).toEqual({ ...located, uia })
    // The longest stage and cause still fit the receipt bound, through both the Electron smoke and the parent.
    const stop = {
      ...result.stop,
      stage: longest(COMPUTER_SMOKE_DRIVER_STAGES),
      cause: longest(COMPUTER_SMOKE_DRIVER_CAUSES),
      uia,
    }
    const emitted =
      COMPUTER_SMOKE_NATIVE_MARK +
      JSON.stringify(parseComputerSmokeNativeDiagnostic(line({ ...result, stop }), "win32"))
    expect(emitted.length).toBeLessThanOrEqual(512)
    expect(parseComputerSmokeNativeDiagnostic(emitted, "win32")).toEqual({ ...result, stop })
    // So does every call of a first observation with its attempt, which a refresh never names.
    const traced = {
      ...uia,
      rootAttempt: longest(COMPUTER_SMOKE_DRIVER_UIA_ROOT_ATTEMPTS),
      rootWait: longest(COMPUTER_SMOKE_DRIVER_UIA_ROOT_WAITS),
    }
    const receipt = line({ ...result, stop: { ...stop, uia: traced } })
    if (uia.lookup === "refresh") {
      expect(() => parseComputerSmokeNativeDiagnostic(receipt, "win32")).toThrow()
      expect(() => computerSmokeDriverFailure({ ...frame, ...located, uia: traced })).toThrow()
      continue
    }
    expect(computerSmokeDriverFailure({ ...frame, ...located, uia: traced })).toEqual({ ...located, uia: traced })
    expect(receipt.length).toBeLessThanOrEqual(512)
    expect(parseComputerSmokeNativeDiagnostic(receipt, "win32")).toEqual({ ...result, stop: { ...stop, uia: traced } })
  }
  const valid = { lookup: "first", call: "root", actor: "retired", expiry: "caller-wait", hresult: "unobserved" }
  for (const uia of [
    undefined,
    null,
    "first",
    [],
    {},
    { ...valid, lookup: undefined },
    { ...valid, call: undefined },
    { ...valid, actor: undefined },
    { ...valid, expiry: undefined },
    { ...valid, hresult: undefined },
    { ...valid, lookup: "second" },
    { ...valid, call: "focus" },
    { ...valid, actor: "available" },
    { ...valid, expiry: "caller_wait" },
    { ...valid, expiry: "worker" },
    { ...valid, hresult: "0x80070005" },
    { ...valid, hresult: "-2147024891" },
    { ...valid, hresult: "none" },
    { ...valid, hresult: "hresult:timeout" },
    { ...valid, remainingMs: 3 },
    { ...valid, path: "PRIVATE" },
    { ...valid, actor: "healthy" },
  ]) {
    if (uia === undefined) continue
    expect(() => computerSmokeDriverFailure({ ...frame, ...located, uia })).toThrow()
    expect(() =>
      parseComputerSmokeNativeDiagnostic(line({ ...result, stop: { ...result.stop, ...located, uia } }), "win32"),
    ).toThrow()
  }
  // The facts never stand alone, never ride on a pass, skip or capture, and never reach a non-win32 receiver.
  for (const patch of [
    { uia: valid },
    { uia: valid, stage: "uia-root-element" },
    { uia: valid, cause: "core_failure:no_ui_tree" },
    { ...located, uia: valid, ok: true, reason: undefined },
    { ...located, uia: valid, skipped: true, reason: "noninteractive_desktop" },
    { ...located, uia: valid, reason: "parent_invalid" },
  ]) {
    expect(() => computerSmokeDriverFailure({ ...frame, ...patch })).toThrow()
    expect(() =>
      parseComputerSmokeNativeDiagnostic(line({ ...result, stop: { ...result.stop, ...patch } }), "win32"),
    ).toThrow()
  }
  expect(() =>
    parseComputerSmokeNativeDiagnostic(
      line({ ...result, capture: { ok: false, reason: "native_failure", ...located, uia: valid } }),
      "win32",
    ),
  ).toThrow()
  for (const platform of ["darwin", "linux", undefined]) {
    expect(() =>
      parseComputerSmokeNativeDiagnostic(
        line({ ...result, stop: { ...result.stop, ...located, uia: valid } }),
        platform,
      ),
    ).toThrow()
    if (platform)
      expect(() => parseComputerSmokeDriverResultFrame({ ...frame, ...located, uia: valid }, platform)).toThrow()
  }
  // Receipts cannot change report rows or exit expectations.
  const failed = report("win32")
  failed.checks[16] = { name: "native-os-stop", ok: false, reason: "native_proof_invalid" }
  failed.checks[17] = { name: "native-capture-exclusion", ok: false, reason: "native_proof_invalid" }
  const stdout =
    line({ ...result, stop: { ...result.stop, ...located, uia: valid } }) +
    "\n" +
    COMPUTER_SMOKE_MARK +
    JSON.stringify(failed)
  expect(parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 1 })).toEqual(
    failed,
  )
  expect(() =>
    parseComputerSmokeReport(stdout, { electron: failed.electron, platform: "win32", exitCode: 0 }),
  ).toThrow()
})

test("only a win32 driver result frame may carry the closed failure location", () => {
  const frame = { id: 1, protocol: 1, check: "native-os-stop", ok: false, reason: "native_failure" }
  const located = { ...frame, stage: "files", cause: "std_exception" }
  expect(parseComputerSmokeDriverResultFrame(located, "win32")).toEqual({ stage: "files", cause: "std_exception" })
  for (const platform of ["win32", "darwin"]) {
    expect(parseComputerSmokeDriverResultFrame(frame, platform)).toBeUndefined()
    const passed = { id: 1, protocol: 1, check: "native-os-stop", ok: true }
    expect(parseComputerSmokeDriverResultFrame(passed, platform)).toBeUndefined()
    // Only a Windows pass names the attempt that answered, and only when it was not the first one.
    for (const rootAttempt of COMPUTER_SMOKE_DRIVER_UIA_ROOT_ATTEMPTS) {
      const repeated = { ...passed, rootAttempt }
      if (platform !== "win32" || rootAttempt === "initial") {
        expect(() => parseComputerSmokeDriverResultFrame(repeated, platform)).toThrow()
        continue
      }
      expect(parseComputerSmokeDriverResultFrame(repeated, platform)).toEqual({ rootAttempt })
      expect(() => parseComputerSmokeDriverResultFrame({ ...frame, rootAttempt }, platform)).toThrow()
      expect(() => parseComputerSmokeDriverResultFrame({ ...located, rootAttempt }, platform)).toThrow()
      expect(() =>
        parseComputerSmokeDriverResultFrame(
          { ...passed, ok: false, skipped: true, reason: "noninteractive_desktop", rootAttempt },
          platform,
        ),
      ).toThrow()
      expect(() => parseComputerSmokeDriverResultFrame({ ...repeated, rootWait: "exited" }, platform)).toThrow()
    }
    expect(
      parseComputerSmokeDriverResultFrame({ ...frame, capture: { ok: false, reason: "native_failure" } }, platform),
    ).toBeUndefined()
    for (const patch of [{ id: 0 }, { id: 2 }, { check: "native-capture-exclusion" }, { nonce: "PRIVATE" }])
      expect(() => parseComputerSmokeDriverResultFrame({ ...frame, ...patch }, platform)).toThrow()
  }
  // The macOS driver never names a Windows driver stage, even a valid one.
  for (const platform of ["darwin", "linux"])
    for (const patch of [{ stage: "files" }, { cause: "std_exception" }, { stage: "files", cause: "std_exception" }])
      expect(() => parseComputerSmokeDriverResultFrame({ ...frame, ...patch }, platform)).toThrow()
  // A win32 location is still checked against the result it would locate.
  for (const patch of [
    { ok: true },
    { ok: true, reason: undefined },
    { skipped: true, reason: "noninteractive_desktop" },
    { reason: "parent_invalid" },
    { reason: "window_changed", cause: "driver_failure" },
    { stage: "PRIVATE" },
    { stage: undefined },
  ])
    expect(() => parseComputerSmokeDriverResultFrame({ ...located, ...patch }, "win32")).toThrow()
})

test("Windows driver diagnostic enums match the native allowlists exactly", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const driver = await readFile(path.join(native, "overlay_driver.h"), "utf8")
  const privileged = await readFile(path.join(native, "privileged_self_test.h"), "utf8")
  // wire() emits a location only with one of overlay_driver_reason's values, so the mirror must match it.
  const reasons = (await readFile(path.join(native, "overlay_driver.cpp"), "utf8")).match(
    /bool overlay_driver_reason\(std::wstring_view value\) noexcept \{\s*static constexpr std::array reasons\{([^}]+)\};/,
  )?.[1]
  expect(reasons).toBeDefined()
  expect([...(reasons ?? "").matchAll(/L"([^"]+)"/g)].map((match) => match[1])).toEqual([
    ...COMPUTER_SMOKE_DRIVER_REASONS,
  ])
  expect(COMPUTER_SMOKE_DRIVER_REASONS).toHaveLength(18)
  expect(COMPUTER_SMOKE_NATIVE_REASONS.slice(0, 18)).toEqual([...COMPUTER_SMOKE_DRIVER_REASONS])
  for (const [source, name, expected] of [
    [driver, "overlay_driver_stages", COMPUTER_SMOKE_DRIVER_STAGES],
    [driver, "overlay_driver_hresult_classes", COMPUTER_SMOKE_DRIVER_HRESULT_CLASSES],
    [driver, "overlay_driver_lookups", COMPUTER_SMOKE_DRIVER_UIA_LOOKUPS],
    [driver, "overlay_driver_uia_calls", COMPUTER_SMOKE_DRIVER_UIA_CALLS],
    [driver, "overlay_driver_uia_actors", COMPUTER_SMOKE_DRIVER_UIA_ACTORS],
    [driver, "overlay_driver_uia_root_attempts", COMPUTER_SMOKE_DRIVER_UIA_ROOT_ATTEMPTS],
    [driver, "overlay_driver_uia_root_waits", COMPUTER_SMOKE_DRIVER_UIA_ROOT_WAITS],
    [privileged, "windows_privileged_native_codes", COMPUTER_SMOKE_DRIVER_NATIVE_CODES],
  ] as const) {
    const declaration = source.match(new RegExp(`${name}\\s*\\{([^}]+)\\};`))?.[1]
    expect(declaration).toBeDefined()
    expect([...(declaration ?? "").matchAll(/L"([^"]+)"/g)].map((match) => match[1])).toEqual([...expected])
  }
  // The enum order is the wire order, so the enumerators must name the same stages in the same order.
  const enumerators = driver.match(/enum class OverlayDriverStage : uint8_t \{([^}]+)\};/)?.[1]
  expect(enumerators?.split(",").map((name) => name.trim().replaceAll("_", "-"))).toEqual([
    ...COMPUTER_SMOKE_DRIVER_STAGES,
  ])
  expect(COMPUTER_SMOKE_DRIVER_STAGES).toHaveLength(181)
  // The UP release diagnostics append after the earlier tail, which keeps its wire values.
  expect(COMPUTER_SMOKE_DRIVER_STAGES.slice(-12)).toEqual([
    "probe-mode",
    "probe-move",
    "guardian-observe-reply-negative-low32-tag-candidate",
    "guardian-observe-reply-negative-up-not-released",
    "guardian-observe-reply-negative-up-release-blocked",
    "guardian-observe-reply-negative-up-release-blocked-callbacks",
    "guardian-observe-reply-negative-up-release-refused",
    "guardian-observe-reply-negative-up-release-slow",
    "guardian-observe-reply-negative-up-release-slow-callbacks",
    "guardian-observe-reply-negative-up-pump-stalled",
    "guardian-observe-reply-negative-up-callbacks-without-up",
    "guardian-observe-reply-negative-up-no-callback",
  ])
  expect(COMPUTER_SMOKE_DRIVER_NATIVE_CODES).toEqual([...Computer.ComputerErrorCode.literals, "unknown"])
  const uia = await readFile(path.join(native, "uia_native.h"), "utf8")
  const phases = uia.match(/windows_uia_phases\s*\{([^}]+)\};/)?.[1]
  const names = [...(phases ?? "").matchAll(/L"([^"]+)"/g)].map((match) => match[1])
  expect(names[0]).toBe("none")
  const uiaEnumerators = uia.match(/enum class WindowsUiaPhase : uint8_t \{([^}]+)\};/)?.[1]
  expect(uiaEnumerators?.split(",").map((name) => name.trim().replaceAll("_", "-"))).toEqual(names)
  expect(
    COMPUTER_SMOKE_DRIVER_STAGES.slice(
      COMPUTER_SMOKE_DRIVER_STAGES.indexOf("uia-root-current"),
      COMPUTER_SMOKE_DRIVER_STAGES.indexOf("uia-actor-com-expired") + 1,
    ),
  ).toEqual(names.slice(1).map((name) => `uia-${name}`))
  // The expiry side is written by uia_native.h, and the HRESULT fact reuses the cause buckets plus unobserved.
  const expiries = uia.match(/windows_uia_expiries\s*\{([^}]+)\};/)?.[1]
  expect([...(expiries ?? "").matchAll(/L"([^"]+)"/g)].map((match) => match[1])).toEqual([
    ...COMPUTER_SMOKE_DRIVER_UIA_EXPIRIES,
  ])
  expect(
    uia
      .match(/enum class WindowsUiaExpiry : uint8_t \{([^}]+)\};/)?.[1]
      ?.split(",")
      .map((name) => name.trim().replaceAll("_", "-")),
  ).toEqual([...COMPUTER_SMOKE_DRIVER_UIA_EXPIRIES])
  expect(
    driver
      .match(/enum class OverlayDriverLookup : uint8_t \{([^}]+)\};/)?.[1]
      ?.split(",")
      .map((name) => name.trim()),
  ).toEqual([...COMPUTER_SMOKE_DRIVER_UIA_LOOKUPS])
  // The observer names the calls and the driver prints them, in the same order.
  expect(
    uia
      .match(/enum class WindowsUiaCall : uint8_t \{([^}]+)\};/)?.[1]
      ?.split(",")
      .map((name) => name.trim()),
  ).toEqual([...COMPUTER_SMOKE_DRIVER_UIA_CALLS])
  expect(
    driver
      .match(/enum class OverlayDriverUiaRootAttempt : uint8_t \{([^}]+)\};/)?.[1]
      ?.split(",")
      .map((name) => name.trim().replaceAll("_", "-")),
  ).toEqual([...COMPUTER_SMOKE_DRIVER_UIA_ROOT_ATTEMPTS])
  expect(COMPUTER_SMOKE_DRIVER_UIA_HRESULTS).toEqual(["unobserved", ...COMPUTER_SMOKE_DRIVER_HRESULT_CLASSES])
  expect(await readFile(path.join(native, "overlay_driver.cpp"), "utf8")).toContain(
    'overlay_driver_hresult_class(static_cast<HRESULT>(*value.status)) : std::wstring_view{L"unobserved"}',
  )
  expect(COMPUTER_SMOKE_DRIVER_CAUSES).toHaveLength(40)
  expect(new Set(COMPUTER_SMOKE_DRIVER_CAUSES).size).toBe(40)
  expect(COMPUTER_SMOKE_DRIVER_CAUSES).toContain("core_failure:unknown")
  expect(COMPUTER_SMOKE_DRIVER_CAUSES).not.toContain("driver_skip")
})

test("initial Windows window diagnostics preserve predicate order and leave final posting guards uninstrumented", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
  const current = driver.slice(driver.indexOf("bool window_current("), driver.indexOf("struct StopElement"))
  expect(current).toContain("OverlayDriverStage* diagnostic = nullptr")
  const predicates = [
    "!life->current()",
    "!windows_owner_current(parent)",
    "!windows_window_current(expected)",
    "request.parent_created != parent.process.creation_time",
    "bounds(request.banner, diagnostic) != request.banner_bounds",
    "caption(request.banner, diagnostic) != request.title",
    "GetWindowThreadProcessId(request.banner, &owner) != expected.thread_id",
    "owner != request.parent",
    "GetAncestor(request.banner, GA_ROOT) != request.banner",
    "!IsWindowVisible(request.banner)",
    "IsIconic(request.banner)",
    "!GetWindowThreadProcessId(GetForegroundWindow(), &foreground) || foreground != request.parent",
    "WindowFromPoint(point(request))",
    "!hit",
    "GetAncestor(hit, GA_ROOT) != request.banner",
    "!GetWindowThreadProcessId(hit, &hit_pid) || hit_pid != request.parent",
    "GetClassNameW(request.banner, type, 257)",
    "GetWindowLongPtrW(request.banner, GWL_EXSTYLE)",
    "GetWindowLongPtrW(request.banner, GWL_STYLE)",
    "valid_overlay_stop_styles(extended, style)",
    "windows_desktop_available(observe_windows_desktop())",
  ].map((predicate) => current.indexOf(predicate))
  expect(predicates.every((index) => index >= 0)).toBe(true)
  expect(predicates).toEqual([...predicates].sort((left, right) => left - right))
  const deadline = "std::chrono::steady_clock::now() >= life->deadline"
  expect(current).toContain(`!life->current() || ${deadline}`)
  expect(current.match(/steady_clock::now\(\) >= life->deadline/g)).toHaveLength(2)
  expect(current.lastIndexOf(deadline)).toBeGreaterThan(current.indexOf("windows_desktop_available("))
  const stages = [
    "request",
    "lifetime",
    "owner",
    "window",
    "created",
    "bounds",
    "caption",
    "thread",
    "pid",
    "root",
    "visible",
    "minimized",
    "foreground",
    "point",
    "point-root",
    "point-owner",
    "class",
    "styles",
    "desktop",
  ]
  expect(COMPUTER_SMOKE_DRIVER_STAGES.filter((stage) => stage.startsWith("window-current-"))).toEqual(
    stages.map((stage) => `window-current-${stage}`),
  )
  expect(
    current.match(/if \(diagnostic\) \*diagnostic = OverlayDriverStage::window_current_[a-z_]+; return false;/g),
  ).toHaveLength(19)
  expect(current.match(/GetWindowThreadProcessId\(/g)).toHaveLength(3)
  expect(current.match(/GetAncestor\(/g)).toHaveLength(2)
  expect(current.match(/GetWindowLongPtrW\(/g)).toHaveLength(2)
  expect(current.match(/observe_windows_desktop\(/g)).toHaveLength(1)
  expect(current).not.toMatch(/GetTickCount|now_ms|sleep|wait_for|new |make_shared|std::function/)
  const styles = driver.slice(
    driver.indexOf("bool valid_overlay_stop_styles("),
    driver.indexOf("bool valid_overlay_stop_request("),
  )
  expect(styles).toContain(
    "return (extended & WS_EX_NOACTIVATE) && !(extended & WS_EX_TRANSPARENT) && !(style & WS_CAPTION);",
  )
  expect(styles).not.toMatch(/GetWindowLong|SetWindowLong|SetOpacity\s*\(|GetTickCount|now_ms|sleep|wait_for/)
  expect(current.match(/valid_overlay_stop_styles\(extended, style\)/g)).toHaveLength(1)
  expect(driver).toContain(
    "if (!valid_overlay_stop_request(observed_request)) { stage = Stage::window_current_request; invalid(); }",
  )
  expect(driver.match(/window_current\(observed_request, parent, window, life, &stage\)/g)).toHaveLength(1)
  expect(driver.match(/window_current\(observed_request, parent, window, life\)/g)).toHaveLength(2)
  expect(driver).toContain(
    "window_current(observed_request, parent, window, life) && backend.quiet() && guardian->alive() && GetTickCount64() - prepared < 50",
  )
  expect(driver).toContain(
    "!window_current(observed_request, parent, window, life) || !guardian->alive() || GetTickCount64() - prepared >= 50",
  )
})

test("Windows DOWN diagnostics retain the original receipt and transport boundaries", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const guardian = await readFile(path.join(native, "input_guardian.cpp"), "utf8")
  const header = await readFile(path.join(native, "input_guardian.h"), "utf8")
  const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
  expect(header).toContain("native(std::shared_ptr<InputGuardianDiagnostic> diagnostic = {})")
  expect(header).toContain("std::atomic<InputGuardianPhase>::is_always_lock_free")
  const observed = guardian.slice(
    guardian.indexOf("bool observed(const InputGuardianTicket& ticket,bool down,uint32_t timeout) override"),
    guardian.indexOf("void retire(const InputGuardianTicket& ticket,bool definitely_not_posted) noexcept override"),
  )
  expect(observed).toContain("std::min<uint32_t>(timeout,50)")
  expect(observed).toContain("packet.budget=budget>10 ? budget-10 : 0")
  expect(observed).toContain("exchange(packet,budget,diagnostic_ ? &phase : nullptr)")
  expect(observed).toContain("reply->ok ? InputGuardianPhase::confirmed")
  expect(observed).toContain("reply->budget==0 ? InputGuardianPhase::reply_negative_zero_budget")
  expect(observed).toContain(
    "reply->budget<packet.budget ? InputGuardianPhase::reply_negative_short_budget : InputGuardianPhase::reply_negative_full_budget",
  )
  expect(observed).toContain("return reply && reply->ok")
  expect(guardian.match(/diagnostic_->phase.store/g)).toHaveLength(2)
  expect(observed).not.toMatch(/GetTickCount|WaitForSingleObject|sleep|SendInput|CancelSynchronousIo/)
  const exchange = guardian.slice(
    guardian.indexOf("std::optional<Packet> exchange("),
    guardian.indexOf("void flush_retired_locked("),
  )
  expect(exchange.match(/GetTickCount64\(/g)).toHaveLength(2)
  const locked = guardian.slice(
    guardian.indexOf("std::optional<Packet> exchange_locked("),
    guardian.indexOf("  void start()"),
  )
  expect(locked.match(/GetTickCount64\(/g)).toHaveLength(1)
  expect(locked.match(/WaitForSingleObject\(/g)).toHaveLength(1)
  expect(locked.match(/io.transfer\(/g)).toHaveLength(2)
  expect(locked.indexOf("io.transfer(input_.get(),bytes,true,deadline)")).toBeLessThan(
    locked.indexOf("io.transfer(output_.get(),bytes,false,deadline)"),
  )
  const down = driver.slice(
    driver.indexOf("// Insertion alone never proves DOWN"),
    driver.indexOf("if (backend.confirm_down)"),
  )
  expect(down).toContain("if (outcome == InputPostResult::accepted)")
  expect(down.match(/guardian->observed\(\*ticket, true, 50\)/g)).toHaveLength(1)
  expect(down).toContain("guardian_diagnostic->phase.load(std::memory_order_relaxed)")
  expect(down).toContain('invalid(L"input_post_failed")')
  expect(down).not.toMatch(/retire\(|drain\(|GetTickCount|SendInput/)
  const watcher = guardian.slice(guardian.indexOf("class IoWatch final"), guardian.indexOf("DWORD actual_parent()"))
  expect(watcher).toContain("deadlines_.cancel_if_due")
  expect(watcher).toContain("InputIoDeadlineFence deadlines_")
  expect(watcher).not.toContain("std::atomic<uint64_t> deadline_")
  expect(watcher.indexOf("(void)deadlines_.retire(*ticket); ticket.reset();")).toBeLessThan(
    watcher.lastIndexOf("GetTickCount64()<deadline"),
  )
})

test("a failed Windows UP confirmation names only its own phase and keeps its call, budget and reason", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
  const up = driver.slice(driver.indexOf("if (backend.confirm_down)"), driver.indexOf("stage = Stage::cleanup;"))
  expect(up.match(/guardian->retire\(\*ticket\)/g)).toHaveLength(1)
  expect(up.match(/guardian->observed\(\*ticket, false, 300\)/g)).toHaveLength(1)
  expect(up.match(/guardian_diagnostic->phase\.load\(std::memory_order_relaxed\)/g)).toHaveLength(1)
  const order = [
    "stage = Stage::observe_up; confirmed_up = guardian->observed(*ticket, false, 300);",
    "if (!confirmed_up) {",
    "overlay_driver_guardian_stage(guardian_diagnostic->phase.load(std::memory_order_relaxed))) stage = *observed;",
    'require(confirmed_up, L"cleanup_failed");',
  ].map((step) => up.indexOf(step))
  expect(order.every((index) => index >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((left, right) => left - right))
  expect(up).not.toMatch(/drain\(|GetTickCount|SendInput|Sleep|wait_for|input_post_failed/)
  // The failure path still retires and drains exactly as before.
  expect(driver).toContain(
    "} catch (...) { guardian->retire(*ticket, !attempted); (void)guardian->drain(300); throw; }",
  )
})

test("the Windows guardian child sends UPs only from its hookless release thread", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const guardian = await readFile(path.join(native, "input_guardian.cpp"), "utf8")
  // SendInput has one caller, release_input, and release_input has one caller, the child's releaser.
  expect(guardian.match(/SendInput\(/g)).toHaveLength(1)
  expect(guardian.match(/release_input\(/g)).toHaveLength(2)
  const hooks = guardian.slice(
    guardian.indexOf("LRESULT CALLBACK keyboard_hook("),
    guardian.indexOf("void authenticate("),
  )
  expect(hooks).not.toMatch(/drain\(|SendInput\(|release_input\(|wait\(|Sleep\(/)
  const runner = guardian.slice(guardian.indexOf("int run_input_guardian(const InputGuardianCommand& command"))
  const order = [
    "Sleep(750); (void)TerminateProcess(",
    "authenticate(state);",
    "mouse=SetWindowsHookExW(WH_MOUSE_LL",
    'if (!keyboard || !mouse) throw std::runtime_error("Guardian hooks unavailable.");',
    "state->releaser.start(state->stopping,",
    "auto bytes=encode(ready);",
    "SetEvent(state->armed_event.get());",
  ].map((step) => runner.indexOf(step))
  expect(order.every((index) => index >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((left, right) => left - right))
  expect(runner.match(/Sleep\(750\)/g)).toHaveLength(1)
  const loop = runner.slice(
    runner.indexOf("for (;;) {"),
    runner.indexOf("UnhookWindowsHookEx(keyboard); keyboard=nullptr;"),
  )
  expect(loop).not.toMatch(/drain\(|SendInput\(|release_input\(/)
  expect(loop).toContain("if (state->ledger.pending()) quiet=0; else if (!quiet) quiet=GetTickCount64();")
  expect(loop).toContain("if (quiet && GetTickCount64()-quiet>=100) break;")
  expect(loop).toContain("(void)MsgWaitForMultipleObjects(0,nullptr,FALSE,2,QS_ALLINPUT);")
  const caught = runner.slice(runner.indexOf("} catch (...) {"))
  expect(caught).toContain("const bool inline_release=!state->releaser.started();")
  expect(caught).toContain("if (inline_release) try { (void)state->releaser.drain(2); } catch (...) {}")
  expect(caught).toContain("const auto deadline=GetTickCount64()+300;")
  // Once state exists the function's own catch block ends the process after the 300 ms pump and the unhooks,
  // so no detached release or fuse thread meets CRT teardown; `return 1;` stays as the unreachable fallback.
  const teardown = runner.slice(runner.indexOf("if (state) state->stop();"))
  expect(runner.match(/if \(state\) state->stop\(\);/g)).toHaveLength(1)
  expect(teardown).toContain("const bool inline_release=!state->releaser.started();")
  const terminate = teardown.indexOf("if (state) (void)TerminateProcess(GetCurrentProcess(),1);")
  expect(terminate).toBeGreaterThan(teardown.indexOf("} while (GetTickCount64()<deadline);"))
  expect(terminate).toBeGreaterThan(teardown.indexOf("if (mouse) UnhookWindowsHookEx(mouse);"))
  expect(terminate).toBeLessThan(teardown.indexOf("return 1;"))
  expect(teardown.match(/TerminateProcess\(/g)).toHaveLength(1)
  expect(guardian.match(/\(void\)TerminateProcess\(/g)).toHaveLength(3)
  expect(guardian).toContain("ledger.retire(ticket,request->down); releaser.notify(); reply.ok=true;")
  expect(guardian).toContain("try { (void)(stopping.load() ? drain(5) : drain(1,true)); } catch (...) {}")
  expect(guardian).toContain("try { wait(seen,2); } catch (...) { Sleep(2); }")
  const drain = guardian.slice(
    guardian.indexOf("uint32_t InputGuardianReleaser::drain("),
    guardian.indexOf("void InputGuardianReleaser::notify()"),
  )
  // The release lock is the only lock held across the release; the ledger and wake locks never are.
  expect(drain.match(/release_\(/g)).toHaveLength(1)
  expect(drain).not.toMatch(/lock_guard|changed_mutex_|ledger_\.mutex/)
  // A concurrent drain waits for the release lock only up to its own budget, computed before the wait.
  expect(drain.indexOf("const auto deadline=GetTickCount64()+")).toBeLessThan(drain.indexOf("std::unique_lock lock("))
  expect(drain).toContain("std::unique_lock lock(drain_mutex_,std::defer_lock); const auto now=GetTickCount64();")
  expect(drain).toContain("if (now>=deadline || !lock.try_lock_for(std::chrono::milliseconds(deadline-now))) return 0;")
  expect(drain).not.toContain("try_to_lock")
  expect(drain).not.toContain("lock.lock()")
  const header = await readFile(path.join(native, "input_guardian.h"), "utf8")
  expect(header).toContain("std::timed_mutex drain_mutex_;")
  expect(header).toContain("std::mutex changed_mutex_;")
  expect(drain).toContain("std::clamp<uint32_t>(milliseconds,1,300)")
})

test("Windows Stop effect receipts carry only closed booleans and round-trip every built record", () => {
  const line = (value: unknown) => COMPUTER_SMOKE_STOP_EFFECT_MARK + JSON.stringify(value)
  const delivered = { protocol: 1, cancel: true, page: true, down: true, up: true, click: true }
  const unread = { protocol: 1, cancel: false, page: false, down: false, up: false, click: false }
  expect(parseComputerSmokeStopEffect(line(delivered))).toEqual(delivered)
  expect(parseComputerSmokeStopEffect(line(unread))).toEqual(unread)
  for (const patch of [
    { protocol: 2 },
    { cancel: "PRIVATE" },
    { page: 1 },
    { down: null },
    { up: "true" },
    { click: 0 },
    { page: false, down: true },
    { page: false, up: true },
    { page: false, click: true },
    { reason: "PRIVATE" },
    { stage: "observe-up" },
  ])
    expect(() => parseComputerSmokeStopEffect(line({ ...delivered, ...patch }))).toThrow()
  for (const missing of Object.keys(delivered))
    expect(() =>
      parseComputerSmokeStopEffect(
        line(Object.fromEntries(Object.entries(delivered).filter(([key]) => key !== missing))),
      ),
    ).toThrow()
  expect(() => parseComputerSmokeStopEffect(COMPUTER_SMOKE_NATIVE_MARK + JSON.stringify(delivered))).toThrow()
  expect(() => parseComputerSmokeStopEffect(line(delivered) + " ".repeat(256))).toThrow()
  expect(computerSmokeStopEffect(true, [true, false, false])).toEqual({
    protocol: 1,
    cancel: true,
    page: true,
    down: true,
    up: false,
    click: false,
  })
  // Only the probe's three booleans count as a read page.
  for (const page of [
    null,
    undefined,
    [],
    [true, true],
    [true, true, true, true],
    [1, 1, 1],
    ["true", false, false],
    {},
  ])
    expect(computerSmokeStopEffect(false, page)).toEqual(unread)
  for (const cancel of [false, true])
    for (const page of [null, [false, false, false], [true, false, false], [true, true, false], [true, true, true]]) {
      const effect = computerSmokeStopEffect(cancel, page)
      expect(parseComputerSmokeStopEffect(line(effect))).toEqual(effect)
    }
})

test("the Stop effect listener records only trusted left-button Stop presses and releases", () => {
  const listeners = new Map<string, ((event: unknown) => void)[]>()
  const page: Record<string, unknown> = {}
  const context = {
    window: page,
    document: {
      addEventListener: (type: string, listener: (event: unknown) => void, options: unknown) => {
        expect(JSON.stringify(options)).toBe('{"capture":true}')
        listeners.set(type, [...(listeners.get(type) ?? []), listener])
      },
    },
  }
  const probe = () => {
    const value: unknown = new Script(COMPUTER_SMOKE_STOP_EFFECT_PROBE).runInNewContext(context)
    return Array.isArray(value) ? Array.from(value) : value
  }
  // Before installation the probe reports nothing, so the record is an unread page.
  expect(probe()).toBeNull()
  new Script(COMPUTER_SMOKE_STOP_EFFECT_LISTENER).runInNewContext(context)
  expect([...listeners.keys()]).toEqual(["mousedown", "mouseup"])
  const stop = { closest: (selector: string) => (selector === "button[data-action=stop]" ? {} : null) }
  const dispatch = (type: string, event: unknown) => listeners.get(type)?.forEach((listener) => listener(event))
  for (const [type, event] of [
    ["mousedown", { isTrusted: false, button: 0, target: stop }],
    ["mousedown", { isTrusted: true, button: 2, target: stop }],
    ["mousedown", { isTrusted: true, button: 0, target: { closest: () => null } }],
    ["mousedown", { isTrusted: true, button: 0, target: null }],
    ["mouseup", { isTrusted: false, button: 0, target: stop }],
    ["mouseup", { isTrusted: true, button: 0, target: {} }],
    ["click", { isTrusted: true, button: 0, target: stop }],
  ] as const)
    dispatch(type, event)
  expect(probe()).toEqual([false, false, false])
  dispatch("mousedown", { isTrusted: true, button: 0, target: stop })
  expect(probe()).toEqual([true, false, false])
  dispatch("mouseup", { isTrusted: true, button: 0, target: stop })
  expect(probe()).toEqual([true, true, false])
  // The click flag belongs to the unchanged pass-condition listener; the probe only reads it.
  page.__computerSmokeTrustedStop = true
  expect(computerSmokeStopEffect(false, probe())).toEqual({
    protocol: 1,
    cancel: false,
    page: true,
    down: true,
    up: true,
    click: true,
  })
})

test("only a failed Windows Stop prints its effect, once, inside the native proof step", async () => {
  const scripts = fileURLToPath(new URL("./", import.meta.url))
  const [electron, harness] = await Promise.all([
    readFile(path.join(scripts, "computer-overlay-smoke-electron.ts"), "utf8"),
    readFile(path.join(scripts, "computer-overlay-smoke.ts"), "utf8"),
  ])
  // The pass condition is unchanged: the same click listener and the same final wait.
  expect(electron).toContain(
    `"window.__computerSmokeTrustedStop = false; document.addEventListener('click', event => { if (event.isTrusted && event.button === 0 && event.target?.closest('button[data-action=stop]')) window.__computerSmokeTrustedStop = true }, {capture:true})"`,
  )
  expect(electron).toContain(
    '(await banner.webContents.executeJavaScript("window.__computerSmokeTrustedStop === true")) === true',
  )
  const effect = electron.indexOf('if (!proof.stop.ok && platform === "win32") {')
  expect(effect).toBeGreaterThan(electron.indexOf('controllerStep("native-proof")'))
  expect(effect).toBeLessThan(electron.indexOf("require(proof.stop.ok)"))
  expect(electron.match(/COMPUTER_SMOKE_STOP_EFFECT_MARK \+/g)).toHaveLength(1)
  expect(electron.match(/executeJavaScript\(COMPUTER_SMOKE_STOP_EFFECT_LISTENER\)/g)).toHaveLength(1)
  const branch = harness.slice(
    harness.indexOf("line.startsWith(COMPUTER_SMOKE_STOP_EFFECT_MARK)"),
    harness.indexOf("line.startsWith(COMPUTER_SMOKE_CONTROLLER_MARK)"),
  )
  for (const guard of [
    "!stage ||",
    'process.platform !== "win32" ||',
    'lastPhase !== "controller" ||',
    'lastController !== "native-proof" ||',
    "streamState.childFailure ||",
    "streamState.exception ||",
    "parseComputerSmokeStopEffect(line)",
  ])
    expect(branch).toContain(guard)
  expect(branch).toMatch(/\|\|\s+stopEffect\s+\)/)
  expect(harness).toContain("pendingLine.startsWith(COMPUTER_SMOKE_STOP_EFFECT_MARK)")
})

test("isolated Windows capture keeps resource setup behind one admitted native deadline", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const [implementation, main, driver, capture] = await Promise.all([
    readFile(path.join(native, "capture_native.cpp"), "utf8"),
    readFile(path.join(native, "main.cpp"), "utf8"),
    readFile(path.join(native, "../tests/overlay_driver.cpp"), "utf8"),
    readFile(path.join(native, "capture.cpp"), "utf8"),
  ])
  // These are source-wiring checks, not evidence that cold WGC setup meets its OS deadline.
  const serving = implementation.slice(
    implementation.indexOf("backend.read ="),
    implementation.indexOf("backend.label ="),
  )
  const admission = [
    "acquisition_deadline = capture_worker_deadline()",
    "require_capture_surface(request.window)",
    "capture_window_isolated(request, *acquisition_deadline, current, phase)",
    "phase = CaptureReadPhase::surface_after",
    "phase = CaptureReadPhase::context_after",
    "capture_worker_deadline_current(*acquisition_deadline)",
    "return result;",
  ].map((gate) => serving.indexOf(gate))
  expect(admission.every((index) => index >= 0)).toBe(true)
  expect(admission).toEqual([...admission].sort((left, right) => left - right))
  expect(serving).toContain("if (request.window && request.isolate_window)")
  expect(serving.match(/capture_window_isolated\(/g)).toHaveLength(1)
  expect(serving.match(/capture_worker_deadline\(/g)).toHaveLength(1)
  expect(serving).not.toMatch(
    /worker_window_bitmap\(|capture_worker_window_bitmap\(|get_activation_factory|CreateForWindow|StartCapture/,
  )

  const reader = implementation.slice(
    implementation.indexOf("CaptureBitmap worker_window_bitmap("),
    implementation.indexOf("class BoundedStream"),
  )
  const setup = [
    "winrt::get_activation_factory<",
    "interop->CreateForWindow(",
    "WindowsComCall call(ticket_budget())",
    "session.StartCapture()",
  ].map((gate) => reader.indexOf(gate))
  expect(setup.every((index) => index >= 0)).toBe(true)
  expect(setup).toEqual([...setup].sort((left, right) => left - right))
  expect(reader.match(/WindowsComCall\s+call\(/g)).toHaveLength(1)
  expect(reader).toContain("capture_worker_remaining_ms(deadline)")
  expect(reader).toContain("std::min<uint32_t>(50, remaining)")
  expect(reader).not.toMatch(/capture_worker_deadline\(|Clock::now/)
  expect(implementation.match(/winrt::get_activation_factory<GraphicsCaptureItem/g)).toHaveLength(1)
  expect(implementation.match(/interop->CreateForWindow\(/g)).toHaveLength(1)
  expect(reader).toContain(
    "if (result.bgra[index + 3] != 255) result.bgra[index] = result.bgra[index + 1] = result.bgra[index + 2] = 0;",
  )
  expect(reader).toContain("result.bgra[index + 3] = 255;")
  const completed = implementation.slice(
    implementation.indexOf("CaptureBitmap capture_worker_window_bitmap("),
    implementation.indexOf("CaptureBackend CaptureBackend::system("),
  )
  expect(completed.indexOf("worker_window_bitmap(request, deadline, current, phase)")).toBeGreaterThanOrEqual(0)
  expect(completed.indexOf("require(current() && capture_worker_deadline_current(deadline))")).toBeGreaterThan(
    completed.indexOf("worker_window_bitmap(request, deadline, current, phase)"),
  )

  for (const entry of [main, driver]) {
    expect(entry.indexOf("parse_capture_worker(arguments)")).toBeGreaterThanOrEqual(0)
    expect(entry.indexOf("run_capture_worker(*capture)")).toBeGreaterThan(
      entry.indexOf("parse_capture_worker(arguments)"),
    )
    expect(entry.indexOf("winrt::init_apartment(")).toBeGreaterThan(entry.indexOf("run_capture_worker(*capture)"))
  }
  // Isolation must preserve the existing privacy, fresh-inventory and public publication fences.
  expect(capture).toContain("const bool isolate_window = window && (occluded || !plan.masks.empty());")
  const publication = [
    "backend_.read({bounds, window, isolate_window}, context.is_current)",
    "same_capture_inventory(inventory, fresh) && context.is_current()",
    "paint_capture_masks(image, plan, bounds, fit)",
    "backend_.encode(image, args.format, args.quality)",
    "encoded.size() <= kMaxFrameBytes",
    "context.with_current([&]",
    "WindowsSessionPolicy(session).require(*window, WindowsPolicyOperation::capture)",
    "registry_.put(std::move(record), generation)",
    "done(Reply{header, encoded})",
  ].map((gate) =>
    capture.indexOf(gate, capture.indexOf("backend_.read({bounds, window, isolate_window}, context.is_current)")),
  )
  expect(publication.every((index) => index >= 0)).toBe(true)
  expect(publication).toEqual([...publication].sort((left, right) => left - right))
})

test("isolated Windows capture validates a protected exited worker before accepting pixels", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const [worker, protocol] = await Promise.all([
    readFile(path.join(native, "capture_worker.cpp"), "utf8"),
    readFile(path.join(native, "capture_worker_protocol.cpp"), "utf8"),
  ])
  const parent = worker.slice(
    worker.indexOf("CaptureBitmap capture_window_isolated("),
    worker.indexOf("int run_capture_worker("),
  )
  const launch = [
    "ParentWatch watch(deadline, target_current)",
    "observe_windows_process(GetCurrentProcessId())",
    "duplicate(request_map.get(), SECTION_MAP_READ, true)",
    "watch.prepare_job()",
    "PROC_THREAD_ATTRIBUTE_HANDLE_LIST",
    "PROC_THREAD_ATTRIBUTE_JOB_LIST",
    "CreateProcessW(",
    "watch.validate_and_resume(thread.get())",
  ].map((gate) => parent.indexOf(gate))
  expect(launch.every((index) => index >= 0)).toBe(true)
  expect(launch).toEqual([...launch].sort((left, right) => left - right))
  expect(parent).toContain("EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED")
  expect(parent.match(/CreateProcessW\(/g)).toHaveLength(1)
  expect(parent).toContain("duplicate(output_map.get(), SECTION_MAP_READ | SECTION_MAP_WRITE, true)")
  expect(parent.match(/HANDLE inherited\[\]\{([^}]+)\}/)?.[1]).toBe(
    "child_request.get(), child_output.get(), child_parent.get(), child_cancel.get(), null.get()",
  )
  expect(parent).toContain("HANDLE jobs[]{watch.job()}")
  expect(worker).toContain("JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE")
  const resume = worker.slice(worker.indexOf("void validate_and_resume("), worker.indexOf("HANDLE process() const"))
  expect(resume.indexOf("IsProcessInJob(")).toBeGreaterThanOrEqual(0)
  expect(resume.indexOf("ResumeThread(")).toBeGreaterThan(resume.indexOf("IsProcessInJob("))
  expect(worker).not.toMatch(/AssignProcessToJobObject|CREATE_BREAKAWAY_FROM_JOB/)
  expect(worker).toContain("CompareObjectHandles(watch.parent(), facts.parent.lease->process_handle())")
  expect(worker).toContain("require(capture_worker_parent_allowed(facts)")

  const acceptance = [
    "WaitForSingleObject(watch.process()",
    "GetExitCodeProcess(watch.process(), &exit)",
    "decode_capture_worker_output(",
    "require(output.has_value())",
    "capture_worker_accept(*request, *output, output_bytes, true, exit, watch.current())",
    "image.bgra.assign(pixels, pixels + output->extent.bytes)",
    "SecureZeroMemory(",
    "require(output_view.close())",
    "require(watch.finish())",
    "phase = CaptureReadPhase::window_worker_deadline",
    "capture_worker_deadline_current(deadline) && authority(current) && windows_window_current(*read.window)",
    "return image;",
  ].map((gate) => parent.indexOf(gate))
  expect(acceptance.every((index) => index >= 0)).toBe(true)
  expect(acceptance).toEqual([...acceptance].sort((left, right) => left - right))
  expect(parent).toContain("exit != STILL_ACTIVE && watch.current()")
  expect(protocol).toContain(
    "return exited && exit_code == 0 && authority_current && capture_worker_request_valid(request)",
  )
  expect(protocol).toContain("output.status == CaptureWorkerStatus::complete")
  expect(parent).not.toMatch(/capture_worker_deadline\(|worker_window_bitmap\(|screen_bitmap\(/)

  const child = worker.slice(worker.indexOf("int run_capture_worker("))
  expect(child).toContain("request_view.map(request_map.get(), FILE_MAP_READ, capture_worker_request_bytes)")
  const capture = [
    "ChildWatch watch(request->deadline",
    "Apartment apartment",
    "authenticate(command, *request, watch)",
    "capture_worker_window_bitmap(read, request->deadline, current, phase)",
    "CaptureWorkerStatus::complete",
    "return 0;",
  ].map((gate) => child.indexOf(gate))
  expect(capture.every((index) => index >= 0)).toBe(true)
  expect(capture).toEqual([...capture].sort((left, right) => left - right))
  expect(child).not.toMatch(/capture_worker_deadline\(|WriteFile\(|write_utf8|std::cout|std::cerr/)
})

test("capture checkpoint hints can refine failure metadata without accepting running-worker output", async () => {
  const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
  const worker = await readFile(path.join(native, "capture_worker.cpp"), "utf8")
  const guard = worker.slice(
    worker.indexOf("struct FailedCheckpoint final"),
    worker.indexOf("winrt::handle duplicate("),
  )
  expect(guard).toContain("std::uncaught_exceptions() <= exceptions")
  expect(guard).toContain(
    "phase != CaptureReadPhase::window_worker_wait && phase != CaptureReadPhase::window_worker_exit",
  )
  expect(guard).toContain("InterlockedCompareExchange(checkpoint_word(view), 0, 0)")
  expect(guard).toContain("capture_worker_failure_checkpoint(phase, value)")
  expect(guard).not.toMatch(
    /memcpy|bgra|decode_capture_worker_output|capture_worker_accept|deadline|WaitForSingleObject/,
  )
  const parent = worker.slice(
    worker.indexOf("CaptureBitmap capture_window_isolated("),
    worker.indexOf("int run_capture_worker("),
  )
  expect(parent.indexOf("FailedCheckpoint failed_checkpoint{output_view, phase}")).toBeGreaterThan(
    parent.indexOf("output_view.map(output_map.get(), FILE_MAP_READ | FILE_MAP_WRITE, output_bytes)"),
  )
  expect(parent.match(/FailedCheckpoint failed_checkpoint/g)).toHaveLength(1)
  expect(parent.indexOf("decode_capture_worker_output(")).toBeGreaterThan(parent.indexOf("GetExitCodeProcess("))
  expect(parent.indexOf("image.bgra.assign(")).toBeGreaterThan(parent.indexOf("capture_worker_accept("))
})

test("movement probes accept only closed opt-in values across sanitized Windows launches", async () => {
  expect(computerSmokeMoveProbe(undefined)).toBe("0")
  expect(computerSmokeMoveProbe("0")).toBe("0")
  expect(computerSmokeMoveProbe("1")).toBe("1")
  for (const value of ["", "true", "yes", "01", " 1", "1 ", "1\n", "2", 0, 1, false, true, null, {}, []])
    expect(() => computerSmokeMoveProbe(value)).toThrow()
  const root = fileURLToPath(new URL("../", import.meta.url))
  for (const file of ["computer-overlay-smoke.ts", "computer-overlay-smoke-native.ts"]) {
    const source = await readFile(path.join(root, "scripts", file), "utf8")
    expect(source).toContain("computerSmokeMoveProbe(process.env.VECTOR_COMPUTER_SMOKE_MOVE_PROBE)")
    expect(source).toContain('process.platform === "win32"')
    expect(source).toContain("VECTOR_COMPUTER_SMOKE_MOVE_PROBE: moveProbe")
    expect(source).toContain('throw new Error("The movement probe requires the staged Windows test driver.")')
  }
})

describe("fixed real Electron computer smoke reports", () => {
  test("checks fixed banner title separately from delivered Working state and enabled Stop", () => {
    const view = ComputerOverlayPage.bannerView({
      phase: "working",
      backend: "local-macos",
      mode: "foreground",
      holder: { sessionID: "smoke", directory: "/fixture", title: "Controlled", startedAt: 1, actions: 0 },
      apps: [],
      queue: [],
      escStops: false,
      stopChord: Hands.STOP_CHORD.darwin,
      lease: 1,
      reduceMotion: true,
    })
    expect(view?.line).toBe("Working")
    expect(ComputerOverlayPage.bannerPage()).toContain(`<span class="title">${Hands.BANNER}</span>`)
    const elements = {
      ".title": { textContent: Hands.BANNER },
      ".line": { textContent: view!.line },
      'button[data-action="stop"]': { textContent: "Stop", disabled: false },
    }
    const script = new Script(computerSmokeBannerProbe(Hands.BANNER, view!.line))
    const observe = () =>
      script.runInNewContext({
        document: { querySelector: (selector: keyof typeof elements) => elements[selector] },
      })
    expect(observe()).toBe(true)
    elements[".line"].textContent = Hands.BANNER
    expect(observe()).toBe(false)
    elements[".line"].textContent = view!.line
    elements['button[data-action="stop"]'].disabled = true
    expect(observe()).toBe(false)
  })
  test("requires native RGB, configured window alpha and independently observed page alpha", () => {
    const config = { transparent: true, backgroundColor: "#00000000" }
    const root = { backgroundColor: "rgba(0, 0, 0, 0)" }
    const body = { backgroundColor: "rgba(0, 0, 0, 0)" }
    const script = new Script(COMPUTER_SMOKE_TRANSPARENCY_PROBE)
    const observe = () =>
      script.runInNewContext({
        document: { documentElement: root, body },
        getComputedStyle: (element: typeof root) => element,
      })
    expect(observe()).toBe(true)
    expect(computerSmokeTransparentBackground(config, "#000000", observe())).toBe(true)
    // The documented getter drops alpha: never infer transparency from native black alone.
    for (const color of ["#ffffff", "#00000000", "transparent"])
      expect(computerSmokeTransparentBackground(config, color, observe())).toBe(false)
    expect(computerSmokeTransparentBackground({ ...config, transparent: false }, "#000000", true)).toBe(false)
    expect(computerSmokeTransparentBackground({ ...config, backgroundColor: "#ff000000" }, "#000000", true)).toBe(false)
    root.backgroundColor = "rgb(0, 0, 0)"
    expect(observe()).toBe(false)
    expect(computerSmokeTransparentBackground(config, "#000000", observe())).toBe(false)
    root.backgroundColor = "rgba(0, 0, 0, 0)"
    body.backgroundColor = "rgba(0, 0, 0, 1)"
    expect(observe()).toBe(false)
  })
  test("controller fault admission waits for its indicator and rejects pre-ready lease or window loss", async () => {
    const ready = Promise.withResolvers<void>()
    let armed = false
    const live = { isDestroyed: () => false, isVisible: () => true }
    const pending = computerSmokeControllerReady(
      ready.promise,
      () => true,
      () => [live],
    ).then(() => {
      armed = true
    })
    await Promise.resolve()
    expect(armed).toBe(false)
    ready.resolve()
    await pending
    expect(armed).toBe(true)

    for (const loss of ["lease", "absent", "hidden", "destroyed"] as const) {
      const delayed = Promise.withResolvers<void>()
      let current = true
      let visible = true
      let destroyed = false
      let owned = true
      let injected = false
      const indicator = { isDestroyed: () => destroyed, isVisible: () => visible }
      const admission = computerSmokeControllerReady(
        delayed.promise,
        () => current,
        () => (owned ? [indicator] : []),
      ).then(() => {
        injected = true
      })
      const refused = admission.then(
        () => undefined,
        (error: unknown) => error,
      )
      if (loss === "lease") current = false
      if (loss === "absent") owned = false
      if (loss === "hidden") visible = false
      if (loss === "destroyed") destroyed = true
      delayed.resolve()
      expect(await refused).toBeInstanceOf(Error)
      expect(injected).toBe(false)
    }
    await expect(
      computerSmokeControllerReady(
        Promise.reject(new Error("not ready")),
        () => true,
        () => [live],
      ),
    ).rejects.toThrow("not ready")
  })
  test("preserves the complete catalog and exact runtime without including observed content", () => {
    const value = report()
    expect(parse(value)).toEqual(value)
    expect(COMPUTER_SMOKE_CHECKS).toHaveLength(18)
    expect(new Set(COMPUTER_SMOKE_CHECKS).size).toBe(18)
  })
  test("rejects partial, reordered, duplicate and unknown check catalogs", () => {
    for (const changed of [
      report().checks.slice(1),
      [...report().checks, report().checks[0]],
      report().checks.toReversed(),
      report().checks.map((check, index) => (index === 1 ? report().checks[0] : check)),
      report().checks.map((check, index) => (index === 0 ? { ...check, name: "private-window-title" } : check)),
    ])
      expect(() => parse({ ...report(), checks: changed })).toThrow()
  })
  test("never accepts a native assertion failure as a skip or a successful process", () => {
    const value = report()
    value.checks[16] = { name: "native-os-stop", ok: false, reason: "native_proof_invalid" }
    expect(parse(value, { exitCode: 1 }).checks[16]).toEqual(value.checks[16])
    expect(() => parse(value)).toThrow("exit disagrees")
    expect(() =>
      parse(
        { ...value, checks: value.checks.map((check) => (check.ok ? check : { ...check, skipped: true })) },
        { exitCode: 1 },
      ),
    ).toThrow()
  })
  test("missing positive native grants remain an explicit optional skip and required evidence fails", () => {
    const value = report()
    value.checks[16] = { name: "native-os-stop", ok: false, skipped: true, reason: "native_grants_unavailable" }
    expect(parse(value).checks[16]).toEqual(value.checks[16])
    expect(() => parse(value, { requireNative: true })).toThrow("Required native")
  })
  test("Windows capture non-applicability does not make its real Stop evidence impossible", () => {
    const value = report("win32")
    value.checks[17] = { name: "native-capture-exclusion", ok: false, skipped: true, reason: "not_applicable" }
    expect(parse(value, { platform: "win32", requireNative: true })).toEqual(value)
    expect(() => parse({ ...value, platform: "darwin" })).toThrow()
  })
  test("only the declared Linux compositor checks may skip as unsupported", () => {
    const value = report("linux")
    for (const index of [12, 13, 14, 15, 16, 17])
      value.checks[index] = {
        name: COMPUTER_SMOKE_CHECKS[index]!,
        ok: false,
        skipped: true,
        reason: "linux_properties_only",
      }
    expect(parse(value, { platform: "linux" })).toEqual(value)
    expect(() => parse(value, { platform: "linux", requireNative: true })).toThrow("Required native")
    value.checks[0] = { name: "overlay-count", ok: false, skipped: true, reason: "linux_properties_only" }
    expect(() => parse(value, { platform: "linux" })).toThrow("cannot hide")
  })
  test("native prerequisite skips cannot hide required window or sandbox assertions", () => {
    for (const index of [0, 1, 2, 3, 4, 7, 8, 9, 10, 11]) {
      const value = report()
      value.checks[index] = {
        name: COMPUTER_SMOKE_CHECKS[index]!,
        ok: false,
        skipped: true,
        reason: "native_target_unavailable",
      }
      expect(() => parse(value)).toThrow("cannot hide")
    }
  })
  test("rejects arbitrary native detail, raw payload fields and contradictory booleans", () => {
    for (const entry of [
      { name: "overlay-count", ok: true, skipped: true },
      { name: "overlay-count", ok: true, reason: "assertion_failed" },
      { name: "overlay-count", ok: false, reason: "private secret" },
      { name: "overlay-count", ok: true, image: "private pixels" },
      { name: "overlay-count", ok: "true" },
    ])
      expect(() => parse({ ...report(), checks: [entry, ...report().checks.slice(1)] })).toThrow()
    expect(() => parse({ ...report(), windowTitle: "private" })).toThrow()
  })
  test("a failed check must carry a fixed reason even when the child exits with failure", () => {
    const value = report()
    value.checks[0] = { name: "overlay-count", ok: false }
    expect(() => parse(value, { exitCode: 1 })).toThrow("invalid check")
  })
  test("rejects false runtime/platform/version facts and nonzero exit after complete success", () => {
    for (const change of [{ electron: "42.11.3" }, { platform: "win32" }, { protocol: 2 }, { checks: null }])
      expect(() => parse({ ...report(), ...change })).toThrow()
    expect(() => parse(report(), { exitCode: 1 })).toThrow("exit disagrees")
  })
  test("bounds and uniquely identifies the one machine-readable output line", () => {
    const line = COMPUTER_SMOKE_MARK + JSON.stringify(report())
    expect(
      parseComputerSmokeReport("irrelevant bounded runtime diagnostic\n" + line + "\n", {
        electron: "42.11.4",
        platform: "darwin",
        exitCode: 0,
      }),
    ).toEqual(report())
    for (const text of ["", line + "\n" + line, "x".repeat(65_537) + "\n" + line, COMPUTER_SMOKE_MARK + "{"])
      expect(() => parseComputerSmokeReport(text, { electron: "42.11.4", platform: "darwin", exitCode: 0 })).toThrow()
  })
})

describe("bounded closed Electron smoke diagnostics", () => {
  const receipt = (phase: string) => COMPUTER_SMOKE_PHASE_MARK + JSON.stringify({ protocol: 1, phase })
  test("tracks the actual six phases and the cleanup branch after a properties failure", () => {
    let previous: ComputerSmokeLastPhase = "none"
    for (const phase of COMPUTER_SMOKE_PHASES) previous = parseComputerSmokePhase(receipt(phase), previous)
    expect(previous).toBe("report")
    expect(parseComputerSmokePhase(receipt("cleanup"), "properties")).toBe("cleanup")
    expect(() => parseComputerSmokePhase(receipt("report"), "none")).toThrow()
    expect(() => parseComputerSmokePhase(receipt("properties"), "properties")).toThrow()
    expect(() => parseComputerSmokePhase(receipt("boot"), "ready")).toThrow()
  })
  test("phase records reject payloads, unknown phases and unbounded output", () => {
    for (const value of [
      { protocol: 2, phase: "boot" },
      { protocol: 1, phase: "private-window-title" },
      { protocol: 1, phase: "boot", cookie: "private" },
      { phase: "boot" },
    ])
      expect(() => parseComputerSmokePhase(COMPUTER_SMOKE_PHASE_MARK + JSON.stringify(value))).toThrow()
    expect(() => parseComputerSmokePhase(receipt("boot") + " ".repeat(161))).toThrow()
    expect(() => parseComputerSmokePhase(COMPUTER_SMOKE_PHASE_MARK + "{")).toThrow()
  })
  test("controller receipts identify only ordered fixed owned-fixture waits", () => {
    const receipt = (step: string) => COMPUTER_SMOKE_CONTROLLER_MARK + JSON.stringify({ protocol: 1, step })
    let previous: ComputerSmokeControllerStep | undefined
    for (const step of COMPUTER_SMOKE_CONTROLLER_STEPS) previous = parseComputerSmokeController(receipt(step), previous)
    expect(previous).toBe("native-close")
    expect(parseComputerSmokeController(receipt("stop-close"), "stop-acquire")).toBe("stop-close")
    for (const step of ["stop-check", "PRIVATE", "native-close"])
      expect(() => parseComputerSmokeController(receipt(step))).toThrow()
    expect(() => parseComputerSmokeController(receipt("stop-check"), "stop-check")).toThrow()
    expect(() => parseComputerSmokeController(receipt("stop-acquire"), "stop-close")).toThrow()
    for (const value of [
      { protocol: 2, step: "underlay" },
      { protocol: 1, step: "underlay", private: "PRIVATE" },
    ])
      expect(() => parseComputerSmokeController(COMPUTER_SMOKE_CONTROLLER_MARK + JSON.stringify(value))).toThrow()
    expect(() => parseComputerSmokeController(receipt("underlay") + " ".repeat(161))).toThrow()
  })
  test("runtime stderr is classified into fixed hints without returning any raw field", () => {
    for (const [text, hint] of [
      ["Authorization required, but no authorization protocol specified\n/private/xauthority-cookie", "display_auth"],
      ["Missing X server or $DISPLAY: private-display-value", "display_unavailable"],
      ["The platform failed to initialize. Exiting.", "display_unavailable"],
      ["No usable sandbox! private-runtime-path", "sandbox_unavailable"],
      ["Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/private/fixture/main.mjs'", "loader_module_not_found"],
      ["ordinary unrelated runtime message /private/path", "none"],
    ])
      expect(computerSmokeRuntimeHint(text!)).toBe(hint)
    expect(
      computerSmokeRuntimeHint("Authorization required, but no authorization protocol specified" + " ".repeat(8193)),
    ).toBe("none")
  })
  test("failure receipts admit only fixed causes, last phases and hints", () => {
    const value = { protocol: 1, cause: "deadline_exceeded", phase: "none", hint: "display_auth" }
    expect(parseComputerSmokeFailure(COMPUTER_SMOKE_FAILURE_MARK + JSON.stringify(value))).toEqual(value)
    for (const patch of [
      { cause: "private error text" },
      { phase: "private-window" },
      { hint: "private-cookie" },
      { details: "private text" },
      { protocol: 2 },
    ])
      expect(() =>
        parseComputerSmokeFailure(COMPUTER_SMOKE_FAILURE_MARK + JSON.stringify({ ...value, ...patch })),
      ).toThrow()
  })
  test("progress and runtime hints never substitute for the actual assertion report", () => {
    const phases = COMPUTER_SMOKE_PHASES.map(receipt).join("\n")
    expect(() => parseComputerSmokeReport(phases, { electron: "42.11.4", platform: "linux", exitCode: 0 })).toThrow(
      "exactly one",
    )
    expect(
      parseComputerSmokeReport(phases + "\n" + COMPUTER_SMOKE_MARK + JSON.stringify(report()), {
        electron: "42.11.4",
        platform: "darwin",
        exitCode: 0,
      }),
    ).toEqual(report())
  })
})

describe("generic Electron ESM loader catch boundary", () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [{ code: "ERR_MODULE_NOT_FOUND", message: "/private/module-path" }, "loader_module_not_found"],
    [{ code: "ERR_REQUIRE_ESM", message: "/private/module-path" }, "loader_require_esm"],
    [{ code: "ERR_REQUIRE_ASYNC_MODULE", message: "/private/module-path" }, "loader_require_async"],
    [{ code: "ERR_UNKNOWN_FILE_EXTENSION", message: "/private/extension" }, "loader_extension"],
    [new ReferenceError("Bun is not defined"), "loader_bun_undefined"],
    [new ReferenceError("require is not defined in ES module scope"), "loader_require_undefined"],
    [new ReferenceError("__dirname is not defined in ES module scope"), "loader_dirname_undefined"],
    [new ReferenceError("__filename is not defined in ES module scope"), "loader_filename_undefined"],
    [
      new SyntaxError("The requested module '/private/module' does not provide an export named 'private'"),
      "loader_named_export",
    ],
    [new Error("The screen module cannot be used before the app ready event"), "loader_app_not_ready"],
    [new ReferenceError("a private identifier is absent"), "loader_reference_error"],
    [new TypeError("private application text"), "loader_type_error"],
    [new SyntaxError("private application text"), "loader_syntax_error"],
    [{ code: "private-code", name: "private-name", message: "private application text" }, "loader_failed"],
  ]
  test("actual loader error codes and names project to closed hints without returning their text", () => {
    for (const [value, hint] of cases) expect(computerSmokeLoaderHint(value)).toBe(hint)
    expect(
      computerSmokeLoaderHint({
        get code() {
          throw new Error("private getter")
        },
      }),
    ).toBe("loader_failed")
    expect(computerSmokeLoaderHint(null)).toBe("loader_failed")
    expect(computerSmokeRuntimeHint("Error [ERR_REQUIRE_ASYNC_MODULE]: private source path")).toBe(
      "loader_require_async",
    )
  })
  test("the generated CJS catch boundary parses and targets only its fixed sibling bundle", () => {
    const source = computerSmokeBootstrapSource()
    expect(() => new Script(source)).not.toThrow()
    expect(source).toContain(COMPUTER_SMOKE_LOADER_STARTED)
    expect(source).toContain('path.join(__dirname, "computer-overlay-smoke-electron.mjs")')
    expect(source).not.toMatch(/process\.argv|process\.env|console\.|error\.stack/)
    expect(source.indexOf('app.setPath("sessionData"')).toBeLessThan(source.indexOf("import(mainURL)"))
  })
  test("the child CJS classifier matches the parent's pure classification without executing Electron or imports", () => {
    const source = computerSmokeBootstrapSource()
    const classifier = source.slice(source.indexOf("const codes ="), source.indexOf("function failed("))
    const script = new Script(classifier + "\nhint(error)")
    for (const [error, hint] of cases) expect(script.runInNewContext({ error }, { timeout: 100 })).toBe(hint)
  })
})

describe("closed loader module categories", () => {
  const mainURL = "file:///isolated/smoke/computer-overlay-smoke-electron.mjs"
  const cases: readonly (readonly [unknown, string])[] = [
    [{ message: "Cannot find package 'electron' imported from /private/source" }, "electron"],
    [{ message: 'Cannot find module "jsonc-parser"', url: mainURL }, "jsonc-parser"],
    [{ moduleName: "electron" }, "electron"],
    [{ moduleName: "electron/main" }, "other"],
    [{ moduleName: "jsonc-parser/unknown" }, "other"],
    [{ moduleName: "node:fs/promises" }, "node_builtin"],
    [{ message: "Cannot find module 'fs/promises'" }, "node_builtin"],
    [{ moduleName: "@vectordevai/schema/computer" }, "workspace"],
    [{ url: mainURL }, "relative_main"],
    [{ moduleName: "./computer-overlay-smoke-electron.mjs" }, "relative_main"],
    [{ message: "Cannot find module './impl/parser'" }, "relative_other"],
    [{ moduleName: "../private/dependency" }, "relative_other"],
    [{ moduleName: "/private/dependency" }, "absolute"],
    [{ moduleName: String.raw`C:\private\dependency` }, "absolute"],
    [{ url: "file:///different/smoke/computer-overlay-smoke-electron.mjs" }, "absolute"],
    [{ path: "/private/package.json" }, "absolute"],
    [{ moduleName: "unlisted-package", url: mainURL }, "other"],
    [{ message: "private arbitrary text" }, "other"],
    [
      {
        get moduleName() {
          throw new Error("private getter")
        },
      },
      "other",
    ],
    [null, "other"],
  ]
  test("returns exact allowed package ids or path classes without returning requested text", () => {
    for (const [error, category] of cases) expect(computerSmokeLoaderModule(error, mainURL)).toBe(category)
    expect(
      computerSmokeLoaderModule(
        {
          get message() {
            throw new Error("private getter")
          },
        },
        mainURL,
      ),
    ).toBe("other")
  })
  test("generated CJS categorization matches the pure classifier without executing Electron or imports", () => {
    const source = computerSmokeBootstrapSource()
    const classifier = source.slice(source.indexOf("const codes ="), source.indexOf("function failed("))
    expect(classifier).not.toContain("pathToFileURL")
    const script = new Script(classifier + "\nmoduleKind(error, expectedMain)")
    for (const [error, category] of cases)
      expect(script.runInNewContext({ error, expectedMain: mainURL }, { timeout: 100 })).toBe(category)
  })
  test("failure receipts preserve only the closed module category and reject arbitrary fields", () => {
    const value = {
      protocol: 1,
      cause: "runtime_failed",
      phase: "none",
      hint: "loader_module_not_found",
      module: "relative_other",
    }
    expect(parseComputerSmokeFailure(COMPUTER_SMOKE_FAILURE_MARK + JSON.stringify(value))).toEqual(value)
    for (const patch of [
      { module: "/private/path" },
      { module: "private-package" },
      { moduleName: "private-package" },
      { path: "/private/path" },
      { url: "file:///private/path" },
    ])
      expect(() =>
        parseComputerSmokeFailure(COMPUTER_SMOKE_FAILURE_MARK + JSON.stringify({ ...value, ...patch })),
      ).toThrow()
  })
})

describe("closed fatal Electron exception diagnostics", () => {
  const bundle = "file:///PRIVATE/fixture/computer-overlay-smoke-electron.mjs"
  const receipt = (value: unknown) => COMPUTER_SMOKE_EXCEPTION_MARK + JSON.stringify(value)
  test("classifies standard errors and only exact owned bundle locations without observed text", () => {
    const error = Object.assign(new TypeError("PRIVATE user text"), {
      code: "EPIPE",
      stack: `TypeError: PRIVATE user text\n    at PRIVATE_FN (file:///PRIVATE/other.mjs:11:8)\n    at Object.close27 (${bundle}:123:45)\n    at lost (${bundle}:222:1)`,
    })
    const value = computerSmokeException("uncaughtException", error, bundle)
    expect(value).toEqual({
      protocol: 1,
      origin: "uncaughtException",
      name: "TypeError",
      code: "EPIPE",
      at: { fn: "close", line: 123, column: 45 },
    })
    expect(parseComputerSmokeException(receipt(value))).toEqual(value)
    expect(JSON.stringify(value)).not.toMatch(/PRIVATE|user text|file:/)
    expect(
      computerSmokeException(
        "unhandledRejection",
        { name: "PRIVATE", code: "PRIVATE", stack: `PRIVATE\n at PRIVATE_FN (${bundle}:3:4)` },
        bundle,
      ),
    ).toEqual({
      protocol: 1,
      origin: "unhandledRejection",
      name: "other",
      code: "none",
      at: { fn: "other", line: 3, column: 4 },
    })
    expect(computerSmokeException("unhandledRejection", { stack: `PRIVATE\n at ${bundle}:3:4` }, bundle).at).toEqual({
      fn: "anonymous",
      line: 3,
      column: 4,
    })
  })
  test("never invokes custom error getters, formatting or string coercion", () => {
    let reads = 0
    const hostile = Object.defineProperties(
      {},
      Object.fromEntries(
        ["name", "code", "stack", "message", "toString"].map((key) => [
          key,
          {
            get() {
              reads++
              throw new Error("PRIVATE")
            },
          },
        ]),
      ),
    )
    expect(computerSmokeException("uncaughtException", hostile, bundle)).toEqual({
      protocol: 1,
      origin: "uncaughtException",
      name: "other",
      code: "none",
    })
    expect(reads).toBe(0)
    const lazy = Object.defineProperty(new Error(), "message", {
      get() {
        reads++
        throw new Error("PRIVATE")
      },
    })
    expect(computerSmokeException("uncaughtException", lazy, bundle).at).toBeUndefined()
    expect(reads).toBe(0)
    const stopped = computerSmokeException(
      "uncaughtException",
      {
        name: "ComputerError",
        code: "stopped",
        stack: `ComputerError: PRIVATE\n at requireRun (${bundle}:1000:2)\n at Timeout._onTimeout (${bundle}:1200:4)`,
      },
      bundle,
    )
    expect(stopped).toEqual({
      protocol: 1,
      origin: "uncaughtException",
      name: "other",
      code: "stopped",
      at: { fn: "requireRun", line: 1000, column: 2 },
    })
    expect(parseComputerSmokeException(receipt(stopped))).toEqual(stopped)
    for (const reason of [
      undefined,
      null,
      "PRIVATE",
      123,
      Symbol("PRIVATE"),
      {
        toString() {
          throw new Error("PRIVATE")
        },
      },
      new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw new Error("PRIVATE")
          },
        },
      ),
    ])
      expect(() => computerSmokeException("unhandledRejection", reason, bundle)).not.toThrow()
    const inherited = Object.create(
      Object.defineProperty({}, "name", {
        get() {
          reads++
          return "Error"
        },
      }),
    )
    expect(computerSmokeException("uncaughtException", inherited, bundle).name).toBe("other")
    expect(reads).toBe(0)
  })
  test("foreign, truncated and out-of-bound stack frames cannot become an owned location", () => {
    for (const stack of [
      `PRIVATE ${bundle}:1:2`,
      `Error\n at close (${bundle}.PRIVATE:1:2)`,
      `Error\n at close (${bundle}?PRIVATE:1:2)`,
      `Error\n at close (${bundle}:0:1)`,
      `Error\n at close (${bundle}:1:10000001)`,
      "PRIVATE".repeat(1400) + `\n at close (${bundle}:1:2)`,
      "Error\n" + "    at PRIVATE (file:///PRIVATE/other.mjs:1:2)\n".repeat(32) + ` at close (${bundle}:1:2)`,
    ])
      expect(computerSmokeException("uncaughtException", { stack }, bundle).at).toBeUndefined()
    expect(
      computerSmokeException(
        "uncaughtException",
        { stack: `Error\n at close (${bundle}:1:2)` },
        "https://PRIVATE/computer-overlay-smoke-electron.mjs",
      ).at,
    ).toBeUndefined()
  })
  test("strict receipts reject private fields, unknown categories and invalid locations", () => {
    const fixed: ComputerSmokeException = {
      protocol: 1,
      origin: "uncaughtException",
      name: "Error",
      code: "none",
      at: { fn: "close", line: 1, column: 1 },
    }
    expect(parseComputerSmokeException(receipt(fixed))).toEqual(fixed)
    for (const value of [
      { ...fixed, protocol: 2 },
      { ...fixed, origin: "PRIVATE" },
      { ...fixed, name: "PRIVATE" },
      { ...fixed, code: "PRIVATE" },
      { ...fixed, message: "PRIVATE" },
      { ...fixed, stack: "PRIVATE" },
      { ...fixed, at: null },
      { ...fixed, at: { ...fixed.at, fn: "PRIVATE" } },
      { ...fixed, at: { ...fixed.at, line: 0 } },
      { ...fixed, at: { ...fixed.at, column: 1.5 } },
      { ...fixed, at: { ...fixed.at, line: 10000001 } },
      { ...fixed, at: { ...fixed.at, path: "PRIVATE" } },
    ])
      expect(() => parseComputerSmokeException(receipt(value))).toThrow()
    expect(() => parseComputerSmokeException(receipt(fixed) + " ".repeat(513))).toThrow()
    expect(() => parseComputerSmokeException(COMPUTER_SMOKE_EXCEPTION_MARK + "{")).toThrow()
  })
  test("actual EventEmitter listener count suppresses Electron's default dialog and reports only first failure", () => {
    const events = new EventEmitter()
    let dialogs = 0
    const failures: ComputerSmokeException[] = []
    // Exact condition from Electron42.11.4 browser/init.ts's existing first listener.
    events.on("uncaughtException", () => {
      if (events.listenerCount("uncaughtException") > 1) return
      dialogs++
    })
    installComputerSmokeExceptionHooks(events, bundle, (value) => failures.push(value))
    events.emit("uncaughtException", Object.assign(new Error("PRIVATE"), { code: "ERR_STREAM_DESTROYED" }))
    events.emit("unhandledRejection", new RangeError("PRIVATE"))
    events.emit("uncaughtException", new Error("PRIVATE"))
    expect(dialogs).toBe(0)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ origin: "uncaughtException", name: "Error", code: "ERR_STREAM_DESTROYED" })
    expect(events.listenerCount("uncaughtException")).toBe(2)
    expect(events.listenerCount("unhandledRejection")).toBe(1)
    const rejection = new EventEmitter()
    const rejected: ComputerSmokeException[] = []
    installComputerSmokeExceptionHooks(rejection, bundle, (value) => rejected.push(value))
    rejection.emit("unhandledRejection", new RangeError("PRIVATE"))
    rejection.emit("uncaughtException", new Error("PRIVATE"))
    expect(rejected).toHaveLength(1)
    expect(rejected[0]).toMatchObject({ origin: "unhandledRejection", name: "RangeError", code: "none" })
    expect(JSON.stringify([...failures, ...rejected])).not.toContain("PRIVATE")
  })
})
