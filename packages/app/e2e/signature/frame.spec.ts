// The Signature frame skeleton (U07): with the flag on, the sidebar column is 300, 52 or 0 and the stage starts at the
// same x; header row 1 is 44 tall with left padding 20 or 12. With the flag off, the old frame is untouched.
// Run: bunx playwright test e2e/signature/frame.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(
  page: Page,
  input: { on: boolean; mode?: "expanded" | "rail" | "hidden"; route?: "session" | "new-session" | "home" },
) {
  const setup = scenario()
  const baseURL = test.info().project.use.baseURL ?? "http://127.0.0.1:3000"
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, baseURL)
  await seedSignature(page, {
    on: input.on,
    storage: { ...setup.storage, ...(input.mode ? { [SIDEBAR_KEY]: JSON.stringify({ mode: input.mode }) } : {}) },
  })
  await page.goto(setup.paths[input.route ?? "session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const geometry = (page: Page) =>
  page.evaluate(() => {
    const nav = document.querySelector("[data-vxs-sidebar]")?.getBoundingClientRect()
    const stage = document.querySelector("[data-vector-main-stage]") as HTMLElement
    const header = document.querySelector("[data-vxs-header]") as HTMLElement | null
    return {
      sidebar: nav ? Math.round(nav.width) : 0,
      stage: Math.round(parseFloat(getComputedStyle(stage).paddingLeft)),
      headerLeft: header ? Math.round(header.getBoundingClientRect().left) : -1,
      headerPadding: header ? getComputedStyle(header).paddingLeft : "",
      headerHeight: header ? Math.round(header.getBoundingClientRect().height) : 0,
    }
  })

for (const [mode, width, padding] of [
  ["expanded", 300, "20px"],
  ["rail", 52, "20px"],
  // Room for the button that brings the sidebar back and the two arrows.
  ["hidden", 0, "108px"],
] as const) {
  for (const route of ["session", "new-session", "home"] as const) {
    test(`flag on, ${mode} on ${route}: column ${width}, header padding ${padding}`, async ({ page }) => {
      await open(page, { on: true, mode, route })
      await expect(page.locator("html")).toHaveAttribute("data-shell", "signature")
      await expect(page.locator("[data-vxs-shell]")).toHaveCount(1)
      await expect(page.locator("[data-vector-shell]")).toHaveCount(0)
      await expect(page.locator("[data-vector-navigation]")).toHaveCount(0)
      await expect(page.locator("[data-vxs-header]")).toBeVisible()
      expect(await geometry(page)).toEqual({
        sidebar: width,
        stage: width,
        headerLeft: width,
        headerPadding: padding,
        headerHeight: 44,
      })
    })
  }
}

test("flag on: ⌘B toggles expanded and hidden, and the choice persists", async ({ page }) => {
  await open(page, { on: true })
  expect((await geometry(page)).sidebar).toBe(300)
  // "mod" follows the page's platform (the device preset may say Windows on a Mac host).
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await page.keyboard.press(`${mod}+b`)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").mode, SIDEBAR_KEY))
    .toBe("hidden")
  await page.getByRole("button", { name: "Show sidebar" }).first().click()
  await expect(page.locator("[data-vxs-sidebar]")).toHaveAttribute("data-mode", "expanded")
})

test("flag on: a closed dialog gives the keyboard back to what opened it, or to the message box", async ({ page }) => {
  await open(page, { on: true })
  // The folder dialog's search: the engine answers a list, here an empty one.
  await page.route(/\/find\/file(?:\?|$)/, (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: [] }),
  )
  const composer = page.locator('[data-component="prompt-input"]')
  await composer.click()
  await page.keyboard.type("/share")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(composer).toBeFocused()

  // What opened this one is gone before it closes.
  const opener = page.locator('[aria-label^="New session on "]').first()
  await opener.focus()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Open a folder…" }).press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await opener.evaluate((element) => element.remove())
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(composer).toBeFocused()
})

test("flag on: a closed dialog gives the keyboard back on a place too", async ({ page }) => {
  await open(page, { on: true })
  await page.goto("/place/settings/providers")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const more = page.getByRole("button", { name: "Show more providers" })
  await more.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(more).toBeFocused()

  // A place has no message box: with the opener gone, the page itself takes the keyboard.
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.locator('[data-u37="more"]').evaluate((element) => element.remove())
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()
})

for (const [name, start] of [
  [
    "closes a dialog",
    async (page: Page) => {
      await page.keyboard.type("/share")
      await page.keyboard.press("Enter")
      await expect(page.getByRole("dialog")).toBeVisible()
    },
  ],
  [
    "closes the search",
    async (page: Page) => {
      await page.keyboard.press("ControlOrMeta+k")
      await expect(page.getByRole("dialog")).toBeVisible()
    },
  ],
  [
    "closes a list of the message box",
    async (page: Page) => {
      await page.keyboard.type("/")
      await expect(page.locator('[data-slash-id="session.share"]')).toBeVisible()
    },
  ],
  [
    "leaves shell mode",
    async (page: Page) => {
      await page.keyboard.type("!")
      await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
    },
  ],
] as const)
  test(`flag on: an Escape held down ${name} and leaves the run alone`, async ({ page }) => {
    await open(page, { on: true })
    const stops: string[] = []
    page.on("request", (request) => {
      if (/\/abort(\?|$)/.test(request.url())) stops.push(request.url())
    })
    await page.goto(`/server/${base64Encode("http://127.0.0.1:4096")}/session/ses_recheck`)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const composer = page.locator('[data-component="prompt-input"]')
    await composer.click()
    await start(page)
    await page.keyboard.down("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(composer).toBeFocused()
    for (const _ of Array(5)) await page.keyboard.down("Escape")
    await page.keyboard.up("Escape")
    await expect(composer).toBeFocused()
    expect(stops).toEqual([])
    // Presses of their own still stop the run.
    await expect(async () => {
      await page.keyboard.press("Escape")
      expect(stops.length).toBeGreaterThan(0)
    }).toPass()
  })

test("flag on: the app's shortcuts wait while a dialog of the new design is open", async ({ page }) => {
  await open(page, { on: true })
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  const from = page.url()
  // One with no hold of its own, opened from a menu.
  const project = page.locator('[data-vxs-part="tree-project"]').first()
  await project.locator('[data-component="vxs-tree-project"]').hover()
  await project.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  await dialog.getByLabel("Name").click()
  // The sidebar, the search palette, Settings and a new session: each would change the page behind the dialog.
  for (const keys of ["b", "k", "Comma", "n"]) await page.keyboard.press(`${mod}+${keys}`)
  // Long enough for the slowest of them to show.
  await page.waitForTimeout(500)
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await expect(dialog).toBeVisible()
  await expect(page.locator("[data-vxs-sidebar]")).toHaveAttribute("data-mode", "expanded")
  expect(page.url()).toBe(from)

  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await page.keyboard.press(`${mod}+b`)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
})

test("flag off: the old frame is unchanged", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator("[data-vector-shell]")).toHaveCount(1)
  await expect(page.locator("[data-vector-navigation]").first()).toBeAttached()
  await expect(page.locator("[data-vxs-shell]")).toHaveCount(0)
  await expect(page.locator("[data-vxs-sidebar], [data-vxs-header]")).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-shell"))).toBe(false)
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-vxs-glass"))).toBe(false)
})

test("flag on: an Escape held down closes a dialog and leaves Settings open", async ({ page }) => {
  await open(page, { on: true })
  await page.goto("/place/settings/providers")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const more = page.getByRole("button", { name: "Show more providers" })
  await more.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.down("Escape")
  await expect(more).toBeFocused()
  for (const _ of Array(5)) await page.keyboard.down("Escape")
  await page.keyboard.up("Escape")
  await expect(more).toBeFocused()
  await expect(page).toHaveURL(/\/place\/settings\/providers$/)

  // The search is a dialog of another kind.
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.down("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  for (const _ of Array(5)) await page.keyboard.down("Escape")
  await page.keyboard.up("Escape")
  await expect(page).toHaveURL(/\/place\/settings\/providers$/)
  // A press of its own still leaves Settings.
  await page.keyboard.press("Escape")
  await expect(page).not.toHaveURL(/\/place\/settings/)
})

for (const system of [false, true])
  test(`flag on: every focus ring is wider with ${system ? "the system's contrast" : "High contrast"}`, async ({
    page,
  }) => {
    if (system) await page.emulateMedia({ contrast: "more" })
    await open(page, { on: true })
    await page.goto("/place/settings/accessibility")
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const toggle = page.getByRole("switch").first()
    await expect(toggle).toBeVisible()
    if (!system) await page.evaluate(() => (document.documentElement.dataset.vectorHighContrast = "true"))
    const ring = () =>
      page.evaluate(() => {
        // A switch draws the ring on its track.
        const focused = document.activeElement!
        const track = focused.closest('[data-component="vxs-switch"]')?.querySelector('[data-slot="control"]')
        const style = getComputedStyle(track ?? focused)
        return `${style.outlineStyle} ${style.outlineWidth}`
      })
    const seen = new Set<string>()
    await page.locator('[data-vxs-settings="content"]').focus()
    for (const _ of Array(12)) {
      await page.keyboard.press("Tab")
      seen.add(await ring())
    }
    expect([...seen].filter((item) => !item.startsWith("none"))).toEqual(["solid 3px"])
  })

test("flag on: a held Escape reaches a terminal's program only when the press began there", async ({ page }) => {
  await open(page, { on: true })
  // A stand-in for the terminal's text field: what it hears is what the program gets.
  await page.evaluate(() => {
    const terminal = document.createElement("div")
    terminal.dataset.component = "terminal"
    const field = terminal.appendChild(document.createElement("textarea"))
    field.setAttribute("aria-label", "Terminal stand-in")
    field.addEventListener("keydown", (event) => {
      if (event.key === "Escape") field.dataset.heard = String(Number(field.dataset.heard ?? 0) + 1)
    })
    document.querySelector("[data-vector-main-stage]")!.append(terminal)
  })
  const field = page.getByRole("textbox", { name: "Terminal stand-in" })
  await field.focus()
  for (const _ of Array(3)) await page.keyboard.down("Escape")
  await page.keyboard.up("Escape")
  await expect(field).toHaveAttribute("data-heard", "3")

  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.down("Escape")
  await expect(field).toBeFocused()
  for (const _ of Array(3)) await page.keyboard.down("Escape")
  await page.keyboard.up("Escape")
  await expect(field).toHaveAttribute("data-heard", "3")
})
