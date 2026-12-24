// The chat draws whatever an agent, a tool or a file made it say. Some texts take the Markdown reader seconds or
// minutes (3 KB of `[a](` take five): those are tried out in a worker and stay text, in both looks (U45).
// Run: bunx playwright test e2e/signature/chat-markdown.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/panels"
import { installScenario, type Scenario } from "../tools/signature-scenarios/base"
import {
  assistantMessage,
  partDelta,
  partUpdated,
  setupTimeline,
  userMessage,
} from "../performance/timeline-stability/fixture"
import { seedSignature } from "./flag"

function withAnswer(base: Scenario, text: string): Scenario {
  const messages = base.mock.pageMessages
  return {
    ...base,
    mock: {
      ...base.mock,
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as {
          items: { info: { id: string; role: string }; parts: unknown[] }[]
        }
        const last = page.items.findLastIndex((item) => item.info.role === "assistant")
        return {
          ...page,
          items: page.items.map((item, index) =>
            index === last
              ? {
                  ...item,
                  parts: [
                    ...item.parts,
                    { id: "prt_z_answer", sessionID: id, messageID: item.info.id, type: "text", text },
                  ],
                }
              : item,
          ),
        }
      },
    },
  }
}

async function open(page: Page, signature: boolean, text: string) {
  const setup = withAnswer(scenario(), text)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: signature, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const hostile = [
  { name: "links that never close", text: `START ${"[a](".repeat(3_000)}` },
  { name: "a long list", text: `START\n\n${"- a\n".repeat(60_000)}` },
  { name: "thousands of formulas", text: `START ${"\\(x^2\\) ".repeat(6_000)}` },
  { name: "a hundred characters the parser never gets through", text: `START [${"``` ".repeat(24)}` },
  { name: "the same after a line that looks like a table's", text: `START [a\n| ${"``` ".repeat(24)}` },
  { name: "the same after code that ends in another way", text: `START\n\`\`\`\nx\n\`\`\`~\nq [${"``` ".repeat(24)}` },
  {
    name: "a style behind another attribute's quotes",
    text: `START\n\n<div title='style=' color:red style="columns:1px 9999;height:1px" x=''>${"a ".repeat(20_000)}</div>`,
  },
  {
    name: "code behind a link's name that goes over its fence",
    text: `START\n\n[a\n\`\`\`\nx]: b\nq [${"``` ".repeat(24)}`,
  },
  {
    name: "a short table with many columns",
    text: `START\n\n${"|a".repeat(130)}|\n${"|-".repeat(130)}|\n${"a\n".repeat(1_480)}`,
  },
  { name: "a fence with a line separator behind it", text: `START [a\n\`\`\`\u2028${"``` ".repeat(24)}` },
  { name: "nested items on one line", text: `START\n\n${"+\t".repeat(31_500)}` },
  {
    name: "a page of columns",
    text: `START\n\n<div style="columns:1px 100000;height:1px">${"a ".repeat(20_000)}</div>`,
  },
  { name: "deep quotes", text: `START\n\n${"> ".repeat(8_000)}a` },
  { name: "a tag full of spaces", text: `START\n\n<div>\n<a${" ".repeat(100_000)}>x</a></div>` },
]

for (const signature of [true, false]) {
  const look = signature ? "flag on" : "flag off"

  for (const { name, text } of hostile)
    test(`${look}: ${name} stay text and the window goes on`, async ({ page }) => {
      await open(page, signature, text)
      const plain = page.locator('[data-slot="markdown-plain"]')
      await expect(plain).toContainText("START")
      // Still text once its trial is over, and the window answers.
      await page.waitForTimeout(3_000)
      await expect(plain).toHaveCount(1)
      const started = Date.now()
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(true))))
      expect(Date.now() - started).toBeLessThan(1_500)
    })

  test(`${look}: code no highlighter gets through is drawn without colours`, async ({ page }) => {
    await open(
      page,
      signature,
      `# START\n\n\`\`\`cpp\n${"a.".repeat(14_900)}\n\`\`\`\n\n\`\`\`ts\nconst a = 1\n\`\`\`\n`,
    )
    const answer = page.locator('[data-component="markdown"]', { hasText: "START" })
    await expect(answer.locator("pre")).toHaveCount(2, { timeout: 20_000 })
    await expect(answer.locator("pre").first().locator("span[style*='--syntax-']")).toHaveCount(0)
    await expect(answer.locator("pre").last().locator("span[style*='--syntax-']").first()).toBeAttached()
  })

  test(`${look}: code stands as code at once, also when its colours cannot be loaded`, async ({ page }) => {
    // The language's file, on the dev server and in the build. The first never comes, the second fails.
    const held = Promise.withResolvers<void>()
    await page.route(/\/(?:langs_dist_)?cpp[-.][^/]*js/, (route) => held.promise.then(() => route.abort()))
    await open(page, signature, `# START\n\n\`\`\`cpp\nint a = 1;\n\`\`\`\n\n\`\`\`ts\nconst a = 1\n\`\`\`\n`)
    const answer = page.locator('[data-component="markdown"]', { hasText: "START" })
    await expect(answer.locator("h1")).toHaveText("START")
    await expect(answer.locator("pre")).toHaveText(["int a = 1;", "const a = 1"])
    held.resolve()
    // One language that cannot be loaded leaves the other code its colours.
    await expect(answer.locator("pre").last().locator("span[style*='--syntax-']").first()).toBeAttached()
    await expect(answer.locator("pre")).toHaveText(["int a = 1;", "const a = 1"])
  })

  test(`${look}: HTML and styles shown as code are read as code`, async ({ page }) => {
    const code = `const a = <div style={{ position: "absolute" }} />\nconst b = { ...open, [props.id]: true }`
    await open(page, signature, `START, or <br> here:\n\n\`\`\`tsx\n${code}\n\`\`\`\n`)
    const answer = page.locator('[data-component="markdown"]', { hasText: "START" })
    await expect(answer.locator("pre span[style*='--syntax-']").first()).toBeAttached()
  })

  test(`${look}: a link in an answer cannot lie over anything else, and an answer has no buttons`, async ({ page }) => {
    const link = (attributes: string) => `<a href="https://example.test/" ${attributes}> </a>`
    const tricks = [
      link('class="external-link fixed inset-0 z-50"'),
      link('data-vxs-help role="dialog"'),
      link('style="display:block;margin:-900px;padding:900px"'),
      `<span class="katex">${link('class="halfarrow-left" style="height:1800px;margin-top:-900px"')}</span>`,
    ]
    await open(
      page,
      signature,
      `START \\(\\sqrt{x}\\)\n\n${tricks.join("\n\n")}\n\n<form><button>Show details</button></form>\n`,
    )
    const answer = page.locator('[data-component="markdown"]', { hasText: "Show details" })
    await expect(answer.locator(".katex .sqrt")).toBeVisible()
    await expect(answer.locator('a[href="https://example.test/"]')).toHaveCount(tricks.length)
    // Its own lines may be covered, up to the sides of the conversation, and nothing over, under or beside them.
    const covered = await answer.evaluate((element) => {
      const own = element.getBoundingClientRect()
      const all = element.closest(".scroll-view__viewport")!.getBoundingClientRect()
      const at = (steps: number, size: number) => Array.from({ length: steps }, (_, i) => ((i + 0.5) * size) / steps)
      return at(40, innerWidth)
        .flatMap((x) => at(40, innerHeight).map((y) => ({ x, y })))
        .filter(({ x, y }) => y < own.top - 10 || y > own.bottom + 10 || x < all.left || x > all.right)
        .filter(({ x, y }) => document.elementFromPoint(x, y)?.closest('a[href="https://example.test/"]')).length
    })
    expect(covered).toBe(0)
    await expect(answer.locator("form, button")).toHaveCount(0)
  })

  test(`${look}: a very long ordinary answer is drawn, with its code coloured`, async ({ page }) => {
    const step = (index: number) =>
      `## Step ${index}\n\nThe **reader** has a [note][n].\n\n\`\`\`ts\nexport const read${index} = (path: string) => Bun.file(path).text()\n\`\`\`\n\n- one\n- two\n\n`
    await open(
      page,
      signature,
      `${Array.from({ length: 220 }, (_, i) => step(i)).join("")}[n]: https://example.test/\n`,
    )
    const answer = page.locator('[data-component="markdown"]', { hasText: "Step 219" })
    await expect(answer.locator("h2")).toHaveCount(220)
    await expect(answer.locator('[data-slot="markdown-plain"]')).toHaveCount(0)
    await expect(answer.locator("pre")).toHaveCount(220)
    await expect(answer.locator("pre", { has: page.locator("span[style*='--syntax-']") })).toHaveCount(220)
    await expect(answer.getByRole("link", { name: "note" }).last()).toHaveAttribute("href", "https://example.test/")
    await expect(answer).not.toContainText("[n]:")
  })

  // Code of more than 2,000 characters gets its colours from a worker, some frames after the text.
  test(`${look}: a growing answer with a long block of code never falls back to its raw text`, async ({ page }) => {
    const goto = page.goto.bind(page)
    // The fixture writes its own settings, so the look comes after them.
    page.goto = async (url, options) => {
      await seedSignature(page, { on: signature })
      return goto(url, options)
    }
    const code = Array.from({ length: 50 }, (_, i) => `const row${i} = { "a b": [${i}, 2], c: "x < y" } // line ${i}`)
    const text = `Hello \\(x^2\\).\n\n1. Run this:\n\n   \`\`\`ts\n${code.map((line) => `   ${line}\n`).join("")}   \`\`\`\n\n2. Then that\n`
    const timeline = await setupTimeline(page, {
      messages: [userMessage(), assistantMessage([], { completed: false })],
      reducedMotion: true,
    })
    await timeline.send(partUpdated({ id: "prt_grows", type: "text", text: "" }), 100)
    const begin = text.indexOf("const row3 ")
    await timeline.send(partDelta("prt_grows", text.slice(0, begin)), 100)
    const answer = page.locator('[data-timeline-part-id="prt_grows"]').first()
    await expect(answer.locator("pre")).toBeVisible()
    await answer.evaluate((element) => {
      const seen = { frames: 0, without: 0 }
      Object.assign(window, { seen })
      const look = () => {
        seen.frames += 1
        if (!element.querySelector("pre")) seen.without += 1
        requestAnimationFrame(look)
      }
      look()
    })
    for (let at = begin; at < text.length; at += 120)
      await timeline.send(partDelta("prt_grows", text.slice(at, at + 120)), 40)
    await expect(answer.getByText("Then that")).toBeVisible()
    // The last lines get their colours too.
    await expect(answer.locator("pre .line").nth(49).locator("span").nth(3)).toBeVisible()
    const seen = await page.evaluate(() => (window as unknown as { seen: { frames: number; without: number } }).seen)
    expect(seen.frames).toBeGreaterThan(20)
    expect(seen.without).toBe(0)
  })
}

test("code that waits behind code nobody gets through has its colours later", async ({ page }) => {
  const slow = (end: string) => `\`\`\`cpp\n${"a.".repeat(14_900)}${end}\n\`\`\`\n\n`
  const good = `\`\`\`ts\n${"const a: number = 1 // note\n".repeat(95)}\`\`\`\n`
  await open(page, true, `START\n\n${slow("")}${slow("x")}${slow("y")}${good}`)
  const last = page.locator('[data-component="markdown"]', { hasText: "START" }).locator("pre").last()
  await expect(last).toContainText("const a: number", { timeout: 20_000 })
  await expect(last.locator("span[style*='--syntax-']").first()).toBeAttached({ timeout: 25_000 })
})

test("a link's title or address cannot give the link a style of its own", async ({ page }) => {
  await open(
    page,
    true,
    `START [one](x 'y" style="position:fixed;inset:0') and [two](<x" style="position:fixed>) and [three](x 'say "hi"')`,
  )
  const links = page.locator('[data-component="markdown"]', { hasText: "START" }).getByRole("link")
  await expect(links).toHaveCount(3)
  expect(await links.evaluateAll((list) => list.map((link) => link.getAttribute("style")))).toEqual([null, null, null])
  await expect(links.last()).toHaveAttribute("title", 'say "hi"')
})

test("late colours are asked for once, next to code that never gets any", async ({ page }) => {
  const slow = (end: string) => `\`\`\`cpp\n${"a.".repeat(12_000)}${end}\n\`\`\`\n\n`
  const heavy = `\`\`\`ts\n${`${"{".repeat(200)}\n`.repeat(9)}\`\`\`\n\n`
  await open(page, true, `START\n\n${heavy.repeat(3)}${slow("")}${slow("x")}\`\`\`ts\nconst small = 1\n\`\`\`\n`)
  const last = page.locator('[data-component="markdown"]', { hasText: "START" }).locator("pre").last()
  await expect(last.locator("span[style*='--syntax-']").first()).toBeAttached({ timeout: 40_000 })
  // Nothing is drawn again after that.
  await last.evaluate((element) => element.setAttribute("data-seen", ""))
  await page.waitForTimeout(10_000)
  await expect(last).toHaveAttribute("data-seen", "")
})
