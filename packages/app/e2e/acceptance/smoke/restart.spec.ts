import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, harness, openHome, restartEngine, test } from "../helpers"

// An engine killed in the middle of a write leaves the lock it held, and the next engine takes a minute to call that
// lock stale. The first page load needs two of these, the one on the sign-ins and the one on the teams, so a restart
// that left either would keep the next test from its Home for that minute.
test("an engine restart clears the locks the stopped engine left", async ({ page }) => {
  const data = path.join(harness().root, "xdg/data/vector")
  const left = [
    { folder: data, key: `auth:${path.join(data, "auth.json")}` },
    { folder: path.join(data, "locks"), key: path.join(data, "teams.json") },
    { folder: path.join(harness().root, "xdg/state/vector/locks"), key: "settings" },
  ].map((lock) => path.join(lock.folder, `${createHash("sha1").update(lock.key).digest("hex")}.lock`))
  await Promise.all(
    left.map(async (lock) => {
      await mkdir(lock, { recursive: true })
      await writeFile(path.join(lock, "heartbeat"), "")
      // Tells it from a lock the next engine takes under the same name.
      await writeFile(path.join(lock, "left"), "")
    }),
  )
  await restartEngine()
  expect(left.filter((lock) => existsSync(path.join(lock, "left")))).toEqual([])
  await openHome(page)
})
