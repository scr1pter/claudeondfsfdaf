import { afterEach, expect, test } from "bun:test"
import { Effect } from "effect"
import { AppRuntime } from "../../src/effect/app-runtime"
import { disposeAllInstancesAndEmitGlobalDisposed } from "../../src/server/global-lifecycle"
import { Server } from "../../src/server/server"
import { PtyPaths } from "../../src/server/routes/instance/httpapi/groups/pty"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

const testPty = process.platform === "win32" ? test.skip : test

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

// A settings save reloads every folder, or one folder. A terminal that was running (a dev server) keeps running, so it
// must still be listed and stoppable afterwards.
const reloads = {
  "every folder reloads": () => AppRuntime.runPromise(disposeAllInstancesAndEmitGlobalDisposed().pipe(Effect.orDie)),
  "its folder's own config is saved": async (app: ReturnType<typeof Server.Default>["app"], headers: HeadersInit) => {
    const saved = await app.request("/config", {
      method: "PATCH",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ lsp: false }),
    })
    expect(saved.status).toBe(200)
    await saved.text()
  },
}

for (const [name, reload] of Object.entries(reloads))
  testPty(`a running terminal can still be found and stopped after ${name}`, async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const headers = { "x-vector-directory": tmp.path }
    const app = Server.Default().app
    const created = await app.request(PtyPaths.create, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ command: "/usr/bin/env", args: ["sh", "-c", "sleep 30"], title: "dev" }),
    })
    expect(created.status).toBe(200)
    const info = await created.json()

    await reload(app, headers)

    const list = await app.request(PtyPaths.list, { headers })
    expect((await list.json()).map((item: { id: string }) => item.id)).toEqual([info.id])
    const found = await app.request(PtyPaths.get.replace(":ptyID", info.id), { headers })
    expect(found.status).toBe(200)
    const removed = await app.request(PtyPaths.remove.replace(":ptyID", info.id), { method: "DELETE", headers })
    expect(removed.status).toBe(200)
    const gone = await app.request(PtyPaths.get.replace(":ptyID", info.id), { headers })
    expect(gone.status).toBe(404)
  })
