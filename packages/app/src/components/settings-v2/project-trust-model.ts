import type { ProjectTrustStatus } from "@vectordevai/sdk/v2/client"
import { projectTrustJobCheckout } from "@/context/project-trust-policy"

export type ProjectTrustSummary = {
  state: "unknown" | "trusted" | "untrusted" | "pure" | "none"
  title: string
  description: string
  canTrust: boolean
}

/** What Settings says about one repository's trust, worded from the engine's own status. */
export function projectTrustSummary(status: ProjectTrustStatus | undefined, name: string): ProjectTrustSummary {
  if (!status)
    return {
      state: "unknown",
      title: "Status unavailable",
      description: `Vector could not read whether it trusts ${name}. Check that the repository folder is still there, then open this page again.`,
      canTrust: false,
    }
  // Trusted while work runs in it: the engine loads what was trusted once that work ends, and ignores it until then.
  if (status.trusted && status.ignored)
    return {
      state: "trusted",
      title: "Trusted",
      description: status.settings
        ? `Vector loads ${name}'s own settings once the work running in it ends. If they change, Vector ignores them until you trust the repository again.`
        : `${name} has no Vector settings of its own. Your language servers, formatters and MCP servers start in it once the work running in it ends.`,
      canTrust: false,
    }
  if (status.trusted)
    return {
      state: "trusted",
      title: "Trusted",
      description: status.settings
        ? `Vector loads ${name}'s own settings as they were when you trusted it. If they change, Vector ignores them until you trust the repository again.`
        : `${name} has no Vector settings of its own, and your language servers, formatters and MCP servers run in it.`,
      canTrust: false,
    }
  // Trust withdrawn, here, in a terminal or in another Vector, while the folder runs what it loaded trusted: the engine
  // reloads it once the work running in it ends, as reporting this status schedules.
  if (status.revoked)
    return {
      state: "untrusted",
      title: "Not trusted",
      description: status.settings
        ? `${name} is no longer trusted. Vector stops using its own settings once the work running in it ends.`
        : `${name} is no longer trusted. Once the work running in it ends, language servers and formatters stay off in it and MCP servers start outside it.`,
      canTrust: status.approvable,
    }
  // A Vector everywhere job wrote what is in its checkout, so the engine trusts none, whoever asks.
  if (projectTrustJobCheckout(status))
    return {
      state: "untrusted",
      title: "Not trusted",
      description: `${name} is a Vector everywhere job's checkout, which Vector never trusts because the job could change any file in it. ${
        status.settings ? "Its own Vector settings, your" : "Your"
      } language servers and formatters stay off in it, and your MCP servers start outside it.`,
      canTrust: false,
    }
  // An invited guest reads the host's status, but the server refuses a guest's approval.
  if (status.ignored && !status.approvable)
    return {
      state: "untrusted",
      title: "Not trusted",
      description: status.settings
        ? `${name} has its own Vector settings, like agents, commands, plugins or MCP servers, which can run code on the host's computer. Vector ignores them until the person who invited you trusts it, which only they can do.`
        : `${name} has no Vector settings of its own. Language servers and formatters stay off in it until the person who invited you trusts it, which only they can do.`,
      canTrust: false,
    }
  if (status.ignored)
    return {
      state: "untrusted",
      title: "Not trusted",
      description: status.settings
        ? `${name} has its own Vector settings, like agents, commands, plugins or MCP servers, which can run code on this computer. Until you trust the repository, Vector ignores them, your language servers and formatters stay off in it and your MCP servers start outside it.`
        : `${name} has no Vector settings of its own, but until you trust it your language servers and formatters stay off in it and your MCP servers start outside it.`,
      canTrust: true,
    }
  // The engine reports nothing ignored for an untrusted repository only when --pure turns its settings off.
  if (status.settings)
    return {
      state: "pure",
      title: "Repository settings off",
      description: `Vector is running with --pure, which leaves ${name}'s own settings off, so trust cannot be changed now.`,
      canTrust: false,
    }
  return {
    state: "none",
    title: "Nothing to trust",
    description: `${name} has no Vector settings of its own, so Vector has nothing to hold back.`,
    canTrust: false,
  }
}

/**
 * Why trusting a repository did not take, from the status the engine answered with. An untrusted answer is a refusal:
 * the settings changed after the engine read them, so it approved nothing and now reports the changed ones, which
 * trusting again covers. No answer means the approval could not be saved.
 */
export function projectTrustRefusal(status: ProjectTrustStatus | undefined, name: string) {
  if (status)
    return `${name}'s Vector settings changed after Vector read them, so nothing was trusted. Check what changed, then trust it again.`
  return "Vector could not save the approval. Try again in a moment."
}

export type ProjectTrustFolder = { path: string; kind: "session" | "repository" }

/**
 * The folders Settings checks. An agent or parallel workspace session runs in its own folder, which the engine trusts
 * separately from the repository it came from, so that folder comes first and the repository follows.
 */
export function projectTrustFolders(sessionDirectory?: string, repositoryPath?: string): ProjectTrustFolder[] {
  const session = sessionDirectory?.trim()
  const repository = repositoryPath?.trim()
  const folders: ProjectTrustFolder[] = repository ? [{ path: repository, kind: "repository" }] : []
  if (!session || session === repository) return folders
  return [{ path: session, kind: "session" }, ...folders]
}

/**
 * The answers that are about these folders on this server. While a page reads again it still has the last ones, which
 * after a switch of server or repository are another's: nothing may be trusted through them.
 */
export function currentTrustEntries<T extends ProjectTrustFolder & { scope: string }>(
  entries: readonly T[] | undefined,
  scope: string | undefined,
  folders: readonly ProjectTrustFolder[],
) {
  const current = (entries ?? []).filter(
    (entry) => entry.scope === scope && folders.some((folder) => folder.path === entry.path),
  )
  return current.length > 0 ? current : undefined
}

/**
 * Folders the engine resolves to one trust workspace, such as a session in a subfolder of its repository, share one
 * approval, so each workspace is shown once.
 */
export function uniqueTrustWorkspaces<T extends { path: string; status?: Pick<ProjectTrustStatus, "workspace"> }>(
  entries: T[],
) {
  const key = (entry: T) => entry.status?.workspace ?? entry.path
  return entries.filter((entry, index) => entries.findIndex((other) => key(other) === key(entry)) === index)
}
