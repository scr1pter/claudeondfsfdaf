import { expect, test, type Page } from "../utils/test"
import { model, rootID, setup } from "../utils/multiagent"

// Find in the chat of the new design, where only the rows near the screen are on the page.
test.use({ design: "new" })

/** Eighty questions, each with an answer of about one screen. Every third answer has a zebra. */
const messages = Array.from({ length: 80 }, (_, index) => {
  const id = `msg_${String(index).padStart(3, "0")}`
  const at = 1700000000000 + index * 1000
  return [
    {
      info: { id: `${id}_a`, role: "user", sessionID: rootID, agent: "build", model, time: { created: at } },
      parts: [
        { id: `prt_${id}_a`, messageID: `${id}_a`, sessionID: rootID, type: "text", text: `Question ${index + 1}` },
      ],
    },
    {
      info: {
        id: `${id}_b`,
        role: "assistant",
        sessionID: rootID,
        parentID: `${id}_a`,
        agent: "build",
        mode: "build",
        ...model,
        time: { created: at + 1, completed: at + 2 },
        path: { cwd: "C:/Vector/MultiAgent", root: "C:/Vector/MultiAgent" },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        finish: "stop",
      },
      parts: [
        {
          id: `prt_${id}_b`,
          messageID: `${id}_b`,
          sessionID: rootID,
          type: "text",
          text: `The ${index % 3 ? "horse" : "zebra"} number ${index} walks.\n\n${"A line of words.\n\n".repeat(12)}`,
        },
      ],
    },
  ]
}).flat()

test("a held Shift+Enter goes up from match to match, and never back down", async ({ page }) => {
  // As a held key does: the next press comes long before the chat has settled.
  const held = await hold(page, { presses: 20, every: 33 })
  expect(held.seen.at(-1)!).toBeLessThan(held.start - 30)
})

test("a key held while no further row is drawn waits at the last match, and goes on from there", async ({ page }) => {
  // All at once, so that the page draws nothing in between, as on a slow computer.
  const held = await hold(page, { presses: 60, every: 0 })
  expect(held.seen.at(-1)).toBe(held.seen.at(-2))
  await page.waitForTimeout(500)
  await page.keyboard.press("Shift+Enter")
  await expect.poll(held.current).toBeLessThan(held.seen.at(-1)!)
})

/** Presses Shift+Enter as a held key does, and gives the number of the current zebra before it and after each press. */
async function hold(page: Page, input: { presses: number; every: number }) {
  const app = await setup(page, { messages: { [rootID]: messages } })
  await app.open()
  await expect(page.getByText("The zebra number 78 walks.")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+f")
  await page.getByRole("search", { name: "Find in chat" }).getByRole("searchbox").fill("zebra")
  // The number of the zebra that is the current match; -1 when its row has left the page.
  const current = () =>
    page.evaluate(() => {
      const range = [...(CSS.highlights.get("vxs-find-current") ?? [])][0] as Range | undefined
      const text = range?.startContainer.isConnected ? range.startContainer.textContent : undefined
      return Number(text?.match(/zebra number (\d+)/)?.[1] ?? -1)
    })
  await expect.poll(current).toBeGreaterThan(60)
  // The rows above it are drawn too.
  const above = () =>
    page.evaluate(() => {
      const top = (name: string) =>
        [...(CSS.highlights.get(name) ?? [])].map((range) => (range as Range).getBoundingClientRect().top)
      return top("vxs-find").filter((at) => at < top("vxs-find-current")[0]!).length
    })
  await expect.poll(above).toBeGreaterThan(0)
  const start = await current()
  const seen = await page.evaluate(async (input) => {
    const field = document.activeElement!
    const numbers: number[] = []
    for (let press = 0; press < input.presses; press++) {
      field.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
          repeat: press > 0,
        }),
      )
      const range = [...(CSS.highlights.get("vxs-find-current") ?? [])][0] as Range | undefined
      const text = range?.startContainer.isConnected ? range.startContainer.textContent : undefined
      numbers.push(Number(text?.match(/zebra number (\d+)/)?.[1] ?? -1))
      if (input.every) await new Promise((done) => setTimeout(done, input.every))
    }
    return numbers
  }, input)
  expect(seen).toEqual(seen.toSorted((a, b) => b - a))
  expect(seen).not.toContain(-1)
  expect(seen[0]).toBeLessThan(start)
  return { start, seen, current }
}
