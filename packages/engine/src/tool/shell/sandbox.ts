export * as Sandbox from "./sandbox"

import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { Context } from "effect"
import { AGENT_MARKER } from "@vectordevai/core/child-environment"
import { ConfigManaged } from "@vectordevai/core/config/managed"
import { Flag } from "@vectordevai/core/flag/flag"
import { legacyName } from "@vectordevai/core/flag/legacy"
import { GitConfig } from "@vectordevai/core/git-config"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GithubAgents } from "@vectordevai/core/github-agents"
import { Global } from "@vectordevai/core/global"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { Shell } from "@vectordevai/core/shell"
import { SharedFolders } from "@vectordevai/core/util/shared-folders"
import { which } from "@vectordevai/core/util/which"
import { WorkTree } from "@vectordevai/core/util/work-tree"
import { lazy } from "@/util/lazy"
import { UnattendedSeccomp } from "./unattended-seccomp"

export type Mechanism = "seatbelt" | "bubblewrap" | "none"

export type Availability = {
  supported: boolean
  mechanism: Mechanism
  reason?: string
}

export type Wrapped = {
  command: string
  args: string[]
  shell: string | false
  env: NodeJS.ProcessEnv
  sandboxed: boolean
  mechanism: Mechanism
  reason?: string
  /** Compiled policy supplied on the unattended bubblewrap's standard input. */
  seccomp?: Uint8Array
}

const SEATBELT = "/usr/bin/sandbox-exec"

export function sandboxEnabled(value = process.env.VECTOR_SHELL_SANDBOX) {
  if (value === undefined) return false
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase())
}

// Home-relative paths worth more than the convenience of reading them. An agent
// that cannot read a key cannot leak one, and nothing in a normal build needs
// these. Anything listed here still resolves for the user's own tools, which run
// outside the sandbox.
const SECRETS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".config/gh",
  ".config/gcloud",
  ".config/google-chrome",
  ".config/chromium",
  ".kube",
  ".docker/config.json",
  ".netrc",
  ".npmrc",
  ".password-store",
  ".pypirc",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".gem/credentials",
  ".gradle/gradle.properties",
  ".m2/settings.xml",
  ".mozilla",
  "Library/Keychains",
  "Library/Cookies",
  "Library/Safari",
  "Library/Messages",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/Chromium",
  "Library/Application Support/Firefox",
  "Library/Application Support/BraveSoftware",
  "Library/Application Support/Microsoft Edge",
  "Library/Application Support/Arc",
  // The Vercel and Supabase command-line logins. With them an agent could
  // deploy, promote or change a database outside vector_cloud, whose prompts
  // auto-accept never answers. Vector's own publish runs in the desktop with
  // its own token, outside this sandbox.
  "Library/Application Support/com.vercel.cli",
  ".local/share/com.vercel.cli",
  ".vercel",
  ".supabase",
]

// Vector's own credential stores inside a data directory. A CLI user without the
// desktop vault key keeps these as plaintext, so they are worth as much as ~/.ssh.
const CREDENTIAL_FILES = [
  "auth.json",
  "mcp-auth.json",
  "cli-auth.json",
  "plugin-oauth-approvals.json",
  path.join("vault", "vault.json"),
]

// The desktop app keeps its vault key beside its user data. Electron puts
// that under Application Support on macOS and $XDG_CONFIG_HOME (default ~/.config) on
// Linux, named by app ID.
const DESKTOP_ROOTS = ["Library/Application Support", ".config"]
const DESKTOP_APP_IDS = ["ai.vector.app", "ai.vector.app.beta", "ai.vector.app.dev"]
const DESKTOP_SECRETS = ["secure-runtime"]

/**
 * Whether this computer has a sandbox to run a command in. `writable` holds the folders the command at hand may write
 * (writableFolders), where no bubblewrap is taken, so the answer is about the bubblewrap wrap would use for it.
 */
export function sandboxAvailability(
  platform: NodeJS.Platform = process.platform,
  trusted = rootOnly,
  writable: readonly string[] = [],
): Availability {
  if (platform === "darwin") {
    if (fs.existsSync(SEATBELT)) return { supported: true, mechanism: "seatbelt" }
    return { supported: false, mechanism: "none", reason: `${SEATBELT} is missing, so seatbelt cannot be applied` }
  }

  if (platform === "linux") {
    if (bubblewrap(writable, trusted)) return { supported: true, mechanism: "bubblewrap" }
    return {
      supported: false,
      mechanism: "none",
      reason: namedOnPath().length
        ? "the bubblewrap (bwrap) on PATH is one a command could have replaced (not root's own, or in a package cache, a temporary folder or a folder the command may write), so no sandbox can be applied"
        : "bubblewrap (bwrap) is not on PATH, so no sandbox can be applied",
    }
  }

  if (platform === "win32") {
    return {
      supported: false,
      mechanism: "none",
      reason: "Windows ships no equivalent to seatbelt or bubblewrap, so commands run unsandboxed",
    }
  }

  return { supported: false, mechanism: "none", reason: `no sandbox mechanism is implemented for ${platform}` }
}

/**
 * Renders a seatbelt (SBPL) profile. Pure: every path it needs is passed in, so
 * tests can assert the exact policy text without spawning anything.
 *
 * Rule order is load-bearing. SBPL is last-match-wins, so the broad
 * `(allow file-read*)` has to come before the secret denials or the denials are
 * silently overridden.
 */
export function seatbeltProfile(input: {
  writable: readonly string[]
  denyRead: readonly string[]
  denyWrite?: readonly string[]
  /** Writable folders inside a denyWrite folder, which stay writable. */
  rewritable?: readonly string[]
  /** What stays read-only in every writable folder, the rewritable ones too, made or not. */
  sealed?: readonly string[]
  /** Folders whose contents may change but that may not be moved or removed, so nothing takes their place. */
  pinned?: readonly string[]
  allowNetwork: boolean
}) {
  const writable = Array.from(new Set(input.writable)).filter(Boolean)
  const denyRead = Array.from(new Set(input.denyRead)).filter(Boolean)
  const denyWrite = Array.from(new Set([...denyRead, ...(input.denyWrite ?? [])])).filter(Boolean)
  const rewritable = Array.from(new Set(input.rewritable ?? [])).filter(Boolean)
  const sealed = Array.from(new Set(input.sealed ?? [])).filter(Boolean)
  const pinned = Array.from(new Set(input.pinned ?? [])).filter(Boolean)

  return [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow sysctl-read)",
    "(allow mach-lookup)",
    "(allow ipc-posix-shm)",
    // Only processes inside this same sandbox: a build may manage its own
    // children, but it has no business signalling the editor that spawned it.
    "(allow signal (target same-sandbox))",
    "(allow file-read*)",
    // An empty filter list is a profile the kernel rejects, so a caller with no
    // writable roots gets a read-only sandbox rather than a broken one.
    ...(writable.length > 0
      ? ["(allow file-write*", ...writable.map((file) => `  (subpath ${literal(file)})`), ")"]
      : []),
    // Terminals, /dev/null and process substitution via /dev/fd. Without these a
    // plain `cmd > /dev/null` fails under (deny default).
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/full")',
    '  (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/tty")',
    '  (literal "/dev/stdin") (literal "/dev/stdout") (literal "/dev/stderr")',
    '  (literal "/dev/ptmx") (subpath "/dev/fd") (regex #"^/dev/tty[a-z0-9]*$"))',
    '(allow file-ioctl (literal "/dev/null") (literal "/dev/dtracehelper") (literal "/dev/ptmx")',
    '  (regex #"^/dev/tty[a-z0-9]*$"))',
    "(allow pseudo-tty)",
    // A secret can sit inside a writable cache root (~/.gem/credentials lives in
    // the writable ~/.gem), and the earlier (allow file-write*) would otherwise
    // let an agent clobber a credential it is not allowed to read. Denying the
    // write here overrides that grant without revoking the parent cache.
    ...(denyWrite.length > 0
      ? ["(deny file-write*", ...denyWrite.map((file) => `  (subpath ${literal(file)})`), ")"]
      : []),
    // A working folder inside a folder no command may write, such as an MCP server's empty folder inside Vector's
    // state folder, is still written.
    ...(rewritable.length > 0
      ? ["(allow file-write*", ...rewritable.map((file) => `  (subpath ${literal(file)})`), ")"]
      : []),
    ...(sealed.length > 0 ? ["(deny file-write*", ...sealed.map((file) => `  (subpath ${literal(file)})`), ")"] : []),
    ...(pinned.length > 0
      ? ["(deny file-write-unlink", ...pinned.map((file) => `  (literal ${literal(file)})`), ")"]
      : []),
    ...(denyRead.length > 0
      ? ["(deny file-read*", ...denyRead.map((file) => `  (subpath ${literal(file)})`), ")"]
      : []),
    // Registries and package downloads are the common case, so network stays on
    // unless the caller turns it off. Unix sockets survive either way because
    // local toolchains (compiler daemons) talk over them.
    ...(input.allowNetwork ? ["(allow network*)"] : OFFLINE_NETWORK),
    "",
  ].join("\n")
}

// The network rules with no network: this computer's own servers stay reachable (a database, a dev server) and a
// command may serve on loopback itself, while nothing reaches another host. Outbound is allowed by the remote address
// alone: `(local ip "localhost:*")` under network* also let connections to other hosts out (macOS 27), so binding and
// accepting are the only rules the local address decides. Name lookups go through mDNSResponder, which would send the
// name to the network's resolver, so its socket is refused; names in /etc/hosts, localhost among them, still resolve.
const OFFLINE_NETWORK = [
  "(deny network*)",
  "(allow network* (local unix) (remote unix))",
  '(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
  '(allow network-outbound (remote ip "localhost:*"))',
  '(allow network-bind network-inbound (local ip "localhost:*"))',
]

// What a command keeps of root's capabilities when Vector runs as root (a devcontainer, Docker) outside workspace mode:
// overriding file ownership and permissions, as root does on a checkout another user owns, changing its own user, and
// signalling and serving as root does. Never CAP_SYS_ADMIN, which unmounts the read-only binds, CAP_DAC_READ_SEARCH,
// whose open_by_handle_at reaches a file under one through a writable mount of the same file system, or CAP_MKNOD,
// which makes a device node for the disk itself.
const ROOT_CAPABILITIES = [
  "--cap-drop",
  "ALL",
  ...[
    "CAP_CHOWN",
    "CAP_DAC_OVERRIDE",
    "CAP_FOWNER",
    "CAP_FSETID",
    "CAP_KILL",
    "CAP_SETGID",
    "CAP_SETUID",
    "CAP_NET_BIND_SERVICE",
  ].flatMap((capability) => ["--cap-add", capability]),
]

// Where systemd-resolved listens on Linux. A sandbox without network hides it, so a name lookup cannot go through the
// host's resolver, whose own connections are outside the sandbox.
const RESOLVER = "/run/systemd/resolve"

// The variables that point programs at a proxy. A command with no network gets none, so a proxy that runs on this
// computer does not carry its requests out.
const PROXY_VARIABLES = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "FTP_PROXY"]

// Windows ships no sandbox Vector can run a command in, so with Web access None a command there is refused, as on
// Linux without bubblewrap.
const WINDOWS_REASON = "Windows has no such sandbox"
const WRITES = "they can write only in this repository, the working folder, temporary folders and package caches"
// What else Vector Local's sandbox takes from a command that ran without it before (SECRETS, and on Linux bubblewrap's
// own process namespace), so neither the agent nor the person is left guessing why such a command fails.
const LOCAL_LIMITS = `Vector Local is on, so the commands the agent runs go through Vector's sandbox: ${WRITES}, and never in Vector's own config, state, cache or company policy, or in the folders on PATH inside package caches, such as ~/.cargo/bin. They cannot read SSH or GPG keys or the logins of tools such as gh, npm, Docker and cloud command-line tools, so a command that needs one, such as git push over SSH or gh pr create, fails.`
export const LOCAL_NOTICE: Record<"seatbelt" | "bubblewrap", string> = {
  seatbelt: LOCAL_LIMITS,
  bubblewrap: `${LOCAL_LIMITS} A program a command leaves running in the background stops when that command ends.`,
}
export const OFFLINE_NOTICE: Record<"seatbelt" | "bubblewrap", string> = {
  seatbelt: `Vector Local's Web access is None, so the commands the agent runs go through Vector's sandbox: they can reach servers on this computer only, and ${WRITES}.`,
  bubblewrap: `Vector Local's Web access is None, so the commands the agent runs go through Vector's sandbox: they reach no network, not even servers on this computer, and ${WRITES}.`,
}

/**
 * How a command runs in a sandbox Vector requires for it (Web access None's, an unattended session's, or Vector Local's
 * own): in the sandbox, or not at all.
 */
export type Offline =
  | { readonly type: "sandboxed"; readonly wrapped: Wrapped; readonly notice: string }
  // `reason` is the sandbox's own why, without the shell tool's wording around it.
  | { readonly type: "refused"; readonly message: string; readonly reason?: string }

/**
 * A command under Vector Local's Web access None (section 4.3.5): on macOS and Linux it runs in the sandbox with no
 * network but this computer's, whatever VECTOR_SHELL_SANDBOX says, and a command the sandbox cannot wrap (bwrap is
 * missing, the profile could not be built) is refused rather than run unwrapped. Windows has no sandbox, so there every
 * command is refused.
 */
export function offline(input: Omit<CommandInput, "allowNetwork">): Offline {
  return offlineCommand(input)
}

function offlineCommand(input: Omit<CommandInput, "allowNetwork">, hostHome?: string): Offline {
  const platform = input.platform ?? process.platform
  const missing = offlineUnavailable(platform, writableFolders(input))
  if (missing !== undefined) return { type: "refused", message: refusal(platform, missing), reason: missing }
  const env = Object.fromEntries(
    Object.entries(input.env).filter(([key]) => !PROXY_VARIABLES.includes(key.toUpperCase())),
  )
  const wrapped = wrap({ ...input, env, allowNetwork: false }, hostHome)
  if (!wrapped.sandboxed || wrapped.mechanism === "none")
    return { type: "refused", message: refusal(platform, wrapped.reason), reason: wrapped.reason }
  return { type: "sandboxed", wrapped, notice: OFFLINE_NOTICE[wrapped.mechanism] }
}

/**
 * A program the agent starts that is not a shell command, such as a stdio MCP server or a language server, under Web
 * access None: it runs in the same sandbox as shell commands, with its own arguments passed through untouched, or it
 * is refused where there is none. `program` names it in the refusal ("the MCP server \"notes\"").
 */
export function offlineProgram(
  input: Omit<CommandInput, "allowNetwork" | "shell" | "command"> & {
    readonly program: string
    readonly command: string
    readonly args: readonly string[]
  },
): Offline {
  // The shell only hands its arguments on: `exec "$0" "$@"` runs the program with no word of them read as shell.
  const offline = offlineCommand({ ...input, shell: "/bin/sh", command: 'exec "$0" "$@"' })
  if (offline.type === "refused")
    return { ...offline, message: refusal(input.platform ?? process.platform, offline.reason, input.program) }
  // A new session leaves the program no controlling terminal to type into; the shell tool starts bwrap detached instead.
  const session = offline.wrapped.mechanism === "bubblewrap" ? ["--new-session"] : []
  return {
    ...offline,
    wrapped: { ...offline.wrapped, args: [...session, ...offline.wrapped.args, input.command, ...input.args] },
  }
}

/**
 * Why a command, or the program `program` names, cannot run with Web access None on this platform, before anything
 * about it is asked: no sandbox is there to run it in. Undefined where one is.
 */
export function offlineRefusal(platform: NodeJS.Platform = process.platform, program?: string) {
  const missing = offlineUnavailable(platform)
  return missing === undefined ? undefined : refusal(platform, missing, program)
}

/**
 * Whether every shell command runs in the sandbox because Vector Local is on and this computer has one: then a command
 * cannot write what decides Vector Local (localProtected), whatever Web access is. Where there is none, commands run
 * as before, and so they do where bubblewrap is installed but cannot start a sandbox (an AppArmor rule against
 * unprivileged user namespaces, or a container without them), where it would fail every command.
 */
export function localSandbox(
  platform: NodeJS.Platform = process.platform,
  trusted = rootOnly,
  writable: readonly string[] = [],
) {
  return Egress.policy().enabled && sandboxStarts(platform, trusted, writable)
}

/**
 * Whether this computer has a sandbox that starts: seatbelt on macOS, or a bubblewrap on Linux that can start one. The
 * probe runs the bubblewrap outside any sandbox, so it is the one wrap would use for the command whose folders
 * `writable` holds (writableFolders), never one in those folders, where an earlier command could have put it.
 */
export function sandboxStarts(
  platform: NodeJS.Platform = process.platform,
  trusted = rootOnly,
  writable: readonly string[] = [],
) {
  const availability = sandboxAvailability(platform, trusted, writable)
  if (availability.mechanism !== "bubblewrap") return availability.supported
  const binary = bubblewrap(writable, trusted)
  return binary !== null && bubblewrapStarts(binary)
}

/**
 * The folders a command run in `cwd` for the workspace at `workspaceRoot` may write beyond the temporary folder and the
 * package caches, by real path: the workspace, the working folder and a linked worktree's own Git folder. Whatever
 * resolves or probes bubblewrap for that command passes them, so no bubblewrap a command could have put there runs.
 */
export function writableFolders(input: { readonly cwd: string; readonly workspaceRoot: string }) {
  // Windows has no sandbox to ask for, and would sign in to another computer to look for a folder there.
  if (process.platform === "win32") return []
  const folders = [canonical(input.workspaceRoot), canonical(input.cwd), ...linkedGitFolder(input.workspaceRoot)]
  return Array.from(new Set(folders)).filter((folder) => folder !== "/")
}

// A `.git` file Vector cannot read, which a command can leave behind, names no Git folder here: wrap refuses that
// command itself.
function linkedGitFolder(workspaceRoot: string) {
  try {
    return linkedWorktreeMetadata(workspaceRoot).writable
  } catch {
    return []
  }
}

/**
 * How the shell tool tells root's own bwrap on PATH (rootOnly) when it decides Vector Local's sandbox (localSandbox,
 * local). The engine never provides another, and no setting, variable or file reaches it: only a test does, to stand a
 * bubblewrap it made in for an installed one where the tests do not run as root. Whatever it trusts, a bwrap in a folder
 * a command may write or in Vector's cache folder is never taken (bubblewrap), and every other caller keeps rootOnly.
 */
export const TrustedBubblewrap = Context.Reference<typeof rootOnly>("Sandbox.TrustedBubblewrap", {
  defaultValue: () => rootOnly,
})

// The first bubblewrap on PATH that no command could have put there, by its canonical path: root's own (rootOnly, or
// what `trusted` takes for it), and outside every folder the sandbox lets a command write (the temporary folder,
// package caches, and `writable` for the command at hand) and Vector's cache folder, which holds the binary folder
// core's which also searches. A bwrap planted in one of those (~/.bun/bin, ~/.cargo/bin, an activated .venv/bin)
// would pass for the sandbox every later command is said to run in. Run as root, every file a command writes is
// root's own, so `writable` is what keeps one in the workspace out: every caller deciding for a command passes the
// command's (writableFolders), the availability checks and the probe as much as wrap.
function bubblewrap(writable: readonly string[] = [], trusted = rootOnly) {
  const home = canonical(os.homedir())
  const unsafe = [
    ...writable,
    canonical(os.tmpdir()),
    canonical(Global.Path.cache),
    ...SharedFolders.CACHES.map((entry) => canonical(path.join(home, entry))),
  ]
  const found = namedOnPath().flatMap((named) => {
    const binary = trusted(named)
    return binary !== undefined && !unsafe.some((entry) => containsOrSame(binary, entry)) ? [binary] : []
  })
  return found[0] ?? null
}

// Every bwrap on PATH, in its order. core's which also looks in Vector's binary folder, so only an answer from the
// folder asked about counts. It runs on Node.js too, where the desktop app runs the engine and Bun.which is missing.
function namedOnPath() {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((folder) => path.isAbsolute(folder))
    .map((folder) => path.join(folder, "bwrap"))
    .filter((file) => which("bwrap", { PATH: path.dirname(file) }) === file)
}

/** Whether Vector Local is on with Web access None, which it also is while the policy is still being resolved. */
export function webNone() {
  const policy = Egress.policy()
  return policy.enabled && policy.web === "none"
}

/**
 * The sandbox Vector Local requires for a command: Web access None's, or its own while it is on and this computer has
 * one (localSandbox), which keeps the command from writing what decides Vector Local. Undefined where none is required.
 * The bubblewrap probed here is the one wrap takes for this command, never one in a folder it may write.
 */
export function vectorLocal(input: Omit<CommandInput, "allowNetwork">, trusted = rootOnly): Offline | undefined {
  if (webNone()) return offline(input)
  return localSandbox(process.platform, trusted, writableFolders(input)) && !ProcessIsolation.required()
    ? local(input, trusted)
    : undefined
}

/**
 * A command while Vector Local is on and this computer has a sandbox (localSandbox), at a Web access other than None:
 * it runs in the sandbox with the network open. One the sandbox cannot wrap (the profile could not be built, bwrap
 * went missing) is refused, never run where it could write what decides Vector Local: a command in the sandbox can
 * cause that failure itself, as with a `.git` file in the checkout that Vector cannot read.
 */
export function local(input: Omit<CommandInput, "allowNetwork">, trusted = rootOnly): Offline {
  const wrapped = wrap(input, undefined, trusted)
  if (wrapped.sandboxed && wrapped.mechanism !== "none")
    return { type: "sandboxed", wrapped, notice: LOCAL_NOTICE[wrapped.mechanism] }
  const reason = wrapped.reason ?? "the sandbox could not be applied"
  return {
    type: "refused",
    message: `Vector did not run this command. While Vector Local is on, commands run only inside Vector's sandbox, and ${reason.replace(/\.$/, "")}. Turn Vector Local off to run commands without the sandbox.`,
    reason,
  }
}

// Each bubblewrap's answer, once per process, to whether it starts a sandbox here with the namespaces Vector Local's
// sandbox uses. One on PATH may still be unable to, and then every command it wraps fails with bubblewrap's own error.
const started = new Map<string, boolean>()

function bubblewrapStarts(binary: string) {
  const known = started.get(binary)
  if (known !== undefined) return known
  const works = probe(binary)
  started.set(binary, works)
  return works
}

// Starts /bin/sh in the namespaces wrap gives a command with the network open: only exit 0 within ten seconds counts,
// and a bubblewrap that cannot be started at all counts as one that does not start a sandbox.
function probe(binary: string) {
  return (
    spawnSync(
      binary,
      [
        "--die-with-parent",
        "--unshare-ipc",
        "--unshare-uts",
        "--unshare-pid",
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        "/bin/sh",
        "-c",
        ":",
      ],
      { env: { PATH: "/usr/bin:/bin" }, stdio: "ignore", timeout: 10_000 },
    ).status === 0
  )
}

// The sandbox's own why there is no sandbox to run a command in, or undefined where there is one.
function offlineUnavailable(platform: NodeJS.Platform, writable: readonly string[] = []) {
  if (platform === "win32") return WINDOWS_REASON
  const availability = sandboxAvailability(platform, rootOnly, writable)
  return availability.supported ? undefined : (availability.reason ?? "the sandbox could not be applied")
}

function refusal(platform: NodeJS.Platform, reason = "the sandbox could not be applied", program?: string) {
  const why = reason.replace(/\.$/, "")
  const run = program === undefined ? "run commands" : "start it"
  return [
    program === undefined
      ? `Vector did not run this command. With Web access None in Vector Local, commands run only inside Vector's sandbox, and ${why}.`
      : `Vector did not start ${program}. With Web access None in Vector Local, programs the agent starts run only inside Vector's sandbox, and ${why}.`,
    platform === "linux"
      ? `Install bubblewrap (the bwrap command) to ${run}, or change Web access in Vector Local.`
      : `Change Web access in Vector Local to ${run} without the sandbox.`,
  ].join(" ")
}

// An unattended session's commands (R-M2) go through `unattended` below: the offline policy with `writes: "workspace"`
// plus the host-home mask, which `offline` itself never applies. So the shell tool does pass that for those sessions,
// and only for them.
export const UNATTENDED_NOTICE =
  "This unattended run's commands go through Vector's offline sandbox. They cannot reach TCP or UDP services outside it, use filesystem Unix sockets, or write to this repository's Git metadata."
export const UNATTENDED_REFUSAL =
  "Vector did not run this command. The unattended offline sandbox requires Linux with bubblewrap and socket filtering, and it cannot be applied here or to this command's shell, working folder or checkout."

// What an unattended run's commands keep of the engine's environment: what a build needs to speak the user's language,
// the folders a toolchain is configured with (every *_HOME and *_ROOT, such as JAVA_HOME and CARGO_HOME) and Vector's
// own markers for its children, never a name that reads as a secret, in any case. PATH and HOME are set afresh
// (unattendedEnvironment). Everything else stays out: credentials, agent and bus sockets, proxies and loader variables
// among them. The sandbox's private /tmp holds the empty HOME and check caches.
const UNATTENDED_KEPT = new Set([
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LANGUAGE",
  "TERM",
  "TZ",
  "COLORTERM",
  "NO_COLOR",
  AGENT_MARKER,
  "VECTOR_LOCAL",
  "VECTOR_LOCAL_WEB",
])
const UNATTENDED_HOME = "/tmp/vector-unattended-home"
const UNATTENDED_CACHES = {
  TMPDIR: "/tmp",
  XDG_CACHE_HOME: "/tmp/.cache",
  GOCACHE: "/tmp/.cache/go-build",
  npm_config_cache: "/tmp/.npm",
  BUN_INSTALL_CACHE_DIR: "/tmp/.bun-cache",
}
// Known stores may be symlinks to paths the sandbox still exposes, so it masks those targets too.
const UNATTENDED_SECRETS = [
  ".git-credentials",
  ".config/git/credentials",
  ".azure",
  ".terraform.d",
  ".local/share/keyrings",
  ".docker",
  ".pgpass",
  ".vault-token",
  ".config/op",
  ".config/hub",
  ".s3cfg",
]

/**
 * The trusted canonical bubblewrap and bootstrap shell paths require a supported Linux syscall ABI.
 */
export function unattendedBinary(platform: NodeJS.Platform = process.platform, writable: readonly string[] = []) {
  if (platform !== "linux" || !UnattendedSeccomp.supported() || !unattendedBootstrap()) return undefined
  const binary = bubblewrap(writable)
  return binary === null ? undefined : rootOnly(binary)
}

export function unattendedBootstrap() {
  return rootOnly("/bin/sh")
}

/**
 * An unattended command uses the namespace, the seccomp program, and the descriptor check together. A platform or
 * command the sandbox cannot wrap gets the same fixed refusal.
 */
export function unattended(input: Omit<Parameters<typeof wrapCommand>[0], "allowNetwork" | "writes">): Offline {
  const binary = unattendedBinary(input.platform, writableFolders(input))
  const bootstrap = unattendedBootstrap()
  const seccomp = UnattendedSeccomp.filter()
  if (binary === undefined || bootstrap === undefined || seccomp === undefined)
    return { type: "refused", message: UNATTENDED_REFUSAL }
  const home = unattendedHome(input.home ?? os.homedir(), input.workspaceRoot, input.env.PATH)
  const cwd = absoluteDirectory(input.cwd)
  if (!home || !cwd || !containsOrSame(cwd, home.workspace) || containsOrSame(bootstrap, home.host))
    return { type: "refused", message: UNATTENDED_REFUSAL }
  // The shell keeps the name it is known by (bash run as sh stays in POSIX mode), in its folder's canonical path. That
  // folder may be one the sandbox replaces with an empty one (NixOS and Guix keep the login shell under
  // /run/current-system), and where that name, or any link on the way from it, is hidden the shell runs by its own
  // canonical path, as the bootstrap does. A shell the sandbox hides either way is refused here rather than missing
  // inside.
  const named = path.isAbsolute(input.shell)
    ? path.join(canonical(path.dirname(input.shell)), path.basename(input.shell))
    : undefined
  const real = named && canonical(named)
  if (!named || !real || !fs.statSync(real, { throwIfNoEntry: false })?.isFile() || hiddenInside(real, home))
    return { type: "refused", message: UNATTENDED_REFUSAL }
  const shell = visibleChain(named, home) ? named : real
  const metadata = gitMetadata(home.workspace, home.host, canonical(input.data ?? Global.Path.data))
  if (metadata === undefined) return { type: "refused", message: UNATTENDED_REFUSAL }
  // PATH names each folder by its canonical path. NixOS and Guix also reach theirs through /run, which the sandbox
  // empties, so those the home filter keeps come back by that name too (a script naming /run/current-system/sw/bin/bash
  // still finds it). A canonical folder under /run already comes back through wrap's runtimeMounts.
  const runtime = searchFolders(input.env.PATH, ["/run", "/var/run"]).filter((folder) => {
    const target = canonical(folder)
    return target !== folder && (!overlaps(target, home.host) || containsOrSame(target, home.workspace))
  })
  const decided = offlineCommand(
    {
      ...input,
      shell,
      cwd,
      workspaceRoot: home.workspace,
      home: home.host,
      env: unattendedEnvironment(input.env, home.path),
      writes: "workspace",
    },
    home.host,
  )
  if (
    decided.type !== "sandboxed" ||
    decided.wrapped.mechanism !== "bubblewrap" ||
    rootOnly(decided.wrapped.command) !== binary
  )
    return { type: "refused", message: UNATTENDED_REFUSAL }
  // These mounts go after every mount wrap makes, before the data folder and the masked home turn read-only (the Git
  // binds land inside the home's tmpfs, which needs their mount points made first) and the command starts.
  const args = decided.wrapped.args
  const at = args.findIndex((arg) => arg === "--remount-ro" || arg === "--chdir")
  const chdir = args.indexOf("--chdir", at)
  if (at < 0 || chdir < at || chdir + 2 >= args.length) return { type: "refused", message: UNATTENDED_REFUSAL }
  return {
    ...decided,
    wrapped: {
      ...decided.wrapped,
      command: binary,
      seccomp,
      args: [
        ...args.slice(0, at),
        ...readOnly(runtime),
        ...metadata,
        ...hiddenStores(home.host, home.workspace),
        ...UnattendedSeccomp.args,
        ...args.slice(at, chdir + 2),
        ...UnattendedSeccomp.command(bootstrap, args.slice(chdir + 2)),
      ],
    },
    notice: UNATTENDED_NOTICE,
  }
}

// The checkout's own `.git` sits inside the one folder a command may write, where a command could plant a hook, a
// config (core.fsmonitor, a filter driver) or another gitdir that the next git outside the sandbox would run. It is
// bound read-only, a mount point no command in the sandbox can replace, and this bind is the only one that pins it.
// Every job's checkout has one, so a checkout without it is refused (undefined), and so is a marker that is a link or
// a special file, or a marker file readGitPointer will not read. A marker file is bound from markerCopy, never by its
// own path, and a linked checkout's own gitdir and shared metadata come back read-only as well (linkedGit). A marker
// folder is bound by its path: no file tool removes a folder, and inside a sandbox it is a mount point.
function gitMetadata(workspaceRoot: string, home: string, data: string) {
  const marker = path.join(canonical(workspaceRoot), ".git")
  const info = fs.lstatSync(marker, { throwIfNoEntry: false })
  if (info?.isDirectory()) return ["--ro-bind", marker, marker]
  const text = info?.isFile() ? readGitPointer(marker) : undefined
  if (text === undefined) return undefined
  const copy = markerCopy(text)
  if (!copy || overlaps(copy, path.dirname(marker))) return undefined
  return ["--ro-bind", copy, marker, ...readOnly(linkedGit(marker, text, home, data))]
}

// bwrap opens a bind's source again when the sandbox starts. A marker in the writable checkout, swapped for a link to
// the home folder after these checks, would bind the real home over its mask, so the checked bytes go to a file only
// Vector writes, named by their digest, and that copy is bound over the marker instead. Its folder is one only this
// user may enter, made again if a temporary-file cleaner removed it; a copy is written under a draft name and renamed,
// so it is always whole. Anything that fails returns undefined, and the command is refused.
const markerFolder = lazy(() => fs.mkdtempSync(path.join(os.tmpdir(), "vector-git-markers-")))

function markerCopy(text: string) {
  try {
    const kept = fs.lstatSync(markerFolder(), { throwIfNoEntry: false })
    if (!kept?.isDirectory() || kept.uid !== process.getuid?.() || (kept.mode & 0o077) !== 0) markerFolder.reset()
    const file = path.join(markerFolder(), createHash("sha256").update(text).digest("hex"))
    if (fs.existsSync(file)) return file
    const draft = `${file}.draft`
    fs.rmSync(draft, { force: true })
    fs.writeFileSync(draft, text, { flag: "wx", mode: 0o444 })
    fs.renameSync(draft, file)
    return file
  } catch {
    return undefined
  }
}

// What git reads from a linked checkout's shared folder: objects, refs and the files beside them, never hooks, other
// checkouts' gitdirs or anything else in the repository's folder.
const SHARED_GIT = ["objects", "refs", "packed-refs", "reftable", "logs/refs", "config", "HEAD", "shallow", "info"]

/**
 * A job's linked checkout (Worktree.createUnattended) keeps its gitdir at <common>/worktrees/<name> and shares <common>
 * with the owner's repository, usually inside the home folder the mask hides, so git there would find no repository.
 * Read from the files git writes (no git runs on the host, and each pointer through readGitPointer): the marker names
 * the gitdir, <common> is the folder above its `worktrees`, the gitdir's `commondir` must name that <common>, and its
 * `gitdir` must name this marker back. That gitdir and the existing SHARED_GIT entries are bound back. Anything
 * unexpected binds nothing (git then fails inside): a gitdir that is not <common>/worktrees/<name>, a pointer that
 * names anything else, an entry that is a link (it could name any folder of the home), or a <common> that holds the
 * home folder or overlaps the checkout, Vector's data folder or a secret.
 *
 * What comes back is the repository's whole store, not this job's history alone: the owner's other branches, other
 * jobs' branches and the stash (which holds any ignored file `git stash --all` saved) are readable inside, as the whole
 * home was before the mask. Only a separate object store per job would narrow that.
 */
function linkedGit(marker: string, text: string, home: string, data: string) {
  try {
    const named = text.match(/^gitdir: ([^\n]+)\n?$/)
    if (!named) return []
    const gitdir = fs.realpathSync(path.resolve(path.dirname(marker), named[1]))
    const worktrees = path.dirname(gitdir)
    const common = path.dirname(worktrees)
    const secrets = [
      ...[...SECRETS, ...UNATTENDED_SECRETS].map((entry) => canonical(path.join(home, entry))),
      ...credentialStorePaths(home, data),
    ]
    if (
      path.basename(worktrees) !== "worktrees" ||
      !fs.statSync(gitdir).isDirectory() ||
      containsOrSame(home, common) ||
      overlaps(common, path.dirname(marker)) ||
      overlaps(common, data) ||
      secrets.some((secret) => overlaps(common, secret))
    )
      return []

    const back = readGitPointer(path.join(gitdir, "gitdir"))?.trim()
    if (!back || fs.realpathSync(path.resolve(gitdir, back)) !== marker) return []
    const parent = readGitPointer(path.join(gitdir, "commondir"))?.trim()
    if (!parent || fs.realpathSync(path.resolve(gitdir, parent)) !== common) return []

    const entries = [
      gitdir,
      ...SHARED_GIT.map((entry) => path.join(common, entry)).filter(
        (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined,
      ),
    ]
    if (
      !["objects", "refs"].every((entry) => entries.includes(path.join(common, entry))) ||
      entries.some((file) => fs.realpathSync(file) !== file)
    )
      return []
    return entries
  } catch {
    return []
  }
}

// Git's pointers contain only a path. Refuse special files and keep host-side reads bounded even if one is replaced.
const GIT_POINTER_BYTES = 16 * 1024

function readGitPointer(file: string) {
  const entry = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!entry?.isFile() || entry.nlink !== 1 || entry.size > GIT_POINTER_BYTES) return undefined
  // Swapped for a link or removed after the lstat, the open fails, and so does the read.
  const fd = (() => {
    try {
      return fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    } catch {
      return undefined
    }
  })()
  if (fd === undefined) return undefined
  try {
    const actual = fs.fstatSync(fd)
    if (
      !actual.isFile() ||
      actual.nlink !== 1 ||
      actual.dev !== entry.dev ||
      actual.ino !== entry.ino ||
      actual.size !== entry.size
    )
      return undefined
    const buffer = Buffer.alloc(actual.size + 1)
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0)
    return count === actual.size ? buffer.toString("utf8", 0, count) : undefined
  } finally {
    fs.closeSync(fd)
  }
}

function overlaps(first: string, second: string) {
  return containsOrSame(first, second) || containsOrSame(second, first)
}

function hiddenStores(home: string, workspace: string) {
  return UNATTENDED_SECRETS.map((entry) => canonical(path.join(home, entry)))
    .filter((file) => visibleWithPrivateHome(file, home, workspace) && fs.existsSync(file))
    .flatMap((file) => (fs.statSync(file).isDirectory() ? ["--tmpfs", file] : ["--ro-bind", "/dev/null", file]))
}

function visibleWithPrivateHome(file: string, home: string, workspace: string) {
  return !containsOrSame(file, home) || containsOrSame(file, workspace)
}

// Outside the checkout, an unattended command sees neither the masked home nor the host's /tmp and /run.
function hiddenInside(file: string, home: { host: string; workspace: string }) {
  if (containsOrSame(file, home.workspace)) return false
  return containsOrSame(file, home.host) || ["/tmp", "/run", "/var/run"].some((root) => containsOrSame(file, root))
}

// Whether exec inside the sandbox reaches `file` by that name: resolved one part at a time, as the kernel does, every
// path on the way (each link and what it names) must be one the sandbox shows.
function visibleChain(file: string, home: { host: string; workspace: string }) {
  const parts = file.split(path.sep).filter(Boolean)
  let current: string = path.sep
  let links = 0
  while (parts.length > 0) {
    const next = path.join(current, parts.shift()!)
    const info = fs.lstatSync(next, { throwIfNoEntry: false })
    if (!info || hiddenInside(next, home) || links > 40) return false
    if (!info.isSymbolicLink()) {
      current = next
      continue
    }
    links++
    const target = fs.readlinkSync(next)
    parts.unshift(...target.split(path.sep).filter(Boolean))
    if (path.isAbsolute(target)) current = path.sep
  }
  return true
}

/** Resolve the mask and keep canonical tool paths outside it or inside the authorized checkout. */
export function unattendedHome(homePath: string, workspacePath: string, searchPath?: string) {
  const host = absoluteDirectory(homePath)
  const workspace = absoluteDirectory(workspacePath)
  if (!host || !workspace || overlaps(host, UNATTENDED_HOME) || containsOrSame(host, workspace)) return undefined
  const tools = (directories: readonly string[]) =>
    directories.flatMap((directory) => {
      const real = absoluteDirectory(directory)
      return real && (!overlaps(real, host) || containsOrSame(real, workspace)) ? [real] : []
    })
  const selected = tools(searchPath?.split(path.delimiter) ?? [])
  const pathEntries = selected.length ? selected : tools(["/usr/bin", "/bin"])
  return { host, workspace, path: [...new Set(pathEntries)].join(path.delimiter) }
}

function absoluteDirectory(directory: string) {
  if (!path.isAbsolute(directory)) return undefined
  try {
    const real = fs.realpathSync(directory)
    return fs.statSync(real).isDirectory() ? real : undefined
  } catch {
    return undefined
  }
}

function unattendedEnvironment(env: NodeJS.ProcessEnv, searchPath: string): NodeJS.ProcessEnv {
  const kept = (name: string) =>
    !GithubAgents.SECRET_NAME_PATTERN.test(name) &&
    (UNATTENDED_KEPT.has(name) || name.startsWith("LC_") || /_(?:HOME|ROOT)$/.test(name))
  return {
    ...Object.fromEntries(Object.entries(env).filter(([key, value]) => value !== undefined && kept(key.toUpperCase()))),
    HOME: UNATTENDED_HOME,
    PATH: searchPath,
    ...UNATTENDED_CACHES,
  }
}

// Start the canonical file. Every ancestor must also be root-controlled, since a writable ancestor can replace it. A
// root folder others may write keeps its root-owned entries only with the sticky bit, as on the NixOS and Guix stores.
// Each check uses lstat. The canonical path has no links, so another user who swaps their own entry in a sticky folder
// for a link to a root folder shows up as a link or as their own entry, never as the root folder it points to.
export function rootOnly(file: string) {
  try {
    const real = fs.realpathSync(file)
    const info = fs.lstatSync(real)
    if (!info.isFile() || info.uid !== 0 || (info.mode & 0o022) !== 0) return undefined
    for (let directory = path.dirname(real); ; directory = path.dirname(directory)) {
      const parent = fs.lstatSync(directory)
      if (!parent.isDirectory() || parent.uid !== 0 || ((parent.mode & 0o022) !== 0 && (parent.mode & 0o1000) === 0))
        return undefined
      if (directory === path.dirname(directory)) return real
    }
  } catch {
    return undefined
  }
}

type CommandInput = {
  shell: string
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  allowNetwork?: boolean
  workspaceRoot: string
  platform?: NodeJS.Platform
  home?: string
  data?: string
  /**
   * Review checks and unattended commands use "workspace". The working folder must be inside the checkout. Host write
   * access is limited to the checkout, without grants to host temporary folders, package caches or Git metadata.
   * Bubblewrap supplies private /tmp and runtime directories, masks Vector's data with a read-only mount and drops
   * capabilities. Unattended commands also get a fresh HOME under private /tmp. Seatbelt uses the host's /tmp without
   * granting writes there. When writes is omitted, the normal shell sandbox policy applies.
   */
  writes?: "workspace"
  /**
   * A command of a plan that waits, which only reads: Vector makes no missing settings file, hooks or package folder to
   * keep it out of, since making one would itself change the project. What is there is kept as for any command.
   */
  reads?: boolean
}

export function wrapCommand(input: CommandInput): Wrapped {
  return wrap(input)
}

function wrap(input: CommandInput, hostHome?: string, trusted = rootOnly): Wrapped {
  const platform = input.platform ?? process.platform

  // Preserved verbatim from the pre-sandbox shell tool: PowerShell needs an
  // explicit argv rather than a `shell:` option, and Windows has nothing to wrap
  // it in.
  if (platform === "win32") {
    const availability = sandboxAvailability(platform)
    if (Shell.ps(input.shell)) {
      return {
        command: input.shell,
        args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", input.command],
        shell: false,
        env: input.env,
        sandboxed: false,
        mechanism: "none",
        reason: availability.reason,
      }
    }
    return {
      command: input.command,
      args: [],
      shell: input.shell,
      env: input.env,
      sandboxed: false,
      mechanism: "none",
      reason: availability.reason,
    }
  }

  const unwrapped = (reason?: string): Wrapped => ({
    command: input.command,
    args: [],
    shell: input.shell,
    env: input.env,
    sandboxed: false,
    mechanism: "none",
    reason,
  })

  const availability = sandboxAvailability(platform)
  if (!availability.supported) return unwrapped(availability.reason)

  // The degradation contract: a path that cannot be resolved costs the user a
  // sandbox, never their shell tool. Note the limit — this only covers building
  // the profile. If the kernel rejects the profile it does so inside the spawned
  // sandbox-exec, where nothing here can catch it, and the command fails.
  try {
    const allowNetwork = input.allowNetwork ?? true
    const home = canonical(input.home ?? os.homedir())
    // The unattended caller has already collected its read-only mounts through the bounded Git pointer reader.
    const git = hostHome === undefined ? linkedWorktreeMetadata(input.workspaceRoot) : { writable: [], readonly: [] }
    const workspace = input.writes === "workspace"
    const root = canonical(input.workspaceRoot)
    if (workspace && !containsOrSame(canonical(input.cwd), root))
      return unwrapped("the working folder is outside the folder the command may write")
    // Outside workspace mode seatbelt also lets commands write the system's temporary folders.
    const temporary =
      !workspace && availability.mechanism === "seatbelt"
        ? ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"]
        : []
    const caches = SharedFolders.CACHES.map((entry) => canonical(path.join(home, entry)))
    // cwd is writable on purpose. A workdir outside the project has already been
    // approved through the external_directory permission, and silently failing
    // writes there would contradict a prompt the user just answered.
    // A non-git project reports "/" as its worktree. Granting write to that root
    // would make the profile decorative, so it is dropped and the working
    // directory below carries the project's own writes instead.
    const writable = (
      workspace ? [root] : [root, canonical(input.cwd), canonical(os.tmpdir()), ...caches, ...git.writable]
    ).filter((file) => file !== "/")
    if (workspace && !writable.length) return unwrapped("the folder the command may write is the root folder")
    // Workspace mode already writes only the checkout.
    const protect = workspace ? [] : localProtected()
    // A writable folder inside one of those is written again only where the workspace itself lies inside it, such as
    // an MCP server's empty folder inside Vector's state folder. A working folder the agent chose there (Vector's binary
    // folder, say) stays read-only, also where the workspace holds the protected folder (a dotfiles repository at ~), or
    // one workdir would undo the folder's protection.
    const rewritable = protect.some((folder) => containsPath(root, folder))
      ? writable.filter((file) => containsOrSame(file, root))
      : []
    const denyRead = [
      ...SECRETS.map((entry) => canonical(path.join(home, entry))),
      ...cargoCredentialPaths(home),
      ...credentialStorePaths(home, input.data ?? Global.Path.data),
    ]
    // Vector's own git must be able to tell a repository a command made from the owner's.
    const person = { ...process.env, HOME: home }
    if (hostHome === undefined && Egress.policy().enabled)
      GitGuard.remember([root, ...OpenFolders.all()], [...writable, ...temporary], person)
    // An unattended caller has bound the checkout's whole .git read-only itself.
    const settings = checkoutSettings({
      writable: hostHome === undefined ? writable : [],
      // A checkout in a folder no command may write needs nothing, and must not be opened again.
      kept: (folder) =>
        protect.some((entry) => containsOrSame(folder, entry)) &&
        !rewritable.some((entry) => containsOrSame(folder, entry)),
      env: person,
      make: availability.mechanism === "bubblewrap" && !input.reads,
    })
    // Package caches and temporary folders stay writable, and a PATH folder inside one (~/.cargo/bin, ~/.bun/bin, pnpm's
    // PNPM_HOME) holds what runs by name outside the sandbox later: git for the engine's snapshots, rg for grep, bwrap
    // itself, and whatever the user types in their own terminal. Each one outside the workspace is read-only, from the
    // engine's PATH (the one it runs programs by) and the command's own. The workspace's own (node_modules/.bin) is the
    // project's to write.
    const programs = workspace
      ? []
      : programFolders([process.env.PATH, input.env.PATH], [canonical(os.tmpdir()), ...temporary, ...caches]).filter(
          (folder) => root === "/" || !containsOrSame(folder, root),
        )
    // Their subfolders stay writable: PATH looks only in the folder itself, and pnpm keeps its store inside PNPM_HOME.
    // Those pnpm makes on first use are made now, so a first install finds them to write in.
    if (!input.reads) firstUseFolders(programs, home, [process.env, input.env])
    const reopened = reopenedFolders(programs, [...protect, ...git.readonly, ...denyRead])

    if (availability.mechanism === "seatbelt") {
      return {
        command: SEATBELT,
        args: [
          "-p",
          seatbeltProfile({
            writable: [...writable, ...temporary],
            denyRead: [...denyRead, "/Library/Keychains"],
            denyWrite: [...git.readonly, ...protect, ...programs],
            rewritable: [...rewritable, ...reopened],
            sealed: settings.sealed,
            pinned: [...settings.holders, ...settings.pinned, ...settings.inner],
            allowNetwork,
          }),
          input.shell,
          "-c",
          input.command,
        ],
        shell: false,
        env: input.env,
        sandboxed: true,
        mechanism: "seatbelt",
      }
    }

    const bwrap = bubblewrap(writable, trusted)
    if (!bwrap) return unwrapped("bubblewrap (bwrap) is gone from PATH, or lies in a folder this command may write")
    const visible = (file: string) =>
      hostHome === undefined || visibleWithPrivateHome(file, hostHome, input.workspaceRoot)
    const data = workspace
      ? privateData(canonical(input.data ?? Global.Path.data), canonical(input.workspaceRoot), home)
      : undefined
    const hidden = data && visible(data) ? data : undefined

    return {
      command: bwrap,
      args: [
        "--die-with-parent",
        // Run as root (a container), bwrap would keep its capabilities, and a command could unmount or remount any
        // read-only bind (a PATH folder, Vector's config) and write the folder under it. Workspace mode drops them
        // all; otherwise root keeps only those over file ownership and processes (ROOT_CAPABILITIES).
        // No --new-session here: bwrap's namespace init must stay in the caller's process group, whose one SIGKILL then
        // reaches it before it has tied its life to the outer bwrap's (fix.ts `execute`). Review checks and the shell
        // tool (for its own sandbox, Vector Local's, Web access None and unattended commands) start bwrap detached, in
        // a session of its own with no controlling terminal, so the command shares no terminal anyway. The MCP servers
        // and language servers offlineProgram wraps start attached, so it puts --new-session in front itself.
        ...(workspace ? ["--cap-drop", "ALL"] : process.getuid?.() === 0 ? ROOT_CAPABILITIES : []),
        "--unshare-ipc",
        "--unshare-uts",
        "--unshare-pid",
        ...(allowNetwork ? [] : ["--unshare-net"]),
        // Order matters: each later mount lands on top of the read-only root.
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        ...(workspace ? runtimeMounts(input.env.PATH) : []),
        // Mask HOME first, then add the approved workspace, even when it lives inside HOME.
        ...(hostHome ? ["--tmpfs", hostHome, "--dir", UNATTENDED_HOME] : []),
        ...(hidden ? ["--tmpfs", hidden, ...readOnly(searchFolders(input.env.PATH, [hidden]))] : []),
        ...(allowNetwork || workspace || !fs.existsSync(RESOLVER) ? [] : ["--tmpfs", RESOLVER]),
        ...writable.filter(fs.existsSync).flatMap((file) => ["--bind", file, file]),
        ...settings.holders.flatMap((folder) => ["--bind", folder, folder]),
        ...programMounts(programs, [canonical(os.tmpdir()), ...caches], reopened),
        // What decides Vector Local is read-only, except a working folder inside it, bound again on top.
        ...protect.filter(fs.existsSync).flatMap((file) => ["--ro-bind", file, file]),
        ...rewritable.filter(fs.existsSync).flatMap((file) => ["--bind", file, file]),
        // After every writable bind, so none lies over these. A link cannot be a mount point: what it names is one.
        ...[...settings.pinned.filter((folder) => fs.lstatSync(folder).isDirectory()), ...settings.inner].flatMap(
          (folder) => ["--bind", folder, folder],
        ),
        ...git.readonly.filter(fs.existsSync).flatMap((file) => ["--ro-bind", file, file]),
        ...readOnly(
          settings.sealed.filter((file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === false),
        ),
        // bwrap has no read filter, so covering the path is how a secret gets
        // hidden. A tmpfs only mounts over a directory, so a secret that is a
        // plain file (.netrc, .docker/config.json) gets /dev/null bound over it
        // instead: mounting a tmpfs there fails and takes the whole run with it.
        ...denyRead
          .filter((file) => visible(file) && fs.existsSync(file))
          .flatMap((file) => (fs.statSync(file).isDirectory() ? ["--tmpfs", file] : ["--ro-bind", "/dev/null", file])),
        // Last, once every mount point inside it exists: the data folder's own tmpfs becomes read-only (not the
        // workspace or the PATH folders bound into it), and so does the masked home's (not the checkout or the Git
        // metadata bound into it).
        ...(hidden ? ["--remount-ro", hidden] : []),
        ...(hostHome ? ["--remount-ro", hostHome] : []),
        "--chdir",
        input.cwd,
        input.shell,
        "-c",
        input.command,
      ],
      shell: false,
      env: input.env,
      sandboxed: true,
      mechanism: "bubblewrap",
    }
  } catch (error) {
    return unwrapped(`sandbox profile could not be built (${error instanceof Error ? error.message : String(error)})`)
  }
}

/**
 * What the shell tool adds after a git command fails in a linked worktree under the shell sandbox (`sandbox: "shell"`,
 * VECTOR_SHELL_SANDBOX) or Vector Local's (`"local"`, at any Web access). Both keep the parent repository's objects,
 * refs and reflogs read-only there (linkedWorktreeMetadata), so a commit, a new branch or any other ref update fails
 * with a read-only file system error that does not say why. Undefined for any other run.
 */
export function linkedWorktreeNotice(input: {
  command: string
  workspaceRoot: string
  output: string
  code: number | null
  sandbox: "shell" | "local"
}) {
  if (input.code === null || input.code === 0) return
  if (!/\bgit\b/.test(input.command) || !input.output.includes("Read-only file system")) return
  if (linkedWorktreeMetadata(input.workspaceRoot).readonly.length === 0) return
  if (input.sandbox === "local")
    return "Commits must run outside the sandbox. While Vector Local is on, its sandbox keeps the parent repository's objects and refs read-only in this linked worktree, so git cannot commit, create branches or move refs here. Commit from your own terminal, or turn Vector Local off."
  return "Commits must run outside the sandbox. The shell sandbox keeps the parent repository's objects and refs read-only in this linked worktree, so git cannot commit, create branches or move refs here while it is on. Commit from your own terminal, or turn the sandbox off (VECTOR_SHELL_SANDBOX)."
}

/**
 * What the shell tool adds after a command fails to write a checkout's Git config or hooks under either sandbox
 * (checkoutSettings), as setting a value, adding a remote, tracking a branch or installing hooks does: git's own error
 * ("Device or resource busy") does not say why. Undefined for any other run. `folders` are the ones the command worked
 * in, whose checkouts may keep their hooks in a folder core.hooksPath names.
 */
export function checkoutSettingsNotice(input: {
  output: string
  code: number | null
  sandbox: "shell" | "local"
  folders: readonly string[]
}) {
  if (input.code === null || input.code === 0) return
  const failed = input.output
    .split("\n")
    .filter((line) => /Device or resource busy|Read-only file system|Operation not permitted/.test(line))
  if (failed.length === 0) return
  const keeper = input.sandbox === "local" ? "While Vector Local is on, its sandbox" : "The shell sandbox"
  if (failed.some((line) => /\.git\/.*\b(?:config|hooks)\b/.test(line)))
    return `A repository's Git config and hooks can only be changed outside the sandbox. ${keeper} keeps them read-only, because Git runs the programs they name, also when it runs outside the sandbox. So a command here cannot set a Git option, add a remote, track a branch or install a hook. Do that from your own terminal. To make a branch that tracks nothing, use git switch --no-track.`
  const hooks = input.folders
    .flatMap((folder) => WorkTree.root(canonical(folder)) ?? [])
    .flatMap((top) =>
      hooksFolders(top, GitGuard.sources(top, process.env)?.hooks ?? []).map((folder) => ({
        folder,
        name: path.relative(top, folder),
      })),
    )
    .find((item) => failed.some((line) => line.includes(item.name)))
  if (!hooks) return
  return `The repository's hooks in ${hooks.folder} can only be changed outside the sandbox. ${keeper} keeps that folder read-only, because Git runs the hooks in it, also when it runs outside the sandbox. So a command here cannot edit or install a hook, or switch to a commit whose hooks differ. Do that from your own terminal.`
}

// The repositories a command was told of (madeRepositoryNotice), by their note, so that the next one does not hear it
// again.
const announced = new Map<string, string>()

/** The notes about repositories Vector does not use in `folders` before a command runs there, for madeRepositoryNotice. */
export function madeRepositories(folders: readonly string[]) {
  // One that is gone may be made again.
  announced.forEach((folder, file) => {
    if (GitGuard.made(folder)?.file !== file) announced.delete(file)
  })
  return folders.flatMap((folder) => GitGuard.made(folder)?.file ?? [])
}

/**
 * What the shell tool adds after a command under Vector Local's sandbox, whatever it ran (git init, cargo new), where
 * Vector works in a repository that was made after the first one (GitGuard.remember): commands go on using it, and
 * Vector's own git does not. `before` are the ones that were there when it started, which its owner may have made, or a
 * command in the background. Undefined where a command was told already.
 */
export function madeRepositoryNotice(input: { before: readonly string[]; folders: readonly string[] }) {
  const made = input.folders
    .flatMap((folder) => GitGuard.made(folder) ?? [])
    .find((repository) => !announced.has(repository.file))
  if (!made) return
  announced.set(made.file, made.folder)
  const why = input.before.includes(made.file)
    ? "it was made after a command first ran there with Vector Local on"
    : "a command made it while Vector Local is on"
  return `Vector does not use the repository in ${made.folder}, because ${why}, and Git runs the programs a repository's settings name. Its changes do not show in Vector, and Vector cannot commit them. Commands here can go on using it. To have Vector use it too, its owner has to delete ${made.file}.`
}

function linkedWorktreeMetadata(workspaceRoot: string) {
  const marker = path.join(canonical(workspaceRoot), ".git")
  if (!fs.existsSync(marker) || !fs.statSync(marker).isFile()) return { writable: [], readonly: [] }

  const match = fs.readFileSync(marker, "utf8").match(/^gitdir:\s*(.+?)\s*$/m)
  if (!match) return { writable: [], readonly: [] }
  const gitdir = canonical(path.resolve(path.dirname(marker), match[1]))
  const commonMarker = path.join(gitdir, "commondir")
  const backReference = path.join(gitdir, "gitdir")
  if (!fs.existsSync(commonMarker) || !fs.existsSync(backReference)) return { writable: [], readonly: [] }
  if (canonical(fs.readFileSync(backReference, "utf8").trim()) !== canonical(marker)) {
    return { writable: [], readonly: [] }
  }

  const common = canonical(path.resolve(gitdir, fs.readFileSync(commonMarker, "utf8").trim()))
  if (common === gitdir || !containsPath(gitdir, path.join(common, "worktrees"))) {
    return { writable: [], readonly: [] }
  }

  return {
    // The per-worktree directory owns HEAD, the index, and their lock files. Git
    // mutations that also need a shared object, ref, or reflog intentionally fail
    // in this preview instead of widening a workspace grant into the parent repo.
    writable: [gitdir],
    // The marker is inside the writable checkout. Keeping it read-only prevents
    // a command from redirecting the next sandbox grant at arbitrary metadata.
    // Keep shared stores explicit too, so a later broader grant cannot silently
    // make linked-worktree commits writable.
    readonly: [
      canonical(marker),
      canonical(path.join(common, "objects")),
      canonical(path.join(common, "refs")),
      canonical(path.join(common, "logs", "refs")),
      // Which repository's config, filters and hooks git reads here, and the one it says this checkout is.
      commonMarker,
      backReference,
    ],
  }
}

/**
 * The settings of every checkout a command may write: its own, the working folder's, and any other Vector has open
 * inside those. Git runs what they name (filter and diff drivers, hooks, an ssh command) each time it runs in the
 * checkout, and the engine's own git (the changes view, undo, task checkouts, the Commit button) and the owner's run
 * outside the sandbox. So no command may write them, and they stay as the owner set them: Git LFS or git-crypt goes on
 * working for the engine and for commands alike. Turning a repository's drivers off in the engine's git instead would
 * show every LFS file as changed, and could commit a git-crypt file unencrypted.
 *
 * `pinned` holds the Git folders, which commands go on writing (a commit, the index) but may not move aside to put their
 * own in place, and `holders` the folders on the way to an open checkout and to what is sealed, outermost first, for the
 * same reason; those inside a Git folder are `inner`. `sealed` holds what stays read-only: the config with every file it
 * includes, the hooks, the checkout's own config where the repository uses one, and the same for each submodule git
 * keeps there. The hooks are also the folder core.hooksPath names in the checkout (.githooks, husky's) and a file there a
 * hook is a link to, but not what a hook goes on to run (npm test), which is the project's. Attributes only choose among
 * the drivers a config defines, as a .gitattributes in the checkout does, so they stay writable. A `commondir` file would
 * make git read another folder's settings: seatbelt keeps one from being made, and where a mount cannot, the engine's git
 * is told which folder to read (core git-guard.ts). `make` is for a sandbox that protects only what exists: an empty
 * config or hooks folder is made where git would read one a command could make.
 *
 * Nothing here protects a repository a command makes, or one it may write that is none of those: a submodule whose .git is
 * a folder of its own, say. With Vector Local on the engine's git refuses the first where it works itself
 * (GitGuard.remember) and reads the settings of neither inside a repository (GitGuard.args). The owner's git does.
 */
function checkoutSettings(input: {
  writable: readonly string[]
  kept: (folder: string) => boolean
  env: NodeJS.ProcessEnv
  make: boolean
}) {
  const linked = input.writable.flatMap(linkedGitFolder)
  // `.git` in each checkout, and the Git folder that holds a linked checkout's own, whose config and hooks git reads
  // there too.
  const reached = [
    ...[...input.writable, ...OpenFolders.all()].map((folder) => path.join(folder, ".git")),
    ...linked.map((folder) => path.join(folder, "..", "..")),
  ].flatMap((file) => {
    const info = fs.lstatSync(file, { throwIfNoEntry: false })
    const parent = input.writable.find((folder) => containsPath(file, folder))
    if (!info || parent === undefined || input.kept(file)) return []
    const parts = path.relative(parent, path.dirname(file)).split(path.sep).filter(Boolean)
    return [
      { file, marker: info.isFile(), holders: parts.map((_, at) => path.join(parent, ...parts.slice(0, at + 1))) },
    ]
  })
  const pinned = Array.from(new Set(reached.filter((item) => !item.marker).map((item) => item.file)))
  const settings = { ...input, writes: (file: string) => input.writable.some((folder) => containsPath(file, folder)) }
  const repository = (folder: string): string[] => [
    ...repositorySettings(folder, settings),
    ...foldersIn(path.join(folder, "worktrees")).flatMap((item) => [
      ...checkoutConfig(item, folder, input.make),
      ...checkoutSources(path.dirname(readText(path.join(item, "gitdir")).trim()), settings),
    ]),
    ...submoduleFolders(folder).flatMap((item) => [
      ...repository(item),
      ...GitConfig.values(readText(path.join(item, "config")), "core", "worktree").flatMap((top) =>
        checkoutSources(path.resolve(item, top), settings),
      ),
    ]),
  ]
  const sealed = Array.from(
    new Set([
      // A linked checkout's file, or a submodule's, which names its Git folder.
      ...reached.filter((item) => item.marker).map((item) => item.file),
      ...pinned.map(canonical).flatMap(repository),
      ...reached.flatMap((item) => checkoutSources(path.dirname(item.file), settings)),
      // A folder that is a bare repository itself.
      ...input.writable
        .filter(WorkTree.laidOut)
        .flatMap((folder) => [...repository(folder), ...checkoutSources(folder, settings)]),
      ...linked.flatMap((folder) => [
        ...checkoutConfig(folder, path.join(folder, "..", ".."), input.make),
        ...submoduleFolders(folder).flatMap(repository),
      ]),
    ]),
  )
  const held = sealed.map(canonical).flatMap((file) => {
    const parent = input.writable.find((folder) => containsPath(file, folder))
    if (parent === undefined) return []
    const parts = path.relative(parent, path.dirname(file)).split(path.sep).filter(Boolean)
    return parts.map((_, at) => path.join(parent, ...parts.slice(0, at + 1)))
  })
  const inner = (folder: string) => pinned.map(canonical).some((git) => containsOrSame(folder, git))
  const outermost = (folders: readonly string[]) =>
    Array.from(new Set(folders))
      .filter((folder) => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory())
      .sort((a, b) => a.length - b.length)
  return {
    holders: outermost([...reached.flatMap((item) => item.holders), ...held.filter((folder) => !inner(folder))]),
    pinned,
    inner: outermost(held.filter((folder) => inner(folder) && !pinned.includes(folder))),
    sealed,
  }
}

type SettingsInput = { env: NodeJS.ProcessEnv; make: boolean; writes: (file: string) => boolean }

// The config and hooks by their real path too: either may be a link, and seatbelt matches the path a write resolves to.
function repositorySettings(folder: string, input: SettingsInput) {
  const config = path.join(folder, "config")
  const hooks = path.join(folder, "hooks")
  if (input.make) makeMissing(config, () => fs.writeFileSync(config, "", { flag: "wx" }))
  if (input.make) makeMissing(hooks, () => fs.mkdirSync(hooks))
  return [
    ...[config, hooks].flatMap((file) => [file, canonical(file)]),
    ...checkoutConfig(folder, folder, input.make),
    path.join(folder, "commondir"),
  ]
}

// What git reads settings and hooks from in the checkout at `top` beyond its Git folder, where a command could write it:
// the files its config includes, the person's own config, and the hooks. The hooks of a folder that holds the checkout
// itself cannot be kept, and Vector's git does not run there (GitGuard).
function checkoutSources(top: string, input: SettingsInput) {
  const sources = path.isAbsolute(top) ? GitGuard.sources(top, input.env) : undefined
  if (!sources) return []
  const configs = sources.configs
    .filter(input.writes)
    .filter((file) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() !== true)
  const hooks = hooksFolders(top, sources.hooks).filter(input.writes)
  if (input.make)
    configs.forEach((file) =>
      makeMissing(file, () => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, "", { flag: "wx" })
      }),
    )
  if (input.make) hooks.forEach((folder) => makeMissing(folder, () => fs.mkdirSync(folder, { recursive: true })))
  return [
    ...[...configs, ...hooks].flatMap((file) => [file, canonical(file)]),
    ...sources.programs.map(canonical).filter(input.writes),
  ]
}

// husky keeps in `_` only what runs the script beside it, in the folder above.
function hooksFolders(top: string, hooks: readonly string[]) {
  return hooks
    .map((folder) => (path.basename(folder) === "_" ? path.dirname(folder) : folder))
    .filter((folder) => !containsOrSame(canonical(top), canonical(folder)))
}

// A checkout's own config, which git reads only where the repository's config turns it on.
function checkoutConfig(folder: string, common: string, make: boolean) {
  if (!/\bworktreeconfig\b/i.test(readText(path.join(common, "config")))) return []
  const file = path.join(folder, "config.worktree")
  if (make) makeMissing(file, () => fs.writeFileSync(file, "", { flag: "wx" }))
  return [file]
}

// The Git folders git keeps for a repository's submodules. A submodule's name may hold slashes, so a folder that is no Git
// folder itself may hold one.
function submoduleFolders(folder: string) {
  const visit = (parent: string): string[] =>
    foldersIn(parent).flatMap((child) => (fs.existsSync(path.join(child, "HEAD")) ? [child] : visit(child)))
  return visit(path.join(folder, "modules"))
}

function foldersIn(parent: string) {
  if (!fs.lstatSync(parent, { throwIfNoEntry: false })?.isDirectory()) return []
  return fs
    .readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name))
}

function readText(file: string) {
  return WorkTree.read(file) ?? ""
}

// What Vector may not make, a command run as the same user may not either.
function makeMissing(file: string, make: () => void) {
  if (fs.lstatSync(file, { throwIfNoEntry: false })) return
  try {
    make()
  } catch {}
}

function containsPath(file: string, directory: string) {
  const relative = path.relative(directory, file)
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)
}

function containsOrSame(file: string, directory: string) {
  return file === directory || containsPath(file, directory)
}

// What decides Vector Local, or runs outside the sandbox later, which no command in the sandbox may write: the user's
// config folder, Vector's state folder (which holds the copy of the block the owner last confirmed), Vector's cache
// folder, the company's policy folders and the desktop app's config folder. The cache folder sits inside the ~/.cache
// grant (SharedFolders.CACHES) and holds what the engine itself runs, imports or trusts: its binary folder
// (Global.Path.bin, where ripgrep, language servers and anything core's which finds there come from), the plugin SDK
// and plugin-compat modules, pulled skills and the provider policy.
function localProtected() {
  const desktop = Flag.VECTOR_CLIENT === "desktop" ? Flag.VECTOR_AGENT_CONFIG_DIR : undefined
  return [
    Global.Path.config,
    Global.Path.state,
    Global.Path.cache,
    ...ConfigManaged.directories(),
    ...(desktop ? [desktop] : []),
  ].map(canonical)
}

// The folders inside or equal to one of `grants` that decide what a PATH entry runs, by real path: the folder it names,
// made or not (a command could make one and fill it), and the folder holding each link or file on the way to it. A link
// in a cache is one a command could replace with a folder of its own, as with fnm's ~/.local/state/fnm_multishells/
// <pid>_<time> link to the Node.js it chose, so the folder holding it is kept as a PATH folder is.
function programFolders(searchPaths: readonly (string | undefined)[], grants: readonly string[]) {
  const folders = searchPaths
    .flatMap((searchPath) => searchPath?.split(path.delimiter) ?? [])
    .filter((entry) => path.isAbsolute(entry))
    .flatMap(WorkTree.route)
    .filter((entry) => grants.some((grant) => containsOrSame(entry, grant)))
  return Array.from(new Set(folders))
}

// A package cache that is itself on PATH keeps its data beside its programs, in folders it makes the first time it
// needs them, which its read-only PATH folder would refuse: pnpm's home (PNPM_HOME, by default ~/.local/share/pnpm or
// ~/Library/pnpm, both caches) holds its store and the pnpm versions a project's packageManager field switches to.
// Those folders are made here, empty, where pnpm's home is a PATH folder of `programs` that lacks them, so they are
// reopened as the ones already there are. Any other new entry at the top of such a folder is refused, as a new program
// there is: only names known beforehand can be made writable while new programs stay out.
const PNPM_FIRST_USE = ["store", ".tools"]

function firstUseFolders(programs: readonly string[], home: string, envs: readonly NodeJS.ProcessEnv[]) {
  const homes = new Set([
    ...envs.flatMap((env) => (env.PNPM_HOME && path.isAbsolute(env.PNPM_HOME) ? [canonical(env.PNPM_HOME)] : [])),
    canonical(path.join(home, ".local", "share", "pnpm")),
    canonical(path.join(home, "Library", "pnpm")),
  ])
  programs
    .filter((folder) => homes.has(folder) && fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory())
    .flatMap((folder) => PNPM_FIRST_USE.map((name) => path.join(folder, name)))
    .filter((folder) => fs.lstatSync(folder, { throwIfNoEntry: false }) === undefined)
    .forEach((folder) => {
      // A folder that cannot be made costs that first install, never the command.
      try {
        fs.mkdirSync(folder)
      } catch {}
    })
}

// The real folders directly inside each existing PATH folder of `programs`, except one that holds a PATH folder or
// overlaps what stays read-only (`kept`).
function reopenedFolders(programs: readonly string[], kept: readonly string[]) {
  return programs
    .filter((folder) => fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory())
    .flatMap((folder) =>
      fs
        .readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(folder, entry.name)),
    )
    .filter(
      (folder) =>
        !programs.some((program) => containsOrSame(program, folder)) && !kept.some((file) => overlaps(file, folder)),
    )
}

/**
 * bubblewrap's mounts for the PATH folders of `programs`. A mount point cannot be renamed or removed, so each folder
 * between a PATH folder and the outermost grant holding it (bound itself, so fixed) is first bound onto itself: else a
 * command could move a parent aside and make a new PATH folder where it was. A PATH folder not made yet gets an empty
 * read-only folder where its first missing part goes (bwrap makes that folder on the host), so no command can make it.
 * Each existing one is then bound read-only and its `reopened` subfolders writable again. The folders come from
 * programFolders by real path, so no link lies on the way from a grant to one, and the folder holding a link on a PATH
 * entry's way is among them: bound read-only, it keeps the link from being replaced, which a mount on the link itself
 * (bwrap follows it) could not.
 */
function programMounts(programs: readonly string[], grants: readonly string[], reopened: readonly string[]) {
  const routes = programs.flatMap((folder) => {
    const grant = grants.filter((entry) => containsOrSame(folder, entry)).sort((a, b) => a.length - b.length)[0]
    if (grant === undefined || !fs.lstatSync(grant, { throwIfNoEntry: false })?.isDirectory()) return []
    const parts = path.relative(grant, folder).split(path.sep).filter(Boolean)
    const chain = parts.map((_, index) => path.join(grant, ...parts.slice(0, index + 1)))
    const missing = chain.findIndex((entry) => fs.lstatSync(entry, { throwIfNoEntry: false }) === undefined)
    const between = missing < 0 ? chain.slice(0, -1) : chain.slice(0, missing)
    if (!between.every((entry) => fs.lstatSync(entry).isDirectory())) return []
    return [{ between, folder: missing < 0 ? folder : undefined, empty: missing < 0 ? undefined : chain[missing] }]
  })
  // Parents first, so no later bind hides a mount point below it.
  const pins = Array.from(new Set(routes.flatMap((route) => route.between))).sort((a, b) => a.length - b.length)
  const empty = Array.from(new Set(routes.flatMap((route) => (route.empty === undefined ? [] : [route.empty]))))
  return [
    ...pins.flatMap((folder) => ["--bind", folder, folder]),
    ...empty.flatMap((folder) => ["--tmpfs", folder, "--remount-ro", folder]),
    ...readOnly(routes.flatMap((route) => (route.folder === undefined ? [] : [route.folder]))),
    ...reopened.flatMap((folder) => ["--bind", folder, folder]),
  ]
}

// The runtime folders hold the host's sockets (D-Bus, Docker, Podman, containerd, snapd, the user's session bus), and a
// network namespace does not stop a socket file: workspace mode mounts an empty /run (and a /var/run that is a folder
// of its own) over them. A PATH folder inside one (NixOS keeps /run/current-system/sw/bin there) is put back read-only.
function runtimeMounts(searchPath: string | undefined) {
  const folders = ["/run", "/var/run"].filter((folder) => {
    const info = fs.lstatSync(folder, { throwIfNoEntry: false })
    return info?.isDirectory() === true
  })
  return [...folders.flatMap((folder) => ["--tmpfs", folder]), ...readOnly(searchFolders(searchPath, folders))]
}

// Vector's data folder holds other projects' checkouts, cloned repositories, logs and session stores, none of which a
// command in the workspace needs. Workspace mode hides it unless the workspace holds it or it holds the home folder
// (where the user's tools live).
function privateData(data: string, workspaceRoot: string, home: string) {
  if (data === "/" || containsOrSame(data, workspaceRoot) || containsOrSame(home, data)) return undefined
  return fs.lstatSync(data, { throwIfNoEntry: false })?.isDirectory() ? data : undefined
}

/** The PATH folders inside one of `folders`, which a mount over them would otherwise hide. */
function searchFolders(searchPath: string | undefined, folders: readonly string[]) {
  const tools = (searchPath ?? "")
    .split(path.delimiter)
    .filter(
      (entry) =>
        path.isAbsolute(entry) && fs.existsSync(entry) && folders.some((folder) => containsPath(entry, folder)),
    )
  return Array.from(new Set(tools))
}

const readOnly = (folders: readonly string[]) => folders.flatMap((entry) => ["--ro-bind", entry, entry])

function cargoCredentialPaths(home: string) {
  const directory = path.join(home, ".cargo")
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) return []
  return fs
    .readdirSync(directory)
    .filter((entry) => entry.startsWith("credentials"))
    .map((entry) => canonical(path.join(directory, entry)))
}

/**
 * Vector's credential stores, the earlier product's equivalents (a user who upgraded
 * still has them on disk), and the desktop vault key. The desktop runs its engine
 * with XDG_DATA_HOME=<userData>/xdg-data, so that engine's stores are listed beside
 * the vault key, and the CLI's default data root is listed as well: the two apps
 * often share one machine.
 *
 * The SQLite database is listed too. Its `credential` table holds integration keys as
 * plain JSON, so it is worth as much as auth.json. Hiding it also hides session
 * history from sandboxed commands, which is the intended trade.
 */
export function credentialStorePaths(home: string, data: string, configHome = process.env.XDG_CONFIG_HOME) {
  const names = [path.basename(data), ...(legacyName ? [legacyName] : [])]
  const desktops = Array.from(
    new Set([...DESKTOP_ROOTS, ...(configHome ? [configHome] : [])].map((root) => path.resolve(home, root))),
  ).flatMap((root) => DESKTOP_APP_IDS.map((id) => path.join(root, id)))
  const directories = [
    ...Array.from(new Set([path.dirname(data), path.join(home, ".local", "share")])).flatMap((root) =>
      names.map((name) => path.join(root, name)),
    ),
    ...desktops.map((app) => path.join(app, "xdg-data", "vector")),
    // Vector Beta's engine in WSL, started by the desktop app on Windows (packages/desktop/src/main/wsl/scripts.ts).
    path.join(home, ".vector-beta", "xdg-data", "vector"),
  ]
  return [
    ...directories.flatMap((directory) => [
      ...CREDENTIAL_FILES.map((file) => path.join(directory, file)),
      ...databaseFiles(directory),
    ]),
    ...desktops.flatMap((app) => DESKTOP_SECRETS.map((entry) => path.join(app, entry))),
  ].map(canonical)
}

/**
 * The database is `<name>.db`, or `<name>-<channel>.db` on other release channels,
 * with -wal and -shm beside it. Seatbelt and bubblewrap both deny by exact path, so
 * channel databases are found by listing the directory. The engine opens its
 * database before any shell command runs, so a channel file that does not exist yet
 * is not one this engine is using.
 */
function databaseFiles(directory: string) {
  const name = path.basename(directory)
  const existing =
    fs.existsSync(directory) && fs.statSync(directory).isDirectory()
      ? fs
          .readdirSync(directory)
          .filter(
            (entry) => entry.startsWith(name) && /^(-[^/]+)?\.db(-wal|-shm|-journal)?$/.test(entry.slice(name.length)),
          )
      : []
  return Array.from(new Set([...["", "-wal", "-shm"].map((suffix) => `${name}.db${suffix}`), ...existing])).map(
    (entry) => path.join(directory, entry),
  )
}

/**
 * Seatbelt matches on the path the kernel resolves to, so an unresolved symlink
 * matches nothing at all: `(subpath "/tmp/x")` grants no write to /tmp/x on macOS
 * because /tmp is a link to /private/tmp. Paths that do not exist yet are kept
 * as-is so a package manager can still create its own cache directory.
 */
function canonical(file: string) {
  const resolved = path.resolve(file)
  if (!fs.existsSync(resolved)) return resolved
  // Several of the paths we deny are exactly the ones macOS protects with TCC,
  // and realpath's lstat on them raises EPERM. Falling back to the literal path
  // keeps the rule (these are real directories, not symlinks) instead of losing
  // the whole profile over a directory we were never allowed to inspect.
  try {
    return fs.realpathSync(resolved)
  } catch {
    return resolved
  }
}

function literal(file: string) {
  return `"${file.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}
