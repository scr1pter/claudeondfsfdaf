// The Changes pane (U18): today's list and reader, set as the board draws them under the Signature shell, and left as
// they were with the flag off.
// Run: bunx playwright test e2e/signature/changes.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { AI_REVIEW } from "../tools/signature-scenarios/changes"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(
  page: Page,
  input: { on: boolean; sidebar?: number; empty?: boolean; committed?: string; later?: boolean; two?: boolean },
) {
  const setup = scenario({ empty: input.empty })
  const diff = setup.mock.vcsDiff
  if (input.committed && Array.isArray(diff))
    setup.mock.vcsDiff = diff.filter((item) => (item as { file: string }).file !== input.committed)
  if (input.two) {
    // The turn changed a second file: one file alone has a row and no Review.
    const read = setup.mock.pageMessages
    setup.mock.pageMessages = (id, limit, before) => {
      const page = read(id, limit, before) as { items: { info: { summary?: { diffs: { file: string }[] } } }[] }
      const items = page.items.map((item) =>
        item.info.summary?.diffs.length
          ? {
              ...item,
              info: {
                ...item.info,
                summary: {
                  diffs: item.info.summary.diffs.flatMap((diff) => [
                    diff,
                    { ...diff, file: diff.file.replace("ai-review.ts", "pull-requests.tsx") },
                  ]),
                },
              },
            }
          : item,
      )
      return { ...page, items }
    }
  }
  if (input.later) {
    // One more turn after the one that edited ai-review.ts.
    const read = setup.mock.pageMessages
    setup.mock.pageMessages = (id, limit, before) => {
      const page = read(id, limit, before) as {
        items: { info: Record<string, unknown>; parts: Record<string, unknown>[] }[]
      }
      const [user, answer] = page.items
      if (!user || !answer) return page
      const copy = (item: typeof user, messageID: string, info: Record<string, unknown>) => ({
        info: { ...item.info, id: messageID, ...info },
        parts: [{ id: `prt_${messageID}`, sessionID: id, messageID, type: "text", text: "And a note in the readme." }],
      })
      const summary = { diffs: [{ file: "README.md", additions: 1, deletions: 0, status: "modified", patch: "" }] }
      return {
        ...page,
        items: [
          ...page.items,
          copy(user, "msg_2000_user", { summary }),
          copy(answer, "msg_2001_assistant", { parentID: "msg_2000_user" }),
        ],
      }
    }
  }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const list = (page: Page) => page.locator('[data-slot="session-review-v2-list"]')
const row = (page: Page, name: string) => page.locator('[data-slot="session-review-v2-file-row"]', { hasText: name })
const slash = (page: Page, name: string) => row(page, name).locator('[data-slot="session-review-v2-directory-slash"]')
const removed = (page: Page, name: string) => row(page, name).locator('[data-slot="session-review-v2-del"]')

test("flag on: folders lose their last slash, a new file counts nothing removed, a comment is counted", async ({
  page,
}) => {
  await open(page, { on: true })
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  await expect(slash(page, "ai-review.ts")).toBeHidden()
  await expect(removed(page, "model-evidence.test.ts")).toBeHidden()
  // A changed file that removed nothing still says so, as the board does.
  await expect(removed(page, "en.ts")).toHaveText("−0")
  await expect(removed(page, "en.ts")).toBeVisible()
  await expect(row(page, "ai-review.ts").locator('[data-slot="session-review-v2-comment-count"]')).toHaveText("1")
})

test("flag off: today's list still shows the slash and the −0 of a new file", async ({ page }) => {
  await open(page, { on: false })
  // Today's header button for the panel.
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  await expect(slash(page, "ai-review.ts")).toBeVisible()
  await expect(removed(page, "model-evidence.test.ts")).toBeVisible()
  await expect(row(page, "ai-review.ts").locator('[data-slot="session-review-v2-file-name"] > span')).toHaveText(
    "packages/app/src/features/pull-requests/",
  )
})

for (const sidebar of [228, 460]) {
  test(`flag on: the list fits beside a ${sidebar} wide sidebar`, async ({ page }) => {
    await open(page, { on: true, sidebar })
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(row(page, "ai-review.ts")).toBeVisible()
    expect(await list(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    // The button names the branch that is checked out.
    await expect(page.getByRole("button", { name: "Commit to scope-evidence", exact: true })).toBeInViewport({
      ratio: 1,
    })
    await row(page, "pull-requests.tsx").click()
    await expect(page.locator('[data-slot="session-review-v2-snippet"]')).toBeInViewport({ ratio: 1 })
  })
}

for (const width of [900, 1360]) {
  test(`flag on: the note under the list and the Commit button have room of their own at ${width}`, async ({
    page,
  }) => {
    await open(page, { on: true })
    await page.setViewportSize({ width, height: 900 })
    await page.locator('[data-vxs-tool="changes"]').click()
    const commit = page.getByRole("button", { name: "Commit to scope-evidence", exact: true })
    await expect(commit).toBeInViewport({ ratio: 1 })
    const overlap = await page.locator('[data-slot="session-review-v2-footer"]').evaluate((foot) => {
      const button = foot.querySelector("button")!.getBoundingClientRect()
      const words = document.createRange()
      words.selectNodeContents(foot.firstElementChild!)
      return [...words.getClientRects()].some(
        (line) =>
          line.right > button.left && line.left < button.right && line.bottom > button.top && line.top < button.bottom,
      )
    })
    expect(overlap).toBe(false)
  })
}

for (const width of [900, 960, 1024]) {
  test(`flag on: in a ${width} wide window Changes leaves the Edited card its Rewind and Review`, async ({ page }) => {
    await open(page, { on: true })
    await page.setViewportSize({ width, height: 700 })
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(row(page, "ai-review.ts")).toBeVisible()
    const card = page.locator('[data-component="vxs-edited-card"]').last()
    await card.scrollIntoViewIfNeeded()
    const right = async (name: string) => {
      const box = (await card.getByRole("button", { name, exact: true }).boundingBox())!
      return box.x + box.width
    }
    const edge = (await card.boundingBox())!
    await expect.poll(() => right("Review")).toBeLessThanOrEqual(edge.x + edge.width)
    expect(await right("Rewind")).toBeLessThan(await right("Review"))
    expect(await card.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  })
}

test("flag on: a Commit button with a long branch goes under the note in a narrow panel", async ({ page }) => {
  await open(page, { on: true })
  // The narrowest window in which the panel stands beside the chat: with less room it lies over it.
  await page.setViewportSize({ width: 910, height: 700 })
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  const note = page.locator('[data-slot="session-review-v2-footer"] > :first-child')
  const commit = page.getByRole("button", { name: "Commit to scope-evidence", exact: true })
  const under = async () => (await commit.boundingBox())!.y - (await note.boundingBox())!.y
  await expect.poll(under).toBeGreaterThanOrEqual((await note.boundingBox())!.height)
})

test("flag on: a long summary is cut short of the counts in a narrow panel", async ({ page }) => {
  await open(page, { on: true })
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.locator('[data-vxs-tool="changes"]').click()
  await page.locator(".session-review-v2-mode").click()
  await page.getByRole("option", { name: "Branch changes" }).click()
  const label = page.locator(".session-review-v2-mode")
  await expect(label).toContainText("on this branch")
  const counts = page.locator('[data-slot="session-review-v2-summary"] [data-slot="session-review-v2-add"]')
  const gap = async () =>
    (await counts.boundingBox())!.x - (await label.boundingBox())!.x - (await label.boundingBox())!.width
  await expect.poll(gap).toBeGreaterThanOrEqual(0)
})

for (const on of [true, false]) {
  test(`${on ? "flag on" : "flag off"}: a folder with no repository is offered one, and nothing starts without a click`, async ({
    page,
  }) => {
    const setup = scenario({ empty: true })
    await page.setViewportSize({ width: 1520, height: 900 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    const project = { ...(setup.mock.project as Record<string, unknown>), vcs: undefined }
    const started: string[] = []
    let answer = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    const headers = { "access-control-allow-origin": "*" }
    await page.route(/\/project(\/current)?(\?|$)/, (route) => {
      if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
      const one = new URL(route.request().url()).pathname.endsWith("/current")
      return route.fulfill({ status: 200, headers, json: one ? project : [project] })
    })
    await page.route(/\/project\/git\/init(\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      started.push(route.request().url())
      await held
      return route.fulfill({ status: 200, headers, json: { ...project, vcs: "git" } })
    })
    await seedSignature(page, { on, storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    if (on) await page.locator('[data-vxs-tool="changes"]').click()
    if (!on) await page.getByRole("button", { name: "Toggle review" }).click()

    const offer = page.locator(on ? '[data-vxs="empty"]' : '[data-slot="session-review-v2-empty-no-git"]')
    await expect(offer).toBeVisible()
    if (on) await expect(offer).toContainText("Create a Git repository")
    expect(started).toHaveLength(0)
    await offer.getByRole("button").click()
    await expect(offer.getByRole("button")).toBeDisabled()
    if (on) await expect(offer.getByRole("button")).toHaveText("Creating Git repository...")
    expect(started).toHaveLength(1)
    answer()
    await expect(offer).toHaveCount(0)
  })

  test(`${on ? "flag on" : "flag off"}: a session in a folder with no repository names no branch`, async ({ page }) => {
    const setup = scenario({ empty: true })
    await page.setViewportSize({ width: 1520, height: 900 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    // What the engine says about a folder without Git, and about a checkout that is on no branch.
    await page.route(/\/vcs(\?|$)/, (route) =>
      ["fetch", "xhr"].includes(route.request().resourceType())
        ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: {} })
        : route.fallback(),
    )
    await seedSignature(page, { on, storage: setup.storage })
    const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/vcs")
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await read
    const controls = on
      ? page.locator('[data-vxs-tool="changes"]').locator("..")
      : page.locator("[data-vector-session-controls]")
    await expect(controls).toBeVisible()
    await expect(controls.getByText("main", { exact: true })).toHaveCount(0)
  })
}

const reader = (page: Page) => page.locator('[data-slot="session-review-v2-preview"]')
const back = (page: Page) => page.locator('[data-slot="session-review-v2-back"]')
const chip = (page: Page, name: string) => page.locator('[data-vxs-part="panel-file"]', { hasText: name })
const openDiff = (page: Page) => page.getByRole("button", { name: `Open diff for ${AI_REVIEW}`, exact: true })

for (const [width, key] of [
  ["narrow", "End"],
  ["wide", "Home"],
] as const) {
  test(`flag on: with a ${width} Changes pane open, Open diff goes to its file, also when it is on show`, async ({
    page,
  }) => {
    await open(page, { on: true })
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(row(page, "ai-review.ts")).toBeVisible()
    const edge = page.locator('[data-vxs-part="chat-resize"]')
    await edge.focus()
    await edge.press(key)
    // Another file is being read.
    await row(page, "pull-requests.tsx").click()
    await page.locator('[data-slot="session-review-v2-snippet"]').click()
    await expect(chip(page, "pull-requests.tsx")).toBeVisible()
    await openDiff(page).click()
    await expect(chip(page, "ai-review.ts")).toBeVisible()
    await expect(back(page)).toBeFocused()
    // The same file again, from further down (a window this low has something to scroll).
    await page.setViewportSize({ width: 1520, height: 480 })
    const scroll = page.locator('[data-slot="session-review-v2-diff-scroll"]')
    await expect.poll(() => scroll.evaluate((node) => (node.scrollTo(0, 60), node.scrollTop))).toBeGreaterThan(0)
    await openDiff(page).focus()
    await openDiff(page).press("Enter")
    await expect(back(page)).toBeFocused()
    await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBe(0)
    await back(page).click()
    await expect(row(page, "ai-review.ts")).toHaveAttribute("aria-expanded", "true")
    // And from the list, where its row is open already.
    await openDiff(page).click()
    await expect(reader(page)).toBeVisible()
  })
}

test("flag on: Open diff opens Changes on the file from a closed panel and from another pane", async ({ page }) => {
  await open(page, { on: true })
  await openDiff(page).click()
  await expect(chip(page, "ai-review.ts")).toBeVisible()
  await expect(back(page)).toBeFocused()
  await back(page).click()
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Context" }).click()
  await expect(list(page)).toBeHidden()
  await openDiff(page).click()
  await expect(reader(page)).toBeVisible()
  await expect(chip(page, "ai-review.ts")).toBeVisible()
})

test("flag on: Open diff shows the file in a window too narrow for the chat and the panel", async ({ page }) => {
  await open(page, { on: true })
  await page.setViewportSize({ width: 740, height: 800 })
  await openDiff(page).click()
  await expect(reader(page)).toBeInViewport()
  await expect(back(page)).toBeFocused()
  await back(page).click()
  await expect(row(page, "ai-review.ts")).toHaveAttribute("aria-expanded", "true")
  await page.locator("#review-panel").getByRole("button", { name: "Close panel" }).click()
  await openDiff(page).click()
  await expect(reader(page)).toBeInViewport()
})

test("flag on: Open diff on a file that is committed shows it in the last turn's changes", async ({ page }) => {
  await open(page, { on: true, committed: AI_REVIEW })
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(row(page, "pull-requests.tsx")).toBeVisible()
  await expect(row(page, "ai-review.ts")).toHaveCount(0)
  await openDiff(page).click()
  await expect(chip(page, "ai-review.ts")).toBeVisible()
  await back(page).click()
  await expect(page.locator('[data-slot="session-review-v2-file-row"]')).toHaveCount(1)
})

test("flag on: a file picked while Open diff reads the changes again stays open", async ({ page }) => {
  await open(page, { on: true, committed: AI_REVIEW })
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(row(page, "pull-requests.tsx")).toBeVisible()
  const gate = Promise.withResolvers<void>()
  await page.route(/\/vcs\/diff/, async (route) => {
    await gate.promise
    await route.fallback()
  })
  const asked = page.waitForRequest(/\/vcs\/diff/)
  await openDiff(page).click()
  await asked
  await row(page, "pull-requests.tsx").click()
  await page.locator('[data-slot="session-review-v2-snippet"]').click()
  const answered = page.waitForResponse(/\/vcs\/diff/)
  gate.resolve()
  await answered
  await expect(chip(page, "pull-requests.tsx")).toBeVisible()
  // Long enough for the late read to have opened its own file.
  await page.waitForTimeout(1_000)
  await expect(chip(page, "pull-requests.tsx")).toBeVisible()
  await expect(chip(page, "ai-review.ts")).toHaveCount(0)
})

test("flag on: Review gives an open Changes pane the focus", async ({ page }) => {
  await open(page, { on: true, two: true })
  await page.locator('[data-vxs-tool="changes"]').click()
  const first = page.locator('[data-slot="session-review-v2-file-row"]').first()
  await expect(first).toBeVisible()
  await page.locator('[data-slot="vxs-edited-review"]').click()
  await expect(first).toBeFocused()
})

test("flag on: Open diff on an earlier turn's file leaves the last turn's changes for it", async ({ page }) => {
  await open(page, { on: true, later: true })
  await page.locator('[data-vxs-tool="changes"]').click()
  await page.locator(".session-review-v2-mode").click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await expect(row(page, "README.md")).toBeVisible()
  await expect(row(page, "ai-review.ts")).toHaveCount(0)
  await openDiff(page).click()
  await expect(chip(page, "ai-review.ts")).toBeVisible()
  await expect(back(page)).toBeFocused()
})

test("flag on: Open diff leaves the focus to someone who types before the changes are read", async ({ page }) => {
  await open(page, { on: true })
  const gate = Promise.withResolvers<void>()
  await page.route(/\/vcs\/diff/, async (route) => {
    await gate.promise
    await route.fallback()
  })
  await openDiff(page).click()
  await expect(list(page)).toBeVisible()
  const message = page.getByRole("textbox").and(page.locator('[contenteditable="true"]'))
  await message.click()
  await page.keyboard.type("wait")
  gate.resolve()
  await expect(chip(page, "ai-review.ts")).toBeVisible()
  await expect(message).toBeFocused()
})

test("flag on: Review on the Edited card shows Changes over another pane", async ({ page }) => {
  await open(page, { on: true })
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Context" }).click()
  await expect(list(page)).toBeHidden()
  // One edited file is its row alone, which has Review once the pointer is on it.
  await page.locator('[data-slot="vxs-edited-row"]').hover()
  await page.locator('[data-slot="vxs-edited-review"]').click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
})

test("flag off: Review on today's card opens Changes on its list", async ({ page }) => {
  await open(page, { on: false })
  await page
    .locator('[data-component="session-turn-diffs-group"]')
    .getByRole("button", { name: "Review", exact: true })
    .click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  await expect(reader(page)).toBeHidden()
})

test("flag on: Open diff on a file of the turn opens that file", async ({ page }) => {
  await open(page, { on: true })
  await page
    .getByRole("button", { name: /^Open diff for .*ai-review\.ts$/ })
    .first()
    .click()
  // The reader, not the list with every file closed.
  await expect(page.locator("[data-line]", { hasText: "const verified = ctx.verify.get(raw.id)" })).toBeVisible()
})

/**
 * The commit dialog over the changes. `answer` lets the memory check that is held say the message is clean; the commits
 * are kept as "<folder>: <message>".
 */
async function commitDialog(page: Page, on: boolean) {
  const commits: string[] = []
  const held = Promise.withResolvers<void>()
  const headers = { "access-control-allow-origin": "*" }
  await page.route(/\/memory\/posting-check(\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await held.promise
    return route.fulfill({ status: 200, headers, json: { status: "clean", dropped: [] } })
  })
  await page.route(/\/vcs\/commit(\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const folder = decodeURIComponent(route.request().headers()["x-vector-directory"] ?? "")
      .split("/")
      .pop()
    commits.push(`${folder}: ${route.request().postDataJSON().message}`)
    return route.fulfill({ status: 200, headers, json: { committed: true, sha: "0123456789" } })
  })
  if (on) await page.locator('[data-vxs-tool="changes"]').click()
  if (!on) await page.getByRole("button", { name: "Toggle review" }).click()
  const dialog = page.getByRole("dialog", { name: /^Commit to / })
  const show = async () => {
    await page.locator(".session-review-commit-main").click()
    await expect(dialog).toBeVisible()
  }
  await show()
  return {
    commits,
    dialog,
    show,
    message: dialog.getByRole("textbox"),
    commit: dialog.getByRole("button", { name: /^Commit to / }),
    checking: dialog.getByRole("button", { name: "Checking…" }),
    answer: held.resolve,
  }
}

for (const on of [true, false]) {
  test(`flag ${on ? "on" : "off"}: after a commit the header counts what Changes lists: nothing`, async ({ page }) => {
    await open(page, { on })
    const at = await commitDialog(page, on)
    // What was changed is committed: the checkout is clean.
    await page.route(/\/vcs\/(diff|status)(\?|$)/, (route) =>
      at.commits.length
        ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: [] })
        : route.fallback(),
    )
    const counts = page.locator("[data-vector-session-count]")
    const files = await counts.first().innerText()
    expect(Number(files)).toBeGreaterThan(1)
    await expect(page.locator("#review-panel")).toContainText(`${files} files changed`)
    await at.message.fill("All of it")
    at.answer()
    await at.commit.click()
    await expect(page.locator("#review-panel")).toContainText("0 files changed")
    await expect(counts).toHaveCount(0)
    if (on) await expect(page.locator("#review-panel").getByRole("tab", { name: "Changes" })).toHaveText("Changes")
  })

  test(`flag ${on ? "on" : "off"}: Cancel while a commit message is checked commits nothing`, async ({ page }) => {
    await open(page, { on })
    const at = await commitDialog(page, on)
    await at.message.fill("Not this one")
    await at.commit.click()
    await expect(at.checking).toBeVisible()
    await at.dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(at.dialog).toHaveCount(0)
    const checked = page.waitForResponse(/\/memory\/posting-check/)
    at.answer()
    await checked
    // The dialog opened after it stays, and its commit is the only one.
    await at.show()
    await at.message.fill("This one")
    await at.commit.click()
    await expect.poll(() => at.commits).toEqual(["vector: This one"])
  })
}

test("flag on: a commit message corrected while it is checked is the one that is committed", async ({ page }) => {
  await open(page, { on: true })
  const at = await commitDialog(page, true)
  await at.message.fill("Fix teh retry")
  await at.commit.click()
  await expect(at.checking).toBeVisible()
  await at.message.fill("Fix the retry")
  at.answer()
  await expect(at.commit).toBeEnabled()
  await at.commit.click()
  await expect(at.dialog).toHaveCount(0)
  await expect.poll(() => at.commits).toEqual(["vector: Fix the retry"])
})

test("flag on: the commit dialog commits the repository it was opened for, whichever is behind it by then", async ({
  page,
}) => {
  await open(page, { on: true })
  const here = page.url()
  await page.getByText("Fix Codium P8 CI").filter({ visible: true }).first().click()
  await expect(page).not.toHaveURL(here)
  const there = page.url()
  await page.goBack()
  await expect(page).toHaveURL(here)
  const at = await commitDialog(page, true)
  at.answer()
  await at.message.fill("Only the review")
  await page.goForward()
  await expect(page).toHaveURL(there)
  await at.commit.click()
  await expect.poll(() => at.commits).toEqual(["vector: Only the review"])
})
