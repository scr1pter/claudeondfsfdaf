import {
  expect,
  messagesOf,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  textOf,
  transcript,
  waitForReply,
} from "../helpers"
import {
  installPreload,
  openSessionID,
  PREVIEW_PROBE_ERRORS,
  sessionWithPreview,
  startDesktop,
  startWeb,
  toolCalls,
  type Desktop,
  type Web,
} from "./support"

// Feature 44: the browser agent. The engine's browser tool drives the desktop app's own agent browser (its browser
// bridge and browser-agent.ts, bundled and run in a real Electron under a virtual display), which loads the fake web on
// 127.0.0.1. Each test checks what the transcript shows, the calls the engine stored, what the scripted model was sent,
// and the requests the fake web received from the agent browser. Clicks and keys need the page on screen, in the
// Preview (see the Preview-closed test below), so the test that clicks opens the Preview first, as preview.spec.ts does.

test.use({ allowedErrors: PREVIEW_PROBE_ERRORS })

const state: { web?: Web; desktop?: Desktop } = {}
const web = () => state.web!

test.beforeAll(async () => {
  state.web = await startWeb()
  state.desktop = await startDesktop()
  await restartEngine({
    env: {
      VECTOR_BROWSER_BRIDGE_URL: state.desktop.bridge.url,
      VECTOR_BROWSER_BRIDGE_TOKEN: state.desktop.bridge.token,
    },
    // A model that reads images, so the browser takes screenshots for it.
    config: {
      provider: {
        scripted: {
          models: { "test-model": { attachment: true, modalities: { input: ["text", "image"], output: ["text"] } } },
        },
      },
    },
  })
})

test.afterAll(async () => {
  await restartEngine()
  await state.desktop?.stop()
  await state.web?.close()
})

test("with the shop open in Preview, the agent reads it, follows a link, goes back and searches", async ({
  page,
  model,
}) => {
  const shop = web().local("shop")
  const browse = (input: Record<string, unknown>) => ({ tools: [{ name: "browser", input }] })
  const preload = await installPreload(page, state.desktop!)
  const sessionID = await sessionWithPreview(page, model, preload, shop)
  await model.queue(
    browse({ action: "open_url", url: shop }),
    browse({ action: "read" }),
    browse({ action: "click", selector: "#about" }),
    browse({ action: "back" }),
    browse({ action: "type", selector: "#q", text: "blue widget" }),
    browse({ action: "press", key: "Enter" }),
    browse({ action: "read" }),
    { text: "The shop has 3 blue widgets in stock." },
  )
  await sendPrompt(page, "Find blue widgets in the local shop")
  await waitForReply(page, "The shop has 3 blue widgets in stock.")
  // The Preview followed the agent's browser to the search it submitted.
  await expect(page.getByRole("textbox", { name: "Browser address" })).toHaveValue(
    web().local("shop", "/search?q=blue+widget"),
  )

  // The agent browser loaded each page itself: the shop, the About page the click opened, and the search the typed
  // words and Enter submitted. Nothing asked: every page is on this computer.
  const hits = web().hits()
  expect(hits.map((hit) => `${hit.method} ${hit.site}${hit.path}${hit.query}`)).toEqual(
    expect.arrayContaining(["GET shop/", "GET shop/about", "GET shop/search?q=blue+widget"]),
  )
  expect(hits.find((hit) => hit.path === "/search")?.agent).toContain("Electron")
  await expect(page.locator('[data-component="dock-prompt"][data-kind="permission"]')).toHaveCount(0)

  // The engine stored every call as done, and the reads hold the page's text, fenced as web text.
  const calls = await toolCalls(sessionID, "browser")
  expect(calls.map((call) => [call.state?.input?.action, call.state?.status])).toEqual([
    ["open_url", "completed"],
    ["read", "completed"],
    ["click", "completed"],
    ["back", "completed"],
    ["type", "completed"],
    ["press", "completed"],
    ["read", "completed"],
  ])
  expect(calls[1].state?.output).toContain("Widget shop")
  expect(calls[1].state?.output).toContain("<untrusted_web_page")
  expect(calls[2].state?.output).toContain("About the shop")
  expect(calls[6].state?.output).toContain("Results for blue widget")

  // The model was sent the first read's page text as the tool's result (after the session's first exchange and the
  // open_url turn).
  const chats = await model.chats()
  expect(chats).toHaveLength(9)
  expect(textOf(messagesOf(chats[3].body).at(-1))).toContain("The best widgets in town.")

  // The transcript shows the browser's calls.
  await expect(transcript(page).getByText(/browser/i).first()).toBeVisible()
})

test("with Preview closed, the agent's click reaches the page", async ({ page, model }) => {
  test.fail(
    true,
    "bug: on Linux the agent browser's clicks and keys do nothing while no Preview shows the page, yet report success. " +
      "Repro: with Preview closed, the model calls browser open_url on a local page, then click #about (a link): the " +
      "tool says 'Clicked #about' but the page never leaves the shop and no request for /about is made; press Enter in " +
      "a search field likewise reports 'Pressed Enter' and submits nothing, and type falls back to setting the value. " +
      "The view sits in the hidden park window (browser-agent.ts parkWindow, show: false), which is never composited, " +
      "so sendInputEvent's mouse and key events never reach the page. The same Electron with the view in a shown " +
      "window (Preview open) navigates, as the test above shows.",
  )
  await model.queue(
    { tools: [{ name: "browser", input: { action: "open_url", url: web().local("shop") } }] },
    { tools: [{ name: "browser", input: { action: "click", selector: "#about" } }] },
    { tools: [{ name: "browser", input: { action: "read" } }] },
    { text: "I opened the About page." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Open the shop's About page")
  await waitForReply(page, "I opened the About page.")
  const sessionID = await openSessionID(page)
  const calls = await toolCalls(sessionID, "browser")
  expect(calls[1].state?.status).toBe("completed")
  expect(calls[1].state?.output).toContain("Clicked #about")
  // The click told the agent it worked; the page must have gone to About.
  expect(web().hits().map((hit) => `${hit.site}${hit.path}`)).toContain("shop/about")
  expect(calls[2].state?.output).toContain("Family run since 1999.")
})

test("the agent opens a second tab, lists, switches and closes tabs", async ({ page, model }) => {
  const browse = (input: Record<string, unknown>) => ({ tools: [{ name: "browser", input }] })
  await model.queue(
    browse({ action: "open_url", url: web().local("shop") }),
    browse({ action: "open_tab", url: web().local("shop", "/about") }),
    browse({ action: "list_tabs" }),
    browse({ action: "switch_tab", tab: "tab_1" }),
    browse({ action: "close_tab", tab: "tab_2" }),
    browse({ action: "list_tabs" }),
    { text: "One tab is left, on the shop." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Compare the shop's pages in two tabs")
  await waitForReply(page, "One tab is left, on the shop.")
  const sessionID = await openSessionID(page)

  const calls = await toolCalls(sessionID, "browser")
  expect(calls.map((call) => call.state?.status)).toEqual(Array(6).fill("completed"))
  const listed = calls[2].state?.output ?? ""
  expect(listed).toMatch(/- tab_1 Shop/)
  expect(listed).toMatch(/- tab_2 \(active\) About/)
  const after = calls[5].state?.output ?? ""
  expect(after).toMatch(/- tab_1 \(active\) Shop/)
  expect(after).not.toContain("tab_2")
  expect(web().hits().filter((hit) => hit.site === "shop" && hit.path === "/about").length).toBeGreaterThan(0)
})

test("a screenshot reaches the model as an image while Preview is closed", async ({ page, model }) => {
  test.fail(
    true,
    "bug: on Linux the agent browser's screenshot fails while no Preview shows the page. Repro: with Preview closed, " +
      "the model calls browser screenshot after open_url; the desktop's takeScreenshot (browser-agent.ts) runs " +
      "capturePage on the view parked in the hidden park window (show: false) and Electron answers UnknownVizError " +
      "('Current display surface not available for capture'), so the tool returns no image. Expected an image/png " +
      "attachment, as preview.spec.ts gets once Preview shows the same page.",
  )
  await model.queue(
    { tools: [{ name: "browser", input: { action: "open_url", url: web().local("shop") } }] },
    { tools: [{ name: "browser", input: { action: "screenshot" } }] },
    { text: "The screenshot shows the shop." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Take a screenshot of the local shop")
  await waitForReply(page, "The screenshot shows the shop.")
  const sessionID = await openSessionID(page)
  const shot = (await toolCalls(sessionID, "browser"))[1]
  expect(shot.state?.output ?? shot.state?.error).not.toContain("UnknownVizError")
  expect(shot.state?.attachments?.[0]?.mime).toBe("image/png")
  expect(shot.state?.attachments?.[0]?.url).toMatch(/^data:image\/png;base64,./)
})

test("handoff asks the user to finish in the browser; Continue and Cancel each reach the agent", async ({
  page,
  model,
}) => {
  await model.queue(
    {
      tools: [
        {
          name: "browser",
          input: { action: "handoff", url: web().local("shop", "/login"), reason: "Sign in to your shop account" },
        },
      ],
    },
    {
      tools: [{ name: "browser", input: { action: "handoff", url: web().local("shop", "/after"), reason: "Check out" } }],
    },
    { text: "Handoffs done." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Sign me in to the shop")
  const sessionID = await openSessionID(page)

  const dock = page.locator('[data-component="dock-prompt"][data-kind="question"]')
  await expect(dock).toBeVisible()
  await expect(dock).toContainText("Sign in to your shop account")
  await expect(dock).toContainText("Sign in or get past the paywall yourself in Preview, then press Continue.")
  await dock.getByRole("radio", { name: /^Continue/ }).click()
  await dock.getByRole("button", { name: "Submit", exact: true }).click()

  await expect(dock).toContainText("Check out")
  await dock.getByRole("radio", { name: /^Cancel/ }).click()
  await dock.getByRole("button", { name: "Submit", exact: true }).click()
  await waitForReply(page, "Handoffs done.")

  // The browser opened each page before it asked, and the agent heard what the user chose.
  expect(web().hits().map((hit) => `${hit.site}${hit.path}`)).toEqual(
    expect.arrayContaining(["shop/login", "shop/after"]),
  )
  const calls = await toolCalls(sessionID, "browser")
  expect(calls[0].state?.output).toContain("The user finished in the browser. Read the page they reached with read.")
  expect(calls[0].state?.output).toContain("Sign in")
  expect(calls[0].state?.metadata?.handoff).toBe("continued")
  expect(calls[1].state?.output).toContain("The user did not continue in the browser.")
  expect(calls[1].state?.metadata?.handoff).toBe("cancelled")
  const chats = await model.chats()
  expect(textOf(messagesOf(chats[1].body).at(-1))).toContain("The user finished in the browser.")
})

test("with Preview closed, the indicator names the agent's page; Stop closes its browser and Show opens Preview", async ({
  page,
  model,
}) => {
  const shop = web().local("shop")
  const preload = await installPreload(page, state.desktop!)
  await model.text("Ready.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Get ready")
  await waitForReply(page, "Ready.")
  const sessionID = await openSessionID(page)
  await preload.enable()
  const indicator = page.locator('[data-component="browser-activity"]')

  // The agent opens the shop with no Preview showing it: the indicator says so and names the page by its title.
  await model.queue({ tools: [{ name: "browser", input: { action: "open_url", url: shop } }] }, { text: "The shop is open." })
  await sendPrompt(page, "Open the local shop")
  await waitForReply(page, "The shop is open.")
  await expect(indicator).toContainText("Agent is using the browser")
  await expect(indicator).toContainText("Shop")

  // Stop closes the session's browser in the desktop, which then reports it closed, and the indicator goes.
  await indicator.getByRole("button", { name: "Stop", exact: true }).click()
  await expect(indicator).toBeHidden()
  const commands = async () =>
    (await preload.commands()).filter((item) => item.contextId === sessionID).map((item) => item.command)
  expect(await commands()).toContain("closeBrowser")
  await expect
    .poll(async () => (await state.desktop!.activity()).filter((item) => item.contextId === sessionID).at(-1))
    .toMatchObject({ closed: true, tabs: 0 })

  // The agent opens it again; Show opens Preview on the session's browser, which then shows the page.
  await model.queue(
    { tools: [{ name: "browser", input: { action: "open_url", url: shop } }] },
    { text: "The shop is open again." },
  )
  await sendPrompt(page, "Open the local shop again")
  await waitForReply(page, "The shop is open again.")
  await expect(indicator).toContainText("Shop")
  await indicator.getByRole("button", { name: "Show", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "Browser address" })).toHaveValue(shop)
  await expect.poll(commands).toContain("attach")
  await expect(indicator).toBeHidden()
})
