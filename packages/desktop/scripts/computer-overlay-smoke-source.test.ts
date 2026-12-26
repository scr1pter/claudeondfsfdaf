import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  COMPUTER_OVERLAY_ENTRYPOINTS,
  computerOverlayModuleReferences,
  computerOverlaySourceDigest,
  computerOverlaySourceGraph,
  verifyComputerOverlayBundleGraph,
} from "./computer-overlay-smoke-source"
const temporary: string[] = []
afterEach(async () => {
  for (const root of temporary.splice(0)) await rm(root, { recursive: true, force: true })
})
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "vector-overlay-source-test-"))
  temporary.push(root)
  const desktop = path.join(root, "packages/desktop")
  for (const file of [
    "package.json",
    "bun.lock",
    "packages/desktop/package.json",
    "packages/desktop/tsconfig.json",
    ...COMPUTER_OVERLAY_ENTRYPOINTS.map((entry) => `packages/desktop/${entry.input}`),
    "packages/desktop/src/main/dependency.ts",
  ]) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await writeFile(
      path.join(root, file),
      file === "package.json"
        ? JSON.stringify({ packageManager: "bun@1.3.14" })
        : file.endsWith(".json")
          ? "{}"
          : file.endsWith("computer-overlay-smoke-electron.ts")
            ? 'import "../src/main/dependency"\n'
            : "export const fixture = 1\n",
    )
  }
  return {
    root,
    desktop,
    entry: path.join(desktop, COMPUTER_OVERLAY_ENTRYPOINTS[0].input),
    dependency: path.join(desktop, "src/main/dependency.ts"),
  }
}
describe("independent overlay source admission", () => {
  test("a local assertion named require never invents a dependency from a string expression", () => {
    const references = computerOverlayModuleReferences(
      "/fixture/entry.ts",
      `
      import { value } from "./real-dependency"
      function require(value: unknown): asserts value { if (!value) throw new Error("assertion") }
      const result = { lease: 1 }
      require("lease" in result)
      require(value)
    `,
    )
    expect(references).toEqual(["./real-dependency"])
  })
  test("lexical require shadows apply only inside their actual scope", () => {
    const references = computerOverlayModuleReferences(
      "/fixture/entry.ts",
      `
      const outside = require("./outer-dependency")
      function check(result: object) {
        function require(value: unknown): asserts value { if (!value) throw new Error("assertion") }
        require("lease" in result)
      }
      const again = require.resolve("./resolved-dependency")
    `,
    )
    expect(references).toEqual(["./outer-dependency", "./resolved-dependency"])
  })
  test("real Node module loaders require one literal import and cannot hide runtime-selected modules", () => {
    const references = computerOverlayModuleReferences(
      "/fixture/entry.ts",
      `
      import { createRequire } from "node:module"
      const load = createRequire(import.meta.url)
      const loaded = load("./actual-dependency")
      export * from "./exported-dependency"
      type Shape = import("./type-dependency").Shape
    `,
    )
    expect(references).toEqual(["node:module", "./actual-dependency", "./exported-dependency", "./type-dependency"])
    for (const source of [
      'const name = "./dependency"; require(name)',
      'const result = {}; require("lease" in result)',
      'const name = "./dependency"; require.resolve(name)',
      'const name = "./dependency"; module.require(name)',
      'import { createRequire } from "node:module"; const load = createRequire(import.meta.url); load(name)',
      'const name = "./dependency"; import(name)',
    ])
      expect(() => computerOverlayModuleReferences("/fixture/entry.ts", source)).toThrow("unbounded runtime import")
  })

  test("only the native Windows bootstrap enables renderer accessibility before Electron starts", async () => {
    const desktop = fileURLToPath(new URL("../", import.meta.url))
    const driver = await readFile(path.join(desktop, "native/computer-helper/windows/src/overlay_driver.cpp"), "utf8")
    const launch = driver.match(/^int launch_electron\([^]*?^\}/m)?.[0]
    expect(launch).toBeString()
    const command = launch!.match(/std::wstring command = ([^\n]+);/)?.[1]
    expect(command).toBeString()
    expect(command!.match(/--force-renderer-accessibility/g)).toHaveLength(1)
    expect(command!.indexOf("--force-renderer-accessibility")).toBeLessThan(command!.indexOf("files.main.path"))
    expect(launch!.indexOf("std::wstring command")).toBeLessThan(launch!.indexOf("CreateProcessAsUserW("))
    expect(launch!.indexOf("std::wstring command")).toBeLessThan(launch!.indexOf("CreateProcessW("))
    expect(launch).toContain("const auto preserved = command")
    expect(launch).toContain("command = preserved; launched = CreateProcessAsUserW(")
    expect(driver.replace(launch!, "")).not.toContain("--force-renderer-accessibility")
    expect(driver).toContain("if (options.mode == OverlayDriverMode::launch_electron)")
    const smoke = await readFile(path.join(desktop, "scripts/computer-overlay-smoke.ts"), "utf8")
    expect(smoke).toContain('const bootstrapStage = process.platform === "win32" ? stage : undefined')
    expect(smoke).toContain('? ["--launch-electron", "--nonce", nonce]')
    for (const file of [
      "scripts/computer-overlay-smoke.ts",
      "scripts/computer-overlay-smoke-electron.ts",
      "native/computer-helper/macos/TestOverlayDriver/main.swift",
      "src/main/index.ts",
      "test/computer/fake-helper.ts",
    ])
      expect(await readFile(path.join(desktop, file), "utf8"), file).not.toContain("--force-renderer-accessibility")
    expect(await readFile(path.join(desktop, "scripts/computer-overlay-smoke-electron.ts"), "utf8")).toContain(
      "app.setAccessibilitySupportEnabled(true)",
    )
  })
  test("the optional UIA observer keeps an immutable first-timeout phase across late native work", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const header = await readFile(path.join(native, "uia_native.h"), "utf8")
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
    expect(header).toContain("system(std::shared_ptr<WindowsUiaDiagnostic> diagnostic = {},")
    expect(header).toContain("WindowsUiaDeadline root_deadline = WindowsUiaDeadline::max()")
    expect(header).toContain("std::atomic<WindowsUiaPhase> phase{WindowsUiaPhase::none}")
    expect(header).toContain("std::atomic<WindowsUiaPhase>::is_always_lock_free")
    expect(header.match(/friend class NativeUia;/g)).toHaveLength(1)
    expect(header.match(/enum class WindowsUiaPhase/g)).toHaveLength(1)
    expect(implementation).toContain("std::shared_ptr<WindowsUiaDiagnostic> diagnostic;")
    expect(implementation).toContain("actor->diagnostic = std::move(diagnostic)")
    expect(implementation).toContain(
      "[self = shared_from_this(), promise, ticket, outer_deadline, body = std::move(body)]",
    )
    expect(implementation).toContain("state->phase.store(phase, std::memory_order_relaxed)")
    expect(implementation).not.toMatch(/WindowsUiaDiagnostic\s*[*&]/)
    expect(driver).toContain("std::make_shared<WindowsUiaDiagnostic>()")
    expect(driver).toContain("WindowsUiaBackend::system(uia_diagnostic, life->deadline)")
    expect(header).toContain("std::atomic<uint64_t> timeout_observation{0}")
    expect(header).toContain("std::atomic<uint64_t>::is_always_lock_free")
    expect(header).toContain("uint64_t{1} + static_cast<uint64_t>(phase.load(std::memory_order_relaxed))")
    expect(header).toContain("timeout_observation.compare_exchange_strong(empty, observed, std::memory_order_relaxed)")
    expect(header).toContain("if (available) return phase.load(std::memory_order_relaxed)")
    expect(header).toContain("if (!observed || observed > windows_uia_phases.size()) return WindowsUiaPhase::none")
    expect(header).toContain("return static_cast<WindowsUiaPhase>(observed - 1)")
    expect(driver).toContain("diagnostic->failure_phase(available)")
    // HF-7 (1): the side and the root status sampled before retirement ride in that same single snapshot.
    const snapshot = header.slice(
      header.indexOf("void note_timeout(WindowsUiaExpiry expiry) noexcept"),
      header.indexOf("void note_root_element_status("),
    )
    expect(snapshot).toContain("root_element_status.load(std::memory_order_relaxed)")
    expect(snapshot).toContain("uint64_t{static_cast<uint8_t>(expiry)} << 16")
    expect(snapshot.match(/compare_exchange_strong/g)).toHaveLength(1)
    expect(header).toContain(
      "if (status) root_element_status.compare_exchange_strong(empty, status, std::memory_order_relaxed)",
    )
    expect(header).toContain("if (available) return WindowsUiaExpiry::none;")
    expect(header).toContain("const auto status = available ? root_element_status.load(std::memory_order_relaxed)")
    const root = implementation.slice(
      implementation.indexOf("note(WindowsUiaPhase::root_element); current_call();"),
      implementation.indexOf("note(WindowsUiaPhase::root_handle);"),
    )
    expect(root).toContain(
      "FAILED(status)) {\n      if (actor_->diagnostic) actor_->diagnostic->note_root_element_status(static_cast<int32_t>(status));\n      unavailable();",
    )
    expect(root.match(/ElementFromHandleBuildCache\(/g)).toHaveLength(1)
    expect(root.match(/current_call\(\)/g)).toHaveLength(1)
    expect(implementation.match(/note_root_element_status\(/g)).toHaveLength(1)
    expect(implementation).toContain(
      "note_uia(active_ticket->actor->diagnostic, WindowsUiaPhase::actor_expired, WindowsUiaExpiry::worker_current)",
    )
    expect(implementation).toContain(
      "WindowsComObservation::expired: note(WindowsUiaPhase::actor_com_expired, WindowsUiaExpiry::worker_budget)",
    )
    const timeout = implementation.slice(
      implementation.indexOf("if (result.wait_until(deadline)"),
      implementation.indexOf("return result.get();"),
    )
    expect(
      timeout.indexOf("note(WindowsUiaPhase::actor_expired, WindowsUiaExpiry::caller_wait)"),
    ).toBeGreaterThanOrEqual(0)
    expect(timeout.indexOf("note(WindowsUiaPhase::actor_expired, WindowsUiaExpiry::caller_wait)")).toBeLessThan(
      timeout.indexOf("ticket->cancelled.store(true)"),
    )
    const note = implementation.slice(
      implementation.indexOf("void note_uia("),
      implementation.indexOf("struct UiaActor"),
    )
    expect(note).toContain("phase == WindowsUiaPhase::actor_expired || phase == WindowsUiaPhase::actor_com_expired")
    expect(note.match(/note_timeout\(/g)).toHaveLength(1)
    expect(note.indexOf("state->note_timeout(expiry)")).toBeGreaterThanOrEqual(0)
    expect(note.indexOf("state->note_timeout(expiry)")).toBeLessThan(note.indexOf("state->phase.store(phase,"))
    expect(timeout).toContain("ticket->cancelled.store(true); actor_->revoked.store(true)")
    expect(timeout).toContain("actor_->quarantined = true")
    expect(timeout).toContain("(void)CoCancelCall(thread, 0); unavailable();")
    expect(implementation).toContain("ticket->deadline = now_ms() + 50")
    // One sampler for every lookup of a Stop observation, called by the two owners before anything closes the actor.
    const sample = driver.slice(driver.indexOf("void sample_stop("), driver.indexOf("uint64_t refresh_stop("))
    expect(sample.match(/uia\.available\(\)/g)).toHaveLength(1)
    expect(sample).toContain("if (!uia.available || !diagnostic->call) return;")
    expect(sample).toContain("diagnostic->failure_phase(available)")
    expect(sample).not.toContain("diagnostic->phase.load")
    expect(sample).toContain(
      "available ? OverlayDriverStage::stop_root_refused : OverlayDriverStage::stop_root_retired",
    )
    expect(sample).toContain("available ? OverlayDriverStage::stop_hit_refused : OverlayDriverStage::stop_hit_retired")
    expect(sample).toContain(
      "failure = OverlayDriverUiaFailure{lookup, call, available, diagnostic->failure_expiry(available), diagnostic->failure_status(available)};",
    )
    expect(sample).toContain("noexcept")
    // Only these two lines carry which first attempt failed, and how the wait before it ended, into the report.
    expect(sample.replace(/\s+/g, " ")).toContain(
      "diagnostic->failure_status(available)}; if (lookup == OverlayDriverLookup::first) { " +
        "failure->root_attempt = static_cast<OverlayDriverUiaRootAttempt>(diagnostic->root_attempt); " +
        "failure->root_exited = diagnostic->root_exited; }",
    )
    // A pass names its attempt only when it had to repeat the observation, and the smoke passes that on.
    expect(driver.replace(/\s+/g, " ")).toContain(
      'require(confirmed_up, L"cleanup_failed"); OverlayDriverResult passed{true, false, {}}; ' +
        "if (uia_diagnostic->root_attempt) passed.root_attempt = static_cast<OverlayDriverUiaRootAttempt>(uia_diagnostic->root_attempt); return passed;",
    )
    expect(driver.match(/root_(attempt|exited)\s*=/g)).toHaveLength(3)
    expect(
      await readFile(fileURLToPath(new URL("./computer-overlay-smoke-native.ts", import.meta.url)), "utf8"),
    ).toContain("...computerSmokeDriverFailure(result), ...computerSmokeDriverRetry(result) }")
    expect(driver).toContain(
      "catch (...) { sample_stop(uia, uia_diagnostic, OverlayDriverLookup::first, stage, uia_failure); throw; }",
    )
    expect(driver).toContain(
      "catch (...) { sample_stop(uia, diagnostic, OverlayDriverLookup::refresh, stage, failure); throw; }",
    )
    expect(driver.match(/sample_stop\(/g)).toHaveLength(3)
    expect(driver).toContain("overlay_driver_caught(options.mode, stage, std::current_exception(), uia_failure)")
    // expired is pinned above with its worker_budget side.
    for (const phase of ["uninitialized", "cancellation_unavailable", "timer_unavailable"])
      expect(implementation).toContain(`WindowsComObservation::${phase}: note(WindowsUiaPhase::actor_com_${phase})`)
    expect(implementation).toContain("if (!actor_->diagnostic) return;")
    expect(
      implementation.match(/if \(!budget\.current\(\)\) \{ self->note_budget_failure\(budget\); unavailable\(\); \}/g),
    ).toHaveLength(2)
    // A refusal before the deadline is sampled with no expiry side, before the caller can see it, so a caller that
    // wakes too late cannot turn that answer into an expiry. Work without a diagnostic reads no clock here.
    const refused = implementation.slice(
      implementation.indexOf("self->note(WindowsUiaPhase::actor_complete);"),
      implementation.indexOf("if (actor_->diagnostic) actor_->diagnostic->ticket_queued.store(true"),
    )
    expect(refused).toContain(
      "if (self->actor_->diagnostic && now_ms() < ticket->deadline) self->actor_->diagnostic->note_timeout(WindowsUiaExpiry::none);",
    )
    expect(refused.indexOf("note_timeout(WindowsUiaExpiry::none)")).toBeLessThan(
      refused.indexOf("promise->set_exception("),
    )
    expect(implementation.match(/note_timeout\(/g)).toHaveLength(2)
  })
  test("the first root retry covers exactly the phases that its running lookup can report", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    const phases = (start: string, end: string) => {
      const from = implementation.indexOf(start)
      const to = implementation.indexOf(end, from)
      expect(from, start).toBeGreaterThanOrEqual(0)
      expect(to, end).toBeGreaterThan(from)
      return [...implementation.slice(from, to).matchAll(/WindowsUiaPhase::(\w+)/g)].map((match) => match[1])
    }
    // A phase that is added to the lookup fails here until first_root_running names it or this list leaves it out.
    const answered = /_(query_failed|variant_invalid|probe_invalid|probe_empty|probe_no_interface)$/
    const running = [
      "actor_current",
      "actor_current_budget",
      "actor_complete",
      ...phases("std::vector<int> runtime_id(IUIAutomationElement* element) {", " public:"),
      ...phases("UiaSecurity security(const UiaElement& value) {", "UiaName name("),
      ...phases("UiaElement root(const WindowsWindow& window) {", "UiaElement parent("),
    ].filter((phase) => phase !== "wrap_equal" && !answered.test(phase))
    expect(phases("bool first_root_running(WindowsUiaPhase phase)", "default: return false;").toSorted()).toEqual(
      [...new Set(running)].toSorted(),
    )
    // The lookups after the root read the point, step to a parent and can meet a known element. Their actor has
    // answered a root, so a start that is still queued was only slow.
    const later = [
      "actor_queued",
      "actor_budget",
      "wrap_equal",
      ...phases("UiaElement parent(const UiaElement& element) {", "bool belongs("),
      ...phases("UiaPointBackend overlay_backend() {", "UiaElement hit("),
    ]
    const named = phases(
      "bool first_lookup_running(WindowsUiaCall call, WindowsUiaPhase phase)",
      "default: return false;",
    )
    expect(named.toSorted()).toEqual([...new Set(later)].toSorted())
    expect(named.filter((phase) => running.includes(phase))).toEqual([])
    expect(implementation).toContain("if (call == WindowsUiaCall::root) return false;")
  })
  test("the Stop driver repeats a whole first observation, never a refresh, and shares one retry", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
    const between = (start: string, end: string) => {
      const from = driver.indexOf(start)
      const to = driver.indexOf(end, from)
      expect(from, start).toBeGreaterThanOrEqual(0)
      expect(to, end).toBeGreaterThan(from)
      return driver.slice(from, to)
    }
    // Every lookup of an observation goes through the one line that names it, on the actor that it was given.
    const observation = between("StopElement observe_stop(", "\nvoid sample_stop(")
    expect(observation).toContain(
      "stage = at; diagnostic->call = call; const auto result = lookup(); diagnostic->call.reset(); return result;",
    )
    const lookups = [...observation.matchAll(/look\(Stage::stop_(\w+), Call::(\w+), \[&\] \{/g)]
    expect(lookups.map((match) => match[1])).toEqual(["root", "hit", "security", "name", "belongs", "equal", "parent"])
    expect(lookups.map((match) => match[2])).toEqual(lookups.map((match) => match[1]))
    expect([...observation.matchAll(/return uia\.(\w+)\(/g)].map((match) => match[1])).toEqual([
      "root",
      "overlay_hit",
      "security",
      "name",
      "overlay_belongs",
      "equal",
      "parent",
    ])
    expect(observation.match(/uia\.\w+\(/g)).toHaveLength(7)
    // The first observation is repeated before any input exists. The refresh is made once, inside its own 50 ms.
    expect(driver.match(/observe_first_uia\(/g)).toHaveLength(1)
    const first = between("observe_first_uia(uia, uia_diagnostic, life->deadline, [&] {", "auto observed_request")
    expect(first).toContain(
      "return files.current() && windows_owner_current(bootstrap) && window_current(*request, parent, window, life);",
    )
    expect(first).toContain("element = observe_stop(actor, diagnostic, window, *request, stage);")
    expect(driver.indexOf("observe_first_uia(")).toBeLessThan(driver.indexOf("guardian->reserve("))
    expect(driver.indexOf("observe_first_uia(")).toBeLessThan(driver.indexOf("backend.post("))
    const refresh = between("uint64_t refresh_stop(", "\n}\n")
    expect(refresh.match(/observe_stop\(/g)).toHaveLength(1)
    expect(refresh).toContain("current = observe_stop(uia, diagnostic, window, request, stage);")
    expect(driver.match(/observe_stop\(/g)).toHaveLength(3)
  })
  test("the 50 ms before the click count from a last look at the same button, as in the shipped helper", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
    const shipped = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    expect(shipped).toContain(
      "if (!backend_.belongs(element, window)) unavailable();\n  const auto sampled = now_(); const auto state = backend_.security(element);",
    )
    const refresh = driver.slice(
      driver.indexOf("uint64_t refresh_stop("),
      driver.indexOf("OverlayDriverResult click_stop("),
    )
    const steps = [
      "const auto current = observe_stop(uia, diagnostic, window, request, stage);",
      "require(uia.equal(current.root, expected.root) && uia.equal(current.element, expected.element) && current.name.text == expected.name.text);",
      "looked = GetTickCount64(); last = uia.security(current.element);",
      "const auto name = uia.name(current.element);",
      "const auto hit = uia.overlay_hit(current.root, point(request));",
      "require(name.complete == expected.name.complete && name.text == expected.name.text && uia.equal(hit, expected.hit));",
      "require(same_button(last, expected.security) && GetTickCount64() - looked < 50);",
      "return looked;",
    ]
    const places = steps.map((step) => refresh.indexOf(step))
    expect(places).not.toContain(-1)
    expect(places).toEqual(places.toSorted((left, right) => left - right))
    // The click itself still has the same limit, from that same moment.
    expect(driver.match(/\bprepared = /g)).toHaveLength(1)
    expect(driver).toContain("const auto prepared = refresh_stop(")
    expect(driver.match(/GetTickCount64\(\) - prepared (?:<|>=) 50/g)).toHaveLength(2)
    const same = driver.slice(driver.indexOf("bool same_button("), driver.indexOf("void connect_accessibility("))
    const facts = [...same.matchAll(/left\.(\w+) == right\.(\w+)/g)]
    expect(facts.map((match) => match[1])).toEqual(facts.map((match) => match[2]))
    const header = await readFile(path.join(native, "uia_native.h"), "utf8")
    const struct = header.slice(header.indexOf("struct UiaSecurity {"), header.indexOf("bool editable() const"))
    // The role is the control type in words. Whether the button has the keyboard focus, or can have it, is no fact of Stop.
    expect(
      [...struct.matchAll(/(\w+)(?: = \w+)?(?=[,;])/g)]
        .map((match) => match[1])
        .filter((name) => !["role", "focused", "keyboard_focusable"].includes(name))
        .toSorted(),
    ).toEqual(facts.map((match) => match[1]).toSorted())
  })
  test("a client of its own asks the window before the proof, and nothing of it is kept", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
    const call = "connect_accessibility(window.surface, point(*request), life->deadline - std::chrono::seconds(8));"
    expect(driver.match(/connect_accessibility\(/g)).toHaveLength(2)
    expect(driver).toContain(`\n  ${call}\n`)
    // Only the window that was just proved to be Stop's is asked, and the first observation comes after it.
    expect(driver.indexOf("stage = Stage::window_observe;")).toBeLessThan(driver.indexOf(call))
    expect(driver.indexOf(call)).toBeLessThan(driver.indexOf("observe_first_uia("))
    const body = driver.slice(driver.indexOf("void connect_accessibility("), driver.indexOf("uint64_t refresh_stop("))
    expect([...body.matchAll(/client->(\w+)\(/g)].map((match) => match[1])).toEqual([
      "ElementFromHandle",
      "ElementFromPoint",
    ])
    expect(body).not.toMatch(/Invoke|SetFocus|SetValue|SendInput|SendMessage|PostMessage/)
    expect(await readFile(path.join(native, "uia_native.cpp"), "utf8")).not.toContain("connect_accessibility")
  })
  test("only the Stop driver retries a first root, and never beside an actor that has not exited", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const users = async (name: string) =>
      (
        await Promise.all(
          (await readdir(native)).map(async (file) => ({
            file,
            text: await readFile(path.join(native, file), "utf8"),
          })),
        )
      )
        .filter((source) => source.text.includes(name))
        .map((source) => source.file)
        .toSorted()
    expect(await users("observe_first_uia")).toEqual(["overlay_driver.cpp", "uia_native.cpp", "uia_native.h"])
    expect(await users("wait_exited")).toEqual(["uia_native.cpp", "uia_native.h"])
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    // The actor's thread says so last, after it released its interfaces and left COM.
    expect(implementation).toMatch(
      /CoUninitialize\(\);\n\s*\{ std::lock_guard lock\(actor->mutex\); actor->thread = 0; actor->exited = true; actor->condition\.notify_all\(\); \}\n\s*\}\)\.detach\(\);/,
    )
    expect(implementation.match(/exited = true/g)).toHaveLength(2)
    const retry = implementation.slice(implementation.indexOf("void observe_first_uia("))
    const steps = [
      "if (backend.close) backend.close();",
      "diagnostic->root_exited = first_root_exited(backend, deadline, still_current);",
      "if (diagnostic->root_exited == true) first_root_pause(windows_uia_root_pauses[retry - 1], deadline, still_current, pause_until);",
      "if (diagnostic->root_exited == true && still_current()) {",
      "replacement = open(replacement_diagnostic, deadline);",
    ].map((step) => retry.indexOf(step))
    expect(steps[0]).toBeGreaterThanOrEqual(0)
    expect(steps).toEqual(steps.toSorted((left, right) => left - right))
    expect(retry.match(/open\(replacement_diagnostic/g)).toHaveLength(1)
    // One loop and one rule for every lookup of the observation.
    expect(retry.match(/first_lookup_expired\(backend, diagnostic\)/g)).toHaveLength(2)
    expect(implementation.match(/windows_uia_root_retries/g)).toHaveLength(1)
  })
  test("only keyboard focusability uses its documented negative default and cannot authorize focus", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    const service = await readFile(path.join(native, "accessibility.cpp"), "utf8")
    const security = implementation.slice(
      implementation.indexOf("UiaSecurity security("),
      implementation.indexOf("UiaName name("),
    )
    expect(security.match(/GetCachedPropertyValueEx\([^;]+, FALSE,/g)).toHaveLength(1)
    expect(security).toContain("GetCachedPropertyValueEx(UIA_IsKeyboardFocusablePropertyId, FALSE, &keyboard.value)")
    expect(security).toContain("FAILED(cached->GetCachedPropertyValueEx(id, TRUE, &result)) || result.vt != expected")
    expect(security).toContain("GetCachedPropertyValueEx(UIA_IsPasswordPropertyId, TRUE, &password.value)")
    for (const [property, kind] of [
      ["ProcessId", "VT_I4"],
      ["ControlType", "VT_I4"],
      ["IsEnabled", "VT_BOOL"],
      ["HasKeyboardFocus", "VT_BOOL"],
    ])
      expect(security).toContain(`property(UIA_${property}PropertyId, ${kind},`)
    expect(security).toContain("classify_uia_keyboard_focusable(keyboard_status, keyboard.value)")
    expect(security).toContain("result.keyboard_focusable = *keyboard_focusable")
    expect(security).toContain(
      "FAILED(keyboard_status) ? WindowsUiaPhase::security_keyboard_query_failed : WindowsUiaPhase::security_keyboard_variant_invalid",
    )
    expect(implementation).toContain(
      'if (action == L"AXRaise" || action == L"SetFocus") { if (!state.keyboard_focusable) return false;',
    )
    expect(service).toContain(
      'if (!setting && (*payload == L"SetFocus" || *payload == L"AXRaise") && !prepared.native.security.keyboard_focusable) failure(L"unsupported_action");',
    )
    expect(implementation).toContain("live.keyboard_focusable != old.keyboard_focusable")
    expect(implementation).toContain("value.boolVal == VARIANT_TRUE")
  })
  test("pattern flags require explicit booleans or exact unsupported-marker capability proofs", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    const reader = implementation.slice(
      implementation.indexOf("struct PatternPhases"),
      implementation.indexOf("IUIAutomationElement* native("),
    )
    expect(reader).toContain("cached->GetCachedPropertyValueEx(property, TRUE, &reported.value)")
    expect(reader).toContain("if (status != S_OK) { note(phases.query_failed); unavailable(); }")
    const boolean = reader.slice(
      reader.indexOf("if (reported.value.vt == VT_BOOL)"),
      reader.indexOf("// Availability defaults"),
    )
    expect(boolean).toContain("if (reported.value.boolVal == VARIANT_TRUE) return true;")
    expect(boolean).toContain("if (reported.value.boolVal == VARIANT_FALSE) return false;")
    expect(boolean).toContain("note(phases.variant_invalid); unavailable();")
    expect(reader).toContain("if (reported.value.vt != VT_UNKNOWN || !reported.value.punkVal)")
    const marker = reader.indexOf(
      "automation_->CheckNotSupported(reported.value, &unsupported) != S_OK || unsupported != TRUE",
    )
    const probe = reader.indexOf("element->GetCurrentPatternAs(pattern, IID_PPV_ARGS(capability.put()))")
    expect(marker).toBeGreaterThan(reader.indexOf("if (reported.value.vt == VT_BOOL)"))
    expect(probe).toBeGreaterThan(marker)
    expect(reader.match(/GetCurrentPatternAs/g)).toHaveLength(1)
    expect(reader).toContain("GetCurrentPatternAs(pattern, IID_PPV_ARGS(capability.put())); current_call();")
    expect(reader).toContain("classify_uia_pattern_support(probed, static_cast<bool>(capability))")
    expect(implementation.match(/classify_uia_pattern_support\(/g)).toHaveLength(2)
    const refused = reader.slice(reader.indexOf("if (!support)"), reader.indexOf("return *support;"))
    expect(refused).toContain(
      "probed == S_OK && !capability ? phases.probe_empty : probed == E_NOINTERFACE ? phases.probe_no_interface : phases.probe_invalid",
    )
    expect(refused).toContain("unavailable();")
    expect(refused).not.toMatch(/current_call|GetCurrentPatternAs|return/)
    expect(implementation).toContain("if (status == S_OK) return interface_present;")
    expect(implementation).toContain("if (status == UIA_E_NOTSUPPORTED && !interface_present) return false;")
    expect(reader).not.toMatch(/get_CurrentValue|get_DocumentRange|GetAttributeValue|GetText/)
    const security = implementation.slice(
      implementation.indexOf("UiaSecurity security("),
      implementation.indexOf("UiaName name("),
    )
    for (const pattern of ["Value", "Text"]) {
      const call = `pattern_available<IUIAutomation${pattern}Pattern>(cached.get(), element, UIA_Is${pattern}PatternAvailablePropertyId, UIA_${pattern}PatternId,`
      expect(security).toContain(call)
      expect(security.indexOf(call)).toBeLessThan(security.indexOf("classify_uia_password("))
    }
    expect(security).toContain("result.value_pattern = value_pattern; result.text_pattern = text_pattern;")
    expect(security).not.toContain("GetCachedPropertyValueEx(UIA_IsValuePatternAvailablePropertyId, FALSE")
    expect(security).not.toContain("GetCachedPropertyValueEx(UIA_IsTextPatternAvailablePropertyId, FALSE")
    expect(implementation).toContain("if (status == S_OK) return interface_present;")
    expect(implementation).toContain("if (status == UIA_E_NOTSUPPORTED && !interface_present) return false;")
  })
  test("hit traversal names local guards without extra native queries or stale completed-call phases", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    // The actor's own lookup only names its first phase and hands over its ticket-bound queries.
    expect(implementation).toContain(
      "UiaElement hit(const UiaElement& root, POINT point) { note(WindowsUiaPhase::hit_setup); return resolve_uia_hit(root, point, overlay_backend()); }",
    )
    const hit = implementation.slice(
      implementation.indexOf("UiaElement resolve_uia_hit("),
      implementation.indexOf("bool resolve_uia_overlay_membership("),
    )
    expect(hit).toContain("backend.current(); const auto pid = backend.security(root).pid;")
    // Windows is asked once for the element at the point. A refusal falls back to root only inside a live ticket.
    expect(hit.match(/observe_point_target\(/g)).toHaveLength(1)
    expect(hit.match(/require_point_ancestry\(/g)).toHaveLength(1)
    expect(hit).toContain("catch (const Failure&) { backend.current();")
    expect(hit.indexOf("catch (const Failure&)")).toBeLessThan(hit.indexOf("std::deque<Node> queue{first}"))
    expect(hit).toContain("while (!queue.empty() && visited.size() < 400)")
    expect(hit).toContain("note(WindowsUiaPhase::hit_loop); backend.current();")
    expect(hit).toContain(
      "const auto state = backend.security(node.element); note(WindowsUiaPhase::hit_pid); if (state.pid != pid) unavailable();",
    )
    expect(hit).toContain("note(WindowsUiaPhase::hit_depth); if (node.depth >= 30) unavailable();")
    expect(hit).toContain("if (descendants.truncated) unavailable();")
    expect(hit).toContain("note(WindowsUiaPhase::hit_enqueue); for (const auto& child : descendants.elements)")
    const terminal = ["hit_queue_limit", "hit_ambiguous", "hit_empty", "hit_end"].map((phase) =>
      hit.indexOf(`note(WindowsUiaPhase::${phase})`),
    )
    expect(terminal.every((index) => index >= 0)).toBe(true)
    expect(terminal).toEqual([...terminal].sort((a, b) => a - b))
    expect(hit.match(/backend\.current\(\)/g)).toHaveLength(3)
    expect(hit.match(/security\(/g)).toHaveLength(2)
    expect(hit).not.toMatch(/ElementFromPoint|now_ms|GetTickCount|sleep|wait_for/)
    const children = implementation.slice(
      implementation.indexOf("UiaChildren children("),
      implementation.indexOf("UiaElement focused("),
    )
    for (const phase of ["children_capacity", "children_sibling_failed", "children_cycle"])
      expect(children).toContain(`note(WindowsUiaPhase::${phase}); result.truncated = true; break;`)
    expect(children).toContain("if (!result.truncated) note(WindowsUiaPhase::children_end); return result;")
    expect(children.match(/current_call\(\)/g)).toHaveLength(2)
    expect(children.match(/GetFirstChildElementBuildCache/g)).toHaveLength(1)
    expect(children.match(/GetNextSiblingElementBuildCache/g)).toHaveLength(1)
    const parent = implementation.slice(
      implementation.indexOf("UiaElement parent("),
      implementation.indexOf("bool equal("),
    )
    expect(parent).toContain("note(WindowsUiaPhase::parent_read); current_call();")
    expect(parent).toContain("note(WindowsUiaPhase::parent_wrap); return wrap(std::move(parent));")
    expect(parent.match(/GetParentElementBuildCache/g)).toHaveLength(1)
  })
  test("the Stop driver uses a native point query with exact-root guards inside its original actor ticket", async () => {
    const native = path.join(fileURLToPath(new URL("../", import.meta.url)), "native/computer-helper/windows/src")
    const implementation = await readFile(path.join(native, "uia_native.cpp"), "utf8")
    const driver = await readFile(path.join(native, "overlay_driver.cpp"), "utf8")
    const resolver = implementation.slice(
      implementation.indexOf("UiaPointBackend overlay_backend()"),
      implementation.indexOf("UiaElement hit("),
    )
    expect(resolver.match(/ElementFromPointBuildCache/g)).toHaveLength(1)
    expect(resolver.match(/NormalizeElementBuildCache/g)).toHaveLength(1)
    expect(resolver).toContain("backend.current = current_call")
    expect(resolver).toContain("resolve_uia_overlay_point(root, point, overlay_backend())")
    expect(resolver).toContain("const auto expected = root(window)")
    expect(resolver).toContain("resolve_uia_overlay_membership(expected, element, point, overlay_backend())")
    expect(resolver).not.toMatch(
      /native->call|\.wait|sleep|now_ms|GetTickCount|get_CurrentName|get_CurrentValue|GetText/,
    )
    expect(implementation).toContain(
      "backend.overlay_hit = [native](const auto& root, POINT point) { return native->call([native, root, point] { return native->overlay_hit(root, point); }); };",
    )
    expect(implementation).toContain(
      "backend.overlay_belongs = [native](const auto& element, const auto& window, POINT point) { return native->call([native, element, window, point] { return native->overlay_belongs(element, window, point); }); };",
    )
    expect(implementation).toContain("ticket->deadline = now_ms() + 50")
    expect(implementation).toContain("actor_->quarantined = true")
    // The driver's own path: everything around the app-scoped search, which shares these guards but is not used here.
    const guard =
      implementation.slice(
        implementation.indexOf("void require_overlay_backend("),
        implementation.indexOf("UiaElement resolve_uia_hit("),
      ) +
      implementation.slice(
        implementation.indexOf("bool resolve_uia_overlay_membership("),
        implementation.indexOf("std::wstring sanitize_uia("),
      )
    expect(guard).toContain("UiaElement resolve_uia_overlay_point(")
    expect(guard).toContain("bool resolve_uia_overlay_membership(")
    expect(guard).not.toContain("resolve_uia_hit")
    expect(guard).toContain("depth < 32")
    expect(guard).toContain("state.runtime_id == scope.runtime_id")
    expect(guard).toContain("if (!overlay_equal(cursor, root, backend)) unavailable()")
    expect(guard).toContain("raw_state.pid != scope.pid")
    expect(guard).toContain("selected_state.pid != scope.pid")
    expect(guard).toContain("security.password")
    expect(guard).toContain("security.bounds != selected_state.bounds")
    expect(guard).toContain("std::find(visited.begin(), visited.end(), state.runtime_id)")
    // The walk to the root returns only at the root and refuses everywhere else, before the element is classified.
    const ancestry = guard.slice(
      guard.indexOf("size_t require_point_ancestry("),
      guard.indexOf("UiaElement require_overlay_ancestry("),
    )
    expect(ancestry).toContain(
      "if (state.runtime_id == scope.runtime_id) { if (!overlay_equal(cursor, root, backend)) unavailable(); return depth; }",
    )
    expect(ancestry.match(/\breturn\b/g)).toHaveLength(1)
    expect(ancestry).toMatch(/\n  }\n  unavailable\(\);\n}\n$/)
    const reached = guard.indexOf(
      "(void)require_point_ancestry(root, scope, selected, selected_state, point, backend);",
    )
    expect(reached).toBeGreaterThan(guard.indexOf("UiaElement require_overlay_ancestry("))
    expect(reached).toBeLessThan(guard.indexOf("backend.security(selected)"))
    expect(guard).not.toMatch(/children\(|\.name\(|\.value\(|sleep|wait_for|deadline\s*=/)
    expect(driver).toContain("return uia.overlay_hit(root, point(request));")
    expect(driver).not.toMatch(/uia\.hit\(/)
    expect(driver).toContain("GetTickCount64() - looked < 50")
    expect(driver.replace(/\s+/g, " ")).toContain(
      'name.text == L"Stop" && uia.overlay_belongs && look(Stage::stop_belongs, Call::belongs, [&] { return uia.overlay_belongs(element, window, point(request)); }));',
    )
    expect(driver).not.toContain("uia.belongs(element, window)")
  })
  test("admits the actual production overlay, native smoke and fake helper workspace graph", async () => {
    const graph = await computerOverlaySourceGraph(fileURLToPath(new URL("../", import.meta.url)))
    expect(graph.entries.map((entry) => entry.path)).toContain("packages/desktop/src/main/computer-overlay.ts")
    expect(graph.entries.map((entry) => entry.path)).toContain("packages/desktop/test/computer/fake-helper.ts")
  })
  test("resolves transitive actual workspace source and compiler/package inputs without a supplied file list", async () => {
    const value = await fixture(),
      graph = await computerOverlaySourceGraph(value.desktop)
    expect(graph.entries.map((entry) => entry.path)).toContain("packages/desktop/src/main/dependency.ts")
    expect(graph.entries.map((entry) => entry.path)).toContain("bun.lock")
    expect(graph.bunVersion).toBe("1.3.14")
    expect(new Set(graph.entries.map((entry) => entry.path)).size).toBe(graph.entries.length)
  })
  test("admits only the explicit Electron original-fs builtin while preserving its source and compiler binding", async () => {
    const value = await fixture()
    await writeFile(value.dependency, 'import originalFs from "original-fs"; export const raw = originalFs.promises\n')
    const graph = await computerOverlaySourceGraph(value.desktop)
    const consumed = graph.entries.find((entry) => entry.path === "packages/desktop/src/main/dependency.ts")!
    expect(Buffer.from(consumed.bytes).toString("utf8")).toContain('from "original-fs"')
    const compilerDirectory = process.cwd()
    const built = await Bun.build({
      entrypoints: [value.entry],
      root: value.desktop,
      target: "node",
      format: "esm",
      outdir: path.join(value.root, "out"),
      naming: "main.mjs",
      metafile: true,
      external: ["electron", "original-fs"],
      allowUnresolved: ["original-fs"],
    })
    expect(built.success).toBe(true)
    await verifyComputerOverlayBundleGraph(
      built.metafile,
      compilerDirectory,
      graph,
      path.relative(compilerDirectory, path.join(value.desktop, COMPUTER_OVERLAY_ENTRYPOINTS[0].input)),
    )
    await writeFile(value.dependency, 'import "unadmitted-electron-builtin"\n')
    await expect(computerOverlaySourceGraph(value.desktop)).rejects.toThrow("unresolved import")
  })
  test("a transitive source change or native C2 digest changes dedicated overlay authority", async () => {
    const value = await fixture(),
      before = await computerOverlaySourceGraph(value.desktop)
    await writeFile(value.dependency, "export const fixture = 2\n")
    const after = await computerOverlaySourceGraph(value.desktop)
    expect(computerOverlaySourceDigest("a".repeat(64), before)).not.toBe(
      computerOverlaySourceDigest("a".repeat(64), after),
    )
    expect(computerOverlaySourceDigest("b".repeat(64), before)).not.toBe(
      computerOverlaySourceDigest("a".repeat(64), before),
    )
    expect(computerOverlaySourceDigest("a".repeat(64), { ...before, entries: before.entries.toReversed() })).toBe(
      computerOverlaySourceDigest("a".repeat(64), before),
    )
  })
  test("rejects unresolved and runtime-selected imports instead of trusting an incomplete graph", async () => {
    const value = await fixture()
    for (const source of ['import "./missing"', 'const name = "./dependency"; void import(name)']) {
      await writeFile(value.entry, source)
      await expect(computerOverlaySourceGraph(value.desktop)).rejects.toThrow()
    }
  })
  test("requires an exact repository Bun compiler pin", async () => {
    const value = await fixture()
    for (const packageManager of ["bun@latest", "bun@^1.3.14", "node@24", undefined]) {
      await writeFile(path.join(value.root, "package.json"), JSON.stringify({ packageManager }))
      await expect(computerOverlaySourceGraph(value.desktop)).rejects.toThrow("exactly pinned")
    }
  })
  test("the pinned Bun compiler produces admissible real input metadata", async () => {
    const value = await fixture()
    const graph = await computerOverlaySourceGraph(value.desktop)
    const compilerDirectory = process.cwd()
    const result = await Bun.build({
      entrypoints: [value.entry],
      root: value.desktop,
      target: "node",
      format: "esm",
      outdir: path.join(value.root, "out"),
      naming: "main.mjs",
      metafile: true,
      allowUnresolved: [],
    })
    expect(result.success).toBe(true)
    expect(result.outputs).toHaveLength(1)
    await verifyComputerOverlayBundleGraph(
      result.metafile,
      compilerDirectory,
      graph,
      path.relative(compilerDirectory, path.join(value.desktop, COMPUTER_OVERLAY_ENTRYPOINTS[0].input)),
    )
  })
  test("actual compiler workspace metadata must match independently admitted bytes", async () => {
    const value = await fixture(),
      graph = await computerOverlaySourceGraph(value.desktop)
    const metadata = { inputs: { [value.entry]: { bytes: (await readFile(value.entry)).length, imports: [] } } }
    await verifyComputerOverlayBundleGraph(metadata, value.desktop, graph)
    await writeFile(value.entry, "export const altered = true")
    await expect(verifyComputerOverlayBundleGraph(metadata, value.desktop, graph)).rejects.toThrow("admitted graph")
  })
  test("compiler input lists cannot add an unadmitted workspace file or omit bounded metadata", async () => {
    const value = await fixture(),
      graph = await computerOverlaySourceGraph(value.desktop),
      unadmitted = path.join(value.desktop, "unadmitted.ts")
    await writeFile(unadmitted, "export const hidden = true")
    await expect(
      verifyComputerOverlayBundleGraph({ inputs: { [unadmitted]: { bytes: 25, imports: [] } } }, value.desktop, graph),
    ).rejects.toThrow("admitted graph")
    for (const metadata of [undefined, {}, { inputs: {} }, { inputs: { [value.entry]: { bytes: -1, imports: [] } } }])
      await expect(verifyComputerOverlayBundleGraph(metadata, value.desktop, graph)).rejects.toThrow()
  })
  test("digest inputs are ordered, unique, relative and measured", async () => {
    const graph = {
      entries: [{ path: "source.ts", bytes: Buffer.from("source") }],
      bunVersion: "1.3.14",
      resolverVersion: "5.6.2",
    }
    expect(computerOverlaySourceDigest("a".repeat(64), graph)).toMatch(/^[a-f0-9]{64}$/)
    for (const changed of [
      { ...graph, entries: [...graph.entries, ...graph.entries] },
      { ...graph, entries: [{ ...graph.entries[0]!, path: "../escape" }] },
      { ...graph, bunVersion: "latest" },
      { ...graph, entries: [] },
    ])
      expect(() => computerOverlaySourceDigest("a".repeat(64), changed)).toThrow()
    expect(() => computerOverlaySourceDigest("unmeasured", graph)).toThrow()
  })
})
