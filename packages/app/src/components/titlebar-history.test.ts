import { describe, expect, test } from "bun:test"
import { applyPath, backPath, forwardPath, leaveHome, type TitlebarHistory } from "./titlebar-history"

function history(): TitlebarHistory {
  return { stack: [], index: 0, action: undefined }
}

describe("titlebar history", () => {
  test("append and trim keeps max bounded", () => {
    let state = history()
    state = applyPath(state, "/", 3)
    state = applyPath(state, "/a", 3)
    state = applyPath(state, "/b", 3)
    state = applyPath(state, "/c", 3)

    expect(state.stack).toEqual(["/a", "/b", "/c"])
    expect(state.stack.length).toBe(3)
    expect(state.index).toBe(2)
  })

  test("back and forward indexes stay correct after trimming", () => {
    let state = history()
    state = applyPath(state, "/", 3)
    state = applyPath(state, "/a", 3)
    state = applyPath(state, "/b", 3)
    state = applyPath(state, "/c", 3)

    expect(state.stack).toEqual(["/a", "/b", "/c"])
    expect(state.index).toBe(2)

    const back = backPath(state)
    expect(back?.to).toBe("/b")
    expect(back?.state.index).toBe(1)

    const afterBack = applyPath(back!.state, back!.to, 3)
    expect(afterBack.stack).toEqual(["/a", "/b", "/c"])
    expect(afterBack.index).toBe(1)

    const forward = forwardPath(afterBack)
    expect(forward?.to).toBe("/c")
    expect(forward?.state.index).toBe(2)

    const afterForward = applyPath(forward!.state, forward!.to, 3)
    expect(afterForward.stack).toEqual(["/a", "/b", "/c"])
    expect(afterForward.index).toBe(2)
  })

  test("action-driven navigation does not push duplicate history entries", () => {
    const state: TitlebarHistory = {
      stack: ["/", "/a", "/b"],
      index: 2,
      action: undefined,
    }

    const back = backPath(state)
    expect(back?.to).toBe("/a")

    const next = applyPath(back!.state, back!.to, 10)
    expect(next.stack).toEqual(["/", "/a", "/b"])
    expect(next.index).toBe(1)
    expect(next.action).toBeUndefined()
  })

  test("the page Home leads to takes Home's place, so Back does not come straight back", () => {
    const start = ["/", "/a", "/", "/draft"].reduce((state, path) => leaveHome(state, path), history())
    expect(start.stack).toEqual(["/a", "/draft"])
    expect(start.index).toBe(1)

    const back = backPath(start)!
    expect(back.to).toBe("/a")
    expect(leaveHome(back.state, back.to).index).toBe(0)
  })

  test("Back onto a first Home that leads on ends there", () => {
    const start = leaveHome(history(), "/a")
    expect(start.stack).toEqual(["/", "/a"])
    const back = backPath(start)!
    const home = leaveHome(back.state, back.to)
    const led = leaveHome(home, "/draft")
    expect(led.stack).toEqual(["/draft", "/a"])
    expect(backPath(led)).toBeUndefined()
    expect(forwardPath(led)?.to).toBe("/a")
  })
})
