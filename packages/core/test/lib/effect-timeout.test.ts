import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { cliTimeout, runTest, testTimeout } from "./effect"

// When Bun gives up on a test at its deadline it moves on, and a body that is still running would run on into later
// tests with its child processes (multiagent-parity-deviations.md, SE-4). Core's test runner, like the engine's,
// interrupts the body at that same deadline, so its finalizers run.

const wait = (ms: number) => new Promise<"running">((resolve) => setTimeout(() => resolve("running"), ms))

// A body that never ends on its own, and records its interruption.
function endless() {
  const state = { interrupted: false }
  const body = Effect.never.pipe(
    Effect.onInterrupt(() =>
      Effect.sync(() => {
        state.interrupted = true
      }),
    ),
  )
  return { state, body }
}

describe("core test runner deadline", () => {
  test("interrupts a body that never ends at its test's own timeout, and runs its finalizers", async () => {
    const { state, body } = endless()
    const settled = runTest(body, Layer.empty, 50).then(
      () => "completed" as const,
      () => "interrupted" as const,
    )
    expect(await Promise.race([settled, wait(2_000)])).toBe("interrupted")
    expect(state.interrupted).toBe(true)
  })

  test("reads { timeout } as the test's own timeout", async () => {
    const { state, body } = endless()
    const settled = runTest(body, Layer.empty, { timeout: 50 }).then(
      () => "completed" as const,
      () => "interrupted" as const,
    )
    expect(await Promise.race([settled, wait(2_000)])).toBe("interrupted")
    expect(state.interrupted).toBe(true)
  })

  test("never interrupts a body before its deadline", async () => {
    const { state, body } = endless()
    const settled = runTest(body, Layer.empty, 400).then(
      () => "completed" as const,
      () => "interrupted" as const,
    )
    expect(await Promise.race([settled, wait(100)])).toBe("running")
    expect(state.interrupted).toBe(false)
    expect(await Promise.race([settled, wait(2_000)])).toBe("interrupted")
    expect(state.interrupted).toBe(true)
  })

  test("a body that ends in time keeps its value", async () => {
    expect(await runTest(Effect.sleep("10 millis").pipe(Effect.as("done")), Layer.empty, 1_000)).toBe("done")
  })

  test("takes the run's --timeout for a test without its own, and never assumes Bun's 5000 ms default", () => {
    expect(cliTimeout(["bun", "test", "--timeout", "30000", "--only-failures"])).toBe(30_000)
    expect(cliTimeout(["bun", "test", "--timeout=30000"])).toBe(30_000)
    expect(cliTimeout(["bun", "test", "--only-failures"])).toBeUndefined()
    expect(cliTimeout(["bun", "test", "--timeout"])).toBeUndefined()
    expect(testTimeout(undefined, ["bun", "test", "--timeout", "30000"])).toBe(30_000)
    expect(testTimeout({ retry: 1 }, ["bun", "test", "--timeout", "30000"])).toBe(30_000)
    // A test's own timeout wins over the run's.
    expect(testTimeout(120_000, ["bun", "test", "--timeout", "30000"])).toBe(120_000)
    expect(testTimeout({ timeout: 60_000 }, ["bun", "test", "--timeout", "30000"])).toBe(60_000)
    // Neither known: no deadline at all, so the body runs as it always did.
    expect(testTimeout(undefined, ["bun", "test"])).toBeUndefined()
  })
})
