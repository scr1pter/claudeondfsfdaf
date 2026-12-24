import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect, Layer, Schedule } from "effect"
import { Brain } from "@vectordevai/core/brain/brain"
import { BrainDatabase } from "@vectordevai/core/brain/database"
import { BrainErase } from "@vectordevai/core/brain/erase"
import { BrainEmbed } from "@vectordevai/core/brain/embed"
import { BrainKnowledge } from "@vectordevai/core/brain/knowledge"
import { BrainSkill } from "@vectordevai/core/brain/skill"
import { BrainWorker } from "@vectordevai/core/brain/worker/host"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { Global } from "@vectordevai/core/global"
import { ResearchStore } from "@vectordevai/core/research/store"
import { added, placeFor, services, text, type Setup } from "./fixture/knowledge"
import { tmpdir } from "../fixture/tmpdir"

// What a person erases or forgets is gone from the disk, not only from the lists: no file under the data folder (the
// database, its write-ahead log, kept originals, failure memory) still holds its words while Vector runs.

const OWN = "I like the zebrafinch layout for tables"
const HERE = "Keep the quokkaville retries in the worker"
const LEARNED = "Always run the axolotl checks before committing"
const PAPER = "Clients MUST call narwhalstone at most 3 times."
const STEPS = "Read the capybara notes before the type check"
const PAGE = "The pangolin study followed 412 homes through two winters."

type Ids = Effect.Success<ReturnType<typeof fill>>

const fill = (setup: Setup) =>
  Effect.gen(function* () {
    const own = yield* setup.brain.propose(setup.place, {
      kind: "preference",
      text: OWN,
      scope: "personal",
      origin: "user",
      evidence: { type: "user" },
    })
    yield* setup.brain.propose(setup.place, {
      kind: "decision",
      text: HERE,
      scope: "repository",
      origin: "user",
      evidence: { type: "user" },
    })
    yield* setup.brain.propose(setup.place, {
      kind: "preference",
      text: LEARNED,
      scope: "personal",
      origin: "agent",
      evidence: { type: "message", quote: LEARNED, verified: true },
      learner: true,
      sessionID: "ses_1",
    })
    yield* setup.knowledge.configure(setup.place, { keepOriginals: true })
    const paper = yield* added(setup, text("Paper.md", `# Paper\n\n${PAPER}\n`))
    const skills = yield* BrainSkill.Service
    const skill = yield* skills.propose(
      setup.place,
      BrainSkill.draft({
        sessionID: "ses_2",
        requestID: "msg_2",
        signal: "recovered",
        check: { command: "bun typecheck", target: "bun typecheck", failure: "TS2322" },
        commands: ["git diff packages/core"],
        edited: ["packages/core/src/brain.ts"],
        read: ["packages/core/src/skill.ts"],
        closing: "",
        at: Date.now(),
      })!,
      {
        origin: "agent",
        sessionID: "ses_2",
        requestID: "msg_2",
        evidence: { type: "run", command: "bun typecheck", requestID: "msg_2", verified: true },
      },
    )
    if (own.type === "refused" || skill.type === "refused") return yield* Effect.die("the fixture was refused")
    yield* skills.update(setup.place, skill.entry.id, {
      procedure: `${skill.entry.skill!.procedure}\n\n${STEPS}`,
      action: "approve",
    })
    const research = yield* ResearchStore.Service
    const run = yield* research.start(setup.place, {
      sessionID: "ses_3",
      question: "How long was the study?",
      depth: "focused",
      scope: "web",
    })
    yield* research.addSource(setup.place, run.id, {
      url: "https://study.example.invalid/article",
      canonical: "https://study.example.invalid/article",
      site: "study.example.invalid",
      title: "Field study",
      status: "read",
      chunks: [{ chunk: 1, text: PAGE }],
    })
    return { own: own.entry.id, document: paper.document!.id, skill: skill.entry.id, run: run.id, skills, research }
  })

// The skills and research beside the brain, on its database.
const beside = (setup: Setup) =>
  Layer.mergeAll(BrainSkill.layer, ResearchStore.layerWith({})).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(BrainDatabase.Service, BrainDatabase.Service.of({ db: setup.db, file: ":memory:" })),
        Layer.succeed(Brain.Service, setup.brain),
        Layer.succeed(BrainKnowledge.Service, setup.knowledge),
        Layer.succeed(BrainEmbed.Service, setup.embed),
        LayerNode.compile(EventV2.node),
      ),
    ),
  )

async function holds(dir: string, word: string) {
  const files = await fs.readdir(dir, { recursive: true, withFileTypes: true })
  const found = await Promise.all(
    files
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name)
        return (await fs.readFile(file)).includes(word) ? path.relative(dir, file) : undefined
      }),
  )
  return found.filter((file) => file !== undefined)
}

/** Fills a brain on disk, does `body`, and says which files still hold each of `words` while it is open. */
async function left(words: readonly string[], body: (setup: Setup, ids: Ids) => Effect.Effect<unknown, unknown>) {
  await using tmp = await tmpdir()
  const root = path.join(tmp.path, "repo")
  await fs.mkdir(root, { recursive: true })
  const data = path.join(tmp.path, "data")
  return await Effect.runPromise(
    services(
      placeFor(root),
      (setup) =>
        Effect.gen(function* () {
          const ids = yield* fill(setup)
          const files = Effect.promise(() => Promise.all(words.map((word) => holds(data, word))))
          expect((yield* files).filter((found) => found.length === 0)).toEqual([])
          yield* body(setup, ids)
          return yield* files
        }).pipe(Effect.provide(beside(setup))),
      { file: path.join(data, "brain", "brain.db"), dir: tmp.path, worker: BrainWorker.layerInline },
    ),
  )
}

describe("erased memory on disk", () => {
  test("erasing what Vector learned about the user leaves none of it, and keeps the repository's", async () => {
    const [own, learned, here] = await left([OWN, LEARNED, HERE], (setup) => setup.brain.erase(setup.place, "personal"))
    expect(own).toEqual([])
    expect(learned).toEqual([])
    expect(here).not.toEqual([])
  })

  test("erasing a repository leaves none of its memory, documents or kept originals", async () => {
    const [own, ...rest] = await left([OWN, HERE, PAPER, STEPS], (setup) =>
      setup.brain.erase(setup.place, "repository"),
    )
    expect(own).not.toEqual([])
    expect(rest).toEqual([[], [], []])
  })

  test("erasing everything leaves none of it", async () => {
    const files = await left([OWN, LEARNED, HERE, PAPER, STEPS, PAGE], (setup, ids) =>
      BrainErase.erase({ brain: setup.brain, research: ids.research, place: setup.place, scope: "all" }),
    )
    expect(files).toEqual([[], [], [], [], [], []])
  })

  test("forgetting an entry, or what one session taught, leaves none of its text", async () => {
    const [own, learned] = await left([OWN, LEARNED], (setup, ids) =>
      Effect.gen(function* () {
        expect(yield* setup.brain.forget(setup.place, ids.own)).toBe("forgotten")
        expect(yield* setup.brain.eraseSession(setup.place, "ses_1")).toBe(1)
      }),
    )
    expect(own).toEqual([])
    expect(learned).toEqual([])
  })

  test("a line taken out of MEMORY.md, and the whole file erased, leave none of their text in Vector's copy", async () => {
    const secret = "My badge number is seven wallabies"
    const other = "I work in the platypus time zone"
    const [own] = await left([OWN], (setup) =>
      Effect.gen(function* () {
        const file = path.join(setup.dir, "config", "MEMORY.md")
        const data = path.join(setup.dir, "data")
        const kept = Effect.fnUntraced(function* (content: string | undefined) {
          yield* Effect.promise(async () => {
            await fs.mkdir(path.dirname(file), { recursive: true })
            if (content === undefined) return fs.rm(file)
            return fs.writeFile(file, content)
          })
          yield* setup.brain.list(setup.place, { filter: "all" })
          return yield* Effect.promise(() => Promise.all([holds(data, secret), holds(data, other)]))
        })
        expect((yield* kept(`- ${secret}\n- ${other}\n`)).map((files) => files.length > 0)).toEqual([true, true])
        expect((yield* kept(`- ${other}\n`)).map((files) => files.length > 0)).toEqual([false, true])
        expect(yield* kept(undefined)).toEqual([[], []])
      }),
    )
    expect(own).not.toEqual([])
  })

  test("MEMORY.md erased beside Vector, or while it was not running, leaves Vector's copy with nobody asking for it", async () => {
    await using tmp = await tmpdir()
    const secret = "My badge number is seven wallabies"
    const other = "I work in the platypus time zone"
    const dirs = { data: path.join(tmp.path, "data"), config: path.join(tmp.path, "config") }
    const memory = path.join(dirs.config, "MEMORY.md")
    await fs.mkdir(dirs.config, { recursive: true })
    await fs.writeFile(memory, `- ${secret}\n- ${other}\n`)
    // Vector runs, and nobody sends a prompt or opens a page, until its copy is as `done` says.
    const run = (change: () => Promise<unknown>, done: () => Promise<boolean>) =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* Brain.Service
          yield* Effect.promise(change)
          return yield* Effect.promise(done).pipe(
            Effect.repeat({ until: (gone) => gone, times: 24, schedule: Schedule.spaced(50) }),
          )
        }).pipe(
          Effect.provide(
            Brain.layerFor({ file: path.join(dirs.data, "brain", "brain.db"), ...dirs }).pipe(
              Layer.provide(LayerNode.compile(Global.node)),
            ),
          ),
        ),
      )
    const has = async (word: string) => (await holds(dirs.data, word)).length > 0
    expect(
      await run(
        async () => {},
        () => has(secret),
      ),
    ).toBe(true)
    expect(
      await run(
        () => fs.writeFile(memory, `- ${other}\n`),
        async () => !(await has(secret)) && (await has(other)),
      ),
    ).toBe(true)
    await fs.rm(memory)
    expect(
      await run(
        async () => {},
        async () => !(await has(other)),
      ),
    ).toBe(true)
  })

  test("removing a document leaves none of its text, nor the original it kept", async () => {
    const [paper] = await left([PAPER], (setup, ids) => setup.knowledge.remove(setup.place, ids.document))
    expect(paper).toEqual([])
  })

  test("forgetting a learned skill leaves none of its steps", async () => {
    const [steps] = await left([STEPS], (setup, ids) => ids.skills.forget(setup.place, ids.skill))
    expect(steps).toEqual([])
  })

  test("forgetting a research run leaves none of the pages it read", async () => {
    const [page] = await left([PAGE], (setup, ids) => ids.research.forget(setup.place, ids.run))
    expect(page).toEqual([])
  })

  test("another process reading at that moment holds an erase up for under a second or so, not for the busy timeout", async () => {
    await using tmp = await tmpdir()
    const file = path.join(tmp.path, "brain.db")
    await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* BrainDatabase.Service
        const words = "The numbat ledger closes on Fridays"
        const log = () => Bun.file(`${file}-wal`).text()
        yield* database.db.run("CREATE TABLE kept (body text)")
        yield* database.db.run(`INSERT INTO kept VALUES ('${words}')`)
        const reader = Bun.spawn(
          [
            process.execPath,
            "-e",
            `const { Database } = require("bun:sqlite")
             const db = new Database(${JSON.stringify(file)})
             db.run("BEGIN")
             db.query("SELECT count(*) FROM kept").get()
             console.log("reading")
             setTimeout(() => {}, 60_000)`,
          ],
          { stdout: "pipe" },
        )
        yield* Effect.promise(() => reader.stdout.getReader().read())
        yield* database.db.run("DELETE FROM kept")
        // How long the thread every session of the engine runs on is held at a stretch.
        const held = { last: performance.now(), longest: 0 }
        const timer = setInterval(() => {
          held.longest = Math.max(held.longest, performance.now() - held.last)
          held.last = performance.now()
        }, 5)
        const started = performance.now()
        yield* BrainDatabase.scrub(database.db)
        const took = performance.now() - started
        yield* Effect.sleep(20)
        clearInterval(timer)
        expect(took).toBeLessThan(3_000)
        expect(held.longest).toBeLessThan(1_500)
        expect(yield* Effect.promise(log)).toContain(words)
        // Every other write still waits its five seconds for another process.
        expect(yield* database.db.get("PRAGMA busy_timeout")).toEqual({ timeout: 5000 })

        reader.kill()
        yield* Effect.promise(() => reader.exited)
        yield* BrainDatabase.scrub(database.db)
        expect(yield* Effect.promise(log)).toBe("")
      }).pipe(Effect.provide(BrainDatabase.layerFor(file)), Effect.scoped),
    )
  }, 60_000)
})
