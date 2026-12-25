import { afterAll, expect } from "bun:test"
import path from "node:path"
import { rm } from "node:fs/promises"
import { Global } from "@vectordevai/core/global"
import { Effect } from "effect"
import { AppRuntime } from "@/effect/app-runtime"
import { Permission } from "@/permission"
import { InstanceStore } from "@/project/instance-store"
import { SessionID } from "@/session/schema"
import { Server } from "../../src/server/server"
import { HttpApiApp } from "../../src/server/routes/instance/httpapi/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { it } from "../lib/effect"

// What Settings said about a site in Vector's browser, before the engine started.

const file = path.join(Global.Path.config, "vector.json")

/** The server reads the file once, as it starts, and the file before this one may have started it in this process. */
async function stopServer() {
  if (HttpApiApp.webHandler.loaded()) await HttpApiApp.webHandler().dispose()
  HttpApiApp.webHandler.reset()
  Server.Default.reset()
}

afterAll(async () => {
  await rm(file, { force: true })
  // Nor may the files after this one get a server that holds these rules.
  await stopServer()
  await disposeAllInstances()
  await resetDatabase()
})

it.live(
  "a site set to ask still asks after a restart, whatever a trusted repository or an agent's own rules allow",
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireRelease(
      Effect.promise(() => tmpdir({ git: true })),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    )
    // Hundreds of imported sites under "allow" for new ones: reading them must not hold up the start.
    const many = Array.from({ length: 600 }, (_, at) => [`https://site${at}.test`, `https://*.site${at}.test`]).flat()
    const asks = {
      ...Object.fromEntries(many.map((pattern) => [pattern, "ask"])),
      "https://imported.test": "ask",
      "https://*.imported.test": "ask",
      "https://undone.test": "ask",
    }
    yield* Effect.promise(() =>
      Bun.write(
        file,
        JSON.stringify({
          permission: {
            browser_external: { "*": "allow", ...asks },
            // A wider rule after it undoes the one for the site, as in the file's own order.
            browser_interact: { "https://undone.test": "ask", "*": "allow" },
          },
        }),
      ),
    )
    const started = yield* Effect.promise(async () => {
      await stopServer()
      return Server.Default().app.request("/global/config")
    })
    expect(started.status).toBe(200)

    const allowed = (permission: string, url: string) =>
      Effect.promise(() =>
        AppRuntime.runPromise(
          InstanceStore.Service.use((store) =>
            store.provide(
              { directory: tmp.path },
              Permission.Service.use((service) =>
                service.canAllow!({
                  sessionID: SessionID.make("ses_site"),
                  permission,
                  patterns: [url],
                  always: [url],
                  metadata: {},
                  // The run's rules once a trusted repository's config is merged over the person's.
                  ruleset: [{ permission: "browser_*", pattern: "*", action: "allow" }],
                }),
              ),
            ),
          ),
        ),
      )
    expect(yield* allowed("browser_external", "https://imported.test")).toBe(false)
    expect(yield* allowed("browser_external", "https://mail.imported.test")).toBe(false)
    expect(yield* allowed("browser_external", "https://other.test")).toBe(true)
    expect(yield* allowed("browser_interact", "https://undone.test")).toBe(true)
  }),
)
