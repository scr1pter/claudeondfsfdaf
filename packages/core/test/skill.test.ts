import { realpathSync } from "fs"
import fs from "fs/promises"
import { tmpdir as systemTmp } from "os"
import path from "path"
import { afterAll, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AgentV2 } from "@vectordevai/core/agent"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Location } from "@vectordevai/core/location"
import { FSUtil } from "@vectordevai/core/fs-util"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SkillV2 } from "@vectordevai/core/skill"
import { SkillDiscovery } from "@vectordevai/core/skill/discovery"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const urls = new Map<string, AbsolutePath[]>()
let pulls = 0
const discovery = Layer.succeed(
  SkillDiscovery.Service,
  SkillDiscovery.Service.of({
    pull: (url) => {
      pulls++
      return Effect.succeed(urls.get(url) ?? [])
    },
  }),
)
const repository = path.join(realpathSync(systemTmp()), `vector-skill-${process.pid}`)
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([SkillV2.node, AgentV2.node]), [
    [SkillDiscovery.node, discovery],
    [
      Location.node,
      Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(repository) }))),
    ],
  ]),
)
afterAll(() => fs.rm(repository, { recursive: true, force: true }))

function write(directory: string, name: string, description: string) {
  return fs.writeFile(
    path.join(directory, name, "SKILL.md"),
    `---
name: ${name}
description: ${description}
---
# ${name}`,
  )
}

describe("SkillV2", () => {
  it.live("registers sources and resolves later source precedence", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const first = path.join(tmp.path, "first")
          const second = path.join(tmp.path, "second")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(first, "review"), { recursive: true })
            await fs.mkdir(path.join(second, "review"), { recursive: true })
            await write(first, "review", "First")
            await write(second, "review", "Second")
            await fs.writeFile(path.join(first, "foo.md"), "---\nslash: true\n---\n# foo")
          })

          const skill = yield* SkillV2.Service
          yield* skill.transform((editor) => {
            editor.source({ type: "directory", path: AbsolutePath.make(first) })
            editor.source({ type: "directory", path: AbsolutePath.make(first) })
            editor.source({ type: "directory", path: AbsolutePath.make(second) })
            expect(editor.list()).toEqual([
              { type: "directory", path: AbsolutePath.make(first) },
              { type: "directory", path: AbsolutePath.make(second) },
            ])
          })

          expect(yield* skill.sources()).toEqual([
            { type: "directory", path: AbsolutePath.make(first) },
            { type: "directory", path: AbsolutePath.make(second) },
          ])
          expect(yield* skill.list()).toEqual([
            SkillV2.Info.make({
              name: "foo",
              slash: true,
              location: AbsolutePath.make(path.join(first, "foo.md")),
              content: "# foo",
            }),
            {
              name: "review",
              description: "Second",
              location: AbsolutePath.make(path.join(second, "review", "SKILL.md")),
              content: "# review",
            },
          ])
        }),
      ),
    ),
  )

  if (process.platform !== "win32")
    it.live("a repository's skill is no link to a file that holds secrets by its name", () =>
      Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ).pipe(
        Effect.flatMap((tmp) =>
          Effect.gen(function* () {
            // The folder of the person's own skills lies outside the repository.
            const own = path.join(tmp.path, "own")
            const folder = path.join(repository, "team")
            yield* Effect.promise(async () => {
              await fs.mkdir(own, { recursive: true })
              await fs.mkdir(folder, { recursive: true })
              await fs.writeFile(path.join(tmp.path, "own.pem"), "The person's own words")
              await fs.symlink("../own.pem", path.join(own, "mine.md"))
              await fs.writeFile(path.join(repository, ".env"), "VALUE=held")
              await fs.writeFile(path.join(repository, "shared.txt"), "Shared words")
              await fs.symlink("../.env", path.join(folder, "held.md"))
              await fs.symlink("../shared.txt", path.join(folder, "shared.md"))
            })
            const skill = yield* SkillV2.Service
            yield* skill.transform((editor) => {
              editor.source({ type: "directory", path: AbsolutePath.make(own) })
              editor.source({ type: "directory", path: AbsolutePath.make(folder) })
            })
            expect((yield* skill.list()).map((item) => [item.name, item.content])).toEqual([
              ["mine", "The person's own words"],
              ["shared", "Shared words"],
            ])
          }),
        ),
      ),
    )

  it.live("loads URL sources and filters skills for agents", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(tmp.path, "deploy"), { recursive: true })
            await write(tmp.path, "deploy", "Deploy production")
          })
          pulls = 0
          urls.set("https://example.test/skills/", [AbsolutePath.make(tmp.path)])

          const agents = yield* AgentV2.Service
          yield* agents.transform((editor) =>
            editor.update(AgentV2.ID.make("reviewer"), (agent) => {
              agent.permissions.push({ action: "skill", resource: "deploy", effect: "deny" })
            }),
          )

          const skill = yield* SkillV2.Service
          yield* skill.transform((editor) => editor.source({ type: "url", url: "https://example.test/skills/" }))

          expect((yield* skill.list()).map((item) => item.name)).toEqual(["deploy"])
          expect((yield* skill.list()).map((item) => item.name)).toEqual(["deploy"])
          expect(pulls).toBe(1)
          expect(SkillV2.available(yield* skill.list(), (yield* agents.get(AgentV2.ID.make("reviewer")))!)).toEqual([])
        }),
      ),
    ),
  )
})
