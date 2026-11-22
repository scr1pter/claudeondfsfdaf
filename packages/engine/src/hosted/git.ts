export * as HostedGit from "./git"

import type { HostedAgent } from "@vectordevai/core/hosted-agent"
import { ComputerTransport } from "@/computer/transport"
import { isRecord } from "@/util/record"

/*
 * git for a job on a cloud computer (contract WP A54). The agent holds no GitHub token, so clone, fetch and push go
 * through hostd (`POST /v1/git {op, repository: {owner, name}, directory, branch?}`), which fetches a one-repository
 * token per operation from the run-API host and pauses the agent while git runs. Only hostd's answer comes back: the
 * path of a clone, or why a step did not happen.
 *
 * Push needs the owner's `/api/hosted/sessions/<id>/git-token` route, which does not exist yet, so hostd refuses every
 * push for now. Whatever hostd answers, a push that did not happen is reported as the one fixed line PUSH_REFUSED (lead
 * ruling for item 23, 2026-11-21), until that route exists.
 */

export type Repository = { readonly owner: string; readonly name: string }
export type Request =
  | { readonly op: "clone"; readonly repository: Repository; readonly directory: string }
  | { readonly op: "fetch"; readonly repository: Repository; readonly directory: string }
  | { readonly op: "push"; readonly repository: Repository; readonly directory: string; readonly branch: string }
export type Result = { readonly ok: true; readonly path?: string } | { readonly ok: false; readonly message: string }

export const PUSH_REFUSED =
  "The cloud computer did not push this branch: pushing from a cloud computer is not set up yet."
export const UNAVAILABLE = "The cloud computer's git is not available right now."
// hostd gives each git step up to 10 minutes (packages/hosted-computer/src/limits.ts GIT_STEP_MS), after fetching the
// repository's token; a clone or a push is a few of them.
const GIT_MS = 30 * 60_000
// hostd's own reasons are short fixed lines; anything longer is cut.
const MESSAGE_MAX = 300

/** The body hostd's `/v1/git` takes for `request`. */
export function body(request: Request) {
  return {
    op: request.op,
    repository: { owner: request.repository.owner, name: request.repository.name },
    directory: request.directory,
    ...(request.op === "push" ? { branch: request.branch } : {}),
  }
}

/** Runs one git step through hostd on the cloud computer this engine runs on. */
export async function run(
  agent: Pick<HostedAgent.Info, "socket">,
  request: Request,
  signal?: AbortSignal,
): Promise<Result> {
  const answer = await ComputerTransport.hostd({
    socket: agent.socket,
    method: "POST",
    path: "/v1/git",
    body: body(request),
    timeoutMs: GIT_MS,
    tool: "git",
    ...(signal ? { signal } : {}),
  }).catch(() => undefined)
  const value = answer && isRecord(answer.body) ? answer.body : undefined
  if (answer?.status === 200 && value?.ok === true)
    return request.op === "clone" && typeof value.path === "string" ? { ok: true, path: value.path } : { ok: true }
  if (request.op === "push") return { ok: false, message: PUSH_REFUSED }
  if (!value || typeof value.message !== "string" || !value.message.trim()) return { ok: false, message: UNAVAILABLE }
  return { ok: false, message: value.message.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MESSAGE_MAX) }
}
