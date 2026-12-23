export * as SessionContext from "./session-context"

import { Schema } from "effect"
import { NonNegativeInt } from "./schema"

/** What a session's model requests are made of, by size: names and token estimates only, never any prompt text. */
export const GroupKey = Schema.Literals([
  "system",
  "rules",
  "memory",
  "skills",
  "tools",
  "mcp",
  "unmeasured",
  "summary",
  "prompts",
  "replies",
  "results",
  "files",
  "notes",
  "reply",
])
export type GroupKey = typeof GroupKey.Type

export const Item = Schema.Struct({
  name: Schema.String.annotate({
    description:
      "An MCP server's name, a skill's name, or a rules file's path, relative to the project when it is inside it",
  }),
  tokens: NonNegativeInt,
  tools: Schema.optional(NonNegativeInt).annotate({ description: "How many tools an MCP server adds" }),
}).annotate({ identifier: "SessionContextItem" })
export interface Item extends Schema.Schema.Type<typeof Item> {}

export const Group = Schema.Struct({
  key: GroupKey,
  tokens: NonNegativeInt,
  tools: Schema.optional(NonNegativeInt).annotate({ description: "How many tool definitions the group holds" }),
  items: Schema.optional(Schema.Array(Item)),
}).annotate({ identifier: "SessionContextGroup" })
export interface Group extends Schema.Schema.Type<typeof Group> {}

export const Info = Schema.Struct({
  state: Schema.Literals(["empty", "measured", "estimated"]).annotate({
    description:
      "empty: no model has answered yet. measured: the parts add up to the tokens the provider reported for the last request and its reply. estimated: the history was compacted since, so the total is an estimate too.",
  }),
  tokens: NonNegativeInt.annotate({ description: "Tokens of the context in use" }),
  input: NonNegativeInt.annotate({ description: "Tokens of the last request, cached ones included" }),
  window: Schema.optional(NonNegativeInt).annotate({ description: "The model's context window, when it is known" }),
  free: Schema.optional(NonNegativeInt).annotate({
    description: "Tokens left before auto-compact runs, or before the window is full when it is off",
  }),
  compact: Schema.Struct({
    auto: Schema.Boolean,
    at: Schema.optional(NonNegativeInt).annotate({ description: "Where auto-compact runs" }),
    reserved: NonNegativeInt.annotate({ description: "Tokens of the window that auto-compact keeps free" }),
    limit: Schema.optional(NonNegativeInt).annotate({ description: "compaction.max_context, when it is set" }),
    last: Schema.optional(Schema.Finite).annotate({ description: "When the conversation in use was last compacted" }),
  }),
  groups: Schema.Array(Group),
  last: Schema.optional(
    Schema.Struct({
      messageID: Schema.String,
      providerID: Schema.String,
      modelID: Schema.String,
      agent: Schema.String,
      time: Schema.Finite,
    }),
  ).annotate({ description: "The last model request the provider answered" }),
  codium: Schema.Boolean.annotate({ description: "Vector Codium answered it, whose usage is shown in percent only" }),
}).annotate({ identifier: "SessionContext" })
export interface Info extends Schema.Schema.Type<typeof Info> {}
