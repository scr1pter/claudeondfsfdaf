export * as ConfigZdrV1 from "./zdr"

import { Schema } from "effect"
import type { DeepMutable } from "../../schema"

// The `zdr` block: zero data retention for every model call Vector makes on this computer. The engine reads it from
// your user config files alone (engine zdr/state.ts, through core zdr/policy.ts). A repository's config never sets it
// (the engine's projectExecutableConfig drops it), and neither do VECTOR_CONFIG_CONTENT or remote org config; a company
// can only lock it, with `locked_keys`.
//
// Every value is read loosely, on purpose, like the review block: a value the strict config decoder refused would
// fail the load of the whole user config. ZdrPolicy.read reads each one fail-closed instead: `enabled` is on unless it
// is exactly false, `web` is off unless it is exactly true, and an agreement it cannot read applies nowhere. A `zdr`
// that is not an object still fails the load. The block ships hidden: the published config.json leaves it out (engine
// script/schema.ts) until its docs ship.

export const Info = Schema.Struct({
  enabled: Schema.optional(Schema.Unknown).annotate({
    description: "Zero data retention for every model call. On unless this is false.",
  }),
  web: Schema.optional(Schema.Unknown).annotate({
    description: "Let the agent use the web while zero data retention is on. Off unless this is true.",
  }),
  attested: Schema.optional(Schema.Unknown).annotate({
    description:
      "Your zero data retention agreements, each with an id, an operator and the day you added it (attestedAt).",
  }),
}).annotate({ identifier: "ZdrConfig" })

export type Info = DeepMutable<Schema.Schema.Type<typeof Info>>
