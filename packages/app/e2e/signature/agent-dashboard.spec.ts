// The Agent Dashboard in the Signature shell (U25A): every control of the board and the list, the filters, the review of
// a workspace, and what today's dashboard also does. The desktop bridge, the engine and the reviews are stand-ins.
// Run: bunx playwright test e2e/signature/agent-dashboard.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { NOW } from "../tools/signature-scenarios/base"
import scenario, { ASK, json, RUN, type AgentDashboardOptions } from "../tools/signature-scenarios/agent-dashboard"
import { installScenario } from "../tools/signature-scenarios/base"
import { servePlatform } from "../tools/signature-scenarios/cloud"
import states from "../tools/signature-states/AgentDashboard"
import { SIDEBAR_KEY, stateFor } from "../tools/signature-states/types"
import { seedSignature } from "./flag"
import { answerRetention, type Retention } from "./retention"

type Setup = {
  storage?: object
  width?: number
  sidebar?: number
  route?: (page: Page) => Promise<unknown>
  /** What the engine says about zero data retention. Default: it has none. */
  retention?: Retention
}

async function open(page: Page, options: AgentDashboardOptions = {}, setup: Setup = {}) {
  const inner = scenario(options)
  const data = setup.retention
    ? {
        ...inner,
        mock: { ...inner.mock, capabilities: { ...inner.mock.capabilities, zeroDataRetention: true } },
      }
    : inner
  const state = stateFor(states, options.empty ? { view: "empty" } : {})
  await page.setViewportSize({ width: setup.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, data, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (setup.retention) await answerRetention(page, setup.retention)
  await setup.route?.(page)
  await seedSignature(page, {
    storage: {
      ...data.storage,
      ...state.storage,
      ...(setup.storage
        ? {
            "vector.global.dat:server": JSON.stringify({
              ...(JSON.parse(data.storage!["vector.global.dat:server"]!) as object),
              ...setup.storage,
            }),
          }
        : {}),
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

  test("a card keeps the focus while other agents, and its own, move on", async ({ page }) => {
    await open(page)
    await card(page, "pw_recheck").focus()
    for (const line of ["Reading the first file", "Reading the second file"]) {
      await moveOn(page, ["pw_swarm2", "pw_recheck"], line)
      await expect(card(page, "pw_swarm2")).toContainText(line)
      await expect(card(page, "pw_recheck")).toContainText(line)
      await expect(card(page, "pw_recheck")).toBeFocused()
    }
  })

  for (const layout of ["Board", "List"])
    test(`opening an agent from the ${layout} has the desktop count its changes`, async ({ page }) => {
      await open(page)
      await dashboard(page).getByRole("button", { name: layout, exact: true }).click()
      // It stopped with work in its copy that no list has counted.
      await page.evaluate(() => {
        const fake = (window as unknown as { agentDashboard: Fake }).agentDashboard
        fake.records = fake.records.map((item) =>
          item.id === "pw_installer"
            ? { ...item, revision: item.revision + 1, status: "stopped", changedFiles: [], changedFilesCount: 0 }
            : item,
        )
        fake.work.pw_installer = ["docs/one.md", "docs/two.md"]
      })
      await expect(card(page, "pw_installer")).toHaveAccessibleName(/Stopped|Done/)
      await card(page, "pw_installer").click()
      await expect(page.getByRole("region", { name: "Edited 2 files" })).toBeVisible()
      await page.locator('[data-vxs-tool="changes"]').click()
      await expect(page.locator("#vxs-agent-pane").getByRole("button", { name: "Merge all" })).toBeEnabled()
    })
})

type Fake = {
  records: ({ id: string; revision: number; status: string } & Record<string, unknown>)[]
  calls: { method: string; id: string }[]
  refuse: string
  ask: string
  work: Record<string, string[]>
  unreadable: string
  hold: boolean
}
/** These agents did something: their records come back with a new revision. */
const moveOn = (page: Page, ids: string[], lastAction: string) =>
  page.evaluate(
    ({ ids, lastAction }) => {
      const fake = (window as unknown as { agentDashboard: Fake }).agentDashboard
      fake.records = fake.records.map((item) =>
        ids.includes(item.id) ? { ...item, revision: item.revision + 1, lastAction } : item,
      )
    },
    { ids, lastAction },
  )
const setFake = (page: Page, change: Partial<Fake>) =>
  page.evaluate((change) => {
    Object.assign((window as unknown as { agentDashboard: Fake }).agentDashboard, change)
  }, change)
const askRemove = async (page: Page, id: string) => {
  await card(page, id).hover()
  await actions(page, id).click()
  await page.getByRole("menuitem", { name: "Remove…" }).click()
}
const removed = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { agentDashboard: Fake }).agentDashboard.calls
      .filter((call) => call.method === "remove")
      .map((call) => call.id),
  )
const actions = (page: Page, id: string) => dashboard(page).locator(`[data-agent-menu="${id}"]`)
const question = (page: Page) => page.getByRole("alertdialog")

test.describe("the menu of an agent", () => {
  test("offers what today's row offers, and nothing where there is nothing to do", async ({ page }) => {
    await open(page)
    const rows = async (id: string) => {
      await card(page, id).hover()
      await actions(page, id).click()
      const list = await page.getByRole("menuitem").allInnerTexts()
      await page.keyboard.press("Escape")
      await expect(page.getByRole("menuitem")).toHaveCount(0)
      return list
    }
    // Changes that wait for a review: no Remove.
    expect(await rows("pw_warn")).toEqual(["Review & merge"])
    // Failed with nothing changed: nothing to review.
    expect(await rows("pw_packaging")).toEqual(["Remove…"])
    expect(await rows("pw_hands_review")).toEqual(["Review & merge", "Remove…"])
    // An agent at work, an installed agent with changes to look at on its own page, and the cloud computer's.
    expect(await rows("pw_swarm2")).toEqual(["Review & merge"])
    await expect(actions(page, "pw_recheck")).toHaveCount(1)
    await expect(actions(page, "pw_installer")).toHaveCount(0)
    await expect(dashboard(page).locator('[data-agent-menu^="cloud:"]')).toHaveCount(0)
    await expect(dashboard(page)).toBeVisible()
  })

  for (const layout of ["Board", "List"])
    test(`Remove asks twice and deletes the one it asked about, from the ${layout}`, async ({ page }) => {
      await open(page)
      await dashboard(page).getByRole("button", { name: layout, exact: true }).click()
      await card(page, "pw_packaging").hover()
      await actions(page, "pw_packaging").click()
      await page.getByRole("menuitem", { name: "Remove…" }).click()
      await expect(question(page)).toContainText("Remove “Give the packaging dry-run a Windows-sized limit”?")
      await expect(question(page).getByRole("button", { name: "Cancel" })).toBeFocused()
      expect(await removed(page)).toEqual([])

      // Other agents move to other places on the board while the question stands.
      const before = await shown(page)
      await page.evaluate(() => {
        const fake = (window as unknown as { agentDashboard: Fake }).agentDashboard
        fake.records = fake.records.map((item) => ({
          ...item,
          revision: item.revision + 1,
          status: item.id === "pw_packaging" ? "stopped" : item.id === "pw_hands_review" ? "failed" : item.status,
        }))
      })
      await expect.poll(() => shown(page)).not.toEqual(before)
      await expect(question(page)).toContainText("Remove “Give the packaging dry-run a Windows-sized limit”?")
      await question(page).getByRole("button", { name: "Remove", exact: true }).click()
      await expect(question(page)).toHaveCount(0)
      await expect(card(page, "pw_packaging")).toHaveCount(0)
      expect(await removed(page)).toEqual(["pw_packaging"])
      await expect(card(page, "pw_hands_review")).toHaveCount(1)
      await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
      await expect(dashboard(page)).toBeFocused()
    })

  test("Cancel and Escape keep the agent, and the focus goes back to its menu button", async ({ page }) => {
    await open(page)
    for (const leave of ["Enter", "Escape"]) {
      await card(page, "pw_packaging").hover()
      await actions(page, "pw_packaging").click()
      await page.getByRole("menuitem", { name: "Remove…" }).click()
      await expect(question(page).getByRole("button", { name: "Cancel" })).toBeFocused()
      await page.keyboard.press(leave)
      await expect(question(page)).toHaveCount(0)
      await expect(actions(page, "pw_packaging")).toBeFocused()
      await expect(dashboard(page)).toBeVisible()
    }
    expect(await removed(page)).toEqual([])
  })

  test("a refused removal keeps the card and says why", async ({ page }) => {
    await open(page)
    await page.evaluate(() => {
      ;(window as unknown as { agentDashboard: Fake }).agentDashboard.refuse =
        "Stop this workspace before removing it from the list."
    })
    await card(page, "pw_packaging").hover()
    await actions(page, "pw_packaging").click()
    await page.getByRole("menuitem", { name: "Remove…" }).click()
    await question(page).getByRole("button", { name: "Remove", exact: true }).click()
    await expect(page.getByText("Cannot remove workspace")).toBeVisible()
    await expect(question(page).getByText("Stop this workspace before removing it from the list.")).toBeVisible()
    await page.waitForTimeout(2_000)
    await question(page).getByRole("button", { name: "Cancel" }).click()
    await expect(card(page, "pw_packaging")).toBeVisible()
    expect(await removed(page)).toEqual(["pw_packaging"])
  })

  test("a merged agent has a menu only while its folder is still there, with Remove alone", async ({ page }) => {
    await open(page)
    const merge = (folderKept?: boolean) =>
      page.evaluate((folderKept) => {
        const fake = (window as unknown as { agentDashboard: Fake }).agentDashboard
        fake.records = fake.records.map((item) =>
          item.id === "pw_packaging"
            ? { ...item, revision: item.revision + 1, status: "merged", mergeState: "merged", folderKept }
            : item,
        )
      }, folderKept)
    await merge()
    await expect(card(page, "pw_packaging")).toHaveCount(1)
    await expect(actions(page, "pw_packaging")).toHaveCount(0)
    await merge(true)
    await expect(actions(page, "pw_packaging")).toHaveCount(1)
    await setFake(page, { ask: "1 file that git ignores is deleted too: big.db. Remove it again to go on." })
    await card(page, "pw_packaging").hover()
    await actions(page, "pw_packaging").click()
    expect(await page.getByRole("menuitem").allInnerTexts()).toEqual(["Remove…"])
    await page.getByRole("menuitem", { name: "Remove…" }).click()
    const remove = question(page).getByRole("button", { name: "Remove", exact: true })
    await remove.click()
    await expect(question(page)).toContainText("deleted too: big.db.")
    await page.waitForTimeout(500)
    await remove.click()
    await expect(card(page, "pw_packaging")).toHaveCount(0)
  })

  test("the dialog says the files stay only while someone else holds the folder", async ({ page }) => {
    await open(page)
    // The other member of the group: still at work there, or discarded.
    const group = (other: { status: string; mergeState: string }) =>
      page.evaluate((other) => {
        const fake = (window as unknown as { agentDashboard: Fake }).agentDashboard
        const folder = fake.records.find((item) => item.id === "pw_packaging")!.isolatedPath
        fake.records = fake.records.map((item) => {
          const next = { ...item, revision: item.revision + 1, teamId: "group" }
          if (item.id === "pw_packaging") return { ...next, status: "merged", mergeState: "merged", folderKept: true }
          return item.id === "pw_hands_review" ? { ...next, ...other, isolatedPath: folder } : item
        })
      }, other)
    await group({ status: "complete", mergeState: "none" })
    // The card moves to Done when the list is read again, and a menu opened before that closes with it.
    await expect(card(page, "pw_packaging")).toHaveAccessibleName(/, Done$/)
    await askRemove(page, "pw_packaging")
    await expect(question(page)).toContainText("The files it worked on are shared, so they stay.")
    await group({ status: "discarded", mergeState: "discarded" })
    await expect(question(page)).toContainText("deletes its copy of the repository")
  })

  test("files that would go are named in the dialog, and only a new press after that removes", async ({ page }) => {
    await open(page)
    await setFake(page, { ask: "1 file that git ignores is deleted too: run.log. Remove it again to go on." })
    await askRemove(page, "pw_packaging")
    const remove = question(page).getByRole("button", { name: "Remove", exact: true })
    await expect(remove).toBeEnabled()
    await remove.dblclick()
    await expect(question(page)).toContainText("deleted too: run.log.")
    expect(await removed(page)).toEqual(["pw_packaging"])
    await expect(card(page, "pw_packaging")).toHaveCount(1)
    await page.waitForTimeout(500)
    await remove.click()
    await expect(question(page)).toHaveCount(0)
    await expect(card(page, "pw_packaging")).toHaveCount(0)
    expect(await removed(page)).toEqual(["pw_packaging", "pw_packaging"])
    await expect(dashboard(page)).toBeFocused()
  })

  test("an agent that starts to work while the question stands can't be removed any more", async ({ page }) => {
    await open(page)
    await card(page, "pw_packaging").hover()
    await actions(page, "pw_packaging").click()
    await page.getByRole("menuitem", { name: "Remove…" }).click()
    await page.evaluate(() => {
      const fake = (window as unknown as { agentDashboard: Fake }).agentDashboard
      fake.records = fake.records.map((item) =>
        item.id === "pw_packaging" ? { ...item, revision: item.revision + 1, status: "editing" } : item,
      )
    })
    await expect(question(page)).toContainText("It can’t be removed now")
    await expect(question(page).getByRole("button", { name: "Remove", exact: true })).toBeDisabled()
    expect(await removed(page)).toEqual([])
  })

  test("Remove waits for the files to be counted, and is off when some are changed", async ({ page }) => {
    await open(page)
    await setFake(page, { hold: true, work: { pw_packaging: ["docs/one.md", "docs/two.md"] } })
    await askRemove(page, "pw_packaging")
    const remove = question(page).getByRole("button", { name: "Remove", exact: true })
    await expect(question(page)).toContainText("Checking its files")
    await expect(remove).toBeDisabled()
    await setFake(page, { hold: false })
    await expect(question(page)).toContainText("it has 2 changed files. Merge or discard them first.")
    await expect(remove).toBeDisabled()
    expect(await removed(page)).toEqual([])
  })

  for (const leave of ["Cancel", "Escape"])
    test(`${leave} while the files are looked at once more keeps the agent`, async ({ page }) => {
      await open(page)
      await askRemove(page, "pw_packaging")
      const remove = question(page).getByRole("button", { name: "Remove", exact: true })
      await expect(remove).toBeEnabled()
      await setFake(page, { hold: true })
      await remove.click()
      await expect(question(page)).toContainText("Checking its files")
      if (leave === "Escape") await page.keyboard.press("Escape")
      if (leave === "Cancel") await question(page).getByRole("button", { name: "Cancel" }).click()
      await expect(question(page)).toHaveCount(0)
      // The question about another agent stays when the first look ends.
      await askRemove(page, "pw_hands_review")
      await setFake(page, { hold: false })
      await page.waitForTimeout(1_000)
      await expect(question(page)).toHaveCount(1)
      await expect(card(page, "pw_packaging")).toBeVisible()
      expect(await removed(page)).toEqual([])
    })

  test("changes that turn up between the question and the answer stop the removal", async ({ page }) => {
    await open(page)
    await askRemove(page, "pw_packaging")
    const remove = question(page).getByRole("button", { name: "Remove", exact: true })
    await expect(remove).toBeEnabled()
    await setFake(page, { work: { pw_packaging: ["docs/one.md"] } })
    await remove.click()
    await expect(question(page)).toContainText("it has 1 changed file. Merge or discard it first.")
    await expect(remove).toBeDisabled()
    expect(await removed(page)).toEqual([])
  })

  test("files that can't be checked are named as a risk before anything is removed", async ({ page }) => {
    await open(page)
    await askRemove(page, "pw_packaging")
    const remove = question(page).getByRole("button", { name: "Remove", exact: true })
    await expect(remove).toBeEnabled()
    await setFake(page, { unreadable: "The folder is locked." })
    // The question that was answered did not say so: it is asked again.
    await remove.click()
    await expect(question(page)).toContainText("couldn’t check its files, so work that was never merged may be deleted")
    expect(await removed(page)).toEqual([])
    await remove.click()
    await expect(question(page)).toHaveCount(0)
    expect(await removed(page)).toEqual(["pw_packaging"])
  })

  test("Review & merge opens the review of that agent over the dashboard, and closing it leads back", async ({
    page,
  }) => {
    await open(page)
    const sheet = page.getByRole("dialog", { name: "Review Warn on review model evidence" })
    const shut = page.getByRole("button", { name: "Close review" })
    for (const leave of ["button", "Escape"]) {
      await card(page, "pw_warn").hover()
      await actions(page, "pw_warn").click()
      await page.getByRole("menuitem", { name: "Review & merge" }).click()
      await expect(sheet).toBeVisible()
      await expect(sheet).toBeFocused()
      // Above the dashboard: what is under the pointer at its button is the sheet.
      await shut.click({ trial: true })
      await expect(dashboard(page)).toBeVisible()
      if (leave === "button") await shut.click()
      if (leave === "Escape") await page.keyboard.press("Escape")
      await expect(sheet).toHaveCount(0)
      await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
      await expect(actions(page, "pw_warn")).toBeFocused()
    }
  })

  test("the card's own Review & merge gives the keyboard back to that button", async ({ page }) => {
    await open(page)
    const button = card(page, "pw_warn").locator("..").getByRole("button", { name: "Review & merge", exact: true })
    await button.press("Enter")
    const sheet = page.getByRole("dialog", { name: "Review Warn on review model evidence" })
    await expect(sheet).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(sheet).toHaveCount(0)
    await expect(button).toBeFocused()
  })

  test("works by key: Tab from the card, open, move and pick", async ({ page }) => {
    await open(page)
    await card(page, "pw_hands_review").focus()
    await page.keyboard.press("Tab")
    await expect(actions(page, "pw_hands_review")).toBeFocused()
    await expect(actions(page, "pw_hands_review")).toHaveCSS("opacity", "1")
    await page.keyboard.press("Enter")
    await expect(page.getByRole("menuitem", { name: "Review & merge" })).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await expect(page.getByRole("menuitem", { name: "Remove…" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(question(page).getByRole("button", { name: "Cancel" })).toBeFocused()
    expect(await removed(page)).toEqual([])
    await page.keyboard.press("Tab")
    await expect(question(page).getByRole("button", { name: "Remove", exact: true })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(card(page, "pw_hands_review")).toHaveCount(0)
    expect(await removed(page)).toEqual(["pw_hands_review"])
  })
})

test.describe("search and filters", () => {
  test("search narrows the agents and leaves the counts, the conflict and the messages, as the board does", async ({
    page,
  }) => {
    await open(page)
    await dashboard(page).getByRole("searchbox", { name: "Search agents" }).fill("packaging")
    expect(await shown(page)).toEqual(["cloud:sample-0", "pw_packaging"])
    await expect(dashboard(page)).toContainText("8 agents")
    await expect(dashboard(page)).toContainText("1 file conflict")
    await expect(dashboard(page).getByRole("region", { name: "File conflicts" })).toBeVisible()
    await expect(dashboard(page).getByRole("region", { name: "Messages between agents" })).toBeVisible()
    await dashboard(page).getByRole("searchbox").fill("Group: Menu")
    expect(await shown(page)).toContain("pw_swarm2")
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
    // The focus follows the menu a frame later; a key pressed before that still goes to the chip.
    await expect(page.getByRole("menuitemcheckbox").first()).toBeFocused()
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

  test("Escape empties the search first, then closes the dashboard", async ({ page }) => {
    await open(page)
    const search = dashboard(page).getByRole("searchbox", { name: "Search agents" })
    await search.fill("installer")
    await page.keyboard.press("Escape")
    await expect(search).toHaveValue("")
    await expect(dashboard(page)).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page).toHaveURL(/\/session\/ses_warn/)
  })

  test("opened by its address or after a reload it lists the agents of every task, and they can be acted on", async ({
    page,
  }) => {
    await open(page)
    const all = (await shown(page)).sort()
    expect(all.length).toBeGreaterThan(3)
    for (const way of ["reload", "address"]) {
      if (way === "reload") await page.reload()
      if (way === "address") await page.goto("/place/agent-dashboard")
      await expect(dashboard(page)).toBeVisible({ timeout: 30_000 })
      await expect.poll(async () => (await shown(page)).sort()).toEqual(all)
    }
    // The lists are read again every few seconds: the agents stay.
    await page.waitForTimeout(4000)
    expect((await shown(page)).sort()).toEqual(all)
    await card(page, "pw_installer").click()
    await expect(page).toHaveURL(/\/place\/agent-dashboard\/pw_installer$/)
    await expect(page.locator('[data-vxs-agent="session"]')).toBeVisible()
    await page.goBack()
    await expect.poll(async () => (await shown(page)).sort()).toEqual(all)
  })

  test("with another server open, an agent opens on this computer's own", async ({ page }) => {
    // https: the app's security policy allows plain http to this computer only.
    const box = "https://build-box.test"
    const asked: string[] = []
    await open(
      page,
      {},
      {
        storage: { list: [box] },
        route: async (page) => {
          await page.route(`${box}/**`, (route) => {
            const url = new URL(route.request().url())
            asked.push(url.pathname)
            const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
            if (url.pathname.endsWith("/event"))
              return route.fulfill({ contentType: "text/event-stream", body: "", headers })
            const session = {
              id: "ses_box",
              slug: "ses_box",
              projectID: "p",
              directory: "/srv/vector",
              title: "Box",
              version: "dev",
              time: { created: 1, updated: 1 },
            }
            const answers: Record<string, unknown> = {
              "/global/health": { healthy: true, version: "2.0.0" },
              "/session": [session],
              "/session/ses_box": session,
              "/global/config": {},
              "/config": {},
              "/session/status": {},
              "/provider/auth": {},
              "/mcp": {},
              "/provider": { all: [], connected: [], default: {} },
            }
            if (url.pathname.startsWith("/session/ses_warn")) return route.fulfill({ status: 404, json: {}, headers })
            return route.fulfill({ json: answers[url.pathname] ?? [], headers })
          })
          await page.addInitScript(() => {
            const fake = (window as unknown as { agentDashboard: { records: Record<string, unknown>[] } })
              .agentDashboard
            fake.records = fake.records.map((item) =>
              item.id === "pw_hands_review" ? { ...item, agentSessionId: "ses_warn" } : item,
            )
          })
        },
      },
    )
    // The server the app opens with.
    await page.evaluate((box) => localStorage.setItem("vector.settings.dat:defaultServerUrl", box), box)
    await page.goto("/place/agent-dashboard")
    await expect(card(page, "pw_hands_review")).toBeVisible({ timeout: 30_000 })
    await card(page, "pw_hands_review").click()
    await expect(page).toHaveURL(/\/session\/ses_warn/)
    await expect(page).not.toHaveURL(new RegExp(base64Encode(box)))
    expect(asked.filter((path) => path.startsWith("/session/ses_warn"))).toEqual([])
  })

  test("a merged agent's card opens it to be read", async ({ page }) => {
    await open(page)
    await page.evaluate(() => {
      const fake = (window as unknown as { agentDashboard: { records: Record<string, unknown>[] } }).agentDashboard
      fake.records = fake.records.map((item) =>
        item.id === "pw_installer"
          ? {
              ...item,
              mergeState: "merged",
              status: "merged",
              lastAction: "Merged into the repository",
              revision: Number(item.revision) + 1,
            }
          : item,
      )
    })
    // The dashboard has read it: one that merges on its own page leads back to the dashboard instead.
    await expect(card(page, "pw_installer")).toContainText("Merged")
    await card(page, "pw_installer").click()
    await expect(page.locator('[data-vxs-agent="session"]')).toBeVisible()
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(/\/place\/agent-dashboard\/pw_installer$/)
  })

  test("Escape closes the Coordinated runs drawer first, then the dashboard", async ({ page }) => {
    // The menu names the drawer once a run exists.
    const run = {
      id: "swarm_1",
      name: "Menu keyboard pass",
      objective: "Make every menu work by key",
      strategy: "balanced",
      status: "complete",
      currentStep: "",
      planSummary: "",
      riskLevel: "low",
      summary: "",
      diff: "",
      progress: 100,
      maxAgents: 2,
      maxConcurrency: 1,
      modelPool: [],
      tasks: [],
      changedFiles: [],
      logs: [],
      createdAt: new Date(NOW).toISOString(),
      updatedAt: new Date(NOW).toISOString(),
    }
    await open(
      page,
      {},
      {
        route: (page) =>
          page.addInitScript((run) => {
            const list = async (scope?: { sourcePath?: string; parentSessionId?: string }) => [{ ...run, ...scope }]
            Object.assign((window as unknown as { api: object }).api, { swarmOrchestrator: { list } })
          }, run),
      },
    )
    await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
    await page.getByRole("menuitem", { name: /^Coordinated runs/ }).click()
    const drawer = page.getByRole("dialog", { name: "Coordinated runs" })
    await expect(drawer).toBeVisible()
    await drawer.getByRole("heading", { name: "Coordinated runs" }).first().click()
    await page.keyboard.press("Escape")
    await expect(drawer).toHaveCount(0)
    await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
    // The drawer gives the focus back to the button of the menu that opened it.
    await expect(page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]')).toBeFocused()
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
      // The question leaves the screen at once, its answer a moment later. A second answer would follow within that time.
      await expect.poll(() => sent.length).toBeGreaterThan(0)
      await page.waitForTimeout(500)
      expect(sent).toEqual([[`/permission/${ASK.id}/reply`, answer]])
    })

  test("Allow keeps the focus while the agents move on", async ({ page }) => {
    await open(page, { review: "ask" })
    const allow = review(page).getByRole("button", { name: "Allow", exact: true })
    await allow.focus()
    await allow.evaluate((element) => Object.assign(window, { allow: element }))
    for (const line of ["Read one more file", "Read two more files"]) {
      await moveOn(page, ["pw_swarm2", "pw_warn"], line)
      await expect(card(page, "pw_swarm2")).toContainText(line)
      await expect(allow).toBeFocused()
      expect(await allow.evaluate((element) => element === (window as unknown as { allow: Element }).allow)).toBe(true)
    }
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

test.describe("a cloud session that needs the person", () => {
  const ID = `hs_${"a".repeat(26)}`
  const asked = (page: Page) =>
    page.evaluate(() =>
      (window as unknown as { cloud: { calls: string[] } }).cloud.calls.filter((call) => call !== "status"),
    )

  const cloud = async (page: Page, handoff: boolean, taken = false) => {
    await servePlatform(page)
    await page.addInitScript(
      ({ id, handoff, taken }) => {
        const now = Date.now()
        const session = {
          id,
          state: taken ? "takeover" : "running",
          computer: 1,
          size: "standard",
          title: "Order the test phones",
          createdAt: now - 60_000,
          runningAt: now - 60_000,
          deadline: now + 3_600_000,
          ...(handoff ? { handoff: { reason: "credential", since: now } } : {}),
          ...(taken ? { takeover: { since: now, until: now + 600_000 } } : {}),
        } as Record<string, unknown>
        const calls: string[] = []
        Object.assign(window, { cloud: { calls } })
        const hosted = {
          request: async (input: { kind: string }) => {
            calls.push(input.kind)
            if (input.kind === "takeover") {
              session.state = "takeover"
              session.takeover = { since: now, until: now + 600_000 }
              delete session.handoff
            }
            if (input.kind === "release") session.state = "running"
            return { ok: true, body: { available: true, access: "start", onHold: false, sessions: [{ ...session }] } }
          },
          liveView: async (input: { mode: string }) => {
            calls.push(input.mode)
            return { ok: true }
          },
        }
        const plan = { signedIn: true, listed: ["computer"], entitlements: { hosted: {} } }
        const account = { status: async () => ({ authenticated: false }), onChange: () => () => {} }
        const vectorAccount = { ...account, codium: async () => plan }
        Object.assign(window, { __hostedPlatform: { hosted, vectorAccount } })
      },
      { id: ID, handoff, taken },
    )
  }

  test("its card asks first; only Take over takes over, and Give back ends it", async ({ page }) => {
    await cloud(page, true)
    await open(page)
    await card(page, `cloud:${ID}`).click()
    const dialog = page.getByRole("dialog", { name: "Order the test phones needs you" })
    await expect(dialog).toContainText("it reached a password or one-time-code field")
    expect(await asked(page)).toEqual([])
    await dialog.getByRole("button", { name: "Watch" }).click()
    await expect.poll(() => asked(page)).toEqual(["view"])
    await dialog.getByRole("button", { name: "Take over" }).click()
    await expect.poll(() => asked(page)).toEqual(["view", "takeover", "control"])
    const mine = page.getByRole("dialog", { name: "You have control of Order the test phones" })
    await mine.getByRole("button", { name: "Give back" }).click()
    await expect.poll(() => asked(page)).toEqual(["view", "takeover", "control", "release"])
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(card(page, `cloud:${ID}`)).toBeFocused()
    await expect(dashboard(page)).toBeVisible()
  })

  test("a double click on Take over does not give the computer back", async ({ page }) => {
    await cloud(page, true)
    await open(page)
    await card(page, `cloud:${ID}`).click()
    await page.getByRole("dialog").getByRole("button", { name: "Take over" }).click()
    const mine = page.getByRole("dialog", { name: "You have control of Order the test phones" })
    const back = mine.getByRole("button", { name: "Give back" })
    await expect(back).toBeEnabled()
    const box = (await back.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await expect(back).toBeEnabled()
    expect(await asked(page)).toEqual(["takeover", "control"])
  })

  test("under zero data retention it is watched and not taken over", async ({ page }) => {
    await cloud(page, true)
    await open(page, {}, { retention: () => ({ enabled: true, web: false }) })
    await card(page, `cloud:${ID}`).click()
    const dialog = page.getByRole("dialog", { name: "Order the test phones needs you" })
    await dialog.getByRole("button", { name: "Take over" }).click()
    await expect(dialog.getByRole("alert")).toHaveText("Zero data retention is on, so you can only watch.")
    expect(await asked(page)).toEqual([])
    await dialog.getByRole("button", { name: "Watch" }).click()
    await expect.poll(() => asked(page)).toEqual(["view"])
  })

  test("in control under zero data retention its screen opens to watch, and Give back stays", async ({ page }) => {
    await cloud(page, false, true)
    await open(page, {}, { retention: () => ({ enabled: true, web: false }) })
    await card(page, `cloud:${ID}`).click()
    const dialog = page.getByRole("dialog", { name: "You have control of Order the test phones" })
    await expect(dialog).toContainText("Zero data retention is on, so you can only watch.")
    await expect(dialog.getByRole("button", { name: "Open control" })).toHaveCount(0)
    await dialog.getByRole("button", { name: "Watch" }).click()
    await expect.poll(() => asked(page)).toEqual(["view"])
    await dialog.getByRole("button", { name: "Give back" }).click()
    await expect.poll(() => asked(page)).toEqual(["view", "release"])
  })

  test("a zero data retention that cannot be read counts as on", async ({ page }) => {
    await cloud(page, true)
    await open(page, {}, { retention: () => undefined })
    await card(page, `cloud:${ID}`).click()
    const dialog = page.getByRole("dialog", { name: "Order the test phones needs you" })
    await dialog.getByRole("button", { name: "Take over" }).click()
    await expect(dialog.getByRole("alert")).toHaveText(
      "Vector could not read zero data retention, so you can only watch.",
    )
    expect(await asked(page)).toEqual([])
  })

  test("one that needs nothing opens the live view at once", async ({ page }) => {
    await cloud(page, false)
    await open(page)
    await card(page, `cloud:${ID}`).click()
    await expect.poll(() => asked(page)).toEqual(["view"])
    await expect(page.getByRole("dialog")).toHaveCount(0)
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

test("the sidebar's More menu keeps the row with the focus while the agents are read again", async ({ page }) => {
  await open(page)
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').press("Enter")
  const menu = page.getByRole("menu", { name: "More" })
  await expect(menu.getByRole("menuitem", { name: "Agent Dashboard" })).toBeFocused()
  await page.keyboard.press("End")
  const plugins = menu.getByRole("menuitem", { name: "Plugins" })
  await expect(plugins).toBeFocused()
  // The list is read every few seconds.
  await page.waitForTimeout(8_000)
  await expect(plugins).toBeFocused()
})
