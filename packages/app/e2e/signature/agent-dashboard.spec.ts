// The Agent Dashboard in the Signature shell (U25A): every control of the board and the list, the filters, the review of
// a workspace, and what today's dashboard also does. The desktop bridge, the engine and the reviews are stand-ins.
// Run: bunx playwright test e2e/signature/agent-dashboard.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { NOW } from "../tools/signature-scenarios/base"
import scenario, { ASK, json, RUN, type AgentDashboardOptions } from "../tools/signature-scenarios/agent-dashboard"
import { installScenario } from "../tools/signature-scenarios/base"
import states from "../tools/signature-states/AgentDashboard"
import { SIDEBAR_KEY, stateFor } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Setup = { width?: number; sidebar?: number; route?: (page: Page) => Promise<unknown> }

async function open(page: Page, options: AgentDashboardOptions = {}, setup: Setup = {}) {
  const data = scenario(options)
  const state = stateFor(states, options.empty ? { view: "empty" } : {})
  await page.setViewportSize({ width: setup.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, data, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await setup.route?.(page)
  await seedSignature(page, {
    storage: {
      ...data.storage,
      ...state.storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: setup.sidebar ?? 383 }),
    },
  })
  await page.goto(data.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await visit(page)
}

async function visit(page: Page) {
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await page.locator('[data-tour="nav-agent-dashboard"]').click()
  await expect(dashboard(page)).toBeVisible()
}

const dashboard = (page: Page) => page.locator('[data-vxs-agents="root"]')
const card = (page: Page, id: string) => dashboard(page).locator(`[data-agent="${id}"]`)
const shown = (page: Page) =>
  dashboard(page)
    .locator("[data-agent]")
    .evaluateAll((list) => list.map((item) => item.getAttribute("data-agent")))
const chip = (page: Page, name: string) => dashboard(page).getByRole("button", { name: new RegExp(`^${name} filter`) })
const review = (page: Page) => dashboard(page).getByRole("region", { name: "Vectorscope workspace review" })

test.describe("the board and the list", () => {
  test("the columns, the counts and the conflict come from the records", async ({ page }) => {
    await open(page)
    await expect(dashboard(page).locator('[data-slot="counts"]')).toHaveText(/3 running\s*·\s*2 need you\s*·\s*3 done/)
    await expect(dashboard(page).getByRole("region", { name: "Running, 3" })).toBeVisible()
    await expect(dashboard(page).getByRole("region", { name: "Needs you, 2" })).toBeVisible()
    await expect(dashboard(page).getByRole("region", { name: "Done, 3" })).toBeVisible()
    await expect(dashboard(page).getByRole("region", { name: "File conflicts" })).toContainText(
      "menu.tsx · Swarm worker 2, Recheck keyboard focus across menu reads",
    )
    await expect(page.getByRole("button", { name: "Open Fix Codium P8 CI, Needs you", exact: true })).toBeVisible()
    await expect(card(page, "pw_swarm2").getByRole("progressbar")).toHaveAttribute("aria-valuenow", "45")
    // No review strip while the engine offers none.
    await expect(review(page)).toHaveCount(0)
  })

  test("List shows the same agents and Board goes back, also by key", async ({ page }) => {
    await open(page)
    const before = await shown(page)
    await dashboard(page).getByRole("button", { name: "List", exact: true }).click()
    const list = dashboard(page).getByRole("list", { name: "Agent list" })
    await expect(list.getByRole("listitem")).toHaveCount(8)
    expect(await shown(page)).toEqual(before)
    await dashboard(page).getByRole("button", { name: "List", exact: true }).press("ArrowLeft")
    await page.keyboard.press("Enter")
    await expect(dashboard(page).getByRole("group", { name: "Agent board" })).toBeVisible()
  })

  for (const [name, layout] of [
    ["card", "Board"],
    ["list row", "List"],
  ])
    test(`a click on a ${name} opens the agent's session in the new design, never today's workspace view`, async ({
      page,
    }) => {
      await open(page)
      await dashboard(page).getByRole("button", { name: layout, exact: true }).click()
      const agent = card(page, "pw_installer")
      await expect(agent).toHaveAttribute("data-vxs-agents", layout === "List" ? "row" : "card")
      // Today's view must not flash by on the way either.
      await page.evaluate(() => {
        const seen = { today: false }
        Object.assign(window, { seen })
        new MutationObserver(() => {
          if (document.querySelector("section.vector-agent-workspace")) seen.today = true
        }).observe(document.body, { childList: true, subtree: true })
      })
      await agent.click()
      await expect(page).toHaveURL(/\/place\/agent-dashboard\/pw_installer$/)
      await expect(page.locator('[data-vxs-agent="session"]')).toBeVisible()
      await expect(page.locator('[data-vxs-agent="session"]')).toContainText("Shorten Windows installer progress copy")
      expect(await page.evaluate(() => (window as unknown as { seen: { today: boolean } }).seen.today)).toBe(false)
    })

  test("leaving an agent's session keeps the dashboard's view and filters", async ({ page }) => {
    await open(page)
    await card(page, "pw_installer").click()
    await expect(page).toHaveURL(/\/place\/agent-dashboard\/pw_installer$/)
    await expect(page.locator('[data-vxs-agent="session"]')).toBeVisible()
    // Escape in the message box leaves the box first, so a draft is not lost.
    await page.locator('[data-vxs-agent="session"] textarea').click()
    await page.keyboard.press("Escape")
    await expect(page).toHaveURL(/pw_installer$/)
    await page.keyboard.press("Escape")
    await expect(card(page, "pw_installer")).toBeFocused()

    await dashboard(page).getByRole("button", { name: "List", exact: true }).click()
    await dashboard(page).getByRole("searchbox").fill("installer")
    await expect.poll(() => shown(page)).toEqual(["pw_installer"])
    await card(page, "pw_installer").click()
    await expect(page.locator('[data-vxs-agent="session"]')).toBeVisible()
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(page).toHaveURL(/\/place\/agent-dashboard\/pw_installer\?view=changes$/)
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(page).toHaveURL(/pw_installer$/)
    await page.keyboard.press("Escape")
    await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
    await expect(dashboard(page).getByRole("list", { name: "Agent list" })).toBeVisible()
    await expect(dashboard(page).getByRole("searchbox")).toHaveValue("installer")
    await expect.poll(() => shown(page)).toEqual(["pw_installer"])
    await expect(card(page, "pw_installer")).toBeFocused()

    // Closing goes to where the dashboard was opened from, not back into the agent; opened again, it starts afresh.
    await dashboard(page).getByRole("button", { name: "Close Agent Dashboard" }).click()
    await expect(page).toHaveURL(/\/session\/ses_warn/)
    await visit(page)
    await expect(dashboard(page).getByRole("searchbox")).toHaveValue("")
    await expect(dashboard(page).getByRole("group", { name: "Agent board" })).toBeVisible()
  })

  test("the page of one agent is reached by its address", async ({ page }) => {
    await open(page)
    await dashboard(page).getByRole("button", { name: "List", exact: true }).click()
    await page.evaluate(() => {
      history.pushState(null, "", "/place/agent-dashboard/pw_installer")
      window.dispatchEvent(new PopStateEvent("popstate"))
    })
    await expect(page.locator('[data-vxs-agent="session"]')).toBeVisible()
    await expect(page).toHaveURL(/\/place\/agent-dashboard\/pw_installer$/)
  })

  test("a card keeps the focus while the workspaces are read again", async ({ page }) => {
    await open(page)
    await card(page, "pw_recheck").focus()
    await page.waitForTimeout(6_000)
    await expect(card(page, "pw_recheck")).toBeFocused()
  })
})

test.describe("search and filters", () => {
  test("search narrows the agents, the summary and the messages, and Clear brings them back", async ({ page }) => {
    await open(page)
    await dashboard(page).getByRole("searchbox", { name: "Search agents" }).fill("packaging")
    expect(await shown(page)).toEqual(["cloud:sample-0", "pw_packaging"])
    await expect(dashboard(page)).toContainText("2 agents")
    await expect(dashboard(page).getByRole("region", { name: "File conflicts" })).toHaveCount(0)
    await expect(dashboard(page).getByRole("region", { name: "Messages between agents" })).toHaveCount(0)
    await dashboard(page).getByRole("searchbox").fill("nobody works on this")
    await expect(dashboard(page)).toContainText("No matching agents")
    await dashboard(page).getByRole("button", { name: "Clear", exact: true }).click()
    await expect(dashboard(page).getByRole("searchbox")).toHaveValue("")
    expect(await shown(page)).toHaveLength(8)
    await expect(dashboard(page).getByRole("button", { name: "Clear", exact: true })).toHaveCount(0)
  })

  test("Status takes several values and stays open", async ({ page }) => {
    await open(page)
    await chip(page, "Status").click()
    const menu = page.getByRole("menu", { name: "Status" })
    await expect(menu.getByRole("menuitemcheckbox")).toHaveText([
      "Planning",
      "Editing",
      "Running commands",
      "Needs review",
      "Failed",
      "Complete",
    ])
    await menu.getByRole("menuitemcheckbox", { name: "Failed" }).click()
    await menu.getByRole("menuitemcheckbox", { name: "Editing" }).click()
    await expect(menu).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    // Escape closed the menu only.
    await expect(dashboard(page)).toBeVisible()
    expect(await shown(page)).toEqual(["pw_swarm2", "pw_packaging"])
    await expect(chip(page, "Status")).toHaveAccessibleName("Status filter, 2 selected")
  })

  test("Group and Where", async ({ page }) => {
    await open(page)
    await chip(page, "Group").click()
    await expect(page.getByRole("menuitemcheckbox")).toHaveText(["Menu keyboard pass", "Not in a group"])
    await page.getByRole("menuitemcheckbox", { name: "Menu keyboard pass" }).click()
    expect(await shown(page)).toEqual(["pw_recheck", "pw_swarm2"])
    await page.getByRole("menuitemcheckbox", { name: "Menu keyboard pass" }).click()
    await page.keyboard.press("Escape")
    await chip(page, "Where").click()
    await expect(page.getByRole("menuitemcheckbox")).toHaveText(["This Mac", "Cloud computer", "Installed agent"])
    await page.getByRole("menuitemcheckbox", { name: "Cloud computer" }).click()
    await page.getByRole("menuitemcheckbox", { name: "Installed agent" }).click()
    expect(await shown(page)).toEqual(["cloud:sample-0", "pw_installer"])
  })

  test("Pull request takes one value, closes, and a second pick clears it", async ({ page }) => {
    await open(page)
    await chip(page, "Pull request").click()
    await expect(page.getByRole("menuitemradio")).toHaveText(["Open", "Merged", "No pull request"])
    await page.getByRole("menuitemradio", { name: "Open", exact: true }).click()
    await expect(page.getByRole("menu")).toHaveCount(0)
    expect(await shown(page)).toEqual(["pw_warn"])
    await chip(page, "Pull request").click()
    await expect(page.getByRole("menuitemradio", { name: "Open", exact: true })).toBeChecked()
    await page.getByRole("menuitemradio", { name: "Open", exact: true }).click()
    expect(await shown(page)).toHaveLength(8)
  })

  test("a filter opens and picks by key", async ({ page }) => {
    await open(page)
    await chip(page, "Status").focus()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("menu", { name: "Status" })).toBeVisible()
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Space")
    await page.keyboard.press("Escape")
    await expect(chip(page, "Status")).toHaveAccessibleName("Status filter, 1 selected")
    await expect(chip(page, "Status")).toBeFocused()
  })
})

test("the messages fold and unfold", async ({ page }) => {
  await open(page)
  const messages = dashboard(page).getByRole("region", { name: "Messages between agents" })
  const toggle = messages.getByRole("button")
  await expect(messages.getByRole("listitem")).toHaveCount(3)
  await expect(messages.getByRole("listitem").nth(1)).toContainText("replied")
  await expect(toggle).toHaveAttribute("title", "Hide messages")
  await toggle.click()
  await expect(messages.getByRole("listitem")).toHaveCount(0)
  await expect(toggle).toHaveAttribute("title", "Show messages")
  await toggle.click()
  await expect(messages.getByRole("listitem")).toHaveCount(3)
})

test.describe("opening and closing", () => {
  test("Close and Escape go back to the session it was opened from", async ({ page }) => {
    await open(page)
    await dashboard(page).getByRole("button", { name: "Close Agent Dashboard" }).click()
    await expect(page).toHaveURL(/\/session\/ses_warn/)
    await visit(page)
    await page.keyboard.press("Escape")
    await expect(page).toHaveURL(/\/session\/ses_warn/)
  })

  test("with no agent it offers a new workspace, and no filters", async ({ page }) => {
    await open(page, { empty: true })
    await expect(dashboard(page)).toContainText("No agents yet")
    await expect(dashboard(page).locator("[data-vxs-agents-filter]")).toHaveCount(0)
    await expect(dashboard(page).locator('[data-slot="counts"]')).toHaveCount(0)
    await dashboard(page).getByRole("button", { name: "New workspace" }).click()
    await expect(page.locator("[data-vector-agent-launcher]")).toBeVisible()
  })
})

test.describe("the review of a workspace", () => {
  for (const [button, answer] of [
    ["Allow", "once"],
    ["Not now", "reject"],
  ] as const)
    test(`${button} answers the question, and only once`, async ({ page }) => {
      const sent: unknown[] = []
      await open(
        page,
        { review: "ask" },
        {
          route: (page) =>
            page.route(/\/permission\/[^/]+\/reply/, (route) => {
              if (route.request().method() === "OPTIONS") return json(route, true)
              sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()?.reply])
              return json(route, true)
            }),
        },
      )
      const group = review(page).getByRole("group", { name: "Workspace review approval" })
      await expect(group).toContainText("Reviews send the diff to Vector Codium.")
      await group.getByRole("button", { name: button, exact: true }).click()
      await expect(group).toHaveCount(0)
      await expect(review(page).getByRole("status")).toHaveText("Queued for Vectorscope")
      expect(sent).toEqual([[`/permission/${ASK.id}/reply`, answer]])
    })

  test("a review starts, runs, is cancelled and can be read again", async ({ page }) => {
    const calls: string[] = []
    const engine: { run?: unknown } = {}
    await open(
      page,
      { review: "start" },
      {
        route: (page) =>
          page.route(/\/experimental\/connect(?:\/.*)?(?:\?|$)/, (route) => {
            const path = new URL(route.request().url()).pathname
            if (route.request().method() === "POST") {
              calls.push(path.split("/").at(-1)!)
              engine.run = path.endsWith("/cancel")
                ? {
                    ...RUN,
                    status: "done",
                    result: {
                      state: "cancelled",
                      verdict: "not-reviewed",
                      summary: "You stopped it.",
                      findings: [],
                      sendsTo: "vector-codium",
                      cost: { kind: "plan" },
                      sessions: [],
                      notes: [],
                    },
                  }
                : RUN
              return json(route, path.endsWith("/cancel") ? true : engine.run)
            }
            return json(route, path.endsWith("/runs") ? [engine.run].filter(Boolean) : engine.run)
          }),
      },
    )
    await review(page).getByRole("button", { name: "Review with Vectorscope" }).click()
    await expect(review(page).getByRole("status")).toHaveText("Queued for Vectorscope")
    await review(page).getByRole("button", { name: "Cancel review" }).click()
    await expect(review(page)).toContainText("Review cancelled")
    await expect(review(page)).toContainText("You stopped it.")
    expect(calls).toEqual(["review", "cancel"])
    const read = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(RUN.id))
    await review(page).getByRole("button", { name: "Refresh review" }).click()
    await read
    // The list has the same strip under its row.
    await dashboard(page).getByRole("button", { name: "List", exact: true }).click()
    await expect(review(page)).toContainText("Review cancelled")
  })

  test("a start that got no answer is held, and Retry sends the same request", async ({ page }) => {
    const bodies: unknown[] = []
    await open(
      page,
      { review: "start" },
      {
        route: (page) =>
          page.route(/\/experimental\/connect\/.*review(?:\?|$)/, (route) => {
            if (route.request().method() !== "POST") return route.fallback()
            bodies.push(route.request().postDataJSON())
            return bodies.length === 1 ? route.abort("failed") : json(route, RUN)
          }),
      },
    )
    await review(page).getByRole("button", { name: "Review with Vectorscope" }).click()
    await expect(review(page)).toContainText("The review start is unconfirmed.")
    await expect(review(page).getByRole("button", { name: "Review with Vectorscope" })).toBeDisabled()
    await review(page).getByRole("button", { name: "Retry review start" }).click()
    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toEqual(bodies[0])
  })
})

for (const [sidebar, width] of [
  [228, 1520],
  [460, 1520],
  [460, 1000],
] as const)
  test(`nothing is cut off with the sidebar at ${sidebar} in a ${width} px window`, async ({ page }) => {
    await open(page, {}, { sidebar, width })
    const over = () =>
      dashboard(page).evaluate((root) => {
        const right = root.getBoundingClientRect().right
        const controls = root.querySelectorAll("button, input, [role=searchbox]")
        return [...controls].filter((item) => item.getBoundingClientRect().right > right + 0.5).length
      })
    expect(await over()).toBe(0)
    await chip(page, "Pull request").click()
    const box = (await page.getByRole("menu").boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await page.keyboard.press("Escape")
    await dashboard(page).getByRole("button", { name: "List", exact: true }).click()
    await expect(dashboard(page).getByRole("listitem").first()).toBeVisible()
    expect(await over()).toBe(0)
  })
