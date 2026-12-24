// The Sources pane of one conversation while the person moves between two that both hold research, and once a run is gone.
// The engine's shapes are those of deep-research.spec.ts. Run: bunx playwright test e2e/regression/research-conversations.spec.ts
import { base64Encode } from "@vectordevai/core/util/encode"
import { expect, test, type Page } from "../utils/test"
import { signature } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/ResearchConversations"
const projectID = "proj_research_conversations"
const PUMPS = { id: "ses_pumps", title: "Heat pump research" }
const TILES = { id: "ses_tiles", title: "Solar tile research" }

const run = (id: string, session: string, question: string, day: number) => ({
  id,
  session_id: session,
  question,
  plan: { question, subquestions: ["What did studies measure?"], scope: "web", depth: "quick", prefer_domains: [] },
  depth: "quick",
  scope: "web",
  status: "done",
  pages: 1,
  searches: 1,
  steps: 4,
  cost_usd: 0,
  kept: false,
  created_at: Date.UTC(2026, 9, day),
  updated_at: Date.UTC(2026, 9, day),
})
const FIRST = run("run_first", PUMPS.id, "How much do heat pumps save?", 1)
const SECOND = run("run_second", PUMPS.id, "How loud are heat pumps?", 2)
const TILE = run("run_tile", TILES.id, "How long do solar tiles last?", 3)

const source = (question: string) => ({
  id: "S1",
  url: "https://www.nature.com/articles/one",
  canonical_url: "https://nature.com/articles/one",
  title: `Source: ${question}`,
  site: "nature.com",
  status: "read",
  signals: {
    kind: "academic",
    primary: true,
    data: true,
    references: true,
    paywalled: false,
    addressed_to_ai: false,
    corroborated: 0,
  },
})

const provider = {
  all: [
    {
      id: "anthropic",
      name: "Anthropic",
      source: "api",
      models: {
        "maker/text": {
          id: "maker/text",
          name: "Maker Text",
          providerID: "anthropic",
          api: { id: "maker/text", url: "https://api.anthropic.com", npm: "@ai-sdk/anthropic" },
          limit: { context: 128000, output: 8000 },
          cost: { input: 1, output: 2, cache: { read: 0.1, write: 1.25 } },
          variants: {},
          capabilities: { toolcall: true, input: { text: true, image: false }, output: { text: true } },
          modalities: { input: ["text"], output: ["text"] },
          tool_call: true,
        },
      },
    },
  ],
  connected: ["anthropic"],
  default: { anthropic: "maker/text" },
}

/** A question and an answer whose tool calls name these runs, in this order. */
const chat = (sessionID: string, runs: (typeof FIRST)[]) => [
  {
    info: {
      id: `msg_01_${sessionID}`,
      role: "user",
      sessionID,
      agent: "research",
      model: { providerID: "anthropic", modelID: "maker/text" },
      time: { created: 1 },
    },
    parts: [{ id: `prt_01_${sessionID}`, messageID: `msg_01_${sessionID}`, sessionID, type: "text", text: "Research" }],
  },
  {
    info: {
      id: `msg_02_${sessionID}`,
      role: "assistant",
      sessionID,
      parentID: `msg_01_${sessionID}`,
      agent: "research",
      mode: "research",
      providerID: "anthropic",
      modelID: "maker/text",
      time: { created: 2, completed: 3 },
      path: { cwd: directory, root: directory },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      finish: "stop",
    },
    parts: runs.map((item, index) => ({
      id: `prt_02_${index}_${sessionID}`,
      messageID: `msg_02_${sessionID}`,
      sessionID,
      type: "tool",
      callID: `call_${item.id}`,
      tool: "research_search",
      state: {
        status: "completed",
        time: { start: 2, end: 3 },
        title: "research_search",
        output: "",
        input: { query: item.question },
        metadata: { runID: item.id, query: item.question, provider: "browser", engine: "duckduckgo", results: [] },
      },
    })),
  },
]

async function open(
  page: Page,
  input: {
    stored: (typeof FIRST)[]
    /** Runs a guest acted in: the server has them, but its list does not. */
    unlisted?: (typeof FIRST)[]
    /** What a run's answer waits for. */
    held?: Record<string, Promise<void>>
  },
) {
  await mockVectorServer(page, {
    directory,
    project: { id: projectID, worktree: directory, vcs: "git", name: "Research conversations" },
    provider,
    agents: [
      { name: "build", mode: "primary" },
      { name: "research", mode: "primary" },
    ],
    sessions: [PUMPS, TILES].map((item) => ({
      ...item,
      slug: item.id,
      projectID,
      directory,
      time: { created: Date.now() - 60_000, updated: Date.now() - 60_000 },
    })),
    pageMessages: (id) => ({ items: id === TILES.id ? chat(TILES.id, [TILE]) : chat(PUMPS.id, [FIRST, SECOND]) }),
  })
  await page.route(/\/memory\/research(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        runs: input.stored.map((item) => ({ run: item, sources: 1, notes: 0, bytes: 42 })),
        bytes: 42,
        limit: 1e9,
        retain: 30,
      },
    }),
  )
  await page.route(/\/memory\/research\/run_[a-z]+(?:\?|$)/, async (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1)!
    await input.held?.[id]
    const found = [...input.stored, ...(input.unlisted ?? [])].find((item) => item.id === id)
    if (!found)
      return route.fulfill({
        status: 400,
        json: { name: "BadRequest", data: { code: "not-found", message: "No such run" } },
      })
    return route.fulfill({
      json: {
        run: found,
        sources: [source(found.question)],
        notes: [],
        queries: [found.question],
        bytes: 42,
        guest: !input.stored.includes(found),
      },
    })
  })
  await page.addInitScript((worktree) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({ projects: { local: [{ worktree, expanded: true }] }, lastProject: { local: worktree } }),
    )
  }, directory)
  await page.goto(`/${base64Encode(directory)}/session/${PUMPS.id}`)
  await expectSessionTitle(page, PUMPS.title)
}

const pane = (page: Page) => page.locator('[data-component="research-sources"], [data-vxs-research="sources"]')

/** What a citation, or a research row of the chat, sends to bring the Sources tab forward. */
const cite = (page: Page, item: typeof FIRST) =>
  page.evaluate((detail) => window.dispatchEvent(new CustomEvent("vector:open-research-sources", { detail })), {
    sessionID: item.session_id,
    runID: item.id,
  })

/**
 * Another conversation, straight from this one: its row in the new design's sidebar, and in the old one, which has no
 * such row, the address a link in the app leads to. Home would build the page again and hide what a switch leaves behind.
 */
async function go(page: Page, to: typeof PUMPS) {
  if (await signature(page)) await page.getByText(to.title, { exact: true }).first().click()
  else
    await page.evaluate((id) => {
      history.pushState({}, "", location.pathname.replace(/[^/]+$/, id))
      dispatchEvent(new PopStateEvent("popstate"))
    }, to.id)
  await expect(page).toHaveURL(new RegExp(`/session/${to.id}$`))
  await expectSessionTitle(page, to.title)
}

/** Sources, opened from the panel itself: nothing in the chat asked for a run. */
async function openByHand(page: Page) {
  if (await signature(page)) {
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Sources" }).click()
    return
  }
  const tab = page.getByRole("tab", { name: "Sources", exact: true })
  if (!(await tab.isVisible())) await page.getByRole("button", { name: "Toggle review" }).click()
  await tab.click()
}

const shows = (page: Page, item: typeof FIRST) =>
  expect(pane(page).getByText(`Source: ${item.question}`, { exact: true })).toBeVisible()

for (const design of ["old", "new"] as const)
  test.describe(`the ${design} design`, () => {
    test.use({ design })

    test("Sources shows the conversation on screen, also when the other one's answer comes after the switch", async ({
      page,
    }) => {
      const first = Promise.withResolvers<void>()
      try {
        await open(page, { stored: [FIRST, SECOND, TILE], held: { [FIRST.id]: first.promise } })
        const asked = page.waitForRequest((request) => request.url().includes(`/memory/research/${FIRST.id}`))
        await cite(page, FIRST)
        await asked
        await go(page, TILES)
        await openByHand(page)
        await shows(page, TILE)
        const late = page.waitForResponse((response) => response.url().includes(`/memory/research/${FIRST.id}`))
        first.resolve()
        await late.catch(() => undefined)
        await page.waitForTimeout(300)
        await shows(page, TILE)
        await expect(pane(page)).not.toContainText(FIRST.question)
      } finally {
        first.resolve()
      }
    })

    test("Sources open in both conversations keeps to each one's own run", async ({ page }) => {
      await open(page, { stored: [FIRST, SECOND, TILE] })
      await go(page, TILES)
      await openByHand(page)
      await shows(page, TILE)
      await go(page, PUMPS)
      await cite(page, FIRST)
      await shows(page, FIRST)
      await go(page, TILES)
      await shows(page, TILE)
      await expect(pane(page)).not.toContainText(FIRST.question)
      // What was asked for before the switch is over: the newest run again.
      await go(page, PUMPS)
      await shows(page, SECOND)
      await expect(pane(page)).not.toContainText(FIRST.question)
    })

    test("a forgotten run does not stand before the newest one that is still there", async ({ page }) => {
      await open(page, { stored: [SECOND, TILE] })
      await openByHand(page)
      await shows(page, SECOND)
      await expect(pane(page)).not.toContainText(/forgot/)
    })

    test("a newest run that a guest acted in, which no list names, is the one to show", async ({ page }) => {
      await open(page, { stored: [FIRST, TILE], unlisted: [SECOND] })
      await openByHand(page)
      await shows(page, SECOND)
    })

    test("with every run gone the pane says so", async ({ page }) => {
      await open(page, { stored: [TILE] })
      await openByHand(page)
      await expect(pane(page)).toContainText(design === "new" ? "You forgot this research" : "No sources yet.")
    })
  })
