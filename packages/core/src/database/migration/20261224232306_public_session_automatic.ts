import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261224232306_public_session_automatic",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`session_public_share\` ADD \`automatic\` integer;`)
    })
  },
} satisfies DatabaseMigration.Migration
