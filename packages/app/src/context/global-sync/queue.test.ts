import { describe, expect, test } from "bun:test"
import { createRefreshQueue } from "./queue"
import { directoryKey } from "./utils"

const tick = () => new Promise((resolve) => setTimeout(resolve, 10))

describe("createRefreshQueue", () => {
  test("clears queued directories by normalized key", async () => {
    const calls: string[] = []
    const queue = createRefreshQueue({
      paused: () => false,
      key: directoryKey,
      bootstrap: async () => {},
      bootstrapInstance: (directory) => {
        calls.push(directory)
      },
    })

    queue.push("C:\\tmp\\demo")
    queue.clear("C:/tmp/demo")

    await tick()

    expect(calls).toEqual([])
    queue.dispose()
  })

  test("runs what was pushed during a pause once it ends", async () => {
    const calls: string[] = []
    const state = { paused: true }
    const queue = createRefreshQueue({
      paused: () => state.paused,
      key: directoryKey,
      bootstrap: async () => {},
      bootstrapInstance: (directory) => {
        calls.push(directory)
      },
    })

    queue.push("/repo")
    await tick()
    expect(calls).toEqual([])

    state.paused = false
    queue.resume()
    await tick()
    expect(calls).toEqual(["/repo"])
    queue.dispose()
  })

  test("passes the original directory to bootstrapInstance", async () => {
    const calls: string[] = []
    const queue = createRefreshQueue({
      paused: () => false,
      key: directoryKey,
      bootstrap: async () => {},
      bootstrapInstance: (directory) => {
        calls.push(directory)
      },
    })

    queue.push("C:\\tmp\\demo")

    await tick()

    expect(calls).toEqual(["C:\\tmp\\demo"])
    queue.dispose()
  })

  test("does not refresh a directory that is being deleted until it is back", async () => {
    const calls: string[] = []
    const queue = createRefreshQueue({
      paused: () => false,
      key: directoryKey,
      bootstrap: async () => {},
      bootstrapInstance: (directory) => {
        calls.push(directory)
      },
    })

    queue.push("C:\\tmp\\demo")
    queue.leave("C:/tmp/demo")
    queue.push("C:\\tmp\\demo")
    queue.push("C:\\tmp\\other")
    await tick()
    expect(calls).toEqual(["C:\\tmp\\other"])

    queue.rejoin("C:/tmp/demo")
    queue.push("C:\\tmp\\demo")
    await tick()
    expect(calls).toEqual(["C:\\tmp\\other", "C:\\tmp\\demo"])
    queue.dispose()
  })
})
