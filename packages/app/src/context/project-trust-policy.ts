import type { ProjectTrustStatus } from "@vectordevai/sdk/v2/client"

/**
 * What the user last told Vector about one project. Only the engine's approval grants trust; this record decides
 * whether the app asks, so editing it can at most stop or bring back a question.
 */
export type ProjectTrustAnswer = "trusted" | "dismissed"

export type ProjectTrustPrompt = "ask" | "changed"

/**
 * Reads the engine's trust status, dropping a reply that is not one, such as an older or proxied engine's answer to a
 * route it does not have. Acting on a reply without a workspace would ask about, and remember, no repository at all.
 * An engine from before `approvable` existed let whoever asked approve, so a status without it reads as approvable.
 */
export function projectTrustStatus(value: unknown): ProjectTrustStatus | undefined {
  if (typeof value !== "object" || value === null) return
  const status = value as Record<string, unknown>
  if (typeof status.workspace !== "string" || !status.workspace) return
  if (typeof status.trusted !== "boolean" || typeof status.ignored !== "boolean") return
  if (typeof status.settings !== "boolean") return
  if (status.approvable !== undefined && typeof status.approvable !== "boolean") return
  if (status.revoked !== undefined && typeof status.revoked !== "boolean") return
  if (status.changed !== undefined && typeof status.changed !== "boolean") return
  if (status.fingerprint !== undefined && typeof status.fingerprint !== "string") return
  return {
    workspace: status.workspace,
    trusted: status.trusted,
    ignored: status.ignored,
    settings: status.settings,
    approvable: status.approvable ?? true,
    // Older engines do not send it, and they cannot revoke.
    revoked: status.revoked,
    // Nor this, see projectTrustQuestion.
    changed: status.changed,
    // Without it an approval covers what the engine reported last.
    fingerprint: status.fingerprint,
  }
}

/** Reads a stored answer, dropping anything the app never writes. */
export function projectTrustAnswer(value: unknown): ProjectTrustAnswer | undefined {
  if (value === "trusted" || value === "dismissed") return value
}

/**
 * Whether opening a project asks the user to trust it. Only a project whose own Vector settings are being ignored
 * asks: never one without settings, one the engine trusts, or one the user answered "Not now" for. A project the user
 * trusted whose settings changed since then is no longer trusted by the engine, so it asks again as `changed`. Who is
 * not the owner is never asked, because only the server's owner may approve; see projectTrustHostDecides. A trusted
 * project whose settings stay ignored is waiting for the work running in it to end before it loads them, and is not
 * asked either.
 */
export function projectTrustPrompt(
  status:
    | (Pick<ProjectTrustStatus, "ignored" | "settings" | "changed"> & { approvable?: boolean; trusted?: boolean })
    | undefined,
  answer: ProjectTrustAnswer | undefined,
): ProjectTrustPrompt | undefined {
  if (status?.trusted || !status?.ignored || !status.settings || status.approvable === false) return
  if (answer === "dismissed") return
  return projectTrustQuestion(status, answer)
}

/**
 * Whether a new agent works without the repository's own settings: it gets a copy of them as they are now, and the
 * approval with it only where there is one. Whatever was answered before, the launcher says so.
 */
export function projectTrustMissing(
  status: Pick<ProjectTrustStatus, "trusted" | "ignored" | "settings"> | undefined,
): boolean {
  return Boolean(status && !status.trusted && status.ignored && status.settings)
}

/**
 * Which question to ask about an untrusted repository: about its new settings only when the user trusted the old ones
 * and the settings changed since. Trust withdrawn in another window or a terminal leaves this window's answer as it
 * was, and nothing changed, so that asks as the first time. An older engine does not say which of the two it is.
 */
export function projectTrustQuestion(
  status: Pick<ProjectTrustStatus, "changed">,
  answer: ProjectTrustAnswer | undefined,
): ProjectTrustPrompt {
  return answer === "trusted" && status.changed !== false ? "changed" : "ask"
}

/**
 * Whether to tell who is not the owner, instead of asking, that the owner decides about a repository whose own settings
 * Vector ignores. The server refuses their approval, so asking would only lead to an error. Nothing is left to
 * decide about a trusted repository, even while its settings wait to load.
 */
export function projectTrustHostDecides(
  status:
    | (Pick<ProjectTrustStatus, "ignored" | "settings" | "approvable"> & { trusted?: boolean; workspace?: string })
    | undefined,
) {
  return Boolean(
    !status?.trusted && status?.ignored && status.settings && !status.approvable && !projectTrustJobCheckout(status),
  )
}

/**
 * Whether a status is for a Vector everywhere job's checkout, <data>/everywhere-worktree/<project>/<job>. The engine
 * refuses every approval there, the owner's own included (engine Config.jobCheckout), and its status gives no reason,
 * so the folder is what tells it apart from a repository only its owner may trust.
 */
export function projectTrustJobCheckout(
  status: (Pick<ProjectTrustStatus, "ignored" | "approvable"> & { workspace?: string }) | undefined,
) {
  return Boolean(status?.ignored && !status.approvable && JOB_CHECKOUT.test(status.workspace ?? ""))
}

const JOB_CHECKOUT = /[\\/]everywhere-worktree[\\/][^\\/]+[\\/]/

/**
 * The answer to keep after seeing a status. A project the engine trusts is remembered as trusted however it was
 * approved (the dialog, Settings, the repository's menu or `vector trust approve`), so a later
 * change to its settings asks again even after an earlier "Not now".
 */
export function projectTrustRecord(
  status: Pick<ProjectTrustStatus, "trusted">,
  answer: ProjectTrustAnswer | undefined,
): ProjectTrustAnswer | undefined {
  if (status.trusted) return "trusted"
  return answer
}

/**
 * The repository a trust workspace belongs to when it is a folder of its own, such as an agent or parallel
 * workspace: the engine lists those among the repository's sandboxes and trusts each one apart from it. The
 * repository's menu on Home approves only the repository's own folder, so the question about such a folder names
 * the repository and points to Settings instead. A folder that is not positively one reads as a repository.
 */
export function projectTrustParent<T extends { worktree: string; sandboxes?: readonly string[] }>(
  projects: readonly T[],
  workspace: string,
  directory: string,
) {
  return projects.find(
    (project) =>
      project.worktree !== workspace && [workspace, directory].some((folder) => project.sandboxes?.includes(folder)),
  )
}
