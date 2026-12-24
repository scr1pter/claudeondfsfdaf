import { expect, test } from "../utils/test"
import { closeSettings, openSettings } from "../utils/app"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/SettingsServerMenu"
const sessionID = "ses_settings_server_menu"
const project = { id: "project-settings-server-menu", worktree: directory, vcs: "git", name: "Server menu" }
const second = "127.0.0.1:4197"

test("a server's menu in full-screen Settings opens above Settings and deletes the server", async ({ page }) => {
  await mockVectorServer(page, {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    sessions: [
      {
        id: sessionID,
        title: "Server menu regression",
        directory,
        projectID: project.id,
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript(
    (setup) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          list: [`http://${setup.second}`],
          projects: { local: [{ worktree: setup.directory, expanded: true }] },
          lastProject: { local: setup.directory },
        }),
      )
    },
    { directory, second },
  )

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, "Server menu regression")
  const settings = await openSettings(page, "Environment & servers")
  const row = settings.locator(".settings-v2-servers-row").filter({ hasText: second })
  await expect(row).toBeVisible()

  await row.getByRole("button", { name: "More options" }).click()
  const remove = page.getByRole("menuitem", { name: "Delete" })
  await expect(remove).toBeVisible()
  expect(
    await remove.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
    }),
  ).toBe(true)
  await remove.click()
  await expect(row).toHaveCount(0)
})

for (const inside of [true, false])
  test(`g4 probe removed server ${inside ? "from its session" : "from a draft"}`, async ({ page }, info) => {
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    const config = {
      directory,
      project,
      provider: { all: [], connected: [], default: {} },
      sessions: [
        {
          id: sessionID,
          title: "Server menu regression",
          directory,
          projectID: project.id,
          time: { created: 1, updated: 1 },
        },
      ],
      pageMessages: () => ({ items: [] }),
    }
    await mockVectorServer(page, { ...config, serverPort: "4197" } as never)
    await mockVectorServer(page, config)
    await page.addInitScript(
      (setup) => {
        localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
        if (localStorage.getItem("vector.global.dat:server")) return
        localStorage.setItem(
          "vector.global.dat:server",
          JSON.stringify({
            list: [`http://${setup.second}`],
            projects: { local: [{ worktree: setup.directory, expanded: true }] },
            lastProject: { local: setup.directory },
          }),
        )
      },
      { directory, second },
    )
    const log: string[] = []
    const look = async (what: string) =>
      log.push(
        `${what}: ${page.url().replace(/^https?:..[^/]*/, "")} | ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 600)} | errors ${JSON.stringify(errors)}`,
      )
    await page.goto(`/server/${base64Encode(`http://${second}`)}/session/${sessionID}`)
    await expectSessionTitle(page, "Server menu regression")
    await look("on the second server's session")
    const settings = await openSettings(page, "Environment & servers")
    const row = settings.locator(".settings-v2-servers-row").filter({ hasText: second })
    await row.getByRole("button", { name: "More options" }).click()
    await page.getByRole("menuitem", { name: "Delete" }).click()
    await page.waitForTimeout(1000)
    await look("server deleted")
    await page.screenshot({ path: info.outputPath("deleted.png") })
    if (inside) {
      await page.keyboard.press("Escape")
      await page.waitForTimeout(500)
      await look(
        `first Escape, dialogs ${await page.locator(".settings-v2-workspace").count()}, focus ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`,
      )
      await closeSettings(page)
    } else
      await page.evaluate(() => {
        history.pushState({}, "", "/place/%E0%A4%A")
        dispatchEvent(new PopStateEvent("popstate"))
      })
    await page.waitForTimeout(1000)
    await look(inside ? "Escape" : "bad place address")
    await page.waitForTimeout(1500)
    await look("end")
    await page.screenshot({ path: info.outputPath("end.png") })
    await (await import("node:fs/promises")).writeFile(info.outputPath("probe.txt"), log.join("\n\n"))
  })
