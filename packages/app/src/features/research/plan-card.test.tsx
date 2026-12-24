import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { PlanCardProps } from "./plan-card"

// The research plan's card in both looks, compiled with the installed Solid preset as the share dialog's test does.
// The engine is a recording fake.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const answers: string[][][] = []
const look = { signature: false }
const cleanups: (() => void)[] = []
const query: typeof import("@tanstack/solid-query") = await import("@tanstack/solid-query")

beforeAll(() => {
  Bun.plugin({
    name: "research plan Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:app|ui|session-ui)[\\/]src[\\/].*(?<!\.test)\.tsx$/ }, async (args) => ({
        contents:
          babel.transformSync(await Bun.file(args.path).text(), {
            filename: args.path,
            babelrc: false,
            configFile: false,
            parserOpts: { plugins: ["typescript", "jsx"] },
            presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
          })?.code ?? "",
        loader: "ts",
      }))
    },
  })
  const client = {
    question: { reply: async (input: { answers: string[][] }) => void answers.push(input.answers) },
  }
  mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ client }) }))
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({ data: { message: {} }, session: { whole: () => true } }),
  }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/signature/flag", () => ({
    useSignature: () => () => look.signature,
    readSignatureMirror: () => look.signature,
  }))
  // The message box's side of the plan, which reaches the whole app; the card takes its limit from it.
  mock.module("./use-plan-question", () => ({ REPLY_LIMIT: 2_000 }))
})
beforeEach(() => void (answers.length = 0))
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const words = {
  today: { reply: "Reply to the plan", start: "Start", send: "Send reply" },
  signature: {
    reply: "vxs.research.plan.reply",
    start: "vxs.research.plan.start",
    send: "vxs.research.plan.reply.send",
  },
}

for (const name of ["today", "signature"] as const)
  test(`${name}: words typed as an answer to the plan hold Start until they are sent or cleared`, async () => {
    look.signature = name === "signature"
    const { ResearchPlanCard } = await import("./plan-card")
    const root = document.createElement("div")
    document.body.append(root)
    const props = {
      request: { id: "question_1", sessionID: "ses_1", questions: [] },
      data: {
        plan: { question: "Which cache?", subquestions: ["What is fast?"], scope: "web+brain", depth: "focused" },
      },
      onSubmit() {},
    } as unknown as PlanCardProps
    const client = new query.QueryClient()
    cleanups.push(
      web.render(
        () =>
          solid.createComponent(query.QueryClientProvider, {
            client,
            get children() {
              return solid.createComponent(ResearchPlanCard, props)
            },
          }),
        root,
      ),
    )
    const button = (text: string) =>
      [...root.querySelectorAll("button")].find((item) => item.textContent!.trim() === text)
    const field = () => root.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${words[name].reply}"]`)!
    const type = (text: string) => {
      field().value = text
      field().dispatchEvent(new window.InputEvent("input", { bubbles: true }) as never)
    }
    if (!field()) button(words[name].reply)!.click()
    type("Look at refunds too")
    button(words[name].start)!.click()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(answers).toEqual([])
    expect(button(words[name].start)!.disabled).toBe(true)
    expect(field().value).toBe("Look at refunds too")

    type(" ")
    expect(button(words[name].start)!.disabled).toBe(false)
    type("Look at refunds too")
    button(words[name].send)!.click()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(answers).toEqual([[["Look at refunds too"]]])
  })
