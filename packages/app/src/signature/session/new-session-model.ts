// New session's rules, without the app: which draft Home shows, which projects are the recent ones, how far the
// "Get set up" card is, and what a message still needs before it can go out.
import type { OnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { pathKey } from "@/utils/path-key"

/** How many recent projects the screen offers (Chat view=new). */
export const RECENT_LIMIT = 4

type Folder = { worktree: string; server?: { key: string } }

const same = (a: Folder, b: Folder) => pathKey(a.worktree) === pathKey(b.worktree) && a.server?.key === b.server?.key

/**
 * The projects under the composer, in the order the app keeps them, so a pill stays where it was when it is picked.
 * The chosen project is always one of them: when it is further down the list it takes the last place.
 */
export function recentProjects<T extends Folder>(projects: readonly T[], chosen?: T, limit = RECENT_LIMIT) {
  const first = projects.slice(0, limit)
  if (!chosen || first.some((project) => same(project, chosen))) return first
  return [...first.slice(0, limit - 1), chosen]
}

export type HomeDraft = { draftID: string } | { server: string; directory: string }

/**
 * What "/" shows: the newest draft that waits in the last project used (unsent words come back with it), or a new one
 * there. With no project at all it is a draft in the server's own folder, where nothing is chosen yet.
 */
export function homeDraft(input: {
  tabs: readonly { type: string; draftID?: string; server: string; directory?: string }[]
  server: string
  /** The last project used, or the first one. */
  project?: string
  /** The server's own folder. */
  folder?: string
}): HomeDraft | undefined {
  const directory = input.project ?? input.folder
  if (!directory) return undefined
  const kept = input.tabs.findLast(
    (tab) => tab.type === "draft" && tab.server === input.server && pathKey(tab.directory ?? "") === pathKey(directory),
  )
  return kept?.draftID ? { draftID: kept.draftID } : { server: input.server, directory }
}

/** The card shows until a first task has finished or the person has put the checklist away. */
export function showsSetup(flags: OnboardingFlags) {
  return !flags.dismissed && !flags.taskCompleted
}

export type SetupStep = "done" | "now" | "later" | "locked"

/**
 * Where each step is: the one to do now, one that can be done too, or one that waits for the others. A task needs a
 * model and a project, so step 3 stays locked until both are there.
 */
export function setupSteps(input: { model: boolean; project: boolean }) {
  const task: SetupStep = input.model && input.project ? "now" : "locked"
  return {
    model: (input.model ? "done" : "now") as SetupStep,
    project: (input.project ? "done" : input.model ? "now" : "later") as SetupStep,
    task,
    done: Number(input.model) + Number(input.project),
  }
}

export type Need = "project" | "server" | "model"

/** What a message needs first. The project comes before the rest: nothing is ever sent without a chosen folder. */
export function missing(input: { project: boolean; online: boolean; model: boolean }): Need | undefined {
  if (!input.project) return "project"
  if (!input.online) return "server"
  if (!input.model) return "model"
  return undefined
}
