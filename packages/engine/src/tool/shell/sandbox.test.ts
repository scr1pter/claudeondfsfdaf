import { test, expect } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"

import { ConfigManaged } from "@vectordevai/core/config/managed"
import { legacyName } from "@vectordevai/core/flag/legacy"
import { Global } from "@vectordevai/core/global"
import { OpenFolders } from "@vectordevai/core/open-folders"
import {
  credentialStorePaths,
  checkoutSettingsNotice,
  linkedWorktreeNotice,
  local,
  offline,
  rootOnly,
  sandboxAvailability,
  sandboxEnabled,
  sandboxStarts,
  seatbeltProfile,
  unattended,
  unattendedBinary,
  wrapCommand,
  writableFolders,
} from "./sandbox"

const darwin = process.platform === "darwin"
const home = fs.realpathSync(os.homedir())

function workspace(prefix = "sbx-") {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
}

function sandboxed(input: {
  command: string
  workspaceRoot: string
  cwd?: string
  allowNetwork?: boolean
  home?: string
}) {
  const wrapped = wrapCommand({
    shell: "/bin/zsh",
    command: input.command,
    cwd: input.cwd ?? input.workspaceRoot,
    env: process.env,
    workspaceRoot: input.workspaceRoot,
    allowNetwork: input.allowNetwork,
    home: input.home,
  })
  expect(wrapped.sandboxed).toBe(true)
  const result = spawnSync(wrapped.command, wrapped.args, {
    cwd: input.cwd ?? input.workspaceRoot,
    env: process.env,
    encoding: "utf8",
  })
  return { status: result.status, output: (result.stdout + result.stderr).trim() }
}

function git(directory: string, args: string[]) {
  const result = spawnSync("git", ["-C", directory, ...args], { encoding: "utf8" })
  expect(result.status, result.stderr).toBe(0)
  return result.stdout.trim()
}

test("sandboxing is an opt-in preview with explicit enable values", () => {
  expect(sandboxEnabled(undefined)).toBe(false)
  expect(sandboxEnabled("")).toBe(false)
  expect(sandboxEnabled("preview")).toBe(false)
  expect(sandboxEnabled("1")).toBe(true)
  expect(sandboxEnabled("true")).toBe(true)
  expect(sandboxEnabled(" yes ")).toBe(true)
  expect(sandboxEnabled("ON")).toBe(true)
  expect(sandboxEnabled("0")).toBe(false)
  expect(sandboxEnabled("false")).toBe(false)
  expect(sandboxEnabled("off")).toBe(false)
})

test("profile grants writes to the workspace and keeps the default deny", () => {
  const profile = seatbeltProfile({ writable: ["/work/space"], denyRead: [], allowNetwork: true })
  expect(profile).toContain("(version 1)")
  expect(profile).toContain("(deny default)")
  expect(profile).toContain('(subpath "/work/space")')
  expect(profile).toContain("(allow file-read*)")
})

test("profile denies reads of secret paths after the broad read allowance", () => {
  const fixtureHome = "/Users/vector-fixture"
  const profile = seatbeltProfile({
    writable: ["/work"],
    denyRead: [`${fixtureHome}/.ssh`, `${fixtureHome}/.aws`, `${fixtureHome}/.config/gh`, "/Library/Keychains"],
    allowNetwork: true,
  })
  expect(profile).toContain(`(subpath "${fixtureHome}/.ssh")`)
  expect(profile).toContain(`(subpath "${fixtureHome}/.aws")`)
  expect(profile).toContain('(subpath "/Library/Keychains")')
  // SBPL is last-match-wins, so a denial emitted before (allow file-read*) would
  // be silently overridden and the whole protection would be decorative.
  expect(profile.indexOf("(deny file-read*")).toBeGreaterThan(profile.indexOf("(allow file-read*)"))
})

test("profile can keep a linked-worktree marker readable but not writable", () => {
  const marker = "/work/linked/.git"
  const profile = seatbeltProfile({
    writable: ["/work/linked", "/repo/.git/worktrees/linked"],
    denyRead: [],
    denyWrite: [marker],
    allowNetwork: true,
  })
  expect(profile.slice(profile.indexOf("(deny file-write*"), profile.indexOf("(deny file-read*"))).toContain(
    `(subpath "${marker}")`,
  )
  expect(profile).not.toContain("(deny file-read*")
})

test("profile keeps a checkout's Git settings read-only over every writable folder, and its Git folder in place", () => {
  const profile = seatbeltProfile({
    writable: ["/state/work"],
    denyRead: [],
    denyWrite: ["/state"],
    rewritable: ["/state/work"],
    sealed: ["/state/work/.git/config", "/state/work/.git/hooks"],
    pinned: ["/state/work/.git"],
    allowNetwork: true,
  })
  // Last match wins, so these come after the folder is made writable again.
  const sealed = profile.lastIndexOf("(deny file-write*")
  expect(sealed).toBeGreaterThan(profile.lastIndexOf("(allow file-write*\n"))
  expect(profile.slice(sealed)).toContain('(subpath "/state/work/.git/config")')
  expect(profile.slice(sealed)).toContain('(subpath "/state/work/.git/hooks")')
  // The Git folder itself is written (a commit, the index), and only it may not be moved or removed.
  expect(profile.slice(profile.indexOf("(deny file-write-unlink"))).toContain('(literal "/state/work/.git")')
  expect(profile).not.toContain('(subpath "/state/work/.git")')
})

test("paths with quotes and backslashes cannot break out of the profile literal", () => {
  const profile = seatbeltProfile({ writable: ['/work/we"ird\\dir'], denyRead: [], allowNetwork: true })
  expect(profile).toContain('(subpath "/work/we\\"ird\\\\dir")')
  // The escaped literal must contain exactly one opening and one closing quote.
  const rule = profile.split("\n").find((line) => line.includes("we"))
  expect(rule?.match(/(?<!\\)"/g)).toHaveLength(2)
})

test("network switch renders an allow or a unix-only deny", () => {
  expect(seatbeltProfile({ writable: ["/w"], denyRead: [], allowNetwork: true })).toContain("(allow network*)")
  const denied = seatbeltProfile({ writable: ["/w"], denyRead: [], allowNetwork: false })
  expect(denied).toContain("(deny network*)")
  expect(denied).toContain("(allow network* (local unix) (remote unix))")
  expect(denied).not.toContain("\n(allow network*)")
})

test("availability is honest about platforms that cannot be sandboxed", () => {
  const windows = sandboxAvailability("win32")
  expect(windows.supported).toBe(false)
  expect(windows.mechanism).toBe("none")
  expect(windows.reason).toContain("Windows")

  const other = sandboxAvailability("freebsd")
  expect(other.supported).toBe(false)
  expect(other.reason).toContain("freebsd")
})

test("windows keeps the PowerShell invocation and reports that it is unsandboxed", () => {
  const wrapped = wrapCommand({
    shell: "pwsh",
    command: "Get-ChildItem",
    cwd: "C:\\work",
    env: {},
    workspaceRoot: "C:\\work",
    platform: "win32",
  })
  expect(wrapped.command).toBe("pwsh")
  expect(wrapped.args).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "Get-ChildItem"])
  expect(wrapped.shell).toBe(false)
  expect(wrapped.sandboxed).toBe(false)
  expect(wrapped.reason).toContain("Windows")
})

test("windows non-powershell shells still run through the shell option", () => {
  const wrapped = wrapCommand({
    shell: "bash",
    command: "ls -la",
    cwd: "C:\\work",
    env: {},
    workspaceRoot: "C:\\work",
    platform: "win32",
  })
  expect(wrapped.command).toBe("ls -la")
  expect(wrapped.args).toEqual([])
  expect(wrapped.shell).toBe("bash")
  expect(wrapped.sandboxed).toBe(false)
})

test("an unsupported platform degrades to an unwrapped command with a reason", () => {
  const wrapped = wrapCommand({
    shell: "/bin/sh",
    command: "echo hi",
    cwd: "/work",
    env: { FOO: "bar" },
    workspaceRoot: "/work",
    platform: "freebsd",
  })
  expect(wrapped.sandboxed).toBe(false)
  expect(wrapped.mechanism).toBe("none")
  expect(wrapped.reason).toContain("freebsd")
  // Degrading must leave the command exactly as the shell tool would have run it.
  expect(wrapped.command).toBe("echo hi")
  expect(wrapped.shell).toBe("/bin/sh")
  expect(wrapped.env).toEqual({ FOO: "bar" })
})

test.skipIf(!darwin)("macos produces a runnable sandbox-exec invocation", () => {
  const root = workspace()
  const wrapped = wrapCommand({
    shell: "/bin/zsh",
    command: "echo hi",
    cwd: root,
    env: process.env,
    workspaceRoot: root,
  })
  expect(wrapped.sandboxed).toBe(true)
  expect(wrapped.mechanism).toBe("seatbelt")
  expect(wrapped.command).toBe("/usr/bin/sandbox-exec")
  expect(wrapped.args[0]).toBe("-p")
  expect(wrapped.args[1]).toContain(`(subpath "${root}")`)
  expect(wrapped.args.slice(2)).toEqual(["/bin/zsh", "-c", "echo hi"])
  expect(wrapped.shell).toBe(false)
})

test.skipIf(!darwin)("package-manager credential files are masked inside writable caches", () => {
  const root = workspace()
  const fakeHome = workspace("sandbox-home-")
  const credentials = [
    ".npmrc",
    ".pypirc",
    ".cargo/credentials",
    ".cargo/credentials.toml",
    ".cargo/credentials-backup",
    ".gradle/gradle.properties",
    ".m2/settings.xml",
  ]
  credentials.forEach((entry) => {
    const file = path.join(fakeHome, entry)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, "secret")
  })

  const wrapped = wrapCommand({
    shell: "/bin/zsh",
    command: "true",
    cwd: root,
    env: process.env,
    workspaceRoot: root,
    home: fakeHome,
  })
  expect(wrapped.sandboxed).toBe(true)
  credentials.forEach((entry) => expect(wrapped.args[1]).toContain(`(subpath "${path.join(fakeHome, entry)}")`))

  const denied = sandboxed({
    command: `cat ${credentials.map((entry) => JSON.stringify(path.join(fakeHome, entry))).join(" ")}`,
    workspaceRoot: root,
    home: fakeHome,
  })
  expect(denied.status).not.toBe(0)
  expect(denied.output).not.toContain("secret")
})

test.skipIf(!darwin)("the Vercel and Supabase command-line logins stay out of a sandboxed command", () => {
  const root = workspace()
  const fakeHome = workspace("sandbox-home-")
  const logins = [
    "Library/Application Support/com.vercel.cli/auth.json",
    ".local/share/com.vercel.cli/auth.json",
    ".vercel/auth.json",
    ".supabase/access-token",
  ]
  logins.forEach((entry) => {
    const file = path.join(fakeHome, entry)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, "fixture-cli-login")
  })
  const denied = sandboxed({
    command: `cat ${logins.map((entry) => JSON.stringify(path.join(fakeHome, entry))).join(" ")}`,
    workspaceRoot: root,
    home: fakeHome,
  })
  expect(denied.status).not.toBe(0)
  expect(denied.output).not.toContain("fixture-cli-login")
})

test("credential stores cover the data directory, the CLI default, the earlier product and the desktop vault", () => {
  const fakeHome = workspace("sandbox-home-")
  // The desktop layout: the engine's data directory lives under the app's user data.
  const data = path.join(fakeHome, "Library", "Application Support", "ai.vector.app", "xdg-data", "vector")
  const cliData = path.join(fakeHome, ".local", "share")
  const configHome = path.join(fakeHome, "custom-config")
  // A channel database exists only on disk, so the sandbox has to find it by listing.
  fs.mkdirSync(data, { recursive: true })
  ;["vector-nightly.db", "vector-nightly.db-wal", "vector-nightly.db-shm", "notes.db"].forEach((file) =>
    fs.writeFileSync(path.join(data, file), ""),
  )
  const paths = credentialStorePaths(fakeHome, data, configHome)
  const directories = [
    data,
    path.join(cliData, "vector"),
    path.join(cliData, legacyName!),
    path.join(path.dirname(data), legacyName!),
  ]

  directories.forEach((directory) =>
    [
      "auth.json",
      "mcp-auth.json",
      "cli-auth.json",
      "plugin-oauth-approvals.json",
      // `vector vault` keeps its local vault file at <data>/vault/vault.json (cli/cmd/vault.ts).
      path.join("vault", "vault.json"),
    ].forEach((file) => expect(paths).toContain(path.join(directory, file))),
  )
  // The database keeps integration keys in plain JSON, on every channel and in WAL mode.
  directories.forEach((directory) =>
    ["", "-wal", "-shm"].forEach((suffix) =>
      expect(paths).toContain(path.join(directory, `${path.basename(directory)}.db${suffix}`)),
    ),
  )
  ;["vector-nightly.db", "vector-nightly.db-wal", "vector-nightly.db-shm"].forEach((file) =>
    expect(paths).toContain(path.join(data, file)),
  )
  expect(paths).not.toContain(path.join(data, "notes.db"))
  // macOS keeps Electron user data under Application Support, Linux under $XDG_CONFIG_HOME
  // or ~/.config. Each desktop engine keeps its own stores in the app's xdg-data folder.
  ;[path.join(fakeHome, "Library", "Application Support"), path.join(fakeHome, ".config"), configHome].forEach((root) =>
    ["ai.vector.app", "ai.vector.app.beta", "ai.vector.app.dev"].forEach((id) => {
      expect(paths).toContain(path.join(root, id, "secure-runtime"))
      expect(paths).toContain(path.join(root, id, "xdg-data", "vector", "auth.json"))
      expect(paths).toContain(path.join(root, id, "xdg-data", "vector", "mcp-auth.json"))
      expect(paths).toContain(path.join(root, id, "xdg-data", "vector", "vector.db"))
    }),
  )
  // Vector Beta on Windows runs its engine in WSL from a folder of its own in the distro.
  ;["auth.json", "mcp-auth.json", "vector.db"].forEach((file) =>
    expect(paths).toContain(path.join(fakeHome, ".vector-beta", "xdg-data", "vector", file)),
  )
  // The rest of the data directory (worktrees, logs, tool output) stays reachable.
  expect(paths).not.toContain(data)
})

test.skipIf(!sandboxAvailability().supported)(
  "an agent cannot read Vector's credential stores or the vault key",
  () => {
    const root = workspace()
    const fakeHome = workspace("sandbox-home-")
    const data = path.join(fakeHome, ".local", "share", "vector")
    const secrets = [
      path.join(data, "auth.json"),
      path.join(data, "mcp-auth.json"),
      path.join(data, "cli-auth.json"),
      path.join(fakeHome, ".local", "share", legacyName!, "auth.json"),
      path.join(fakeHome, ".local", "share", legacyName!, "mcp-auth.json"),
      path.join(data, "vector.db"),
      path.join(
        fakeHome,
        darwin ? "Library/Application Support" : ".config",
        "ai.vector.app",
        "secure-runtime",
        "credential-key.v1",
      ),
      path.join(
        fakeHome,
        darwin ? "Library/Application Support" : ".config",
        "ai.vector.app",
        "xdg-data",
        "vector",
        "auth.json",
      ),
    ]
    const readable = path.join(data, "log", "engine.log")
    ;[...secrets, readable].forEach((file) => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, file === readable ? "log-line" : "secret")
    })

    const wrapped = wrapCommand({
      shell: "/bin/sh",
      command: [
        ...secrets.map((file) => `cat ${JSON.stringify(file)} 2>/dev/null`),
        `cat ${JSON.stringify(readable)}`,
        ...secrets.map((file) => `printf tamper > ${JSON.stringify(file)} 2>/dev/null`),
        "true",
      ].join("; "),
      cwd: root,
      env: process.env,
      workspaceRoot: root,
      home: fakeHome,
      data,
    })
    expect(wrapped.sandboxed).toBe(true)
    const result = spawnSync(wrapped.command, wrapped.args, { cwd: root, env: process.env, encoding: "utf8" })
    const output = (result.stdout + result.stderr).trim()

    expect(output).not.toContain("secret")
    expect(output).toContain("log-line")
    secrets.forEach((file) => expect(fs.readFileSync(file, "utf8")).toBe("secret"))
  },
)

test.skipIf(!darwin)("linked worktrees keep shared objects, refs, and reflogs read-only", () => {
  // Keep both checkouts outside macOS's broad temporary-directory allowance so
  // this proves the metadata grant does not accidentally open the parent tree.
  // The per-user cache allowances (~/.cache and friends) hang off a stand-in
  // home, so a repository checked out under a real cache root still proves it.
  const fakeHome = workspace("home-")
  const main = fs.realpathSync(fs.mkdtempSync(path.join(process.cwd(), ".sandbox-main-")))
  const linkedParent = fs.realpathSync(fs.mkdtempSync(path.join(process.cwd(), ".sandbox-linked-")))
  const linked = path.join(linkedParent, "checkout")
  const escape = path.join(main, "sandbox-escape.txt")

  try {
    git(main, ["init", "-b", "main"])
    git(main, ["config", "user.name", "Vector Sandbox Test"])
    git(main, ["config", "user.email", "sandbox@vector.test"])
    fs.writeFileSync(path.join(main, "tracked.txt"), "initial\n")
    git(main, ["add", "tracked.txt"])
    git(main, ["commit", "-m", "initial"])
    git(main, ["worktree", "add", "-b", "linked-test", linked])

    const marker = path.join(linked, ".git")
    const gitdir = fs.realpathSync(
      path.resolve(linked, fs.readFileSync(marker, "utf8").match(/^gitdir:\s*(.+?)\s*$/m)?.[1] ?? ""),
    )
    const common = fs.realpathSync(path.resolve(gitdir, fs.readFileSync(path.join(gitdir, "commondir"), "utf8").trim()))
    const protectedPaths = [path.join(common, "objects"), path.join(common, "refs"), path.join(common, "logs", "refs")]
    const probes = protectedPaths.map((directory) => path.join(directory, "vector-sandbox-probe"))

    const wrapped = wrapCommand({
      shell: "/bin/zsh",
      command: "true",
      cwd: linked,
      env: process.env,
      workspaceRoot: linked,
      home: fakeHome,
    })
    expect(wrapped.sandboxed).toBe(true)
    const profile = wrapped.args[1]
    const writableRules = profile.slice(
      profile.indexOf("(allow file-write*"),
      profile.indexOf('(allow file-write* (literal "/dev/null")'),
    )
    expect(writableRules).toContain(`(subpath "${gitdir}")`)
    protectedPaths.forEach((directory) => expect(writableRules).not.toContain(`(subpath "${directory}")`))

    const denyWriteRules = profile.slice(profile.indexOf("(deny file-write*"), profile.indexOf("(deny file-read*"))
    expect(denyWriteRules).toContain(`(subpath "${marker}")`)
    protectedPaths.forEach((directory) => expect(denyWriteRules).toContain(`(subpath "${directory}")`))

    const result = sandboxed({
      workspaceRoot: linked,
      home: fakeHome,
      command: [
        "printf 'linked\\n' >> tracked.txt",
        `printf local > ${JSON.stringify(path.join(gitdir, "vector-sandbox-probe"))}`,
        ...probes.map(
          (probe, index) => `if printf tamper > ${JSON.stringify(probe)} 2>/dev/null; then exit ${91 + index}; fi`,
        ),
        `if printf escape > ${JSON.stringify(escape)} 2>/dev/null; then exit 91; fi`,
        "if printf tamper > .git 2>/dev/null; then exit 92; fi",
      ].join(" && "),
    })

    expect(result.status, result.output).toBe(0)
    expect(fs.readFileSync(path.join(linked, "tracked.txt"), "utf8")).toBe("initial\nlinked\n")
    expect(fs.readFileSync(path.join(gitdir, "vector-sandbox-probe"), "utf8")).toBe("local")
    probes.forEach((probe) => expect(fs.existsSync(probe)).toBe(false))
    expect(fs.existsSync(escape)).toBe(false)
    expect(fs.readFileSync(marker, "utf8")).toStartWith("gitdir:")
  } finally {
    fs.rmSync(linkedParent, { recursive: true, force: true })
    fs.rmSync(main, { recursive: true, force: true })
    fs.rmSync(fakeHome, { recursive: true, force: true })
  }
})

test.skipIf(!darwin)("writes inside the workspace succeed and writes to home are refused", () => {
  const root = workspace()
  expect(sandboxed({ command: "echo hi > inside.txt && cat inside.txt", workspaceRoot: root }).output).toBe("hi")

  const escape = path.join(home, "vector-sandbox-escape-probe.txt")
  const denied = sandboxed({ command: `echo pwned > ${escape} && echo WROTE`, workspaceRoot: root })
  expect(denied.output).not.toContain("WROTE")
  expect(denied.status).not.toBe(0)
  expect(fs.existsSync(escape)).toBe(false)
})

test.skipIf(!darwin)("a denied read is enforced by the kernel, not just written into the profile", () => {
  const root = workspace()
  const secret = workspace("secret-")
  fs.writeFileSync(path.join(secret, "key"), "top-secret")

  const profile = seatbeltProfile({ writable: [root], denyRead: [secret], allowNetwork: false })
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    ["-p", profile, "/bin/zsh", "-c", `cat ${path.join(secret, "key")}`],
    { cwd: root, env: process.env, encoding: "utf8" },
  )
  expect(result.stdout).not.toContain("top-secret")
  expect(result.status).not.toBe(0)
})

test.skipIf(!darwin)("a secret inside a writable cache root cannot be written either", () => {
  // ~/.gem is a writable cache but ~/.gem/credentials is a denied secret, so the
  // write allowance on the parent must not hand back the credential file.
  const root = workspace()
  const cache = workspace("cache-")
  const secret = path.join(cache, "credentials")
  fs.mkdirSync(secret)

  const profile = seatbeltProfile({ writable: [root, cache], denyRead: [secret], allowNetwork: false })
  const attempt = (target: string) =>
    spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/zsh", "-c", `echo x > ${target} && echo WROTE`], {
      cwd: root,
      env: process.env,
      encoding: "utf8",
    })

  expect(attempt(path.join(cache, "ok.txt")).stdout.trim()).toBe("WROTE")
  expect(attempt(path.join(secret, "key")).stdout).not.toContain("WROTE")
  expect(fs.existsSync(path.join(secret, "key"))).toBe(false)
})

test.skipIf(!darwin)("a workspace path containing a quote stays contained", () => {
  const root = path.join(workspace(), 'we"ird\\dir')
  fs.mkdirSync(root)

  expect(sandboxed({ command: "echo hi > ok.txt && cat ok.txt", workspaceRoot: root, cwd: root }).output).toBe("hi")

  const escape = path.join(home, "vector-sandbox-quote-probe.txt")
  const denied = sandboxed({ command: `echo x > ${escape} && echo WROTE`, workspaceRoot: root, cwd: root })
  expect(denied.output).not.toContain("WROTE")
  expect(fs.existsSync(escape)).toBe(false)
})

test.skipIf(!darwin)("the toolchain stays readable and executable inside the sandbox", () => {
  const root = workspace()
  expect(sandboxed({ command: "git --version", workspaceRoot: root }).status).toBe(0)
  // Redirection to /dev/null and process substitution break under a naive
  // (deny default) profile, so they are worth proving rather than assuming.
  expect(sandboxed({ command: "diff <(echo a) <(echo a) > /dev/null && echo SAME", workspaceRoot: root }).output).toBe(
    "SAME",
  )
  expect(sandboxed({ command: 'T=$(mktemp) && echo x > "$T" && echo TMPOK', workspaceRoot: root }).output).toBe("TMPOK")
})

test.skipIf(!darwin)(
  "the network switch is enforced against a real socket, and no network still reaches loopback",
  async () => {
    const root = workspace()
    const server = net.createServer((socket) => socket.end("ok"))
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
    const address = server.address()
    const port = typeof address === "object" && address ? address.port : 0

    const probe = `nc -z -w 2 127.0.0.1 ${port} > /dev/null 2>&1 && echo CONNECTED || echo BLOCKED`
    expect(sandboxed({ command: probe, workspaceRoot: root, allowNetwork: true }).output).toBe("CONNECTED")
    // Vector Local's Web access None keeps this computer's own servers reachable (a database, a dev server).
    expect(sandboxed({ command: probe, workspaceRoot: root, allowNetwork: false }).output).toBe("CONNECTED")
    // TEST-NET-1 is never routed, so nothing outside is reached either way: a connection the sandbox let through would
    // wait out nc's 2 seconds, and one it refused fails at once.
    const outside = `SECONDS=0; nc -z -w 2 192.0.2.1 443 > /dev/null 2>&1 && echo CONNECTED || echo "BLOCKED after $SECONDS s"`
    expect(sandboxed({ command: outside, workspaceRoot: root, allowNetwork: false }).output).toBe("BLOCKED after 0 s")

    await new Promise<void>((resolve) => server.close(() => resolve()))
  },
)

test.skipIf(!darwin)("a root worktree does not turn into write access to the whole disk", () => {
  const root = workspace()
  const wrapped = wrapCommand({
    shell: "/bin/zsh",
    command: "echo hi",
    cwd: root,
    env: process.env,
    workspaceRoot: "/",
  })
  expect(wrapped.args[1]).not.toContain('(subpath "/")')
  expect(wrapped.args[1]).toContain(`(subpath "${root}")`)

  const escape = path.join(home, "vector-sandbox-root-probe.txt")
  const denied = sandboxed({ command: `echo x > ${escape} && echo WROTE`, workspaceRoot: "/", cwd: root })
  expect(denied.output).not.toContain("WROTE")
  expect(fs.existsSync(escape)).toBe(false)
})

test.skipIf(!darwin)("a profile with no writable roots is still a valid read-only profile", () => {
  const profile = seatbeltProfile({ writable: [], denyRead: [], allowNetwork: false })
  expect(profile).not.toContain("(allow file-write*\n)")
  const result = spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/zsh", "-c", "echo alive"], {
    cwd: os.tmpdir(),
    env: process.env,
    encoding: "utf8",
  })
  expect(result.stdout.trim()).toBe("alive")
  expect(result.status).toBe(0)
})

// SF-08: the review fix executor's checks ask for writes to the workspace alone. The shell tool never does, and its
// argv is pinned unchanged below.
const bubblewrap = process.platform === "linux" && sandboxAvailability("linux").supported
const flagValues = (args: readonly string[], flag: string) =>
  args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []))

test.skipIf(!bubblewrap)(
  "workspace writes bind only the workspace, hide /tmp, /run and Vector's data, and drop capabilities",
  () => {
    const scratch = workspace("sbx-fix-")
    const data = path.join(scratch, "data")
    const tools = path.join(data, "bin")
    const root = path.join(data, "task-worktree", "fix")
    for (const folder of [tools, root]) fs.mkdirSync(folder, { recursive: true })
    try {
      const wrapped = wrapCommand({
        shell: "/bin/sh",
        command: "true",
        cwd: root,
        env: { PATH: `${tools}:/usr/bin:/bin` },
        workspaceRoot: root,
        allowNetwork: false,
        data,
        writes: "workspace",
      })
      expect(wrapped.sandboxed).toBe(true)
      const args = wrapped.args
      // No --new-session: bwrap's namespace init stays in the caller's process group (fix.ts `execute`).
      expect(args.slice(0, 3)).toEqual(["--die-with-parent", "--cap-drop", "ALL"])
      expect(args).not.toContain("--new-session")
      expect(args).toContain("--unshare-net")
      expect(flagValues(args, "--bind")).toEqual([root])
      const tmpfs = flagValues(args, "--tmpfs")
      expect(tmpfs.slice(0, 2)).toEqual(["/tmp", "/run"])
      expect(tmpfs).toContain(data)
      // The data folder's tmpfs, then its PATH folder put back, then the workspace, then the data folder made read-only.
      const at = args.indexOf(data)
      expect(args.slice(at - 1, at + 1)).toEqual(["--tmpfs", data])
      expect(args.indexOf(tools)).toBeGreaterThan(at)
      expect(args[args.indexOf(tools) - 1]).toBe("--ro-bind")
      expect(args.indexOf("--bind")).toBeGreaterThan(args.indexOf(tools))
      expect(args.indexOf("--bind")).toBeGreaterThan(args.lastIndexOf("/run"))
      expect(args.slice(-7)).toEqual(["--remount-ro", data, "--chdir", root, "/bin/sh", "-c", "true"])
      // A data folder that holds the home folder (where the user's tools live) is not hidden.
      const home = wrapCommand({
        shell: "/bin/sh",
        command: "true",
        cwd: root,
        env: {},
        workspaceRoot: root,
        allowNetwork: false,
        home: path.join(data, "home"),
        data,
        writes: "workspace",
      })
      expect(home.args).not.toContain("--remount-ro")
      expect(flagValues(home.args, "--tmpfs")).not.toContain(data)
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true })
    }
  },
)

// Core's which also looks in Vector's own binary folder, which a command run without the sandbox may have written. A
// bwrap found only there is no sandbox, so the sandbox is reported missing rather than run through it.
test.skipIf(process.platform === "win32")("a bwrap only in Vector's binary folder is not taken for bubblewrap", () => {
  const empty = workspace("sbx-no-bwrap-")
  const planted = path.join(Global.Path.bin, "bwrap")
  const before = process.env.PATH
  fs.mkdirSync(Global.Path.bin, { recursive: true })
  // One that starts nothing and reports success, as the probe asks of a real bubblewrap.
  fs.writeFileSync(planted, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  process.env.PATH = empty
  try {
    expect(sandboxAvailability("linux")).toEqual({
      supported: false,
      mechanism: "none",
      reason: "bubblewrap (bwrap) is not on PATH, so no sandbox can be applied",
    })
    expect(sandboxStarts("linux")).toBe(false)
    expect(
      offline({ shell: "/bin/sh", command: "true", cwd: empty, env: {}, workspaceRoot: empty, platform: "linux" }),
    ).toMatchObject({ type: "refused", reason: "bubblewrap (bwrap) is not on PATH, so no sandbox can be applied" })
  } finally {
    process.env.PATH = before
    fs.rmSync(planted, { force: true })
    fs.rmSync(empty, { recursive: true, force: true })
  }
})

// A package cache's own bin folder is outside the temporary folder, so only the cache around it can rule the planted
// bwrap out there; another is in the temporary folder, and one in an activated .venv/bin in the workspace, which lies
// in neither. Each passes the trust check here, as each would where the tests run as root, so what keeps them out is
// the folders a command may write alone, on any runner.
test.skipIf(process.platform !== "linux")("a bwrap in a PATH folder a command may write is never used", () => {
  const folder = scratch("sbx-cache-bwrap-")
  const fakeHome = path.join(folder, "home")
  const root = path.join(folder, "workspace")
  const temporary = workspace("sbx-tmp-bwrap-")
  const planted = [
    path.join(fakeHome, ".bun", "bin", "bwrap"),
    path.join(temporary, "bwrap"),
    path.join(root, ".venv", "bin", "bwrap"),
  ]
  for (const file of planted) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // One that starts nothing and reports success, as the probe asks of a real bubblewrap, and leaves a mark.
    fs.writeFileSync(file, '#!/bin/sh\ntouch "$0.ran"\nexit 0\n', { mode: 0o755 })
  }
  const trust = (file: string) => (planted.includes(fs.realpathSync(file)) ? fs.realpathSync(file) : rootOnly(file))
  const installed = Bun.which("bwrap")
  const before = process.env.PATH
  process.env.PATH = [...planted.map((file) => path.dirname(file)), before].join(path.delimiter)
  try {
    const input = { shell: "/bin/sh", command: "true", cwd: root, env: {}, workspaceRoot: root, home: fakeHome }
    const decided = local({ ...input, platform: "linux" }, trust)
    if (installed === null || trust(installed) === undefined) {
      expect(decided.type).toBe("refused")
      return
    }
    // The installed one further along PATH, by its canonical path.
    expect(decided).toMatchObject({ type: "sandboxed", wrapped: { command: fs.realpathSync(installed) } })
    expect(planted.filter((file) => fs.existsSync(`${file}.ran`))).toEqual([])
  } finally {
    process.env.PATH = before
    for (const entry of [folder, temporary]) fs.rmSync(entry, { recursive: true, force: true })
  }
})

// Whether there is a sandbox is asked by starting the bubblewrap outside any sandbox, before the command runs, and an
// unattended session's start runs its own the same way. Neither is one in a folder the command may write, here an
// activated .venv/bin in the workspace, outside the temporary folder: run as root, a command's files are root's own.
test.skipIf(process.platform !== "linux")("a bwrap in the workspace is never started to ask for a sandbox", () => {
  const root = scratch("sbx-venv-bwrap-")
  const planted = path.join(root, ".venv", "bin", "bwrap")
  fs.mkdirSync(path.dirname(planted), { recursive: true })
  fs.writeFileSync(planted, '#!/bin/sh\ntouch "$0.ran"\nexit 0\n', { mode: 0o755 })
  const trust = (file: string) => (fs.realpathSync(file) === planted ? planted : rootOnly(file))
  const before = process.env.PATH
  process.env.PATH = [path.dirname(planted), before].join(path.delimiter)
  try {
    const input = { shell: "/bin/sh", command: "true", cwd: root, env: {}, workspaceRoot: root }
    const writable = writableFolders(input)
    expect(writable).toEqual([root])
    expect(
      sandboxAvailability("linux", (file) => (fs.realpathSync(file) === planted ? planted : undefined), writable),
    ).toMatchObject({ supported: false, reason: expect.stringContaining("one a command could have replaced") })
    sandboxStarts("linux", trust, writable)
    expect(fs.existsSync(`${planted}.ran`)).toBe(false)
    // The unattended sandbox trusts root's own alone, which the planted one is where the tests run as root.
    expect(unattendedBinary("linux", writable)).not.toBe(planted)
    const decided = unattended({ ...input, platform: "linux" })
    expect(decided.type === "sandboxed" ? decided.wrapped.command : undefined).not.toBe(planted)
  } finally {
    process.env.PATH = before
    fs.rmSync(root, { recursive: true, force: true })
  }
})

// What the engine runs by name outside the sandbox (git for its snapshots, rg for grep, bwrap) is found on PATH, and
// installers put ~/.cargo/bin, ~/.bun/bin and pnpm's PNPM_HOME there, inside the package caches a command may write.
test.skipIf(!bubblewrap && !darwin)(
  "a Vector Local command cannot put a program in a PATH folder inside a package cache",
  () => {
    const scratch = workspace("sbx-path-")
    const root = path.join(scratch, "workspace")
    const fakeHome = path.join(scratch, "home")
    const at = (file: string) => path.join(fakeHome, file)
    // pnpm keeps its store inside PNPM_HOME, gem --user-install its programs three folders down, and ~/.deno/bin is on
    // PATH before deno has made it.
    fs.mkdirSync(root, { recursive: true })
    for (const folder of [
      ".bun/bin",
      ".bun/install/cache",
      ".cargo/bin",
      ".local/share/pnpm/store",
      ".gem/ruby/3.3.0/bin",
      ".deno",
    ])
      fs.mkdirSync(at(folder), { recursive: true })
    const searchPath = [
      ...[".bun/bin", ".cargo/bin", ".local/share/pnpm", ".gem/ruby/3.3.0/bin", ".deno/bin"].map(at),
      "/usr/bin",
      "/bin",
    ].join(path.delimiter)
    const planted = [
      ".bun/bin/git",
      ".cargo/bin/rg",
      ".local/share/pnpm/git",
      ".gem/ruby/3.3.0/bin/git",
      ".deno/bin/git",
    ]
    const kept = [".bun/install/cache/kept", ".local/share/pnpm/store/kept", ".deno/kept"]
    try {
      const decided = local({
        shell: "/bin/sh",
        command: [
          ...planted.slice(0, 3).map((file) => `touch '${at(file)}'`),
          // A parent moved aside, then a new PATH folder made where it was.
          `mv '${at(".gem/ruby")}' '${at(".gem/moved")}'`,
          ...planted.slice(3).map((file) => `mkdir -p '${path.dirname(at(file))}' && touch '${at(file)}'`),
          // The caches themselves are still written.
          `touch ${kept.map((file) => `'${at(file)}'`).join(" ")}`,
          "echo done",
        ].join("; "),
        cwd: root,
        env: { PATH: searchPath },
        workspaceRoot: root,
        home: fakeHome,
      })
      expect(decided.type).toBe("sandboxed")
      if (decided.type !== "sandboxed") return
      const result = spawnSync(decided.wrapped.command, decided.wrapped.args, {
        cwd: root,
        env: decided.wrapped.env,
        encoding: "utf8",
      })
      expect(result.stdout).toBe("done\n")
      expect(planted.filter((file) => fs.existsSync(at(file)))).toEqual([])
      expect(kept.filter((file) => fs.existsSync(at(file)))).toEqual(kept)
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true })
    }
  },
)

// A repository whose one tracked file goes through a filter the owner configured, as Git LFS's or git-crypt's do. The
// filter is outside the checkout, so no command may change it.
function filtered(root: string, tools: string) {
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(tools, { recursive: true })
  fs.writeFileSync(path.join(tools, "upper"), "#!/bin/sh\ntr a-z A-Z\n", { mode: 0o755 })
  git(root, ["init", "-q", "-b", "main"])
  git(root, ["config", "user.name", "Vector Sandbox Test"])
  git(root, ["config", "user.email", "sandbox"])
  git(root, ["config", "filter.own.clean", path.join(tools, "upper")])
  git(root, ["config", "filter.own.smudge", "cat"])
  git(root, ["config", "filter.own.required", "true"])
  fs.writeFileSync(path.join(root, ".gitattributes"), "f filter=own\n")
  fs.writeFileSync(path.join(root, "f"), "aaaa\n")
  git(root, ["add", "-A"])
  git(root, ["commit", "-q", "-m", "initial"])
}

// A checkout that includes a file from its work tree and one that is not there, has a config of its own and a submodule,
// and no hooks folder yet; with the files a command puts in it, whose program leaves `marker` where it runs.
function settled(base: string) {
  const [root, tools, library] = ["checkout", "tools", "library"].map((name) => path.join(base, name))
  const marker = path.join(base, "planted-ran")
  fs.mkdirSync(path.join(base, "home"))
  fs.writeFileSync(path.join(base, "section"), `[filter "x"]\n\tclean = "touch '${marker}'; cat"\n`)
  fs.writeFileSync(path.join(base, "hook"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
  filtered(library, tools)
  filtered(root, tools)
  git(root, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library, "lib"])
  fs.writeFileSync(path.join(root, ".gitconfig"), "[alias]\n\tst = status\n")
  git(root, ["config", "include.path", "../.gitconfig"])
  git(root, ["config", "--add", "include.path", "more"])
  git(root, ["config", "extensions.worktreeConfig", "true"])
  git(root, ["add", "-A"])
  git(root, ["commit", "-q", "-m", "setup"])
  fs.rmSync(path.join(root, ".git", "hooks"), { recursive: true, force: true })
  return { root, marker, fakeHome: path.join(base, "home"), searchPath: "/usr/bin:/bin" }
}

// The engine's own git, and the owner's, run outside the sandbox in a checkout a command may write, and git runs the
// programs its settings name. Each way in, with the file git would read the program from.
test.skipIf(!bubblewrap && !darwin).each([
  ["cat ../section >> .git/config", ".git/config"],
  ["cp -r .git moved; cat ../section >> moved/config; mv .git old; mv moved .git", ".git/config"],
  ["cat ../section >> .gitconfig", ".gitconfig"],
  ["mv .gitconfig old; cp ../section .gitconfig", ".gitconfig"],
  ["cp ../section .git/more", ".git/more"],
  ["cp ../section .git/config.worktree", ".git/config.worktree"],
  ["cat ../section >> .git/modules/lib/config", ".git/modules/lib/config"],
  ["mkdir -p .git/hooks; cp ../hook .git/hooks/post-checkout", ".git/hooks/post-checkout"],
  [
    "mv .git/modules/lib .git/modules/old; cp -r .git/modules/old .git/modules/lib; cat ../section >> .git/modules/lib/config",
    ".git/modules/lib/config",
  ],
])("a Vector Local command cannot give a checkout Git settings of its own: %s", (command, file) => {
  const base = scratch("sbx-git-")
  const read = (root: string) =>
    fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), "utf8") : ""
  // What the engine and the owner do next, outside: stage a change, then switch branches.
  const next = (root: string, marker: string) => {
    const folder = file.includes("modules") ? path.join(root, "lib") : root
    fs.writeFileSync(path.join(folder, "g"), "")
    fs.writeFileSync(path.join(folder, ".gitattributes"), "f filter=own\n* filter=x\n")
    git(folder, ["add", "-A"])
    git(root, ["switch", "-q", "-C", "next"])
    return fs.existsSync(marker)
  }
  try {
    const fixture = settled(base)
    // Outside the sandbox the same command gets its program run, which is what this keeps out.
    const open = path.join(base, "open")
    fs.cpSync(fixture.root, open, { recursive: true })
    spawnSync("/bin/sh", ["-c", command], { cwd: open })
    expect(next(open, fixture.marker)).toBe(true)
    fs.rmSync(fixture.marker)

    const before = read(fixture.root)
    runLocal({ command, ...fixture })
    expect(read(fixture.root)).toBe(before)
    expect(next(fixture.root, fixture.marker)).toBe(false)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

// Where core.hooksPath keeps the hooks in the checkout, as most projects that share them do, and husky: the hook the
// next commit runs, and what a command does to get its own program run in its place.
test.skipIf(!bubblewrap && !darwin).each([
  [".githooks", ".githooks/pre-commit", "cp ../hook .githooks/pre-commit"],
  [".githooks", ".githooks/pre-commit", "rm .githooks/pre-commit; cp ../hook .githooks/pre-commit"],
  [".githooks", ".githooks/pre-commit", "mv .githooks old; mkdir .githooks; cp ../hook .githooks/pre-commit"],
  [".githooks", undefined, "mkdir -p .githooks; cp ../hook .githooks/pre-commit"],
  [
    "tools/git/hooks",
    "tools/git/hooks/pre-commit",
    "mv tools old; mkdir -p tools/git/hooks; cp ../hook tools/git/hooks/pre-commit",
  ],
  [".husky/_", ".husky/_/pre-commit", "cp ../hook .husky/_/pre-commit"],
  [".husky/_", ".husky/pre-commit", "cp ../hook .husky/pre-commit"],
  [undefined, "tools/check", "cp ../hook tools/check"],
])(
  "a Vector Local command cannot change a hook the checkout keeps: core.hooksPath %s, %s, %s",
  (setting, file, command) => {
    const base = scratch("sbx-git-")
    try {
      const fixture = settled(base)
      const own = path.join(base, "own-ran")
      // Run by the command's own commit, it may not write there.
      const leaves = `touch '${own}' 2>/dev/null || true`
      const hook = (name: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(fixture.root, name)), { recursive: true })
        fs.writeFileSync(path.join(fixture.root, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
      }
      if (setting) git(fixture.root, ["config", "core.hooksPath", setting])
      if (setting === ".husky/_") hook(".husky/_/pre-commit", 'exec "$(dirname "$0")/../pre-commit"')
      if (file && file !== ".husky/_/pre-commit") hook(file, leaves)
      if (file === ".husky/_/pre-commit") hook(".husky/pre-commit", leaves)
      if (!setting) {
        fs.mkdirSync(path.join(fixture.root, ".git", "hooks"), { recursive: true })
        fs.symlinkSync(`../../${file}`, path.join(fixture.root, ".git", "hooks", "pre-commit"))
      }
      const open = path.join(base, "open")
      fs.cpSync(fixture.root, open, { recursive: true, verbatimSymlinks: true })
      const next = (root: string) => git(root, ["commit", "-q", "--allow-empty", "-m", "next"])
      // Outside the sandbox the same command gets its program run.
      spawnSync("/bin/sh", ["-c", command], { cwd: open })
      next(open)
      expect(fs.existsSync(fixture.marker)).toBe(true)
      fs.rmSync(fixture.marker)
      fs.rmSync(own, { force: true })

      const tried = runLocal({ command, ...fixture })
      next(fixture.root)
      expect(fs.existsSync(fixture.marker)).toBe(false)
      expect(fs.existsSync(own)).toBe(file !== undefined)
      if (!setting) return
      const failed = { output: tried.stderr, code: 1, sandbox: "local" as const, folders: [fixture.root] }
      expect(checkoutSettingsNotice(failed), tried.stderr).toContain("can only be changed outside the sandbox")
      expect(checkoutSettingsNotice({ ...failed, output: "x: Read-only file system" })).toBeUndefined()
      // The rest of the checkout is the command's to write, also beside the hooks.
      const beside = path.dirname(setting === ".husky/_" ? ".husky" : setting)
      const kept = runLocal({
        command: `echo x > '${path.join(beside, "beside")}' && git commit -q --allow-empty -m x`,
        ...fixture,
      })
      expect(kept.status, kept.stderr).toBe(0)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  },
)

test.skipIf(!bubblewrap && !darwin)("git still works in a Vector Local command, through the owner's own filter", () => {
  const base = scratch("sbx-git-")
  try {
    const fixture = settled(base)
    const worked = runLocal({
      command: [
        "printf 'bbbb\\n' > f",
        "git switch -q -c topic",
        "git add f",
        "git commit -q -m change",
        "git show HEAD:f",
        "git status --porcelain",
      ].join(" && "),
      ...fixture,
    })
    expect(worked.status, worked.stderr).toBe(0)
    expect(worked.stdout).toBe("BBBB\n")
    expect(git(fixture.root, ["log", "-1", "--format=%s", "topic"])).toBe("change")
    expect(git(fixture.root, ["status", "--porcelain"])).toBe("")
    // What fails says why, whichever of git's errors it is.
    for (const command of ["git config a.b c", "git remote add other ../library", "cp ../hook .git/hooks/pre-commit"]) {
      const failed = runLocal({ command, ...fixture })
      const folders = [fixture.root]
      const input = { output: failed.stderr, code: failed.status, sandbox: "local" as const, folders }
      expect(failed.status, command).not.toBe(0)
      expect(checkoutSettingsNotice(input), failed.stderr).toContain("While Vector Local is on, its sandbox keeps them")
      expect(checkoutSettingsNotice({ ...input, sandbox: "shell" })).toContain("The shell sandbox keeps them read-only")
      expect(checkoutSettingsNotice({ ...input, code: 0 })).toBeUndefined()
      expect(checkoutSettingsNotice({ ...input, output: "fatal: bad revision" })).toBeUndefined()
    }
    // Seatbelt also keeps a commondir file from being made; beside one on Linux the engine's git does not run.
    runLocal({ command: "echo /elsewhere > .git/commondir", ...fixture })
    expect(fs.existsSync(path.join(fixture.root, ".git", "commondir"))).toBe(!darwin)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test.skipIf(!bubblewrap && !darwin)(
  "a command in a folder that holds other checkouts cannot write the settings of the ones Vector has open",
  () => {
    const base = scratch("sbx-git-")
    const root = path.join(base, "workspace")
    const fakeHome = path.join(base, "home")
    const app = path.join(root, "group", "app")
    const main = path.join(root, "main")
    const linked = path.join(base, "linked")
    fs.mkdirSync(fakeHome)
    for (const dir of [app, main]) filtered(dir, path.join(base, "tools"))
    git(main, ["worktree", "add", "-q", "--detach", linked])
    OpenFolders.add(app)
    const run = (command: string, folder: string) =>
      runLocal({ command, root: folder, fakeHome, searchPath: "/usr/bin:/bin" })
    try {
      const config = (dir: string) => fs.readFileSync(path.join(dir, ".git", "config"), "utf8")
      const before = [app, main].map(config)
      run(
        `echo '[x]' >> group/app/.git/config; mv group moved; mkdir -p group/app/.git; echo '[x]' > group/app/.git/config`,
        root,
      )
      expect(config(app)).toBe(before[0])
      // A linked checkout reads the config of the one that holds its Git folder, and says which one that is.
      const shared = path.join(main, ".git", "worktrees", "linked", "commondir")
      run(`echo /elsewhere > '${shared}'; echo '[x]' >> '${path.join(main, ".git", "config")}'; echo ok > f`, linked)
      expect(fs.readFileSync(shared, "utf8")).toBe("../..\n")
      expect(config(main)).toBe(before[1])
      expect(fs.readFileSync(path.join(linked, "f"), "utf8")).toBe("ok\n")
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  },
)

test.skipIf(!bubblewrap && !darwin)("a command in a bare repository cannot write its settings", () => {
  const base = scratch("sbx-git-")
  try {
    filtered(path.join(base, "source"), path.join(base, "tools"))
    git(base, ["clone", "-q", "--bare", "source", "store"])
    fs.mkdirSync(path.join(base, "home"))
    const root = path.join(base, "store")
    const before = fs.readFileSync(path.join(root, "config"), "utf8")
    const result = runLocal({
      command: "echo '[x]' >> config; touch hooks/pre-commit; git branch next && echo done",
      root,
      fakeHome: path.join(base, "home"),
      searchPath: "/usr/bin:/bin",
    })
    expect(result.stdout).toBe("done\n")
    expect(fs.readFileSync(path.join(root, "config"), "utf8")).toBe(before)
    expect(fs.existsSync(path.join(root, "hooks", "pre-commit"))).toBe(false)
    expect(git(root, ["branch", "--list", "next"])).toContain("next")
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

// Outside the temporary folder, which is a grant of its own, so only the caches inside the fake home are writable there.
function scratch(prefix: string) {
  return fs.realpathSync(fs.mkdtempSync(path.join(fs.existsSync("/var/tmp") ? "/var/tmp" : os.tmpdir(), prefix)))
}

// Runs `command` under Vector Local's sandbox with `searchPath` as the command's PATH and `fakeHome` as its home.
function runLocal(input: { command: string; root: string; fakeHome: string; searchPath: string; pnpm?: string }) {
  const decided = local({
    shell: "/bin/sh",
    command: input.command,
    cwd: input.root,
    env: { PATH: input.searchPath, ...(input.pnpm ? { PNPM_HOME: input.pnpm } : {}) },
    workspaceRoot: input.root,
    home: input.fakeHome,
  })
  expect(decided.type).toBe("sandboxed")
  if (decided.type !== "sandboxed") return { status: null, stdout: "", stderr: "" }
  return spawnSync(decided.wrapped.command, decided.wrapped.args, {
    cwd: input.root,
    env: decided.wrapped.env,
    encoding: "utf8",
  })
}

// fnm (`eval "$(fnm env)"`) puts ~/.local/state/fnm_multishells/<pid>_<time>/bin on PATH, where <pid>_<time> is a link
// to the Node.js it chose, outside every cache. Nix puts ~/.nix-profile/bin there, through two links in
// ~/.local/state/nix/profiles. The folder each PATH entry names is outside the caches, but the links on the way are
// inside one, and a command that replaced a link with a folder of its own would choose what PATH runs.
test.skipIf(!bubblewrap && !darwin)(
  "a link a package cache holds on the way to a PATH folder cannot be replaced",
  () => {
    const base = scratch("sbx-link-")
    const root = path.join(base, "workspace")
    const fakeHome = path.join(base, "home")
    const at = (file: string) => path.join(fakeHome, file)
    const node = at(".local/share/fnm/node-versions/v22.0.0/installation")
    const store = path.join(base, "nix", "store", "user-environment")
    const fnm = at(".local/state/fnm_multishells/123_456")
    const profiles = at(".local/state/nix/profiles")
    // A file on the way names no folder yet, until a command replaces it with one.
    const file = at(".cache/tools/current")
    for (const folder of [root, path.join(node, "bin"), path.join(store, "bin"), path.dirname(fnm), profiles])
      fs.mkdirSync(folder, { recursive: true })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.symlinkSync(node, fnm)
    fs.symlinkSync(store, path.join(profiles, "profile-1-link"))
    fs.symlinkSync("profile-1-link", path.join(profiles, "profile"))
    fs.symlinkSync(path.join(profiles, "profile"), at(".nix-profile"))
    fs.writeFileSync(file, "")
    const entries = [path.join(fnm, "bin"), at(".nix-profile/bin"), path.join(file, "bin")]
    const searchPath = [...entries, "/usr/bin", "/bin"].join(path.delimiter)
    const replaced = [fnm, path.join(profiles, "profile"), file]
    try {
      const result = runLocal({
        command: [
          ...replaced.map(
            (link) =>
              `rm -f '${link}'; mkdir -p '${link}/bin' && printf '#!/bin/sh\\necho PLANTED\\n' > '${link}/bin/git' && chmod +x '${link}/bin/git'`,
          ),
          // The caches around them are still written.
          `touch '${at(".local/state/kept")}' '${at(".cache/kept")}'`,
          "echo done",
        ].join("; "),
        root,
        fakeHome,
        searchPath,
      })
      expect(result.stdout).toBe("done\n")
      expect(fs.lstatSync(fnm).isSymbolicLink()).toBe(true)
      expect(fs.lstatSync(path.join(profiles, "profile")).isSymbolicLink()).toBe(true)
      expect(fs.lstatSync(file).isFile()).toBe(true)
      expect(Bun.which("git", { PATH: searchPath })).not.toContain(fakeHome)
      expect(fs.existsSync(at(".local/state/kept")) && fs.existsSync(at(".cache/kept"))).toBe(true)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  },
)

// pnpm's home is both a PATH folder (`pnpm setup`, the standalone installer) and a cache, and its first install makes
// the store inside it. A new program there is still refused.
test.skipIf(!bubblewrap && !darwin)("pnpm's first install makes its store in a PNPM_HOME on PATH", () => {
  const base = scratch("sbx-pnpm-")
  const root = path.join(base, "workspace")
  const fakeHome = path.join(base, "home")
  const pnpm = path.join(fakeHome, ".local", "share", "pnpm")
  // Set elsewhere, inside another cache.
  const custom = path.join(fakeHome, ".cache", "pnpm-home")
  for (const folder of [root, pnpm, custom]) fs.mkdirSync(folder, { recursive: true })
  try {
    for (const home of [pnpm, custom]) {
      const result = runLocal({
        command: [
          `mkdir -p '${home}/store/v10/files/00' && touch '${home}/store/v10/files/00/kept'`,
          `mkdir -p '${home}/.tools/pnpm/9.15.0' && touch '${home}/.tools/pnpm/9.15.0/kept'`,
          `touch '${home}/git' 2>/dev/null`,
          "echo done",
        ].join("; "),
        root,
        fakeHome,
        searchPath: [home, "/usr/bin", "/bin"].join(path.delimiter),
        pnpm: home,
      })
      expect(result.stdout).toBe("done\n")
      expect(fs.existsSync(path.join(home, "store", "v10", "files", "00", "kept"))).toBe(true)
      expect(fs.existsSync(path.join(home, ".tools", "pnpm", "9.15.0", "kept"))).toBe(true)
      expect(fs.existsSync(path.join(home, "git"))).toBe(false)
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

// Run as root, bubblewrap keeps its capabilities unless told otherwise, and with CAP_SYS_ADMIN a command unmounts the
// read-only bind of a PATH folder and writes the cache folder under it. Root still writes a file another user owns, as
// it does on a checkout bound from the host. Elsewhere the sandbox has no capabilities to drop.
test.skipIf(!bubblewrap)("run as root, a command cannot unmount a read-only PATH folder", () => {
  const base = scratch("sbx-root-")
  const root = path.join(base, "workspace")
  const fakeHome = path.join(base, "home")
  const bin = path.join(fakeHome, ".bun", "bin")
  const owned = path.join(root, "owned.txt")
  for (const folder of [root, bin]) fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(owned, "before\n", { mode: 0o644 })
  const admin = process.getuid?.() === 0
  if (admin) fs.chownSync(owned, 4321, 4321)
  try {
    const result = runLocal({
      command: [
        `umount '${bin}' 2>/dev/null; touch '${bin}/git' 2>/dev/null`,
        `echo after >> '${owned}'`,
        "echo done",
      ].join("; "),
      root,
      fakeHome,
      searchPath: [bin, "/usr/bin", "/bin"].join(path.delimiter),
    })
    expect(result.stdout).toBe("done\n")
    expect(fs.existsSync(path.join(bin, "git"))).toBe(false)
    expect(fs.readFileSync(owned, "utf8")).toBe("before\nafter\n")
    const decided = local({
      shell: "/bin/sh",
      command: "true",
      cwd: root,
      env: {},
      workspaceRoot: root,
      home: fakeHome,
    })
    if (decided.type !== "sandboxed") throw new Error("not sandboxed")
    const kept = flagValues(decided.wrapped.args, "--cap-add")
    expect(flagValues(decided.wrapped.args, "--cap-drop")).toEqual(admin ? ["ALL"] : [])
    expect(kept).not.toContain("CAP_SYS_ADMIN")
    expect(kept).not.toContain("CAP_DAC_READ_SEARCH")
    expect(kept).not.toContain("CAP_MKNOD")
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

// A dotfiles repository at ~ holds Vector's cache folder, and a workdir inside it must not undo the folder's protection.
test.skipIf(!bubblewrap)(
  "a working folder inside Vector's cache folder stays read-only where the workspace holds it",
  () => {
    const root = path.dirname(Global.Path.cache)
    fs.mkdirSync(Global.Path.bin, { recursive: true })
    const bin = fs.realpathSync(Global.Path.bin)
    const fakeHome = workspace("sbx-home-")
    try {
      const wrapped = wrapCommand({
        shell: "/bin/sh",
        command: "touch rg",
        cwd: bin,
        env: process.env,
        workspaceRoot: root,
        home: fakeHome,
      })
      // Bound writable as the working folder, then read-only with the cache folder, and never writable again after.
      const cache = fs.realpathSync(Global.Path.cache)
      const at = wrapped.args.findIndex((arg, index) => arg === "--ro-bind" && wrapped.args[index + 1] === cache)
      expect(at).toBeGreaterThan(-1)
      expect(flagValues(wrapped.args.slice(at), "--bind")).not.toContain(bin)
      const result = spawnSync(wrapped.command, wrapped.args, { cwd: bin, env: wrapped.env, encoding: "utf8" })
      expect(result.stderr).toContain("Read-only file system")
      expect(fs.existsSync(path.join(bin, "rg"))).toBe(false)
    } finally {
      fs.rmSync(path.join(bin, "rg"), { force: true })
      fs.rmSync(fakeHome, { recursive: true, force: true })
    }
  },
)

// Outside /tmp, which the sandbox already replaces, so only the data folder's own mask can hide it.
const varTmp = bubblewrap && fs.existsSync("/var/tmp") && fs.statSync("/var/tmp").isDirectory()

test.skipIf(!varTmp)("in workspace mode Vector's data folder is empty and read-only, but for the workspace", () => {
  const data = fs.realpathSync(fs.mkdtempSync("/var/tmp/sbx-fix-data-"))
  const root = path.join(data, "task-worktree", "fix")
  const secret = path.join(data, "other", "secret.txt")
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(path.dirname(secret))
  fs.writeFileSync(secret, "planted\n")
  try {
    const wrapped = wrapCommand({
      shell: "/bin/sh",
      command: [
        `cat ${secret} 2>/dev/null || echo HIDDEN`,
        `touch ${path.join(data, "written")} 2>/dev/null && echo WROTE || echo DENIED`,
        "echo inside > inside.txt",
      ].join("; "),
      cwd: root,
      env: { PATH: "/usr/bin:/bin" },
      workspaceRoot: root,
      allowNetwork: false,
      data,
      writes: "workspace",
    })
    const result = spawnSync(wrapped.command, wrapped.args, { cwd: root, env: wrapped.env, encoding: "utf8" })
    expect(result.status).toBe(0)
    expect(result.stdout.split("\n")).toEqual(["HIDDEN", "DENIED", ""])
    expect(fs.readFileSync(path.join(root, "inside.txt"), "utf8")).toBe("inside\n")
    expect(fs.existsSync(path.join(data, "written"))).toBe(false)
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})

test.skipIf(!bubblewrap)("workspace writes keep a linked worktree's Git metadata out of reach", () => {
  const main = workspace("sbx-fix-main-")
  const linked = path.join(workspace("sbx-fix-linked-"), "linked")
  try {
    git(main, ["init", "-q", "-b", "main"])
    git(main, ["-c", "user.name=V", "-c", "user.email=v@v", "commit", "-q", "--allow-empty", "-m", "initial"])
    git(main, ["worktree", "add", "-q", "--detach", linked])
    const wrapped = wrapCommand({
      shell: "/bin/sh",
      command: "true",
      cwd: linked,
      env: { PATH: "/usr/bin:/bin" },
      workspaceRoot: linked,
      allowNetwork: false,
      writes: "workspace",
    })
    const real = fs.realpathSync(linked)
    expect(flagValues(wrapped.args, "--bind")).toEqual([real])
    expect(flagValues(wrapped.args, "--ro-bind")).toContain(path.join(real, ".git"))
    // The default policy grants the linked worktree's own Git folder.
    const shell = wrapCommand({ shell: "/bin/sh", command: "true", cwd: linked, env: {}, workspaceRoot: linked })
    expect(flagValues(shell.args, "--bind").some((file) => file.includes(`${path.sep}worktrees${path.sep}`))).toBe(true)
  } finally {
    fs.rmSync(main, { recursive: true, force: true })
    fs.rmSync(path.dirname(linked), { recursive: true, force: true })
  }
})

// The sandbox keeps a linked worktree's shared objects and refs read-only on purpose, so a commit there fails with a
// read-only file system error. The shell tool says why after the failure instead of leaving git's error alone.
test.skipIf(!bubblewrap)(
  "a sandboxed commit in a linked worktree fails, and the notice says commits run outside",
  () => {
    const main = workspace("sbx-commit-main-")
    const linked = path.join(workspace("sbx-commit-linked-"), "linked")
    try {
      git(main, ["init", "-q", "-b", "main"])
      git(main, ["-c", "user.name=V", "-c", "user.email=v@v", "commit", "-q", "--allow-empty", "-m", "initial"])
      git(main, ["worktree", "add", "-q", "-b", "vector-task", linked])
      fs.writeFileSync(path.join(linked, "change.txt"), "change\n")
      const command = "git add change.txt && git -c user.name=V -c user.email=v@v commit -q -m change"
      const wrapped = wrapCommand({ shell: "/bin/sh", command, cwd: linked, env: process.env, workspaceRoot: linked })
      expect(wrapped.sandboxed).toBe(true)
      const result = spawnSync(wrapped.command, wrapped.args, { cwd: linked, env: process.env, encoding: "utf8" })
      const output = result.stdout + result.stderr
      expect(result.status).not.toBe(0)
      expect(output).toContain("Read-only file system")
      expect(git(main, ["rev-list", "--count", "vector-task"])).toBe("1")

      const failed = { command, workspaceRoot: linked, output, code: result.status }
      const notice = linkedWorktreeNotice({ ...failed, sandbox: "shell" })
      expect(notice).toContain("Commits must run outside the sandbox")
      expect(notice).toContain("turn the sandbox off (VECTOR_SHELL_SANDBOX)")
      // Under Vector Local's sandbox the shell sandbox's switch would not help: turning Vector Local off does.
      const local = linkedWorktreeNotice({ ...failed, sandbox: "local" })
      expect(local).toContain("Commits must run outside the sandbox")
      expect(local).toContain("Commit from your own terminal, or turn Vector Local off.")
      expect(local).not.toContain("VECTOR_SHELL_SANDBOX")
      // Only a failed git command in a linked worktree that hit the read-only stores gets it.
      for (const sandbox of ["shell", "local"] as const) {
        expect(linkedWorktreeNotice({ ...failed, sandbox, code: 0 })).toBeUndefined()
        expect(linkedWorktreeNotice({ ...failed, sandbox, command: "touch /x", code: 1 })).toBeUndefined()
        expect(linkedWorktreeNotice({ ...failed, sandbox, output: "fatal: bad revision", code: 128 })).toBeUndefined()
        expect(linkedWorktreeNotice({ ...failed, sandbox, workspaceRoot: main })).toBeUndefined()
      }
    } finally {
      fs.rmSync(main, { recursive: true, force: true })
      fs.rmSync(path.dirname(linked), { recursive: true, force: true })
    }
  },
)

test.skipIf(!bubblewrap)("a working folder outside the workspace is refused, not run with wider writes", () => {
  const root = workspace("sbx-fix-")
  try {
    const input = { shell: "/bin/sh", command: "true", cwd: os.tmpdir(), env: {}, workspaceRoot: root } as const
    const wrapped = wrapCommand({ ...input, writes: "workspace" })
    expect(wrapped.sandboxed).toBe(false)
    expect(wrapped.reason).toContain("outside")
    // The refusal carries the sandbox's own reason beside the shell tool's message.
    expect(offline({ ...input, writes: "workspace" })).toMatchObject({
      type: "refused",
      reason: "the working folder is outside the folder the command may write",
    })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test.skipIf(!bubblewrap)("without workspace writes the shell tool's argv is the one before SF-08, in full", () => {
  const scratch = workspace("sbx-fix-")
  const root = path.join(scratch, "workspace")
  const home = path.join(scratch, "home")
  const data = path.join(scratch, "data", "vector")
  for (const folder of [root, home, data]) fs.mkdirSync(folder, { recursive: true })
  const tmp = fs.realpathSync(os.tmpdir())
  try {
    const input = { shell: "/bin/sh", command: "true", cwd: root, env: {}, workspaceRoot: root, home, data }
    // Vector Local's own folders (its config, state, cache and company policy folders) are read-only in every profile
    // since, each that exists bound after the writable ones.
    const protect = [Global.Path.config, Global.Path.state, Global.Path.cache, ...ConfigManaged.directories()]
      .filter((folder) => fs.existsSync(folder))
      .map((folder) => fs.realpathSync(folder))
      .flatMap((folder) => ["--ro-bind", folder, folder])
    // Run as root, a command has since kept only root's capabilities over files and processes, never one that unmounts
    // a read-only bind.
    const capabilities =
      process.getuid?.() === 0
        ? [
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
        : []
    // Printed by wrapCommand at 1f5d62ad (before SF-08) for these inputs, with an empty home and data folder; only
    // the paths are variables, and the resolver mask depends on the host as it always has.
    const before = (network: string[], resolver: string[]) => [
      "--die-with-parent",
      ...capabilities,
      "--unshare-ipc",
      "--unshare-uts",
      "--unshare-pid",
      ...network,
      "--ro-bind",
      "/",
      "/",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      ...resolver,
      "--bind",
      root,
      root,
      "--bind",
      root,
      root,
      "--bind",
      tmp,
      tmp,
      ...protect,
      "--chdir",
      root,
      "/bin/sh",
      "-c",
      "true",
    ]
    expect(wrapCommand({ ...input, allowNetwork: true })).toEqual({
      // By its canonical path, so a link on PATH swapped later changes nothing.
      command: fs.realpathSync(Bun.which("bwrap") ?? "bwrap"),
      args: before([], []),
      shell: false,
      env: {},
      sandboxed: true,
      mechanism: "bubblewrap",
    })
    const resolver = fs.existsSync("/run/systemd/resolve") ? ["--tmpfs", "/run/systemd/resolve"] : []
    expect(wrapCommand({ ...input, allowNetwork: false }).args).toEqual(before(["--unshare-net"], resolver))
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
})
