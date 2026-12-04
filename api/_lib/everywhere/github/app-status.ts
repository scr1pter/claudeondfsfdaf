import type { GithubFailureKind, GithubRepoClient, GithubServerOptions } from "../../github-app-server.js"
import type { GithubStatusPort, GithubStatusTarget } from "./status.js"

/** Pages of 100 issue comments findOwnComment reads at most; past them the status comment counts as missing. */
export const APP_STATUS_PAGES = 10

/**
 * R-C5: Vector everywhere's GitHub status comments, written by Vector's App. Each call mints a one-repository `status`
 * token (Issues write, Metadata read; github-app-server.ts), which is revoked when the call ends and recorded in the
 * job sponsor's status audit log (githubStatusAuditKey, apart from Release Guard's). status.ts keeps the comment's id
 * once it is posted, so findOwnComment pages the thread only when that id is lost. Building the port does no I/O, and
 * github-app-server.js and github-app.js (with jose and github-oidc.js) load on its first call, so no everywhere route
 * loads them at cold start.
 */
export function createAppStatusPort(options: GithubServerOptions = {}): GithubStatusPort {
  const run = async <T>(target: GithubStatusTarget, use: (client: GithubRepoClient, fail: (kind: GithubFailureKind) => Error) => Promise<T>) => {
    const { GithubServerError, withRepositoryToken } = await import("../../github-app-server.js")
    return withRepositoryToken(
      { account: target.account, repositoryId: target.repositoryId, repository: target.repository,
        installationId: target.installationId, purpose: "status", reason: "everywhere-status" },
      (client) => use(client, (kind) => new GithubServerError(kind)),
      options,
    )
  }
  return {
    findOwnComment: (target, marker) => run(target, async (client, fail) => {
      const { githubAppConfiguration } = await import("../../github-app.js")
      const appId = (options.configuration ?? githubAppConfiguration)()?.id
      if (!appId) throw fail("not-installed")
      for (let page = 1; page <= APP_STATUS_PAGES; page++) {
        const comments = await client.get(`/issues/${target.issue}/comments?per_page=100&page=${page}`)
        if (comments === undefined) return undefined
        if (!Array.isArray(comments)) throw fail("unavailable")
        const own = comments.find((comment) => ownComment(comment, appId, marker))
        if (own) return { id: own.id }
        if (comments.length < 100) return undefined
      }
      return undefined
    }),
    comment: (target, body) => run(target, async (client, fail) => {
      const answer = await client.write("POST", `/issues/${target.issue}/comments`, { body }, { kind: "status-comment", number: target.issue })
      // GitHub holds the comment; with no id the post is retried, and the retry finds it by its marker.
      if (!commentId(answer)) throw fail("unavailable")
      return { id: answer.id }
    }),
    editComment: (target, id, body) => run(target, async (client) => {
      await client.write("PATCH", `/issues/comments/${id}`, { body }, { kind: "status-comment", number: target.issue })
    }),
  }
}

/**
 * The App's own comment for this job: made through this App by its bot, ending with the exact job marker. A person's
 * comment that quotes the marker, or another App's, never matches.
 */
function ownComment(value: unknown, appId: string, marker: string): value is { id: number } {
  if (!commentId(value)) return false
  const comment = value as { performed_via_github_app?: { id?: unknown }; user?: { type?: unknown }; body?: unknown }
  return String(comment.performed_via_github_app?.id) === appId && comment.user?.type === "Bot" &&
    typeof comment.body === "string" && comment.body.endsWith(marker)
}

function commentId(value: unknown): value is { id: number } {
  const id = value && typeof value === "object" ? (value as { id?: unknown }).id : undefined
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0
}
