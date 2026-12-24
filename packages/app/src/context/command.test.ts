import { describe, expect, test } from "bun:test"
import { activeCommandRegistrations, catalogEntries, upsertCommandRegistration } from "./command"

describe("upsertCommandRegistration", () => {
  test("replaces keyed registrations", () => {
    const one = () => [{ id: "one", title: "One" }]
    const two = () => [{ id: "two", title: "Two" }]

    const next = upsertCommandRegistration([{ key: "layout", options: one }], { key: "layout", options: two })

    expect(next).toHaveLength(1)
    expect(next[0]?.options).toBe(two)
  })

  test("keeps unkeyed registrations additive", () => {
    const one = () => [{ id: "one", title: "One" }]
    const two = () => [{ id: "two", title: "Two" }]

    const next = upsertCommandRegistration([{ options: one }], { options: two })

    expect(next).toHaveLength(2)
    expect(next[0]?.options).toBe(two)
    expect(next[1]?.options).toBe(one)
  })
})

describe("activeCommandRegistrations", () => {
  test("the newest of a key counts, and the one under it is back when the newest goes", () => {
    const lasting = { key: "tabs", options: () => [{ id: "tab.new", title: "Lasting" }] }
    const brief = { key: "tabs", options: () => [{ id: "tab.new", title: "Brief" }] }
    const other = { options: () => [{ id: "other", title: "Other" }] }

    expect(activeCommandRegistrations([brief, other, lasting])).toEqual([brief, other])
    expect(activeCommandRegistrations([other, lasting])).toEqual([other, lasting])
  })
})

describe("catalogEntries", () => {
  test("keeps what Settings needs, hidden included, and nothing without a title", () => {
    const list = catalogEntries(
      [
        { id: "suggested.a", title: "A", keybind: "mod+a", hidden: true, onSelect: () => {} },
        { id: "b", title: "" },
      ],
      {},
    )
    expect(Object.keys(list)).toEqual(["a"])
    expect(list.a).toMatchObject({ title: "A", keybind: "mod+a", hidden: true })
  })

  test("a shell command is marked, and never takes the place of one of today's", () => {
    const today = { title: "Open file", keybind: "mod+k" }
    const shell = [
      { id: "file.open", title: "Shell's", shell: true },
      { id: "live", title: "Live", shell: true },
    ]
    const first = catalogEntries(shell, { "file.open": today })
    expect(Object.keys(first)).toEqual(["live"])
    expect(first.live?.shell).toBe(true)
    // Its own older entry is brought up to date, and today's command takes the place of a shell one.
    expect(Object.keys(catalogEntries(shell, first))).toEqual(["file.open", "live"])
    expect(catalogEntries([{ id: "live", title: "Today's" }], first).live?.shell).toBeUndefined()
  })
})
