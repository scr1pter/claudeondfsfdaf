import { expect, test, type Locator, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/AgentLauncherRegression"
const sessionID = "ses_agent_launcher_regression"

// Settings with so many MCP servers on, one switched off, and a plugin when there are any.
async function settings(page: Page, servers: number) {
  const names = Array.from({ length: servers }, (_, index) => `server-number-${index + 1}`)
  await page.route(
    (url) => url.pathname === "/global/config",
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: {
              mcp: Object.fromEntries([
                ...names.map((name) => [name, { type: "remote", url: "https://tools.example" }]),
                ["switched-off", { type: "remote", url: "https://tools.example", enabled: false }],
              ]),
              plugin: servers > 0 ? ["guard"] : [],
            },
            headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          })
        : route.fallback(),
  )
  return names
}

// What an agent in a new workspace goes without, in the launcher's words.
async function goesWithout(page: Page, launcher: Locator, names: string[]) {
  await expect(launcher).toBeVisible()
  await expect(launcher).not.toContainText("switched-off")
  if (names.length === 0) return expect(launcher).not.toContainText("in a new workspace")
  const shown = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ")
  const line = launcher.getByText(
    `Plugins made for normal sessions don’t run in a new workspace, so what they check or refuse does not apply there. Agents in a new workspace can’t use your MCP servers yet: ${shown}.`,
  )
  // Seen as the launcher opens, in a small window too, with the button it is about.
  for (const size of [
    { width: 1280, height: 800 },
    { width: 960, height: 640 },
  ]) {
    await page.setViewportSize(size)
    await expect(line).toBeInViewport({ ratio: 1 })
    await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeInViewport({ ratio: 1 })
    expect(await launcher.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await launcher.screenshot({ path: test.info().outputPath(`goes-without-${size.width}.png`) })
  }
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("the project launcher is a single accessible Vector creation sheet", async ({ page }, testInfo) => {
    await openRepository(page)
    const create = page.getByRole("button", { name: "New workspace", exact: true })
    await expect(create).toHaveCount(1)
    await expect(page.getByRole("button", { name: "Coordinate agents", exact: true })).toHaveCount(0)
    await create.click()

    const launcher = page.getByRole("dialog", { name: "New isolated agent" })
    await expect(launcher).toBeVisible()
    await expect(launcher).toHaveAttribute("aria-modal", "true")
    await expect(launcher.getByRole("button", { name: "One agent" })).toHaveAttribute("aria-pressed", "true")
    await expect(launcher.getByRole("button", { name: "Vector" })).toHaveAttribute("aria-pressed", "true")
    await expect(launcher.getByLabel("Agent instructions")).toBeFocused()

    const appearance = await launcher.evaluate((element) => {
      const style = getComputedStyle(element)
      const field = element.querySelector<HTMLInputElement>("#vector-agent-workspace-name")
      const prompt = element.querySelector<HTMLTextAreaElement>(".vx-launcher__prompt")
      const label = element.querySelector<HTMLElement>(".vx-launcher__section-label")
      return {
        background: style.backgroundImage,
        border: field ? getComputedStyle(field).borderTopStyle : "",
        promptBorder: prompt ? getComputedStyle(prompt).borderTopStyle : "",
        promptOutline: prompt ? getComputedStyle(prompt).outlineStyle : "",
        labelTransform: label ? getComputedStyle(label).textTransform : "",
      }
    })
    expect(appearance.background).toContain("gradient")
    expect(appearance.border).toBe("none")
    expect(appearance.promptBorder).toBe("none")
    expect(appearance.promptOutline).toBe("none")
    expect(appearance.labelTransform).toBe("none")

    await launcher.screenshot({ path: testInfo.outputPath("agent-launcher.png") })
    await page.keyboard.press("Escape")
    await expect(launcher).not.toBeVisible()
    await expect(create).toBeFocused()
  })

  for (const servers of [0, 1, 30])
    test(`the launcher names what an agent goes without, with ${servers} MCP servers on`, async ({ page }) => {
      const names = await openRepository(page, servers)
      await page.getByRole("button", { name: "New workspace", exact: true }).click()
      await goesWithout(page, page.getByRole("dialog", { name: "New isolated agent" }), names)
    })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("the agent launcher is a single accessible Vector dialog", async ({ page }, testInfo) => {
    await openRepository(page)
    // One entry in the "+" menu of the computer, for one agent and for a coordinated run alike.
    const add = page.locator('[data-vxs-part="tree-host"]').getByRole("button", { name: /^New session on/ })
    await expect(add).toHaveCount(1)
    await add.click()
    const create = page.getByRole("menuitem", { name: /^New workspace…/ })
    await expect(create).toHaveCount(1)
    await expect(page.getByRole("menuitem", { name: /Coordinate agents|Coordinated run/ })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Coordinate agents", exact: true })).toHaveCount(0)
    await create.click()

    const launcher = page.getByRole("dialog", { name: "New isolated agent" })
    await expect(launcher).toHaveCount(1)
    await expect(launcher).toBeVisible()
    // Modal: the page behind it is hidden from assistive technology, its "+" button included.
    await expect(add).toHaveCount(0)
    await expect(launcher.getByRole("radio", { name: "One agent", exact: true })).toBeChecked()
    await expect(launcher.getByRole("radio", { name: /^Vector/ })).toBeChecked()
    await expect(launcher.getByLabel("Agent instructions")).toBeFocused()

    // One solid sheet with the design's own fields: nothing of the browser's, and no capitals. The field with the
    // keyboard shows it by its border alone, as the Workflows board draws it (.vx-field:focus-visible).
    await expect(launcher.getByLabel("Agent instructions")).toHaveCSS("border-color", "rgba(182, 159, 247, 0.45)")
    const appearance = await launcher.evaluate((element) => {
      const style = getComputedStyle(element)
      const field = getComputedStyle(element.querySelector("#vector-agent-workspace-name")!)
      const prompt = getComputedStyle(element.querySelector("#vector-agent-launcher-prompt")!)
      return {
        solid: /^rgb\(/.test(style.backgroundColor),
        radius: style.borderTopLeftRadius,
        border: `${field.borderTopWidth} ${field.borderTopStyle}`,
        promptBorder: `${prompt.borderTopWidth} ${prompt.borderTopStyle}`,
        promptOutline: prompt.outlineStyle,
        labelTransform: getComputedStyle(element.querySelector('[data-part="label"]')!).textTransform,
      }
    })
    expect(appearance).toEqual({
      solid: true,
      radius: "12px",
      border: "1px solid",
      promptBorder: "1px solid",
      promptOutline: "none",
      labelTransform: "none",
    })

    // The keyboard stays in it.
    await page.keyboard.press("Shift+Tab")
    await expect(launcher.getByLabel("Workspace name")).toBeFocused()

    await launcher.screenshot({ path: testInfo.outputPath("agent-launcher.png") })
    await page.keyboard.press("Escape")
    await expect(launcher).not.toBeVisible()
    await expect(add).toBeFocused()
  })

  for (const servers of [0, 1, 30])
    test(`the launcher names what an agent goes without, with ${servers} MCP servers on`, async ({ page }) => {
      const names = await openRepository(page, servers)
      await page.keyboard.press("ControlOrMeta+Shift+W")
      await goesWithout(page, page.getByRole("dialog", { name: "New isolated agent" }), names)
    })
})

async function openRepository(page: Page, servers = 0) {
  await mockVectorServer(page, {
    directory,
    project: { id: "project-agent-launcher", worktree: directory, vcs: "git", name: "Agent Launcher" },
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          models: {
            "launcher-model": {
              id: "launcher-model",
              name: "Launcher Model",
              limit: { context: 200_000 },
            },
          },
        },
      ],
      connected: ["anthropic"],
      default: { providerID: "anthropic", modelID: "launcher-model" },
    },
    sessions: [
      {
        id: sessionID,
        title: "Agent launcher regression",
        directory,
        projectID: "project-agent-launcher",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  const names = await settings(page, servers)
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, directory)

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, "Agent launcher regression")
  await expect(page.locator('[data-slot="titlebar-tabs"]')).toHaveCount(0)
  return names
}
