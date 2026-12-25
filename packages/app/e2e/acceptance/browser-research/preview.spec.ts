import { signature } from "../../utils/app"
import { expect, newSession, openProject, restartEngine, sendPrompt, test, waitForReply } from "../helpers"
import {
  installPreload,
  listening,
  openPreview,
  openSessionID,
  PREVIEW_PROBE_ERRORS,
  serve,
  sessionWithPreview,
  startDesktop,
  startWeb,
  toolCalls,
  type Desktop,
  type Web,
} from "./support"

// Feature 46: the Preview panel. The page is the web build, so the desktop's preload is stood in for: window.api's
// runBrowserAgent and onBrowserAgentPageEvent reach the desktop's real browser agent in Electron (support.ts,
// startDesktop), as the desktop's IPC would, with a shown window of Electron's own standing in for the app's window
// the Preview attaches the agent's view to. Dev-server detection probes the same localhost ports a user's app would
// listen on, where this spec starts a small server of its own.

// The ports the Preview probes (preview-panel.tsx, PREVIEW_PROBE_PORTS).
const PROBE_PORTS = [5173, 3000, 3001, 5174, 4321, 8080, 8000, 4000, 4173, 1420]

test.use({ allowedErrors: PREVIEW_PROBE_ERRORS })

const state: { web?: Web; desktop?: Desktop } = {}

test.beforeAll(async () => {
  state.web = await startWeb()
  state.desktop = await startDesktop()
  await restartEngine({
    env: {
      VECTOR_BROWSER_BRIDGE_URL: state.desktop.bridge.url,
      VECTOR_BROWSER_BRIDGE_TOKEN: state.desktop.bridge.token,
    },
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

test("Preview finds the dev server, opens typed addresses and steps back and forward", async ({ page, model }) => {
  // The app's own port is skipped by detection; any other port someone else listens on makes it ambiguous.
  const busy = (await Promise.all(PROBE_PORTS.map(async (port) => ((await listening(port)) ? [port] : [])))).flat()
  const port = PROBE_PORTS.find((item) => !busy.includes(item))!
  expect(busy, "dev-server ports another process already listens on").toEqual([])
  const dev = await serve(port, "127.0.0.1", (at) =>
    at.startsWith("/page2")
      ? "<!doctype html><title>Second page</title><h1>Second page</h1>"
      : "<!doctype html><title>Dev app</title><h1>My dev app</h1><a href='/page2'>Next</a>",
  )
  const preload = await installPreload(page, state.desktop!)
  await model.text("Ready.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Get ready")
  await waitForReply(page, "Ready.")
  const sessionID = await openSessionID(page)
  await preload.enable()
  await openPreview(page)

  // Attached to this session's browser, then found the dev server and opened it in the agent browser.
  const address = page.getByRole("textbox", { name: "Browser address" })
  await expect(address).toHaveValue(new RegExp(`^http://localhost:${port}/?$`))
  const commands = await preload.commands()
  expect(commands.filter((command) => command.contextId === sessionID).map((command) => command.command)).toEqual(
    expect.arrayContaining(["attach", "openUrl"]),
  )
  await expect.poll(() => dev.hits().some((hit) => hit.path === "/" && hit.agent.includes("Electron"))).toBe(true)

  // A typed address opens in the same browser.
  await address.fill(`http://localhost:${port}/page2`)
  await address.press("Enter")
  await expect.poll(() => dev.hits().some((hit) => hit.path === "/page2" && hit.agent.includes("Electron"))).toBe(true)
  await expect(address).toHaveValue(`http://localhost:${port}/page2`)

  // Back and forward follow the browser's own history, as its page events report it.
  const back = page.getByRole("button", { name: "Go back" })
  const forward = page.getByRole("button", { name: "Go forward" })
  await expect(back).toBeEnabled()
  await expect(forward).toBeDisabled()
  await back.click()
  await expect(address).toHaveValue(new RegExp(`^http://localhost:${port}/?$`))
  await expect(forward).toBeEnabled()
  await forward.click()
  await expect(address).toHaveValue(`http://localhost:${port}/page2`)

  // The desktop's browser saw the same steps.
  const events = await state.desktop!.events()
  expect(events.filter((event) => event.contextId === sessionID).map((event) => event.url)).toEqual(
    expect.arrayContaining([`http://localhost:${port}/`, `http://localhost:${port}/page2`]),
  )

  if (await signature(page)) {
    await page.locator("[data-vxs-browser]").getByRole("button", { name: "More", exact: true }).click()
    await page.getByRole("menuitem", { name: "Open in your browser", exact: true }).click()
  }
  if (!(await signature(page))) await page.getByRole("button", { name: "Open in system browser" }).click()
  await expect.poll(() => preload.links()).toEqual([`http://localhost:${port}/page2`])
  await dev.close()
})

test("the agent's own browsing shows in Preview, and its screenshot is of the page there", async ({ page, model }) => {
  const shop = state.web!.local("shop")
  const preload = await installPreload(page, state.desktop!)
  const sessionID = await sessionWithPreview(page, model, preload)
  const address = page.getByRole("textbox", { name: "Browser address" })

  await model.queue(
    { tools: [{ name: "browser", input: { action: "open_url", url: shop } }] },
    { tools: [{ name: "browser", input: { action: "screenshot" } }] },
    { text: "I can see the shop." },
  )
  await sendPrompt(page, "Open the local shop and look at it")
  await waitForReply(page, "I can see the shop.")
  await expect(address).toHaveValue(shop)

  const shot = (await toolCalls(sessionID, "browser"))[1]
  expect(shot.state?.status).toBe("completed")
  expect(shot.state?.attachments?.[0]?.mime).toBe("image/png")
  expect(shot.state?.attachments?.[0]?.url).toMatch(/^data:image\/png;base64,./)
  // The model was sent the image with the tool's result.
  const chats = await model.chats()
  expect(JSON.stringify(chats.at(-1)?.body.messages)).toContain("data:image/png;base64,")
})
