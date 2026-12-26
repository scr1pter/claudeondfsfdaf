import { expect, test, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/SessionCostReadout"
const sessionID = "ses_session_cost_readout"
const project = { id: "project-session-cost-readout", worktree: directory, vcs: "git", name: "Session cost readout" }
const tokens = { input: 4000, output: 600, reasoning: 0, cache: { read: 0, write: 0 } }

// The alpha a computed color ends with; an opaque color has none.
const alpha = (color: string) => {
  const parts = color.match(/[\d.]+/g) ?? []
  return color.startsWith("color(") ? Number(parts.at(-1)) : parts.length > 3 ? Number(parts[3]) : 1
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("the session cost pill is muted with a faint fill", async ({ page }) => {
    await openSession(page)
    const readout = page.locator('[data-component="session-cost-readout"]')
    await expect(readout).toBeVisible()
    const style = await readout.evaluate((element) => ({
      text: getComputedStyle(element).color,
      background: getComputedStyle(element).backgroundColor,
    }))
    // white/* utilities resolved to nothing here: full-brightness text and no fill.
    expect(alpha(style.text), style.text).toBeLessThan(0.7)
    expect(alpha(style.background), style.background).toBeGreaterThan(0)
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("the ring under the typing bar has the price behind its share, both in quiet words with no box", async ({
    page,
  }) => {
    await openSession(page)
    const ring = page.getByRole("button", { name: "View context usage", exact: true })
    await expect(ring).toHaveAccessibleDescription(/Session usage: \$0\.05$/)
    await expect(ring.locator('[data-vxs-part="usage-price"]')).toHaveText("$0.05")
    const style = await ring.evaluate((element) => ({
      text: getComputedStyle(element).color,
      price: getComputedStyle(element.querySelector('[data-vxs-part="usage-price"]')!).color,
      background: getComputedStyle(element).backgroundColor,
      border: getComputedStyle(element).borderTopWidth,
      page: getComputedStyle(element.closest('[data-component="vxs-chip-row"]')!).color,
    }))
    // A color that does not resolve falls back to the row's own full-brightness text.
    expect(style.text).toBe("rgb(149, 146, 156)")
    expect(style.price).toBe(style.text)
    expect(style.page).not.toBe(style.text)
    expect(alpha(style.background), style.background).toBe(0)
    expect(style.border).toBe("0px")
    // What a session costs stays in sight in a narrow window too.
    await page.setViewportSize({ width: 760, height: 800 })
    await expect(ring.locator('[data-vxs-part="usage-price"]')).toBeVisible()
  })

  test("a chat on a free model has no word behind the ring's share, and its card says that it is free", async ({
    page,
  }) => {
    await openSession(page, { providerID: "openrouter", modelID: "maker/text:free" }, 0)
    const ring = page.getByRole("button", { name: "View context usage", exact: true })
    await expect(ring).toHaveAccessibleDescription(/Session usage: free$/)
    await expect(ring.locator('[data-vxs-part="usage-price"]')).toHaveCount(0)
    await ring.hover()
    await expect(page.locator('[data-vxs-part="ring-tip"]')).toContainText("Session costfree")
  })
})

async function openSession(page: Page, model = { providerID: "anthropic", modelID: "maker/text" }, cost = 0.05) {
  await mockVectorServer(page, {
    directory,
    project,
    // The model that costs nothing is known by its prices.
    provider: {
      all: [
        {
          id: "openrouter",
          name: "OpenRouter",
          models: {
            "maker/text:free": {
              id: "maker/text:free",
              name: "Maker text",
              limit: { context: 200_000 },
              cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
            },
          },
        },
      ],
      connected: ["openrouter"],
      default: { openrouter: "maker/text:free" },
    },
    sessions: [
      {
        id: sessionID,
        title: "Session cost readout",
        directory,
        projectID: project.id,
        time: { created: 1, updated: 1 },
        cost,
        tokens,
      },
    ],
    pageMessages: () => ({
      items: [
        {
          info: { id: "msg_u", role: "user", sessionID, agent: "build", model, time: { created: 1 } },
          parts: [{ id: "p_u", messageID: "msg_u", sessionID, type: "text", text: "Fix the total" }],
        },
        {
          info: {
            id: "msg_a",
            role: "assistant",
            sessionID,
            parentID: "msg_u",
            agent: "build",
            mode: "build",
            ...model,
            time: { created: 2, completed: 3 },
            path: { cwd: directory, root: directory },
            cost,
            tokens,
            finish: "stop",
          },
          parts: [{ id: "p_a", messageID: "msg_a", sessionID, type: "text", text: "Done." }],
        },
      ],
    }),
  })
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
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
  await expectSessionTitle(page, "Session cost readout")
}
