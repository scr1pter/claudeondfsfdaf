export * as ConfigPermissionV1 from "./permission"

import { Schema, SchemaGetter } from "effect"
import { Wildcard } from "../../util/wildcard"

export const Action = Schema.Literals(["ask", "allow", "deny"]).annotate({ identifier: "PermissionActionConfig" })
export type Action = Schema.Schema.Type<typeof Action>

export const Object = Schema.Record(Schema.String, Action).annotate({ identifier: "PermissionObjectConfig" })
export type Object = Schema.Schema.Type<typeof Object>

export const Rule = Schema.Union([Action, Object]).annotate({ identifier: "PermissionRuleConfig" })
export type Rule = Schema.Schema.Type<typeof Rule>

// Known permission keys get explicit types in the Effect schema for generated
// docs/types. The last rule that matches counts, so the keys keep the order the
// user wrote them in wherever the rules are read or written, over HTTP too: the
// app works out from that order what Manual still asks about.
const InputObject = Schema.StructWithRest(
  Schema.Struct({
    read: Schema.optional(Rule),
    edit: Schema.optional(Rule),
    glob: Schema.optional(Rule),
    grep: Schema.optional(Rule),
    list: Schema.optional(Rule),
    bash: Schema.optional(Rule),
    task: Schema.optional(Rule),
    external_directory: Schema.optional(Rule),
    todowrite: Schema.optional(Action),
    question: Schema.optional(Action),
    webfetch: Schema.optional(Action),
    websearch: Schema.optional(Action),
    lsp: Schema.optional(Rule),
    doom_loop: Schema.optional(Action),
    skill: Schema.optional(Rule),
  }),
  [Schema.Record(Schema.String, Rule)],
).annotate({ parseOptions: { propertyOrder: "original" } })

const InputSchema = Schema.Union([Action, InputObject])

const normalizeInput = (input: Schema.Schema.Type<typeof InputSchema>): Schema.Schema.Type<typeof InputObject> =>
  typeof input === "string" ? { "*": input } : input

export const Info = InputSchema.pipe(
  Schema.decodeTo(InputObject, {
    decode: SchemaGetter.transform(normalizeInput),
    encode: SchemaGetter.passthrough({ strict: false }),
  }),
).annotate({ identifier: "PermissionConfig" })
type _Info = Schema.Schema.Type<typeof InputObject>
export type Info = { -readonly [K in keyof _Info]: _Info[K] }

/**
 * The older tools and the permission, merged with the tools first, in the order they count: the tools come before all
 * other rules, and one the permission names too has its place there. A tool switched off after a wider one the
 * permission names, such as "*", still comes after that one.
 */
export function afterTools(merged: Info, permission: Info): Info {
  const names = globalThis.Object.keys(merged)
  const named = (tool: string) => globalThis.Object.hasOwn(permission, tool)
  const tools = names.filter((tool) => !named(tool))
  const wider = (tool: string) =>
    merged[tool] === "deny"
      ? names.slice(0, names.indexOf(tool)).findLast((name) => named(name) && Wildcard.match(tool, name))
      : undefined
  return globalThis.Object.fromEntries(
    [
      ...tools.filter((tool) => !wider(tool)),
      ...globalThis.Object.keys(permission).flatMap((name) => [name, ...tools.filter((tool) => wider(tool) === name)]),
    ].map((name) => [name, merged[name]!]),
  )
}
