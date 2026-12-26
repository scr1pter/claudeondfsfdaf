import { expect, test } from "bun:test"
import { markFor, shortVersion } from "./marks"

const note = (title: string, description = "") => markFor({ title, description })

test("the picture rings what the note is about", () => {
  expect(note("A calmer window", "One sidebar for every repository and host.")).toBe("sidebar")
  expect(note("Less-used tools live under More", "MCP and plugins now open from More in the sidebar.")).toBe("more")
  expect(note("Codium as a share of your month", "The ring shows how much Codium is left.")).toBe("codium")
})

test("a note about something else gets the plain picture", () => {
  expect(note("Faster start", "Vector opens in half the time.")).toBeUndefined()
  // Ordinary words: more, a longer word with ring in it, Codium on its own.
  expect(note("More models", "Choose from more providers.")).toBeUndefined()
  expect(note("Codium", "Bring your own key during the month.")).toBeUndefined()
})

test("a version reads as the board writes it", () => {
  expect(shortVersion("2.0.0")).toBe("2.0")
  expect(shortVersion("2.0.1")).toBe("2.0.1")
  expect(shortVersion("1.99.110")).toBe("1.99.110")
  expect(shortVersion("2.0.0-beta.1")).toBe("2.0.0-beta.1")
})
