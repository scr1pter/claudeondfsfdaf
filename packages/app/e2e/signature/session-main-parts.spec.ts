// What main brought to the session page and the redesign draws through its own parts (M2A), in both looks: Sources is
// offered once a helper of this session did research, and the rolled back messages say when undo leaves files alone.
// Run: bunx playwright test e2e/signature/session-main-parts.spec.ts (CI only).
import { expect, test, type Page, type Route } from "@playwright/test"
import scenario from "../tools/signature-scenarios/panels"
import { installScenario, projects, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

async function open(page: Page, input: { signature: boolean; setup: Scenario; routes?: (page: Page) => Promise<void> }) {
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, input.setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await input.routes?.(page)
  await seedSignature(page, { on: input.signature, storage: input.setup.storage })
  await page.goto(input.setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

/** The session's agent started a research lead, which ran in a session of its own. No run is named in this one. */
function withResearchLead(base: Scenario): Scenario {
  const messages = base.mock.pageMessages
  return {
    ...base,
    mock: {
      ...base.mock,
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: { info: { id: string; role: string }; parts: unknown[] }[] }
        return {
          ...page,
          items: page.items.map((item) =>
            item.info.role !== "assistant"
              ? item
              : {
                  ...item,
                  parts: [
                    ...item.parts,
                    {
                      id: "prt_a_zresearch",
                      sessionID: id,
                      messageID: item.info.id,
                      type: "tool",
                      callID: "call_research",
                      tool: "research",
                      state: {
                        status: "completed",
                        input: {},
                        output: "Done",
                        title: "Research",
                        metadata: { sessionId: "ses_lead" },
                        time: { start: 1, end: 2 },
                      },
                    },
                  ],
                },
          ),
        }
      },
    },
  }
}

const answer = (route: Route, body: unknown) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
    ? route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body),
      })
    : route.fallback()

/** The session is rolled back to before its first message, in a folder that is no git repository. */
async function rolledBackWithoutGit(page: Page) {
  const rows = scenario().mock.sessions.map((row) =>
    row.id === WARN_ID ? { ...row, revert: { messageID: "msg_1000_user" } } : row,
  )
  const folders = projects.map((item) => ({
    id: item.id,
    worktree: item.directory,
    name: item.name,
    time: { created: 1, updated: 1 },
    sandboxes: [],
  }))
  await page.route(/\/session(?:\?|$)/, (route) => {
    const directory = new URL(route.request().url()).searchParams.get("directory")
    return answer(route, directory ? rows.filter((row) => row.directory === directory) : rows)
  })
  await page.route(new RegExp(`/session/${WARN_ID}(?:\\?|$)`), (route) =>
    answer(route, rows.find((row) => row.id === WARN_ID)),
  )
  await page.route(/\/project(?:\?|$)/, (route) => answer(route, folders))
  await page.route(/\/project\/current(?:\?|$)/, (route) => answer(route, folders[0]))
}

test("flag on: the Panels menu offers Sources once a helper of the session did research", async ({ page }) => {
  await open(page, { signature: true, setup: withResearchLead(scenario()) })
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Sources" }).click()
  const panel = page.locator("#review-panel")
  await expect(panel.locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "sources")
  await expect(panel.getByText("Sources appear here once a research plan starts.")).toBeVisible()
})

test("flag on: a session without research has no Sources in the Panels menu", async ({ page }) => {
  await open(page, { signature: true, setup: scenario() })
  await page.locator('[data-vxs-tool="panels"]').click()
  const menu = page.locator("[data-vxs-panels-menu]")
  await expect(menu.getByRole("menuitemradio", { name: "Context" })).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: "Sources" })).toHaveCount(0)
})

test("flag off: the panel has a Sources tab once a helper of the session did research", async ({ page }) => {
  await open(page, { signature: false, setup: withResearchLead(scenario()) })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("vector:open-browser-preview")))
  const panel = page.locator("#review-panel")
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await panel.getByRole("tab", { name: "Sources" }).click()
  await expect(panel.getByText("Sources appear here once a research plan starts.")).toBeVisible()
})

for (const signature of [true, false]) {
  test(`flag ${signature ? "on" : "off"}: without git, the rolled back messages say undo left the files alone`, async ({
    page,
  }) => {
    await open(page, { signature, setup: scenario(), routes: rolledBackWithoutGit })
    await expect(page.getByText("1 rolled back message")).toBeVisible()
    await expect(page.getByText("Undo restores messages only: file undo needs a git folder")).toBeVisible()
  })
}
