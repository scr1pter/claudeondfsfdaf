import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createOnce, createRead, usePolling, type Answer } from "@/signature/screens/brain/read"

const tick = () => Bun.sleep(0)
const refused = (status: number): Answer<never> => ({ error: {}, response: new Response(null, { status }) })

/** Asks whose answers the test gives, in any order. */
function engine() {
  const asked: ((answer: Answer<string[]>) => void)[] = []
  return {
    asked,
    call: () => new Promise<Answer<string[]>>((resolve) => asked.push(resolve)),
  }
}

describe("reading from the engine", () => {
  test("another question clears the old answer at once, and a failed read then says so", async () => {
    const fake = engine()
    const [scope, setScope] = createSignal("repository")
    const root = createRoot((dispose) => ({
      dispose,
      read: createRead(
        () => 0,
        () => (scope(), fake.call()),
        scope,
      ),
    }))
    await tick()
    fake.asked[0]!({ data: ["a"] })
    await tick()
    expect(root.read.value).toEqual(["a"])
    setScope("personal")
    expect(root.read.value).toBeUndefined()
    expect(root.read.state()).toBe("loading")
    fake.asked[1]!(refused(500))
    await tick()
    expect(root.read.state()).toBe("failed")
    expect(root.read.value).toBeUndefined()
    root.dispose()
  })

  test("asking the same again keeps what is shown when it fails, and a late answer is dropped", async () => {
    const fake = engine()
    const [version, setVersion] = createSignal(0)
    const root = createRoot((dispose) => ({ dispose, read: createRead(version, fake.call) }))
    await tick()
    setVersion(1)
    fake.asked[1]!({ data: ["new"] })
    fake.asked[0]!({ data: ["old"] })
    await tick()
    expect(root.read.value).toEqual(["new"])
    root.read.retry()
    fake.asked[2]!(refused(404))
    await tick()
    expect(root.read.state()).toBe("gone")
    expect(root.read.value).toEqual(["new"])
    root.dispose()
  })

  test("what the engine says is not in memory any more is gone, not a read that failed", async () => {
    const fake = engine()
    const root = createRoot((dispose) => ({ dispose, read: createRead(() => 0, fake.call) }))
    await tick()
    // Memory answers a missing entry or document with 400, and says which it is in the code.
    const answer = (code: string) => ({ ...refused(400), error: { name: "MemoryError", data: { code, message: "x" } } })
    fake.asked[0]!(answer("not-found"))
    await tick()
    expect(root.read.state()).toBe("gone")
    root.read.retry()
    fake.asked[1]!(answer("refused"))
    await tick()
    expect(root.read.state()).toBe("failed")
    root.dispose()
  })

  test("polling waits for a slow answer before it asks again", async () => {
    const fake = engine()
    const [turn, setTurn] = createSignal(0)
    const root = createRoot((dispose) => {
      const read = createRead(turn, fake.call)
      usePolling(
        () => true,
        read.pending,
        5,
        () => setTurn((value) => value + 1),
      )
      return { dispose, read }
    })
    await Bun.sleep(40)
    expect(fake.asked.length).toBe(1)
    fake.asked[0]!({ data: ["slow"] })
    await tick()
    expect(root.read.value).toEqual(["slow"])
    await Bun.sleep(40)
    expect(fake.asked.length).toBe(2)
    root.dispose()
  })
})

test("a second click while a change is on its way sends nothing", async () => {
  const once = createOnce()
  const sent: number[] = []
  const send = (id: number) => once(async () => (sent.push(id), await Bun.sleep(5), true))
  expect(await Promise.all([send(1), send(2)])).toEqual([true, false])
  expect(await send(3)).toBe(true)
  expect(sent).toEqual([1, 3])
})
