import { Schema } from "effect"

import { Identifier } from "@/id/id"
import { SessionV2 } from "@vectordevai/core/session"
import { statics } from "@vectordevai/core/schema"

export const SessionID = SessionV2.ID
export type SessionID = Schema.Schema.Type<typeof SessionID>

export const MessageID = Schema.String.check(Schema.isStartsWith("msg")).pipe(
  Schema.brand("MessageID"),
  statics((s) => ({
    ascending: (id?: string) => s.make(Identifier.ascending("message", id)),
    /** For a message that is stored after `newest`, the conversation's newest one (Session.newestMessageID). */
    after: (newest: string | undefined) => s.make(Identifier.after("message", newest)),
  })),
)

export type MessageID = Schema.Schema.Type<typeof MessageID>

export const PartID = Schema.String.check(Schema.isStartsWith("prt")).pipe(
  Schema.brand("PartID"),
  statics((s) => ({
    ascending: (id?: string) => s.make(Identifier.ascending("part", id)),
  })),
)

export type PartID = Schema.Schema.Type<typeof PartID>
