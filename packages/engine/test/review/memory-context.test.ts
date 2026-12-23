import { describe, expect } from "bun:test"
import { createHash } from "node:crypto"
import { Effect, Layer } from "effect"
import { BrainDatabase } from "@vectordevai/core/brain/database"
import { ReviewMemory } from "@vectordevai/core/brain/review-memory"
import { ReviewStore } from "@vectordevai/core/brain/review-store"
import type { ReviewWitness } from "@vectordevai/core/brain/review-witness"
import { memory } from "@/review/context"
import { testEffect } from "../lib/effect"

const source: ReviewMemory.Source = { parentID: "ses_parent", reviewID: "ses_review", head: "a".repeat(40) }
const place: ReviewMemory.Place = {
  repository: "memory-context-repository",
  scope: "physical-memory-context",
  root: "/memory-context",
  sources: [],
  held: false,
}
const draft = (change: Partial<ReviewMemory.Draft> = {}): ReviewMemory.Draft => ({
  kind: "preference",
  text: "Prefer an explicit return before a lookup.",
  paths: ["src/*.ts"],
  citations: [{ path: "src/a.ts", line: 1, head: source.head, quote: "return []" }],
  reason: "An explicit owner preference.",
  visibility: "repository",
  ...change,
})
// A fixed private test authority: the owner port always admits, and the source port admits only this review.
const witness = (request: ReviewMemory.Source & { repository: string; scope: string }): ReviewWitness.Proof => ({
  ...request,
  witnesses: {
    version: 1,
    parent: `vrw1_${createHash("sha256")
      .update(JSON.stringify([request, "parent"]))
      .digest("hex")
      .slice(0, 32)}`,
    review: `vrw1_${createHash("sha256")
      .update(JSON.stringify([request, "review"]))
      .digest("hex")
      .slice(0, 32)}`,
  },
})
const authority: ReviewMemory.Authority = {
  owner: (_request, use) => use("owner_1"),
  source: (request, use) =>
    request.parentID === source.parentID && request.reviewID === source.reviewID && request.head === source.head
      ? use(witness(request))
      : Effect.succeed({ ok: false, reason: "source-unavailable" }),
}
function value<A>(result: ReviewMemory.Result<A>): A {
  if (!result.ok) throw new Error(result.reason)
  return result.value
}
const none = { notes: [], leftOut: 0 }
const it = testEffect(Layer.empty)
const store = ReviewMemory.layerWith(authority).pipe(Layer.provideMerge(BrainDatabase.layerFor(":memory:")))

describe("approved review memory context (VS-11)", () => {
  it.live("gives a review only the owner's approved repository entries for its files while memory is on", () =>
    Effect.gen(function* () {
      const reviews = yield* ReviewMemory.Service
      const database = yield* BrainDatabase.Service
      const initial = value(yield* reviews.inspect(place))
      const enabled = value(yield* reviews.configure(place, { expected: initial.generation, enabled: true }))
      expect(
        yield* ReviewStore.registerSource(
          database.db,
          witness({ repository: place.repository, scope: place.scope, ...source }),
        ),
      ).toBe(true)
      // Each change moves the namespace's generation, so every later change names the current one.
      const generation = reviews.inspect(place).pipe(Effect.map((result) => value(result).generation))
      // Plain sentences: the store withholds a text that names anything particular, whatever its status or visibility.
      const approved = value(yield* reviews.record(place, { ...draft(), expected: enabled.generation }))
      value(
        yield* reviews.record(place, {
          ...draft({ text: "This one stays with the owner.", visibility: "private" }),
          expected: yield* generation,
        }),
      )
      value(
        yield* reviews.record(place, {
          ...draft({ text: "This one is about the docs.", paths: ["docs/*"], citations: [] }),
          expected: yield* generation,
        }),
      )
      value(
        yield* reviews.propose(place, {
          ...draft({ kind: "outcome", text: "This one waits for the owner.", paths: ["src/a.ts"] }),
          source,
          expected: yield* generation,
        }),
      )
      const note = {
        author: "Repository owner",
        association: "OWNER",
        body: [
          `Approved review memory (preference), to assess against the current code rather than treat as a rule: ${approved.text}`,
          `Reason: ${approved.reason}`,
          "src/a.ts:1: return []",
        ].join("\n"),
      }
      // A file the store cannot name is left out of the request instead of refusing the whole review.
      expect(
        yield* memory({ place, source, files: ["src/a.ts", "src/odd name.ts", "src/../a.ts", ".git/config"] }),
      ).toEqual({ notes: [note], leftOut: 0 })
      expect(yield* memory({ place, source, files: ["lib/b.ts"] })).toEqual(none)
      // Another review's source, or a changed head, has no binding to read through.
      expect(yield* memory({ place, source: { ...source, reviewID: "ses_other" }, files: ["src/a.ts"] })).toEqual(none)
      expect(yield* memory({ place, source: { ...source, head: "b".repeat(40) }, files: ["src/a.ts"] })).toEqual(none)
      // An approved note that names something specific stays out of the prompt, and only its count comes back.
      value(
        yield* reviews.record(place, {
          ...draft({ text: "Callers of parseLedgerRow already check the index.", citations: [] }),
          expected: yield* generation,
        }),
      )
      expect(yield* memory({ place, source, files: ["src/a.ts"] })).toEqual({ notes: [note], leftOut: 1 })
      expect(yield* memory({ place, source, files: ["lib/b.ts"] })).toEqual(none)
      value(yield* reviews.configure(place, { expected: yield* generation, enabled: false }))
      expect(yield* memory({ place, source, files: ["src/a.ts"] })).toEqual(none)
    }).pipe(Effect.provide(store)),
  )

  it.effect("reads nothing for a held place or when no changed file has a plain path", () =>
    Effect.gen(function* () {
      const denied = Layer.mock(ReviewMemory.Service, { context: () => Effect.die("must not read review memory") })
      expect(
        yield* memory({ place: { ...place, held: true }, source, files: ["src/a.ts"] }).pipe(Effect.provide(denied)),
      ).toEqual(none)
      expect(yield* memory({ place, source, files: [] }).pipe(Effect.provide(denied))).toEqual(none)
      expect(
        yield* memory({ place, source, files: ["src/a b.ts", "../a.ts", ".git/HEAD"] }).pipe(Effect.provide(denied)),
      ).toEqual(none)
    }),
  )
})
