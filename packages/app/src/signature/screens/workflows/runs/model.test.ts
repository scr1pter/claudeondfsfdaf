import { describe, expect, test } from "bun:test"
import path from "node:path"
import { ExternalAgent } from "@vectordevai/schema/external-agent"
import { hostRows } from "@/features/agents/host-locally-model"
import {
  ago,
  groupName,
  hostStatus,
  memberName,
  otherRunModels,
  RESUMED,
  runModelNames,
  runProgress,
  runResumable,
  runWhen,
  runWorking,
  shownRuns,
  taskState,
  workerName,
} from "./model"

const NOW = Date.parse("2026-11-20T12:00:00.000Z")
const task = (status: Parameters<typeof taskState>[0]) =>
  ({ id: status, title: status, status, role: "implement" }) as Parameters<typeof runProgress>[0]["tasks"][number]

describe("runs", () => {
  test("a working run counts the tasks that started, any other the finished ones", () => {
    const tasks = [task("complete"), task("queued"), task("running"), task("planned"), task("planned")]
    expect(runProgress({ status: "running", tasks, logs: [] })).toEqual({
      key: "vxs.runs.tasks.started",
      params: { done: 3, total: 5 },
    })
    expect(runProgress({ status: "failed", tasks, logs: [] })).toEqual({
      key: "vxs.runs.tasks.done",
      params: { done: 1, total: 5 },
    })
    expect(runProgress({ status: "planning", tasks: [], logs: [] })).toBeUndefined()
  })

  test("the time says started, finished, stopped or merged", () => {
    const times = { createdAt: "a", updatedAt: "b", completedAt: "c", logs: ["d  Swarm admitted."] }
    expect(runWhen({ status: "running", ...times })).toEqual({ key: "vxs.runs.when.started", at: "a" })
    expect(runWhen({ status: "needs review", ...times })).toEqual({ key: "vxs.runs.when.finished", at: "c" })
    expect(runWhen({ status: "canceled", ...times, completedAt: undefined })).toEqual({
      key: "vxs.runs.when.stopped",
      at: "b",
    })
    expect(runWhen({ status: "merged", ...times })).toEqual({ key: "vxs.runs.when.merged", at: "c" })
  })

  test("a run that works again says when it was resumed, from the line the desktop writes in its log", async () => {
    const at = "2026-11-20T11:59:50.000Z"
    const logs = [`2026-11-20T09:00:00.000Z${RESUMED}`, `${at}${RESUMED}`, "e  Tests started."]
    const times = { createdAt: "a", updatedAt: "b", completedAt: "c", logs }
    expect(runWhen({ status: "running", ...times })).toEqual({ key: "vxs.runs.when.resumed", at })
    expect(runProgress({ status: "running", tasks: [task("complete"), task("running")], logs })).toEqual({
      key: "vxs.runs.tasks.done",
      params: { done: 1, total: 2 },
    })
    expect(runWhen({ status: "needs review", ...times })).toEqual({ key: "vxs.runs.when.finished", at: "c" })
    const orchestrator = path.join(import.meta.dir, "../../../../../../desktop/src/main/swarm-orchestrator.ts")
    expect(await Bun.file(orchestrator).text()).toContain(`appendLog(id, "${RESUMED.trim()}")`)
  })

  test("ages are minutes, hours, then days, and an unreadable or future time is just now", () => {
    const back = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
    expect(ago(back(0.5), NOW).key).toBe("vxs.runs.ago.now")
    expect(ago(back(-5), NOW).key).toBe("vxs.runs.ago.now")
    expect(ago("", NOW).key).toBe("vxs.runs.ago.now")
    expect(ago(back(14), NOW)).toEqual({ key: "vxs.runs.ago.minutes", params: { count: 14 } })
    expect(ago(back(150), NOW)).toEqual({ key: "vxs.runs.ago.hours", params: { count: 2 } })
    expect(ago(back(60 * 50), NOW)).toEqual({ key: "vxs.runs.ago.days", params: { count: 2 } })
  })

  test("discarded runs are gone; only stopped ones resume", () => {
    const statuses = ["running", "discarded", "canceled", "merged"] as const
    const runs = statuses.map((status) => ({ status }))
    expect(shownRuns(runs).map((run) => run.status)).toEqual(["running", "canceled", "merged"])
    expect(runs.filter(runWorking).map((run) => run.status)).toEqual(["running"])
    expect(runs.filter(runResumable).map((run) => run.status)).toEqual(["canceled"])
  })

  test("a worker is named unless its name repeats the task", () => {
    const fix = { title: "Fix focus order", role: "implement" as const }
    expect(workerName(fix, "Swarm worker 2")).toBe("Swarm worker 2")
    expect(workerName(fix, "Menu pass · Fix focus order")).toBeUndefined()
    expect(workerName(fix, undefined)).toBeUndefined()
    expect(workerName({ ...fix, role: "test" }, "Swarm worker 2")).toBeUndefined()
  })

  test("the app's own filled-in group names are not shown", () => {
    expect(["Agent group", "Agent team", "Menu pass"].map(groupName)).toEqual([undefined, undefined, "Menu pass"])
    expect([memberName("Teammate"), memberName("This agent")]).toEqual([undefined, "This agent"])
  })
})

type Candidate = { provider: string; model: string }
// By a computed path, as the desktop package is not part of this one's type check.
const desktop: {
  swarmModelPool: (chosen: Candidate, connected: (Candidate & { codium?: object })[]) => Candidate[]
} = await import(path.join(import.meta.dir, "../../../../../../desktop/src/main/swarm-plan.ts"))

describe("the models of a run", () => {
  const model = (
    providerID: string,
    modelID: string,
    codium?: { locked?: boolean; manualOnly?: boolean; auto?: boolean },
  ) => ({
    providerID,
    providerName: providerID === "vector-plan" ? "Vector Codium" : providerID,
    modelID,
    modelName: modelID,
    codium: codium && { locked: false, manualOnly: false, auto: false, ...codium },
  })
  const models = [
    model("first", "large"),
    model("first", "small"),
    model("second", "large"),
    model("vector-plan", "vector/codium-auto", { auto: true }),
    model("vector-plan", "open", {}),
    model("vector-plan", "locked", { locked: true }),
    model("vector-plan", "manual", { manualOnly: true }),
  ]

  test("the ones named are the ones the desktop adds", () => {
    models
      .filter((chosen) => !chosen.codium?.locked)
      .forEach((chosen) => {
        const pool = desktop.swarmModelPool(
          { provider: chosen.providerID, model: chosen.modelID },
          models.map((item) => ({ provider: item.providerID, model: item.modelID, codium: item.codium })),
        )
        expect(otherRunModels(models, chosen).map((item) => `${item.providerID}/${item.modelID}`)).toEqual(
          pool.slice(1).map((item) => `${item.provider}/${item.model}`),
        )
      })
  })

  test("a few are all named, many by the first ones and by whose the others are", () => {
    expect(runModelNames(models.slice(0, 2))).toMatchObject({ names: "large (first), small (first)", more: 0 })
    expect(runModelNames(models.slice(0, 5))).toMatchObject({
      names: "large (first), small (first), large (second)",
      more: 2,
      providers: "Vector Codium",
    })
  })
})

describe("installed agents", () => {
  const status = (
    tier: "chat" | "terminal",
    detection: Partial<ExternalAgent.Detection> | undefined,
    checking = false,
  ) => {
    const agent = ExternalAgent.catalog.find((item) => item.tier === tier)!
    const found = detection && ({ id: agent.id, name: agent.name, tier, ...detection } as ExternalAgent.Detection)
    return hostStatus(hostRows(found ? [found] : [], checking).find((row) => row.agent.id === agent.id)!)
  }

  test("each state has its own line", () => {
    expect(status("chat", { state: "ready", installed: true })).toBe("vxs.launcher.hosts.ready")
    expect(status("terminal", { state: "ready", installed: true })).toBe("vxs.launcher.hosts.terminal")
    expect(status("chat", { state: "signed-out", installed: true })).toBe("vxs.launcher.hosts.signIn")
    expect(status("chat", { state: "not-installed", installed: false })).toBe("vxs.launcher.hosts.missing")
    expect(status("chat", { state: "unknown", installed: true })).toBe("vxs.launcher.hosts.unchecked")
    expect(status("terminal", { state: "unknown", installed: true })).toBe("vxs.launcher.hosts.uncheckedTerminal")
    expect(status("chat", undefined, true)).toBe("vxs.launcher.hosts.checkingOne")
    expect(status("chat", undefined)).toBe("vxs.launcher.hosts.unknown")
  })
})
