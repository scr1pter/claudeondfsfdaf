import { expect, test } from "bun:test"
import { createOpenAgain } from "./open-again"

function quitting() {
  const starts: string[][] = []
  const again = createOpenAgain((links) => starts.push(links))
  return { starts, again }
}

test("Vector opened while it quits starts once more, with the link it was opened with", () => {
  const { starts, again } = quitting()
  // While it runs, its window comes forward instead.
  expect(again.asked(["vector://a"])).toBe(false)
  again.quits()
  expect(again.asked(["vector://b"])).toBe(true)
  // Someone who clicks twice gets one Vector.
  expect(again.asked()).toBe(true)
  // More links may follow until this process ends.
  expect(starts).toEqual([])
  again.start()
  expect(starts).toEqual([["vector://b"]])
})

test("a link opened after the icon, and each of several links, reaches the Vector that starts", () => {
  const icon = quitting()
  icon.again.quits()
  icon.again.asked()
  icon.again.asked(["vector://a"])
  icon.again.start()
  expect(icon.starts).toEqual([["vector://a"]])

  const links = quitting()
  links.again.quits()
  links.again.asked(["vector://a"])
  links.again.asked(["vector://b", "vector://c"])
  links.again.start()
  expect(links.starts).toEqual([["vector://a", "vector://b", "vector://c"]])
})

test("Vector that nobody opens again stays closed, and one opened at the last moment still starts", () => {
  const { starts, again } = quitting()
  again.quits()
  again.start()
  expect(starts).toEqual([])
  expect(again.asked(["vector://a"])).toBe(true)
  expect(again.asked()).toBe(true)
  expect(starts).toEqual([["vector://a"]])
})

// macOS starts no second process: a Dock click and a link come to the one that quits. Each of these lines is all that
// makes one of the ways to open Vector count while it quits, and nothing else fails without it.
test("every way to open Vector asks for the next start, which comes last", async () => {
  // A checkout on Windows may end its lines otherwise.
  const main = (await Bun.file(new URL("./index.ts", import.meta.url)).text()).replaceAll("\r\n", "\n")
  expect(main).toMatch(/app\.on\("second-instance",[^}]*?if \(openAgain\.asked\(urls\)\) return\n/)
  expect(main).toMatch(
    /app\.on\("activate", \(\) => \{\n\s*if \(openAgain\.asked\(\)\) return\n\s*if \(quitting\) return\n/,
  )
  expect(main).toMatch(
    /app\.on\("open-url",[^}]*event\.preventDefault\(\)\n\s*if \(openAgain\.asked\(\[url\]\)\) return\n\s*void routeDeepLinks/,
  )
  expect(main).toMatch(/quitFinished = true\n\s*openAgain\.start\(\)\n\s*app\.quit\(\)/)
})
