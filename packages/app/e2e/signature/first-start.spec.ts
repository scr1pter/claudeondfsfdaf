// The first start after the update that brings the new design (U55): which design opens, from the first frame, for every
// kind of settings file and first-paint mirror a person can have. The app itself, with nothing pinned.
// Run: bunx playwright test e2e/signature/first-start.spec.ts
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/new-session"
import { SETTINGS_KEY, SIGNATURE_MIRROR_KEY } from "./flag"

type Profile = {
  settings?: { general: object; shell?: { signature?: boolean; signatureChoice?: boolean } }
  mirror?: "0" | "1"
}
type Window = { __shells: (string | null)[] }

/** Opens the app with this profile. The values are written once, so a reload has what the app itself saved. */
async function start(page: Page, profile: Profile) {
  const setup = scenario({ first: true })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.addInitScript(
    (entries) => {
      if (!sessionStorage.getItem("first-start")) {
        sessionStorage.setItem("first-start", "1")
        for (const [key, value] of Object.entries(entries)) if (value !== undefined) localStorage.setItem(key, value)
      }
      const shells: (string | null)[] = []
      Object.assign(window, { __shells: shells })
      const look = () => {
        if (document.body) shells.push(document.documentElement.getAttribute("data-shell"))
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    },
    {
      ...setup.storage,
      [SETTINGS_KEY]: profile.settings && JSON.stringify(profile.settings),
      [SIGNATURE_MIRROR_KEY]: profile.mirror,
    },
  )
  await page.goto("/")
}

/** This design stands, and no frame since the page began was in the other one. */
async function expectDesign(page: Page, design: "new" | "old") {
  const shell = page.locator("[data-vxs-shell]")
  if (design === "new") await expect(shell).toBeVisible()
  if (design === "old") await expect(page.locator("[data-vector-home]")).toBeVisible()
  await expect(page.locator("#vector-launch")).toHaveCount(0)
  await expect(shell).toHaveCount(design === "new" ? 1 : 0)
  expect(await page.evaluate(() => [...new Set((window as unknown as Window).__shells)])).toEqual([
    design === "new" ? "signature" : null,
  ])
}

const choice = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").shell?.signatureChoice, SETTINGS_KEY)

const general = { autoSave: false }

for (const [name, profile] of Object.entries<Profile>({
  "a new person": {},
  "an update from a release, whose settings know no design": { settings: { general } },
  "an update from a build that stored its default, off": { settings: { general, shell: { signature: false } } },
  "someone who turned it on before it was the default": {
    settings: { general, shell: { signature: true } },
    mirror: "1",
  },
  "someone who chose it": { settings: { general, shell: { signatureChoice: true } }, mirror: "1" },
}))
  test(`${name}: the new design from the first frame, and again at the next start`, async ({ page }) => {
    await start(page, profile)
    await expectDesign(page, "new")
    // Only a person's own choice is saved as one.
    expect(await choice(page)).toBe(profile.settings?.shell?.signatureChoice)
    await page.reload()
    await expectDesign(page, "new")
  })

test("someone who chose today's design keeps it, from the first frame and at the next start", async ({ page }) => {
  await start(page, { settings: { general, shell: { signatureChoice: false } }, mirror: "0" })
  await expectDesign(page, "old")
  expect(await choice(page)).toBe(false)
  await page.reload()
  await expectDesign(page, "old")
})
