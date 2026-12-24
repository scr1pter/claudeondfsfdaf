// What this computer remembers and always allows, for every scenario that has no answers of its own: Settings › Memory
// and Settings › Permissions read these when they are opened from any board. The mock server says {} to what it does not
// know, and those pages then show the error page. Small and kept in memory: what a control changes is read back.

import type { Page } from "@playwright/test"
import type {
  MemoryDocumentList,
  MemoryEntry,
  MemoryList,
  MemoryModelStatus,
  MemoryResearchList,
  MemorySettings,
  MemorySkillList,
  MemoryWorkflowInsights,
} from "@vectordevai/sdk/v2/client"

const DAY = 24 * 60 * 60_000
const NOW = Date.parse("2026-12-09T10:00:00.000Z")

const entry = (id: string, text: string, days: number, fields: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id,
  scope: "repository",
  kind: "decision",
  origin: "user",
  status: "active",
  pinned: false,
  text,
  paths: [],
  confidence: 1,
  uses: 2,
  stale: false,
  related: [],
  createdAt: NOW - days * DAY,
  updatedAt: NOW - days * DAY,
  ...fields,
})

const model: MemoryModelStatus = { state: "absent", downloads: true }

export async function answerMemory(page: Page) {
  const state = {
    entries: [
      entry("mem_evidence", "A finding without a timestamp counts as missing evidence.", 2, { pinned: true }),
      entry("mem_pnpm", "Use pnpm, never npm, in this repository.", 9, { kind: "rule" }),
      entry("mem_short", "Keep answers short.", 20, { scope: "personal", kind: "preference", facet: "style" }),
      entry("mem_snapshots", "Snapshot tests of the review panel live next to the panel.", 1, {
        origin: "agent",
        status: "proposed",
        hold: "suggested",
      }),
    ],
    settings: {
      learning: true,
      repositoryDocs: true,
      keepOriginals: true,
      facets: { format: true, workflow: true, vocabulary: true, tooling: true, sources: true, style: true },
      modelLearner: "off",
      skills: "review",
      skillDrafter: "off",
      workflow: "observe",
      workflowExplore: false,
    } satisfies MemorySettings as MemorySettings,
    approved: [
      { permission: "bash", pattern: "git status *", action: "allow" },
      { permission: "edit", pattern: "src/**", action: "allow" },
    ],
  }
  const count = (status: MemoryEntry["status"]) => state.entries.filter((item) => item.status === status).length
  const FILTERS: Record<string, (item: MemoryEntry) => boolean> = {
    active: (item) => item.status === "active",
    review: (item) => item.status === "proposed",
    archived: (item) => item.status === "archived",
    learned: (item) => item.origin === "agent" && item.status === "active",
  }
  const lists: Record<string, (query: URLSearchParams) => unknown> = {
    "/memory": (query) =>
      ({
        entries: state.entries.filter(
          (item) =>
            (FILTERS[query.get("filter") ?? ""]?.(item) ?? true) &&
            [null, "all", item.scope].includes(query.get("scope")) &&
            item.text.toLowerCase().includes((query.get("query") ?? "").toLowerCase()),
        ),
        stats: {
          active: count("active"),
          review: count("proposed"),
          archived: count("archived"),
          rules: state.entries.filter((item) => item.kind === "rule").length,
          learned: state.entries.filter((item) => item.origin === "agent").length,
          digestTokens: 120,
          learning: state.settings.learning,
          skills: { active: 0, review: 0 },
        },
        files: { memory: "MEMORY.md", rules: "AGENTS.md", repository: [] },
        held: false,
      }) satisfies MemoryList,
    "/memory/settings": () => state.settings,
    "/memory/skills": () =>
      ({
        skills: [],
        settings: { skills: state.settings.skills, skillDrafter: state.settings.skillDrafter },
      }) satisfies MemorySkillList,
    "/memory/workflow": () =>
      ({
        mode: state.settings.workflow,
        explore: state.settings.workflowExplore,
        tiers: [],
      }) satisfies MemoryWorkflowInsights,
    "/memory/model": () => model,
    "/memory/documents": () =>
      ({
        documents: [],
        model,
        settings: state.settings,
        limits: { upload: 50_000_000, text: 5_000_000, documents: 500, repository: 200, perMinute: 30 },
        indexing: false,
        worker: { mode: "in-process", threads: 1 },
      }) satisfies MemoryDocumentList,
    "/memory/research": () => ({ runs: [], bytes: 0, limit: 500_000_000, retain: 90 }) satisfies MemoryResearchList,
    "/permission/approved": () => state.approved,
  }

  await page.route(
    new RegExp(
      `^https?://[^/]+:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}/(?:memory|permission/approved)(?:[/?]|$)`,
    ),
    (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const path = url.pathname
      const reply = (json: unknown) => route.fulfill({ json, headers: { "access-control-allow-origin": "*" } })
      const method = request.method()
      if (method === "GET") {
        if (lists[path]) return reply(lists[path](url.searchParams))
        const found = state.entries.find((item) => path === `/memory/${item.id}`)
        return found ? reply({ entry: found, evidence: [], related: [] }) : route.fallback()
      }
      if (method === "PATCH" && path === "/memory/settings") {
        Object.assign(state.settings, request.postDataJSON())
        return reply(state.settings)
      }
      if (method === "POST" && path === "/permission/approved/forget") {
        const gone = request.postDataJSON() as { permission: string; pattern: string }
        state.approved = state.approved.filter(
          (rule) => rule.permission !== gone.permission || rule.pattern !== gone.pattern,
        )
        return reply(true)
      }
      if (method === "POST" && path === "/memory") {
        const sent = request.postDataJSON() as Pick<MemoryEntry, "text" | "kind" | "scope">
        state.entries.push(entry(`mem_new${state.entries.length}`, sent.text, 0, sent))
        return reply(state.entries.at(-1))
      }
      const at = state.entries.findIndex((item) => path === `/memory/${item.id}`)
      if (at < 0) return route.fallback()
      if (method === "DELETE") return reply(state.entries.splice(at, 1).length === 1)
      if (method !== "PATCH") return route.fallback()
      const change = request.postDataJSON() as Partial<MemoryEntry> & { action?: string }
      if (change.action === "reject") return reply(state.entries.splice(at, 1)[0])
      const status = change.action && (change.action === "archive" ? "archived" : "active")
      state.entries[at] = { ...state.entries[at]!, ...change, ...(status ? { status, hold: undefined } : {}) }
      return reply(state.entries[at])
    },
  )
}
