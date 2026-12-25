// "Larger click targets" (Settings, Accessibility) makes every control 42 px high. A box drawn at a set height must grow
// with the control in it: a person who had the setting on before the new design found the words of search fields and
// segmented controls pushed out of their boxes.
// Run: bunx playwright test e2e/signature/larger-targets.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

async function open(page: Page, larger: boolean) {
  const setup = treeScenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    settings: { accessibility: { largerClickTargets: larger } },
    storage: setup.storage,
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator("[data-vxs-sidebar]")).toBeVisible()
}

/** Every control that stands out of the top or bottom of the drawn box around it. */
const outside = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, input:not([type=checkbox], [type=file]), textarea")]
      .filter((control) => control.checkVisibility({ opacityProperty: true }) && control.offsetHeight > 20)
      .flatMap((control) => {
        const box = control.getBoundingClientRect()
        const framed = [control.parentElement, control.parentElement?.parentElement].find((parent) => {
          if (!parent) return false
          const style = getComputedStyle(parent)
          return style.borderTopWidth !== "0px" && style.borderBottomWidth !== "0px"
        })
        if (!framed || /auto|scroll/.test(getComputedStyle(framed).overflowY)) return []
        const frame = framed.getBoundingClientRect()
        if (box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1) return []
        const name = control.getAttribute("aria-label") || control.innerText || control.getAttribute("placeholder")
        return [`${name}: ${Math.round(box.height)} in ${Math.round(frame.height)}`]
      }),
  )

/** How far the middle of a part lies from the middle of what it stands in, in px. */
const offCentre = (part: Locator, whole: Locator) =>
  Promise.all([part.boundingBox(), whole.boundingBox()]).then(([inner, outer]) =>
    Math.abs(inner!.y + inner!.height / 2 - outer!.y - outer!.height / 2),
  )

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings pages" })

for (const larger of [true, false])
  test(`with larger click targets ${larger ? "on" : "off"} every control stays inside its box`, async ({ page }) => {
    await open(page, larger)
    expect.soft(await outside(page), "the window").toEqual([])
    const row = page.locator('[data-component="vxs-tree-row"][aria-current="page"]')
    expect(await offCentre(row.locator('[data-slot="line1"]'), row)).toBeLessThanOrEqual(1)
    await page.keyboard.press("Meta+Comma")
    const rows = nav(page).locator("[data-settings-page]")
    await expect(rows.first()).toBeVisible()
    for (const id of await rows.evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.settingsPage!),
    )) {
      await nav(page).locator(`[data-settings-page="${id}"]`).click()
      await expect(page.locator('[data-vxs-settings="root"]').getByRole("heading", { level: 1 })).toBeVisible()
      expect.soft(await outside(page), id).toEqual([])
    }
    await nav(page).locator('[data-settings-page="memory"]').click()
    const memory = page.locator('[data-brain="search"]')
    expect(await offCentre(memory.locator('[data-part="icon"]'), memory)).toBeLessThanOrEqual(1)
    const search = nav(page).getByRole("searchbox", { name: "Search settings" }).locator("..")
    expect((await search.boundingBox())!.height).toBe(larger ? 44 : 28)
  })
