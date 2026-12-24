import { execFile } from "node:child_process"
import { stat } from "node:fs/promises"
import { basename } from "node:path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"

import { createRepo, getGithubToken } from "./github-auth"
import { checkPost } from "./posting-check"
import { agentEnvironment, outsideAgentPath, shimmedCommand, type AgentEnvironment } from "./external-agents"
import { pullRequestTarget } from "./github-target"
import { commitStaged, execGit, findStaged, gitEnvironment, outsideEnvironment, stageAll, type GitResult } from "./git"

// Push a Vector project straight to GitHub. Two paths share the git plumbing:
// - publishToGithub: BYOK via the USER's own `gh` CLI login (kept as fallback),
//   so Vector never sees or stores a GitHub token.
// - pushWithOauth: Vector's built-in device-flow sign-in (github-auth.ts) —
//   pushes over HTTPS with the stored OAuth token, no gh CLI required.

export type GithubStatus = {
  ghInstalled: boolean
  authenticated: boolean
  login?: string // gh username when authenticated
  hosts?: string[] // where it is signed in when authenticated: github.com, or a company's own GitHub server
  detail: string // human hint, e.g. "Run `gh auth login` in Terminal."
}

export type GithubPublishInput = {
  projectPath: string
  name?: string
  private?: boolean
  description?: string
  commitMessage?: string
}

export type GithubPublishResult = { ok: boolean; url?: string; error?: string; log: string }

export type GithubPullRequestInput = {
  projectPath: string
  title: string
  body?: string
  // The task the user typed, added to the body after Vector's own text: it is asked about, never changed.
  task?: string
}

export type GithubPullRequestResult = { ok: boolean; url?: string; error?: string; log: string }

// Runs the GitHub CLI, for the project at `project` where one is known. In a repository (`cwd`) it starts git by name
// there itself, so it gets git's own environment (gitEnvironment). Neither it, which holds the person's sign-in, nor its
// git is ever one an agent could have written. Rejects only with GitGuard.Refused.
async function runGh(
  args: string[],
  opts: { cwd?: string; project?: string; timeoutMs?: number; environment?: AgentEnvironment } = {},
) {
  const own = opts.environment ?? agentEnvironment()
  const project = opts.cwd ?? opts.project
  const environment = opts.cwd === undefined ? outsideEnvironment(project, own) : gitEnvironment(opts.cwd, own)
  const executable = await outsideAgentPath("gh", project, own)
  if (!executable) return { stdout: "", stderr: "GitHub CLI was not found.", failed: true, code: null }
  const launch = shimmedCommand(executable, args)
  return new Promise<GitResult>((resolve) => {
    execFile(
      launch.command,
      launch.args,
      {
        cwd: opts.cwd,
        env: environment,
        timeout: opts.timeoutMs ?? 10_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
      },
      (error, stdout, stderr) => {
        const err = error as (Error & { code?: number | string }) | null
        resolve({
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          failed: Boolean(err),
          code: typeof err?.code === "number" ? err.code : err ? null : 0,
        })
      },
    )
  })
}

// One push at a time per project so a double-click can't fire two `gh repo
// create` runs at once.
const activeGithubPublishes = new Set<string>()

export async function detectGithub(environment?: AgentEnvironment, project?: string): Promise<GithubStatus> {
  const version = await runGh(["--version"], { timeoutMs: 10_000, environment, project })
  if (version.failed) {
    return {
      ghInstalled: false,
      authenticated: false,
      detail: "Install the GitHub CLI (gh) and run `gh auth login`.",
    }
  }
  // gh writes `auth status` to stderr on older releases, stdout on newer ones —
  // read both. It prints "Logged in to github.com account <login>" (newer) or
  // "Logged in to github.com as <login>" (older).
  const status = await runGh(["auth", "status"], { timeoutMs: 10_000, environment, project })
  const output = `${status.stdout}\n${status.stderr}`
  const authenticated = /logged in to/i.test(output)
  const login = output.match(/logged in to \S+ account (\S+)/i)?.[1] ?? output.match(/logged in to \S+ as (\S+)/i)?.[1]
  if (authenticated) {
    return {
      ghInstalled: true,
      authenticated: true,
      login,
      hosts: [...new Set([...output.matchAll(/logged in to (\S+)/gi)].map((match) => match[1]))],
      detail: login ? `Signed in to GitHub as ${login}.` : "Signed in to GitHub.",
    }
  }
  return {
    ghInstalled: true,
    authenticated: false,
    detail: "Run `gh auth login` in Terminal to connect your GitHub account.",
  }
}

// Turn a project folder name into a valid GitHub repo name: keep alnum plus
// - _ . , map spaces to -, strip everything else, fall back to "vector-app".
function slugifyRepoName(raw: string): string {
  const slug = (raw ?? "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
  return slug || "vector-app"
}

function lastLines(text: string, count: number): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-count)
    .join("\n")
}

// Only inject a throwaway identity when the repo has none, so we never override
// the user's own git config.
async function buildCommitArgs(projectPath: string, commit: string[]): Promise<string[]> {
  const email = await execGit(["config", "user.email"], { cwd: projectPath, timeoutMs: 10_000 })
  const hasEmail = !email.failed && email.stdout.trim().length > 0
  const identity = hasEmail ? [] : ["-c", "user.name=Vector", "-c", "user.email=noreply@vectordev.ai"]
  return [...identity, ...commit]
}

async function viewRepoUrl(projectPath: string): Promise<string | undefined> {
  const view = await runGh(["repo", "view", "--json", "url", "-q", ".url"], {
    cwd: projectPath,
    timeoutMs: 20_000,
  })
  const url = view.stdout.trim()
  return !view.failed && url.startsWith("http") ? url : undefined
}

async function viewPullRequestUrl(projectPath: string): Promise<string | undefined> {
  const view = await runGh(["pr", "view", "--json", "url", "-q", ".url"], {
    cwd: projectPath,
    timeoutMs: 20_000,
  })
  const url = view.stdout.trim()
  return !view.failed && url.startsWith("http") ? url : undefined
}

export async function createPullRequest(input: GithubPullRequestInput): Promise<GithubPullRequestResult> {
  const logs: string[] = []
  return openPullRequest(input, logs).catch((error: unknown) => {
    // A git Vector may not start here says why.
    if (error instanceof GitGuard.Refused) return { ok: false, log: logs.join("\n"), error: error.message }
    throw error
  })
}

async function openPullRequest(input: GithubPullRequestInput, logs: string[]): Promise<GithubPullRequestResult> {
  const stats = input.projectPath ? await stat(input.projectPath).catch(() => undefined) : undefined
  if (!stats?.isDirectory()) return { ok: false, log: "", error: "The isolated workspace no longer exists." }
  // The title becomes the commit message too, and the body carries the agent's summary and the task, so all of it is
  // checked against what Vector knows about the owner before anything is committed or posted. The task is the user's
  // own words, which are only asked about; Vector's title and summary lose what repeats their memory.
  const task = input.task?.trim()
  const asked = task ? await checkPost({ cwd: input.projectPath, parts: [task], typed: true }) : []
  const checked = asked
    ? await checkPost({
        cwd: input.projectPath,
        parts: [input.title, input.body?.trim() || (task ? "" : "Created from an isolated Vector agent workspace.")],
        typed: false,
      })
    : undefined
  if (!checked) return { ok: false, log: "", error: "Nothing was posted." }
  const [title, summary] = checked as [string, string]
  const body = [summary, ...(task ? [`Vector task: ${task}`] : [])].filter(Boolean).join("\n\n")

  const github = await detectGithub(undefined, input.projectPath)
  if (!github.ghInstalled || !github.authenticated) {
    return {
      ok: false,
      log: "",
      error: github.ghInstalled
        ? "Sign in with `gh auth login`, then try opening the pull request again."
        : "Install GitHub CLI and sign in with `gh auth login` before opening a pull request.",
    }
  }

  const record = (label: string, result: GitResult) => {
    logs.push(`$ ${label}`)
    const text = `${result.stdout}${result.stderr}`.trim()
    if (text) logs.push(text)
  }
  const origin = await execGit(["remote", "get-url", "origin"], { cwd: input.projectPath, timeoutMs: 10_000 })
  record("git remote get-url origin", origin)
  if (origin.failed || !origin.stdout.trim()) {
    return { ok: false, log: logs.join("\n"), error: "Connect this repository to GitHub first." }
  }

  const branchResult = await execGit(["branch", "--show-current"], { cwd: input.projectPath, timeoutMs: 10_000 })
  const branch = branchResult.stdout.trim()
  record("git branch --show-current", branchResult)
  if (branchResult.failed || !branch) {
    return { ok: false, log: logs.join("\n"), error: "Vector could not determine the isolated workspace branch." }
  }

  // Before anything is committed or pushed, so that nothing is left halfway.
  const before = await findBase(input.projectPath, github.hosts ?? [])
  if (before?.failed !== undefined) return { ok: false, log: logs.join("\n"), error: before.failed }

  const add = await stageAll({ cwd: input.projectPath, timeoutMs: 60_000 })
  record("git add -A", add)
  if (add.failed)
    return {
      ok: false,
      log: logs.join("\n"),
      error: lastLines(add.stderr, 4) || "Git could not stage the workspace changes.",
    }

  const staged = await findStaged({ cwd: input.projectPath, timeoutMs: 10_000 })
  if (staged.failed) return { ok: false, log: logs.join("\n"), error: staged.failed }
  if (staged.any) {
    const commit = await execGit(
      await buildCommitArgs(input.projectPath, commitStaged(title || "Update from Vector")),
      {
        cwd: input.projectPath,
        timeoutMs: 30_000,
      },
    )
    record(`git commit -m "${title}"`, commit)
    if (commit.failed) {
      return {
        ok: false,
        log: logs.join("\n"),
        error: lastLines(commit.stderr, 4) || "Git could not commit the workspace changes.",
      }
    }
  }

  const push = await execGit(["push", "-u", "origin", branch], {
    cwd: input.projectPath,
    timeoutMs: 120_000,
  })
  record(`git push -u origin ${branch}`, push)
  if (push.failed) {
    return {
      ok: false,
      log: logs.join("\n"),
      error: lastLines(`${push.stdout}\n${push.stderr}`, 4) || "GitHub rejected the workspace branch push.",
    }
  }

  const existing = await viewPullRequestUrl(input.projectPath)
  if (existing) return { ok: true, url: existing, log: logs.join("\n") }
  const request = { branch, title: title || "Vector agent workspace", body }
  // Vector Local may have been turned on since.
  const base = before ?? (await findBase(input.projectPath, github.hosts ?? []))
  if (base?.failed !== undefined) return { ok: false, log: logs.join("\n"), error: base.failed }
  const created = base
    ? await base.request(request)
    : await runGh(["pr", "create", "--title", request.title, "--body", body], {
        cwd: input.projectPath,
        timeoutMs: 120_000,
      })
  record(`gh pr create --title "${title}"`, created)
  const url = `${created.stdout}\n${created.stderr}`.match(/https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+/)?.[0]
  if (!created.failed && url) return { ok: true, url, log: logs.join("\n") }
  if (!created.failed) return { ok: true, url: await viewPullRequestUrl(input.projectPath), log: logs.join("\n") }
  return {
    ok: false,
    log: logs.join("\n"),
    error: lastLines(`${created.stdout}\n${created.stderr}`, 4) || "GitHub could not create the pull request.",
  }
}

/**
 * Opens a pull request with no repository around, for a branch pushed to origin. `gh pr create` asks for the status of
 * the one it runs in, which looks inside the repositories in it (core git-guard.ts): older releases (2.45, 2.60)
 * whatever branch they are told, and the oldest (2.14) refuse to run in none. So with Vector Local on gh only asks
 * GitHub, for the same pull request. This finds out in which repository and onto which branch, or why it cannot
 * (`failed`), and leaves everything as it is. Undefined with Vector Local off, where `gh pr create` does all of it.
 */
async function findBase(project: string, hosts: readonly string[]) {
  if (!Egress.policy().enabled) return
  const target = await pullRequestTarget(project, hosts)
  if (target.refused !== undefined) return { failed: target.refused }
  const { base, head } = target
  const api = (args: string[]) => runGh(["api", "--hostname", base.host, ...args], { project, timeoutMs: 60_000 })
  const branch = await api([`repos/${base.owner}/${base.name}`, "--jq", ".default_branch"])
  if (branch.failed || !branch.stdout.trim())
    return {
      failed:
        `Vector could not read ${base.owner}/${base.name} on ${base.host}, where the pull request goes. ${lastLines(`${branch.stdout}\n${branch.stderr}`, 4)}`.trim(),
    }
  return {
    failed: undefined,
    request: (input: { branch: string; title: string; body: string }) => {
      const fields = {
        title: input.title,
        body: input.body,
        head: `${head.owner}:${input.branch}`,
        // An owner's name alone does not say which of two of its repositories the branch is in.
        ...(head.owner === base.owner && head.name !== base.name ? { head_repo: head.name } : {}),
        base: branch.stdout.trim(),
      }
      return api([
        `repos/${base.owner}/${base.name}/pulls`,
        ...["--method", "POST", "--jq", ".html_url"],
        // Never --field, which reads a file where a value starts with "@".
        ...Object.entries(fields).flatMap(([name, value]) => ["--raw-field", `${name}=${value}`]),
      ])
    },
  }
}

function remoteUrl(value: string): string | undefined {
  const url = value.trim()
  if (!url) return
  if (url.startsWith("http://") || url.startsWith("https://")) return url.replace(/\.git$/, "")
  const ssh = url.match(/^git@github\.com:(.+)$/)
  if (!ssh) return
  return `https://github.com/${ssh[1].replace(/\.git$/, "")}`
}

type RecordFn = (label: string, result: GitResult) => void

// Shared by both push paths: make sure the folder is a git repo with the
// working tree committed. Returns an error string on failure, undefined when
// the tree is ready to push ("nothing to commit" still counts as ready).
async function prepareCommit(
  projectPath: string,
  commitMessage: string | undefined,
  record: RecordFn,
): Promise<string | undefined> {
  const insideRepo = await execGit(["rev-parse", "--is-inside-work-tree"], {
    cwd: projectPath,
    timeoutMs: 10_000,
  })
  if (insideRepo.failed || !/true/.test(insideRepo.stdout)) {
    const init = await execGit(["init"], { cwd: projectPath, timeoutMs: 15_000 })
    record("git init", init)
    if (init.failed) return "Couldn't initialize a git repository in this folder."
  }

  const add = await stageAll({ cwd: projectPath, timeoutMs: 60_000 })
  record("git add -A", add)
  if (add.failed && Egress.policy().enabled) return lastLines(add.stderr, 4) || "Git could not stage your changes."

  const hasCommits = !(await execGit(["rev-parse", "--verify", "HEAD"], { cwd: projectPath, timeoutMs: 10_000 })).failed
  const staged = await findStaged({ cwd: projectPath, timeoutMs: 15_000 })
  if (staged.failed) return staged.failed
  if (!hasCommits || staged.any) {
    // A commit message is checked when the commit is made, since nothing posts it later. The user typed it, so the
    // check only asks; Vector's own default needs no check.
    const typed = commitMessage?.trim()
    const checked = typed ? await checkPost({ cwd: projectPath, parts: [typed], typed: true }) : undefined
    if (typed && !checked) return "Nothing was committed."
    const message = checked?.[0] || (hasCommits ? "Update from Vector" : "Initial commit from Vector")
    const commit = await execGit(
      await buildCommitArgs(projectPath, staged.any ? commitStaged(message) : ["commit", "-m", message]),
      {
        cwd: projectPath,
        timeoutMs: 30_000,
      },
    )
    record(`git commit -m "${message}"`, commit)
    const nothingToCommit = /nothing to commit/i.test(`${commit.stdout}${commit.stderr}`)
    if (commit.failed && !nothingToCommit && !hasCommits) {
      return "Couldn't create the first commit. Make sure git is configured, then try again."
    }
  }
}

export async function publishToGithub(input: GithubPublishInput): Promise<GithubPublishResult> {
  const projectPath = input.projectPath
  const stats = projectPath ? await stat(projectPath).catch(() => undefined) : undefined
  if (!stats?.isDirectory()) {
    return { ok: false, log: "", error: "Open a repository folder before pushing to GitHub." }
  }
  if (activeGithubPublishes.has(projectPath)) {
    return { ok: false, log: "", error: "A GitHub push is already running for this repository." }
  }

  const name = slugifyRepoName(input.name || basename(projectPath))
  const visibility = input.private === false ? "--public" : "--private"

  const logs: string[] = []
  const record = (label: string, result: GitResult) => {
    logs.push(`$ ${label}`)
    const text = `${result.stdout}${result.stderr}`.trim()
    if (text) logs.push(text)
  }

  activeGithubPublishes.add(projectPath)
  try {
    // 1-2. Make sure the folder is a git repo with everything committed.
    const commitError = await prepareCommit(projectPath, input.commitMessage, record)
    if (commitError) return { ok: false, log: logs.join("\n"), error: commitError }

    // 3. Existing repositories should behave like a normal Push button. Only
    //    create a GitHub repository when this project has no origin yet.
    const origin = await execGit(["remote", "get-url", "origin"], {
      cwd: projectPath,
      timeoutMs: 10_000,
    })
    if (!origin.failed && origin.stdout.trim()) {
      const branchResult = await execGit(["branch", "--show-current"], {
        cwd: projectPath,
        timeoutMs: 10_000,
      })
      const branch = branchResult.stdout.trim() || "main"
      const push = await execGit(["push", "-u", "origin", branch], {
        cwd: projectPath,
        timeoutMs: 120_000,
      })
      record(`git push -u origin ${branch}`, push)
      if (!push.failed) {
        return {
          ok: true,
          url: (await viewRepoUrl(projectPath)) ?? remoteUrl(origin.stdout),
          log: logs.join("\n"),
        }
      }

      const output = `${push.stdout}\n${push.stderr}`
      const lower = output.toLowerCase()
      const error = /non-fast-forward|fetch first|rejected/.test(lower)
        ? "GitHub has newer commits. Pull and resolve them before pushing again."
        : /permission denied|repository not found|could not read from remote/.test(lower)
          ? "GitHub rejected this push. Check that your account can write to the repository and that the origin URL is correct."
          : lastLines(output, 4) || `git push exited with code ${push.code ?? "unknown"}.`
      return { ok: false, log: logs.join("\n"), error }
    }

    // 4. Creating a new remote is the only operation that requires GitHub CLI.
    // Existing remotes use the user's normal Git credential helper or SSH agent.
    const github = await detectGithub(undefined, projectPath)
    if (!github.ghInstalled) {
      return {
        ok: false,
        log: logs.join("\n"),
        error: "This repository has no GitHub origin yet. Install GitHub CLI, run `gh auth login`, then try again.",
      }
    }
    if (!github.authenticated) {
      return {
        ok: false,
        log: logs.join("\n"),
        error: "This repository has no GitHub origin yet. Run `gh auth login`, then try again.",
      }
    }

    // 5. Create the remote repo and push in one shot.
    const createArgs = ["repo", "create", name, "--source", ".", "--push", visibility]
    if (input.description?.trim()) createArgs.push("--description", input.description.trim())
    const create = await runGh(createArgs, { cwd: projectPath, timeoutMs: 120_000 })
    record(`gh ${createArgs.join(" ")}`, create)

    const combined = `${create.stdout}\n${create.stderr}`
    if (!create.failed) {
      const url =
        combined.match(/https:\/\/github\.com\/\S+/i)?.[0]?.replace(/[).,]+$/, "") ?? (await viewRepoUrl(projectPath))
      return { ok: true, url, log: logs.join("\n") }
    }

    // 6. Map common gh failures to friendly errors.
    const lower = combined.toLowerCase()
    let error: string
    if (/gh auth login|not logged in|authentication required|requires authentication/.test(lower)) {
      error = "You're not signed in to GitHub. Run `gh auth login` in Terminal, then try again."
    } else if (/name already exists|already exists on this account/.test(lower)) {
      error = `A repository named "${name}" already exists on your account. Try a different name.`
    } else if (/no commits|does not have any commits|nothing to commit/.test(lower)) {
      error = "This repository has no commits to push yet. Add some files, then try again."
    } else {
      error = lastLines(combined, 4) || `gh exited with code ${create.code ?? "unknown"}.`
    }
    return { ok: false, log: logs.join("\n"), error }
  } catch (error) {
    // Never throw out of here — always resolve a result object.
    return { ok: false, log: logs.join("\n"), error: error instanceof Error ? error.message : String(error) }
  } finally {
    activeGithubPublishes.delete(projectPath)
  }
}

// ---- OAuth (device flow) push --------------------------------------------

export type GithubOauthPushInput = {
  projectPath: string
  repo?: { owner: string; name: string }
  createNew?: { name: string; private: boolean; description?: string }
  commitMessage?: string
}

// git authenticates OAuth pushes over HTTPS with a one-shot header passed via
// `-c http.<url>.extraheader=...`. The token rides inside basic auth as
// "x-access-token:<token>" — GitHub's documented convention for OAuth/app
// tokens. Exported for unit tests.
export function buildOauthPushHeader(token: string): string {
  return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, "utf8").toString("base64")}`
}

// Parse "owner/name" out of an existing GitHub remote (https or ssh form).
// Exported for unit tests.
export function parseGithubRemote(raw: string): { owner: string; name: string } | undefined {
  const url = raw.trim()
  const match =
    url.match(/^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i) ??
    url.match(/^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i)
  if (!match) return
  return { owner: match[1], name: match[2] }
}

// Push using the token from Vector's built-in GitHub sign-in (github-auth.ts).
// The token is passed to git as a per-invocation config header — NEVER written
// to .git/config, never embedded in the remote URL, never logged.
export async function pushWithOauth(input: GithubOauthPushInput): Promise<GithubPublishResult> {
  const projectPath = input.projectPath
  const stats = projectPath ? await stat(projectPath).catch(() => undefined) : undefined
  if (!stats?.isDirectory()) {
    return { ok: false, log: "", error: "Open a repository folder before pushing to GitHub." }
  }
  if (activeGithubPublishes.has(projectPath)) {
    return { ok: false, log: "", error: "A GitHub push is already running for this repository." }
  }
  const token = await getGithubToken()
  if (!token) return { ok: false, log: "", error: "Sign in to GitHub first." }

  const logs: string[] = []
  const record: RecordFn = (label, result) => {
    logs.push(`$ ${label}`)
    const text = `${result.stdout}${result.stderr}`.trim()
    if (text) logs.push(text)
  }

  activeGithubPublishes.add(projectPath)
  try {
    // 1. Make sure the folder is a git repo with everything committed.
    const commitError = await prepareCommit(projectPath, input.commitMessage, record)
    if (commitError) return { ok: false, log: logs.join("\n"), error: commitError }

    // 2. Resolve the target repository: create it, take the caller's pick, or
    //    fall back to the existing origin remote.
    let owner: string
    let name: string
    let htmlUrl: string | undefined
    if (input.createNew) {
      try {
        const repo = await createRepo(input.createNew)
        logs.push(`Created repository ${repo.fullName}`)
        owner = repo.owner
        name = repo.name
        htmlUrl = repo.htmlUrl
      } catch (error) {
        return {
          ok: false,
          log: logs.join("\n"),
          error: error instanceof Error ? error.message : String(error),
        }
      }
    } else if (input.repo) {
      owner = input.repo.owner
      name = input.repo.name
    } else {
      const origin = await execGit(["remote", "get-url", "origin"], { cwd: projectPath, timeoutMs: 10_000 })
      const parsed = origin.failed ? undefined : parseGithubRemote(origin.stdout)
      if (!parsed) {
        return { ok: false, log: logs.join("\n"), error: "Choose a GitHub repository to push to." }
      }
      owner = parsed.owner
      name = parsed.name
    }
    const pushUrl = `https://github.com/${owner}/${name}.git`
    htmlUrl ??= `https://github.com/${owner}/${name}`

    // 3. Adopt the repo as origin when the project has no remote yet, but push
    //    explicitly to the URL either way so an unrelated origin can't hijack
    //    the push target.
    const origin = await execGit(["remote", "get-url", "origin"], { cwd: projectPath, timeoutMs: 10_000 })
    if (origin.failed || !origin.stdout.trim()) {
      const addRemote = await execGit(["remote", "add", "origin", pushUrl], {
        cwd: projectPath,
        timeoutMs: 10_000,
      })
      record(`git remote add origin ${pushUrl}`, addRemote)
    }

    const branchResult = await execGit(["branch", "--show-current"], { cwd: projectPath, timeoutMs: 10_000 })
    const branch = branchResult.stdout.trim() || "main"

    // 4. Push. The auth header lives only in this one argv — the log label
    //    below deliberately omits the `-c` flag so the token never lands in
    //    the returned log.
    const push = await execGit(
      ["-c", `http.https://github.com/.extraheader=${buildOauthPushHeader(token)}`, "push", pushUrl, `HEAD:${branch}`],
      { cwd: projectPath, timeoutMs: 120_000 },
    )
    record(`git push ${pushUrl} HEAD:${branch}`, push)
    if (!push.failed) return { ok: true, url: htmlUrl, log: logs.join("\n") }

    // 5. Map common git failures to friendly errors.
    const combined = `${push.stdout}\n${push.stderr}`
    const lower = combined.toLowerCase()
    let error: string
    if (/non-fast-forward|fetch first|rejected/.test(lower)) {
      error = "GitHub has newer commits. Pull and resolve them before pushing again."
    } else if (
      /error: 403|permission to .* denied|write access to repository not granted|protected branch/.test(lower)
    ) {
      error =
        "GitHub rejected this push (403). Your token may lack access to this repository — if it belongs to an organization, authorize SSO for Vector, then try again."
    } else if (/error: 401|authentication failed|invalid username or password/.test(lower)) {
      error = "GitHub rejected the token. Sign out of GitHub in Vector, sign in again, then retry."
    } else if (/repository not found|could not read from remote/.test(lower)) {
      error = `Repository ${owner}/${name} was not found. Check the name and your access.`
    } else {
      error = lastLines(combined, 4) || `git push exited with code ${push.code ?? "unknown"}.`
    }
    return { ok: false, log: logs.join("\n"), error }
  } catch (error) {
    // Never throw out of here — always resolve a result object.
    return { ok: false, log: logs.join("\n"), error: error instanceof Error ? error.message : String(error) }
  } finally {
    activeGithubPublishes.delete(projectPath)
  }
}
