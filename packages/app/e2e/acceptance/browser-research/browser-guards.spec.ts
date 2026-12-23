import { expect, harness, newSession, openProject, restartEngine, sendPrompt, test, waitForIdle, waitForReply } from "../helpers"
import {
  answerAsk,
  installPreload,
  permissionDock,
  PREVIEW_PROBE_ERRORS,
  sessionWithPreview,
  startDesktop,
  startWeb,
  toolCalls,
  type Desktop,
  type Web,
} from "./support"

// Feature 45: the asks before the agent browser acts on an external page, the extra ask before a click that orders,
// consents or posts, and the guard that never types into a password field. The shop is the fake web's, on an
// external-looking name (shop.web.test) that the agent browser in Electron maps to 127.0.0.1. Each ask is checked in
// the dock and among the engine's pending asks; what was placed or posted is read from the fake web's requests. A click
// reaches a page only while the Preview shows it (browser-agent.spec.ts has the bug), so the tests whose click would
// order, post or send a form open the Preview first, as a user watching the agent would.

test.use({ allowedErrors: PREVIEW_PROBE_ERRORS })

const state: { web?: Web; desktop?: Desktop } = {}
const web = () => state.web!
const browse = (input: Record<string, unknown>) => ({ tools: [{ name: "browser", input }] })

test.beforeAll(async () => {
  state.web = await startWeb()
  state.desktop = await startDesktop()
  await restartEngine({
    env: {
      VECTOR_BROWSER_BRIDGE_URL: state.desktop.bridge.url,
      VECTOR_BROWSER_BRIDGE_TOKEN: state.desktop.bridge.token,
    },
  })
})

test.afterAll(async () => {
  await restartEngine()
  await state.desktop?.stop()
  await state.web?.close()
})

test("an order on an external shop asks to open it, to act on it and to place the order", async ({ page, model }) => {
  const origin = new URL(web().url("shop")).origin
  const sessionID = await sessionWithPreview(page, model, await installPreload(page, state.desktop!))
  await model.queue(browse({ action: "open_url", url: web().url("shop") }), browse({ action: "click", selector: "#buy" }), {
    text: "Your widget is ordered.",
  })
  await sendPrompt(page, "Buy me a widget from the shop")
  const directory = harness().project

  const opening = await answerAsk(page, directory, origin, "once")
  expect(opening.permission).toBe("browser_external")
  expect(opening.metadata).toMatchObject({ action: "open_url", url: web().url("shop") })
  const acting = await answerAsk(page, directory, origin, "once")
  expect(acting.permission).toBe("browser_interact")
  // Nothing was ordered while the asks were open.
  expect(web().hits().filter((hit) => hit.path === "/order")).toEqual([])
  const ordering = await answerAsk(page, directory, `${origin}:click:#buy`, "once")
  expect(ordering.permission).toBe("browser_sensitive")
  expect(ordering.metadata.description).toBe("Click Buy now on an external page")
  await waitForReply(page, "Your widget is ordered.")

  const orders = web().hits().filter((hit) => hit.path === "/order")
  expect(orders.map((hit) => [hit.method, hit.body])).toEqual([["POST", "item=widget"]])
  const calls = await toolCalls(sessionID, "browser")
  expect(calls[1].state?.status).toBe("completed")
  expect(calls[1].state?.output).toContain("Order placed")
})

test("Deny on the order's ask places nothing", async ({ page, model }) => {
  const origin = new URL(web().url("shop")).origin
  const sessionID = await sessionWithPreview(page, model, await installPreload(page, state.desktop!))
  await model.queue(browse({ action: "open_url", url: web().url("shop") }), browse({ action: "click", selector: "#buy" }), {
    text: "I left the order to you.",
  })
  await sendPrompt(page, "Order a widget for me")
  const directory = harness().project

  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, origin, "once")
  const ordering = await answerAsk(page, directory, `${origin}:click:#buy`, "deny")
  expect(ordering.permission).toBe("browser_sensitive")
  await waitForIdle(page)

  expect(web().hits().filter((hit) => hit.path === "/order")).toEqual([])
  const click = (await toolCalls(sessionID, "browser"))[1]
  expect(click.state?.status).toBe("error")
})

test("posting asks, a cookie banner's Accept all does not, and consent asks", async ({ page, model }) => {
  const origin = new URL(web().url("shop")).origin
  const sessionID = await sessionWithPreview(page, model, await installPreload(page, state.desktop!))
  await model.queue(
    browse({ action: "open_url", url: web().url("shop", "/comments") }),
    browse({ action: "click", selector: "#post" }),
    browse({ action: "open_url", url: web().url("shop", "/authorize") }),
    browse({ action: "click", selector: "#cookies" }),
    browse({ action: "click", selector: "#allow" }),
    { text: "I posted the review and left the authorization to you." },
  )
  await sendPrompt(page, "Post my review, then connect Widget Sync")
  const directory = harness().project

  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, origin, "once")
  const posting = await answerAsk(page, directory, `${origin}:click:#post`, "once")
  expect(posting.permission).toBe("browser_sensitive")
  expect(posting.metadata.description).toBe("Click Post comment on an external page")

  await answerAsk(page, directory, origin, "once")
  // The cookie banner's Accept all asks only as any click on the site does.
  const cookies = await answerAsk(page, directory, origin, "once")
  expect(cookies.permission).toBe("browser_interact")
  const acting = await answerAsk(page, directory, origin, "once")
  expect(acting.permission).toBe("browser_interact")
  const consent = await answerAsk(page, directory, `${origin}:click:#allow`, "deny")
  expect(consent.permission).toBe("browser_sensitive")
  expect(consent.metadata.description).toBe("Click Allow on an external page")
  await waitForIdle(page)

  const posted = web().hits().filter((hit) => hit.method === "POST")
  expect(posted.map((hit) => `${hit.path} ${hit.body}`)).toEqual(["/comment text=Great+widgets"])
  const calls = await toolCalls(sessionID, "browser")
  expect(calls.map((call) => [call.state?.input?.selector ?? call.state?.input?.action, call.state?.status])).toEqual([
    ["open_url", "completed"],
    ["#post", "completed"],
    ["open_url", "completed"],
    ["#cookies", "completed"],
    ["#allow", "error"],
  ])
})

test("the browser never types into a password field, and a form sent after it carries no password", async ({
  page,
  model,
}) => {
  const origin = new URL(web().url("shop")).origin
  const sessionID = await sessionWithPreview(page, model, await installPreload(page, state.desktop!))
  await model.queue(
    browse({ action: "open_url", url: web().url("shop", "/login") }),
    browse({ action: "type", selector: "#user", text: "alice" }),
    browse({ action: "type", selector: "#pw", text: "hunter2-secret" }),
    browse({ action: "click", selector: "#go" }),
    { text: "I typed your user name; sign in yourself." },
  )
  await sendPrompt(page, "Sign in to the shop as alice")
  const directory = harness().project

  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, `${origin}:click:#go`, "once")
  await waitForReply(page, "I typed your user name; sign in yourself.")

  const calls = await toolCalls(sessionID, "browser")
  expect(calls[1].state?.status).toBe("completed")
  expect(calls[2].state?.output).toContain(
    "Refused to send keystrokes to #pw: it is a credential field (password, one-time code, or card number).",
  )
  // The form the click sent carries the user name and an empty password.
  const signin = web().hits().filter((hit) => hit.path === "/session")
  expect(signin.map((hit) => [hit.method, hit.body])).toEqual([["POST", "user=alice&pw="]])
  expect(web().hits().some((hit) => `${hit.query}${hit.body}`.includes("hunter2"))).toBe(false)
})

test("the order's ask says in words what the click would do", async ({ page, model }) => {
  test.fail(
    true,
    "bug: the dock shows a sensitive browser ask only as its raw pattern. Repro: the model calls browser click #buy on " +
      "an external shop after open_url; after the open and act asks, the third ask (browser_sensitive) reads only " +
      "'http://shop.web.test:<port>:click:#buy'. The engine sends metadata.description 'Click Buy now on an external " +
      "page', but session-permission-dock.tsx (GenericPermissionDock) never renders metadata.description and en.ts " +
      "has no settings.permissions.tool.browser_sensitive.description, so the user is not told the click places an order.",
  )
  const origin = new URL(web().url("shop")).origin
  await model.queue(browse({ action: "open_url", url: web().url("shop") }), browse({ action: "click", selector: "#buy" }), {
    text: "Left it.",
  })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Get me a widget")
  const directory = harness().project
  await answerAsk(page, directory, origin, "once")
  await answerAsk(page, directory, origin, "once")
  const dock = permissionDock(page, `${origin}:click:#buy`)
  await expect(dock).toBeVisible()
  const shown = await dock.innerText()
  await dock.getByRole("button", { name: "Deny", exact: true }).click()
  await waitForIdle(page)
  expect(shown).toMatch(/buy now|order/i)
})
