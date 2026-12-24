import { execFile } from "node:child_process"
import { agentEnvironment, outsideAgentPath, type AgentEnvironment } from "./external-agents"
import { execGit, outsideEnvironment } from "./git"

type Repository = { host: string; owner: string; name: string }

/**
 * Where a pull request for a branch pushed to origin goes, as the GitHub CLI decides it: the repository the owner chose
 * (`gh repo set-default`, or the CLI's own question), or else the one of the remote it takes first. `head` is the one
 * the branch is pushed to, and `hosts` are the servers the CLI is signed in to. Or why there is none (`refused`). Asks
 * no server, so a caller can find out before it pushes anything. Rejects only with GitGuard.Refused. An agent's `own`
 * pull request goes into the repository its branch is pushed to, whichever the CLI would choose.
 */
export async function pullRequestTarget(
  project: string,
  hosts: readonly string[],
  options: { readonly own?: boolean } = {},
) {
  const env = agentEnvironment()
  const git = (args: string[]) => execGit(args, { cwd: project, timeoutMs: 10_000 })
  // With each address as git uses it (url.*.insteadOf), and not as the settings spell it.
  const listed = (await git(["remote", "-v"])).stdout.split(/\r?\n/).flatMap((line) => {
    const [, name, url, use] = /^([^\t]+)\t(.+) \((fetch|push)\)/.exec(line) ?? []
    return name && url && use ? [{ name, url, use }] : []
  })
  const chosen = new Map(
    (await git(["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"])).stdout.split(/\r?\n/).flatMap((line) => {
      const [, name, value] = /^remote\.(.+)\.gh-resolved (\S+)$/.exec(line) ?? []
      return name && value ? [[name, value] as const] : []
    }),
  )
  // The CLI looks only on servers it is signed in to, or on the one the person's environment names.
  const known = env.GH_HOST ? [hostName(env.GH_HOST)] : hosts.map(hostName)
  const at = async (name: string, use: string) => {
    const url = listed.find((remote) => remote.name === name && remote.use === use)?.url
    const repository = url ? await repositoryAt(url, project, env) : undefined
    return repository && known.includes(repository.host) ? repository : undefined
  }
  const remotes = (
    await Promise.all(
      [...new Set(listed.map((remote) => remote.name))].map(async (name) => {
        const repository = (await at(name, "fetch")) ?? (await at(name, "push"))
        return repository ? [{ name, repository }] : []
      }),
    )
  )
    .flat()
    .toSorted((a, b) => ORDER.indexOf(b.name) - ORDER.indexOf(a.name))
  const marked = remotes.find((remote) => chosen.has(remote.name)) ?? remotes[0]
  const origin = (await at("origin", "push")) ?? remotes.find((remote) => remote.name === "origin")?.repository
  const base = options.own ? origin : marked && chosenRepository(marked.repository, chosen.get(marked.name))
  const head = origin ?? base
  if (!base || !head)
    return {
      refused: `Vector found no repository to open the pull request in, so nothing was pushed. None of this repository's remotes leads to ${known.join(" or ")}, where the GitHub CLI is signed in. Sign in to its server with gh auth login --hostname, then try again.`,
    }
  if (head.host !== base.host)
    return {
      refused: `The branch goes to ${head.host} and its pull request would go to ${base.host}, so nothing was pushed. Choose the repository with gh repo set-default, then try again.`,
    }
  return { refused: undefined, base, head }
}

// Last first: any other remote comes after these.
const ORDER = ["origin", "github", "upstream"]

// "base" chooses the remote itself, and anything else names another repository on its server.
function chosenRepository(remote: Repository, choice: string | undefined) {
  const [name, owner] = choice?.split("/").toReversed() ?? []
  return name && owner ? { host: remote.host, owner, name } : remote
}

async function repositoryAt(url: string, project: string, env: AgentEnvironment): Promise<Repository | undefined> {
  const address = addressOf(url)
  const [owner, name, ...rest] = (address?.path ?? "").replace(/^\/+|\/+$/g, "").split("/")
  if (!address?.host || !owner || !name || rest.length > 0) return
  const host = address.ssh ? await sshHost(address.host, project, env) : address.host
  return { host: hostName(host), owner, name: name.replace(/\.git$/, "") }
}

// Undefined for a folder on this computer.
function addressOf(url: string) {
  if (URL.canParse(url) && url.includes("://")) {
    const parsed = new URL(url)
    return { host: parsed.hostname, path: parsed.pathname, ssh: /^(?:git\+)?ssh:$/.test(parsed.protocol) }
  }
  const [, host, path] = /^(?:[^@/\s]+@)?([^@:/\s]+):(.+)$/.exec(url) ?? []
  return host && path ? { host, path, ssh: true } : undefined
}

// GitHub also answers ssh on the https port, under a name of its own.
const hostName = (host: string) =>
  host
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/^ssh\.github\.com$/, "github.com")

// The server that `host` stands for in the person's own ssh settings, which often have a name for each account.
async function sshHost(host: string, project: string, env: AgentEnvironment) {
  // An address may come from anywhere, and ssh reads a name that starts with "-" as an option.
  if (host.startsWith("-")) return host
  const file = await outsideAgentPath("ssh", project, env)
  if (!file) return host
  return new Promise<string>((resolve) => {
    execFile(
      file,
      ["-G", host],
      { env: outsideEnvironment(project, env), timeout: 10_000, windowsHide: true },
      (_error, stdout) => resolve(/^hostname (\S+)$/m.exec(stdout.replaceAll("\r", ""))?.[1] ?? host),
    )
  })
}
