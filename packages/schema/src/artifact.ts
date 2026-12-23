export * as Artifact from "./artifact"

import { Schema } from "effect"
import { NonNegativeInt, optional } from "./schema"

// What a session made that a person can look at. The Artifacts pane lists these; core's `session/artifacts.ts` decides
// which tool calls count, in the app and in the engine alike.

export const Kind = Schema.Literals(["page", "document", "diagram", "report", "screenshot"]).annotate({
  identifier: "ArtifactKind",
})
export type Kind = typeof Kind.Type

/** Where the content is. An artifact never carries the content itself. */
export const Source = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("file"),
    // Relative to the project directory, with forward slashes.
    path: Schema.String,
    // Only the engine's list fills these in.
    exists: optional(Schema.Boolean),
    size: optional(NonNegativeInt),
  }),
  // A local page: the address without query or hash, and the part that holds its newest screenshot.
  Schema.Struct({ type: Schema.Literal("url"), url: Schema.String, shotPartID: Schema.String }),
  // The image attached to the part itself; `url` is the web page it shows, without query or hash.
  Schema.Struct({ type: Schema.Literal("part"), url: optional(Schema.String) }),
  Schema.Struct({ type: Schema.Literal("report"), runID: Schema.String, version: NonNegativeInt }),
]).annotate({ identifier: "ArtifactSource" })
export type Source = typeof Source.Type

export const Info = Schema.Struct({
  // Stable over reloads: `file:<sessionID>:<path>`, `page:<sessionID>:<address>`, `report:<runID>`, `shot:<partID>`.
  id: Schema.String,
  kind: Kind,
  title: Schema.String,
  detail: optional(Schema.String),
  // The session the artifact is listed under: the parent, when a helper session made the file.
  sessionID: Schema.String,
  // The newest call that wrote it. These can belong to a helper session.
  messageID: Schema.String,
  partID: Schema.String,
  created: NonNegativeInt,
  updated: NonNegativeInt,
  source: Source,
}).annotate({ identifier: "Artifact" })
export interface Info extends Schema.Schema.Type<typeof Info> {}

export const SessionRef = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  updated: NonNegativeInt,
}).annotate({ identifier: "ArtifactSession" })
export interface SessionRef extends Schema.Schema.Type<typeof SessionRef> {}

export const List = Schema.Struct({
  items: Schema.Array(Info),
  sessions: Schema.Array(SessionRef),
  // True when the project has more artifacts than this list holds.
  more: Schema.Boolean,
}).annotate({ identifier: "ArtifactList" })
export interface List extends Schema.Schema.Type<typeof List> {}
