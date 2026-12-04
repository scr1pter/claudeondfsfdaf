import { expect, test } from "bun:test"
import { DEFAULT_MENTIONS, parseReviewCommand } from "@vectordevai/core/review/command"

const root = new URL("../../../", import.meta.url)
const page = () => Bun.file(new URL("packages/web/src/pages/docs/vectorscope.astro", root)).text()
const github = async () => (await page()).split('<h2 id="github">')[1]!.split('<h2 id="before-you-push">')[0]!
// The repository-agent section waits in an unbuilt draft until the CLI and desktop that ship it are published.
const draft = () => Bun.file(new URL("packages/web/src/drafts/docs/vectorscope-github.astro", root)).text()

// Released 1.99.112 installs its GitHub workflow with `vector github install` and the VECTOR_CLI_TOKEN secret; the
// live page keeps those instructions and says nothing of the unreleased paths as if they were available.
test("the live GitHub section keeps the released instructions and leaves the unreleased ones out", async () => {
  const source = (await page()).replace(/\s+/g, " ")
  const copy = (await github()).replace(/\s+/g, " ")
  expect(copy).toContain("Run <code>vector github install</code> once inside a repository")
  expect(copy).toContain("add the <code>VECTOR_CLI_TOKEN</code> secret from your account page")
  expect(source).toContain("From 1.99.99, reviews and GitHub runs need your own provider credentials.")
  for (const unreleased of [
    "--own-key",
    "Run in GitHub",
    "Vector App publishing",
    "withholds credentials",
    "binder's plan",
    "CODIUM_LISTED_PERKS",
    'id="github-own-key"',
  ])
    expect(source).not.toContain(unreleased)
})

// These assertions protect the draft's contract rather than the unrelated local-review dollar-budget examples.
test("the GitHub draft keeps stable links and explains whose repository, model access and Actions minutes are used", async () => {
  const source = await draft()
  for (const anchor of [
    "github",
    "github-codium",
    "github-own-key",
    "github-limits",
    "github-schedules",
    "github-run-in-github",
    "github-follow-ups",
    "github-privacy",
  ])
    expect(source).toContain(`id="${anchor}"`)
  const copy = source.replace(/\s+/g, " ")
  expect(copy).toContain("in your own repo, on your own Actions minutes")
  expect(copy).toContain("GitHub's terms")
  expect(copy).toContain("model access")
  expect(copy).toContain("binder's plan")
  expect(copy).toContain("it is not GitHub minutes")
  expect(copy).toContain('href="/docs/codium#plans"')
  expect(copy).toContain("This path needs no Codium plan")
  expect(copy).toContain("60 days")
  expect(copy).toContain("best effort")
  expect(copy).toContain("logs are public on public repositories")
  expect(copy).toContain("do not start your other CI workflows")
  expect(copy).toContain("Explicitly opting in to Vector App publishing")
  expect(copy).not.toMatch(/[$€£]\s*\d|vector-(?:10|50|100|200)|\b(?:Plus|Pro|Max|Ultra)\s+plan/)
  expect(copy).not.toMatch(
    /\b(?:hosted|compute|cloud hours|cloud capacity|our cloud|exclusive|every PR|every pull request|guaranteed|24\/7|SLA)\b/i,
  )
  expect(copy).not.toMatch(/@vector\b|use a personal access token if you need CI/i)
  const redirects = await Bun.file(new URL("vercel.json", root)).json()
  expect(redirects.redirects).toContainEqual(
    expect.objectContaining({ source: "/docs/github", destination: "/docs/vectorscope#github" }),
  )
})

test("the draft's Codium and schedule sections require the build's listed perks and own-key instructions remain unconditional", async () => {
  const source = await draft()
  expect(source).toContain('process.env.CODIUM_LISTED_PERKS ?? ""')
  expect(source).toContain('const githubCodium = listed.has("github-agents")')
  expect(source).toContain('const githubSchedules = githubCodium && listed.has("scheduled")')
  expect(source).toContain('const githubNoSecret = githubCodium && listed.has("github-no-secret")')
  expect(source).toMatch(/\{githubCodium && \([\s\S]*?id="github-codium"[\s\S]*?\)\}\s*<h3 id="github-own-key">/)
  expect(source).toMatch(/\{githubSchedules && \([\s\S]*?Codium schedules[\s\S]*?\)\}/)
  expect(source).toMatch(/\{githubNoSecret && [^\n]*no provider API key or model secret/)
  expect(source).toContain("With your own key selected, reviews and GitHub runs use your provider credentials.")
})

test("owner acceptance retains default-off publication and actual runtime, artifact and erasure checks", async () => {
  const owner = await Bun.file(new URL("docs/vector/owner-actions/vector-mention.md", root)).text()
  for (const required of [
    "VECTOR_GITHUB_BRAIN_ENABLED",
    "CODIUM_LISTED_PERKS",
    "Register the `cloud-agents` repository handler",
    "private runner proof",
    "different newly approved Brain bytes",
    "already downloaded plaintext/keys cannot be retracted",
    "Passing fixtures do not establish",
  ])
    expect(owner).toContain(required)
  const app = await Bun.file(new URL("docs/vector/owner-actions/github-app.md", root)).text()
  for (const job of ["Vector agent", "Vector publish", "Vector review", "Vector bind"]) expect(app).toContain(job)
  expect(app).toContain("**no Actions write**")
  expect(app).toContain("pull_request_review_comment")
  expect(app).toContain("https://vectordev.ai/api/cloud-agents/mint")
  expect(app).toContain("https://vectordev.ai/api/cloud-agents/bind")
})

test("fixed public run refusals name GitHub's runners without Vector capacity promises", async () => {
  const publisher = await Bun.file(new URL("packages/engine/src/cli/cmd/github.publish.ts", root)).text()
  const table = publisher.split("export const REFUSAL_COMMENT = {")[1]!.split("} as const")[0]!
  // Inspect literal copy only; importing the CLI publisher would pull its unrelated engine application graph.
  const strings = [...table.matchAll(/"(?:[^"\\]|\\.)*"/g)].map((entry) => JSON.parse(entry[0]) as string)
  expect(strings.length).toBeGreaterThan(10)
  for (const value of strings) {
    expect(value).not.toMatch(
      /\b(?:hosted|compute|cloud hours|cloud capacity|our cloud|exclusive|every PR|every pull request|guaranteed|24\/7|SLA)\b/i,
    )
    expect(value).not.toMatch(
      /vector-(?:10|50|100|200)|\b(?:Plus|Pro|Max|Ultra) plan|dispute|fraud|past_due|payment_failed|[$€£]\s*\d/i,
    )
  }
  expect(strings).toContain("Codium runs need GitHub’s runners.")
  const api = await Bun.file(new URL("api/_lib/cloud-agents-api.ts", root)).text()
  expect(api).toContain('new ApiError(403, "RUNNER_NOT_SUPPORTED", "Use one of GitHub’s runners.")')
  expect(api).not.toContain("GitHub-hosted runner")
})

// The parser reads a verb only from the first line that starts with a mention, and once a line starts with one, that
// line alone decides. Only when none does, a mention anywhere else on a line that counts, written as a word of its own,
// starts a task. Docs that said only that first line is read told people a sentence such as "don't ask /vector to do
// this" would be ignored, and it starts a run; docs that said such a mention starts a task "too" told people a later
// "also /vector fix the typo" under "/vector review" would start one, and only the review runs.
test("the command rules say when a mention in the middle of a sentence starts a task, as the parser does", async () => {
  const copy = (await page()).split('<h3 id="reading-the-command">')[1]!.split("<h3")[0]!.replace(/\s+/g, " ")
  expect(parseReviewCommand("don't ask /vector to do this", DEFAULT_MENTIONS).kind).toBe("task")
  expect(parseReviewCommand("thanks\n/vector review\nalso /vector fix", DEFAULT_MENTIONS).kind).toBe("review")
  expect(parseReviewCommand("/vector pause\nhey /vector fix it", DEFAULT_MENTIONS).kind).toBe("pause")
  // A mid-sentence mention above the line that starts with one starts nothing either.
  expect(parseReviewCommand("hey /vector fix it\n/vector review", DEFAULT_MENTIONS).kind).toBe("review")
  expect(parseReviewCommand("> /vector fix\n`/vector fix`", DEFAULT_MENTIONS).kind).toBe("none")
  expect(copy).not.toContain("Only the first line that starts with a mention is read.")
  expect(copy).not.toContain("starts a task too")
  expect(copy).toContain("Only the first line that starts with a mention can name a verb, and that line alone decides")
  expect(copy).toContain(
    "When no line starts with a mention, a mention anywhere else on a line, written as a word of its own, starts a task",
  )
})
