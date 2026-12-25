import type { Page } from "@playwright/test"
import { openBrowser } from "./stage"

// Uses the demos the way people do, in the installed Chrome: with a mouse, a keyboard, a finger, less motion and no
// JavaScript. Start the dev server first, on this machine only.
//
//   bunx astro dev --host 127.0.0.1 --port 4399
//   bun scripts/boards/check-demo.ts http://127.0.0.1:4399/dev/boards [folder for pictures]
//
// Any page will do whose first demo is the Chat board with the story "prompt".

const [address, folder] = process.argv.slice(2)
if (!address) throw new Error("Which page? For example http://127.0.0.1:4399/dev/boards")
const url = `${address}?board=Chat`
const browser = await openBrowser()
let failed = 0

function check(what: string, passed: boolean, seen?: unknown) {
  if (!passed) failed++
  console.log(`${passed ? "ok  " : "FAIL"} ${what}${passed || seen === undefined ? "" : ` · ${JSON.stringify(seen)}`}`)
}

async function open(options: Parameters<typeof browser.newContext>[0], run: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...options })
  const page = await context.newPage()
  page.on("pageerror", (error) => check(`no error on the page`, false, error.message))
  await page.goto(url)
  // Room to scroll the demo off the screen, however short the page is.
  if (options?.javaScriptEnabled !== false) await page.evaluate(() => (document.body.style.paddingBottom = "3000px"))
  await run(page)
  await context.close()
}

const demo = (page: Page) => page.locator("board-demo").first()
const has = (page: Page, name: string) => demo(page).evaluate((item, name) => name in item.dataset, name)
const live = (page: Page) => page.waitForSelector("board-demo[data-live]")
const told = (page: Page) => page.waitForSelector("board-demo[data-telling]")
/** Reads something inside the first board. */
const inside = <T>(page: Page, run: (root: ShadowRoot) => T) =>
  page.evaluate(`(${run.toString()})(document.querySelector("board-demo [data-part=host]").shadowRoot)`) as Promise<T>
const picture = async (page: Page, name: string) => {
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
const replay = (page: Page) => demo(page).locator("[data-part=replay]")
const words = (root: ShadowRoot) => root.querySelector<HTMLTextAreaElement>("main textarea")!.value

await open({ javaScriptEnabled: false }, async (page) => {
  const box = await demo(page).locator("img").boundingBox()
  const width = (await demo(page).boundingBox())!.width
  check("without JavaScript there is a picture as wide as the demo", Math.abs(box!.width - width) < 1, [box, width])
  check("and no control that does nothing", !(await replay(page).isVisible()))
  await picture(page, "no-js")
})

await open({}, async (page) => {
  await live(page)
  await told(page)
  check("the story starts when the demo is seen", true)
  check("the replay control is away while it plays", !(await replay(page).isVisible()))
  await page.waitForTimeout(2200)
  const typed = await inside(page, words)
  check("it types", typed.length > 5, typed)
  await page.evaluate(() => scrollTo({ top: 3000, behavior: "instant" }))
  await page.waitForTimeout(300)
  const left = await inside(page, words)
  await page.waitForTimeout(900)
  check("it waits while it is off the screen", (await inside(page, words)) === left)
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }))
  await page.waitForTimeout(900)
  check("and goes on from there", (await inside(page, words)).length > left.length)
  await page.mouse.move(700, 520)
  await page.mouse.move(705, 525)
  const under = await inside(page, words)
  await page.waitForTimeout(500)
  check("it goes on under a mouse that passes over it", await has(page, "telling"))
  check("and one that rests on it", (await inside(page, words)).length > under.length)
  await page.mouse.click(1100, 420)
  check("it stops at a press", !(await has(page, "telling")))
  const stopped = await inside(page, words)
  await page.waitForTimeout(500)
  check("and stays stopped", (await inside(page, words)) === stopped)
  check("the replay control is there", await replay(page).isVisible())

  const top = () => page.evaluate(() => scrollY)
  await page.mouse.wheel(0, 200)
  await page.waitForTimeout(400)
  check("the wheel over a demo scrolls the page", (await top()) > 100, await top())
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }))

  await page.evaluate(() => {
    Object.assign(window, { heard: 0 })
    document.addEventListener("keydown", () => Object.assign(window, { heard: Reflect.get(window, "heard") + 1 }))
  })
  await demo(page).locator("textarea").click()
  await page.keyboard.type(" and k")
  check("a person can type into it", (await inside(page, words)).includes(" and k"), await inside(page, words))
  check("and the page does not hear those keys", (await page.evaluate(() => Reflect.get(window, "heard"))) === 0)

  await replay(page).click()
  await page.mouse.move(4, 500)
  await page.waitForTimeout(400)
  check("replay tells it again from the start", (await has(page, "telling")) && (await inside(page, words)) === "")
  await page.waitForFunction(() => !document.querySelector("board-demo")!.matches("[data-telling]"), undefined, {
    timeout: 30_000,
  })
  check(
    "it ends by itself, with the fix applied",
    await inside(page, (root) => root.textContent!.includes("Fix applied")),
  )
  await picture(page, "end")
  const at = page.url()
  await inside(page, (root) => root.querySelectorAll("a").forEach((link) => link.click()))
  check("its links go nowhere", page.url() === at)
})

await open({}, async (page) => {
  await live(page)
  await page.evaluate(() => document.querySelector("h2")!.setAttribute("tabindex", "0"))
  await page.locator("h2").first().focus()
  await page.keyboard.press("Tab")
  const active = () =>
    page.evaluate(() => {
      const item = document.activeElement as HTMLElement | null
      return [item?.dataset.part, item?.shadowRoot?.activeElement?.tagName, item?.getAttribute("aria-label")]
    })
  check("Tab lands on the demo", (await active())[0] === "view", await active())
  check("which says what it is and how to use it", /press Enter/.test((await active())[2] ?? ""), await active())
  check("and the story stops", !(await has(page, "telling")))
  await picture(page, "keyboard")
  await page.keyboard.press("Tab")
  check("Tab goes past it to the row below", /^(tab|replay)$/.test((await active())[0] ?? ""), await active())
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Enter")
  check("Enter goes in, to its first control", (await active())[0] === "host" && !!(await active())[1], await active())
  await page.keyboard.press("Tab")
  await page.keyboard.press("Tab")
  check("Tab walks through it", (await active())[0] === "host", await active())
  await demo(page).locator("textarea").first().focus()
  await page.keyboard.type("/")
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  check("Escape comes out", (await active())[0] === "view", await active())
  await page.keyboard.press("Tab")
  check("and Tab goes on from there", /^(tab|replay)$/.test((await active())[0] ?? ""), await active())
})

await open({}, async (page) => {
  await live(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  const at = await demo(page)
    .locator("[data-part=view]")
    .evaluate((item) => item.scrollLeft)
  check("a window made narrow shows the focus and not the left edge", at > 200, at)
})

await open({ reducedMotion: "reduce" }, async (page) => {
  await live(page)
  await page.waitForTimeout(1500)
  check("with less motion it does not start by itself", !(await has(page, "telling")))
  check("and offers to", (await replay(page).innerText()).trim().startsWith("Play"), await replay(page).innerText())
  await replay(page).click()
  check("which plays it", await has(page, "telling"))
})

await open(
  { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  async (page) => {
    await live(page)
    await told(page)
    await page.waitForTimeout(1200)
    await picture(page, "phone")
    const view = demo(page).locator("[data-part=view]")
    const sideways = () => view.evaluate((item) => item.scrollLeft)
    const scale = await view.evaluate((item) => item.firstElementChild!.getBoundingClientRect().width / 1520)
    check("on a phone the words are readable", scale >= 0.68, scale)
    check(
      "the page itself does not scroll sideways",
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    )
    const first = await sideways()
    check("it starts at its focus", first > 200, first)
    const cdp = await page.context().newCDPSession(page)
    const swipe = async (dx: number, dy: number) => {
      const box = (await view.boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + 200
      await cdp.send("Input.synthesizeScrollGesture", {
        x,
        y,
        xDistance: dx,
        yDistance: dy,
        gestureSourceType: "touch",
      })
      await page.waitForTimeout(300)
    }
    await swipe(0, -160)
    check("a finger moving up scrolls the page", (await page.evaluate(() => scrollY)) > 80)
    check("and the story goes on", await has(page, "telling"))
    await swipe(120, 0)
    check("a finger moving sideways moves the window", (await sideways()) < first - 60, [first, await sideways()])
    check("and the story stops", !(await has(page, "telling")))
    await picture(page, "phone-moved")
  },
)

await browser.close()
console.log(failed ? `${failed} failed` : "all good")
process.exit(failed ? 1 : 0)
