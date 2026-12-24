import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { BrainLexical } from "@vectordevai/core/brain/lexical"
import { BrainWorker } from "@vectordevai/core/brain/worker/host"
import { tmpdir } from "../fixture/tmpdir"
import { placeFor, services, type Setup } from "./fixture/knowledge"

// What was forgotten is refused for 180 days, a close rewording too, so its tombstone knows its words. It keeps a hash of
// each, as the Memory page says ("only a hash"), where an earlier build kept the words themselves.

const SAID = "Always keep marmot fixtures in the shared folder."
const REWORDED = "Always keep the marmot fixtures in our shared folder."

/** The files under `folder` that hold `word`. */
function holding(folder: string, word: string) {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => {
    const file = path.join(folder, name)
    return statSync(file).isFile() && readFileSync(file).includes(word)
  })
}

async function onDisk<A>(body: (setup: Setup, holds: (word: string) => string[]) => Effect.Effect<A>) {
  await using tmp = await tmpdir()
  const folder = path.join(tmp.path, "data", "brain")
  return await Effect.runPromise(
    services(placeFor(tmp.path), (setup) => body(setup, (word) => holding(folder, word)), {
      file: path.join(folder, "brain.db"),
      dir: tmp.path,
      worker: BrainWorker.layerInline,
    }),
  )
}

const learn = (setup: Setup, text: string, sessionID = "ses_1") =>
  setup.brain.propose(setup.place, {
    kind: "preference",
    text,
    scope: "personal",
    origin: "agent",
    evidence: { type: "message", quote: text, verified: true },
    learner: true,
    sessionID,
  })

const learned = (setup: Setup, text: string) =>
  Effect.gen(function* () {
    const saved = yield* learn(setup, text)
    if (saved.type === "refused") return yield* Effect.die(saved.message)
    return saved.entry.id
  })

const rows = (setup: Setup) =>
  setup.db
    .all<{ terms: string; polarity: string }>(sql`SELECT terms, polarity FROM brain_tombstone WHERE terms IS NOT NULL`)
    .pipe(Effect.orDie)

describe("the words of what was forgotten", () => {
  test("none stay on disk, forgotten outright, after an undo or with a session, and a rewording is refused", async () => {
    const result = await onDisk((setup, holds) =>
      Effect.gen(function* () {
        yield* setup.brain.forget(setup.place, yield* learned(setup, SAID))
        const forgotten = holds("marmot")
        const undone = yield* learned(setup, "Never deploy narwhal builds from a laptop.")
        yield* setup.brain.update(setup.place, undone, { action: "undo" }, "user")
        yield* setup.brain.forget(setup.place, undone)
        yield* learned(setup, "Always answer walrus questions with a table.")
        yield* setup.brain.eraseSession(setup.place, "ses_1")
        return {
          forgotten,
          undone: holds("narwhal"),
          session: holds("walrus"),
          again: [
            yield* learn(setup, SAID, "ses_2"),
            yield* learn(setup, REWORDED, "ses_2"),
            yield* learn(setup, "Never deploy the narwhal builds from my laptop.", "ses_2"),
          ],
          // The other way round is a new preference, not the forgotten one said again.
          turned: yield* learn(setup, "Never keep marmot fixtures in the shared folder.", "ses_2"),
        }
      }),
    )
    expect(result).toMatchObject({ forgotten: [], undone: [], session: [], turned: { type: "added" } })
    for (const again of result.again) expect(again).toMatchObject({ type: "refused", reason: "forgotten" })
  })

  test("a tombstone an earlier build wrote still refuses a rewording, and loses its words at the next tidying", async () => {
    const result = await onDisk((setup, holds) =>
      Effect.gen(function* () {
        yield* setup.brain.forget(setup.place, yield* learned(setup, SAID))
        // As an earlier build wrote it.
        const terms = JSON.stringify(Object.fromEntries(BrainLexical.terms(SAID)))
        yield* setup.db
          .run(sql`UPDATE brain_tombstone SET terms = ${terms}, polarity = ${BrainLexical.polarity(SAID)}`)
          .pipe(Effect.orDie)
        const before = { files: holds("marmot"), again: yield* learn(setup, REWORDED, "ses_2") }
        yield* setup.brain.consolidate(setup.place, { force: true })
        const tidied = yield* rows(setup)
        yield* setup.brain.consolidate(setup.place, { force: true })
        return {
          before,
          after: { files: holds("marmot"), again: yield* learn(setup, REWORDED, "ses_2") },
          tidied,
          twice: yield* rows(setup),
        }
      }),
    )
    expect(result.before.files).not.toEqual([])
    expect(result.before.again).toMatchObject({ type: "refused", reason: "forgotten" })
    expect(result.after.files).toEqual([])
    expect(result.after.again).toMatchObject({ type: "refused", reason: "forgotten" })
    // Tidying again leaves a sealed row as it is.
    expect(result.twice).toEqual(result.tidied)
  })

  test("a row keeps the shape an earlier build sharing this brain reads: counts by term, and turns apart by a space", async () => {
    const [row] = await onDisk((setup) =>
      Effect.gen(function* () {
        yield* setup.brain.forget(setup.place, yield* learned(setup, SAID))
        return yield* rows(setup)
      }),
    )
    const counts = JSON.parse(row!.terms) as Record<string, unknown>
    expect(Object.values(counts)).toEqual([...BrainLexical.terms(SAID).values()])
    for (const key of [...Object.keys(counts), ...row!.polarity.split(" ")]) expect(key).toMatch(/^#[0-9a-f]{16}$/)
  })
})
