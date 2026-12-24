export * as PlanFile from "./plan-file"

import { constants } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { Effect } from "effect"
import { Global } from "@vectordevai/core/global"
import { Plan } from "@vectordevai/core/session/plan"
import type { SessionPlan } from "@vectordevai/schema/session-plan"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import type { InstanceContext } from "@/project/instance-context"

/** The files the plan agent may write its plan to, as patterns of the edit permission. */
export function patterns(worktree: string) {
  return [path.join(".vector", "plans", "*.md"), path.relative(worktree, path.join(Global.Path.data, "plans", "*.md"))]
}

/** The first line of the readable copy. */
export const NOTICE = "A copy of the plan. Change the plan in Vector's Plan pane."

/**
 * Writes the readable copy of a plan and returns where it is: relative to the project in a Git project, else a full
 * path in Vector's data folder. `name` is the file the session already has. The copy is never read back. A copy that
 * cannot be written is left out, never an error.
 */
export function write(input: { plan: SessionPlan.Plan; name?: string; instance: InstanceContext }) {
  return Effect.tryPromise(() => save(input)).pipe(
    Effect.catch((error) =>
      Effect.logWarning("plan copy was not written", { error }).pipe(Effect.as<string | undefined>(undefined)),
    ),
  )
}

/**
 * The name of the file this session's plan already has. A fork's copied plan names the original's file, which stays
 * the original's.
 */
export function named(view: Plan.View, messages: readonly SessionV1.WithParts[]) {
  const writer = messages.findLast((message) =>
    message.parts.some(
      (part) => part.type === "tool" && part.tool === "plan_write" && part.state.status === "completed",
    ),
  )
  if (!view.file || writer?.info.role !== "assistant" || writer.info.forked) return undefined
  const name = path.basename(view.file.replaceAll("\\", "/"))
  return /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/.test(name) ? name : undefined
}

/** The path of a step's file as a plan keeps it: inside the project, relative to it. Undefined when it is outside. */
export function inside(file: string, directory: string) {
  const name = file.replaceAll("\\", "/").trim()
  if (!name || name.startsWith("~") || (process.platform !== "win32" && /^[a-z]:/i.test(name))) return undefined
  const relative = path.relative(directory, path.resolve(directory, name))
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep)[0] === "..") return undefined
  return relative.split(path.sep).join("/")
}

async function save(input: Parameters<typeof write>[0]) {
  const git = input.instance.project.vcs === "git"
  const base = await fs.realpath(git ? input.instance.worktree : Global.Path.data)
  const names = git ? [".vector", "plans"] : ["plans"]
  const folder = path.join(base, ...names)
  for (const index of names.keys()) await ownFolder(path.join(base, ...names.slice(0, index + 1)))
  if ((await fs.realpath(folder)) !== folder) throw new Error(`${folder} is not where it says it is`)
  if (git) await ignore(path.join(folder, ".gitignore"))

  const file = path.join(folder, input.name ?? (await free(folder, input.plan)))
  await ownFile(file)
  // Written beside it and moved into place, so nothing the name might have come to point at is ever written through.
  const draft = path.join(folder, `.${randomUUID()}.tmp`)
  await fs.writeFile(draft, `${NOTICE}\n\n${Plan.markdown(input.plan)}`, { flag: "wx" })
  await fs.rename(draft, file).catch(async (error) => {
    await fs.rm(draft, { force: true })
    throw error
  })
  return git ? [...names, path.basename(file)].join("/") : file
}

async function free(folder: string, plan: SessionPlan.Plan) {
  const now = new Date()
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-")
  const slug =
    plan.title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+/, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "plan"
  const taken = new Set(await fs.readdir(folder))
  const suffix = Array.from({ length: taken.size + 1 }, (_, index) => (index === 0 ? "" : `-${index + 1}`)).find(
    (item) => !taken.has(`${day}-${slug}${item}.md`),
  )
  return `${day}-${slug}${suffix}.md`
}

async function ownFolder(folder: string) {
  await fs.mkdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error
  })
  if (!(await fs.lstat(folder)).isDirectory()) throw new Error(`${folder} is not a folder of its own`)
}

async function ownFile(file: string) {
  const found = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  })
  if (found && !found.isFile()) throw new Error(`${file} is not a file of its own`)
}

async function ignore(file: string) {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)
  await fs.writeFile(file, "*\n", { flag: flags }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error
  })
  await ownFile(file)
}
