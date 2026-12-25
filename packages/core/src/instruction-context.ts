export * as InstructionContext from "./instruction-context"

import { Array, Effect, Layer, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/unstable/http"
import { basename, dirname, isAbsolute, join, relative, sep } from "path"
import { Config } from "./config"
import { FSUtil } from "./fs-util"
import { Flag } from "./flag/flag"
import { Global } from "./global"
import { Egress } from "./local-mode/egress"
import { EgressHttpClient } from "./local-mode/http-client"
import { LocalPolicy } from "./local-mode/policy"
import { Location } from "./location"
import { NetworkPath } from "./network-path"
import { heldReason } from "./review/holdback"
import { SystemContext } from "./system-context/index"
import { SystemContextRegistry } from "./system-context/registry"
import { makeLocationNode } from "./effect/app-node"
import { httpClient } from "./effect/app-node-platform"
import { collectBoundedResponseBody } from "./tool/http-body"
import { WebFetchRequest } from "./util/webfetch-request"

class File extends Schema.Class<File>("InstructionContext.File")({
  // An address where the settings name one.
  path: Schema.String,
  content: Schema.String,
}) {}

const Files = Schema.Array(File)
const key = SystemContext.Key.make("core/instructions")
const MAX_REMOTE_BYTES = 1024 * 1024

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const location = yield* Location.Service
    const registry = yield* SystemContextRegistry.Service
    const http = HttpClient.filterStatusOk(EgressHttpClient.make(yield* HttpClient.HttpClient))
    const config = yield* Config.Service
    const allowed = config.allowed ?? (() => true)
    // Only settings the ordinary engine settled name more instructions here.
    const configured = Array.dedupe(
      config.allowed
        ? (yield* config.entries()).flatMap((entry) => (entry.type === "document" && entry.info.instructions) || [])
        : [],
    )
    // What an address answered, once for this location: the same instructions for every step of an agent's work.
    const remote = new Map<string, string>()

    const source = (value: ReadonlyArray<File> | SystemContext.Unavailable) =>
      SystemContext.make({
        key,
        codec: Schema.toCodecJson(Files),
        load: Effect.succeed(value),
        baseline: render,
        update: (_previous, current) =>
          `These instructions replace all previously loaded ambient instructions.\n\n${render(current)}`,
        removed: () => "Previously loaded instructions no longer apply.",
      })

    const observe = Effect.fn("InstructionContext.observe")(function* () {
      const start = FSUtil.resolve(location.directory)
      const stop = FSUtil.resolve(location.project.directory)
      const fromProject = relative(stop, start)
      const insideProject =
        fromProject === "" || (fromProject !== ".." && !fromProject.startsWith(`..${sep}`) && !isAbsolute(fromProject))
      // A repository can ship AGENTS.md as a link to ../../.ssh/id_rsa, and these files reach the model with the system
      // prompt, so one is read only where it really lands inside the project, and never where that is a .env or a key:
      // an agent opens those only after asking.
      // Nor does anything look for one that lies on another computer, which signs in there before the first message.
      const away = NetworkPath.each([location.directory, start, stop])
      const skip = (file: string) => away(file) !== undefined
      const lands = (file: string) => FSUtil.contains(stop, file) && heldReason(relative(stop, file)) === undefined
      const discovered = new Set(
        (Flag.VECTOR_DISABLE_PROJECT_CONFIG || !insideProject
          ? []
          : yield* fs.up({
              targets: ["AGENTS.md"],
              start,
              stop,
              skip,
            })
        )
          .map(FSUtil.resolve)
          .filter(lands),
      )
      const named = yield* Effect.forEach(
        configured.filter((item) => !isRemote(item)),
        (item) => find(item, start, stop, skip),
      )
      // Approval goes to the name a file is found under, which may be a link. The file it leads to may wait for one too.
      const paths = Array.dedupe([
        ...[join(global.config, "AGENTS.md")].filter(allowed).map(FSUtil.resolve).filter(allowed),
        ...discovered,
        // One found inside the project keeps the rule above. One named elsewhere is the person's own.
        ...named
          .flat()
          .filter(allowed)
          .filter((file) => !FSUtil.contains(stop, file) || lands(FSUtil.resolve(file)))
          .map(FSUtil.resolve)
          .filter(allowed),
      ])
      const files = yield* Effect.forEach(
        paths,
        (path) =>
          fs
            .readFileStringSafe(path)
            .pipe(Effect.map((content) => (content === undefined ? undefined : new File({ path, content })))),
        { concurrency: "unbounded" },
      )
      if (files.some((file, index) => file === undefined && discovered.has(paths[index])))
        return SystemContext.unavailable
      const fetched = yield* Effect.forEach(configured.filter(isRemote), fetch, { concurrency: 4 })
      return [...files, ...fetched].filter((file): file is File => file !== undefined)
    })

    // Where the settings name instruction files, as the ordinary engine finds them: a full path or one under the
    // person's home, else the same path in this folder and the ones above it up to the project's.
    const find = (item: string, start: string, stop: string, skip: (file: string) => boolean) => {
      const file = item.startsWith("~/") ? join(global.home, item.slice(2)) : item
      if (isAbsolute(file))
        return (
          fs
            .glob(basename(file), { cwd: dirname(file), absolute: true, include: "file" })
            // By name: a folder lists its files in another order on every disk.
            .pipe(
              Effect.map((files) => files.toSorted()),
              Effect.catch(() => Effect.succeed([] as string[])),
            )
        )
      if (Flag.VECTOR_DISABLE_PROJECT_CONFIG) return fs.globUp(file, global.config, global.config).pipe(Effect.orDie)
      return fs.globUp(file, start, stop, skip).pipe(Effect.orDie)
    }

    const fetch = Effect.fnUntraced(function* (url: string) {
      const known = remote.get(url)
      if (known !== undefined) return new File({ path: url, content: known })
      const decided = LocalPolicy.decide(Egress.policy(), { purpose: "config-remote", url, source: "remote-config" })
      if (decided.decision !== "allow") return
      const content = yield* HttpClientRequest.get(url).pipe(
        (request) =>
          WebFetchRequest.execute(http, request, { authorize: () => Effect.void, authorizePrivate: () => Effect.void }),
        Effect.flatMap((response) =>
          collectBoundedResponseBody(response, MAX_REMOTE_BYTES, () => new Error("Remote instructions exceed 1 MiB")),
        ),
        Effect.map((body) => body.toString("utf8")),
        Effect.scoped,
        Effect.timeout(5000),
        EgressHttpClient.labelled("remote-config"),
        Effect.catch(() => Effect.succeed("")),
      )
      if (!content) return
      remote.set(url, content)
      return new File({ path: url, content })
    })

    yield* registry.register({
      key,
      load: observe().pipe(
        Effect.map((files) =>
          files === SystemContext.unavailable
            ? source(files)
            : files.length === 0
              ? SystemContext.empty
              : source(files),
        ),
        Effect.catch(() => Effect.succeed(source(SystemContext.unavailable))),
        Effect.catchDefect(() => Effect.succeed(source(SystemContext.unavailable))),
      ),
    })
  }),
)

export const node = makeLocationNode({
  name: "instruction-context",
  layer,
  deps: [FSUtil.node, Global.node, Location.node, SystemContextRegistry.node, Config.node, httpClient],
})

const isRemote = (item: string) => item.startsWith("https://") || item.startsWith("http://")

function render(files: ReadonlyArray<File>) {
  return files.map((file) => `Instructions from: ${file.path}\n${file.content}`).join("\n\n")
}
