import { Schema } from "effect"
import { Multipart } from "effect/unstable/http"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/unstable/httpapi"
import { BrainSchema } from "@vectordevai/core/brain/schema"
import { Research } from "@vectordevai/schema/research"
import { RunBudget } from "@vectordevai/schema/run-budget"
import { TaskSize } from "@vectordevai/schema/task-size"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import {
  WorkspaceRoutingMiddleware,
  WorkspaceRoutingQuery,
  WorkspaceRoutingQueryFields,
} from "../middleware/workspace-routing"
import { described } from "./metadata"

const root = "/memory"

export const MemoryListQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  scope: Schema.optional(BrainSchema.Scope),
  // learned: what Vector put in use on its own, newest first, for Recently learned.
  filter: Schema.optional(Schema.Literals(["active", "review", "archived", "all", "learned"])),
  query: Schema.optional(Schema.String),
})

export const MemoryStats = Schema.Struct({
  active: Schema.Finite,
  review: Schema.Finite,
  archived: Schema.Finite,
  rules: Schema.Finite,
  learned: Schema.Finite,
  digestTokens: Schema.Finite,
  learning: Schema.Boolean,
  /** Learned skills in use and waiting for review, which the counts above leave out. */
  skills: Schema.Struct({ active: Schema.Finite, review: Schema.Finite }),
}).annotate({ identifier: "MemoryStats" })

export const MemoryList = Schema.Struct({
  entries: Schema.Array(BrainSchema.Entry),
  stats: MemoryStats,
  // The files Vector reads memory from, so the page can say where an entry lives and how to change it.
  files: Schema.Struct({
    memory: Schema.String,
    rules: Schema.String,
    repository: Schema.Array(Schema.String),
  }),
  // The repository's own memory waits for review while its settings are not trusted.
  held: Schema.Boolean,
}).annotate({ identifier: "MemoryList" })

export const MemoryDetail = Schema.Struct({
  entry: BrainSchema.Entry,
  evidence: Schema.Array(BrainSchema.Evidence),
  related: Schema.Array(BrainSchema.Entry),
}).annotate({ identifier: "MemoryDetail" })

export const MemoryCreatePayload = Schema.Struct({
  kind: BrainSchema.LearnedKind,
  text: Schema.String,
  scope: BrainSchema.Scope,
})

export const MemoryUpdatePayload = Schema.Struct({
  text: Schema.optional(Schema.String),
  pinned: Schema.optional(Schema.Boolean),
  /** Files a preference or a term under another facet. */
  facet: Schema.optional(BrainSchema.Facet),
  /** Another entry in use takes this one's place, so it is replaced rather than put away. */
  supersededBy: Schema.optional(Schema.String),
  action: Schema.optional(Schema.Literals(["approve", "reject", "archive", "restore", "undo"])),
})

export const MemoryErasePayload = Schema.Struct({
  scope: Schema.Literals(["repository", "personal", "all"]),
})

/** The facets of how the user works that Vector may learn: each one on unless turned off ("Don't learn this kind"). */
export const MemoryFacets = Schema.Struct({
  format: Schema.Boolean,
  workflow: Schema.Boolean,
  vocabulary: Schema.Boolean,
  tooling: Schema.Boolean,
  sources: Schema.Boolean,
  style: Schema.Boolean,
}).annotate({ identifier: "MemoryFacets" })

/** When the optional model learner runs: with Vector Local on (the default), with any model, or never. */
export const MemoryModelLearner = Schema.Literals(["local-only", "always", "off"]).annotate({
  identifier: "MemoryModelLearner",
})

export const MemorySettings = Schema.Struct({
  learning: Schema.Boolean,
  /** Whether the repository's tracked docs are read. */
  repositoryDocs: Schema.Boolean,
  /** Whether a copy of each added file is kept. The copy is not redacted. */
  keepOriginals: Schema.Boolean,
  facets: MemoryFacets,
  modelLearner: MemoryModelLearner,
  /** Learned skills: wait for your review (the default), go live after a second matching success, or are not drafted. */
  skills: BrainSchema.SkillLearning,
  /** When a model may word a skill's draft: never, only with Vector Local on (the default), or with any model. */
  skillDrafter: BrainSchema.SkillDrafter,
  /** Explicit personal consent for Codium helpers; absent on engines without this capability. */
  codiumHelpers: Schema.optional(BrainSchema.CodiumHelpers),
  /** Whether the owner may ask a model to propose records from documents. */
  distillation: Schema.optional(Schema.Boolean),
  /** Workflow insights: apply learned defaults (the default), only record runs, or neither. */
  workflow: BrainSchema.WorkflowLearning,
  /** Try a setting cheaper by construction on one request in ten, while it has too few runs to decide. */
  workflowExplore: Schema.Boolean,
}).annotate({ identifier: "MemorySettings" })

export const MemorySettingsPayload = Schema.Struct({
  learning: Schema.optional(Schema.Boolean),
  repositoryDocs: Schema.optional(Schema.Boolean),
  keepOriginals: Schema.optional(Schema.Boolean),
  /** The facets to change; the others keep their setting. */
  facets: Schema.optional(
    Schema.Struct({
      format: Schema.optional(Schema.Boolean),
      workflow: Schema.optional(Schema.Boolean),
      vocabulary: Schema.optional(Schema.Boolean),
      tooling: Schema.optional(Schema.Boolean),
      sources: Schema.optional(Schema.Boolean),
      style: Schema.optional(Schema.Boolean),
    }),
  ),
  modelLearner: Schema.optional(MemoryModelLearner),
  skills: Schema.optional(BrainSchema.SkillLearning),
  skillDrafter: Schema.optional(BrainSchema.SkillDrafter),
  codiumHelpers: Schema.optional(BrainSchema.CodiumHelpers),
  distillation: Schema.optional(Schema.Boolean),
  workflow: Schema.optional(BrainSchema.WorkflowLearning),
  workflowExplore: Schema.optional(Schema.Boolean),
})

// Learned skills (Settings > Memory > Skills): what Vector drafted after a run turned a failing check green, kept apart
// from the rest of memory and changed only here.

export const MemorySkillListQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** active (the default): in use. review: drafts waiting for you. archived: put away, replaced or shared. */
  filter: Schema.optional(Schema.Literals(["active", "review", "archived", "all"])),
})

export const MemorySkillList = Schema.Struct({
  /** Each entry carries its skill: the procedure, checks, commands, version and counters. */
  skills: Schema.Array(BrainSchema.Entry),
  settings: Schema.Struct({ skills: BrainSchema.SkillLearning, skillDrafter: BrainSchema.SkillDrafter }),
}).annotate({ identifier: "MemorySkillList" })

export const MemorySkillUses = Schema.Struct({
  loads: Schema.Finite,
  passes: Schema.Finite,
  fails: Schema.Finite,
  ignored: Schema.Finite,
  reverts: Schema.Finite,
}).annotate({ identifier: "MemorySkillUses" })

export const MemorySkillDetail = Schema.Struct({
  entry: BrainSchema.Entry,
  evidence: Schema.Array(BrainSchema.Evidence),
  /** Every version of the skill's key, newest first. */
  versions: Schema.Array(BrainSchema.SkillVersion),
  /** Lifetime counts, which outlive the 30 days memory keeps its uses for. */
  uses: MemorySkillUses,
}).annotate({ identifier: "MemorySkillDetail" })

export const MemorySkillUpdatePayload = Schema.Struct({
  description: Schema.optional(Schema.String),
  procedure: Schema.optional(Schema.String),
  checks: Schema.optional(Schema.Array(Schema.String)),
  commands: Schema.optional(Schema.Array(Schema.String)),
  /** rollback copies `version` into a new version; restore of a replaced skill is a rollback too. */
  action: Schema.optional(Schema.Literals(["approve", "reject", "archive", "restore", "undo", "rollback"])),
  version: Schema.optional(Schema.Finite),
})

export const MemorySkillSharePayload = Schema.Struct({
  /** Replace a SKILL.md already at the path. */
  force: Schema.optional(Schema.Boolean),
})

export const MemorySkillShared = Schema.Struct({
  /** The file written, relative to the repository. */
  path: Schema.String,
  /** The repository's settings changed, so it asks to be trusted again. */
  trust: Schema.Literal("changed"),
  /** Dispose the instance once no session of the directory is busy. */
  reload: Schema.Literal("when-idle"),
}).annotate({ identifier: "MemorySkillShared" })

export const MemorySkillSharePreview = Schema.Struct({
  /** Where sharing would write, relative to the repository. */
  path: Schema.String,
  /** The file as sharing would write it, byte for byte. */
  text: Schema.String,
  /** A file is already there, so sharing needs `force`. */
  exists: Schema.Boolean,
}).annotate({ identifier: "MemorySkillSharePreview" })

// Workflow insights (Settings > Memory > Workflow insights): what the build agent's runs here passed with and cost, by
// size, and the cheaper default they support. Numbers only: no prompt or file text.

const WorkflowArm = Schema.Struct({
  effortTier: TaskSize.Tier,
  effort: Schema.String,
  split: Schema.Literals(["solo", "subagents"]),
  providerID: Schema.String,
  modelID: Schema.String,
  subagentModel: Schema.optional(Schema.Literals(["parent", "small"])),
})

export const MemoryWorkflowArm = Schema.Struct({
  arm: WorkflowArm,
  rows: Schema.Finite,
  /** Runs weighed by how recent they are. */
  weight: Schema.Finite,
  /** Weight of the runs a check, the judge or a revert decided. */
  signal: Schema.Finite,
  passRate: Schema.optional(Schema.Finite),
  lower: Schema.optional(Schema.Finite),
  checkedShare: Schema.Finite,
  /** Mean dollars over priced runs; absent when no run's cost is known. */
  costUsd: Schema.optional(Schema.Finite),
  pricedWeight: Schema.Finite,
  /** Codium across all observed steps, including helpers on a different provider. */
  codium: Schema.optional(Schema.Literals(["only", "mixed"])),
  /** Some own spend is unpriced beside any known own-dollar average. */
  ownUnpriced: Schema.optional(Schema.Literal(true)),
  tokens: Schema.optional(Schema.Finite),
  lastAt: Schema.Finite,
}).annotate({ identifier: "MemoryWorkflowArm" })

export const MemoryWorkflowAdvice = Schema.Struct({
  effortTier: TaskSize.Tier,
  effort: Schema.optional(Schema.Literal("default")),
  split: Schema.optional(Schema.Literal("solo")),
  subagentModel: Schema.optional(Schema.Literal("small")),
  source: Schema.Literals(["learned", "explore"]),
  reason: Schema.String,
  basis: Schema.Struct({ chosen: MemoryWorkflowArm, instead: MemoryWorkflowArm }),
}).annotate({ identifier: "MemoryWorkflowAdvice" })

export const MemoryWorkflowInsights = Schema.Struct({
  mode: BrainSchema.WorkflowLearning,
  explore: Schema.Boolean,
  tiers: Schema.Array(
    Schema.Struct({
      tier: TaskSize.Tier,
      arms: Schema.Array(MemoryWorkflowArm),
      advice: Schema.optional(MemoryWorkflowAdvice),
      /** What would apply in Apply mode, while the mode is Observe only or Off. */
      wouldAdvise: Schema.optional(MemoryWorkflowAdvice),
      /** Runs left out because someone chose their effort, or they read the web. */
      excluded: Schema.Finite,
    }),
  ),
}).annotate({ identifier: "MemoryWorkflowInsights" })

export const MemoryWorkflowResetQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** One size's runs; every size's when absent. */
  tier: Schema.optional(Schema.Literals(["light", "standard", "thorough"])),
})

export const MemoryExportQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** personal: what Vector keeps for you. repository: this repository's memory and documents. all (the default): both. */
  scope: Schema.optional(Schema.Literals(["personal", "repository", "all"])),
  /** markdown (the default): a page per kind to read. json: the same, as data an import reads back. */
  format: Schema.optional(Schema.Literals(["markdown", "json"])),
})

/** The most an import may be: 2 MB of text. */
export const IMPORT_CHARS = 2 * 1024 * 1024

export const MemoryImportPayload = Schema.Struct({
  /** A Markdown or JSON export, or a Markdown list under "## Preferences", "## Terms" and the like. */
  text: Schema.String,
})

export const MemoryImportResult = Schema.Struct({
  /** What the import brought in, every entry waiting for your approval. */
  entries: Schema.Array(BrainSchema.Entry),
  /** Entries already in memory, the same words. */
  known: Schema.Finite,
  /** Entries refused: forgotten, secret, too long, or past what may wait for review. */
  refused: Schema.Finite,
  /** Entries past the 500 one import brings in. */
  over: Schema.Finite,
}).annotate({ identifier: "MemoryImportResult" })

/** One memory file of a Brain Vault backup: the `vector-memory` JSON of the person's own memory or a repository's. */
export const MemoryBackupFile = Schema.Struct({
  path: Schema.String,
  section: Schema.Literals(["memory", "skills", "insights"]),
  /** The export JSON. */
  text: Schema.String,
  /** The repository's id, or "" for the person's own memory. */
  repository: Schema.String,
  /** Where that repository was last opened on this computer. */
  worktree: Schema.optional(Schema.String),
}).annotate({ identifier: "MemoryBackupFile" })

export const MemoryBackup = Schema.Struct({
  files: Schema.Array(MemoryBackupFile),
}).annotate({ identifier: "MemoryBackup" })

export const MemoryRestorePayload = Schema.Struct({
  section: Schema.optional(Schema.Literals(["memory", "skills", "insights"])),
  /** A memory file of the person's own vault, opened with its key: the `vector-memory` JSON, at most 2 MB. */
  text: Schema.String,
  /** The repository it came from, or "" for the person's own memory. */
  repository: Schema.String,
  worktree: Schema.optional(Schema.String),
})

export const MemoryRestoreResult = Schema.Struct({
  /** Entries brought back, and of them those in use, pinned, and waiting for review as they were. */
  restored: Schema.Finite,
  active: Schema.Finite,
  pinned: Schema.Finite,
  waiting: Schema.Finite,
  /** Entries already in memory here, left as they are. */
  known: Schema.Finite,
  /** Entries refused: forgotten here, a secret, or past what may wait for review. */
  refused: Schema.Finite,
  /** Documents the file names, which a restore leaves out (their files are the person's to add again). */
  documents: Schema.Finite,
}).annotate({ identifier: "MemoryRestoreResult" })

export const MemoryTidy = Schema.Struct({
  merged: Schema.Finite,
  promoted: Schema.Finite,
  archived: Schema.Finite,
  dropped: Schema.Finite,
  stale: Schema.Finite,
}).annotate({ identifier: "MemoryTidy" })

export class MemoryApiError extends Schema.ErrorClass<MemoryApiError>("MemoryError")(
  {
    name: Schema.Literal("MemoryError"),
    data: Schema.Struct({
      code: Schema.Literals(["refused", "not-found"]),
      message: Schema.String,
      /** Why a document was refused, such as "unsupported", "secret" or "version". */
      reason: Schema.optional(Schema.String),
      /** For "version": the document the file would replace, so the user can be asked. */
      document: Schema.optional(BrainSchema.Document),
    }),
  },
  { httpApiStatus: 400 },
) {}

export class MemoryTooLargeError extends Schema.ErrorClass<MemoryTooLargeError>("MemoryTooLargeError")(
  {
    name: Schema.Literal("MemoryTooLargeError"),
    data: Schema.Struct({ message: Schema.String }),
  },
  { httpApiStatus: 413 },
) {}

const MemoryID = Schema.String.annotate({ description: "A memory entry's short id, such as m4k2q" })
const SkillID = Schema.String.annotate({ description: "A learned skill's id, such as s4k2q7m" })
const DocumentID = Schema.String.annotate({ description: "A document's id, such as d4k2q7m3x" })
const RecordID = Schema.String.annotate({ description: "A record's id, such as r4k2q7m3x9ab" })

/** The most an upload may hold: the most Vector reads of any document. */
export const UPLOAD_BYTES = 64 * 1024 * 1024
/** The most pasted text a document may be. */
export const TEXT_BYTES = 2 * 1024 * 1024

export const MemoryDocumentLimits = Schema.Struct({
  /** Bytes of one upload. */
  upload: Schema.Finite,
  /** Bytes of pasted text. */
  text: Schema.Finite,
  /** Uploaded and chat documents per repository, and the repository's own docs beside them. */
  documents: Schema.Finite,
  repository: Schema.Finite,
  /** Documents added per minute. */
  perMinute: Schema.Finite,
}).annotate({ identifier: "MemoryDocumentLimits" })

export const MemoryWorker = Schema.Struct({
  /** in-process: documents are read on the main thread under tighter limits, for `reason`. */
  mode: Schema.Literals(["worker", "in-process"]),
  reason: Schema.optional(Schema.String),
  threads: Schema.Finite,
}).annotate({ identifier: "MemoryWorker" })

/** A change to the local search model: download, remove, install from a folder, or pause and resume embedding. */
export const MemoryModelPayload = Schema.Struct({
  action: Schema.Literals(["download", "remove", "install", "pause", "resume"]),
  /** Which model; the default (arctic-embed-xs int8) when absent. */
  model: Schema.optional(Schema.Literals(["arctic-embed-xs-q8", "granite-small-r2-q8"])),
  /** fp32: the full-precision graph, offered when the int8 one fails its check on this computer. */
  variant: Schema.optional(BrainSchema.ModelVariant),
  /** For install: a folder on this computer holding the model's files. */
  from: Schema.optional(Schema.String),
}).annotate({ identifier: "MemoryModelPayload" })

export const MemoryDocumentList = Schema.Struct({
  documents: Schema.Array(BrainSchema.Document),
  model: BrainSchema.ModelStatus,
  settings: MemorySettings,
  limits: MemoryDocumentLimits,
  /** Something is being read or waits to be: poll again in a couple of seconds. */
  indexing: Schema.Boolean,
  worker: MemoryWorker,
}).annotate({ identifier: "MemoryDocumentList" })

export const MemoryDocumentResult = Schema.Struct({
  /** queued: new; version: the next version of a document here, which it replaces; unchanged: these bytes are here. */
  type: Schema.Literals(["queued", "unchanged", "version"]),
  document: BrainSchema.Document,
  previous: Schema.optional(Schema.String),
}).annotate({ identifier: "MemoryDocumentResult" })

const DocumentOriginField = Schema.optional(Schema.Literals(["upload", "chat"]))

export const MemoryDocumentUploadPayload = Schema.Struct({
  file: Multipart.SingleFileSchema,
  origin: DocumentOriginField,
  sessionID: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  /** "true" reads a file of the same name as a document here as its next version; otherwise that is refused first. */
  replace: Schema.optional(Schema.Literals(["true", "false"])),
}).pipe(
  HttpApiSchema.asMultipartStream({
    maxParts: 5,
    maxFileSize: UPLOAD_BYTES,
    maxTotalSize: UPLOAD_BYTES + 1024 * 1024,
    maxFieldSize: 16 * 1024,
  }),
)

export const MemoryDocumentPathPayload = Schema.Struct({
  /** A file the user chose, as an absolute path, or a file of the repository, relative to it. Never a link. */
  path: Schema.String,
  origin: DocumentOriginField,
  sessionID: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  replace: Schema.optional(Schema.Boolean),
})

export const MemoryDocumentTextPayload = Schema.Struct({
  name: Schema.String,
  text: Schema.String,
  sessionID: Schema.optional(Schema.String),
  replace: Schema.optional(Schema.Boolean),
})

export const MemoryDocumentProbePayload = Schema.Struct({ path: Schema.String })

export const MemoryDocumentProbe = Schema.Struct({
  format: BrainSchema.Format,
  pages: Schema.optional(Schema.Finite),
  /** About what sending the document whole would cost. */
  tokens: Schema.Finite,
  /** remember-instead: a PDF over 20 pages or a file over 1 MB, which costs less remembered than sent. */
  suggest: Schema.Literals(["remember-instead", "none"]),
}).annotate({ identifier: "MemoryDocumentProbe" })

export const MemoryRecordPage = Schema.Struct({
  records: Schema.Array(BrainSchema.Record),
  /** Pass as `cursor` for the next page; absent on the last. */
  cursor: Schema.optional(Schema.String),
}).annotate({ identifier: "MemoryRecordPage" })

export const MemoryDocumentDetail = Schema.Struct({
  document: BrainSchema.Document,
  /** Sections, at most 200. */
  outline: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      heading: Schema.String,
      path: Schema.String,
      level: Schema.Finite,
      pageStart: Schema.optional(Schema.Finite),
      pageEnd: Schema.optional(Schema.Finite),
    }),
  ),
  counts: Schema.Struct({
    records: Schema.Finite,
    active: Schema.Finite,
    held: Schema.Finite,
    archived: Schema.Finite,
    passages: Schema.Finite,
  }),
  /** The first 50 records in document order; GET /memory/records with `document` and `cursor` gives the rest. */
  records: MemoryRecordPage,
  /** At most 100. */
  anchors: Schema.Array(BrainSchema.Anchor),
  /** Passages and records held for the user's review, at most 50. */
  held: Schema.Array(
    Schema.Struct({ id: Schema.String, hold: BrainSchema.Hold, page: Schema.optional(Schema.Finite) }),
  ),
  warnings: Schema.Array(BrainSchema.DocumentWarning),
  versions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      version: Schema.Finite,
      status: BrainSchema.DocumentStatus,
      bytes: Schema.Finite,
      createdAt: Schema.Finite,
    }),
  ),
  /** What this version changed from the one before; absent for a first version. */
  diff: Schema.optional(BrainSchema.VersionDiff),
  /** The document's steps, newest first, at most 50: added, a new version, records changed, linked, edited, decided. */
  history: Schema.Array(BrainSchema.DocumentEvent),
  /** Runs in the last 30 days whose answers cited or opened one of its cards, and how they ended. */
  usage: BrainSchema.DocumentUsage,
  /** Whether document distillation is on; absent from an engine without it. */
  distill: Schema.optional(Schema.Boolean),
}).annotate({ identifier: "MemoryDocumentDetail" })

export const MemoryDocumentUpdatePayload = Schema.Struct({
  title: Schema.optional(Schema.String),
  visibility: Schema.optional(BrainSchema.Visibility),
  /**
   * reject forgets a held document; reindex reads it again; pause and resume hold and continue its reading;
   * keep-suggestions puts every record a model suggested for it in use.
   */
  action: Schema.optional(Schema.Literals(["approve", "reject", "reindex", "pause", "resume", "keep-suggestions"])),
})

const DistillTokens = Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 1_000, maximum: 30_000 }))

export const MemoryDistillQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** "provider/model"; the configured default model when absent. */
  model: Schema.optional(Schema.String),
  /** Section text to send, in tokens: 1,000 to 30,000, the default. */
  maxTokens: Schema.optional(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1_000, maximum: 30_000 })),
  ),
})

const DistillReason = Schema.Literals([
  "off",
  "guest",
  "may-train",
  "zen",
  "no-model",
  "not-found",
  "held",
  "not-ready",
  "nothing",
])

export const MemoryDistillEstimate = Schema.Struct({
  /** Document distillation is enabled in personal settings. */
  enabled: Schema.Boolean,
  /** "provider/model". */
  model: Schema.optional(Schema.String),
  /** Why it would not run: off, a guest's session, a model that may train, the Zen gateway, nothing to read. */
  refused: Schema.optional(Schema.Struct({ reason: DistillReason, message: Schema.String })),
  /** Sections that would be sent, the tokens sent, and the output cap. */
  sections: Schema.Finite,
  input: Schema.optional(Schema.Finite),
  output: Schema.optional(Schema.Finite),
  costKind: Schema.optional(RunBudget.CostKind),
  /** At catalog rates, for a priced model. */
  lowUsd: Schema.optional(Schema.Finite),
  highUsd: Schema.optional(Schema.Finite),
}).annotate({ identifier: "MemoryDistillEstimate" })

export const MemoryBootstrap = Schema.Struct({
  type: Schema.Literal("ready"),
  queued: Schema.Finite,
  pending: Schema.Finite,
  maxTokens: Schema.Finite,
  documents: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String, estimate: MemoryDistillEstimate })),
}).annotate({ identifier: "MemoryBootstrap" })

export const MemoryDistillPayload = Schema.Struct({
  model: Schema.optional(Schema.String),
  maxTokens: Schema.optional(DistillTokens),
  /** The session it was asked from: a guest in it refuses the request, and the helper's spend counts there. */
  sessionID: Schema.optional(Schema.String),
})

export const MemoryDistillResult = Schema.Struct({
  model: Schema.String,
  /** The hidden helper session the request ran in; it is never listed. */
  sessionID: Schema.String,
  /** The suggestions that held their quotes, as proposed records for the user to keep or drop. */
  records: Schema.Array(BrainSchema.Record),
  /** Suggestions that said what a record of the document already says. */
  duplicate: Schema.Finite,
  /** Suggestions dropped: not readable, a quote not in the document, or text a scan failed. */
  dropped: Schema.Struct({ invalid: Schema.Finite, quote: Schema.Finite, scan: Schema.Finite }),
  tokens: Schema.optional(
    Schema.Struct({
      input: Schema.Finite,
      output: Schema.Finite,
      reasoning: Schema.Finite,
      cacheRead: Schema.Finite,
      cacheWrite: Schema.Finite,
    }),
  ),
  cost: Schema.optional(Schema.Finite),
  costKind: RunBudget.CostKind,
  /** Why the model gave nothing usable, when it did not. */
  error: Schema.optional(Schema.String),
}).annotate({ identifier: "MemoryDistillResult" })

export const MemoryDocumentPage = Schema.Struct({
  document: Schema.String,
  page: Schema.Finite,
  pages: Schema.Finite,
  /** The page is a scanned image with no text, so Vector read nothing on it. */
  unread: Schema.Boolean,
  passages: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      section: Schema.String,
      /** The page the passage starts on; one that starts before this page runs onto it. */
      page: Schema.optional(Schema.Finite),
      /** Plain text; never render it as markup. */
      text: Schema.String,
      hold: Schema.optional(BrainSchema.Hold),
      /** Where each record's quote sits in `text`. */
      records: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          kind: BrainSchema.RecordKind,
          start: Schema.Finite,
          end: Schema.Finite,
          page: Schema.optional(Schema.Finite),
        }),
      ),
    }),
  ),
}).annotate({ identifier: "MemoryDocumentPage" })

export const MemoryRecordQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  kind: Schema.optional(BrainSchema.RecordKind),
  document: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Literals(["active", "held", "archived", "all"])),
  cursor: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 100 }))),
})

export const MemoryRecordDetail = Schema.Struct({
  record: BrainSchema.Record,
  passage: Schema.optional(BrainSchema.Passage),
  anchors: Schema.Array(BrainSchema.Anchor),
  conflicts: Schema.Array(BrainSchema.ReviewItem),
  history: Schema.Array(BrainSchema.RecordEvent),
}).annotate({ identifier: "MemoryRecordDetail" })

export const MemoryRecordUpdatePayload = Schema.Struct({
  text: Schema.optional(Schema.String),
  kind: Schema.optional(BrainSchema.RecordKind),
  pinned: Schema.optional(Schema.Boolean),
  action: Schema.optional(Schema.Literals(["not-applicable", "forget", "restore", "make-memory"])),
  /** Link the record to a file of the repository, at a symbol's definition when one is given. */
  link: Schema.optional(Schema.Struct({ path: Schema.String, symbol: Schema.optional(Schema.String) })),
  /** Take a link away by its number; Vector does not make it again. */
  unlink: Schema.optional(Schema.Finite),
})

export const MemoryRecordResult = Schema.Struct({
  record: BrainSchema.Record,
  /** The memory entry `make-memory` saved. */
  entry: Schema.optional(BrainSchema.Entry),
}).annotate({ identifier: "MemoryRecordResult" })

export const MemoryLinksQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** A file of the repository, relative to it. */
  file: Schema.String,
})

export const MemoryReviewQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** "true" checks links against the code first, so drift is current. */
  check: Schema.optional(Schema.Literals(["true", "false"])),
})

export const MemoryReviewPayload = Schema.Struct({
  /**
   * dismiss: not an issue. keep-document / keep-code: for drift, which side is right. keep: for a conflict, keep the
   * side `winner` names and put the other away. approve / reject: for held content.
   */
  action: Schema.Literals(["dismiss", "keep-document", "keep-code", "keep", "approve", "reject"]),
  winner: Schema.optional(Schema.String),
})

export const MemoryReviewResult = Schema.Struct({
  /** The item as it is now; held content that was settled has none. */
  item: Schema.optional(BrainSchema.ReviewItem),
  /** The decision `keep-code` saved. */
  entry: Schema.optional(BrainSchema.Entry),
}).annotate({ identifier: "MemoryReviewResult" })

const ReviewItemID = Schema.String.annotate({
  description: "A review item's id: v… for a conflict or drift, or the held passage, record or document's own id",
})

/** Characters one post may send for a check, every part together. */
export const POSTING_CHARS = 2_000_000

export const MemoryPostingPayload = Schema.Struct({
  /** Everything one post sends, in order: a title and body, or a review's body, each line comment and its fallback. */
  parts: Schema.Array(Schema.String),
  /** Sessions whose recalled memory the text is compared with too, with the sessions they launched. */
  sessionIDs: Schema.optional(Schema.Array(Schema.String)),
  /** The user typed or edited the text: it is never changed, only asked about. */
  typed: Schema.Boolean,
  /** A pull request from someone Vector cannot trust: its links and images may point only at GitHub and `hosts`. */
  untrusted: Schema.optional(Schema.Boolean),
  /** The repository's own hosts, besides GitHub's. */
  hosts: Schema.optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "MemoryPostingPayload" })

export const MemoryPostingResult = Schema.Struct({
  /** clean: nothing overlaps. changed: what overlaps was taken out. ask: the user's own text overlaps, unchanged. */
  status: Schema.Literals(["clean", "changed", "ask"]),
  /** The parts to post, in the order they were sent. */
  parts: Schema.Array(Schema.String),
  /** The sentences that overlap the owner's memory, by part, to show the owner before posting. */
  dropped: Schema.Array(Schema.Struct({ part: Schema.Finite, text: Schema.String })),
  /** Links and images taken out because they point off GitHub. */
  links: Schema.Finite,
}).annotate({ identifier: "MemoryPostingResult" })

export const MemoryKnowledgeQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** Record, passage and document ids, comma-separated, at most 50. */
  ids: Schema.String,
})

// Deep research, kept in the repository's brain: runs, the pages they read and the notes they saved.

const ResearchRunID = Schema.String.annotate({ description: "A research run's id, such as run_4k2q7m3x9abcd" })
const ResearchSourceID = Schema.String.annotate({ description: "A source's number in its run, such as S3" })

export const MemoryResearchRun = Schema.Struct({
  run: Research.Run,
  /** Sources the run read or skipped, and notes it saved. */
  sources: Schema.Finite,
  notes: Schema.Finite,
  /** Bytes of page and report text the run keeps in the brain. */
  bytes: Schema.Finite,
}).annotate({ identifier: "MemoryResearchRun" })

export const MemoryResearchList = Schema.Struct({
  runs: Schema.Array(MemoryResearchRun),
  /** Bytes all of the repository's research keeps, and the most it keeps before the oldest unkept runs go. */
  bytes: Schema.Finite,
  limit: Schema.Finite,
  /** Days a run nobody kept stays. */
  retain: Schema.Finite,
}).annotate({ identifier: "MemoryResearchList" })

export const MemoryResearchSource = Schema.Struct({
  ...Research.Source.fields,
  /** The page's text was forgotten since it was read; its notes say their quote is no longer in it. */
  forgotten: Schema.optional(Schema.Boolean),
}).annotate({ identifier: "MemoryResearchSource" })

export const MemoryResearchDetail = Schema.Struct({
  run: Research.Run,
  sources: Schema.Array(MemoryResearchSource),
  notes: Schema.Array(Research.Note),
  /** Every query the run sent. */
  queries: Schema.Array(Schema.String),
  /** The latest report as Markdown, with no raw HTML or images in it. */
  report: Schema.optional(Schema.String),
  bytes: Schema.Finite,
  /** An invited guest acted in the run's session, so the run is in this process's memory only and cannot be kept. */
  guest: Schema.Boolean,
}).annotate({ identifier: "MemoryResearchDetail" })

export const MemoryResearchSourceText = Schema.Struct({
  source: MemoryResearchSource,
  /** The page's saved text, chunk by chunk. Plain text; never render it as markup. */
  chunks: Schema.Array(
    Schema.Struct({ chunk: Schema.Finite, page: Schema.optional(Schema.Finite), text: Schema.String }),
  ),
  /** Read from the user's own computer or network. */
  private: Schema.Boolean,
}).annotate({ identifier: "MemoryResearchSourceText" })

export const MemoryResearchExportQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  /** Markdown (default), Word or PDF: the report and bibliography. JSON: the run and all its saved evidence. */
  format: Schema.optional(Schema.Literals(["markdown", "json", "docx", "pdf"])),
})

// Memory is the owner's own: every route is owner-only (ServerAuth), and a guest never reads it.
export const MemoryApi = HttpApi.make("memory")
  .add(
    HttpApiGroup.make("memory")
      .add(
        HttpApiEndpoint.get("list", root, {
          query: MemoryListQuery,
          success: described(MemoryList, "Memory entries for this repository and the user"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.list",
            summary: "List memory",
            description:
              "Rules, saved preferences and what Vector learned for the repository at `directory` and for the user, with counts. `filter=learned` lists what Vector put in use on its own, newest first.",
          }),
        ),
        HttpApiEndpoint.get("get", `${root}/:memoryID`, {
          params: { memoryID: MemoryID },
          query: WorkspaceRoutingQuery,
          success: described(MemoryDetail, "One memory entry with its evidence"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.get",
            summary: "Get a memory entry",
            description: "One entry, the evidence it was saved with, and related entries.",
          }),
        ),
        HttpApiEndpoint.post("create", root, {
          query: WorkspaceRoutingQuery,
          payload: MemoryCreatePayload,
          success: described(BrainSchema.Entry, "The saved entry"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.create",
            summary: "Add a memory",
            description: "Save something for Vector to remember, as the user. Secrets are refused.",
          }),
        ),
        HttpApiEndpoint.patch("update", `${root}/:memoryID`, {
          params: { memoryID: MemoryID },
          query: WorkspaceRoutingQuery,
          payload: MemoryUpdatePayload,
          success: described(BrainSchema.Entry, "The entry after the change"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.update",
            summary: "Change a memory entry",
            description:
              "Edit, pin or unpin, approve or reject a held entry, archive or restore. `supersededBy` names another entry in use, of the same kind and scope, that replaces this one: unlike archive, it is not put away, so Vector may learn its words again. `undo` takes back what Vector learned: it is archived as your decision and Vector does not learn it again. A learned skill is refused with reason `skill-entry`: change it under /memory/skills.",
          }),
        ),
        HttpApiEndpoint.delete("remove", `${root}/:memoryID`, {
          params: { memoryID: MemoryID },
          query: WorkspaceRoutingQuery,
          success: described(Schema.Boolean, "The entry was forgotten"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.remove",
            summary: "Forget a memory entry",
            description:
              "Delete an entry for good. Vector keeps only a hash of its text so it does not learn it again. Entries from a file are changed in the file. A learned skill is refused with reason `skill-entry`: forget it under /memory/skills.",
          }),
        ),
        HttpApiEndpoint.post("erase", `${root}/erase`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryErasePayload,
          success: described(Schema.Finite, "How many entries were erased"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.erase",
            summary: "Erase learned memory",
            description:
              "Erase what Vector learned for this repository, for the user, or everywhere. Erasing a repository or everything also erases its learned skills and workflow insights. The repository's Deep research runs go with its memory, and every run with everything; erasing what Vector learned about the user keeps them. Files people wrote are left alone.",
          }),
        ),
        HttpApiEndpoint.delete("eraseSession", `${root}/sessions/:sessionID`, {
          params: { sessionID: Schema.String.annotate({ description: "The session, such as ses_4k2q7m3x" }) },
          query: WorkspaceRoutingQuery,
          success: described(Schema.Finite, "How many entries were erased"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.eraseSession",
            summary: "Erase what Vector learned in a session",
            description:
              "Forget every entry Vector learned whose only evidence is this session, so it is not learned again, with its workflow records; a learned skill that session taught goes back to the text other sessions taught, or goes. The Deep research runs the session started are forgotten too. What you wrote and what other sessions also taught stay. The session keeps its messages until you delete them.",
          }),
        ),
        HttpApiEndpoint.get("export", `${root}/export`, {
          query: MemoryExportQuery,
          success: Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" })),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.export",
            summary: "Export memory",
            description:
              "Everything Vector keeps for this repository, for you, or both, as an attachment: a Markdown page per kind with each entry's evidence and what Vector read from documents, or with `format=json` the same as data. Never the documents' files.",
          }),
        ),
        HttpApiEndpoint.post("import", `${root}/import`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryImportPayload,
          success: described(MemoryImportResult, "What the import brought in"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.import",
            summary: "Import memory",
            description:
              "Read an export (Markdown or JSON) back in. Every preference, term, decision, lesson and fact it holds lands waiting for your approval, so a changed file cannot put memory in use; rules stay in their files. What you forgot is not imported again.",
          }),
        ),
        HttpApiEndpoint.get("backup", `${root}/backup`, {
          query: WorkspaceRoutingQuery,
          success: described(MemoryBackup, "This computer's memory as Brain Vault backup files"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.backup",
            summary: "Memory for a Brain Vault backup",
            description:
              "Your own memory and each repository's that has learned entries, as export JSON, for the desktop app to encrypt on this computer before a Brain Vault backup. Never the documents' files.",
          }),
        ),
        HttpApiEndpoint.post("restore", `${root}/restore`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryRestorePayload,
          success: described(MemoryRestoreResult, "What the restore brought back"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.restore",
            summary: "Restore memory from your Brain Vault",
            description:
              "Restore one memory file of your own Brain Vault, opened on this computer with its key. What the backup had in use and pinned comes back in use and pinned; what waited for review waits again. What you forgot here is not restored, and what is already in memory stays as it is.",
          }),
        ),
        HttpApiEndpoint.post("tidy", `${root}/tidy`, {
          query: WorkspaceRoutingQuery,
          success: described(MemoryTidy, "What tidying changed"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.tidy",
            summary: "Tidy memory now",
            description:
              "Merge duplicates, drop what waited for review too long, archive what goes unused and mark stale entries.",
          }),
        ),
        HttpApiEndpoint.get("settings", `${root}/settings`, {
          query: WorkspaceRoutingQuery,
          success: described(MemorySettings, "Memory settings"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.settings.get",
            summary: "Get memory settings",
            description:
              "Whether Vector may add to its memory as it works, which facets of how you work it may learn, and when the optional model learner runs.",
          }),
        ),
        HttpApiEndpoint.patch("configure", `${root}/settings`, {
          query: WorkspaceRoutingQuery,
          payload: MemorySettingsPayload,
          success: described(MemorySettings, "Memory settings after the change"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.settings.update",
            summary: "Change memory settings",
            description:
              "Turn Vector's learning on or off, each facet of how you work it may learn, the optional model learner, learned skills and their drafter, workflow insights and their exploration, reading the repository's own docs, and keeping originals of added documents. Memory already saved stays until you erase it; turning repository docs off forgets what Vector read of them, and turning originals off deletes the kept copies.",
          }),
        ),
        HttpApiEndpoint.get("skills", `${root}/skills`, {
          query: MemorySkillListQuery,
          success: described(MemorySkillList, "The repository's learned skills, with the skill settings"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.skills.list",
            summary: "List learned skills",
            description:
              "Skills Vector drafted for the repository at `directory` after a run turned a failing check green: in use, waiting for your review (`filter=review`), put away (`filter=archived`) or all of them. Each carries its procedure, checks, commands, version and counts.",
          }),
        ),
        HttpApiEndpoint.get("skill", `${root}/skills/:memoryID`, {
          params: { memoryID: SkillID },
          query: WorkspaceRoutingQuery,
          success: described(MemorySkillDetail, "One learned skill with its evidence, versions and uses"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.skills.get",
            summary: "Get a learned skill",
            description:
              "One learned skill: the runs that vouch for it, every version of its text, and how its loads fared.",
          }),
        ),
        HttpApiEndpoint.patch("updateSkill", `${root}/skills/:memoryID`, {
          params: { memoryID: SkillID },
          query: WorkspaceRoutingQuery,
          payload: MemorySkillUpdatePayload,
          success: described(MemorySkillDetail, "The skill after the change"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.skills.update",
            summary: "Change a learned skill",
            description:
              "Edit its description, steps, checks or commands (a new version, checked like a draft), approve or reject a draft, archive it, restore it, undo the version in use, or roll back to `version`. Checks and commands must be on the allow lists.",
          }),
        ),
        HttpApiEndpoint.delete("forgetSkill", `${root}/skills/:memoryID`, {
          params: { memoryID: SkillID },
          query: WorkspaceRoutingQuery,
          success: described(Schema.Struct({ forgotten: Schema.Literal(true) }), "The skill was forgotten"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.skills.forget",
            summary: "Forget a learned skill",
            description:
              "Delete every version of the skill, its uses and the sessions' listings of it, and keep only a hash of its key so Vector does not draft it again.",
          }),
        ),
        HttpApiEndpoint.get("previewSkillShare", `${root}/skills/:memoryID/share`, {
          params: { memoryID: SkillID },
          query: WorkspaceRoutingQuery,
          success: described(MemorySkillSharePreview, "The file sharing would write"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.skills.sharePreview",
            summary: "Preview sharing a learned skill",
            description:
              "The file sharing the skill would write and where, after the same checks sharing makes, or the refusal it would give. Writes nothing.",
          }),
        ),
        HttpApiEndpoint.post("shareSkill", `${root}/skills/:memoryID/share`, {
          params: { memoryID: SkillID },
          query: WorkspaceRoutingQuery,
          payload: MemorySkillSharePayload,
          success: described(MemorySkillShared, "The file written for the team"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.skills.share",
            summary: "Share a learned skill to the repository",
            description:
              "Write a skill you approved to `.vector/skills/<name>/SKILL.md` for your team to commit, with no error excerpt, session ids or counts, after checking it against your personal memory (refused with reason `personal` and the sentences to edit). It changes the repository's settings, so the app reloads the directory once no session in it is busy and you trust them again. Refused with reason `exists` unless `force`.",
          }),
        ),
        HttpApiEndpoint.get("workflow", `${root}/workflow`, {
          query: WorkspaceRoutingQuery,
          success: described(MemoryWorkflowInsights, "What the build agent's runs here passed with and cost, by size"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.workflow.get",
            summary: "Get workflow insights",
            description:
              "For each size, the effort, subagent split and subagent model the build agent ran with in this repository, how often their checks passed and what they cost, and the cheaper default the runs support. Runs where you, the agent or config chose the effort are left out, and unknown cost stays unknown.",
          }),
        ),
        HttpApiEndpoint.delete("resetWorkflow", `${root}/workflow`, {
          query: MemoryWorkflowResetQuery,
          success: described(Schema.Struct({ removed: Schema.Finite }), "How many runs were forgotten"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.workflow.reset",
            summary: "Reset workflow insights",
            description:
              "Forget the runs workflow insights learned from in this repository, for one size (`tier`) or every size. Learned defaults start again from nothing.",
          }),
        ),
        HttpApiEndpoint.get("model", `${root}/model`, {
          query: WorkspaceRoutingQuery,
          success: described(
            BrainSchema.ModelStatus,
            "The local search model, and how much of the repository's documents it has embedded",
          ),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.model.get",
            summary: "Get the search model",
            description:
              "Whether the local model Vector searches documents by meaning with is downloaded, downloading, ready or failed its check on this computer, with every model it can download (size, license, source and sha256) and how much of the repository's documents it has embedded. Until it is ready, search uses keywords and code links.",
          }),
        ),
        HttpApiEndpoint.post("changeModel", `${root}/model`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryModelPayload,
          success: described(BrainSchema.ModelStatus, "The search model after the change"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.model.update",
            summary: "Change the search model",
            description:
              "download starts the one-time download in the background (poll GET /memory/model); install copies the pinned files from a folder on this computer, for one with no network; remove deletes every downloaded model and the vectors made with it; pause and resume hold or continue embedding in the background. Each file is used only at its pinned size and sha256, except the Code-aware preview's tokenizer.json and tokenizer_config.json, which are checked by size and taken only from Hugging Face at the preview's pinned revision.",
          }),
        ),
        HttpApiEndpoint.get("documents", `${root}/documents`, {
          query: WorkspaceRoutingQuery,
          success: described(MemoryDocumentList, "The repository's documents, with settings, limits and progress"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.list",
            summary: "List documents",
            description:
              "Documents Vector keeps for the repository at `directory`: uploads, attachments, what the agent kept and the repository's own docs. Poll every couple of seconds while `indexing` is true.",
          }),
        ),
        HttpApiEndpoint.post("upload", `${root}/documents`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryDocumentUploadPayload,
          success: described(MemoryDocumentResult, "The document, queued to be read"),
          error: [MemoryApiError, MemoryTooLargeError],
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.upload",
            summary: "Upload a document",
            description:
              "Upload one file (at most 64 MB) as multipart form data. It is read on this computer into sections, passages and records. A file of the same name as a document here is refused with reason `version` unless `replace` is `true`.",
          }),
        ),
        HttpApiEndpoint.post("addPath", `${root}/documents/path`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryDocumentPathPayload,
          success: described(MemoryDocumentResult, "The document, queued to be read"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.path",
            summary: "Add a document by path",
            description:
              "Add a file on the computer the engine runs on: an absolute path the user chose, or a path inside the repository. Only regular files are read, never a link, and a repository path must not lead out of it.",
          }),
        ),
        HttpApiEndpoint.post("addText", `${root}/documents/text`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryDocumentTextPayload,
          success: described(MemoryDocumentResult, "The document, queued to be read"),
          error: [MemoryApiError, MemoryTooLargeError],
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.text",
            summary: "Add pasted text as a document",
            description: "Keep pasted text (at most 2 MB) as a Markdown document named `name`.",
          }),
        ),
        HttpApiEndpoint.post("probe", `${root}/documents/probe`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryDocumentProbePayload,
          success: described(MemoryDocumentProbe, "The file's format, pages and size in tokens"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.probe",
            summary: "Probe a document",
            description:
              "Read a file by path only for its format, pages and size in tokens, storing nothing, so the composer can suggest remembering it instead of sending it.",
          }),
        ),
        HttpApiEndpoint.get("document", `${root}/documents/:documentID`, {
          params: { documentID: DocumentID },
          query: WorkspaceRoutingQuery,
          success: described(MemoryDocumentDetail, "One document with its outline, first records and versions"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.get",
            summary: "Get a document",
            description:
              "One document: its outline, counts, first records, code links, held passages, warnings and versions.",
          }),
        ),
        HttpApiEndpoint.patch("updateDocument", `${root}/documents/:documentID`, {
          params: { documentID: DocumentID },
          query: WorkspaceRoutingQuery,
          payload: MemoryDocumentUpdatePayload,
          success: described(BrainSchema.Document, "The document after the change"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.update",
            summary: "Change a document",
            description:
              "Rename it, change who may see it, approve or reject a held document, read it again, or pause and resume its reading.",
          }),
        ),
        HttpApiEndpoint.delete("removeDocument", `${root}/documents/:documentID`, {
          params: { documentID: DocumentID },
          query: WorkspaceRoutingQuery,
          success: described(Schema.Boolean, "The document was forgotten"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.remove",
            summary: "Forget a document",
            description:
              "Forget a document and every version of it: its records, passages, links and kept copy. Vector does not keep it again on its own; you can always add it again.",
          }),
        ),
        HttpApiEndpoint.get("documentPage", `${root}/documents/:documentID/pages/:page`, {
          params: { documentID: DocumentID, page: Schema.String.annotate({ description: "A page number, from 1" }) },
          query: WorkspaceRoutingQuery,
          success: described(MemoryDocumentPage, "The page's text with the spans its records came from"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.page",
            summary: "Read a page of a document",
            description: "The text Vector read from one page of a paged document, with where each record's quote sits.",
          }),
        ),
        HttpApiEndpoint.get("documentFile", `${root}/documents/:documentID/file`, {
          params: { documentID: DocumentID },
          query: WorkspaceRoutingQuery,
          success: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array({ contentType: "application/octet-stream" })),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.documents.file",
            summary: "Download a document's original",
            description:
              "The original file as it was added, as an attachment, only while the repository keeps originals. The copy is not redacted.",
          }),
        ),
        HttpApiEndpoint.post("bootstrap", `${root}/bootstrap`, {
          query: WorkspaceRoutingQuery,
          payload: Schema.Struct({ model: Schema.optional(Schema.String) }),
          success: described(MemoryBootstrap, "A local scan and bounded document suggestions preview"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.bootstrap.prepare",
            summary: "Prepare a repository Brain bootstrap",
            description:
              "Scan eligible tracked repository documents and estimate at most four model requests. No model is called. Confirm the preview before requesting distillation; each request keeps only quote-locked proposals for review.",
          }),
        ),
        HttpApiEndpoint.get("distillEstimate", `${root}/documents/:documentID/distill`, {
          params: { documentID: DocumentID },
          query: MemoryDistillQuery,
          success: described(MemoryDistillEstimate, "What finding more with a model would send and may cost"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.distill.estimate",
            summary: "Estimate finding more with a model",
            description:
              "The sections a model would read for suggestions, the tokens sent, the output cap and, for a priced model, the cost at catalog rates; or why it would be refused. Nothing is sent.",
          }),
        ),
        HttpApiEndpoint.post("distill", `${root}/documents/:documentID/distill`, {
          params: { documentID: DocumentID },
          query: WorkspaceRoutingQuery,
          payload: MemoryDistillPayload,
          success: described(MemoryDistillResult, "The suggestions kept for review, and what the request spent"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.distill.run",
            summary: "Find more with a model",
            description:
              "Enabled in Settings > Memory. A model reads the document's sections where Vector's rules found little, in a hidden helper session, and each suggestion is kept only if its quote is the document's own words. Kept suggestions wait as proposed records. Codium requires explicit Brain-helper consent and its qualified floor model. Refused for a session a guest is in, a model that may train on prompts and the Zen gateway.",
          }),
        ),
        HttpApiEndpoint.get("records", `${root}/records`, {
          query: MemoryRecordQuery,
          success: described(MemoryRecordPage, "A page of records"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.records.list",
            summary: "List records",
            description:
              "Records Vector read from documents, in document order, or best first for `query`. Filter by `kind`, `document` and `status` (archived records are left out unless asked for); pass `cursor` for the next page.",
          }),
        ),
        HttpApiEndpoint.get("record", `${root}/records/:recordID`, {
          params: { recordID: RecordID },
          query: WorkspaceRoutingQuery,
          success: described(MemoryRecordDetail, "One record with its passage, links, conflicts and history"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.records.get",
            summary: "Get a record",
            description:
              "One record: the passage it came from, the code it is linked to, what it conflicts with and how it changed.",
          }),
        ),
        HttpApiEndpoint.patch("updateRecord", `${root}/records/:recordID`, {
          params: { recordID: RecordID },
          query: WorkspaceRoutingQuery,
          payload: MemoryRecordUpdatePayload,
          success: described(MemoryRecordResult, "The record after the change"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.records.update",
            summary: "Change a record",
            description:
              "Edit a record's text or kind, pin it, say it is not what Vector called it, forget or restore it, or save it as a memory entry. Edits and decisions hold when the document is read again.",
          }),
        ),
        HttpApiEndpoint.get("links", `${root}/links`, {
          query: MemoryLinksQuery,
          success: described(Schema.Array(BrainSchema.Link), "What is linked to the file"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.links",
            summary: "List a file's links",
            description:
              "Document records and passages linked to a file of the repository (by a definition, a use, a route, an env read, a constant or a path), with each link's state, and memory entries whose paths cover the file.",
          }),
        ),
        HttpApiEndpoint.get("review", `${root}/review`, {
          query: MemoryReviewQuery,
          success: described(Schema.Array(BrainSchema.ReviewItem), "What needs the user's look"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.review.list",
            summary: "List what needs a look",
            description:
              "Open items for the user: documents, rules and memory that disagree, linked code that drifted from what a document says (with values, such as 50 MB against 64 MB), and held documents, passages and records.",
          }),
        ),
        HttpApiEndpoint.patch("resolveReview", `${root}/review/:itemID`, {
          params: { itemID: ReviewItemID },
          query: WorkspaceRoutingQuery,
          payload: MemoryReviewPayload,
          success: described(MemoryReviewResult, "The item after the decision"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.review.resolve",
            summary: "Settle an item",
            description:
              "The user's decision on an item: dismiss it, keep the document or the code for drift (keeping the code saves a decision), keep one side of a conflict, or approve or reject held content. Vector never settles one itself.",
          }),
        ),
        HttpApiEndpoint.post("postingCheck", `${root}/posting-check`, {
          query: WorkspaceRoutingQuery,
          payload: MemoryPostingPayload,
          success: described(MemoryPostingResult, "What may be posted, and what overlaps the owner's memory"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.posting.check",
            summary: "Check text before Vector posts it",
            description:
              "Compares text Vector is about to post or commit with the owner's memory: how they work, what they told Vector about themselves, and private documents the given sessions recalled. A sentence that repeats one is taken out of text Vector wrote, and only shown for text the user typed. A fork's links and images may point only at GitHub.",
          }),
        ),
        HttpApiEndpoint.get("knowledge", `${root}/knowledge`, {
          query: MemoryKnowledgeQuery,
          success: described(Schema.Array(BrainSchema.Card), "Cards for the ids that are still there"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.knowledge",
            summary: "Resolve citations",
            description:
              "The cards for record, passage and document ids an answer cited, for citation chips. Ids that are gone or held are left out.",
          }),
        ),
        HttpApiEndpoint.get("research", `${root}/research`, {
          query: WorkspaceRoutingQuery,
          success: described(MemoryResearchList, "The repository's research runs, newest first"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.list",
            summary: "List research runs",
            description:
              "Deep research runs this repository's brain keeps: question, date, sources, notes, size and whether you kept it. Runs nobody keeps are deleted after `retain` days, and past `limit` bytes the oldest of them go first.",
          }),
        ),
        HttpApiEndpoint.delete("forgetAllResearch", `${root}/research`, {
          query: WorkspaceRoutingQuery,
          success: described(Schema.Finite, "How many runs were forgotten"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.forgetAll",
            summary: "Forget all research in this repository",
            description:
              "Forget every research run of the repository: their pages, notes and reports. Vector does not keep those pages again on its own.",
          }),
        ),
        HttpApiEndpoint.get("researchRun", `${root}/research/:runID`, {
          params: { runID: ResearchRunID },
          query: WorkspaceRoutingQuery,
          success: described(MemoryResearchDetail, "One run with its sources, notes and report"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.get",
            summary: "Get a research run",
            description:
              "One run: its plan, the queries it sent, its sources (skipped ones too), its notes and its latest report.",
          }),
        ),
        HttpApiEndpoint.delete("forgetResearch", `${root}/research/:runID`, {
          params: { runID: ResearchRunID },
          query: WorkspaceRoutingQuery,
          success: described(Schema.Boolean, "The run was forgotten"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.forget",
            summary: "Forget a research run",
            description:
              "Forget a run and everything it holds: its pages, notes and report. Vector does not keep those pages again on its own. The session keeps its messages.",
          }),
        ),
        HttpApiEndpoint.post("keepResearch", `${root}/research/:runID/keep`, {
          params: { runID: ResearchRunID },
          query: WorkspaceRoutingQuery,
          success: described(MemoryResearchDetail, "The run after it was kept"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.keep",
            summary: "Keep a research run",
            description:
              "Keep the run past the retention, and its report in the brain, where the owner's requests can recall it like any private document. Sessions with invited guests and models that may train on your prompts never get it. Its pages stay held. A run an invited guest acted in cannot be kept.",
          }),
        ),
        HttpApiEndpoint.get("exportResearch", `${root}/research/:runID/export`, {
          params: { runID: ResearchRunID },
          query: MemoryResearchExportQuery,
          success: Schema.Union([
            Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" })),
            Schema.String.pipe(HttpApiSchema.asText({ contentType: "application/json" })),
            Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array({ contentType: "application/pdf" })),
            Schema.Uint8Array.pipe(
              HttpApiSchema.asUint8Array({
                contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              }),
            ),
          ]),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.export",
            summary: "Export a research run",
            description:
              "The run as an attachment: the report with a bibliography as Markdown (default), Word (`format=docx`) or PDF (`format=pdf`). JSON contains the run, queries, sources, notes and report. Word and PDF are generated locally from saved text; no image or URL is fetched.",
          }),
        ),
        HttpApiEndpoint.get("researchSource", `${root}/research/:runID/sources/:sourceID`, {
          params: { runID: ResearchRunID, sourceID: ResearchSourceID },
          query: WorkspaceRoutingQuery,
          success: described(MemoryResearchSourceText, "A source with the text Vector saved from it"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.source",
            summary: "Read a research source",
            description:
              "One source of a run and the text Vector saved from its page, chunk by chunk, as citations open it.",
          }),
        ),
        HttpApiEndpoint.delete("forgetResearchSource", `${root}/research/:runID/sources/:sourceID`, {
          params: { runID: ResearchRunID, sourceID: ResearchSourceID },
          query: WorkspaceRoutingQuery,
          success: described(Schema.Boolean, "The source's page was forgotten"),
          error: MemoryApiError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "memory.research.forgetSource",
            summary: "Forget a research source",
            description:
              "Forget the text Vector saved from one page of a run. The source stays listed as forgotten, and a report saved after this marks the notes that quoted it. Vector does not keep that page again on its own.",
          }),
        ),
      )
      .annotateMerge(
        OpenApi.annotations({
          title: "memory",
          description: "Vector's memory: rules, saved preferences and what Vector learned, kept on this computer.",
        }),
      )
      .middleware(InstanceContextMiddleware)
      .middleware(WorkspaceRoutingMiddleware)
      .middleware(Authorization),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "vector HttpApi",
      version: "0.0.1",
      description: "Effect HttpApi surface for instance routes.",
    }),
  )
