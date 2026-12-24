import { execFile } from "node:child_process"
import { stat } from "node:fs/promises"
import { basename } from "node:path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"

import { createRepo, getGithubToken } from "./github-auth"
import { checkPost } from "./posting-check"
import { scanSecretContent, secretsIn } from "./secret-scanner"
import { agentEnvironment, outsideAgentPath, shimmedCommand, type AgentEnvironment } from "./external-agents"
import { pullRequestTarget } from "./github-target"
import { policyNow } from "./local-policy"
import {
  commitStaged,
  execGit,
  findStaged,
  gitEnvironment,
  held,
  outsideEnvironment,
  stageAll,
  type GitResult,
} from "./git"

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
  blocked?: string // why Vector Local kept the GitHub CLI from asking GitHub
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

// An agent's work. Its pull request publishes one commit of the reviewed files, never the commits the agent made: those
// can hold files, keys and other people's changes that no review showed.
export type AgentWork = {
  // The branch and commit the work began from.
  branch: string
  commit: string
  // The branch Vector made for this agent, which is the only one that is pushed.
  from: string
  // Checks that the work is still what was reviewed, and writes it as a git tree. Runs after every question.
  tree: () => Promise<string>
}

/** Remembers what Vector last pushed for an agent's branch. */
export const publishedRef = (branch: string) => `refs/vector/published/${branch}`
/** The commit of its base that the pull request includes since then. */
export const publishedBaseRef = (branch: string) => `refs/vector/published-base/${branch}`

export type GithubPullRequestResult = { ok: boolean; url?: string; error?: string; log: string }

// Runs the GitHub CLI, for the project at `project` where one is known. In a repository (`cwd`) it starts git by name
// there itself, so it gets git's own environment (gitEnvironment). Neither it, which holds the person's sign-in, nor its
// git is ever one an agent could have written. Rejects only with GitGuard.Refused.
async function runGh(
  args: string[],
  opts: { cwd?: string; project?: string; timeoutMs?: number; environment?: AgentEnvironment } = {},
) {
  policyNow()
  const own = opts.environment ?? agentEnvironment()
  const project = opts.cwd ?? opts.project
  const environment = opts.cwd === undefined ? outsideEnvironment(project, own) : gitEnvironment(opts.cwd, own)
  const executable = await outsideAgentPath("gh", project, own)
  if (!executable) return { stdout: "", stderr: "GitHub CLI was not found.", failed: true, code: null }
  // Loaded only while Vector Local or zero data retention is on, like git.ts connectRefusal.
  const blocked = Egress.recording() ? (await import("@vectordevai/core/git")).ghRefusal(args) : undefined
  if (blocked) return held(blocked)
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
  if (status.blocked)
    return { ghInstalled: true, authenticated: false, detail: status.blocked, blocked: status.blocked }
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
async function identityArgs(projectPath: string): Promise<string[]> {
  const email = await execGit(["config", "user.email"], { cwd: projectPath, timeoutMs: 10_000 })
  const hasEmail = !email.failed && email.stdout.trim().length > 0
  return hasEmail ? [] : ["-c", "user.name=Vector", "-c", "user.email=noreply@vectordev.ai"]
}

async function buildCommitArgs(projectPath: string, commit: string[]): Promise<string[]> {
  return [...(await identityArgs(projectPath)), ...commit]
}

async function viewRepoUrl(projectPath: string): Promise<string | undefined> {
  const view = await runGh(["repo", "view", "--json", "url", "-q", ".url"], {
    cwd: projectPath,
    timeoutMs: 20_000,
  })
  const url = view.stdout.trim()
  return !view.failed && url.startsWith("http") ? url : undefined
}

async function viewPullRequestUrl(projectPath: string, target: string[] = []): Promise<string | undefined> {
  const view = await runGh(["pr", "view", ...target, "--json", "url,state", "-q", 'select(.state == "OPEN") | .url'], {
    cwd: projectPath,
    timeoutMs: 20_000,
  })
  const url = view.stdout.trim()
  return !view.failed && url.startsWith("http") ? url : undefined
}

export async function createPullRequest(input: GithubPullRequestInput): Promise<GithubPullRequestResult> {
  const logs: string[] = []
  return publishBranch(input, logs).catch((error: unknown) => {
    // A git Vector may not start here says why.
    if (error instanceof GitGuard.Refused) return { ok: false, log: logs.join("\n"), error: error.message }
    throw error
  })
}

async function publishBranch(input: GithubPullRequestInput, logs: string[]): Promise<GithubPullRequestResult> {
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

  const github = await detectGithub(undefined, input.projectPath)
  if (github.blocked) return { ok: false, log: "", error: github.blocked }
  if (!github.ghInstalled || !github.authenticated) {
    return {
      ok: false,
      log: "",
      error: github.ghInstalled
        ? "Sign in with `gh auth login`, then try opening the pull request again."
        : "Install GitHub CLI and sign in with `gh auth login` before opening a pull request.",
    }
  }

  const hosts = github.hosts ?? []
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

  if (input.into)
    return publishAgentWork({ cwd: input.projectPath, into: input.into, title, body, hosts, record, logs })

  const branchResult = await execGit(["branch", "--show-current"], { cwd: input.projectPath, timeoutMs: 10_000 })
  const branch = branchResult.stdout.trim()
  record("git branch --show-current", branchResult)
  if (branchResult.failed || !branch) {
    return { ok: false, log: logs.join("\n"), error: "Vector could not determine the isolated workspace branch." }
  }

  // Before anything is committed or pushed, so that nothing is left halfway.
  const before = await findBase(input.projectPath, hosts)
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

  return openPullRequest(input.projectPath, { title, body, hosts, record, logs }, { branch, found: before })
}

type Opening = { title: string; body: string; hosts: readonly string[]; record: RecordFn; logs: string[] }

/** `found` is what findBase said before the push, and `into` where an agent's work goes. */
async function openPullRequest(
  cwd: string,
  input: Opening,
  pushed: {
    branch: string
    found: Awaited<ReturnType<typeof findBase>>
    into?: { base: string; target: string[] }
  },
) {
  const log = () => input.logs.join("\n")
  const view = pushed.into ? [pushed.branch, ...pushed.into.target] : []
  const existing = await viewPullRequestUrl(cwd, view)
  if (existing) return { ok: true, url: existing, log: log() }
  const title = input.title || "Vector agent workspace"
  // Vector Local may have been turned on since.
  const base = pushed.found ?? (await findBase(cwd, input.hosts, pushed.into?.base))
  if (base?.failed !== undefined) return { ok: false, log: log(), error: base.failed }
  const created = base
    ? await base.request({ branch: pushed.branch, title, body: input.body })
    : await runGh(
        [
          ...["pr", "create", "--title", title, "--body", input.body],
          ...(pushed.into ? ["--base", pushed.into.base, "--head", pushed.branch, ...pushed.into.target] : []),
        ],
        { cwd, timeoutMs: 120_000 },
      )
  input.record(`gh pr create --title "${input.title}"`, created)
  const url = `${created.stdout}\n${created.stderr}`.match(/https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+/)?.[0]
  if (!created.failed) return { ok: true, url: url ?? (await viewPullRequestUrl(cwd, view)), log: log() }
  return {
    ok: false,
    log: log(),
    error: lastLines(`${created.stdout}\n${created.stderr}`, 4) || "GitHub could not create the pull request.",
  }
}

async function publishAgentWork(input: Opening & { cwd: string; into: AgentWork }): Promise<GithubPullRequestResult> {
  const stop = (error: string) => ({ ok: false, log: input.logs.join("\n"), error })
  const git = async (args: string[], options: { input?: string; quiet?: boolean; timeoutMs?: number } = {}) => {
    const result = await workGit(input.cwd, args, options)
    if (!options.quiet) input.record(`git ${args.join(" ")}`, result)
    return result
  }
  const unread =
    "Vector could not compare this work with GitHub, so nothing was pushed. Check your connection, then try again."
  const [fetched, pushed, configured, remotes, listed] = await Promise.all([
    git(["remote", "get-url", "origin"]),
    git(["remote", "get-url", "--push", "--all", "origin"]),
    git(["config", "--get", "remote.origin.url"]),
    git(["remote"]),
    git(["ls-remote", "--heads", "origin"], { quiet: true }),
  ])
  if (pushed.failed || repositoryOf(pushed.stdout) !== repositoryOf(fetched.stdout))
    return stop(
      "This repository pushes to another address than it reads from, so Vector cannot tell what a pull request would publish there. Nothing was pushed.",
    )
  // With several remotes gh would choose one itself, so it is told which one the work was pushed to.
  const repository = [fetched, configured]
    .map((result) => repositoryOf(result.stdout))
    .find((name) => /^[\w-]+(?:\.[\w-]+)+\/[^/\s]+\/[^/\s]+$/.test(name))
  if (!repository && remotes.stdout.trim().split("\n").length > 1)
    return stop(
      'This repository has several remotes, and Vector cannot read which GitHub repository "origin" is. Nothing was pushed. Give origin its full address, then try again.',
    )
  if (listed.failed) return stop(listed.blocked ?? unread)
  const heads = new Map(
    listed.stdout.split("\n").flatMap((line) => {
      const [commit, ref] = line.trim().split("\trefs/heads/")
      return commit && ref ? [[ref, commit] as const] : []
    }),
  )
  const base = heads.has(input.into.branch) ? input.into.branch : await publishedAs(input.cwd, input.into.branch)
  if (!base || !heads.has(base))
    return stop(
      `The branch ${input.into.branch} is not on GitHub, so this pull request has nothing to go into. Push ${input.into.branch} first, then open the pull request again.`,
    )
  if ((await git(["fetch", "--no-tags", "origin", `refs/heads/${base}`])).failed) return stop(unread)
  const target = (await git(["rev-parse", "FETCH_HEAD"])).stdout.trim()
  // The review shows the work against this commit, so what only the person has before it would go out unseen.
  const before = await git(["log", "--no-show-signature", "--format=%h %s", input.into.commit, "--not", target], {
    quiet: true,
  })
  if (!target || before.failed) return stop(unread)
  const commits = before.stdout.split("\n").filter(Boolean)
  if (commits.length) return stop(unpublished(commits, base, input.into.branch))

  // Before anything is pushed, so that nothing is left halfway.
  const found = await findBase(input.cwd, input.hosts, base)
  if (found?.failed !== undefined) return stop(found.failed)

  const existing = heads.get(input.into.from)
  const mine = (await git(["rev-parse", "--verify", "--quiet", publishedRef(input.into.from)])).stdout.trim()
  const known = !existing || existing === mine || !(await git(["merge-base", "--is-ancestor", existing, "HEAD"])).failed
  if (!known)
    return stop(
      `Someone else changed ${input.into.from} on GitHub since Vector pushed it, and pushing now would undo that. Nothing was pushed. Have the agent pull that branch first.`,
    )

  const included = (await git(["rev-parse", "--verify", "--quiet", publishedBaseRef(input.into.from)])).stdout.trim()
  const has = async (commit: string, inside: string) =>
    !(await git(["merge-base", "--is-ancestor", commit, inside])).failed
  // Not when the base was rewritten on GitHub since: then that work is no longer in it.
  if (existing && included && (await has(included, target)) && !(await has(included, "HEAD")))
    return stop(
      `This pull request already includes newer work from ${base} than the agent's folder does now, and pushing would undo that work. Nothing was pushed. Have the agent merge ${base} first.`,
    )

  const tree = await input.into.tree()
  // The newest commit of the branch on GitHub that the work already includes.
  const shared = (await git(["merge-base", target, "HEAD"])).stdout.trim() || input.into.commit
  // The review shows the work against where the agent began, not what it undoes of what others did since. The person
  // hears of it once: opening it again for the same work is the answer.
  if (shared !== input.into.commit && (await has(input.into.commit, shared))) {
    const undone = await undoneWork(input.cwd, { start: input.into.commit, shared, tree, published: mine, included })
    if (!undone) return stop(unread)
    const answered = askedAboutOthers.get(input.into.from)
    askedAboutOthers.set(input.into.from, new Set(undone.map((item) => item.key)))
    if (undone.some((item) => !answered?.has(item.key))) {
      return stop(
        `This work changes or leaves out newer work that others put into ${base} on GitHub, and the review does not show that: ${undone
          .slice(0, 8)
          .map((item) => item.file)
          .join(
            ", ",
          )}${undone.length > 8 ? `, and ${undone.length - 8} more` : ""}. Nothing was pushed. Have the agent look at those files again, or open the pull request once more to publish the work as it is.`,
      )
    }
  }
  const outdated = existing ? (await git(["merge-base", "--is-ancestor", shared, existing])).failed : false
  const parents = existing ? [existing, ...(outdated ? [shared] : [])] : [shared]
  const secret = await newSecrets(input.cwd, { parent: parents[0]!, tree, target, heads })
  if (secret) return stop(secret)

  const unchanged = existing && !outdated && (await git(["rev-parse", `${existing}^{tree}`])).stdout.trim() === tree
  if (!unchanged) {
    const signed = (await git(["config", "--type=bool", "--get", "commit.gpgsign"])).stdout.trim() === "true"
    const made = await git([
      ...(await identityArgs(input.cwd)),
      ...["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), ...(signed ? ["-S"] : [])],
      ...["-m", input.title || "Update from Vector"],
    ])
    const commit = made.stdout.trim()
    if (made.failed || !commit) return stop(lastLines(made.stderr, 4) || "Git could not commit the workspace changes.")
    // Both sides are named in full, so that no push setting of the person's sends it elsewhere or takes tags along.
    const push = await git(["push", "--no-follow-tags", "origin", `${commit}:refs/heads/${input.into.from}`], {
      timeoutMs: 120_000,
    })
    if (push.failed)
      return stop(lastLines(`${push.stdout}\n${push.stderr}`, 4) || "GitHub rejected the workspace branch push.")
    await git(["update-ref", publishedRef(input.into.from), commit])
    await git(["update-ref", publishedBaseRef(input.into.from), shared])
  }
  return openPullRequest(input.cwd, input, {
    branch: input.into.from,
    found,
    into: { base, target: repository ? ["--repo", repository] : [] },
  })
}

// Reads and writes an agent's work, whose diffs and files can be large.
function workGit(cwd: string, args: string[], options: { input?: string; timeoutMs?: number } = {}) {
  return execGit(args, {
    cwd,
    timeoutMs: options.timeoutMs ?? 60_000,
    maxBuffer: 96 * 1024 * 1024,
    input: options.input,
  })
}

// By branch, the files a person was asked about, each as it was then.
const askedAboutOthers = new Map<string, Set<string>>()

// The files in which `tree` lacks lines that others added between `start` and `shared`, or still has lines they took
// out. What the agent published itself, and the target took over, is the agent's to change.
async function undoneWork(
  cwd: string,
  input: { start: string; shared: string; tree: string; published: string; included: string },
) {
  type Version = { mode: string; blob: string }
  const git = (args: string[]) => workGit(cwd, args)
  // Every version is told from its difference with `shared`.
  const versions = async (commit: string) => {
    const changed = await git(["diff", "--raw", "--no-abbrev", "--no-renames", "-z", input.shared, commit])
    if (changed.failed) return undefined
    return new Map(
      [...changed.stdout.matchAll(/:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*\0([^\0]+)\0/g)].map(
        (match) =>
          [
            match[5]!,
            { now: { mode: match[1]!, blob: match[3]! }, then: { mode: match[2]!, blob: match[4]! } },
          ] as const,
      ),
    )
  }
  const own = Boolean(input.published && input.included)
  const [start, tree, published, included] = await Promise.all([
    versions(input.start),
    versions(input.tree),
    own ? versions(input.published) : new Map<string, { now: Version; then: Version }>(),
    own ? versions(input.included) : new Map<string, { now: Version; then: Version }>(),
  ])
  if (!start || !tree || !published || !included) return undefined

  // The kind of a file counts as a line of it, and one that is not text is a single line.
  const lines = async (version: Version) => {
    if (version.mode === "000000") return new Set<string>()
    const content = version.mode === "160000" ? undefined : await git(["cat-file", "blob", version.blob])
    const text = content && !content.failed && !/[\0\ufffd]/.test(content.stdout) ? content.stdout : undefined
    return new Set([`mode ${version.mode}`, ...(text?.split("\n").filter((line) => line.trim()) ?? [version.blob])])
  }
  const undone: { file: string; key: string }[] = []
  for (const [file, { now, then }] of tree) {
    const began = start.get(file)
    if (!began) continue
    const [here, work, before, sent, taken] = await Promise.all(
      [now, then, began.then, published.get(file)?.then ?? now, included.get(file)?.then ?? now].map(lines),
    )
    const added = [...here!].filter((line) => !before!.has(line) && !work!.has(line))
    const removed = [...before!].filter((line) => !here!.has(line) && work!.has(line))
    if (
      added.some((line) => !own || !sent!.has(line) || taken!.has(line)) ||
      removed.some((line) => !own || sent!.has(line) || !taken!.has(line))
    )
      undone.push({ file, key: [file, now.mode, now.blob, then.mode, then.blob].join(" ") })
  }
  return undone
}

function unpublished(commits: string[], base: string, branch: string) {
  const named = commits.map((line) => (scanSecretContent(line, "").length ? line.slice(0, line.indexOf(" ")) : line))
  const more = named.length > 8 ? `, and ${named.length - 8} more` : ""
  return `This pull request would also publish ${named.length === 1 ? "a commit that is" : `${named.length} commits that are`} not in ${base} on GitHub, from before this agent began: ${named.slice(0, 8).join("; ")}${more}. Nothing was pushed. Push ${branch} yourself if everyone may see that, then open the pull request again.`
}

// A key the work adds, also one copied from a file of the person's that git ignores. One that is on GitHub already,
// such as an example, is not published by this. All private keys begin alike, so no other excuses one.
async function newSecrets(
  cwd: string,
  input: { parent: string; tree: string; target: string; heads: Map<string, string> },
) {
  const git = (args: string[], input?: string) => workGit(cwd, args, { input })
  const diff = await git([
    ...["diff", "--text", "--unified=0", "--no-ext-diff", "--no-textconv", "--no-color"],
    ...[input.parent, input.tree],
  ])
  if (diff.failed) return "Vector could not check this work for keys, so nothing was pushed. Merge the work instead."
  const found = secretsIn(
    diff.stdout
      .split("\n")
      .filter((line) => line.startsWith("+"))
      .join("\n"),
  )
  if (!found.length) return undefined
  // Only what GitHub has right now: this copy of the repository also remembers branches that were taken back.
  const tracked = await git(["for-each-ref", "--format=%(objectname) %(refname:lstrip=3)", "refs/remotes/origin"])
  const current = tracked.stdout.split("\n").flatMap((line) => {
    const [commit, name] = line.split(" ")
    return commit && name && input.heads.get(name) === commit ? [commit] : []
  })
  const trees = [...new Set([input.target, ...current])].slice(0, 50)
  const missing = await Promise.all(
    found.map((secret) => git(["grep", "-q", "--text", "-F", "-f", "-", ...trees], `${secret.text}\n`)),
  )
  const kinds = [
    ...new Set(
      found
        .filter((secret, index) => secret.kind === "private key" || missing[index]?.failed)
        .map((secret) => secret.kind),
    ),
  ]
  if (!kinds.length) return undefined
  return `This work holds what looks like a credential (${kinds.join(", ")}), and a pull request would publish it. Nothing was pushed. Take it out, then try again.`
}

// The same repository written in two ways, such as over https and over ssh, is the same.
function repositoryOf(value: string) {
  const name = value
    .trim()
    .replace(/^(?:https?|ssh|git):\/\/(?:[^/@]+@)?([^/:]+)(?::\d+)?\//, "$1/")
    .replace(/^[^/@:]+@([^/:]+):\/?/, "$1/")
    .replace(/\/$/, "")
    .replace(/\.git$/, "")
  if (/^[/\\.]|^[a-z]:/i.test(name)) return name
  const host = name.split("/")[0] ?? ""
  return `${host.toLowerCase().replace(/^ssh\.github\.com$/, "github.com")}${name.slice(host.length)}`
}

// A branch can have a longer name on GitHub, such as "person/feature" for "feature".
async function publishedAs(cwd: string, branch: string) {
  const setting = (name: string) =>
    workGit(cwd, ["config", "--get", `branch.${branch}.${name}`]).then((result) => result.stdout.trim())
  const name = (await setting("merge")).replace(/^refs\/heads\//, "")
  return name.endsWith(`/${branch}`) && (await setting("remote")) === "origin" ? name : undefined
}

/**
 * Opens a pull request with no repository around, for a branch pushed to origin. `gh pr create` asks for the status of
 * the one it runs in, which looks inside the repositories in it (core git-guard.ts): older releases (2.45, 2.60)
 * whatever branch they are told, and the oldest (2.14) refuse to run in none. So with Vector Local on gh only asks
 * GitHub, for the same pull request. This finds out in which repository and onto which branch, or why it cannot
 * (`failed`), and leaves everything as it is. Undefined with Vector Local off, where `gh pr create` does all of it.
 * An agent's work goes `into` that branch of the repository it is pushed to.
 */
async function findBase(project: string, hosts: readonly string[], into?: string) {
  if (!Egress.policy().enabled) return
  const target = await pullRequestTarget(project, hosts, { own: into !== undefined })
  if (target.refused !== undefined) return { failed: target.refused }
  const { base, head } = target
  const api = (args: string[]) => runGh(["api", "--hostname", base.host, ...args], { project, timeoutMs: 60_000 })
  const read =
    into === undefined ? await api([`repos/${base.owner}/${base.name}`, "--jq", ".default_branch"]) : undefined
  const branch = into ?? read?.stdout.trim()
  if (read?.failed || !branch)
    return {
      failed:
        `Vector could not read ${base.owner}/${base.name} on ${base.host}, where the pull request goes. ${lastLines(`${read?.stdout}\n${read?.stderr}`, 4)}`.trim(),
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
        base: branch,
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

  // A commit made now would belong to no branch, and the push would take another branch's commits, or put it on main.
  const branch = await execGit(["branch", "--show-current"], { cwd: projectPath, timeoutMs: 10_000 })
  if (!branch.failed && !branch.stdout.trim())
    return "Your repository is on no branch right now, so nothing was committed or pushed. Switch to a branch, then try again."

  const add = await stageAll({ cwd: projectPath, timeoutMs: 60_000 })
  record("git add -A", add)
  if (add.failed) return lastLines(add.stderr, 4) || "Git could not stage your changes."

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
        // The repository's own checks run before the commit.
        timeoutMs: 120_000,
      },
    )
    record(`git commit -m "${message}"`, commit)
    // A push would then take only the earlier commits along, and say that everything is there.
    if (commit.failed && !/nothing to commit/i.test(`${commit.stdout}${commit.stderr}`))
      return lastLines(commit.stderr, 4) || "Git could not commit your changes."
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

      if (push.blocked) return { ok: false, log: logs.join("\n"), error: push.blocked }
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
    if (github.blocked) return { ok: false, log: logs.join("\n"), error: github.blocked }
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

    if (push.blocked) return { ok: false, log: logs.join("\n"), error: push.blocked }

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
