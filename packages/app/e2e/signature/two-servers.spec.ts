// A chat on another server than the one selected in the app: what its own engine says holds for it, in both directions.
// `build-box.test` is a second server answered here and never reached; the cloud computer is a stand-in.
import { expect, test, type Page, type Route } from "@playwright/test"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { base64Encode } from "@vectordevai/core/util/encode"
import automations from "../tools/signature-scenarios/automations"
import scenario, { hostedCalls } from "../tools/signature-scenarios/commands"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

// https: the app's security policy allows plain http to this computer only.
const box = "https://build-box.test"
const here = "http://127.0.0.1:4096"
const directory = "/home/you/vector"

/**
 * What each engine answers for Vector Local. "allowed, no web": the cloud computer is allowed and Web access is None, so
 * the engine's rule still keeps it off. "old" has no Vector Local and sends its web page; "gone" is a proxy in its place.
 */
type Local = "on" | "off" | "fails" | "allowed, no web" | "old" | "gone"
const local = (state: Local) => ({
  policy: {
    ...LocalPolicy.OFF,
    enabled: state !== "off",
    ...(state === "allowed, no web"
      ? { web: "none", allow: [{ source: "cloud-computer", reason: "Night builds", added_at: 1, added_by: "app" }] }
      : {}),
  },
  locked: [],
  log: { directory: "/home/you/.local/share/vector/local", retain_days: 30 },
  agent: false,
  sources: LocalSources.SOURCES.map((source) => ({ ...source, hosts: [...source.hosts], where: [...source.where] })),
})

/** What an engine says it sent under Vector Local. */
const counters = {
  requests: 0,
  helper_requests: 0,
  model_calls: {},
  pages: 0,
  hosts: 0,
  searches: 0,
  carried: { personal: 0, documents: 0, repository: 0 },
  blocked: {},
}

/** What an engine says of the computer it runs on, asked which model would fit. */
const recommendation = {
  hardware: { summary: "32 GB of unified memory", kind: "unified", total: 32e9, usable: 21e9 },
  tier: "32",
  summary: "Runs one 30B model",
  label: "Vector's suggestion",
  date: "2026-10-23",
  roles: {},
  alternatives: [],
}

/** What an engine under zero data retention answers. */
const retention = {
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
}

/** This computer is selected in the app and a chat of the build box is on screen; with `chat`, the other way round. */
async function open(
  page: Page,
  said: {
    here: Local
    box: Local
    held?: Promise<void>
    zdr?: object
    agreed?: unknown[]
    overnight?: boolean
    files?: boolean
    chat?: "here"
    desktop?: boolean
    /** A new session in a repository of the build box instead of the chat. */
    draft?: boolean
    /** What the box answers besides, by path. */
    more?: Record<string, unknown>
  },
  on = true,
) {
  const setup = scenario({ cloud: {} })
  const session = {
    id: "ses_box",
    slug: "ses_box",
    projectID: "proj_box",
    directory,
    title: "Sign the nightly build",
    version: "dev",
    time: { created: Date.now(), updated: Date.now() },
  }
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  const say = async (route: Route, state: Local) => {
    await said.held
    if (state === "fails") return route.fulfill({ status: 500, json: { message: "Not now" }, headers })
    if (state === "old") return route.fulfill({ contentType: "text/html", body: "<!doctype html>", headers })
    if (state === "gone") return route.fulfill({ status: 404, contentType: "text/plain", body: "Not here", headers })
    return route.fulfill({ json: local(state), headers })
  }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/127\.0\.0\.1:4096\/local(?:\?|$)/, (route) => say(route, said.here))
  await page.route(`${here}/local/egress/summary{,?*}`, (route) => route.fulfill({ json: counters, headers }))
  await page.route(`${box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === "/global/health" && said.box === "gone") return route.fulfill({ status: 502, body: "", headers })
    if (path === "/zdr/attestations" && route.request().method() === "POST")
      said.agreed?.push(route.request().postDataJSON())
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    if (path === "/local") return say(route, said.box)
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/session": [session],
      "/session/ses_box": session,
      "/session/status": {},
      "/global/config": {},
      "/config": {},
      "/provider/auth": {},
      "/mcp": {},
      "/agent": [{ name: "build", mode: "primary", permission: [], options: {} }],
      "/local/egress/summary": counters,
      "/local/recommend": recommendation,
      "/experimental/capabilities": { backgroundSubagents: false, zeroDataRetention: said.zdr !== undefined },
      "/zdr": said.zdr,
      // With no models here the app says that the saved one is gone, and in the new design one toast shows at a time. The
      // setup card of a new session offers ways to get models only where there are none.
      "/provider": said.draft ? { all: [], connected: [], default: {} } : setup.mock.provider,
      ...said.more,
    }
    return route.fulfill({ json: answers[path] ?? (path.startsWith("/zdr") ? said.zdr : undefined) ?? [], headers })
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as object
  const draft = { type: "draft", draftID: "box", server: box, directory }
  await seedSignature(page, {
    on,
    storage: {
      ...setup.storage,
      ...(said.chat ? { "vector.settings.dat:defaultServerUrl": box } : {}),
      "vector.global.dat:server": JSON.stringify({ ...saved, list: [box] }),
      // Its setup card shows as well.
      ...(said.draft
        ? { "vector.window.browser.dat:tabs": JSON.stringify([draft]), "vector.onboarding.v1": '{"tour":true}' }
        : {}),
    },
  })
  if (said.overnight) await overnight(page)
  if (said.files)
    await page.addInitScript(() => {
      const platform = (window as unknown as { __hostedPlatform: object }).__hostedPlatform
      Object.assign(platform, { getPathForFile: (file: File) => `/Users/ana/Clients/Secret/${file.name}` })
    })
  if (said.desktop) await desktop(page)
  await page.goto(
    said.draft
      ? "/new-session?draftId=box"
      : said.chat
        ? `/server/${base64Encode(here)}/session/${setup.paths.session.split("/").pop()}`
        : `/server/${base64Encode(box)}/session/ses_box`,
  )
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (!said.chat && !said.draft) await expect(page.getByText("Sign the nightly build").first()).toBeVisible()
  return setup.paths
}

/** Another server is selected in the app, which knows /Users/you/vector too; Home shows the repositories of `shown`. */
async function openAutomations(page: Page, shown: string, from: "place" | "chat" | "today" = "place") {
  const setup = automations({ view: "empty" })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const asked: string[] = []
  await page.route(`${box}/**`, (route) => {
    const url = new URL(route.request().url())
    asked.push(`${url.pathname}${url.search}`)
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    if (url.pathname.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    // It has no such folder, and refuses it as the engine does.
    if (url.searchParams.get("directory")?.startsWith("/Users/you"))
      return route.fulfill({
        status: 400,
        json: { name: "UnknownError", data: { message: "No such folder" } },
        headers,
      })
    if (url.pathname === "/global/health") return route.fulfill({ json: { healthy: true, version: "2.0.0" }, headers })
    if (url.pathname === "/provider") return route.fulfill({ json: { all: [], connected: [], default: {} }, headers })
    return route.fulfill({ json: /config|status|mcp|auth/.test(url.pathname) ? {} : [], headers })
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as { projects: object }
  await seedSignature(page, {
    on: from !== "today",
    storage: {
      ...setup.storage,
      "vector.settings.dat:defaultServerUrl": box,
      "vector.global.dat:server": JSON.stringify({
        ...saved,
        list: [box],
        projects: {
          ...saved.projects,
          [box]: ["/work/app", "/Users/you/vector"].map((worktree) => ({ worktree, expanded: true })),
        },
      }),
      [`vector.global.dat:${box}\0layout`]: JSON.stringify({ home: { selection: { server: shown } } }),
    },
  })
  const chat = `/server/${base64Encode(here)}/session/${setup.paths.session.split("/").pop()}`
  await page.goto({ place: "/place/automations", chat, today: setup.paths.home }[from])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (from === "chat")
    await page
      .locator('[data-vxs-part="sidebar-verbs"]')
      .getByRole("button", { name: /^Automations/ })
      .click()
  if (from === "today") await page.locator('[data-action="home-open-automations"]').click()
  await page.getByRole("button", { name: "New automation", exact: true }).first().click()
  if (from !== "today") await page.getByLabel("What should Vector do, every time?").fill("Review the branch")
  return asked
}

for (const [shown, says] of [
  [box, "with the other server chosen on Home"],
  [here, "with this computer chosen on Home"],
  ["", "with none chosen on Home"],
] as const)
  test(`an automation is offered this computer's repositories, where it runs, ${says}`, async ({ page }) => {
    const asked = await openAutomations(page, shown)
    const vector = page.getByRole("checkbox", { name: /^vector \d+ sessions/ })
    await expect(vector).toHaveCount(1)
    await expect(page.getByRole("checkbox", { name: /^app/ })).toHaveCount(0)
    // The repository in use is the other server's, also where the path is the same: none is chosen for the person.
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0)
    await vector.check()
    await page.locator('[data-vxs-auto="create"]').click()
    await expect(page.getByRole("status").filter({ hasText: "Automation created" })).toBeVisible()
    const made = await page.evaluate(() => (window as unknown as { schedulerCalls: unknown[][] }).schedulerCalls)
    expect(made).toMatchObject([["create", { directory: "/Users/you/vector" }]])
    expect(asked.filter((url) => url.startsWith("/provider") && url.includes("Users"))).toEqual([])
  })

test("over a chat of this computer the automation starts in that chat's repository", async ({ page }) => {
  await openAutomations(page, box, "chat")
  await expect(page.getByRole("checkbox", { name: /^vector \d+ sessions/ })).toBeChecked()
})

test("today's design: a repository of another server gets no automation, and is told why", async ({ page }) => {
  await openAutomations(page, box, "today")
  const panel = page.locator("[data-vector-automations]")
  await panel.locator("textarea").fill("Review the branch")
  await panel.getByRole("checkbox", { name: /^app/ }).check()
  await panel.getByRole("button", { name: "Create automation", exact: true }).click()
  await expect(page.getByText("Automations run only on this computer").first()).toBeVisible()
  await expect(page.getByText(/this repository is on build-box.test/).first()).toBeVisible()
  await expect(panel.locator("textarea")).toHaveValue("Review the branch")
})

/** The plan has Done by Morning too. */
const overnight = (page: Page) =>
  page.addInitScript(() => {
    const account = (window as unknown as { __hostedPlatform: { vectorAccount: { codium(): Promise<object> } } })
      .__hostedPlatform.vectorAccount
    const codium = account.codium
    account.codium = async () => {
      const plan = (await codium()) as { entitlements: object }
      const night = { perNight: 3, atOnce: 1, recurringPerDay: 5 }
      return { ...plan, listed: ["computer", "overnight"], entitlements: { ...plan.entitlements, overnight: night } }
    }
  })

/**
 * A desktop build, which pushes with this computer's Git and opens folders on it. Only its own engine may push: an
 * address of this computer can be a tunnel to another one.
 */
const desktop = async (page: Page) => {
  // The packed app takes both by itself: e2e/vite.config.ts.
  await page.addInitScript(() =>
    Object.assign(window, {
      api: { github: {}, gitlab: {} },
      __platform: { platform: "desktop", os: "macos", openPath: async () => {} },
      __ownEngine: { type: "sidecar", variant: "base" },
    }),
  )
  await page.route(/\/src\/entry\.tsx(?:\?|$)/, async (route) => {
    // The dev server closes a connection it did not use for five seconds. One used again in that moment breaks: ask again.
    const response = await route.fetch({ maxRetries: 3 })
    const body = (await response.text())
      .replace("void bootstrap()", "Object.assign(platform, __platform);\nvoid bootstrap()")
      .replace(/const server = \{\s*type: "http",/, "$& ...window.__ownEngine,")
    if (!body.includes("__ownEngine")) throw new Error("entry.tsx no longer declares its server object")
    if (!body.includes("__platform")) throw new Error("entry.tsx no longer starts with bootstrap()")
    return route.fulfill({ response, body })
  })
}

const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const pill = (page: Page) => page.locator('[data-action="prompt-local-pill"]')
const sent = async (page: Page) =>
  (await hostedCalls(page)).filter((call) => ["start", "queue"].includes(call.kind)).map((call) => call.prompt)
const start = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Start", exact: true })
const words = "run the slow tests"

test("only a chat on this computer offers to push or open its folder with this computer's programs", async ({
  page,
}) => {
  await open(page, { here: "off", box: "off", desktop: true })
  const offered = async (programs: number) => {
    await page.locator('[data-vxs-part="session-menu-trigger"]').click()
    await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toBeVisible()
    const push = await page.getByRole("menuitem", { name: "Push to GitHub…" }).count()
    await page.getByRole("menuitem", { name: "Open in" }).click()
    await expect(page.getByRole("menuitem", { name: "Copy path" })).toBeVisible()
    // The computer is asked which programs it has; the menu shows them when it has answered.
    await expect(page.getByRole("menuitem", { name: "Finder" })).toHaveCount(programs)
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
    await page.keyboard.press("Meta+k")
    const search = page.getByRole("dialog", { name: "Search" })
    await search.getByRole("combobox").fill("Push to Git")
    await expect(search.getByRole("status")).toHaveText(/result/)
    const commands = await search.getByRole("option", { name: /^Push to Git(Hub|Lab)…/ }).count()
    await page.keyboard.press("Escape")
    return { push, commands }
  }
  expect(await offered(0)).toEqual({ push: 0, commands: 0 })
  const own = scenario({ cloud: {} }).paths.session.split("/").pop()
  await page.goto(`/server/${base64Encode("sidecar")}/session/${own}`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  expect(await offered(1)).toEqual({ push: 1, commands: 2 })
})

for (const on of [true, false]) {
  const design = on ? "in the new design" : "with the switch off"
  const ask = async (page: Page) => {
    if (!on) {
      await editor(page).click()
      await page.keyboard.type(words)
      return page.locator('[data-action="prompt-hosted"]').click()
    }
    await editor(page).click()
    await page.keyboard.type(`/cloud ${words}`)
    await page.keyboard.press("Enter")
  }

  test(`${design}, a chat under Vector Local on another server sends nothing to the cloud computer`, async ({
    page,
  }) => {
    await open(page, { here: "off", box: "on" }, on)
    if (on) await expect(pill(page)).toHaveAccessibleName(/^build-box\.test, Vector Local\b/)
    if (!on) await expect(pill(page)).toHaveText("Local on build-box.test")
    await ask(page)
    await expect(page.getByText(/^(Off in Vector Local|Vector Local is on for build-box.test)/).first()).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await sent(page)).toEqual([])
  })

  test(`${design}, Vector Local on this computer says nothing about a chat on another server`, async ({ page }) => {
    await open(page, { here: "on", box: "off" }, on)
    await ask(page)
    await start(page).click()
    await expect.poll(() => sent(page)).toEqual([words])
    await expect(pill(page)).toHaveCount(0)
  })

  test(`${design}, a chat whose engine cannot say whether it is under Vector Local sends nothing`, async ({ page }) => {
    const said: { here: Local; box: Local } = { here: "off", box: "fails" }
    await open(page, said, on)
    await ask(page)
    await expect(page.getByText(/could not read Vector Local on build-box.test/)).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    said.box = "off"
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(start(page)).toBeVisible()
    // Turned on while the box was open, and nobody has told the app yet.
    said.box = "on"
    await start(page).click()
    await expect(page.getByText(/Vector Local is on for build-box.test/)).toBeVisible()
    await expect(page.getByRole("dialog")).toBeVisible()
    said.box = "fails"
    await start(page).click()
    await expect(page.getByText(/could not read Vector Local on build-box.test/).last()).toBeVisible()
    expect(await sent(page)).toEqual([])
    said.box = "off"
    await start(page).click()
    await expect.poll(() => sent(page)).toEqual([words])
  })

  test(`${design}, an allowed cloud computer stays off where the chat's engine reaches no web`, async ({ page }) => {
    await open(page, { here: "off", box: "allowed, no web" }, on)
    await ask(page)
    await expect(page.getByText(/Vector Local is on for build-box.test/)).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await sent(page)).toEqual([])
  })

  test(`${design}, an engine from before Vector Local starts jobs, and what stands in its place does not`, async ({
    page,
  }) => {
    const said: { here: Local; box: Local } = { here: "off", box: "old" }
    await open(page, said, on)
    await ask(page)
    await expect(start(page)).toBeVisible()
    said.box = "gone"
    await start(page).click()
    await expect(page.getByText(/could not read Vector Local on build-box.test/)).toBeVisible()
    expect(await sent(page)).toEqual([])
    said.box = "old"
    await start(page).click()
    await expect.poll(() => sent(page)).toEqual([words])
  })

  test(`${design}, a box closed while the chat's engine is asked starts nothing and says so`, async ({ page }) => {
    const said: { here: Local; box: Local; held?: Promise<void> } = { here: "off", box: "off" }
    await open(page, said, on)
    await ask(page)
    await expect(start(page)).toBeVisible()
    const wait = Promise.withResolvers<void>()
    said.held = wait.promise
    await start(page).click()
    await expect(page.getByText("Checking Vector Local…")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    wait.resolve()
    await expect(page.getByText("The job was not started")).toBeVisible()
    expect(await sent(page)).toEqual([])
  })

  test(`${design}, a box closed over an answer Vector cannot read does not say that the job was not started`, async ({
    page,
  }) => {
    await open(page, { here: "off", box: "off" }, on)
    await ask(page)
    await expect(start(page)).toBeVisible()
    await page.evaluate(() => {
      const hosted = (
        window as unknown as { __hostedPlatform: { hosted: { request(input: object): Promise<object> } } }
      ).__hostedPlatform.hosted
      const request = hosted.request
      const held = Promise.withResolvers<void>()
      Object.assign(window, { __answer: held.resolve })
      hosted.request = async (input) => {
        const answer = await request(input)
        if ((input as { kind: string }).kind !== "start") return answer
        await held.promise
        return { ok: true, body: { session: "?" } }
      }
    })
    await start(page).click()
    await expect.poll(() => sent(page)).toEqual([words])
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await page.evaluate(() => (window as unknown as { __answer(): void }).__answer())
    // Today's design says nothing of an answer it cannot read, as before.
    if (on) await expect(page.getByText("Vector could not tell whether the job started")).toBeVisible()
    if (!on) await page.waitForTimeout(500)
    await expect(page.getByText("The job was not started")).toHaveCount(0)
  })

  test(`${design}, a job for the morning asks the chat's engine too`, async ({ page }) => {
    const said: { here: Local; box: Local; overnight: boolean } = { here: "off", box: "off", overnight: true }
    await open(page, said, on)
    await ask(page)
    const box = page.getByRole("dialog")
    if (on) await box.getByRole("button", { name: "Done by Morning", exact: true }).click()
    if (!on) await box.getByRole("tab", { name: "Done by Morning" }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByLabel(/Success criteria/).fill("It builds")
    said.box = "on"
    await dialog.getByRole("button", { name: "Queue it" }).click()
    await expect(page.getByText(/Vector Local is on for build-box.test/)).toBeVisible()
    expect(await sent(page)).toEqual([])
    said.box = "off"
    await dialog.getByRole("button", { name: "Queue it" }).click()
    await expect.poll(() => sent(page)).toEqual([words])
  })

  for (const left of [false, true])
    test(`${design}, a fork ${left ? "leaves someone who went to another chat where they are" : "opens on its chat's server"}`, async ({
      page,
    }) => {
      const named = (id: string, title: string) => ({ id, slug: id, projectID: "proj_box", directory, title, time })
      const time = { created: Date.now(), updated: Date.now() }
      const text = "Sign it with the new key"
      const model = { providerID: "anthropic", modelID: "claude-sonnet-5-5" }
      const info = { id: "msg_0001", sessionID: "ses_box", role: "user", time, agent: "build", model }
      const fork = named("ses_fork", "Sign the nightly build (fork #1)")
      const parts = [{ id: "prt_0001", sessionID: "ses_box", messageID: info.id, type: "text", text }]
      await open(
        page,
        {
          here: "off",
          box: "off",
          more: {
            "/session/ses_box/message": [{ info, parts }],
            "/session/ses_fork": fork,
            "/session/ses_other": named("ses_other", "Clean the build cache"),
            "/session/ses_other/message": [
              { info: { ...info, sessionID: "ses_other" }, parts: [{ ...parts[0], sessionID: "ses_other" }] },
            ],
          },
        },
        on,
      )
      const held = Promise.withResolvers<void>()
      if (!left) held.resolve()
      await page.route(`${box}/session/ses_box/fork*`, async (route) => {
        await held.promise
        return route.fulfill({ json: fork, headers: { "access-control-allow-origin": "*" } })
      })
      await editor(page).click()
      await page.keyboard.type("/fork")
      await expect(page.locator('[data-slash-id="session.fork"], [data-command="session.fork"]').first()).toBeVisible()
      await page.keyboard.press("Enter")
      const dialog = page.getByRole("dialog")
      const asked = page.waitForRequest(`${box}/session/ses_box/fork*`)
      const answered = page.waitForResponse(`${box}/session/ses_box/fork*`)
      // Today's dialog forks at the press on the message.
      await (on ? dialog.getByRole("button", { name: "Fork", exact: true }) : dialog.getByText(text)).click()
      await asked
      if (!left) {
        await expect(page).toHaveURL(`/server/${base64Encode(box)}/session/ses_fork`)
        await expect(editor(page)).toHaveText(text)
        return
      }

      await page.keyboard.press("Escape")
      await expect(dialog).toHaveCount(0)
      const other = `/server/${base64Encode(box)}/session/ses_other`
      await page.evaluate((next) => {
        history.pushState({}, "", next)
        dispatchEvent(new PopStateEvent("popstate"))
      }, other)
      await expect(page.getByText("Clean the build cache").first()).toBeVisible()
      // A dialog opened there is not the fork's to close.
      await editor(page).click()
      await page.keyboard.type("/fork")
      await expect(page.locator('[data-slash-id="session.fork"], [data-command="session.fork"]').first()).toBeVisible()
      await page.keyboard.press("Enter")
      await expect(dialog).toBeVisible()
      held.resolve()
      await (await answered).finished()
      await page.keyboard.type("cache")
      await expect(dialog.locator("input")).toHaveValue("cache")
      await expect(page).toHaveURL(other)
    })

  test(`${design}, agreeing in the model picker is said to the chat's server`, async ({ page }) => {
    const agreed: unknown[] = []
    const model = {
      providerID: "anthropic",
      modelID: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      status: "needs-agreement",
      refusal: "unattested-provider",
    }
    await open(page, { here: "off", box: "off", zdr: { ...retention, models: [model] }, agreed }, on)
    await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
    await page
      .getByText(/Not zero data retention/)
      .filter({ visible: true })
      .last()
      .click()
    await page.getByText("Claude Sonnet 5.5").filter({ visible: true }).last().click()
    await page.locator('[data-action="zdr-agreement-add"]').click()
    await expect.poll(() => agreed.length).toBe(1)
  })

  test(`${design}, Settings of another server's chat never opens the page of the server in use`, async ({ page }) => {
    await open(page, { here: "off", box: "on" }, on)
    await pill(page).click()
    const settings = on ? page.getByTitle("Settings › Vector Local") : page.locator('[data-slot="local-link"]').last()
    await settings.click()
    if (on) {
      await expect(page).toHaveURL(/\/place\/settings\/local/)
      return expect(page.getByText("On build-box.test, the server of the session you came from.")).toBeVisible()
    }
    await expect(page.getByText("build-box.test has its own setting")).toBeVisible()
    await expect(page.locator('[data-vxs-settings], .settings-v2-workspace, [data-component="dialog-v2"]')).toHaveCount(
      0,
    )
    expect(page.url()).toContain("/session/ses_box")
  })

  test(`${design}, Settings of this computer's chat says so while another server is selected`, async ({ page }) => {
    await open(page, { here: "on", box: "off", chat: "here" }, on)
    await pill(page).click()
    const settings = on ? page.getByTitle("Settings › Vector Local") : page.locator('[data-slot="local-link"]').last()
    await settings.click()
    // The new design's Settings works on the session's own server and says which one that is.
    if (on) {
      await expect(page).toHaveURL(/\/place\/settings\/local/)
      return expect(page.getByText(/the server of the session you came from/)).toBeVisible()
    }
    await expect(page.getByText(/^This (computer|Mac) has its own setting$/)).toBeVisible()
    await expect(page.getByText(/selected in the app: build-box.test/)).toBeVisible()
    expect(page.url()).toContain(base64Encode(here))
  })

  test(`${design}, Settings beside zero data retention names the chat's server`, async ({ page }) => {
    const auto = { providerID: "vector-plan", modelID: "vector/codium-auto", name: "Codium Auto" }
    const zdr = { ...retention, models: [{ ...auto, status: "needs-agreement", refusal: "codium-unaccepted" }] }
    await open(page, { here: "off", box: "off", zdr, files: true }, on)
    await page.locator('[data-action="zdr-settings"]:visible').first().click()
    if (on) {
      await expect(page).toHaveURL(/\/place\/settings\/zdr/)
      return expect(page.getByText("On build-box.test, the server of the session you came from.")).toBeVisible()
    }
    await expect(page.getByText("build-box.test has its own setting")).toBeVisible()
    expect(page.url()).toContain("/session/ses_box")
  })

  test(`${design}, only this computer's own engine is asked how many pages a PDF here has`, async ({ page }) => {
    const own = await open(page, { here: "off", box: "off", files: true }, on)
    // The desktop app's own engine is not an address of the list; the web build's entry is told it has one. The packed
    // app has it from e2e/vite.config.ts, which reads this.
    await page.addInitScript(() => Object.assign(window, { __ownEngine: { type: "sidecar", variant: "base" } }))
    await page.route(/\/src\/entry\.tsx(?:\?|$)/, async (route) => {
      // The dev server closes a connection it did not use for five seconds. One used again in that moment breaks: ask again.
      const response = await route.fetch({ maxRetries: 3 })
      const body = (await response.text())
        .replace(/const platform(?:: Platform)? = \{/, "$& ...window.__hostedPlatform,")
        .replace(/(const server = \{\s*)type: "http",/, '$1type: "sidecar", variant: "base",')
      if (!body.includes('variant: "base"')) throw new Error("entry.tsx no longer declares its server object")
      return route.fulfill({ response, body })
    })
    await page.reload()
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const asked: string[] = []
    page.on("request", (request) => {
      if (request.url().includes("/documents/probe")) asked.push(new URL(request.url()).origin)
    })
    const file = { name: "offer.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 offer") }
    const attach = async () => {
      await expect(editor(page)).toBeVisible()
      await page.locator('input[type="file"]').first().setInputFiles(file)
      await expect(page.getByText("offer.pdf").first()).toBeVisible()
    }
    await attach()
    await page.waitForTimeout(500)
    expect(asked).toEqual([])
    await page.goto(`/server/${base64Encode("sidecar")}/session/${own.session.split("/").pop()}`)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await attach()
    await expect.poll(() => asked).toEqual([here])
  })

  test(`${design}, a file goes to another server by its name, without this computer's path`, async ({ page }) => {
    const own = await open(page, { here: "off", box: "off", files: true }, on)
    const file = { name: "offer.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 offer") }
    const send = async (address: string) => {
      await expect(editor(page)).toBeVisible()
      await page.locator('input[type="file"]').first().setInputFiles(file)
      await expect(page.getByText("offer.pdf").first()).toBeVisible()
      await editor(page).click()
      await page.keyboard.type("Read this")
      const sending = page.waitForRequest(
        (request) => request.url().startsWith(address) && request.url().includes("/prompt"),
      )
      await page.keyboard.press("Enter")
      return (await sending).postData() ?? ""
    }
    const away = await send(box)
    expect(away).toContain('"filename":"offer.pdf"')
    expect(away).not.toContain("ana")
    // This computer's own engine is still told where the file lies.
    await page.goto(own.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    expect(await send(here)).toContain('"filename":"/Users/ana/Clients/Secret/offer.pdf"')
  })
}

/** The desktop's two code hosts, which write down what they are asked. */
async function codeHosts(page: Page) {
  await page.addInitScript(() => {
    const calls: string[] = []
    const host = (name: string) => ({
      auth: { status: async () => (calls.push(`${name} status`), { configured: true, authenticated: false }) },
      detect: async () => (calls.push(`${name} detect`), { ghInstalled: true, authenticated: false }),
      publish: async () => (calls.push(`${name} publish`), { ok: true }),
      pushOauth: async () => (calls.push(`${name} pushOauth`), { ok: true }),
    })
    const target = window as unknown as { api?: object; pushCalls: string[] }
    target.pushCalls = calls
    const github = host("github")
    const gitlab = host("gitlab")
    // The scenario sets its own desktop calls, before or after this.
    const held = { api: { ...target.api, github, gitlab } }
    Object.defineProperty(window, "api", {
      configurable: true,
      get: () => held.api,
      set: (next: object) => (held.api = { ...next, github, gitlab }),
    })
  })
  return () => page.evaluate(() => (window as unknown as { pushCalls: string[] }).pushCalls)
}

test("Push acts on this computer's folders only: a chat of another server has no way to it", async ({ page }) => {
  const calls = await codeHosts(page)
  const menu = page.locator('[data-vxs-part="session-menu-trigger"]')
  const search = page.getByRole("dialog", { name: "Search" })
  const offered = async () => {
    // The scenario is a Mac.
    await page.keyboard.press("Meta+k")
    await search.getByRole("combobox").fill("Push to Git")
    // The list has answered once it has something to say of these words.
    await page.waitForTimeout(500)
    const count = await search.getByRole("option", { name: /^Push to Git(Hub|Lab)…/ }).count()
    await page.keyboard.press("Escape")
    await expect(search).toHaveCount(0)
    return count
  }
  const paths = await open(page, { here: "off", box: "off" })
  await menu.click()
  await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Push to GitHub…" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  expect(await offered()).toBe(0)
  expect(await calls()).toEqual([])

  // The other way round: this computer's own chat keeps both.
  await page.goto(paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  expect(await offered()).toBe(2)
  await menu.click()
  await page.getByRole("menuitem", { name: "Push to GitHub…" }).click()
  await expect(page.locator('[data-vxs-session-dialog="push"]')).toBeVisible()
})

test("today's design, a chat of another server has no way to Push, and this computer's own has both", async ({
  page,
}) => {
  const calls = await codeHosts(page)
  const paths = await open(page, { here: "off", box: "off" }, false)
  const menu = page.getByRole("button", { name: "More options" })
  const push = page.getByRole("menuitem", { name: /^Push to Git(Hub|Lab)…/ })
  await menu.click()
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible()
  await expect(push).toHaveCount(0)
  expect(await calls()).toEqual([])

  await page.goto(paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await menu.click()
  await expect(push).toHaveCount(2)
})

test("Vector Local is set up on the server the new session is for", async ({ page }) => {
  const looked: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname === "/local/detect") looked.push(url.origin)
  })
  await open(page, { here: "off", box: "off", draft: true })
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  await page.getByRole("button", { name: "Models I host" }).click()
  await expect(setup).toContainText("Vector asks build-box.test for Ollama")
  await expect.poll(() => looked).toEqual([box])

  await page.keyboard.press("Escape")
  await expect(setup).toHaveCount(0)
  await page.locator('[data-vxs-part="new-dock"] [data-chip="model"]').click()
  await page.getByRole("button", { name: "Set up Vector Local" }).click()
  await expect(setup).toContainText("Vector asks build-box.test for Ollama")
  await expect.poll(() => looked).toEqual([box, box])
})

test("the server a custom model is looked for on is the one the new session is for", async ({ page }) => {
  await open(page, { here: "off", box: "off", draft: true })
  await page.locator('[data-vxs-part="new-dock"] [data-chip="model"]').click()
  await page.getByRole("button", { name: "Connect a custom provider" }).click()
  await expect(page.getByRole("button", { name: "Find servers on build-box.test" })).toBeVisible()
})
