import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { Global } from "@vectordevai/core/global"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { PlanFile } from "@/session/plan-file"
import { Session } from "@/session/session"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { tmpdir } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { TestLLMServer } from "../lib/llm-server"
import { approve, layer, planned, project, say, step, tools, view } from "../lib/plan"

const it = testEffect(layer)
const request = { op: { op: "request" }, agent: "plan" }
const L = SessionPlan.LIMITS

const plan = (title = "Fix the header"): SessionPlan.Plan => ({
  version: "plan_test",
  title,
  goal: "A header that fits",
  steps: [
    { id: "step_1", title: "Narrow it", description: "", files: [{ path: "src/a.ts", isNew: false }], substeps: [] },
  ],
})

/** Runs one scripted plan_write in a marked planning turn and returns its stored call. */
const write = Effect.fnUntraced(function* (input: Record<string, unknown>) {
  const llm = yield* TestLLMServer
  const sessions = yield* Session.Service
  const chat = yield* sessions.create({ title: "Plan" })
  yield* llm.tool("plan_write", input)
  yield* llm.text("done")
  yield* say(chat.id, "Plan the change", request)
  return tools(yield* sessions.messages({ sessionID: chat.id }))[0]
})

const metadata = (call: SessionV1.ToolPart) => (call.state.status === "completed" ? call.state.metadata : undefined)

describe("plan_write", () => {
  it.instance(
    "saves a plan the shared code reads, with ids and a version of its own",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* project()
        const call = yield* write({
          title: " Fix the header ",
          steps: [
            step("Narrow it", {
              id: "made-up",
              files: [
                { path: "./src//a.ts" },
                { path: path.join(directory, "src", "b.ts"), isNew: true },
                { path: "src\\c.ts" },
              ],
              substeps: [{ text: "bun test", command: true }, { text: "Look" }],
            }),
            step("Check it", { description: "By eye" }),
          ],
        })
        expect(call.state).toMatchObject({ status: "completed", output: "Plan saved. Stop here; the person decides." })
        const written = SessionPlan.decodeWritten(metadata(call))
        if (written._tag === "None") throw new Error("The metadata is not a written plan")
        const saved = written.value.plan
        expect(saved.title).toBe("Fix the header")
        expect(saved.steps[0].files).toEqual([
          { path: "src/a.ts", isNew: false },
          { path: "src/b.ts", isNew: true },
          { path: "src/c.ts", isNew: false },
        ])
        expect(saved.steps[0].substeps).toEqual([{ text: "bun test", command: true }, { text: "Look" }])
        expect(saved.steps.map((item) => item.id)).not.toContain("made-up")
        expect(new Set(saved.steps.map((item) => item.id)).size).toBe(2)
      }),
    { git: true },
  )

  it.instance(
    "a revision keeps the ids it names, has a new version and rewrites the same file",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Revise" })
        const first = yield* planned(chat.id)
        const file = (yield* view(chat.id)).file
        yield* llm.tool("plan_write", {
          title: "Another title",
          steps: [step("New"), step("Second", { id: first.steps[1].id })],
        })
        yield* llm.text("done")
        yield* say(chat.id, "Drop the first step", request)
        // The agent read the plan with its ids.
        expect(JSON.stringify((yield* llm.inputs).at(-2)?.messages)).toContain(first.steps[1].id)
        const next = yield* view(chat.id)
        expect(next.plan?.version).not.toBe(first.version)
        expect(next.plan?.steps[1].id).toBe(first.steps[1].id)
        expect(next.plan?.steps[0].id).not.toBe(first.steps[0].id)
        expect(next.file).toBe(file)
        const folder = path.join(directory, ".vector", "plans")
        expect((yield* Effect.promise(() => fs.readdir(folder))).toSorted()).toEqual([
          ".gitignore",
          path.basename(file ?? ""),
        ])
        const copy = yield* Effect.promise(() => fs.readFile(path.join(folder, path.basename(file ?? "")), "utf8"))
        expect(copy.split("\n")[0]).toBe("A copy of the plan. Change the plan in Vector's Plan pane.")
        expect(copy).toContain("Another title")
      }),
    { git: true },
  )

  it.instance(
    "refuses a plan past a limit, with two steps of one id or a path outside the project, and says why",
    () =>
      Effect.gen(function* () {
        yield* project()
        const one = [step("One")]
        const refused: [Record<string, unknown>, string][] = [
          [
            { title: "t".repeat(L.title + 1), steps: one },
            `The title is ${L.title + 1} characters long; the limit is ${L.title}.`,
          ],
          [{ title: " ", steps: one }, "The plan needs a title."],
          [{ title: "t", goal: "g".repeat(L.text + 1), steps: one }, "The goal is"],
          [{ title: "t", steps: [] }, "at least one step"],
          [{ title: "t", steps: Array.from({ length: L.steps + 1 }, () => step("x")) }, `the limit is ${L.steps}`],
          [{ title: "t", steps: [step("a", { id: "x" }), step("b", { id: "x" })] }, 'Two steps have the id "x"'],
          [{ title: "t", steps: [step("a", { description: "d".repeat(L.text + 1) })] }, "Step 1's description is"],
          [
            {
              title: "t",
              steps: [step("a", { files: Array.from({ length: L.files + 1 }, (_, i) => ({ path: `f${i}` })) })],
            },
            `the limit is ${L.files}`,
          ],
          [
            {
              title: "t",
              steps: [step("a", { substeps: Array.from({ length: L.substeps + 1 }, () => ({ text: "x" })) })],
            },
            `the limit is ${L.substeps}`,
          ],
          ...["/etc/passwd", "../up.ts", "src/../../up.ts", "..\\up.ts", "~/x", "C:\\x", "."].map(
            (file): [Record<string, unknown>, string] => [
              { title: "t", steps: [step("a", { files: [{ path: file }] })] },
              "which is not a file in the project",
            ],
          ),
        ]
        for (const [input, reason] of refused) {
          const call = yield* write(input)
          expect([reason, call.state.status]).toEqual([reason, "error"])
          expect(call.state.status === "error" ? call.state.error : "").toContain(reason)
        }
      }),
    { git: true },
    30_000,
  )

  it.instance(
    "a copy that cannot be written leaves the plan saved and names no file",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* project()
        yield* Effect.promise(() => fs.writeFile(path.join(directory, ".vector", "plans"), "in the way"))
        const call = yield* write({ title: "t", steps: [step("One")] })
        expect(call.state.status).toBe("completed")
        expect(metadata(call)?.file).toBeUndefined()
        expect(SessionPlan.decodeWritten(metadata(call))._tag).toBe("Some")
      }),
    { git: true },
  )

  it.instance(
    "writing the copy keeps the workspace trusted",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* project()
        const before = yield* Effect.promise(() => WorkspaceTrust.snapshot(directory, []))
        const call = yield* write({ title: "t", steps: [step("One")] })
        expect(metadata(call)?.file).toStartWith(".vector/plans/")
        expect((yield* Effect.promise(() => WorkspaceTrust.snapshot(directory, []))).fingerprint).toBe(
          before.fingerprint,
        )
      }),
    { git: true },
  )
})

describe("plan_step", () => {
  it.instance(
    "reports with the current version, repeats the next step in full and refuses an unknown step",
    () =>
      Effect.gen(function* () {
        const { llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Run" })
        const saved = yield* planned(chat.id, [
          step("First"),
          step("Second", {
            description: "The second thing",
            files: [{ path: "b.ts" }],
            substeps: [{ text: "make", command: true }],
          }),
        ])
        const [one, two] = saved.steps
        yield* llm.tool("plan_step", { step: one.id, status: "running" })
        yield* llm.tool("plan_step", { step: one.id, status: "done" })
        yield* llm.tool("plan_step", { step: "nope", status: "done" })
        yield* llm.tool("plan_step", { step: two.id, status: "running", substep: 3 })
        yield* llm.tool("plan_step", { step: two.id, status: "running", substep: 0 })
        yield* llm.tool("plan_step", { step: two.id, status: "skipped", note: "Not needed" })
        yield* llm.text("done")
        yield* approve(chat.id, saved.version)
        const calls = tools(yield* sessions.messages({ sessionID: chat.id })).filter(
          (call) => call.tool === "plan_step",
        )
        expect(calls.map((call) => call.state.status)).toEqual([
          "completed",
          "completed",
          "error",
          "error",
          "completed",
          "completed",
        ])
        const done = calls[1].state
        if (done.status !== "completed") throw new Error("The step was not reported")
        expect(done.metadata?.planStep).toEqual({ version: saved.version, step: one.id, status: "done" })
        for (const part of ["Second", two.id, "The second thing", "b.ts", "run `make`"])
          expect(done.output).toContain(part)
        expect(JSON.stringify(calls[2].state)).toContain(two.id)
        expect(JSON.stringify(calls[5].state)).toContain("Every step is finished")
        expect((yield* view(chat.id)).state).toBe("done")
      }),
    { git: true },
  )
})

describe("PlanFile.write", () => {
  const instance = (directory: string, vcs?: "git") =>
    ({ directory, worktree: directory, project: { vcs } }) as unknown as Parameters<
      typeof PlanFile.write
    >[0]["instance"]
  const save = (directory: string, name?: string, title?: string) =>
    Effect.runPromise(
      PlanFile.write({ plan: plan(title), instance: instance(directory, "git"), ...(name ? { name } : {}) }),
    )

  test("names the file by day and title, and never takes a name in use", async () => {
    await using tmp = await tmpdir()
    const first = await save(tmp.path)
    expect(first).toMatch(/^\.vector\/plans\/\d{4}-\d{2}-\d{2}-fix-the-header\.md$/)
    expect(await save(tmp.path)).toBe(first?.replace(".md", "-2.md"))
    expect(await save(tmp.path, undefined, "../../日本")).toMatch(/\d-plan\.md$/)
    expect(await fs.readFile(path.join(tmp.path, ".vector", "plans", ".gitignore"), "utf8")).toBe("*\n")
  })

  test("keeps a .gitignore the folder has", async () => {
    await using tmp = await tmpdir()
    await fs.mkdir(path.join(tmp.path, ".vector", "plans"), { recursive: true })
    await fs.writeFile(path.join(tmp.path, ".vector", "plans", ".gitignore"), "mine\n")
    expect(await save(tmp.path)).toBeDefined()
    expect(await fs.readFile(path.join(tmp.path, ".vector", "plans", ".gitignore"), "utf8")).toBe("mine\n")
  })

  // Making a link needs a right that a Windows account may not have.
  test.skipIf(process.platform === "win32")(
    "follows no link on the way, and leaves what it points at alone",
    async () => {
      const name = "2026-01-01-x.md"
      for (const at of [".vector", ".vector/plans", `.vector/plans/${name}`, ".vector/plans/.gitignore"]) {
        await using tmp = await tmpdir()
        await using outside = await tmpdir()
        const folder = !path.extname(at) || at === ".vector"
        const target = folder ? outside.path : path.join(outside.path, "target")
        if (!folder) await fs.writeFile(target, "theirs")
        await fs.mkdir(path.dirname(path.join(tmp.path, at)), { recursive: true })
        await fs.symlink(target, path.join(tmp.path, at))
        const before = await fs.readdir(outside.path)
        expect([at, await save(tmp.path, name)]).toEqual([at, undefined])
        expect(await fs.readdir(outside.path)).toEqual(before)
        if (!folder) expect(await fs.readFile(target, "utf8")).toBe("theirs")
      }
    },
  )

  test("without Git the copy goes to Vector's data folder", async () => {
    await using tmp = await tmpdir()
    const file = await Effect.runPromise(PlanFile.write({ plan: plan(), instance: instance(tmp.path) }))
    expect(path.dirname(file ?? "")).toBe(path.join(await fs.realpath(Global.Path.data), "plans"))
    expect(await fs.readdir(tmp.path)).toEqual([])
    await fs.rm(file ?? "")
  })
})
