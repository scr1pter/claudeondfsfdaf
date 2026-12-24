import { expect, test } from "bun:test"
import path from "node:path"
import { legacyName } from "@vectordevai/core/flag/legacy"
import { siteBoard } from "../scripts/boards/source"
import { boardText } from "../scripts/boards/compile"
import { boardNames } from "../src/boards/load"
import { brainCopy, brainRelease, previewCopy, publishedDesktopVersion } from "../src/data/vector-releases"

// The home page says who Vector is for and why, in a few lines around seven screens of the app that play. Every claim on
// it has to hold for the desktop release it ships with, and everything that is not in that release has to say so.
const web = path.join(import.meta.dir, "..")
const repo = path.join(web, "../..")
// Template text wraps across lines, so the copy is compared with its whitespace folded.
const read = async (file: string) => (await Bun.file(path.join(web, file)).text()).replace(/\s+/g, " ")
const lander = await read("src/components/Lander.astro")
const index = await read("src/pages/index.astro")
const footer = await read("src/components/marketing/SiteFooter.astro")
// The review pipeline diagram is drawn by its own component, so its words are page text too.
const pipeline = await read("src/components/marketing/ReviewPipeline.astro")
// The app's screens on the site are the design boards, in the words visitors see.
const boards = await Promise.all(boardNames.map(async (name) => ({ name, text: boardText(await siteBoard(name)) })))
const page = [lander, index, footer, pipeline].join("\n")
// Link targets are left out: an address can name a size, though no page text does.
const visible = page.replace(/href(?:: |=)"[^"]*"/g, "")
// What a reader sees: no comments, no styles and no markup.
const words = lander
  .replace(/<style>.*<\/style>/, "")
  .replace(/<[^>]+>/g, " ")
  .replace(/\s+/g, " ")

// The brain ships in desktop 1.99.110, built in this tree, and the site deploys from main. The docs and the
// investor page name that release, and say it is coming until the download page offers it, then that it is new in it.
test("the brain's release labels say coming in desktop 1.99.110 until that release is published, then new in it", () => {
  for (const version of ["1.99.108", "1.99.109"])
    expect(brainCopy(version)).toMatchObject({
      kicker: "coming in desktop 1.99.110",
      since: "Coming in desktop 1.99.110:",
    })
  for (const version of ["1.99.110", "1.99.111", "1.100.0", "2.0.0"])
    expect(brainCopy(version)).toMatchObject({ kicker: "new in desktop 1.99.110", since: "From desktop 1.99.110," })
  expect(brainRelease).toEqual(brainCopy(publishedDesktopVersion))
  for (const version of ["1.99.109", "1.99.110"])
    for (const label of Object.values(brainCopy(version))) expect(label).not.toMatch(/\bexactly\b|\bprojects?\b/i)
})

// The owner's direction for the home page (23 December 2026): the devtool for solopreneurs and micro-startups who write
// code and work with agents, and not for vibe coding, which is said once.
test("the home page says who Vector is for, and who it is not for, once", async () => {
  const source = await Bun.file(path.join(web, "src/pages/index.astro")).text()
  expect(lander).toContain('<h1 id="hero-title"> The devtool for solopreneurs and micro-startups&nbsp;that{" "}')
  expect(lander.match(/<h1/g)).toHaveLength(1)
  expect(lander).toContain(
    '<p class="lead">Built for people who write code and work with agents. Not for vibe coding.</p>',
  )
  expect(page.match(/vibe/gi)).toHaveLength(1)
  expect(source).toContain('title="Vector: the devtool for solopreneurs and micro-startups"')
  expect(source).toContain('socialTitle="The devtool for solopreneurs and micro-startups"')
  // A search result shows about 160 characters of the description.
  const description = source.match(/description="([^"]*)"/)?.[1] ?? ""
  expect(description).toStartWith("Built for people who write code and work with agents.")
  expect(description.length).toBeLessThanOrEqual(160)
  // The brain's own name, everywhere: never the owner's slip for it, which is built here so this file does not spell it.
  expect(page).not.toMatch(new RegExp(["g", "brain"].join(""), "i"))
})

// The screens are Vector 2's, which is not out. The line that says so leaves by itself with that release.
// The end of the headline changes, as it did on the page before this one. Each ending has to be true of the app people
// download today, and a screen reader gets all of them at once instead of a line that keeps changing.
test("every ending of the headline finishes its sentence and is true today", async () => {
  const endings = Array.from(
    lander.match(/const endings = \[(.*?)\]/)![1]!.matchAll(/"([^"]+)"/g),
    (match) => match[1]!,
  )
  expect(endings).toEqual([
    "has an agent of its own.",
    "remembers what you decided.",
    "can have a judge check its work.",
    "can review code before you merge.",
    "runs agents side by side.",
    "works on your own keys.",
    "works with a model on your computer.",
    "hosts Claude Code and Codex too.",
  ])
  expect(lander).toMatch(/<span class="ending" data-endings=\{JSON\.stringify\(endings\)\} aria-hidden="true">/)
  expect(lander).toContain('<span class="sr-only">{endings.map(')
  // It stands still for people who asked for less motion.
  expect(lander).toContain('!matchMedia("(prefers-reduced-motion: reduce)").matches')
})

test("the home page says its screens show the next version until that version is the one to download", () => {
  for (const version of ["1.99.112", "1.99.121", "1.100.0"])
    expect(previewCopy(version)).toBe("The screens on this page show the next version of Vector.")
  for (const version of ["2.0.0", "2.1.0"]) expect(previewCopy(version)).toBeUndefined()
  expect(lander).toContain('{preview && <p class="note" data-quiet>{preview}</p>}')
  expect(lander).toContain("Deep research is a preview.")
})

// What the page says next to Claude Code and Codex, as their makers' own pages had it on the date it gives.
test("the comparison is dated, linked and fair to Claude Code and Codex", () => {
  const compare = lander.slice(lander.indexOf("const checked ="), lander.indexOf('<div class="home">'))
  expect(lander).toContain('const checked = "23 December 2026"')
  expect(lander).toContain("Checked on {checked}.")
  expect(lander).toContain(
    "No Claude or ChatGPT plan you can buy by yourself comes with zero data retention. A model on your own computer needs nobody’s approval.",
  )
  expect(compare.match(/what: "/g)!.length).toBeLessThanOrEqual(5)
  // Each maker's answer is there when it has the feature.
  for (const cell of [
    "Enterprise and API accounts Anthropic approves",
    "API accounts OpenAI approves",
    "Through Ollama. Anthropic does not support it.",
    "Through Ollama or LM Studio",
    "OpenAI’s. Others through a settings file.",
    "$20 a month with usage included, $17 billed yearly, or pay by use",
    "Free to start, then from $8 a month, or pay by use",
  ])
    expect(compare).toContain(cell)
  // Vector's ZDR mode is not in the published release, so its cell says the next version until the release switch turns.
  // A key from either maker needs the same approval inside Vector, and the cell says that too.
  expect(compare).toMatch(/release121\.shipped \? "Local models, or [^"]*" : "Next version: local models, or /)
  expect(compare.match(/keep nothing\. Anthropic and OpenAI must approve you\."/g)).toHaveLength(2)
  const links = Array.from(compare.matchAll(/"(https:[^"]*)"/g), (match) => new URL(match[1]!).hostname)
  expect(links).toHaveLength(8)
  expect(links.filter((host) => !/(?:^|\.)(?:claude\.com|chatgpt\.com|openai\.com|ollama\.com)$/.test(host))).toEqual(
    [],
  )
  // Neither has no zero data retention at all, and nothing here is Vector's alone.
  expect(words).not.toMatch(
    /only Vector|no other tool|(?:Claude|Codex)[^.]*(?:has no|have no|without|lacks?|cannot|can't)|cheaper than|better than/i,
  )
})

// What the page says of memory and money, only as far as the code backs it: brain.db sits in Vector's data folder on this
// computer, Settings → Memory lists what was learned with undo and erase, and a provider's key goes to that provider.
test("the page says whose prompts and data they are, and no more", async () => {
  expect(await Bun.file(path.join(repo, "packages/core/src/brain/database.ts")).text()).toContain(
    "BrainPaths.directory(Global.Path.data)",
  )
  const memory = await Bun.file(path.join(repo, "packages/app/src/components/settings-v2/memory.tsx")).text()
  expect(memory).toContain('action: "undo"')
  expect(memory).toContain("current.memory.erase(")
  expect(lander).toContain(
    "Vector Brain keeps each repository’s lessons and can search documents by meaning, on your computer.",
  )
  expect(lander).toContain("Run a model on your own computer with Vector Local, and no AI company sees your prompts.")
  // Plan mode locks the edit tools, not the shell, and a report cites quotes without citing every sentence.
  expect(lander).toContain("Plan first. The edit tools stay locked until you say go.")
  expect(lander).not.toMatch(/nothing changes until|every claim/i)
  expect(lander).toContain("The app is free. Bring your own keys, and you pay your provider and nothing to Vector.")
  expect(page).not.toMatch(/\bfully\b|controlled only by you|only you control|your prompts never/i)
  expect(lander).not.toMatch(/Vector (now )?(learns|remembers)[^.]*today/i)
})

// Request sizing and the Run Guard are in the desktop app; the terminal gets them with the next CLI release. Every
// sentence on the page that names one says so.
test("request sizing and the Run Guard are called desktop features wherever the page names them", () => {
  const sentences = page
    .replace(/<[^>]+>/g, " ")
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => /Run Guard|is sized|sizes each request|stops a run/i.test(sentence))
  expect(sentences.filter((sentence) => !/desktop/i.test(sentence))).toEqual([])
})

// "Low-cost" rests on one published benchmark: the integrated HTTP cells of the efficiency archive, Vector on the
// Messages API against Claude Code at the same rates. The README quoted it until it was reduced to one word (owner,
// 24 October 2026); the investor page's footnote quotes it now, and test/investor-page.test.ts holds its range and
// caveats to the archive.
test("the investor page's cost claim dates the runtime the efficiency archive froze, and no page goes past it", async () => {
  const investors = await read("src/pages/investors.astro")
  // The archive freezes one revision of the runtime, committed on 11 October 2026. The footnote gives that date, not
  // the commit or the archive's place in Vector's repository, which readers of the public page cannot open. The
  // landing page no longer carries the note (owner, 27 October 2026).
  const archive = await Bun.file(path.join(repo, "docs/benchmarks/vector-efficiency-2026-10/README.md")).text()
  const revision = archive.match(/integrated command-line runtime is frozen at `([0-9a-f]{40})`/)?.[1]
  expect(revision).toBeDefined()
  expect(lander).not.toContain("Low cost, measured")
  expect(investors).toContain("Vector's runtime as of 11 October 2026 and Claude Code 2.1.215")
  // The frontmatter's comment may point at the archive; the page it renders does not.
  const rendered = investors.slice(investors.indexOf("---", 3) + 3)
  expect(rendered).not.toContain(revision!.slice(0, 7))
  expect(rendered).not.toContain("docs/benchmarks")
  // Never a bare superlative, and nothing from the archive where Claude Code or Codex comes out ahead.
  expect(
    [page, investors].filter((text) =>
      /\bcheapest\b|\blowest[- ]cost\b|MiB|wall[- ]time|Codex [^,.]*cheaper/i.test(text),
    ),
  ).toEqual([])
})

// The home page no longer mentions the planned model; the investor and Codium pages do, and their own tests hold them.
test("the page gives no size for a model of Vector's own, no base model and no compute provider", () => {
  expect(visible).not.toMatch(
    /\d+B\+?[- ](?:parameters?|model)|\bactive (?:per token|param\w*)|parameters active|\bactivated\b|\bA\d+B\b|parameters (?:per|for every) token/i,
  )
  expect(page).not.toMatch(/Velocity[^.]*\b(?:built on|based on|fine-tun\w*|base model)\b|compute credits|Nebius/i)
})

test("what is not live when the page ships is labelled, and what ships with it is not", () => {
  // Free models run on Vector's account for every signed-in person, never on a shared allowance they could use up or on
  // an account of their own.
  expect(page).not.toMatch(/shared allowance|allow shared use/i)
  expect(lander).not.toMatch(/connect a free OpenRouter account|your own OpenRouter account/i)
  expect(page).not.toContain("Models included with Vector")
  expect(page).not.toMatch(/no matter which model|whichever model/i)
  // Nothing says subagents have no cap.
  expect(page).not.toMatch(/eight subagents at once|subagents[^."]*no cap|no cap[^."]*subagents/i)
  // Only Vector's own agent's runs are priced, and a spend cap is never a promise to the cent.
  expect(page).not.toMatch(/\bexactly\b|never exceeds|guaranteed|holds a run to|every chat priced|prices every chat/i)
  expect(page).not.toMatch(/cost of every run|economics of every run|absolute privacy|really cost|all of it stays/i)
  // The judge is off by default; there is no hosted agent; inviting is a terminal command.
  expect(lander).toContain("an LLM judge can check the work against your request")
  expect(page).not.toMatch(/verifies (?:its work )?before|from the cloud|invites your team/i)
  // No screen shows a dollar figure of zero for tokens it spent.
  expect(boards.filter((board) => board.text.includes("$0.00")).map((board) => board.name)).toEqual([])
})

test("no screen shows a Publish button", () => {
  // From desktop 1.99.109, publishing lives in Vector Cloud, reached from Home; the session's browser has no
  // Publish button (session-side-panel.tsx), so no screen on the site has one either.
  expect(boards.filter((board) => /\bPublish\b/.test(board.text)).map((board) => board.name)).toEqual([])
})

// The site describes two things that came in desktop 1.99.109: free models labelled "May train on your prompts" behind a
// one-time question, and the sidebar's "Repository tools" label. The app in the same tree must have both.
test.skipIf(Bun.semver.order(publishedDesktopVersion, "1.99.109") < 0)(
  "once desktop 1.99.109 is published, the app has what the page says that release brings",
  async () => {
    const source = async (dir: string) =>
      Promise.all(
        (await Array.fromAsync(new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: path.join(repo, dir) }))).map((file) =>
          Bun.file(path.join(repo, dir, file)).text(),
        ),
      )
    const app = [...(await source("packages/app/src")), ...(await source("packages/core/src"))]
    expect(app.some((text) => text.includes("May train on your prompts"))).toBe(true)
    expect(app.some((text) => text.includes("Repository tools"))).toBe(true)
    const nav = await Bun.file(path.join(repo, "packages/app/src/components/workspace-navigation.tsx")).text()
    expect(nav).not.toMatch(/>\s*Projects\s*<|Project tools/)
  },
)

test("the landing page says repository, never project, for Vector's own idea", () => {
  expect([lander, index, footer, pipeline].filter((text) => /\bprojects?\b/i.test(text))).toEqual([])
})

test("the landing page names neither the upstream project nor Cloud Services", () => {
  // The upstream name is derived from its MIT notice, so it is never written here either.
  expect(legacyName).toBeTruthy()
  expect(
    [page, ...boards.map((board) => board.text)].filter((text) => text.toLowerCase().includes(legacyName!)),
  ).toEqual([])
  expect(page).not.toMatch(/Cloud [Ss]ervices/)
})

// The screens show a sample shop, never the folder on the owner's computer that Vector itself is built in. Their other
// words are held by board-words.test.ts.
test("the screens show a sample repository, not the owner's folder", () => {
  const traces = /~\/Vectordev|>\s*Vectordev\.ai\s*<|\/Users\/|\/home\/[a-z]|\.codex\/worktrees/
  expect(boards.filter((board) => traces.test(board.text)).map((board) => board.name)).toEqual([])
})

// The number in the plugins docs is the size of the catalog the app ships (packages/app/src/components/plugins/catalog.tsx).
// Each entry of PLUGIN_CATALOG opens with a `{` alone on a line indented two spaces; the PluginDef type's own `id:` and
// `category:` fields sit above the array, so counting those lines over the whole file finds one too many.
test("the plugins docs count the app's plugin catalog", async () => {
  const catalog = await Bun.file(path.join(repo, "packages/app/src/components/plugins/catalog.tsx")).text()
  const entries = catalog
    .split("export const PLUGIN_CATALOG")[1]!
    .split(/\n\]/)[0]!
    .match(/^ {2}\{$/gm)?.length
  expect(entries).toBeGreaterThan(100)
  expect(await read("src/pages/docs/mcp-and-plugins.astro")).toContain(`lists ${entries} connectors`)
})
