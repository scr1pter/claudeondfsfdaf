import { readdir, rm } from "node:fs/promises"
import path from "node:path"
import { expect, harness, restartEngine } from "../helpers"

// Steps the zero data retention specs share.

/** Turns zero data retention on or off as its owner, over the engine's own route. */
export async function setZdr(enabled: boolean) {
  const response = await fetch(`${harness().engine}/zdr`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled, confirm: true }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  expect((await response.json()).enabled).toBe(enabled)
}

/**
 * The default engine again, with nothing confirmed. Zero data retention keeps its confirmed state in the engine's state
 * and data folders, which an engine restart keeps: without removing it, every later engine of the run would start with
 * zero data retention on.
 */
export async function forgetZdr() {
  for (const folder of ["xdg/state/vector", "xdg/data/vector"].map((name) => path.join(harness().root, name))) {
    const files = await readdir(folder).catch(() => [])
    await Promise.all(
      files
        .filter((file) => file.startsWith("zdr-confirmed-"))
        .map((file) => rm(path.join(folder, file), { force: true })),
    )
  }
  await restartEngine()
}
