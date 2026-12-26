import { describe, expect, test } from "bun:test"
import { applyPath, backPath, followPath, forwardPath, type TitlebarHistory } from "./titlebar-history"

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

  const draft = (id: string) => `/new-session?draftId=${id}`
  const visit = (paths: string[], drafts: string[]) =>
    paths.reduce((state, path) => followPath(state, path, drafts), history())

  test("the page Home leads to takes Home's place, so Back does not come straight back", () => {
    const start = visit(["/", "/a", "/", draft("one")], ["one"])
    expect(start.stack).toEqual(["/a", draft("one")])
    const back = backPath(start)!
    expect(back.to).toBe("/a")
    expect(followPath(back.state, back.to, ["one"]).index).toBe(0)
  })

  test("Home leading back to the draft it was opened from leaves one entry and no dead step", () => {
    const start = visit(["/", "/a", draft("one"), "/", draft("one")], ["one"])
    expect(start.stack).toEqual(["/a", draft("one")])
    expect(start.index).toBe(1)
  })

  test("Back onto a first Home that leads on ends there", () => {
    const start = followPath(history(), "/a", ["one"])
    expect(start.stack).toEqual(["/", "/a"])
    const back = backPath(start)!
    const led = followPath(followPath(back.state, back.to, ["one"]), draft("one"), ["one"])
    expect(led.stack).toEqual([draft("one"), "/a"])
    expect(backPath(led)).toBeUndefined()
    expect(forwardPath(led)?.to).toBe("/a")
  })

  test("a sent draft gives its place to its session, and Back passes over drafts that are gone", () => {
    const sent = followPath(visit(["/", "/a", "/", draft("one")], ["one"]), "/ses", [])
    expect(sent.stack).toEqual(["/a", "/ses"])
    expect(backPath(sent)?.to).toBe("/a")

    const kept = visit(["/", "/a", draft("one"), "/b"], ["one"])
    expect(kept.stack).toEqual(["/a", draft("one"), "/b"])
    expect(followPath(kept, "/b", [])).toMatchObject({ stack: ["/a", "/b"], index: 1 })
    expect(followPath(kept, "/b", undefined)).toBe(kept)
  })

  test("Back from a place finds the session that the draft under it became", () => {
    const place = visit(["/", "/a", draft("one"), "/place/search"], ["one"])
    const sent = followPath(place, "/place/search", [], (id) => (id === "one" ? "/ses" : undefined))
    expect(sent.stack).toEqual(["/a", "/ses", "/place/search"])
    expect(backPath(sent)?.to).toBe("/ses")
    expect(followPath(sent, "/place/search", [], () => "/other")).toBe(sent)
  })

  test("an old address is no page to come back to: what it led to takes its place", () => {
    const start = visit(["/", "/a", "/L3JlcG8/session?prompt=hi", draft("one")], ["one"])
    expect(start.stack).toEqual(["/a", draft("one")])
    expect(backPath(start)?.to).toBe("/a")

    const opened = visit(["/L3JlcG8/session/ses_1#message-1", "/server/key/session/ses_1"], [])
    expect(opened.stack).toEqual(["/", "/server/key/session/ses_1"])
    expect(backPath(opened)?.to).toBe("/")
  })

  test("a page opened while a step back is still on its way comes after the page it was going to", () => {
    const back = backPath(visit(["/", "/a", "/place/automations"], []))!
    // The drafts change while the place is still on screen.
    const waiting = followPath(followPath(back.state, "/place/automations", []), "/place/automations", ["one"])
    expect(waiting).toEqual(back.state)
    const elsewhere = followPath(waiting, "/b", ["one"])
    expect(elsewhere.stack).toEqual(["/a", "/b"])
    expect(backPath(elsewhere)?.to).toBe("/a")
    expect(backPath(followPath(elsewhere, "/place/automations", ["one"]))?.to).toBe("/b")
  })

  test("two steps back at once are on their way from the page on screen", () => {
    const first = backPath(visit(["/", "/a", "/place/artifacts/one", "/place/artifacts/two"], []))!
    const second = backPath(first.state)!
    expect(followPath(second.state, "/place/artifacts/two", ["one"])).toBe(second.state)
    expect(followPath(second.state, "/a", [])).toMatchObject({ index: 0, action: undefined })
  })

  test("a step back to a page whose address changed its end keeps the pages after it", () => {
    const back = backPath(visit(["/", "/a#message-1", "/b"], []))!
    expect(followPath(back.state, "/a", [])).toMatchObject({ index: 0, action: undefined })
    expect(forwardPath(followPath(back.state, "/a", []))?.to).toBe("/b")
  })

  test("a draft whose handed prompt left the address is one entry", () => {
    expect(visit(["/a", `${draft("one")}&prompt=hi`, draft("one")], ["one"]).stack).toEqual(["/", "/a", draft("one")])
  })
})
