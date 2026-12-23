// What a kept run must look like before the screen draws it. The store is a file another version of Vector may have
// written, and one bad line must not take the window down, so every field the screen reads is checked here. A run that
// does not pass is left out; one whose review does not pass keeps its line, and is not opened. Pure.
import { SEVERITIES, SKIPPED_FILE_REASONS } from "@vectordevai/core/review/types"
import { Schema } from "effect"
import type { ReviewOutcomeLite } from "@/features/pull-requests/ai-review"
import type { VectorscopeRun } from "./runs"

const list = Schema.Array
const maybe = Schema.optional
const words = Schema.Record(Schema.String, Schema.String)
const CodeLines = Schema.Struct({
  from: Schema.Number,
  lines: list(Schema.String),
  start: Schema.Number,
  end: Schema.Number,
})

const Run = Schema.Struct({
  id: Schema.String,
  at: Schema.Number,
  verdict: Schema.Literals(["clean", "findings", "blocking", "incomplete", "not-reviewed"]),
  pr: maybe(Schema.Struct({ number: Schema.Number, head: maybe(Schema.String) })),
  changes: maybe(Schema.Struct({ files: Schema.Number })),
  title: maybe(Schema.String),
  model: maybe(Schema.String),
  sends: list(
    Schema.Union([
      Schema.Struct({ to: Schema.Literals(["codium", "this-computer"]) }),
      Schema.Struct({ to: Schema.Literal("your-network"), server: Schema.String }),
      Schema.Struct({ to: Schema.Literal("provider"), name: Schema.String }),
    ]),
  ),
  cost: maybe(Schema.String),
  durationMs: maybe(Schema.Number),
  counts: maybe(Schema.Struct({ blocking: Schema.Number, concern: Schema.Number, nit: Schema.Number })),
  delta: maybe(Schema.Struct({ fixed: Schema.Number, open: Schema.Number, added: Schema.Number })),
  note: maybe(Schema.String),
  origin: maybe(Schema.Struct({ code: maybe(Schema.String), text: Schema.String })),
  after: maybe(Schema.String),
  unread: maybe(Schema.Literal(true)),
  code: maybe(Schema.Record(Schema.String, CodeLines)),
  done: maybe(Schema.Struct({ dismissed: words, posted: maybe(Schema.Struct({ note: maybe(Schema.String) })) })),
})

const finding = {
  id: Schema.String,
  path: Schema.String,
  line: Schema.Number,
  severity: Schema.Literals(SEVERITIES),
  category: Schema.String,
  title: Schema.String,
  body: Schema.String,
  confidence: Schema.Number,
  suggestion: maybe(Schema.String),
  verified: maybe(Schema.Boolean),
  also: maybe(list(Schema.String)),
}
const Finding = Schema.Struct(finding)
const Prior = Schema.Struct({ id: Schema.String, path: Schema.String, title: Schema.String })
const tokens = { input: Schema.Number, output: Schema.Number, cacheRead: Schema.Number }

const Outcome = Schema.Struct({
  pr: maybe(Schema.Number),
  head: Schema.String,
  baseRef: Schema.String,
  label: Schema.String,
  durationMs: Schema.Number,
  checkout: Schema.Struct({
    mode: Schema.Literals(["in-place", "rebuilt"]),
    headFiles: list(Schema.Unknown),
    fromDiff: list(Schema.String),
  }),
  report: Schema.Struct({
    summary: Schema.String,
    files: list(Schema.Struct({ path: Schema.String, note: Schema.String })),
    findings: list(Schema.Unknown),
  }),
  selection: Schema.Struct({
    inline: list(Schema.Struct({ ...finding, anchor: Schema.Struct({ path: Schema.String, line: Schema.Number }) })),
    outsideDiff: list(Finding),
    elsewhere: list(Finding),
    nits: list(Finding),
    overflow: list(Finding),
    stillOpen: list(Prior),
    fixed: list(Prior),
    dismissed: list(Prior),
    reappeared: list(Schema.String),
    raised: list(Schema.Struct({ id: Schema.String, was: Schema.Literals(SEVERITIES) })),
    dropped: list(Schema.Struct({ reason: Schema.String, count: Schema.Number })),
    risk: Schema.Literals(["low", "medium", "high"]),
  }),
  skipped: list(Schema.Struct({ path: Schema.String, reason: Schema.Literals(SKIPPED_FILE_REASONS) })),
  files: list(Schema.Struct({ path: Schema.String, additions: Schema.Number, deletions: Schema.Number })),
  anchored: words,
  cost: maybe(Schema.Struct({ ...tokens, model: Schema.String, kind: Schema.String, costUsd: Schema.Number })),
  specialists: list(Schema.Struct({ name: Schema.String, status: Schema.String })),
  sessions: list(Schema.String),
  banners: list(Schema.String),
  notes: list(Schema.String),
  context: maybe(
    Schema.Struct({
      callers: Schema.Number,
      checks: Schema.Number,
      failing: Schema.Number,
      instructions: Schema.Boolean,
    }),
  ),
  verification: maybe(
    Schema.Struct({
      checked: Schema.Number,
      rejected: Schema.Number,
      unconfirmed: maybe(Schema.Number),
      status: Schema.Literals(["ok", "skipped", "failed"]),
    }),
  ),
  fileKeys: maybe(words),
  carried: maybe(Schema.Number),
  unreviewed: maybe(list(Schema.String)),
  passes: maybe(
    list(Schema.Struct({ ...tokens, name: Schema.String, model: Schema.String, costUsd: maybe(Schema.Number) })),
  ),
  fixes: maybe(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        path: Schema.String,
        line: Schema.Number,
        endLine: Schema.Number,
        above: list(Schema.String),
        before: list(Schema.String),
        below: list(Schema.String),
        after: list(Schema.String),
      }),
    ),
  ),
})

const hasRun = Schema.is(Run)
const hasOutcome = Schema.is(Outcome)

/** A run names its subject: a pull request, the changes, or itself. */
export const isRun = (value: unknown): value is VectorscopeRun =>
  hasRun(value) && Boolean(value.pr || value.changes || value.title)

export const isOutcome = (value: unknown): value is ReviewOutcomeLite => hasOutcome(value)
