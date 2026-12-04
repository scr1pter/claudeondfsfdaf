import { EOL } from "os"
import * as Effect from "effect/Effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

// v2 reads v1 data where it is, so nothing has to move: this command says what v2 does with it and changes nothing.
export default Runtime.handler(Commands.commands.migrate, () =>
  Effect.sync(() => {
    process.stdout.write(
      [
        "Nothing to migrate. This command changes nothing.",
        "",
        "v2 uses v1 data where it is:",
        "- Sessions: v1 sessions share v2's database and show in v2 session lists. Their messages stay in v1's tables and are not copied: v2 shows none of them, and a v2 turn in a v1 session starts without them.",
        "- Settings: vector.json and vector.jsonc files in the v1 format are read as v2 settings each time they load. The files are not rewritten.",
        "- Database: its schema is brought up to date when it opens.",
      ].join(EOL) + EOL,
    )
  }),
)
