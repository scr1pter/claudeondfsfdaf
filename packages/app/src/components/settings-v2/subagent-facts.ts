// How subagents behave, in words: shared by today's Agents page and the Signature one.
import type { Config } from "@vectordevai/sdk/v2/client"
import { guestSubagentLimits, howManyFact, readSubagentLimits } from "./subagent-limits"

// What an engine before 1.99.113 does: it offers no delegation on ordinary work, no limits and no workflows.
export const LEGACY_FACTS = [
  {
    title: "When Vector uses them",
    description:
      "When splitting the work costs less than doing it: a substantial independent part, roughly five or more files or a long check-and-repair loop, or broad research that would flood the main agent's context. Each Subagent starts fresh and re-reads what it needs, so ordinary multi-file changes the main agent does itself.",
  },
  {
    title: "Where they work",
    description: "In this session's checkout, with the main agent's tools. They report to the main agent, not to you.",
  },
  {
    title: "Where you see them",
    description:
      "A card in the chat where each one started, and a row in Background tasks while it runs and after it finishes.",
  },
  {
    title: "How many",
    description:
      "One for each independent part of a big task, with no cap. When more than six are running at once, Vector tells you how many.",
  },
  {
    title: "How deep",
    description: "One level by default; subagents cannot start subagents of their own.",
  },
] as const

// Shown when the engine delegates on ordinary work (`workDelegation`, 5.I.4). "How many" names the configured limits,
// read from the global config, so it is built per render (subagentFacts).
const SUBAGENT_FACTS = [
  {
    title: "When Vector uses them",
    description:
      "When Vector decides it is worth it, on Work and Thorough requests: an independent part that is substantial, broad research that would flood the main agent's context, or new work you send while it is busy.",
  },
  {
    title: "Where they work",
    description:
      "In this checkout, or in its own worktree when the agent asks for one. They report to the main agent, not to you.",
  },
  {
    title: "Where you see them",
    description:
      "A card in the chat where each one started, and a row in Background tasks while it runs and after it finishes.",
  },
  {
    title: "How deep",
    description: "One level by default, two at most.",
  },
] as const

// `guest`: the reader is an invited guest, whose conversations run with the lower of these and 4, 8 and $5 (5.B.7).
export function subagentFacts(config: Config | undefined, guest: boolean) {
  const limits = readSubagentLimits(config)
  return [
    ...SUBAGENT_FACTS.slice(0, 3),
    { title: "How many", description: howManyFact(guest ? guestSubagentLimits(limits) : limits) },
    ...SUBAGENT_FACTS.slice(3),
  ]
}
