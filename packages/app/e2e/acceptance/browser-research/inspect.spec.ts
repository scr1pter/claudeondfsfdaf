import { writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  composer,
  expect,
  messagesOf,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  textOf,
  waitForReply,
  type ModelServer,
} from "../helpers"
import { installPreload, openPreview, PREVIEW_PROBE_ERRORS, startDesktop, type Desktop } from "./support"

// Inspect in the new design (board Browser C) on a page from the repository's own dev server: the page shown as a
// phone and a tablet, an element picked, the console and the server's log, and Vector's own clicks and typing while the
// page is framed. The desktop's side is its real one in Electron (support.ts, startDesktop), given pointer and key input
// as the user's own; the app's side is the web build with the desktop's preload stood in for.

test.use({ allowedErrors: PREVIEW_PROBE_ERRORS, design: "new" })

const SECRET = "abc123secret"
const PAGE = `<!doctype html><title>Plans</title>
<meta name="viewport" content="width=device-width">
<style>
  body { margin: 0; font: 16px/1.5 sans-serif; background: #fff }
  main { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; padding: 16px }
  @media (max-width: 800px) { main { grid-template-columns: 1fr } }
  .card { border: 1px solid #ccc; border-radius: 10px; padding: 16px; height: 150px }
  @media (prefers-color-scheme: light) { body { background: rgb(250, 240, 200) } }
  .far { position: absolute; left: 0; top: 700px; width: 100% }
  @media (min-height: 900px) { .far { top: 960px } }
</style>
<main>
  <section class="card plus"><h2>Plus</h2><button id="plus" type="button">Choose Plus</button></section>
  <section class="card pro"><h2>Pro</h2><button id="pro" type="button">Choose Pro</button></section>
  <section class="card max"><h2>Max</h2><label>Coupon <input id="coupon"></label></section>
</main>
<div class="far"><button id="far" type="button">At the far end</button></div>
<script>
  window.seen = []
  for (const type of ["click", "keydown"])
    window.addEventListener(type, (event) => window.seen.push(type + ":" + (event.target.id || event.key)), true)
  console.log("cart token=${SECRET} loaded")
  document.querySelector("#plus").addEventListener("click", () => {
    fetch("/missing?token=${SECRET}")
    setTimeout(() => { throw new TypeError("total is undefined") })
  })
</script>`
const server = (port: number) => `import { createServer } from "node:http"
createServer((request, response) => {
  const found = new URL(request.url, "http://localhost").pathname === "/"
  console.log(\`GET \${request.url} \${found ? 200 : 404}\`)
  response.writeHead(found ? 200 : 404, { "content-type": "text/html", "access-control-allow-origin": "*" })
  response.end(found ? ${JSON.stringify(PAGE)} : "")
}).listen(${port}, "0.0.0.0", () => {
  console.log("ready on http://localhost:${port}/")
  console.log("DATABASE_PASSWORD=${SECRET}")
})
`

// A test's server runs until the engine ends, so each has a port of its own.
const state: { desktop?: Desktop; port: number } = { port: 45_872 }

test.beforeAll(async () => {
  state.desktop = await startDesktop()
  await restartEngine({
    env: {
      VECTOR_BROWSER_BRIDGE_URL: state.desktop.bridge.url,
      VECTOR_BROWSER_BRIDGE_TOKEN: state.desktop.bridge.token,
    },
    config: {
      provider: {
        scripted: {
          models: { "test-model": { attachment: true, modalities: { input: ["text", "image"], output: ["text"] } } },
        },
      },
    },
  })
})

test.afterAll(async () => {
  await restartEngine()
  await state.desktop?.stop()
})

const desktop = () => state.desktop!
const browser = (page: Page) => page.locator("[data-vxs-browser]")
const button = (page: Page, name: string) => browser(page).getByRole("button", { name, exact: true })
const tab = (page: Page, name: RegExp) => browser(page).getByRole("tab", { name })
/** The size the page is laid out at. */
const size = () => desktop().page<number[]>("[innerWidth, innerHeight]")
const place = async () => (await desktop().view()).bounds
const seen = () => desktop().page<string[]>("window.seen")

/** The page of a repository's dev server, started from the browser beside a session, and its size there. */
async function openShop(page: Page, model: ModelServer) {
  const port = (state.port += 1)
  const project = await newProject("shop")
  await writeFile(
    path.join(project, "package.json"),
    JSON.stringify({ name: "shop", scripts: { dev: `node server.mjs --port ${port}` } }),
  )
  await writeFile(path.join(project, "server.mjs"), server(port))
  const preload = await installPreload(page, desktop())
  await model.text("Ready.")
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Get ready")
  await waitForReply(page, "Ready.")
  await preload.enable()
  await openPreview(page)
  await browser(page)
    .getByRole("button", { name: /^Start shop/ })
    .first()
    .click()
  await expect(browser(page).getByText(`Plans · localhost:${port}`)).toBeVisible({ timeout: 40_000 })
  const room = (await place())!
  await expect.poll(size).toEqual([room.width, room.height])
  return { port, room, preload }
}

async function openInspect(page: Page) {
  await button(page, "More").click()
  await page.getByRole("menuitem", { name: "Inspect device sizes and console" }).click()
  // A page opened in Inspect is a phone at first.
  await expect.poll(size).toEqual([375, 812])
}

/** One use of the browser by the agent, and what the model was told of it. */
async function agent(page: Page, model: ModelServer, name: string, input: Record<string, unknown>) {
  await model.queue({ tools: [{ name: "browser", input }] }, { text: `Did ${name}.` })
  await sendPrompt(page, `Please ${name}`)
  await waitForReply(page, `Did ${name}.`)
  return textOf(messagesOf((await model.chats()).at(-1)!.body).at(-1)!)
}

async function goTo(page: Page, url: string) {
  const address = browser(page).getByRole("textbox", { name: "Browser address" })
  await address.fill(url)
  await address.press("Enter")
  await expect.poll(() => desktop().page<string>("location.href")).toBe(url)
}

test("a page is laid out as a phone and a tablet, the agent's clicks and typing land on it, and it ends with Inspect", async ({
  page,
  model,
}) => {
  test.setTimeout(180_000)
  const shop = await openShop(page, model)
  await openInspect(page)
  await button(page, "Tablet 768").click()
  await expect.poll(size).toEqual([768, 1024])
  await button(page, "Rotate").click()
  await expect.poll(size).toEqual([1024, 768])
  await button(page, "Phone 375").click()
  await expect.poll(size).toEqual([375, 812])
  // It is drawn smaller than it is laid out, inside the panel.
  const drawn = (await place())!
  expect(drawn.width).toBeLessThan(375)
  expect(drawn.width / drawn.height).toBeCloseTo(375 / 812, 1)

  // One near the end of the page, where a click that did not count the scale would miss.
  await agent(page, model, "press the far one", { action: "click", selector: "#far" })
  expect(await seen()).toEqual(["click:far"])
  await agent(page, model, "type the code", { action: "type", selector: "#coupon", text: "SAVE10" })
  expect(await desktop().page("document.querySelector('#coupon').value")).toBe("SAVE10")
  expect(await agent(page, model, "read it", { action: "observe" })).toContain("viewport=375x812")

  // Another page, another tab and a private one are shown as the same device.
  await button(page, "Reload page").click()
  await expect.poll(async () => (await seen()).length).toBe(0)
  await expect.poll(size).toEqual([375, 812])
  await goTo(page, `http://127.0.0.1:${shop.port}/`)
  await expect.poll(size).toEqual([375, 812])
  await button(page, "New tab").click()
  await goTo(page, `http://localhost:${shop.port}/?second`)
  await expect.poll(size).toEqual([375, 812])
  await tab(page, /127\.0\.0\.1/).click()
  await expect.poll(() => desktop().page<string>("location.host")).toBe(`127.0.0.1:${shop.port}`)
  await expect.poll(size).toEqual([375, 812])
  await button(page, "Share this page with Vector").click()
  await expect(button(page, "Pick an element")).toBeDisabled()
  await expect.poll(size).toEqual([375, 812])
  await button(page, "Share this page with Vector").click()
  await expect(button(page, "Pick an element")).toBeEnabled()

  // Without the panel the page is no phone.
  await button(page, "Close browser").click()
  await expect(browser(page)).toHaveCount(0)
  expect(await agent(page, model, "read it again", { action: "observe" })).toContain("viewport=1280x800")
  await openPreview(page)
  await expect.poll(size).toEqual([375, 812])
  await button(page, "Inspect").click()
  await expect.poll(place).toEqual(shop.room)
  await expect.poll(size).toEqual([shop.room.width, shop.room.height])
  await tab(page, /localhost/).click()
  await expect.poll(() => desktop().page<string>("location.search")).toBe("?second")
  await expect.poll(size).toEqual([shop.room.width, shop.room.height])
})

test("an element, a console line and a server line go to the chat, and no secret does", async ({ page, model }) => {
  test.setTimeout(120_000)
  await openShop(page, model)
  await openInspect(page)
  await button(page, "Pick an element").click()
  await expect(browser(page).getByRole("button", { name: "Done", exact: true })).toBeVisible()
  const note = page.getByRole("textbox", { name: "Note for this pick" })
  // The picker comes onto the page a moment after its bar, which also takes room from the page.
  await expect(async () => {
    const at = await desktop().page<{ x: number; y: number }>(
      "(({ left, bottom }) => ({ x: left + 12, y: bottom - 12 }))(document.querySelector('.max').getBoundingClientRect())",
    )
    const scale = (await place())!.width / 375
    const point = { x: Math.round(at.x * scale), y: Math.round(at.y * scale) }
    await desktop().input([
      { type: "mouseMove", ...point },
      { type: "mouseDown", ...point, button: "left", clickCount: 1 },
      { type: "mouseUp", ...point, button: "left", clickCount: 1 },
    ])
    await expect(note).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  await note.fill("Make it wider")
  await page.keyboard.press("Enter")
  await browser(page).getByRole("button", { name: "Done", exact: true }).click()

  const row = (text: string) => browser(page).getByRole("listitem").filter({ hasText: text }).last()
  const send = async (text: string) => {
    await row(text).hover()
    await row(text).getByRole("button", { name: "Send to chat" }).click()
  }
  await send("cart token=[REDACTED] loaded")
  await tab(page, /^Server log/).click()
  await expect(row("ready on")).toBeVisible()
  await expect(row("DATABASE_PASSWORD=[REDACTED]")).toHaveCount(1)
  // npm draws a sign that turns before the server's own lines, and wipes it.
  expect(await browser(page).getByRole("listitem").allInnerTexts()).not.toContainEqual(expect.stringMatching(/[⠀-⣿]/))
  await send("GET / 200")
  await expect(page.locator("body")).not.toContainText(SECRET)

  await expect(composer(page)).toBeVisible()
  await model.text("Widened.")
  await sendPrompt(page, "Do this")
  await waitForReply(page, "Widened.")
  const request = JSON.stringify((await model.chats()).at(-1)!.body)
  expect(request).toContain("Selector: section.max")
  expect(request).toContain("in a 375 × 812 viewport")
  expect(request).toContain("The user's note: Make it wider")
  expect(request).toContain("Message: cart token=[REDACTED] loaded")
  expect(request).toContain("Line: GET / 200")
  expect(request).not.toContain(SECRET)
})

test("a page stays the device it is shown as through a crash, developer tools and a reload of the app", async ({
  page,
  model,
}) => {
  test.setTimeout(120_000)
  const shop = await openShop(page, model)
  await openInspect(page)
  await desktop().devtools(true)
  await expect.poll(size).toEqual([375, 812])
  await desktop().devtools(false)
  await expect.poll(size).toEqual([375, 812])
  await agent(page, model, "press the far one", { action: "click", selector: "#far" })
  expect(await seen()).toEqual(["click:far"])

  await desktop().crash()
  await expect(page.getByText("This page stopped working")).toBeVisible()
  await button(page, "Reload page").click()
  await expect.poll(() => size().catch(() => [])).toEqual([375, 812])

  await page.reload()
  await expect(composer(page)).toBeVisible()
  await shop.preload.enable()
  await button(page, "Close browser").click()
  // The app starts without Inspect, and the page has its own size again.
  await openPreview(page)
  await expect.poll(size).toEqual([shop.room.width, shop.room.height])
})

test("a page follows light in Inspect alone, through a reload and in another tab, until it is switched off", async ({
  page,
  model,
}) => {
  test.setTimeout(120_000)
  const shop = await openShop(page, model)
  /** What the page's media query says, and what the page draws for it. */
  const look = () =>
    desktop().page<unknown[]>(
      "[matchMedia('(prefers-color-scheme: light)').matches, getComputedStyle(document.body).backgroundColor]",
    )
  const [light, dark] = [
    [true, "rgb(250, 240, 200)"],
    [false, "rgb(255, 255, 255)"],
  ]
  const turn = async (on: boolean) => {
    await button(page, "More").click()
    const row = page.getByRole("menuitemcheckbox", { name: "Show the page in light" })
    await expect(row).toHaveAttribute("aria-checked", String(!on))
    await row.click()
    await expect(row).toHaveAttribute("aria-checked", String(on))
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
  }
  await desktop().dark(true)
  await expect.poll(look).toEqual(dark)
  await openInspect(page)
  expect(await look()).toEqual(dark)

  await turn(true)
  await expect.poll(look).toEqual(light)
  await desktop().page("window.before = true")
  await button(page, "Reload page").click()
  await expect.poll(() => desktop().page("window.before === undefined")).toBe(true)
  expect(await look()).toEqual(light)

  // A tab opened after it, and the first one again.
  await button(page, "New tab").click()
  await goTo(page, `http://127.0.0.1:${shop.port}/`)
  await expect.poll(look).toEqual(light)
  await tab(page, /localhost/).click()
  await expect.poll(() => desktop().page<string>("location.hostname")).toBe("localhost")
  await expect.poll(look).toEqual(light)

  await turn(false)
  await expect.poll(look).toEqual(dark)
  await tab(page, /127\.0\.0\.1/).click()
  await expect.poll(() => desktop().page<string>("location.hostname")).toBe("127.0.0.1")
  await expect.poll(look).toEqual(dark)

  // It ends with Inspect, and is there again with it.
  await turn(true)
  await expect.poll(look).toEqual(light)
  await button(page, "Inspect").click()
  await expect.poll(look).toEqual(dark)
  await button(page, "More").click()
  await page.getByRole("menuitem", { name: "Inspect device sizes and console" }).click()
  await expect.poll(look).toEqual(light)
  await desktop().dark(false)
})
