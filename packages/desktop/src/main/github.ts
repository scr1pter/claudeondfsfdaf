import { execFile } from "node:child_process"
import { stat } from "node:fs/promises"
import { basename } from "node:path"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"

import { createRepo, getGithubToken } from "./github-auth"
import { checkPost } from "./posting-check"
import { scanSecretContent, secretsIn } from "./secret-scanner"
import { agentEnvironment, resolveAgentPath, shimmedCommand, type AgentEnvironment } from "./external-agents"

// Push a Vector project straight to GitHub. Two paths share the git plumbing:
// - publishToGithub: BYOK via the USER's own `gh` CLI login (kept as fallback),
//   so Vector never sees or stores a GitHub token.
// - pushWithOauth: Vector's built-in device-flow sign-in (github-auth.ts) —
//   pushes over HTTPS with the stored OAuth token, no gh CLI required.

export type GithubStatus = {
  ghInstalled: boolean
  authenticated: boolean
  login?: string // gh username when authenticated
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
  into?: AgentWork
}

/** The start of the name of every branch Vector makes for an agent. */
export const AGENT_BRANCHES = "vector-parallel/"

// An agent's own checkout. The pull request may publish the files the person reviewed and nothing else.
export type AgentWork = {
  // Where the work began, and when.
  branch: string
  commit: string
  since: string
  // The branch Vector made for this agent, and the files the review named.
  from: string
  files: string[]
  // Checks that the work is still what was reviewed, and stages it. Runs once every question has been answered.
  stage: () => Promise<void>
}

export type GithubPullRequestResult = { ok: boolean; url?: string; error?: string; log: string }

type RunResult = { stdout: string; stderr: string; failed: boolean; code: number | null }

async function run(
  command: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number; environment?: AgentEnvironment; input?: string } = {},
) {
  const environment = command === "gh" ? (opts.environment ?? agentEnvironment()) : untrustedChildEnvironment()
  const executable = command === "gh" ? await resolveAgentPath(command, environment) : command
  if (!executable) return { stdout: "", stderr: "GitHub CLI was not found.", failed: true, code: null }
  const launch =
    command === "gh" ? shimmedCommand(executable, args) : { command: executable, args, windowsVerbatimArguments: false }
  return new Promise<RunResult>((resolve) => {
    const child = execFile(
      launch.command,
      launch.args,
      {
        cwd: opts.cwd,
        env: environment,
        timeout: opts.timeoutMs ?? 10_000,
        maxBuffer: 96 * 1024 * 1024,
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
    if (opts.input !== undefined) child.stdin?.end(opts.input)
  })
}

// One push at a time per project so a double-click can't fire two `gh repo
// create` runs at once.
const activeGithubPublishes = new Set<string>()

export async function detectGithub(environment?: AgentEnvironment): Promise<GithubStatus> {
  const version = await run("gh", ["--version"], { timeoutMs: 10_000, environment })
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
  const status = await run("gh", ["auth", "status"], { timeoutMs: 10_000, environment })
  const output = `${status.stdout}\n${status.stderr}`
  const authenticated = /logged in to/i.test(output)
  const login = output.match(/logged in to \S+ account (\S+)/i)?.[1] ?? output.match(/logged in to \S+ as (\S+)/i)?.[1]
  if (authenticated) {
    return {
      ghInstalled: true,
      authenticated: true,
      login,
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
async function buildCommitArgs(projectPath: string, message: string): Promise<string[]> {
  const email = await run("git", ["config", "user.email"], { cwd: projectPath, timeoutMs: 10_000 })
  const hasEmail = !email.failed && email.stdout.trim().length > 0
  const identity = hasEmail ? [] : ["-c", "user.name=Vector", "-c", "user.email=noreply@vectordev.ai"]
  return [...identity, "commit", "-m", message]
}

async function viewRepoUrl(projectPath: string): Promise<string | undefined> {
  const view = await run("gh", ["repo", "view", "--json", "url", "-q", ".url"], {
    cwd: projectPath,
    timeoutMs: 20_000,
  })
  const url = view.stdout.trim()
  return !view.failed && url.startsWith("http") ? url : undefined
}

async function viewPullRequestUrl(projectPath: string, target: string[] = []): Promise<string | undefined> {
  const view = await run("gh", ["pr", "view", ...target, "--json", "url", "-q", ".url"], {
    cwd: projectPath,
    timeoutMs: 20_000,
  })
  const url = view.stdout.trim()
  return !view.failed && url.startsWith("http") ? url : undefined
}

export async function createPullRequest(input: GithubPullRequestInput): Promise<GithubPullRequestResult> {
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
  const keys = [...new Set(scanSecretContent(`${title}\n${body}`, "").map((finding) => finding.kind))]
  if (keys.length)
    return {
      ok: false,
      log: "",
      error: `The task or the agent's summary holds what looks like a credential (${keys.join(", ")}), and both would be in the pull request. Nothing was posted.`,
    }

  const github = await detectGithub()
  if (!github.ghInstalled || !github.authenticated) {
    return {
      ok: false,
      log: "",
      error: github.ghInstalled
        ? "Sign in with `gh auth login`, then try opening the pull request again."
        : "Install GitHub CLI and sign in with `gh auth login` before opening a pull request.",
    }
  }

  const logs: string[] = []
  const record = (label: string, result: RunResult) => {
    logs.push(`$ ${label}`)
    const text = `${result.stdout}${result.stderr}`.trim()
    if (text) logs.push(text)
  }
  const origin = await run("git", ["remote", "get-url", "origin"], { cwd: input.projectPath })
  record("git remote get-url origin", origin)
  if (origin.failed || !origin.stdout.trim()) {
    return { ok: false, log: logs.join("\n"), error: "Connect this repository to GitHub first." }
  }

  const branchResult = await run("git", ["branch", "--show-current"], { cwd: input.projectPath })
  const branch = branchResult.stdout.trim()
  record("git branch --show-current", branchResult)
  if (branchResult.failed || !branch) {
    return { ok: false, log: logs.join("\n"), error: "Vector could not determine the isolated workspace branch." }
  }

  const stop = (error: string) => ({ ok: false, log: logs.join("\n"), error })
  if (input.into) {
    if (branch !== input.into.from)
      return stop(
        `This agent's folder is on the branch ${branch} instead of its own, ${input.into.from}. Nothing was pushed. Merge the work instead, or have the agent bring it to ${input.into.from}.`,
      )
    const pushed = await run("git", ["remote", "get-url", "--push", "--all", "origin"], { cwd: input.projectPath })
    record("git remote get-url --push --all origin", pushed)
    if (pushed.failed || repositoryOf(pushed.stdout) !== repositoryOf(origin.stdout))
      return stop(
        "This repository pushes to another address than it reads from, so Vector cannot tell what a pull request would publish there. Nothing was pushed.",
      )
    await input.into.stage()
  }
  const work = input.into ? await wouldPublishMore(input.projectPath, input.into, record) : undefined
  if (work?.refused) return stop(work.refused)

  if (!input.into) {
    const add = await run("git", ["add", "-A"], { cwd: input.projectPath, timeoutMs: 60_000 })
    record("git add -A", add)
    if (add.failed)
      return {
        ok: false,
        log: logs.join("\n"),
        error: lastLines(add.stderr, 4) || "Git could not stage the workspace changes.",
      }
  }

  const staged = await run("git", ["diff", "--cached", "--quiet"], { cwd: input.projectPath })
  if (staged.failed) {
    const commit = await run("git", await buildCommitArgs(input.projectPath, title || "Update from Vector"), {
      cwd: input.projectPath,
      timeoutMs: 30_000,
    })
    record(`git commit -m "${title}"`, commit)
    if (commit.failed) {
      return {
        ok: false,
        log: logs.join("\n"),
        error: lastLines(commit.stderr, 4) || "Git could not commit the workspace changes.",
      }
    }
  }

  const checkedCommit =
    input.into && work ? await requireReviewedCommit(input.projectPath, input.into, work, record) : undefined
  if (checkedCommit?.refused) return stop(checkedCommit.refused)

  // Only this branch, and for an agent only the commit that was checked. Named in full, so that no push setting of the
  // person's sends it elsewhere or takes tags along.
  const reference = `refs/heads/${branch}`
  const push = await run(
    "git",
    ["push", "--no-follow-tags", "-u", "origin", `${checkedCommit?.commit ?? reference}:${reference}`],
    { cwd: input.projectPath, timeoutMs: 120_000 },
  )
  record(`git push -u origin ${branch}`, push)
  if (push.failed) {
    return {
      ok: false,
      log: logs.join("\n"),
      error: lastLines(`${push.stdout}\n${push.stderr}`, 4) || "GitHub rejected the workspace branch push.",
    }
  }

  if (checkedCommit)
    await run("git", ["branch", `--set-upstream-to=origin/${branch}`, branch], { cwd: input.projectPath })

  // With several remotes gh would choose one itself.
  const configured = await run("git", ["config", "--get", "remote.origin.url"], { cwd: input.projectPath })
  const repository = remoteUrl(origin.stdout) ?? remoteUrl(configured.stdout)
  const target = repository?.startsWith("https://github.com/") ? ["--repo", repository] : []
  const existing = await viewPullRequestUrl(input.projectPath, input.into ? [branch, ...target] : [])
  if (existing) return { ok: true, url: existing, log: logs.join("\n") }
  const args = [
    ...["pr", "create", "--title", title || "Vector agent workspace", "--body", body],
    ...(work ? ["--base", work.base, "--head", branch, ...target] : []),
  ]
  const created = await run("gh", args, { cwd: input.projectPath, timeoutMs: 120_000 })
  record(`gh pr create --title "${title}"`, created)
  const url = `${created.stdout}\n${created.stderr}`.match(/https:\/\/github\.com\/[^\s]+\/pull\/\d+/)?.[0]
  if (!created.failed && url) return { ok: true, url, log: logs.join("\n") }
  if (!created.failed)
    return {
      ok: true,
      url: await viewPullRequestUrl(input.projectPath, input.into ? [branch, ...target] : []),
      log: logs.join("\n"),
    }
  return {
    ok: false,
    log: logs.join("\n"),
    error: lastLines(`${created.stdout}\n${created.stderr}`, 4) || "GitHub could not create the pull request.",
  }
}

// The same repository written in two ways, such as over https and over ssh, is the same.
function repositoryOf(value: string) {
  return value
    .trim()
    .replace(/^(?:https?|ssh|git):\/\/(?:[^/@]+@)?/, "")
    .replace(/^[^/@:]+@([^/:]+):/, "$1/")
    .replace(/\/$/, "")
    .replace(/\.git$/, "")
}

type Work = { base: string; head: string; tree: string; published: string[]; refused?: string }

// Pushing a branch publishes every commit on it that GitHub does not have, and a pull request without a base goes into
// the repository's default branch. So before anything is committed or pushed: the branch the work goes into must be on
// GitHub, and neither the commit the agent started from nor anything it brought in may carry commits of the person's
// that are not there yet.
async function wouldPublishMore(
  cwd: string,
  into: AgentWork,
  record: (label: string, result: RunResult) => void,
): Promise<Work> {
  const git = async (args: string[], input?: string) => {
    const result = await run("git", args, { cwd, timeoutMs: 60_000, input })
    record(`git ${args.join(" ")}`, result)
    return result
  }
  const refuse = (refused: string): Work => ({ base: into.branch, head: "", tree: "", published: [], refused })
  const unread = refuse(
    "Vector could not compare this work with GitHub, so nothing was pushed. Check your connection, then try again.",
  )
  const [head, tree, remote] = await Promise.all([
    git(["rev-parse", "HEAD"]),
    git(["write-tree"]),
    git(["ls-remote", "--heads", "origin"]),
  ])
  if (head.failed || tree.failed || remote.failed) return unread
  const names = new Set(remote.stdout.split("\n").flatMap((line) => line.trim().split("\trefs/heads/")[1] ?? []))
  const base = names.has(into.branch) ? into.branch : await publishedAs(cwd, into.branch)
  if (!base || !names.has(base))
    return refuse(
      `The branch ${into.branch} is not on GitHub, so this pull request has nothing to go into. Push ${into.branch} first, then open the pull request again.`,
    )
  if ((await git(["fetch", "--no-tags", "origin", `refs/heads/${base}`])).failed) return unread
  const target = (await git(["rev-parse", "FETCH_HEAD"])).stdout.trim()
  const [tracked, others] = await Promise.all([
    git(["for-each-ref", "--format=%(refname)", "refs/remotes/origin"]),
    git(["for-each-ref", "--format=%(refname)", "refs/heads"]),
  ])
  if (!target || tracked.failed || others.failed) return unread
  // What this copy of the repository remembers of a branch that is gone from GitHub proves nothing.
  const published = [
    target,
    ...tracked.stdout.split("\n").filter((ref) => names.has(ref.slice("refs/remotes/origin/".length))),
  ]
  const branches = others.stdout
    .split("\n")
    .filter((ref) => ref && ref !== `refs/heads/${into.from}` && !ref.startsWith(`refs/heads/${AGENT_BRANCHES}`))
  const log = (options: string[], revisions: string[]) =>
    git(["log", ...options, "--stdin"], [...revisions, ...published.map((ref) => `^${ref}`), ""].join("\n"))
  // Commit dates have whole seconds, and the agent's first commit can be in the second its workspace was made.
  const before = `--until=${new Date(Date.parse(into.since) - 1000).toISOString()}`
  const line = "--format=%H %h %s"
  const agent = ["HEAD", `^${into.commit}`]
  const [started, all, old, own, copied] = await Promise.all([
    git(["log", line, into.commit, "--not", target]),
    log([line], agent),
    log([line, before], agent),
    log(["--format=%H"], [...agent, ...branches.map((ref) => `^${ref}`)]),
    branches.length
      ? log(["--format=%m%H", "--cherry-mark"], [`^${into.commit}`, ...branches.map((ref) => `HEAD...${ref}`)])
      : undefined,
  ])
  if ([started, all, old, own, copied].some((result) => result?.failed)) return unread
  const lines = (result?: RunResult) => (result?.stdout ?? "").split("\n").filter(Boolean)
  const only = new Set(lines(own))
  const copies = new Set(lines(copied).flatMap((entry) => (entry.startsWith("=") ? [entry.slice(1)] : [])))
  const held = lines(all).filter((entry) => {
    const commit = entry.slice(0, entry.indexOf(" "))
    return !only.has(commit) || copies.has(commit)
  })
  const commits = [...new Set([...lines(started), ...lines(old), ...held])].map((entry) => {
    const named = entry.slice(entry.indexOf(" ") + 1)
    return scanSecretContent(named, "").length ? named.slice(0, named.indexOf(" ")) : named
  })
  if (!commits.length) return { base, head: head.stdout.trim(), tree: tree.stdout.trim(), published }
  const more = commits.length > 8 ? `, and ${commits.length - 8} more` : ""
  return refuse(
    `This pull request would also publish ${commits.length === 1 ? "a commit that is" : `${commits.length} commits that are`} not in ${base} on GitHub, and from before this agent began or from another branch: ${commits.slice(0, 8).join("; ")}${more}. Nothing was pushed. Push ${into.branch} yourself if everyone may see that, then open the pull request again.`,
  )
}

// A branch can have a longer name on GitHub, such as "person/feature" for "feature".
async function publishedAs(cwd: string, branch: string) {
  const setting = (name: string) =>
    run("git", ["config", "--get", `branch.${branch}.${name}`], { cwd }).then((result) => result.stdout.trim())
  const name = (await setting("merge")).replace(/^refs\/heads\//, "")
  return name.endsWith(`/${branch}`) && (await setting("remote")) === "origin" ? name : undefined
}

// The last look at what a push sends: every commit, with its message, not only the final files the review shows.
async function requireReviewedCommit(
  cwd: string,
  into: AgentWork,
  work: Work,
  record: (label: string, result: RunResult) => void,
): Promise<{ commit: string; refused?: string }> {
  const git = async (args: string[], input?: string) => {
    const result = await run("git", args, { cwd, timeoutMs: 60_000, input })
    // The history is not for the log: it can hold the very key this looks for.
    if (result.failed) record(`git ${args[0]}`, { ...result, stdout: "" })
    return result
  }
  const [commit, tree, parent] = (await git(["rev-parse", "HEAD", "HEAD^{tree}", "HEAD^"])).stdout.split("\n")
  const refuse = (refused: string) => ({ commit: "", refused })
  if (!commit || (commit !== work.head && parent !== work.head) || tree !== work.tree)
    return refuse(
      "The commit does not hold exactly what you reviewed. A commit hook of this repository may have changed files, or the agent went on working. Nothing was pushed. Look at the changes again, then try again.",
    )
  const revisions = [commit, `^${into.commit}`, ...work.published.map((ref) => `^${ref}`), ""].join("\n")
  const [touched, history, messages] = await Promise.all([
    git(["log", "-c", "--name-only", "--no-renames", "--format=", "-z", "--stdin"], revisions),
    git(
      [
        ...["log", "-p", "-m", "--text", "--unified=0", "--no-ext-diff", "--no-textconv", "--no-color", "--format="],
        "--stdin",
      ],
      revisions,
    ),
    git(["log", "--format=%B", "--stdin"], revisions),
  ])
  if (touched.failed || history.failed || messages.failed)
    return refuse("Vector could not read all of this agent's commits, so nothing was pushed. Merge the work instead.")
  const added = history.stdout.split("\n").filter((entry) => entry.startsWith("+"))
  const found = secretsIn(`${added.join("\n")}\n${messages.stdout}`)
  const target = work.published[0]
  // A key that is in the branch on GitHub already, such as an example, is not published by this.
  const known = await Promise.all(
    found.map((secret) => git(["grep", "-q", "--text", "-F", "-f", "-", target!], `${secret.text}\n`)),
  )
  const kinds = [...new Set(found.filter((_, index) => known[index]?.failed).map((secret) => secret.kind))]
  if (kinds.length)
    return refuse(
      `A commit of this agent holds what looks like a credential (${kinds.join(", ")}), and a pull request publishes every commit. Nothing was pushed. Merge the work instead, or have the agent rewrite its commits.`,
    )
  const reviewed = new Set(into.files)
  const unseen = [...new Set(touched.stdout.split(/[\0\n]/))].filter((file) => file && !reviewed.has(file))
  if (unseen.length)
    return refuse(
      `Earlier commits of this agent hold files that are not in its final work: ${unseen.slice(0, 8).join(", ")}${unseen.length > 8 ? `, and ${unseen.length - 8} more` : ""}. A pull request publishes every commit, so nothing was pushed. Merge the work instead, or have the agent make one commit of it.`,
    )
  return { commit }
}

function remoteUrl(value: string): string | undefined {
  const url = value.trim()
  if (!url) return
  if (url.startsWith("http://") || url.startsWith("https://")) return url.replace(/\.git$/, "")
  const ssh = url.match(/^git@github\.com:(.+)$/)
  if (!ssh) return
  return `https://github.com/${ssh[1].replace(/\.git$/, "")}`
}

type RecordFn = (label: string, result: RunResult) => void

// Shared by both push paths: make sure the folder is a git repo with the
// working tree committed. Returns an error string on failure, undefined when
// the tree is ready to push ("nothing to commit" still counts as ready).
async function prepareCommit(
  projectPath: string,
  commitMessage: string | undefined,
  record: RecordFn,
): Promise<string | undefined> {
  const insideRepo = await run("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: projectPath,
    timeoutMs: 10_000,
  })
  if (insideRepo.failed || !/true/.test(insideRepo.stdout)) {
    const init = await run("git", ["init"], { cwd: projectPath, timeoutMs: 15_000 })
    record("git init", init)
    if (init.failed) return "Couldn't initialize a git repository in this folder."
  }

  const add = await run("git", ["add", "-A"], { cwd: projectPath, timeoutMs: 60_000 })
  record("git add -A", add)

  const hasCommits = !(await run("git", ["rev-parse", "--verify", "HEAD"], { cwd: projectPath, timeoutMs: 10_000 }))
    .failed
  const staged = await run("git", ["diff", "--cached", "--quiet"], { cwd: projectPath, timeoutMs: 15_000 })
  const dirty = staged.failed // `--quiet` exits non-zero when there are staged changes
  if (!hasCommits || dirty) {
    // A commit message is checked when the commit is made, since nothing posts it later. The user typed it, so the
    // check only asks; Vector's own default needs no check.
    const typed = commitMessage?.trim()
    const checked = typed ? await checkPost({ cwd: projectPath, parts: [typed], typed: true }) : undefined
    if (typed && !checked) return "Nothing was committed."
    const message = checked?.[0] || (hasCommits ? "Update from Vector" : "Initial commit from Vector")
    const commit = await run("git", await buildCommitArgs(projectPath, message), {
      cwd: projectPath,
      timeoutMs: 30_000,
    })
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
  const record = (label: string, result: RunResult) => {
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
    const origin = await run("git", ["remote", "get-url", "origin"], {
      cwd: projectPath,
      timeoutMs: 10_000,
    })
    if (!origin.failed && origin.stdout.trim()) {
      const branchResult = await run("git", ["branch", "--show-current"], {
        cwd: projectPath,
        timeoutMs: 10_000,
      })
      const branch = branchResult.stdout.trim() || "main"
      const push = await run("git", ["push", "-u", "origin", branch], {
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
    const github = await detectGithub()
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
    const create = await run("gh", createArgs, { cwd: projectPath, timeoutMs: 120_000 })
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
      const origin = await run("git", ["remote", "get-url", "origin"], { cwd: projectPath, timeoutMs: 10_000 })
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
    const origin = await run("git", ["remote", "get-url", "origin"], { cwd: projectPath, timeoutMs: 10_000 })
    if (origin.failed || !origin.stdout.trim()) {
      const addRemote = await run("git", ["remote", "add", "origin", pushUrl], {
        cwd: projectPath,
        timeoutMs: 10_000,
      })
      record(`git remote add origin ${pushUrl}`, addRemote)
    }

    const branchResult = await run("git", ["branch", "--show-current"], { cwd: projectPath, timeoutMs: 10_000 })
    const branch = branchResult.stdout.trim() || "main"

    // 4. Push. The auth header lives only in this one argv — the log label
    //    below deliberately omits the `-c` flag so the token never lands in
    //    the returned log.
    const push = await run(
      "git",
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
