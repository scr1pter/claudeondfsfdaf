import { EOL } from "os"
import * as Effect from "effect/Effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

// This command changes nothing. It says what v2 does with v1 data, including that v2 does not read v1 messages.
export default Runtime.handler(Commands.commands.migrate, () =>
  Effect.sync(() => {
    process.stdout.write(
      [
        "This command changes nothing.",
        "",
        "What v2 does with v1 data:",
        "- Sessions: v1 sessions share v2's database and show in v2 session lists. Their messages stay in v1's tables and are not copied: v2 shows none of them, and a v2 turn in a v1 session starts without them.",
        "- Settings: vector.json and vector.jsonc files in the v1 format are read as v2 settings each time they load. The files are not rewritten.",
        "- Database: its schema is brought up to date when it opens.",
      ].join(EOL) + EOL,
    )
  }),
)
