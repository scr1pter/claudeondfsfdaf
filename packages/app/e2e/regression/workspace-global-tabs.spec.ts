import { expect, test, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/NoGlobalTabs"
const sessionID = "ses_no_global_tabs"

/** Opens a session with a tab saved by the retired strip. */
async function open(page: Page) {
  await mockVectorServer(page, {
    directory,
    project: { id: "project-no-global-tabs", worktree: directory, vcs: "git", name: "No Global Tabs" },
    provider: { all: [], connected: [], default: {} },
    sessions: [
      {
        id: sessionID,
        title: "No global tabs regression",
        directory,
        projectID: "project-no-global-tabs",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript(
    ({ projectDirectory, session }) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: projectDirectory, expanded: true }] },
          lastProject: { local: projectDirectory },
        }),
      )
      localStorage.setItem(
        "vector.window.browser.dat:tabs",
        JSON.stringify([{ type: "session", server: "local", sessionId: session }]),
      )
    },
    { projectDirectory: directory, session: sessionID },
  )

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, "No global tabs regression")
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("the redesigned workspace never renders the retired global session strip", async ({ page }, testInfo) => {
    await open(page)
    await expect(page.locator("[data-vector-shell]")).toBeVisible()
    await expect(page.locator('[data-slot="titlebar-tabs"], [data-titlebar-tab-slot]')).toHaveCount(0)

    const typography = await page.locator("[data-vector-shell]").evaluate((shell) => {
      const style = (selector: string) => getComputedStyle(shell.querySelector(selector)!)
      return {
        family: getComputedStyle(shell).fontFamily,
        navSize: style("[data-vector-nav-item]").fontSize,
        navColor: style("[data-vector-nav-item]").color,
        titleSize: style("[data-vector-session-title]").fontSize,
        titleWeight: style("[data-vector-session-title]").fontWeight,
        titleColor: style("[data-vector-session-title]").color,
        composerSize: style('[data-component="prompt-input"]').fontSize,
      }
    })
    expect(typography.family).toContain("-apple-system")
    expect(typography).toMatchObject({
      navSize: "13px",
      navColor: "rgb(168, 168, 168)",
      titleSize: "14px",
      titleWeight: "500",
      titleColor: "rgb(232, 232, 232)",
      composerSize: "15px",
    })
    await page.screenshot({ path: testInfo.outputPath("workspace-without-global-tabs.png") })
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("the workspace never renders the retired global session strip", async ({ page }, testInfo) => {
    await open(page)
    const sidebar = page.getByRole("navigation", { name: "Vector sidebar", exact: true })
    await expect(sidebar).toBeVisible()
    await expect(page.locator('[data-slot="titlebar-tabs"], [data-titlebar-tab-slot]')).toHaveCount(0)
    // The session has one title, in the header; no strip repeats it.
    await expect(page.locator("[data-vector-session-title]")).toHaveCount(1)

    const style = (selector: string) =>
      page
        .locator(selector)
        .filter({ visible: true })
        .first()
        .evaluate((element) => {
          const computed = getComputedStyle(element)
          return {
            family: computed.fontFamily,
            size: computed.fontSize,
            weight: computed.fontWeight,
            color: computed.color,
          }
        })
    const system = { family: expect.stringContaining("-apple-system") }
    expect(await style('[data-vxs-part="sidebar-verbs"] [data-slot="label"]')).toEqual({
      ...system,
      size: "14px",
      weight: "400",
      color: "rgb(189, 187, 196)",
    })
    expect(await style("[data-vector-session-title]")).toEqual({
      ...system,
      size: "13px",
      weight: "500",
      color: "rgb(236, 235, 239)",
    })
    expect(await style('[data-component="prompt-input"]')).toEqual({
      ...system,
      size: "14.5px",
      weight: "400",
      color: "rgb(236, 235, 239)",
    })
    await page.screenshot({ path: testInfo.outputPath("workspace-without-global-tabs.png") })
  })
})
