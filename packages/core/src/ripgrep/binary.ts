import path from "path"
import { Context, Duration, Effect, Layer, Semaphore, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"
import { ChildProcess } from "effect/unstable/process"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "../cross-spawn-spawner"
import { makeGlobalNode } from "../effect/app-node"
import { httpClient } from "../effect/app-node-platform"
import { FSUtil } from "../fs-util"
import { Global } from "../global"
import { outsideRepository, stillOutside } from "../util/outside-repository"
import { which } from "../util/which"
import { WindowsPowerShell } from "../util/windows-powershell"
import { EgressGuard } from "../local-mode/guard"
import { EgressHttpClient } from "../local-mode/http-client"

export namespace RipgrepBinary {
  const VERSION = "15.1.0"
  const PLATFORM = {
    "arm64-darwin": { platform: "aarch64-apple-darwin", extension: "tar.gz" },
    "arm64-linux": { platform: "aarch64-unknown-linux-gnu", extension: "tar.gz" },
    "x64-darwin": { platform: "x86_64-apple-darwin", extension: "tar.gz" },
    "x64-linux": { platform: "x86_64-unknown-linux-musl", extension: "tar.gz" },
    "arm64-win32": { platform: "aarch64-pc-windows-msvc", extension: "zip" },
    "ia32-win32": { platform: "i686-pc-windows-msvc", extension: "zip" },
    "x64-win32": { platform: "x86_64-pc-windows-msvc", extension: "zip" },
  } as const

  interface Interface {
    readonly filepath: Effect.Effect<string, Error>
  }

  export class Service extends Context.Service<Service, Interface>()("@vector/RipgrepBinary") {}

  const layer = Layer.effect(
    Service,
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const http = HttpClient.filterStatusOk(EgressHttpClient.make(yield* HttpClient.HttpClient))
      const spawner = yield* ChildProcessSpawner

      const run = Effect.fnUntraced(function* (command: string, args: string[]) {
        const handle = yield* spawner.spawn(
          ChildProcess.make(command, args, {
            env: WindowsPowerShell.environment(command),
            extendEnv: false,
            stdin: "ignore",
          }),
        )
        const [stdout, stderr, code] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        )
        return { stdout, stderr, code }
      }, Effect.scoped)

      const extract = Effect.fnUntraced(function* (
        archive: string,
        config: (typeof PLATFORM)[keyof typeof PLATFORM],
        target: string,
      ) {
        const dir = yield* fs.makeTempDirectoryScoped({ directory: Global.Path.bin, prefix: "ripgrep-" })

        if (config.extension === "zip") {
          const shell = (yield* Effect.sync(() => which("powershell.exe") ?? which("pwsh.exe"))) ?? "powershell.exe"
          const result = yield* run(shell, [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `$global:ProgressPreference = 'SilentlyContinue'; Expand-Archive -LiteralPath '${archive.replaceAll("'", "''")}' -DestinationPath '${dir.replaceAll("'", "''")}' -Force`,
          ])
          if (result.code !== 0)
            throw new Error(
              result.stderr.trim() || result.stdout.trim() || `ripgrep extraction failed with code ${result.code}`,
            )
        }

        if (config.extension === "tar.gz") {
          const result = yield* run("tar", ["-xzf", archive, "-C", dir])
          if (result.code !== 0)
            throw new Error(
              result.stderr.trim() || result.stdout.trim() || `ripgrep extraction failed with code ${result.code}`,
            )
        }

        const extracted = path.join(
          dir,
          `ripgrep-${VERSION}-${config.platform}`,
          process.platform === "win32" ? "rg.exe" : "rg",
        )
        if (!(yield* fs.isFile(extracted))) throw new Error(`ripgrep archive did not contain executable: ${extracted}`)

        yield* fs.copyFile(extracted, target)
        if (process.platform !== "win32") yield* fs.chmod(target, 0o755)
      }, Effect.scoped)

      const preparation = yield* Semaphore.make(1)
      const [filepath, invalidate] = yield* Effect.cachedInvalidateWithTTL(
        Effect.gen(function* () {
          // Searches run outside any sandbox: an rg a command left in a PATH folder of a project Vector has open
          // (node_modules/.bin, an activated .venv/bin) never runs in place of the installed one.
          const system = yield* Effect.sync(() =>
            outsideRepository([process.platform === "win32" ? "rg.exe" : "rg"], process.cwd(), process.env, {
              installed: true,
            }),
          )
          if (system && (yield* fs.isFile(system).pipe(Effect.orDie))) return system

          const target = path.join(Global.Path.bin, `rg${process.platform === "win32" ? ".exe" : ""}`)
          if (yield* fs.isFile(target).pipe(Effect.orDie)) return target

          const platformKey = `${process.arch}-${process.platform}` as keyof typeof PLATFORM
          const config = PLATFORM[platformKey]
          if (!config) throw new Error(`unsupported platform for ripgrep: ${platformKey}`)

          const filename = `ripgrep-${VERSION}-${config.platform}.${config.extension}`
          const url = `https://github.com/BurntSushi/ripgrep/releases/download/${VERSION}/${filename}`
          const archive = path.join(Global.Path.bin, filename)

          yield* Effect.logInfo("downloading ripgrep", { url })
          yield* fs.ensureDir(Global.Path.bin).pipe(Effect.orDie)
          const bytes = yield* HttpClientRequest.get(url).pipe(
            http.execute,
            Effect.flatMap((response) => response.arrayBuffer),
            EgressHttpClient.labelled("ripgrep-download"),
            // GitHub sends the release on to its asset host: one download, so one Allow once lets both through.
            EgressHttpClient.download("ripgrep-download"),
            Effect.mapError((cause) => {
              // Vector Local asks before this download, so say how to search without it.
              const refused = refusedByLocal(cause)
              if (refused)
                return new Error(`${refused.message} Install ripgrep (rg) on this computer so Vector can search.`)
              return cause instanceof Error ? cause : new Error(String(cause))
            }),
          )
          if (bytes.byteLength === 0) throw new Error(`failed to download ripgrep from ${url}`)

          yield* fs.writeWithDirs(archive, new Uint8Array(bytes))
          yield* extract(archive, config, target)
          yield* fs.remove(archive, { force: true }).pipe(Effect.ignore)
          return target
        }),
        Duration.infinity,
      )

      return Service.of({
        // Keep preparation cancelable without caching that caller's interruption for later searches.
        // Invalidate before releasing the permit so an older waiter cannot clear a newer preparation.
        filepath: Effect.gen(function* () {
          const found = yield* filepath
          // A folder opened since may hold the one found before, and an agent there may have written it.
          if (path.dirname(found) === Global.Path.bin || stillOutside(found, process.cwd(), { installed: true }))
            return found
          yield* invalidate
          return yield* filepath
        }).pipe(
          Effect.onInterrupt(() => invalidate),
          preparation.withPermit,
        ),
      })
    }),
  )

  export const node = makeGlobalNode({
    service: Service,
    layer: layer,
    deps: [FSUtil.node, httpClient, CrossSpawnSpawner.node],
  })

  // The refusal Vector Local gave a request, wherever the HTTP client wrapped it.
  function refusedByLocal(error: unknown): EgressGuard.EgressBlocked | undefined {
    if (error instanceof EgressGuard.EgressBlocked) return error
    if (typeof error !== "object" || error === null) return undefined
    const inner = (error as { cause?: unknown; reason?: unknown }).cause ?? (error as { reason?: unknown }).reason
    return inner === error ? undefined : refusedByLocal(inner)
  }
}
