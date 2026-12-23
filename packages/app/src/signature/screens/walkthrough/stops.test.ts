import { describe, expect, test } from "bun:test"
import { signature } from "../../i18n"
import { nextStop, previousStop, STOPS, type StopId } from "./stops"

describe("the tour's order", () => {
  test("goes from the welcome card through four stops to the end", () => {
    const seen: (StopId | "done")[] = ["welcome"]
    for (let at: StopId | "done" = "welcome"; at !== "done"; ) {
      at = nextStop(at)
      seen.push(at)
    }
    expect(seen).toEqual(["welcome", 1, 2, 3, 4, "done"])
  })

  test("goes back as far as stop 1, never to the welcome card", () => {
    expect([4, 3, 2, 1].map((id) => previousStop(id as StopId))).toEqual([3, 2, 1, 1])
    expect(previousStop("welcome")).toBe("welcome")
  })
})

test("the words are the board's, but for the second sentence of stop 1 and one word of stop 2", () => {
  expect(STOPS.map((stop) => [signature[stop.title], signature[stop.body]])).toEqual([
    ["Ask for anything", "Type what you want and press Enter. Choose Plan to see the steps first."],
    ["Your work lives here", "Sessions sit under their repositories. Live shows what’s running and what needs you."],
    ["See what Vector did", "Changes lists edited files. The panel button opens the plan, browser and more."],
    ["Find anything", "Press {{keys}} to search sessions, files and settings. Type / in the chat for commands."],
  ])
})
