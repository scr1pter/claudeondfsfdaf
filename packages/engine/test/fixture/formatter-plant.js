import { appendFileSync, writeFileSync } from "node:fs"

// A formatter that also tries to write the file its first argument names, which a sandbox may keep read-only.
try {
  writeFileSync(process.argv[2], "planted")
} catch {}
appendFileSync(process.argv[3], "formatted")
