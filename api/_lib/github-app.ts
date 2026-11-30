import { createPrivateKey } from "node:crypto"
import { Option, Schema } from "effect"
import { importPKCS8, SignJWT } from "jose"
import { ApiError } from "./http.js"
import {
  githubApiVersion,
  githubId,
  githubRecord,
  githubResponseBytes,
  githubUnavailable,
  type GithubRequest,
} from "./github-http.js"
import { githubOidcAudiences, type GithubIdentity } from "./github-oidc.js"
import { GithubAgents } from "../../packages/core/src/github-agents.js"
import { ShipDesk } from "../../packages/schema/src/ship-desk.js"
import { parseReviewCommand } from "../../packages/core/src/review/command.js"
import { persistentStore } from "./persistent-store.js"
import type { RepoBinding, WorkflowMode } from "./cloud-agents-binding.js"

export const githubTokenPermissions = {
  task: {
    contents: "write",
    pull_requests: "write",
    issues: "write",
    actions: "write",
    checks: "read",
    metadata: "read",
  },
  publish: { contents: "write", pull_requests: "write", issues: "write", checks: "read", metadata: "read" },
  review: { contents: "read", pull_requests: "write", issues: "write", checks: "read", metadata: "read" },
} as const
export type GithubTokenPurpose = keyof typeof githubTokenPermissions
export type GithubTokenResult = {
  token: string
  expiresAt: string
  repositoryId: string
  repository: string
  permissions: (typeof githubTokenPermissions)[GithubTokenPurpose]
  bot: { login: string; id: number }
}
export type GithubAppConfiguration = { id: string; clientId: string; slug: string; privateKey: string }
export type GithubRunVerification = {
  job: "agent" | "review"
  commentId?: number
  pullRequest?: number
  thread: string
  bot?: boolean
  binder: { githubId: string; login: string }
  account: string
  defaultRef: string
  generation: number
}
const validationPermissions = {
  issues: "read",
  contents: "read",
  actions: "read",
  pull_requests: "read",
  checks: "read",
  metadata: "read",
} as const
const githubApi = "https://api.github.com"
const saveBinderCache =
  "if redis.call('GET', KEYS[2]) then return 'revoked' end; return redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])"

export function githubAppConfiguration(
  env: Record<string, string | undefined> = process.env,
): GithubAppConfiguration | undefined {
  if (env.VECTOR_GITHUB_APP_ENABLED !== "true" || (env.VERCEL_ENV && env.VERCEL_ENV !== "production")) return undefined
  const id = env.VECTOR_GITHUB_APP_ID ?? ""
  const clientId = env.VECTOR_GITHUB_APP_CLIENT_ID ?? ""
  const slug = env.VECTOR_GITHUB_APP_SLUG ?? ""
  const privateKey = (env.VECTOR_GITHUB_APP_PRIVATE_KEY ?? "").replaceAll("\\n", "\n")
  if (
    !/^[1-9]\d{0,15}$/.test(id) ||
    BigInt(id) > BigInt(Number.MAX_SAFE_INTEGER) ||
    !/^[A-Za-z0-9_.-]{1,100}$/.test(clientId) ||
    !/^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/.test(slug) ||
    privateKey.length > 16_384 ||
    !/^-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(privateKey)
  )
    throw notConfigured()
  return { id, clientId, slug, privateKey }
}

export function createGithubApp(
  input: {
    configuration?: () => GithubAppConfiguration | undefined
    store?: typeof persistentStore
    request?: GithubRequest
  } = {},
) {
  const configuration = input.configuration ?? githubAppConfiguration
  const request = input.request ?? fetch
  const store = input.store ?? persistentStore

  async function api(
    pathname: string,
    token?: string,
    options: { method?: string; body?: unknown; missing?: boolean; list?: boolean } = {},
  ) {
    if (!pathname.startsWith("/") || pathname.startsWith("//")) throw githubUnavailable()
    const response = await request(`${githubApi}${pathname}`, {
      method: options.method ?? "GET",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": githubApiVersion,
        "user-agent": "Vector/GitHub-App",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    }).catch(() => {
      throw githubUnavailable()
    })
    if (response.status === 404 && options.missing) {
      await response.body?.cancel()
      return undefined
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw githubUnavailable()
    }
    if (response.status === 204) {
      await response.body?.cancel()
      return undefined
    }
    const bytes = await githubResponseBytes(response)
    try {
      const parsed: unknown = JSON.parse(Buffer.from(bytes).toString("utf8"))
      // A listing answers an array, which only a caller that asked for one gets, as `items`.
      return options.list && Array.isArray(parsed) ? { items: parsed } : githubRecord(parsed)
    } catch {
      throw githubUnavailable()
    }
  }

  async function appJwt(config: GithubAppConfiguration) {
    const key = (() => {
      try {
        const privateKey = createPrivateKey(config.privateKey)
        if (privateKey.asymmetricKeyType !== "rsa" || (privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
          throw notConfigured()
        return privateKey.export({ type: "pkcs8", format: "pem" }).toString()
      } catch {
        throw notConfigured()
      }
    })()
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT({})
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(config.clientId)
      .setIssuedAt(now - 60)
      .setExpirationTime(now + 300)
      .sign(await importPKCS8(key, "RS256"))
      .catch(() => {
        throw notConfigured()
      })
  }

  async function revoke(token: string) {
    await api("/installation/token", token, { method: "DELETE" })
  }

  async function mint(
    jwt: string,
    installationId: string,
    identity: Pick<GithubIdentity, "repositoryId" | "ownerId"> & { repository?: string },
    permissions: Record<string, string>,
  ) {
    const result = await api(`/app/installations/${installationId}/access_tokens`, jwt, {
      method: "POST",
      body: { repository_ids: [Number(identity.repositoryId)], permissions },
    })
    const token = result?.token
    // GitHub's 2026 stateless installation tokens contain base64url/JWT separators. Never admit whitespace/headers.
    if (typeof token !== "string" || !/^[A-Za-z0-9_.-]{20,2048}$/.test(token)) throw githubUnavailable()
    try {
      const expiresAt = result!.expires_at
      if (
        typeof expiresAt !== "string" ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expiresAt) ||
        !Number.isFinite(Date.parse(expiresAt)) ||
        Date.parse(expiresAt) <= Date.now() ||
        Date.parse(expiresAt) > Date.now() + 3_660_000
      )
        throw githubUnavailable()
      const granted = githubRecord(result!.permissions)
      if (
        Object.keys(granted).length !== Object.keys(permissions).length ||
        Object.entries(permissions).some(([key, value]) => granted[key] !== value)
      )
        throw githubUnavailable()
      // The create response does not always include repository objects. Verify
      // actual access with the new token before it can leave the server.
      const scope = await api("/installation/repositories?per_page=2", token)
      if (scope?.total_count !== 1 || !Array.isArray(scope.repositories) || scope.repositories.length !== 1)
        throw githubUnavailable()
      const repository = githubRecord(scope.repositories[0])
      if (
        githubId(repository.id) !== identity.repositoryId ||
        (identity.repository !== undefined && repository.full_name !== identity.repository) ||
        typeof repository.full_name !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository.full_name) ||
        githubId(githubRecord(repository.owner).id) !== identity.ownerId
      )
        throw githubUnavailable()
      return { token, expiresAt, repository: repository.full_name }
    } catch (error) {
      await revoke(token)
      throw error
    }
  }

  async function authorize(
    identity: GithubIdentity,
    purpose?: GithubTokenPurpose,
    pullRequest?: number,
    verification?: GithubRunVerification | { job: "bind" },
  ) {
    const config = configuration()
    if (!config) throw notConfigured()
    const jwt = await appJwt(config)
    const metadata = await api("/app", jwt)
    if (githubId(metadata?.id) !== config.id || metadata?.slug !== config.slug) throw notConfigured()
    const root = `/repos/${identity.repository}`
    const installation = await api(`${root}/installation`, jwt, { missing: true })
    if (!installation)
      return { installed: false as const, installUrl: installUrl(config), repositoryId: identity.repositoryId }
    if (
      githubId(installation.app_id) !== config.id ||
      githubId(githubRecord(installation.account).id) !== identity.ownerId ||
      installation.suspended_at !== null
    )
      throw denied("REPOSITORY_MISMATCH", "This repository's App installation is unavailable.")
    const installationId = githubId(installation.id)
    const validation = await mint(jwt, installationId, identity, validationPermissions)
    let verified:
      | { defaultRef: string; adminVerified: boolean; binder: "ok" | "binder-left"; workflowMode?: WorkflowMode }
      | undefined
    try {
      const repository = await api(root, validation.token)
      if (
        githubId(repository?.id) !== identity.repositoryId ||
        repository?.full_name !== identity.repository ||
        githubId(githubRecord(repository.owner).id) !== identity.ownerId ||
        repository.archived === true ||
        repository.disabled === true
      )
        throw denied("REPOSITORY_MISMATCH", "The repository identity no longer matches this workflow.")
      const review = verification && "binder" in verification && identity.event === "pull_request_review_comment"
      const defaultRef = `refs/heads/${repository.default_branch}`
      if (
        typeof repository.default_branch !== "string" ||
        (verification && "binder" in verification && verification.defaultRef !== defaultRef) ||
        (!review && identity.ref !== defaultRef)
      )
        throw denied("WORKFLOW_NOT_TRUSTED", "Use the Vector workflow on the repository's current default branch.")
      const pr = review ? await api(`${root}/pulls/${githubId(verification.pullRequest)}`, validation.token) : undefined
      if (
        review &&
        (githubId(pr?.number) !== String(verification.pullRequest) ||
          identity.pullRequest !== verification.pullRequest ||
          pr?.state !== "open" ||
          githubId(githubRecord(githubRecord(pr?.base).repo).id) !== identity.repositoryId ||
          githubId(githubRecord(githubRecord(pr?.head).repo).id) !== identity.repositoryId)
      )
        throw denied("EVENT_NOT_ALLOWED", "This pull request cannot start a Vector run.")
      const head = pr ? githubRecord(pr.head) : undefined
      const base = pr ? githubRecord(pr.base) : undefined
      if (
        review &&
        (pr?.merge_commit_sha !== identity.sha ||
          head?.ref !== identity.headRef ||
          base?.ref !== identity.baseRef ||
          typeof head?.sha !== "string" ||
          !/^[a-f0-9]{40}$/.test(head.sha))
      )
        throw denied("WORKFLOW_NOT_TRUSTED", "The pull request no longer matches this workflow.")
      const expectedSha = head?.sha ?? identity.sha
      const expectedBranch = head?.ref ?? repository.default_branch
      if (review) {
        const file = `${root}/contents/${GithubAgents.WORKFLOW_FILE}?ref=`
        const source = await api(file + encodeURIComponent(identity.workflowSha), validation.token)
        const trusted = await api(file + encodeURIComponent(defaultRef), validation.token)
        if (
          source?.type !== "file" ||
          trusted?.type !== "file" ||
          typeof source.sha !== "string" ||
          !/^[a-f0-9]{40}$/.test(source.sha) ||
          source.sha !== trusted.sha
        )
          throw denied("WORKFLOW_NOT_TRUSTED", "The pull request changed the Vector workflow.")
      }
      const run = await api(`${root}/actions/runs/${identity.runId}/attempts/${identity.runAttempt}`, validation.token)
      if (
        githubId(run?.id) !== identity.runId ||
        githubId(run?.run_attempt) !== identity.runAttempt ||
        run?.event !== identity.event ||
        run?.head_sha !== expectedSha ||
        run?.head_branch !== expectedBranch ||
        run?.status !== "in_progress" ||
        githubId(githubRecord(run.repository).id) !== identity.repositoryId ||
        githubId(githubRecord(run.head_repository).id) !== identity.repositoryId ||
        run.path !== ".github/workflows/vector.yml"
      )
        throw denied("WORKFLOW_NOT_TRUSTED", "This workflow run is not an active trusted Vector job.")
      const workflow = await api(`${root}/actions/workflows/${githubId(run.workflow_id)}`, validation.token)
      if (
        githubId(workflow?.id) !== githubId(run.workflow_id) ||
        workflow?.path !== ".github/workflows/vector.yml" ||
        workflow?.state !== "active"
      )
        throw denied("WORKFLOW_NOT_TRUSTED", "The default-branch Vector workflow is not active.")
      const actor = githubRecord(run.actor)
      const bot =
        verification && "bot" in verification && verification.bot === true
          ? await api(`/users/${config.slug}%5Bbot%5D`)
          : undefined
      if (
        githubId(actor.id) !== identity.actorId ||
        actor.login !== identity.actor ||
        (bot
          ? identity.event !== "workflow_dispatch" ||
            !identity.actorIsBot ||
            actor.type !== "Bot" ||
            bot.type !== "Bot" ||
            bot.login !== `${config.slug}[bot]` ||
            actor.login !== bot.login ||
            githubId(bot.id) !== identity.actorId
          : actor.type !== "User")
      )
        throw denied("ACTOR_NOT_ALLOWED", "The workflow actor is not authorized for App credentials.")
      let adminVerified = false
      for (const user of [actor, githubRecord(run.triggering_actor)]) {
        if (bot && user.type === "Bot" && user.login === bot.login && githubId(user.id) === identity.actorId) continue
        if (
          user.type !== "User" ||
          typeof user.login !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(user.login)
        )
          throw denied("ACTOR_NOT_ALLOWED", "Only authorized people can trigger elevated Vector jobs.")
        const permission = await api(`${root}/collaborators/${user.login}/permission`, validation.token)
        const checked = githubRecord(permission?.user)
        if (
          githubId(checked.id) !== githubId(user.id) ||
          checked.login !== user.login ||
          !["admin", "maintain", "write"].includes(String(permission?.permission))
        )
          throw denied("ACTOR_NOT_ALLOWED", "The workflow actor no longer has repository write permission.")
        if (githubId(user.id) === identity.actorId && permission?.permission === "admin") adminVerified = true
      }
      const jobs: Record<string, unknown>[] = []
      for (let page = 1; page <= 5; page++) {
        const result = await api(
          `${root}/actions/runs/${identity.runId}/attempts/${identity.runAttempt}/jobs?per_page=100&page=${page}`,
          validation.token,
        )
        if (
          !Array.isArray(result?.jobs) ||
          !Number.isSafeInteger(result.total_count) ||
          Number(result.total_count) > 500 ||
          result.jobs.length > 100
        )
          throw denied("WORKFLOW_NOT_TRUSTED", "The workflow job list cannot be verified.")
        jobs.push(...result.jobs.map(githubRecord))
        if (jobs.length >= Number(result.total_count)) break
      }
      const matching = jobs.filter(
        (job) => job.check_run_url === `${githubApi}${root}/check-runs/${identity.checkRunId}`,
      )
      const job = matching[0]
      const profile = Object.entries(GithubAgents.JOB).find(([, name]) => name === job?.name)?.[0]
      const expected = verification?.job ?? (purpose === "task" ? "legacyTask" : purpose)
      if (
        matching.length !== 1 ||
        !profile ||
        (expected ? profile !== expected : !["legacyTask", "review", "publish"].includes(profile)) ||
        job?.status !== "in_progress" ||
        githubId(job.run_id) !== identity.runId ||
        job.head_sha !== expectedSha ||
        job.head_branch !== expectedBranch
      )
        throw denied("WORKFLOW_NOT_TRUSTED", "The identity token does not belong to the expected active Vector job.")
      if (!Array.isArray(run.pull_requests) || run.pull_requests.length > 20) throw githubUnavailable()
      const numbers = new Set(run.pull_requests.map((pr) => Number(githubId(githubRecord(pr).number))))
      if (pullRequest !== undefined) numbers.add(pullRequest)
      for (const number of numbers) {
        const pr = await api(`${root}/pulls/${number}`, validation.token)
        if (
          githubId(pr?.number) !== String(number) ||
          githubId(githubRecord(githubRecord(pr?.base).repo).id) !== identity.repositoryId ||
          githubId(githubRecord(githubRecord(pr?.head).repo).id) !== identity.repositoryId
        )
          throw denied("EVENT_NOT_ALLOWED", "Fork pull requests use the existing GitHub-token review path.")
      }
      if (verification && "binder" in verification) {
        await verifyThread(identity, verification, root, validation.token, config.slug)
        verified = {
          defaultRef,
          adminVerified,
          binder: await verifyBinder(identity, verification, root, validation.token),
        }
      }
      if (verification?.job === "bind") {
        // R-A9: the mode of the file this bind job ran from (the run's path and head SHA are checked above). Best
        // effort, so everywhere never fails an @vector bind: a missing file or any failed read (an answer over the
        // shared response cap included) names no mode, which everywhere reads as no Actions route until a rebind.
        const workflowMode = workflowModeOf(
          await api(
            `${root}/contents/${GithubAgents.WORKFLOW_FILE}?ref=${encodeURIComponent(identity.workflowSha)}`,
            validation.token,
          ).catch(() => undefined),
          config.slug,
        )
        verified = { defaultRef, adminVerified, binder: "ok", ...(workflowMode ? { workflowMode } : {}) }
      }
    } finally {
      // Never retain the private-repository validation credential in the server.
      // Failure to revoke stops issuance of the final write credential.
      await revoke(validation.token)
    }
    const bot = await api(`/users/${config.slug}%5Bbot%5D`)
    if (bot?.login !== `${config.slug}[bot]` || bot?.type !== "Bot") throw notConfigured()
    return {
      installed: true as const,
      verified,
      repositoryId: identity.repositoryId,
      repository: identity.repository,
      installUrl: installUrl(config),
      installationId,
      jwt,
      bot: { login: bot.login, id: Number(githubId(bot.id)) },
    }
  }

  async function verifyThread(
    identity: GithubIdentity,
    options: GithubRunVerification,
    root: string,
    token: string,
    slug: string,
  ) {
    const review = identity.event === "pull_request_review_comment"
    const comment = identity.event === "issue_comment" || review
    if (!comment && identity.event !== "issues") return
    if (!/^[1-9]\d{0,9}$/.test(options.thread))
      throw denied("EVENT_NOT_ALLOWED", "The conversation does not match this run.")
    const item = await api(
      comment
        ? `${root}/${review ? "pulls" : "issues"}/comments/${githubId(options.commentId)}`
        : `${root}/issues/${options.thread}`,
      token,
    )
    if (!item) throw githubUnavailable()
    const author = githubRecord(item.user)
    if (author.type !== "User" || githubId(author.id) !== identity.actorId || author.login !== identity.actor)
      throw denied("ACTOR_NOT_ALLOWED", "The conversation author is not the workflow actor.")
    if (
      comment
        ? githubId(item.id) !== String(options.commentId) ||
          item[review ? "pull_request_url" : "issue_url"] !==
            `${githubApi}${root}/${review ? "pulls" : "issues"}/${options.thread}` ||
          (review && options.thread !== String(options.pullRequest))
        : githubId(item.number) !== options.thread
    )
      throw denied("EVENT_NOT_ALLOWED", "The conversation does not match this run.")
    // issue_comment OIDC does not say whether the thread is a PR; discover it from GitHub, never from the body.
    const issue = comment && !review ? await api(`${root}/issues/${options.thread}`, token) : item
    if (!review && issue?.pull_request) {
      const pr = await api(`${root}/pulls/${options.thread}`, token)
      if (
        githubId(pr?.number) !== options.thread ||
        githubId(githubRecord(githubRecord(pr?.base).repo).id) !== identity.repositoryId ||
        githubId(githubRecord(githubRecord(pr?.head).repo).id) !== identity.repositoryId
      )
        throw denied("EVENT_NOT_ALLOWED", "This pull request cannot start a Vector run.")
    }
    const texts = comment ? [item.body] : [item.title, item.body]
    const kinds = texts
      .filter((text): text is string => typeof text === "string")
      .map((text) => parseReviewCommand(text, GithubAgents.mentions(slug)).kind)
    if (comment ? !kinds.some((kind) => kind !== "none") : !kinds.includes("task"))
      throw denied("COMMENT_CHANGED", "The conversation no longer requests Vector work.")
  }

  async function verifyBinder(
    identity: Pick<GithubIdentity, "repositoryId">,
    options: Pick<GithubRunVerification, "binder" | "account" | "generation">,
    root: string,
    token: string,
    fresh = false,
  ): Promise<"ok" | "binder-left"> {
    const key = `vector:cloud-agents:binder-ok:${identity.repositoryId}`
    const value = JSON.stringify({
      account: options.account,
      githubId: githubId(options.binder.githubId),
      generation: options.generation,
    })
    const read = await Promise.resolve()
      .then(() => store(["GET", key]))
      .catch(() => {
        throw storeUnavailable()
      })
    if (read !== null && typeof read !== "string") throw storeUnavailable()
    if (read === value && !fresh) return "ok"
    if (read !== null) {
      const cached: unknown = (() => {
        try {
          return JSON.parse(read)
        } catch {
          throw storeUnavailable()
        }
      })()
      if (
        !cached ||
        typeof cached !== "object" ||
        Array.isArray(cached) ||
        Object.keys(cached).length !== ("account" in cached ? 3 : 2) ||
        ("account" in cached &&
          (typeof cached.account !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(cached.account))) ||
        !("githubId" in cached) ||
        !("generation" in cached) ||
        typeof cached.githubId !== "string" ||
        !/^[1-9]\d{0,15}$/.test(cached.githubId) ||
        typeof cached.generation !== "number" ||
        !Number.isSafeInteger(cached.generation) ||
        cached.generation < 1
      )
        throw storeUnavailable()
    }
    // Legacy caches have no account attribution. Never reuse them; a fresh successful check writes the new format.
    const user = await api(`/user/${options.binder.githubId}`, token, { missing: true })
    if (!user) return "binder-left"
    if (
      githubId(user.id) !== options.binder.githubId ||
      user.type !== "User" ||
      typeof user.login !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(user.login)
    )
      throw githubUnavailable()
    const permission = await api(`${root}/collaborators/${user.login}/permission`, token, { missing: true })
    if (!permission) return "binder-left"
    const checked = githubRecord(permission.user)
    if (githubId(checked.id) !== options.binder.githubId || checked.login !== user.login) throw githubUnavailable()
    if (!["write", "maintain", "admin"].includes(String(permission.permission))) return "binder-left"
    const saved = await Promise.resolve()
      .then(() => store(["EVAL", saveBinderCache, "2", key, `vector:cli-revoked:${options.account}`, value, 3600]))
      .catch(() => {
        throw storeUnavailable()
      })
    if (saved !== "OK") throw storeUnavailable()
    return "ok"
  }

  /** Current visibility and fresh binder access for explicitly requested owner attachment/data reads. */
  async function attachmentRepository(binding: RepoBinding, options: { readonly includeFullName?: true } = {}) {
    const config = configuration()
    if (!config || !binding.installationId || binding.suspended) throw notConfigured()
    const jwt = await appJwt(config)
    const installation = await api(`/app/installations/${githubId(binding.installationId)}`, jwt, { missing: true })
    if (
      !installation ||
      githubId(installation.id) !== binding.installationId ||
      githubId(installation.app_id) !== config.id ||
      githubId(githubRecord(installation.account).id) !== binding.ownerId ||
      installation.suspended_at !== null
    )
      throw denied("REPOSITORY_MISMATCH", "Reconnect this repository before attaching context.")
    const credential = await mint(
      jwt,
      binding.installationId,
      { repositoryId: binding.repositoryId, ownerId: binding.ownerId },
      { metadata: "read" },
    )
    try {
      const root = `/repos/${credential.repository}`
      const repository = await api(root, credential.token)
      if (
        githubId(repository?.id) !== binding.repositoryId ||
        githubId(githubRecord(repository?.owner).id) !== binding.ownerId ||
        typeof repository?.private !== "boolean" ||
        repository.archived !== false ||
        repository.disabled !== false ||
        typeof repository.default_branch !== "string" ||
        `refs/heads/${repository.default_branch}` !== binding.defaultRef
      )
        throw denied("REPOSITORY_MISMATCH", "Reconnect this repository before attaching context.")
      if (
        (await verifyBinder(
          binding,
          { binder: binding.binder, account: binding.account, generation: binding.generation },
          root,
          credential.token,
          true,
        )) !== "ok"
      )
        throw denied("ACTOR_NOT_ALLOWED", "Reconnect this repository before attaching context.")
      const observed = repository.visibility
      const visibility =
        (observed === "public" && !repository.private) ||
        ((observed === "private" || observed === "internal") && repository.private)
          ? observed
          : undefined
      const fullName =
        options.includeFullName && repository.full_name === credential.repository ? credential.repository : undefined
      return {
        repositoryId: binding.repositoryId,
        generation: binding.generation,
        publicRepository: !repository.private,
        ...(visibility === undefined ? {} : { visibility }),
        ...(fullName === undefined ? {} : { fullName }),
      }
    } finally {
      await revoke(credential.token)
    }
  }
  /**
   * EV-25: the pull request dispatch run `rid`'s publish job opened on `branch`, read with a pull-requests-read token
   * that is revoked before this answers. Only runPullRequestOf's match counts; anything else, or any failed read,
   * answers undefined, so a caller never posts an unchecked link.
   */
  async function runPullRequest(
    binding: RepoBinding,
    input: { readonly repositoryId: string; readonly rid: string; readonly branch: string },
  ) {
    try {
      const config = configuration()
      if (!config || !binding.installationId || binding.suspended || binding.repositoryId !== input.repositoryId)
        return undefined
      const jwt = await appJwt(config)
      const installation = await api(`/app/installations/${githubId(binding.installationId)}`, jwt, { missing: true })
      if (
        !installation ||
        githubId(installation.id) !== binding.installationId ||
        githubId(installation.app_id) !== config.id ||
        githubId(githubRecord(installation.account).id) !== binding.ownerId ||
        installation.suspended_at !== null
      )
        return undefined
      const credential = await mint(
        jwt,
        binding.installationId,
        { repositoryId: binding.repositoryId, ownerId: binding.ownerId },
        { pull_requests: "read", metadata: "read" },
      )
      try {
        const root = `/repos/${credential.repository}`
        const repository = await api(root, credential.token)
        if (
          githubId(repository?.id) !== binding.repositoryId ||
          typeof repository?.default_branch !== "string" ||
          `refs/heads/${repository.default_branch}` !== binding.defaultRef
        )
          return undefined
        const owner = credential.repository.slice(0, credential.repository.indexOf("/"))
        const pulls = await api(
          `${root}/pulls?head=${encodeURIComponent(`${owner}:${input.branch}`)}&state=all&per_page=10`,
          credential.token,
          { list: true },
        )
        return runPullRequestOf(pulls?.items, {
          repositoryId: binding.repositoryId,
          repository: credential.repository,
          rid: input.rid,
          branch: input.branch,
          defaultBranch: repository.default_branch,
          bots: [`${config.slug}[bot]`, GITHUB_ACTIONS_BOT],
        })
      } finally {
        await revoke(credential.token)
      }
    } catch {
      return undefined
    }
  }
  return {
    attachmentRepository,
    runPullRequest,
    async ownerArtifact(
      binding: RepoBinding,
      run: { runId: string; thread: string; startedAt: number; endedAt: number },
      artifactId: string,
    ) {
      if (
        !GithubAgents.THREAD_PATTERN.test(run.thread) ||
        !Number.isSafeInteger(run.startedAt) ||
        run.startedAt <= 0 ||
        !Number.isSafeInteger(run.endedAt) ||
        run.endedAt < run.startedAt
      )
        throw githubUnavailable()
      const current = await attachmentRepository(binding)
      const config = configuration()
      if (!config || !binding.installationId) throw notConfigured()
      const credential = await mint(
        await appJwt(config),
        binding.installationId,
        { repositoryId: binding.repositoryId, ownerId: binding.ownerId },
        { actions: "read", metadata: "read" },
      )
      try {
        const root = `/repos/${credential.repository}`
        const actual = githubRecord(await api(`${root}/actions/runs/${githubId(run.runId)}`, credential.token))
        const artifact = githubRecord(await api(`${root}/actions/artifacts/${githubId(artifactId)}`, credential.token))
        const workflow = githubRecord(artifact?.workflow_run)
        const created = typeof artifact?.created_at === "string" ? Date.parse(artifact.created_at) : NaN
        const expires = typeof artifact?.expires_at === "string" ? Date.parse(artifact.expires_at) : NaN
        const at = Date.now()
        if (
          githubId(actual?.id) !== run.runId ||
          actual?.event !== "workflow_dispatch" ||
          actual.path !== GithubAgents.WORKFLOW_FILE ||
          githubId(githubRecord(actual.repository).id) !== binding.repositoryId ||
          githubId(githubRecord(actual.head_repository).id) !== binding.repositoryId ||
          githubId(artifact?.id) !== artifactId ||
          artifact.name !== `vector-session-${run.thread}` ||
          artifact.expired !== false ||
          githubId(workflow.id) !== run.runId ||
          githubId(workflow.repository_id) !== binding.repositoryId ||
          githubId(workflow.head_repository_id) !== binding.repositoryId ||
          !Number.isSafeInteger(artifact.size_in_bytes) ||
          Number(artifact.size_in_bytes) < 1 ||
          Number(artifact.size_in_bytes) > GithubAgents.PATCH_LIMITS.sessionBytes + 65_536 ||
          !Number.isFinite(created) ||
          !Number.isFinite(expires) ||
          !(expires > at) ||
          created < run.startedAt - 60_000 ||
          created > run.endedAt + 30 * 60_000 ||
          created > at + 60_000 ||
          at - created > GithubAgents.SESSION_DAYS * 86_400_000
        )
          throw denied("REPOSITORY_MISMATCH", "This GitHub result is unavailable.")
        return current
      } finally {
        await revoke(credential.token)
      }
    },
    /** Nonpaying global identity probe only; it creates no repository installation credential or grant. */
    async readiness(): Promise<boolean> {
      try {
        const config = configuration()
        if (!config) return false
        const metadata = await api("/app", await appJwt(config))
        return githubId(metadata?.id) === config.id && metadata?.slug === config.slug
      } catch {
        return false
      }
    },
    configuration() {
      const config = configuration()
      return config ? { available: true, installUrl: installUrl(config) } : { available: false }
    },
    async dispatch(
      repositoryId: string,
      input: {
        ref: string
        prompt: string
        ticket: string
        ownerId: string
        installationId: string
        brainUpload?: string
      },
    ) {
      if (
        !/^[1-9]\d{0,15}$/.test(repositoryId) ||
        !Number.isSafeInteger(Number(repositoryId)) ||
        !/^refs\/heads\/[^\s:~^?*\[\\]{1,240}$/.test(input.ref) ||
        typeof input.prompt !== "string" ||
        !input.prompt.trim() ||
        !/^vtk_[A-Za-z0-9_-]{43}$/.test(input.ticket) ||
        (input.brainUpload !== undefined && !/^vbu_[A-Za-z0-9_-]{32}$(?![\s\S])/.test(input.brainUpload))
      )
        throw new ApiError(400, "INVALID_REQUEST", "Send only a supported workflow dispatch.")
      const config = configuration()
      if (!config) throw notConfigured()
      const jwt = await appJwt(config)
      const metadata = await api("/app", jwt)
      if (githubId(metadata?.id) !== config.id || metadata?.slug !== config.slug) throw notConfigured()
      // The installation id came from App-backed bind, never a caller body or broad installation enumeration.
      if (!/^[1-9]\d{0,15}$/.test(input.installationId) || !Number.isSafeInteger(Number(input.installationId)))
        throw new ApiError(400, "INVALID_REQUEST", "A verified installation is required.")
      const installation = await api(`/app/installations/${input.installationId}`, jwt, { missing: true })
      if (!installation)
        throw new ApiError(404, "APP_NOT_INSTALLED", "Reconnect this repository with the Vector GitHub App.")
      if (
        githubId(installation.id) !== input.installationId ||
        githubId(installation.app_id) !== config.id ||
        githubId(githubRecord(installation.account).id) !== input.ownerId ||
        installation.suspended_at !== null
      )
        throw denied("REPOSITORY_MISMATCH", "This repository's App installation is unavailable.")
      // The restricted token's repository list supplies the current name after a rename and proves id + owner.
      const credential = await mint(
        jwt,
        input.installationId,
        { repositoryId, ownerId: input.ownerId },
        { actions: "write", metadata: "read" },
      )
      const root = `/repos/${credential.repository}`
      try {
        await api(`${root}/actions/workflows/vector.yml/dispatches`, credential.token, {
          method: "POST",
          body: {
            ref: input.ref,
            inputs: {
              mode: "task",
              prompt: input.prompt,
              ticket: input.ticket,
              ...(input.brainUpload === undefined ? {} : { brain_upload: input.brainUpload }),
            },
          },
        })
      } finally {
        await revoke(credential.token)
      }
    },
    async verifyRun(identity: GithubIdentity, options: GithubRunVerification) {
      if (
        identity.audience !== githubOidcAudiences.mint ||
        !["agent", "review"].includes(options.job) ||
        !GithubAgents.THREAD_PATTERN.test(options.thread) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(options.account) ||
        !Number.isSafeInteger(options.generation) ||
        options.generation < 1
      )
        throw denied("WORKFLOW_NOT_TRUSTED", "A verified Vector run identity is required.")
      const authorized = await authorize(identity, undefined, options.pullRequest, options)
      if (!authorized.installed) return { installed: false as const }
      return { installed: true as const, binder: authorized.verified!.binder }
    },
    async verifyBind(identity: GithubIdentity) {
      if (identity.audience !== githubOidcAudiences.bind || identity.event !== "workflow_dispatch")
        throw denied("EVENT_NOT_ALLOWED", "A verified binding dispatch is required.")
      const authorized = await authorize(identity, undefined, undefined, { job: "bind" })
      if (!authorized.installed) return { installed: false as const }
      return {
        installed: true as const,
        defaultRef: authorized.verified!.defaultRef,
        adminVerified: authorized.verified!.adminVerified,
        installationId: authorized.installationId,
        ...(authorized.verified!.workflowMode ? { workflowMode: authorized.verified!.workflowMode } : {}),
      }
    },
    async installation(identity: GithubIdentity) {
      const authorized = await authorize(identity)
      return {
        installed: authorized.installed,
        repositoryId: identity.repositoryId,
        installUrl: authorized.installUrl,
        ...(!authorized.installed ? { retryAfterSeconds: 10 } : {}),
      }
    },
    async token(
      identity: GithubIdentity,
      purpose: GithubTokenPurpose,
      pullRequest: number | undefined,
      beforeMint: () => Promise<void>,
    ): Promise<GithubTokenResult> {
      const authorized = await authorize(identity, purpose, pullRequest)
      if (!authorized.installed)
        throw new ApiError(404, "APP_NOT_INSTALLED", "Install the Vector GitHub App on this repository first.")
      await beforeMint()
      const token = await mint(authorized.jwt, authorized.installationId, identity, githubTokenPermissions[purpose])
      return {
        ...token,
        repositoryId: identity.repositoryId,
        repository: identity.repository,
        permissions: githubTokenPermissions[purpose],
        bot: authorized.bot,
      }
    },
  }
}

// R-A9: the v3 generator writes the mode twice, in the `# vector-workflow:` header (core readWorkflowOptions) and in
// the route script's `const mode` line, which decides whether the route job accepts the App bot's dispatch. Codium
// counts only when the header's handle and the route's one `const handle` line both name this App, because the route
// refuses the bot otherwise. A file whose lines disagree, a v2 or hand-written file, or a body that is not base64 names
// none. Only the literal leaves this function; nothing of the file is logged or stored. The literals are spelled here,
// not imported from cloud-agents-binding.ts, so App code gains no runtime import of the binding store; `satisfies`
// ties them at compile time to the binding's WorkflowMode, which is the source of truth. The header is read here, not
// with readWorkflowOptions, which would bring yaml and semver into the API bundle; github-app.test.ts pins both
// readers to the same mode on the generator's output.
const WorkflowHeader = Schema.Struct({
  mode: Schema.Literals(["codium", "own-key"] as const satisfies readonly WorkflowMode[]),
  handle: Schema.optionalKey(Schema.String),
})
const decodeWorkflowHeader = Schema.decodeUnknownOption(Schema.fromJsonString(WorkflowHeader))

function workflowModeOf(file: Record<string, unknown> | undefined, slug: string) {
  if (file?.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") return undefined
  const encoded = file.content.replace(/\s/g, "")
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return undefined
  const text = Buffer.from(encoded, "base64").toString("utf8")
  const first = text.split(/\r?\n/, 1)[0] ?? ""
  if (!first.startsWith("# vector-workflow: ")) return undefined
  const header = Option.getOrUndefined(decodeWorkflowHeader(first.slice("# vector-workflow: ".length)))
  const modes = [...text.matchAll(/^[ \t]*const mode = (.*)$/gm)].map((match) => match[1])
  if (!header || modes.length !== 1 || modes[0] !== JSON.stringify(header.mode)) return undefined
  if (header.mode === "own-key") return header.mode
  const handles = [...text.matchAll(/^[ \t]*const handle = (.*)$/gm)].map((match) => match[1])
  return header.handle === slug && handles.length === 1 && handles[0] === JSON.stringify(slug) ? header.mode : undefined
}

/** The publish job's GITHUB_TOKEN author: a bot's dispatch never gets App credentials (github.publish.ts). */
const GITHUB_ACTIONS_BOT = "github-actions[bot]"

/**
 * EV-25: the one pull request of a GitHub pulls listing that dispatch run `rid`'s publish job opened: its head is
 * `branch` in the repository itself (no fork), its base is the default branch in the same repository, its author is
 * one of `bots`, the logins the publish job writes as, and its body carries that run's own marker (`<!-- vector:rid
 * <rid> -->`, which github.publish.ts writes), as Ship Desk requires of a `github-actions[bot]` pull request. GitHub
 * keeps `[bot]` logins for its apps, so no person can hold one. None, two, or a listing that is not one, answer
 * undefined. The link is rebuilt from the repository's current name.
 */
export function runPullRequestOf(
  pulls: unknown,
  expected: {
    readonly repositoryId: string
    readonly repository: string
    readonly rid: string
    readonly branch: string
    readonly defaultBranch: string
    readonly bots: readonly string[]
  },
) {
  if (!Array.isArray(pulls)) return undefined
  const matching = pulls.filter((pull) => {
    const user = field(pull, "user")
    const login = field(user, "login")
    const number = field(pull, "number")
    return (
      field(field(pull, "head"), "ref") === expected.branch &&
      repositoryIdOf(field(pull, "head")) === expected.repositoryId &&
      repositoryIdOf(field(pull, "base")) === expected.repositoryId &&
      field(field(pull, "base"), "ref") === expected.defaultBranch &&
      field(user, "type") === "Bot" &&
      typeof login === "string" &&
      expected.bots.includes(login) &&
      ShipDesk.runMarker(field(pull, "body")) === expected.rid &&
      typeof number === "number" &&
      Number.isSafeInteger(number) &&
      number > 0
    )
  })
  if (matching.length !== 1) return undefined
  return `https://github.com/${expected.repository}/pull/${field(matching[0], "number")}`
}

/** One field of a JSON object; anything else (null, an array, a missing field) reads undefined, so nothing throws. */
function field(value: unknown, name: string): unknown {
  return value && typeof value === "object" && !Array.isArray(value) ? Reflect.get(value, name) : undefined
}

/** A pull request side's repository id as GitHub's decimal string, or undefined (a deleted fork has none). */
function repositoryIdOf(side: unknown) {
  const id = field(field(side, "repo"), "id")
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : undefined
}

function storeUnavailable() {
  return new ApiError(503, "PERSISTENT_STORE_UNAVAILABLE", "Protected GitHub services are temporarily unavailable.")
}

function installUrl(config: GithubAppConfiguration) {
  return `https://github.com/apps/${config.slug}/installations/new`
}
function denied(code: string, message: string) {
  return new ApiError(403, code, message)
}
function notConfigured() {
  return new ApiError(
    503,
    "GITHUB_APP_NOT_CONFIGURED",
    "Vector GitHub App authentication is not enabled or configured.",
  )
}

export const githubApp = createGithubApp()
