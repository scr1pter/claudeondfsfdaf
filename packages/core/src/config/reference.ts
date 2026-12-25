export * as ConfigReference from "./reference"

import { Schema } from "effect"

// Plain values: the settings are copied before they are handed out, and a copy of a class is not one of its own.
export interface Git extends Schema.Schema.Type<typeof Git> {}
export const Git = Schema.Struct({
  repository: Schema.String,
  branch: Schema.String.pipe(Schema.optional),
  description: Schema.String.pipe(Schema.optional),
  hidden: Schema.Boolean.pipe(Schema.optional),
}).annotate({ identifier: "ConfigV2.Reference.Git" })

export interface Local extends Schema.Schema.Type<typeof Local> {}
export const Local = Schema.Struct({
  path: Schema.String,
  description: Schema.String.pipe(Schema.optional),
  hidden: Schema.Boolean.pipe(Schema.optional),
}).annotate({ identifier: "ConfigV2.Reference.Local" })

export const Entry = Schema.Union([Schema.String, Git, Local])
export type Entry = typeof Entry.Type

export const Info = Schema.Record(Schema.String, Entry)
export type Info = typeof Info.Type
