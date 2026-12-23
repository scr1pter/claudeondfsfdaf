import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { AppProcess } from "@vectordevai/core/process"
import { refusal, gitEnvironment } from "@vectordevai/core/git"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Global } from "@vectordevai/core/global"
import { WorkTree } from "@vectordevai/core/util/work-tree"
import { Effect, Layer, Context, Stream } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { lstatSync } from "fs"
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "fs/promises"
import path from "path"

// These run against the user's own repository, so leave line-ending and symlink settings to their git config. Forcing
// core.autocrlf=false on Git for Windows (installer default autocrlf=true) makes every CRLF line look rewritten and
// commits CRLF blobs; the snapshot store sets its own config on its private git dir.
const cfg = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.longpaths=true",
  "-c",
  "core.quotepath=false",
] as const

const out = (result: { text(): string }) => result.text().trim()
const nuls = (text: string) => text.split("\0").filter(Boolean)
const fail = (err: unknown) =>
  ({
    exitCode: 1,
    text: () => "",
    stdout: Buffer.alloc(0),
    stderr: Buffer.from(err instanceof Error ? err.message : String(err)),
    truncated: false,
  }) satisfies Result

export type Kind = "added" | "deleted" | "modified"

export type Base = {
  readonly name: string
  readonly ref: string
}

export type Item = {
  readonly file: string
  readonly code: string
  readonly status: Kind
}

export type Stat = {
  readonly file: string
  readonly additions: number
  readonly deletions: number
}

export type Patch = {
  readonly text: string
  readonly truncated: boolean
}

export interface PatchOptions {
  readonly context?: number
  readonly maxOutputBytes?: number
}

export interface Result {
  readonly exitCode: number
  readonly text: () => string
  readonly stdout: Buffer
  readonly stderr: Buffer
  readonly truncated: boolean
}

export interface Options {
  readonly cwd: string
  readonly env?: Record<string, string>
  readonly maxOutputBytes?: number
  readonly stdin?: ChildProcess.CommandInput
}

export interface Interface {
  readonly run: (args: string[], opts: Options) => Effect.Effect<Result>
  readonly branch: (cwd: string) => Effect.Effect<string | undefined>
  readonly prefix: (cwd: string) => Effect.Effect<string>
  readonly defaultBranch: (cwd: string) => Effect.Effect<Base | undefined>
  readonly hasHead: (cwd: string) => Effect.Effect<boolean>
  readonly mergeBase: (cwd: string, base: string, head?: string) => Effect.Effect<string | undefined>
  readonly show: (cwd: string, ref: string, file: string, prefix?: string) => Effect.Effect<string>
  readonly status: (cwd: string) => Effect.Effect<Item[]>
  readonly diff: (cwd: string, ref: string) => Effect.Effect<Item[]>
  readonly stats: (cwd: string, ref: string) => Effect.Effect<Stat[]>
  readonly patch: (cwd: string, ref: string, file: string, options?: PatchOptions) => Effect.Effect<Patch>
  readonly patchAll: (cwd: string, ref: string, options?: PatchOptions) => Effect.Effect<Patch>
  readonly patchUntracked: (cwd: string, file: string, options?: PatchOptions) => Effect.Effect<Patch>
  readonly statUntracked: (cwd: string, file: string) => Effect.Effect<Stat | undefined>
  readonly applyPatch: (cwd: string, patch: string) => Effect.Effect<Result>
}

const kind = (code: string): Kind => {
  if (code === "??") return "added"
  if (code.includes("U")) return "modified"
  if (code.includes("A") && !code.includes("D")) return "added"
  if (code.includes("D") && !code.includes("A")) return "deleted"
  return "modified"
}

export class Service extends Context.Service<Service, Interface>()("@vector/Git") {}

/**
 * Stages `files`, as `git ls-files -z` lists them in `cwd`, as `git add -A` does and through the same filters, but looks
 * inside no repository among them (core git-guard.ts): of one it takes the commit it is at.
 */
export const stage = Effect.fn("Git.stage")(function* (
  git: Pick<Interface, "run">,
  files: readonly string[],
  opts: Omit<Options, "stdin">,
) {
  const listed = new Set(files)
  // git lists a repository no index holds yet with a slash at its end.
  const names = Array.from(new Set(files.map((file) => file.replace(/\/$/, ""))))
  const at = (file: string) => {
    try {
      return lstatSync(path.join(opts.cwd, file))
    } catch {
      return undefined
    }
  }
  const links = new Map<string, boolean>()
  const beyondLink = (file: string): boolean => {
    const folder = path.dirname(file)
    if (folder === ".") return false
    const known = links.get(folder)
    if (known !== undefined) return known
    const found = at(folder)?.isSymbolicLink() || beyondLink(folder)
    links.set(folder, found)
    return found
  }
  const folders = names.filter((file) => listed.has(file) && at(file)?.isDirectory())
  const held = folders.length
    ? GitGuard.submodules((yield* git.run(["ls-files", "--stage", "-z"], opts)).text()).map((item) => item.file)
    : []
  const update = (args: string[], list: readonly string[]) =>
    git.run(["update-index", ...args, "-z", "--stdin"], {
      ...opts,
      stdin: Stream.make(Buffer.from(list.map((file) => `${file}\0`).join(""))),
    })
  // Updating the index takes no file that has become a folder, and none whose own folder has become a link. Such a
  // folder's own files are listed, unless it is a repository.
  const replaced = new Set(folders.filter((file) => !held.includes(file)))
  const gone = names.filter((file) => replaced.has(file) || beyondLink(file))
  const removed = gone.length ? yield* update(["--force-remove"], gone) : undefined
  if (removed && removed.exitCode !== 0) return removed
  return yield* update(
    ["--add", "--remove", "--replace"],
    names.filter((file) => !beyondLink(file) && (!replaced.has(file) || at(path.join(file, ".git")))),
  )
})

/**
 * Runs `use` with the environment in which git works in the submodule checked out at `top` without reading its config,
 * attributes or hooks, which a command may have written (core git-guard.ts): `gitFolder` and `top` by name, and for
 * everything a checkout shares, a folder of Vector's own that no command in the sandbox may write. That one has empty
 * settings and links to the submodule's objects and refs.
 */
export function withoutSettings<A, E, R>(
  input: { readonly top: string; readonly gitFolder: string },
  use: (env: Record<string, string>) => Effect.Effect<A, E, R>,
) {
  const attempt = <T>(run: () => Promise<T>) =>
    Effect.tryPromise({ try: run, catch: (error) => (error instanceof Error ? error : new Error(String(error))) })
  return Effect.acquireUseRelease(
    attempt(async () => {
      await mkdir(Global.Path.state, { recursive: true })
      return mkdtemp(path.join(Global.Path.state, "submodule-"))
    }),
    (folder) =>
      attempt(async () => {
        const shared = WorkTree.sharedFolder(input.gitFolder) ?? input.gitFolder
        for (const name of ["objects", "refs"])
          await symlink(path.join(shared, name), path.join(folder, name), "junction")
        for (const name of ["packed-refs", "shallow"])
          await copyFile(path.join(shared, name), path.join(folder, name)).catch(() => undefined)
        const config = await readFile(path.join(shared, "config"), "utf8").catch(() => "")
        // Of the config, git has to know only what the file system can do, how lines end and how objects are named. None
        // of these names a program or a file.
        const plain =
          config.match(
            /^[ \t]*(?:filemode|symlinks|ignorecase|precomposeunicode|longpaths|autocrlf|eol)[ \t]*=[ \t]*\w+[ \t]*$/gim,
          ) ?? []
        const sha256 = /^[ \t]*objectformat[ \t]*=[ \t]*sha256\b/im.test(config)
        await writeFile(
          path.join(folder, "config"),
          [
            "[core]",
            `repositoryformatversion = ${sha256 ? 1 : 0}`,
            ...plain,
            ...(sha256 ? ["[extensions]", "objectformat = sha256"] : []),
            "",
          ].join("\n"),
        )
      }).pipe(Effect.andThen(use({ GIT_DIR: input.gitFolder, GIT_COMMON_DIR: folder, GIT_WORK_TREE: input.top }))),
    // The links go, not what they lead to.
    (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true }).catch(() => undefined)),
  )
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const appProcess = yield* AppProcess.Service
    const encoder = new TextEncoder()
    const stdin = (text: string) => Stream.make(encoder.encode(text))

    // Every git command the engine runs itself goes through here, so with Vector Local on one that connects (a review's
    // fetch of a pull request, the GitHub handler's fetches and pushes) is decided on each remote it would reach before
    // git starts, and with Web access None git may use only file remotes.
    const run = Effect.fn("Git.run")(
      function* (args: string[], opts: Options) {
        const query = (more: string[]) =>
          appProcess
            .run(ChildProcess.make("git", more, { cwd: opts.cwd, env: opts.env, extendEnv: true, stdin: "ignore" }))
            .pipe(
              Effect.map((result) => (result.exitCode === 0 ? result.stdout.toString("utf8") : "")),
              Effect.catch(() => Effect.succeed("")),
            )
        const refused = yield* refusal([...cfg, ...args], query)
        if (refused) return { ...fail(new Error(refused)), exitCode: 128 } satisfies Result
        const local = gitEnvironment()
        const result = yield* appProcess.run(
          ChildProcess.make("git", [...cfg, ...args], {
            cwd: opts.cwd,
            env: local ? { ...opts.env, ...local } : opts.env,
            extendEnv: true,
            stdin: opts.stdin ?? "ignore",
            stdout: "pipe",
            stderr: "pipe",
          }),
          { maxOutputBytes: opts.maxOutputBytes },
        )
        return {
          exitCode: result.exitCode,
          text: () => result.stdout.toString("utf8"),
          stdout: result.stdout,
          stderr: result.stderr,
          truncated: result.stdoutTruncated || result.stderrTruncated,
        } satisfies Result
      },
      Effect.catch((err) => Effect.succeed(fail(err))),
    )

    const text = Effect.fn("Git.text")(function* (args: string[], opts: Options) {
      return (yield* run(args, opts)).text()
    })

    const lines = Effect.fn("Git.lines")(function* (args: string[], opts: Options) {
      return (yield* text(args, opts))
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean)
    })

    const refs = Effect.fnUntraced(function* (cwd: string) {
      return yield* lines(["for-each-ref", "--format=%(refname:short)", "refs/heads"], { cwd })
    })

    const configured = Effect.fnUntraced(function* (cwd: string, list: string[]) {
      const result = yield* run(["config", "init.defaultBranch"], { cwd })
      const name = out(result)
      if (!name || !list.includes(name)) return
      return { name, ref: name } satisfies Base
    })

    const primary = Effect.fnUntraced(function* (cwd: string) {
      const list = yield* lines(["remote"], { cwd })
      if (list.includes("origin")) return "origin"
      if (list.length === 1) return list[0]
      if (list.includes("upstream")) return "upstream"
      return list[0]
    })

    const branch = Effect.fn("Git.branch")(function* (cwd: string) {
      const result = yield* run(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd })
      if (result.exitCode !== 0) return
      const text = out(result)
      return text || undefined
    })

    const prefix = Effect.fn("Git.prefix")(function* (cwd: string) {
      const result = yield* run(["rev-parse", "--show-prefix"], { cwd })
      if (result.exitCode !== 0) return ""
      return out(result)
    })

    const defaultBranch = Effect.fn("Git.defaultBranch")(function* (cwd: string) {
      const remote = yield* primary(cwd)
      if (remote) {
        const head = yield* run(["symbolic-ref", `refs/remotes/${remote}/HEAD`], { cwd })
        if (head.exitCode === 0) {
          const ref = out(head).replace(/^refs\/remotes\//, "")
          const name = ref.startsWith(`${remote}/`) ? ref.slice(`${remote}/`.length) : ""
          if (name) return { name, ref } satisfies Base
        }
      }

      const list = yield* refs(cwd)
      const next = yield* configured(cwd, list)
      if (next) return next
      if (list.includes("main")) return { name: "main", ref: "main" } satisfies Base
      if (list.includes("master")) return { name: "master", ref: "master" } satisfies Base
    })

    const hasHead = Effect.fn("Git.hasHead")(function* (cwd: string) {
      const result = yield* run(["rev-parse", "--verify", "HEAD"], { cwd })
      return result.exitCode === 0
    })

    const mergeBase = Effect.fn("Git.mergeBase")(function* (cwd: string, base: string, head = "HEAD") {
      const result = yield* run(["merge-base", base, head], { cwd })
      if (result.exitCode !== 0) return
      const text = out(result)
      return text || undefined
    })

    const show = Effect.fn("Git.show")(function* (cwd: string, ref: string, file: string, prefix = "") {
      const target = prefix ? `${prefix}${file}` : file
      const result = yield* run(["show", `${ref}:${target}`], { cwd })
      if (result.exitCode !== 0) return ""
      if (result.stdout.includes(0)) return ""
      return result.text()
    })

    const status = Effect.fn("Git.status")(function* (cwd: string) {
      return nuls(
        yield* text(["status", "--porcelain=v1", "--untracked-files=all", "--no-renames", "-z", "--", "."], {
          cwd,
        }),
      ).flatMap((item) => {
        const file = item.slice(3)
        if (!file) return []
        const code = item.slice(0, 2)
        return [{ file, code, status: kind(code) } satisfies Item]
      })
    })

    const diff = Effect.fn("Git.diff")(function* (cwd: string, ref: string) {
      const list = nuls(
        yield* text(["diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", ref, "--", "."], { cwd }),
      )
      return list.flatMap((code, idx) => {
        if (idx % 2 !== 0) return []
        const file = list[idx + 1]
        if (!code || !file) return []
        return [{ file, code, status: kind(code) } satisfies Item]
      })
    })

    const stats = Effect.fn("Git.stats")(function* (cwd: string, ref: string) {
      return nuls(
        yield* text(["diff", "--no-ext-diff", "--no-renames", "--numstat", "-z", ref, "--", "."], { cwd }),
      ).flatMap((item) => {
        const a = item.indexOf("\t")
        const b = item.indexOf("\t", a + 1)
        if (a === -1 || b === -1) return []
        const file = item.slice(b + 1)
        if (!file) return []
        const adds = item.slice(0, a)
        const dels = item.slice(a + 1, b)
        const additions = adds === "-" ? 0 : Number.parseInt(adds || "0", 10)
        const deletions = dels === "-" ? 0 : Number.parseInt(dels || "0", 10)
        return [
          {
            file,
            additions: Number.isFinite(additions) ? additions : 0,
            deletions: Number.isFinite(deletions) ? deletions : 0,
          } satisfies Stat,
        ]
      })
    })

    const patch = Effect.fn("Git.patch")(function* (cwd: string, ref: string, file: string, options?: PatchOptions) {
      const result = yield* run(
        ["diff", "--patch", "--no-ext-diff", "--no-renames", `--unified=${options?.context ?? 3}`, ref, "--", file],
        { cwd, maxOutputBytes: options?.maxOutputBytes },
      )
      return { text: result.truncated ? "" : result.text(), truncated: result.truncated } satisfies Patch
    })

    const patchAll = Effect.fn("Git.patchAll")(function* (cwd: string, ref: string, options?: PatchOptions) {
      const result = yield* run(
        ["diff", "--patch", "--no-ext-diff", "--no-renames", `--unified=${options?.context ?? 3}`, ref, "--", "."],
        { cwd, maxOutputBytes: options?.maxOutputBytes },
      )
      return { text: result.text(), truncated: result.truncated } satisfies Patch
    })

    const patchUntracked = Effect.fn("Git.patchUntracked")(function* (
      cwd: string,
      file: string,
      options?: PatchOptions,
    ) {
      const result = yield* run(
        [
          "diff",
          "--no-index",
          "--patch",
          "--no-ext-diff",
          "--no-renames",
          `--unified=${options?.context ?? 3}`,
          "--",
          "/dev/null",
          file,
        ],
        { cwd, maxOutputBytes: options?.maxOutputBytes },
      )
      return { text: result.truncated ? "" : result.text(), truncated: result.truncated } satisfies Patch
    })

    const statUntracked = Effect.fn("Git.statUntracked")(function* (cwd: string, file: string) {
      const result = yield* run(["diff", "--no-index", "--numstat", "--", "/dev/null", file], {
        cwd,
        maxOutputBytes: 4096,
      })

      if (result.truncated) return
      const text = result.text()

      const parts = text.split("\t")
      if (parts.length < 2) return

      const additions = parts[0] === "-" ? 0 : Number.parseInt(parts[0] || "0", 10)
      const deletions = parts[1] === "-" ? 0 : Number.parseInt(parts[1] || "0", 10)
      return {
        file,
        additions: Number.isFinite(additions) ? additions : 0,
        deletions: Number.isFinite(deletions) ? deletions : 0,
      } satisfies Stat
    })

    const applyPatch = Effect.fn("Git.applyPatch")(function* (cwd: string, patch: string) {
      return yield* run(["apply", "-"], { cwd, stdin: stdin(patch) })
    })

    return Service.of({
      run,
      branch,
      prefix,
      defaultBranch,
      hasHead,
      mergeBase,
      show,
      status,
      diff,
      stats,
      patch,
      patchAll,
      patchUntracked,
      statUntracked,
      applyPatch,
    })
  }),
)

export const node = LayerNode.make({ service: Service, layer: layer, deps: [AppProcess.node] })

export * as Git from "."
