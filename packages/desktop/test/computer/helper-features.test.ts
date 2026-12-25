import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Computer } from "@vectordevai/schema/computer"
import { NativeHelperBackend } from "../../src/main/computer-backend"
import { FOREGROUND_FEATURES } from "../../src/main/computer-session"
import { HELPER_FEATURES } from "./helper-features"
import { createFakeHelper, manualClock } from "./fake-helper"

const NATIVE = path.join(import.meta.dir, "../../native/computer-helper")
// The variable that main merges, and the file whose `features()` it calls. A new provider must be added here.
const PROVIDERS = {
  macos: {
    capture: "Capture.swift",
    accessibility: "Accessibility.swift",
    inputs: "Input.swift",
    apps: "Apps.swift",
    clipboard: "Clipboard.swift",
    tap: "EventTap.swift",
  },
  windows: {
    windows: "windows_apps.cpp",
    programs: "windows_program.cpp",
    captures: "capture.cpp",
    inputs: "input.cpp",
    accessibility: "accessibility.cpp",
    detector: "user_input.cpp",
  },
} as const satisfies Record<string, Record<string, string>>
const literals = new Set<string>(Computer.HelperFeature.literals)

function read(platform: "macos" | "windows", file: string) {
  return readFileSync(path.join(NATIVE, platform === "macos" ? "macos/Sources" : "windows/src", file), "utf8")
}

/** The features one real helper's sources put in `hello`, leaving out any that they write as a plain `false`. */
function declared(platform: "macos" | "windows") {
  const block =
    platform === "macos"
      ? read(platform, "main.swift").match(/\n {12}features: \{([\s\S]*?)\n {12}\},/)?.[1]
      : read(platform, "core.cpp").match(/options\.features\s*=[^{]*\{([\s\S]*?)return features;/)?.[1]
  if (!block) throw new Error(`The ${platform} helper's merged feature list was not found.`)
  const files: Record<string, string> = PROVIDERS[platform]
  return [...block.matchAll(/(\w+)(?:\.|->)features\(\)/g)].flatMap((match) => {
    const file = files[match[1]!]
    if (!file) throw new Error(`Add the ${platform} feature provider ${match[1]} to this test.`)
    const source = read(platform, file)
    const body = source.match(
      platform === "macos"
        ? /func features\(\) -> \[String: Bool\] \{([\s\S]*?)(?:\n {4}\}|\}\n)/
        : /JsonObject\s+(?:\w+::)?features\(\)\s*const\s*\{([\s\S]*?)return (?:value|result);/,
    )?.[1]
    if (!body) throw new Error(`${file} has no readable feature list.`)
    return [...body.matchAll(/"([A-Za-z.]+)"(?:: (false)\b|,\s*JsonValue::CreateBooleanValue\((false)\))?/g)]
      .filter((feature) => literals.has(feature[1]!) && !feature[2] && !feature[3])
      .map((feature) => feature[1]!)
  })
}

describe("each real helper declares what desktop main needs", () => {
  for (const platform of ["macos", "windows"] as const) {
    test(`${platform}: the shared test list is the real helper's own`, () => {
      expect([...new Set(declared(platform))].toSorted()).toEqual([...HELPER_FEATURES[platform]].toSorted())
    })

    test(`${platform}: every feature that foreground control needs is declared`, () => {
      const real = declared(platform)
      expect(FOREGROUND_FEATURES[platform]).toContain("userInput.detect")
      for (const feature of FOREGROUND_FEATURES[platform]) expect(real).toContain(feature)
    })

    test(`${platform}: the fake helper declares exactly the real list`, () => {
      const fake = createFakeHelper({ platform }, { clock: manualClock(0), write() {}, exit() {} })
      const on = Object.entries(fake.features).flatMap(([feature, value]) => (value ? [feature] : []))
      expect(on.toSorted()).toEqual([...HELPER_FEATURES[platform]].toSorted())
    })

    test(`${platform}: the real list allows seeing, opening apps, pointing and typing`, async () => {
      const real = new Set(declared(platform))
      const hello: Computer.HelperHello = {
        protocol: { min: Computer.PROTOCOL, max: Computer.PROTOCOL },
        helper: { version: "test", platform, arch: "arm64", os: "virtual" },
        features: Object.fromEntries(Computer.HelperFeature.literals.map((feature) => [feature, real.has(feature)])),
        permissions: { screen: "granted", accessibility: "granted" },
        limits: { maxFrameBytes: Computer.LIMITS.helperFrameBytes },
        responsible: true,
      }
      const backend = new NativeHelperBackend(
        { request: async <T>() => hello as T, onEvent: () => () => {}, close: async () => {} },
        platform === "macos" ? "local-macos" : "local-windows",
      )
      await backend.hello()
      const actions = backend.capabilities().actions
      for (const action of ["screenshot", "open_app", "focus_window", "click", "scroll", "type", "key", "read_ui"] as const)
        expect(actions).toContain(action)
    })
  }
})
