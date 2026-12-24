import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { Plan, PlanStage, Saved } from "@/features/background-tasks/workflow-model"
import { signature, type VxsKey } from "@/signature/i18n"
import { boardOrder, ceilings, isPlaybook, stageDetail, stageLine } from "./model"

const t = (key: VxsKey, params: Record<string, string | number> = {}) => resolveTemplate(signature[key], params)
const name = (ref: string) => ref.toUpperCase()

const saved = (input: Partial<Saved> & Pick<Saved, "name" | "source">): Saved => ({
  title: input.name,
  inputs: [],
  ...input,
})

const plan: Plan = {
  title: "Release checklist",
  stages: [],
  maxAgents: 4,
  concurrency: 2,
  steps: 1600,
  perAgentSteps: 40,
  minutes: 30,
}

const stage: Exclude<PlanStage, { kind: "connect" }> = {
  id: "bump",
  title: "Bump versions",
  phase: "",
  agent: "general",
  items: 1,
  serial: false,
  writes: "",
  asks: [],
}

describe("the saved list", () => {
  test("puts this repository's first, then your own, and what cannot run last", () => {
    const list = [
      saved({ name: "broken", title: "A broken one", source: "repository", issues: [{ path: "", message: "No" }] }),
      saved({ name: "own", title: "B of mine", source: "user" }),
      saved({ name: "late", title: "Z of the repository", source: "repository" }),
      saved({ name: "early", title: "C of the repository", source: "repository", issues: [] }),
    ]
    expect(boardOrder(list).map((item) => item.name)).toEqual(["early", "late", "own", "broken"])
    expect(list.map((item) => item.name)).toEqual(["broken", "own", "late", "early"])
  })

  test("marks a Playbook by its reserved name, and only where Playbooks are installed", () => {
    expect(isPlaybook({ name: "vector-docs", source: "user" })).toBe(true)
    expect(isPlaybook({ name: "docs", source: "user" })).toBe(false)
    expect(isPlaybook({ name: "vector-docs", source: "repository" })).toBe(false)
  })
})

describe("the plan", () => {
  test("lists every ceiling the run is held to", () => {
    expect(ceilings(plan, t)).toBe("Up to 4 agents, 2 at once · 1,600 steps, 40 per agent · 30 minutes")
    expect(ceilings({ ...plan, tokens: 2_000_000, usd: 5 }, t)).toBe(
      "Up to 4 agents, 2 at once · 1,600 steps, 40 per agent · 30 minutes · 2,000,000 tokens · $5.00 for this run",
    )
    expect(
      ceilings({ ...plan, maxAgents: 1, concurrency: 1, steps: 1, perAgentSteps: 1, minutes: 1, tokens: 1 }, t),
    ).toBe("Up to 1 agent, 1 at once · 1 step · 1 minute · 1 token")
  })

  test("leaves tokens and dollars out when every agent runs on Codium", () => {
    const codium = { ...stage, model: "vector-plan/one" }
    const connect: PlanStage = {
      kind: "connect",
      id: "post",
      title: "Post the notes",
      phase: "",
      items: 1,
      serial: true,
      writes: "",
      asks: [],
      connect: { to: "chat", action: "post" },
    }
    const line = (stages: PlanStage[]) => ceilings({ ...plan, tokens: 1000, usd: 5, stages }, t)
    const short = "Up to 4 agents, 2 at once · 1,600 steps, 40 per agent · 30 minutes"
    expect(line([codium, codium])).toBe(short)
    expect(line([codium, connect])).toBe(short)
    // Any other account, and a stage whose model the engine does not name, keep them.
    expect(line([codium, { ...stage, model: "lab/one" }])).toBe(`${short} · 1,000 tokens · $5.00 for this run`)
    expect(line([codium, stage])).toBe(`${short} · 1,000 tokens · $5.00 for this run`)
    expect(line([connect])).toBe(`${short} · 1,000 tokens · $5.00 for this run`)
  })

  test("says how many agents a stage starts", () => {
    expect(stageLine(stage, t)).toBe("Bump versions · 1 agent")
    expect(stageLine({ ...stage, items: 1200 }, t)).toBe("Bump versions · 1,200 agents")
    expect(stageLine({ ...stage, items: "dynamic" }, t)).toBe(
      "Bump versions · an agent for each item found while it runs",
    )
  })

  test("keeps the rest of today's line for a second one", () => {
    expect(stageDetail(stage, t, name)).toBeUndefined()
    expect(stageDetail({ ...stage, effort: "default" }, t, name)).toBeUndefined()
    expect(
      stageDetail(
        {
          ...stage,
          model: "lab/one",
          effort: "high",
          writes: "read only",
          asks: ["bash", "edit"],
          verify: { agent: "review", maxRounds: 2 },
        },
        t,
        name,
      ),
    ).toBe("general · LAB/ONE · high · read only · checked by review, up to 2 rounds · asks: bash, edit")
    expect(stageDetail({ ...stage, verify: { agent: "review", maxRounds: 1 } }, t, name)).toBe(
      "general · checked by review, up to 1 round",
    )
  })

  test("a connector's stage names the service and what it does", () => {
    const connect: PlanStage = {
      kind: "connect",
      id: "post",
      title: "Post the notes",
      phase: "",
      items: 1,
      serial: true,
      writes: "posts to the channel",
      asks: ["connect"],
      connect: { to: "chat", action: "post" },
    }
    expect(stageLine(connect, t)).toBe("Post the notes · chat.post · 1 item")
    expect(stageLine({ ...connect, items: 3 }, t)).toBe("Post the notes · chat.post · 3 items")
    expect(stageLine({ ...connect, items: "dynamic" }, t)).toBe(
      "Post the notes · chat.post · items found while it runs",
    )
    expect(stageDetail(connect, t, name)).toBe("posts to the channel · asks: connect")
  })
})
