// Renders the transcript of the Chat board (view=session / running) in the real app, flag on.
//
//   bun e2e/tools/u13-transcript-shot.ts <session|running> <out.png> [--legacy] [--col]
//
// Needs the dev server: VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bun run dev -- --host 127.0.0.1 --port 3017
// Fakes only (mockVectorServer); every request that is not this machine is aborted. Write out.png outside the repo.
import { chromium } from "@playwright/test"
import { resolve } from "node:path"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"

const [state = "session", out = "shot.png", ...flags] = process.argv.slice(2)
const legacy = flags.includes("--legacy")
const base = process.env.APP_URL ?? "http://127.0.0.1:3017"
const directory = "C:/Vector/Signature"
const sessionID = "ses_sig_u13"
const projectID = "proj_sig_u13"
const model = { providerID: "codium", modelID: "codium-auto" }
const T0 = new Date("2026-12-09T11:42:00").getTime()

const user = {
  info: {
    id: "msg_u1",
    sessionID,
    role: "user",
    time: { created: T0 },
    agent: "build",
    model,
    summary: {
      diffs: [
        {
          file: "packages/app/src/features/pull-requests/ai-review.ts",
          additions: 84,
          deletions: 12,
          patch: "@@ -1 +1 @@\n-a\n+b\n",
          before: "a\n",
          after: "b\n",
        },
        {
          file: "packages/app/src/features/pull-requests/pull-requests.tsx",
          additions: 41,
          deletions: 6,
          patch: "@@ -1 +1 @@\n-a\n+b\n",
          before: "a\n",
          after: "b\n",
        },
      ],
    },
  },
  parts: [
    {
      id: "prt_u1",
      sessionID,
      messageID: "msg_u1",
      type: "text",
      text: "Warn in the Vectorscope review panel when a finding\u2019s model evidence is missing or older than the diff. Keep the panel layout as it is.",
    },
  ],
}
const tool = (id: string, name: string, input: Record<string, unknown>, state: Record<string, unknown>) => ({
  id,
  sessionID,
  messageID: "msg_a1",
  type: "tool",
  callID: `call_${id}`,
  tool: name,
  state: {
    status: "completed",
    input,
    output: "",
    title: "",
    metadata: {},
    time: { start: T0 + 2000, end: T0 + 43000 },
    ...state,
  },
})
const text = (id: string, value: string) => ({ id, sessionID, messageID: "msg_a1", type: "text", text: value })
const assistant = {
  info: {
    id: "msg_a1",
    sessionID,
    role: "assistant",
    time: { created: T0 + 1000, completed: state === "running" ? undefined : T0 + 90000 },
    parentID: "msg_u1",
    modelID: model.modelID,
    providerID: model.providerID,
    mode: "build",
    agent: "build",
    path: { cwd: directory, root: directory },
    cost: 0,
    tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    finish: state === "running" ? undefined : "stop",
  },
  parts: [
    text(
      "prt_a01",
      "I\u2019ll find where Vectorscope builds findings, add an evidence check, then show a warning row in the panel.",
    ),
    tool(
      "prt_a02",
      "grep",
      { pattern: "modelEvidence", path: "packages/app/src" },
      { output: "6 matches", metadata: { matches: 6 } },
    ),
    tool("prt_a03", "read", { filePath: "packages/app/src/features/pull-requests/ai-review.ts" }, { output: "x" }),
    tool("prt_a04", "read", { filePath: "packages/app/src/features/pull-requests/pull-requests.tsx" }, { output: "x" }),
    text("prt_a06", "That path moved; findings are built in `ai-review.ts`."),
    tool(
      "prt_a07",
      "bash",
      { command: "pnpm --filter @vector/app typecheck" },
      { output: "ok", metadata: { exit: 0, output: "ok" } },
    ),
    tool(
      "prt_a075",
      "webfetch",
      { url: "packages/app/src/vectorscope/findings.ts" },
      { status: "error", error: "File not found: packages/app/src/vectorscope/findings.ts", output: undefined },
    ),
    text(
      "prt_a08",
      "Findings now carry an evidence state: checked, missing or stale. The review card shows a note for missing and stale evidence. I asked Vectorscope to review the change.",
    ),
    ...(state === "running"
      ? [
          tool(
            "prt_a09",
            "bash",
            { command: "pnpm --filter @vector/core test model-evidence" },
            { status: "running", time: { start: T0 + 80000 } },
          ),
        ]
      : []),
  ],
}

if (state === "thinking") {
  assistant.parts = []
  ;(assistant.info as Record<string, unknown>).time = { created: T0 + 1000 }
  user.info.summary.diffs = []
}
if (state === "error") {
  ;(assistant.info as Record<string, unknown>).error = {
    name: "UnknownError",
    data: { message: "The model returned an empty response. Try again, or pick another model." },
  }
  user.info.summary.diffs = []
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
try {
  const context = await browser.newContext({
    viewport: { width: 1520, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
  })
  await context.route(
    (url) => !["127.0.0.1", "localhost"].includes(url.hostname),
    (route) => route.abort(),
  )
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(String(e)))
  await mockVectorServer(page, {
    baseURL: base,
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "vector",
      time: { created: 1, updated: 1 },
      sandboxes: [],
    },
    provider: {
      all: [
        {
          id: model.providerID,
          name: "Codium",
          models: { [model.modelID]: { id: model.modelID, name: "Codium Auto", limit: { context: 200000 } } },
        },
      ],
      connected: [model.providerID],
      default: { [model.providerID]: model.modelID },
    },
    sessions: [
      {
        id: sessionID,
        slug: "s",
        projectID,
        directory,
        title: "Warn on review model evidence",
        version: "dev",
        time: { created: T0, updated: T0 },
      },
    ],
    pageMessages: () => ({ items: [user, assistant] }),
    sessionStatus: { [sessionID]: { type: state === "running" || state === "thinking" ? "busy" : "idle" } },
  })
  await page.addInitScript(
    ({ directory, legacy, EXPAND }) => {
      if (!legacy) localStorage.setItem("vector.signature.v1", "1") // the first-paint mirror; U07 mounts SignatureRootAttribute
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "settings.v3",
        JSON.stringify({
          general: { editToolPartsExpanded: EXPAND, shellToolPartsExpanded: EXPAND, showReasoningSummaries: true },
          ...(legacy ? {} : { shell: { signatureChoice: true } }),
        }),
      )
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
    },
    { directory, legacy, EXPAND: flags.includes("--expand") },
  )
  await page.goto(`${base}/${base64Encode(directory)}/session/${sessionID}`)
  // Until U07 imports @vectordevai/ui/signature/styles in app.tsx, load the tokens here.
  if (!legacy)
    await page.addStyleTag({ url: `${base}/@fs${resolve(import.meta.dir, "../../../ui/src/signature/index.css")}` })
  await page
    .locator("#vector-launch")
    .waitFor({ state: "detached", timeout: 60_000 })
    .catch(() => {})
  await page.locator('[data-component="session-turn"]').first().waitFor({ timeout: 60_000 })
  await page.evaluate(() => document.fonts.ready)
  if (!legacy && flags.includes("--swap-root")) {
    // Until U07 lands, mimic its root: drop the legacy shell hook so [data-vector-shell] !important rules stay out.
    await page.evaluate(() =>
      document.querySelectorAll("[data-vector-shell]").forEach((el) => el.removeAttribute("data-vector-shell")),
    )
  }
  await page.waitForTimeout(3000)
  if (flags.includes("--expand")) {
    await page.locator("[data-component=context-tool-group-trigger]").first().click()
    await page.waitForTimeout(500)
  }
  const hover = flags.find((f) => f.startsWith("--hover="))
  if (hover) {
    await page.locator(hover.slice(8)).first().hover()
    await page.waitForTimeout(400)
  }
  if (process.env.PROBES) await page.evaluate((v) => sessionStorage.setItem("__probes", v), process.env.PROBES)
  if (flags.includes("--probe"))
    console.log(
      JSON.stringify(
        await page.evaluate(() => {
          const out: Record<string, unknown> = {}
          const q = (sel: string) => document.querySelector<HTMLElement>(sel)
          const probes = JSON.parse(sessionStorage.getItem("__probes") ?? "null") ?? [
            '[data-slot="user-message-text"]',
            '[data-slot="basic-tool-tool-title"]',
            '[data-slot="collapsible-arrow-icon"]',
            '[data-slot="collapsible-arrow-icon"] svg',
            '[data-component="vxs-edited-card"]',
            '[data-slot="vxs-edited-review"]',
            '[data-component="text-part"] code',
          ]
          for (const sel of probes) {
            const el = q(sel)
            const c = el && getComputedStyle(el)
            out[sel] = c
              ? {
                  color: c.color,
                  bg: c.backgroundColor,
                  border: c.border,
                  font: `${c.fontWeight} ${c.fontSize}/${c.lineHeight} ${c.fontFamily.slice(0, 24)}`,
                  w: Math.round(el.getBoundingClientRect().width),
                  h: Math.round(el.getBoundingClientRect().height),
                  op: c.opacity,
                }
              : null
          }
          return out
        }),
      ),
    )
  if (flags.includes("--raw"))
    console.log(
      JSON.stringify(
        await page.evaluate(async (id) => {
          const r = await fetch(`http://127.0.0.1:3017/session/${id}/message?limit=80`)
          const j = await r.json()
          return (j.items ?? j)[0]?.info
        }, sessionID),
      ),
    )
  if (flags.includes("--dump"))
    console.log(
      JSON.stringify(
        await page.evaluate(() =>
          [...document.querySelectorAll("[data-timeline-row]")].map((el) => {
            const r = el.getBoundingClientRect()
            return [
              el.getAttribute("data-timeline-row"),
              Math.round(r.top),
              Math.round(r.height),
              (el.textContent ?? "").slice(0, 40),
            ]
          }),
        ),
        null,
        0,
      ),
    )
  const clipFlag = flags.find((f) => f.startsWith("--clip="))
  const clip = clipFlag
    ? (([x, y, width, height]) => ({ x, y, width, height }))(
        clipFlag.slice(7).split(",").map(Number) as [number, number, number, number],
      )
    : undefined
  await page.screenshot({ path: out, animations: "disabled", clip })
  if (errors.length) console.error(errors.join("\n"))
  console.log(out)
} finally {
  await browser.close()
}
