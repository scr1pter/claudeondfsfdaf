import { readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { ZdrBody } from "@vectordevai/core/zdr/body"
import {
  composer,
  engineRequests,
  expect,
  harness,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  settingsPanel,
  test,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { signature } from "../../utils/app"
import { reviewTranscript, shareDialog } from "../chat-more/support"
import { openModelPicker, pickModel } from "../models/support"
import { forgetZdr } from "./support"

// Zero data retention on the real app and engine, as its owner meets it: Settings › Zero data retention with an
// agreement, the model picker, a conversation on a model it refuses, a Ready model on this computer, sharing, and a
// hand edit of the config file that would loosen it. The engine gets three providers besides the scripted model:
// - Archive: the scripted server on this computer, serving "Mythos Preview", a model that requires 30-day retention.
//   With zero data retention off it answers like any other, so the model server would see a request that got through.
// - Office server: a server on the owner's network (192.168.1.50), which needs the owner to add it.
// - Anthropic, with a key and one model, which needs the owner's agreement.
// The tests run in order and share the engine: each one starts where the one before left zero data retention.

test.describe.configure({ mode: "serial" })

const SWITCH = "Use zero data retention for everything"
const CHIP = "Zero data retention is on. Only models marked Ready can be used."
const STICKY = "This conversation started under zero data retention and stays under it."
const MYTHOS_REFUSAL =
  "Not sent: zero data retention is on, and this model requires 30-day data retention. Nothing left this computer. Pick a model marked Ready."
const SHARE_REFUSAL =
  "This conversation is under zero data retention, so it can't be shared. Sharing stores it on Vector's servers."
const HELD =
  "A change to zero data retention in your config file is waiting for you to confirm. Until then, the stricter setting stays on."

// The conversation the first test has on Mythos Preview while zero data retention is off, which a later test reopens.
const archived: { url?: string; session?: string } = {}
// The conversation the Ready model answers under zero data retention, which the sharing test tries to share.
const ready: { url?: string; session?: string } = {}

test.beforeAll(async () => {
  await restartEngine({
    config: {
      provider: {
        archive: openAICompatible("Archive", harness().model + "/v1", "mythos-preview", "Mythos Preview"),
        office: openAICompatible("Office server", "http://192.168.1.50:8080/v1", "office-model", "Office Model"),
        anthropic: { options: { apiKey: "acceptance" }, whitelist: ["claude-sonnet-4-5"] },
      },
    },
  })
})

test.afterAll(forgetZdr)

test("with zero data retention off, a model that keeps data answers like any other", async ({ page, model }) => {
  await model.text("The archive holds three reports.")
  await openProject(page)
  await newSession(page)
  await chooseModel(page, "Mythos Preview")
  await sendPrompt(page, "Summarize the archive")
  await waitForReply(page, "The archive holds three reports.")

  const chats = await model.chats()
  expect(chats.map((hit) => hit.body.model)).toEqual(["mythos-preview"])
  archived.url = page.url()
  archived.session = chats[0].session
  const status = await zdr()
  expect(status.enabled).toBe(false)
  expect(status.models.find((item) => item.modelID === "mythos-preview")?.status).toBe("not-available")
})

test("turning zero data retention on in Settings, after adding an agreement", async ({ page }) => {
  const today = new Date().toLocaleDateString("en-CA")
  await openProject(page)
  await newSession(page)
  const settings = await openSettings(page, "Zero data retention")
  const pane = settingsPanel(settings, "Zero data retention")
  const on = pane.getByRole("switch", { name: SWITCH })
  await expect(on).not.toBeChecked()
  await expect(
    pane.getByText("Keeps 1 of 4 models. The rest are hidden from the model picker while this is on."),
  ).toBeVisible()
  await expect(row(pane, "Scripted")).toContainText("Ready")
  await expect(row(pane, "Scripted")).toContainText("Runs on this computer.")
  // The badge says "Needs your agreement" once, and the line under it says why.
  await expect(row(pane, "Anthropic").getByText("Needs your agreement", { exact: true })).toHaveCount(1)
  await expect(row(pane, "Anthropic")).toContainText(
    "Vector has no record that your agreement with Anthropic covers zero data retention.",
  )
  await expect(row(pane, "Office server").getByText("Needs your agreement", { exact: true })).toHaveCount(1)
  await expect(row(pane, "Office server")).toContainText(
    "Office server is on a server on your network that you haven't added.",
  )
  await expect(row(pane, "Archive")).toContainText("Not available")
  await expect(row(pane, "Archive")).toContainText("Requires retention")

  await row(pane, "Anthropic").getByRole("button", { name: "Add agreement" }).click()
  const dialog = page.getByRole("dialog", { name: "Add your agreement with Anthropic" })
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByText(
      "Only add this if Anthropic has confirmed zero data retention for your account. Vector can't check this for you; you're telling Vector it's true.",
    ),
  ).toBeVisible()
  await expect(
    dialog.getByText(
      "Anthropic has signed a zero data retention addendum for the organization this API key belongs to.",
    ),
  ).toBeVisible()
  await expect(dialog.getByRole("textbox", { name: "Who processes the data" })).toHaveValue("Anthropic")
  await dialog.getByRole("button", { name: "I've checked this — add" }).click()
  await expect(dialog).toBeHidden()

  await expect(row(pane, "Anthropic")).toContainText("Ready")
  await expect(row(pane, "Anthropic")).toContainText(`Your agreement, added ${today}.`)
  await expect(row(pane, "Anthropic").getByRole("button", { name: "Remove" })).toBeVisible()
  await expect(
    pane.getByText("Keeps 2 of 4 models. The rest are hidden from the model picker while this is on."),
  ).toBeVisible()
  // The agreement is the owner's: the engine applies it at once and writes it to the user's config file.
  const agreed = await zdr()
  expect(agreed.enabled).toBe(false)
  expect(agreed.attested).toEqual([{ id: "anthropic", operator: "Anthropic", attestedAt: today }])
  expect(await userConfig()).toMatchObject({
    zdr: { attested: [{ id: "anthropic", operator: "Anthropic", attestedAt: today }] },
  })

  // Turning it on only tightens, so nothing asks first.
  await on.click({ force: true })
  await expect(on).toBeChecked()
  await expect(page.getByRole("dialog", { name: "Turn off zero data retention?" })).toHaveCount(0)
  await expect.poll(async () => (await zdr()).enabled).toBe(true)
  expect(await userConfig()).toMatchObject({ zdr: { enabled: true } })
  expect(await confirmed()).toMatchObject({ zdr: { enabled: true } })

  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
  await expect(page.getByRole("button", { name: CHIP })).toBeVisible()
  // A shield alone in the new design, with the same name.
  await expect(page.getByRole("button", { name: CHIP })).toHaveText((await signature(page)) ? "" : "ZDR")
})

test("the model picker keeps Ready models and withholds the rest, each with why", async ({ page }) => {
  await openProject(page)
  await newSession(page)
  const picker = await openModelPicker(page)
  const redesigned = await signature(page)
  if (!redesigned) {
    // The Ready models keep their providers' sections; the rest are not among them.
    await expect(picker.getByRole("button", { name: /^Scripted, / })).toBeVisible()
    await expect(picker.getByRole("button", { name: /^Anthropic, / })).toBeVisible()
    await expect(picker.getByRole("button", { name: /^Archive, / })).toHaveCount(0)
    await expect(picker.getByRole("button", { name: /^Office server, / })).toHaveCount(0)
    await picker.getByRole("button", { name: /^Anthropic, / }).click()
    await expect(picker.getByRole("button", { name: /^Claude Sonnet 4\.5/ })).toBeVisible()
  }
  if (redesigned) {
    // The new design has the models on this computer under Vector Local. The Ready ones keep their sections, and the rest
    // are in none of them.
    for (const section of ["Anthropic", "Vector Local"]) {
      const head = picker.getByRole("button", { name: new RegExp(`^${section}`) })
      if ((await head.getAttribute("aria-expanded")) === "false") await head.click()
      await expect(head).toHaveAttribute("aria-expanded", "true")
    }
    const models = picker.locator('[data-slot="row"][data-place]')
    await expect(models.filter({ hasText: "Test Model" }).first()).toBeVisible()
    await expect(models.filter({ hasText: "Claude Sonnet 4.5" }).first()).toBeVisible()
    await expect(models.filter({ hasText: /Mythos Preview|Office Model/ })).toHaveCount(0)
  }

  const toggle = picker.getByRole("button", { name: "Not zero data retention (2)" })
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  const rows = picker.locator(
    '[data-component="model-not-zdr"] [data-slot="model-not-zdr-row"], [data-slot="row"][data-off]',
  )
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: "Office Model" })).toContainText("Needs your agreement")
  await expect(rows.filter({ hasText: "Mythos Preview" })).toContainText("Requires retention")
  await expect(rows.filter({ hasText: "Mythos Preview" })).toHaveAttribute("aria-disabled", "true")

  // A row an agreement could make Ready opens the agreement dialog, naming the server, not the provider.
  await rows.filter({ hasText: "Office Model" }).click()
  const dialog = page.getByRole("dialog", { name: "Add the server 192.168.1.50" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText("The server at 192.168.1.50 doesn't keep prompts or outputs.")).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()

  const status = await zdr()
  expect(Object.fromEntries(status.models.map((item) => [`${item.providerID}/${item.modelID}`, item.status]))).toEqual({
    "scripted/test-model": "ready",
    "anthropic/claude-sonnet-4-5": "ready",
    "office/office-model": "needs-agreement",
    "archive/mythos-preview": "not-available",
  })
})

test("a prompt naming a model zero data retention refuses is not sent, and says why and what to do", async ({
  model,
}) => {
  expect(archived.session, "the first test's conversation on Mythos Preview").toBeDefined()
  // The conversation's own model, as a client that names it sends it (the terminal UI, the SDK): the engine refuses it
  // before anything is saved or sent.
  const mythos = await prompt(archived.session!, "archive", "mythos-preview", "Summarize the archive again")
  expect(mythos.status).toBe(400)
  expect(mythos.body).toMatchObject({ message: MYTHOS_REFUSAL, kind: "ZeroDataRetention" })
  // A server on the owner's network that they have not added is refused the same way, before any connection.
  const office = await prompt(archived.session!, "office", "office-model", "Ask the office server")
  expect(office.status).toBe(400)
  expect(office.body).toMatchObject({ kind: "ZeroDataRetention" })
  expect(office.body.message).toMatch(
    /^Not sent: zero data retention is on, and \S.* is on a server on your network that you haven't added\. Nothing left this computer\. Add the server in Settings › Zero data retention, or pick a model marked Ready\.$/,
  )

  await model.settle()
  expect(await model.hits(), "requests that reached the model server").toEqual([])
  expect(await userMessages(archived.session!)).toHaveLength(1)
})

test("a refusal names the provider as its owner sees it", async ({ model }) => {
  // The provider is "Office server" in config, with the ID office: the refusal and the engine's why both use the name.
  const office = await prompt(archived.session!, "office", "office-model", "Ask the office server")
  expect(office.status).toBe(400)
  expect(office.body.message).toBe(
    "Not sent: zero data retention is on, and Office server is on a server on your network that you haven't added. Nothing left this computer. Add the server in Settings › Zero data retention, or pick a model marked Ready.",
  )
  const status = await zdr()
  expect(status.models.find((item) => item.modelID === "office-model")?.why).toBe(
    "Office server is on a server on your network that you haven't added.",
  )
  await model.settle()
  expect(await model.hits(), "requests that reached the model server").toEqual([])
})

test("reopening a conversation on a model zero data retention withholds holds Send with the reason", async ({
  page,
  model,
}) => {
  // User story 6: the conversation keeps its model, which zero data retention keeps off the engine's list, instead of
  // moving to another one with the generic "Saved model unavailable" notice; the banner says why and offers a Ready one.
  expect(archived.url, "the first test's conversation on Mythos Preview").toBeDefined()
  await page.goto(archived.url!)
  await waitForIdle(page)
  const banner = page.locator('[data-component="zdr-banner"]')
  await expect(banner).toContainText(MYTHOS_REFUSAL)
  await expect(banner.getByRole("button", { name: "Use Test Model" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled()
  await expect(page.getByText("Saved model unavailable")).toHaveCount(0)
  await composer(page).click()
  await page.keyboard.type("Summarize the archive again")
  await page.keyboard.press("Enter")
  await expect(page.getByText(MYTHOS_REFUSAL).first()).toBeVisible()
  await model.settle()
  expect(await model.hits(), "requests that reached the model server").toEqual([])
  expect(await userMessages(archived.session!)).toHaveLength(1)
  // One click moves the conversation to the Ready model the banner offers.
  await banner.getByRole("button", { name: "Use Test Model" }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('[data-action="prompt-model"]').first()).toContainText("Test Model")
})

test("a Ready model on this computer answers, and the conversation stays under zero data retention", async ({
  page,
  model,
}) => {
  await model.text("Hello from this computer.")
  await openProject(page)
  await newSession(page)
  await expect(page.getByRole("button", { name: CHIP })).toBeVisible()
  await expect(page.locator('[data-component="zdr-banner"]')).toHaveCount(0)
  await sendPrompt(page, "Say hello")
  await waitForReply(page, "Hello from this computer.")

  const chats = await model.chats()
  expect(chats).toHaveLength(1)
  expect(chats[0].body.model).toBe("test-model")
  // What reached the model server passes the request checks zero data retention holds it to.
  expect(
    ZdrBody.check({
      format: "openai-compatible",
      path: "/v1/chat/completions",
      body: chats[0].body,
      modelID: "test-model",
    }),
  ).toEqual({})
  ready.url = page.url()
  ready.session = chats[0].session
  const session = await (await fetch(`${harness().engine}/session/${ready.session}`)).json()
  expect(session.metadata?.["vector.zdr"]).toBeDefined()
})

test.describe("sharing", () => {
  test.use({
    allowedErrors: {
      "the engine refuses to share a conversation under zero data retention":
        /^engine 400: POST \/session\/[^/]+\/share(\?.*)?$/,
      "the browser logs that refusal as a failed resource":
        /^console error: Failed to load resource: .* 400 .*\/session\/[^/]+\/share(\?.*)?\)$/,
    },
  })

  test("is refused while zero data retention is on", async ({ page }) => {
    expect(ready.url, "the Ready model's conversation").toBeDefined()
    const engine = engineRequests(page)
    await page.goto(ready.url!)
    await waitForIdle(page)
    // The conversation finishes loading before anything is typed, as it does for someone reading it first.
    await engine.settled()
    await composer(page).click()
    await page.keyboard.type("/share")
    await expect(composer(page)).toHaveText("/share")
    await page.locator('[data-slash-id="session.share"]').click()
    const dialog = shareDialog(page)
    await expect(page.getByRole("dialog").getByText("Share session publicly", { exact: true })).toBeVisible()
    // The new design has the review as a step before publishing.
    if (await signature(page)) await reviewTranscript(dialog)
    const acknowledge = dialog.getByRole("checkbox", {
      name: "I have reviewed the included content and want to make it public",
    })
    await expect(acknowledge).toBeEnabled()
    await acknowledge.check({ force: true })
    await dialog.getByRole("button", { name: /^(Publish|Create) public copy$/ }).click()
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(SHARE_REFUSAL)

    const session = await (await fetch(`${harness().engine}/session/${ready.session}`)).json()
    expect(session.share).toBeUndefined()
  })
})

test("a hand edit that turns zero data retention off waits until the owner confirms it", async ({ page, model }) => {
  await openProject(page)
  await newSession(page)
  const settings = await openSettings(page, "Zero data retention")
  const pane = settingsPanel(settings, "Zero data retention")
  const on = pane.getByRole("switch", { name: SWITCH })
  await expect(on).toBeChecked()

  // Turning it off in Settings asks first; Keep on keeps it on.
  await on.click({ force: true })
  const ask = page.getByRole("dialog", { name: "Turn off zero data retention?" })
  await expect(ask).toBeVisible()
  await expect(
    ask.getByText(
      "New conversations can use any model again. Conversations started under zero data retention stay under it.",
    ),
  ).toBeVisible()
  await ask.getByRole("button", { name: "Keep on" }).click()
  await expect(ask).toBeHidden()
  await expect(on).toBeChecked()
  expect((await zdr()).enabled).toBe(true)

  // The config file says off, as an agent or a hand edit could write it.
  const file = await userConfigFile()
  const config = await userConfig()
  await writeFile(file, JSON.stringify({ ...config, zdr: { ...config.zdr, enabled: false } }, null, 2))

  const held = pane.locator('[data-component="settings-zdr-held"]')
  await expect(held).toContainText(HELD)
  await expect(held.getByRole("listitem")).toHaveText(["Turn off zero data retention"])
  await expect(on).toBeChecked()
  const waiting = await zdr()
  expect(waiting.enabled).toBe(true)
  expect(waiting.held).toEqual(["Turn off zero data retention"])
  // The stricter setting is the one in effect: the engine still refuses a model zero data retention keeps out.
  const refused = await prompt(archived.session!, "archive", "mythos-preview", "Summarize the archive while it waits")
  expect(refused.body).toMatchObject({ message: MYTHOS_REFUSAL, kind: "ZeroDataRetention" })
  expect(await model.hits(), "requests that reached the model server").toEqual([])

  await held.getByRole("button", { name: "Confirm change" }).click()
  await expect(held).toBeHidden()
  await expect(on).not.toBeChecked()
  const after = await zdr()
  expect(after.enabled).toBe(false)
  expect(after.held).toEqual([])
  expect(await confirmed()).toMatchObject({ zdr: { enabled: false } })
  // The new conversation this test opened never sent under it, so its composer shows no badge now.
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
  await expect(composer(page)).toBeVisible()
  await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0)
  await expect(page.getByRole("button", { name: STICKY })).toHaveCount(0)
})

test("a conversation started under zero data retention stays under it once it is off", async ({ page }) => {
  expect(ready.url, "the Ready model's conversation").toBeDefined()
  expect((await zdr()).enabled).toBe(false)
  await page.goto(ready.url!)
  await waitForIdle(page)
  const badge = page.getByRole("button", { name: STICKY })
  await expect(badge).toBeVisible()
  await expect(badge).toHaveText((await signature(page)) ? "" : "Zero data retention")
  await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0)
  // Its share link stays refused.
  const share = await fetch(`${harness().engine}/session/${ready.session}/share`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      consent: { version: 1, public: true, updates: false },
      expiresAt: Date.now() + 86_400_000,
      remember: false,
      previewHash: "0".repeat(64),
      includeScreenshots: false,
    }),
  })
  expect(share.status).toBe(400)
  expect(await share.json()).toMatchObject({ message: SHARE_REFUSAL })
})

/** A provider on an OpenAI-compatible server with one model. */
function openAICompatible(name: string, baseURL: string, id: string, model: string) {
  return {
    name,
    npm: "@ai-sdk/openai-compatible",
    env: [],
    models: {
      [id]: {
        id,
        name: model,
        attachment: false,
        reasoning: false,
        temperature: false,
        tool_call: true,
        release_date: "2025-01-01",
        limit: { context: 100_000, output: 10_000 },
        cost: { input: 0, output: 0 },
        options: {},
      },
    },
    options: { apiKey: "acceptance", baseURL },
  }
}

/** From the composer's model button, a model in the picker. */
async function chooseModel(page: Page, name: string) {
  await pickModel(page, name, name)
  await expect(page.locator('[data-action="prompt-model"]').first()).toContainText(name)
}

/** A prompt sent to the engine as an API client sends it, naming its model; its status and answer. */
async function prompt(session: string, providerID: string, modelID: string, text: string) {
  const response = await fetch(`${harness().engine}/session/${session}/prompt_async`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: { providerID, modelID }, parts: [{ type: "text", text }] }),
  })
  const body: { message: string; kind?: string } = await response.json()
  return { status: response.status, body }
}

/** The user messages the engine saved in a session. */
async function userMessages(session: string) {
  const messages: { info: { role: string } }[] = await (
    await fetch(`${harness().engine}/session/${session}/message`)
  ).json()
  return messages.filter((message) => message.info.role === "user")
}

/** A provider's row on the Zero data retention tab. */
function row(pane: Locator, name: string) {
  return pane
    .locator('[data-component="settings-zdr-provider"], [data-vxs-setting^="zdr.provider."]')
    .filter({ has: pane.page().getByText(name, { exact: true }) })
}

type Status = {
  enabled: boolean
  held: string[]
  attested: Record<string, unknown>[]
  models: { providerID: string; modelID: string; status: string; why?: string }[]
}

/** Zero data retention as the engine holds it. */
async function zdr(): Promise<Status> {
  const response = await fetch(`${harness().engine}/zdr`)
  expect(response.status).toBe(200)
  return response.json()
}

// The user's global config file that holds the `zdr` block, which Settings writes.
async function userConfigFile() {
  const folder = path.join(harness().root, "xdg/config/vector")
  const files = await Promise.all(
    ["vector.jsonc", "vector.json", "config.json"].map(async (name) => ({
      file: path.join(folder, name),
      text: await readFile(path.join(folder, name), "utf8").catch(() => ""),
    })),
  )
  const found = files.find((item) => item.text.includes('"zdr"'))
  expect(found, "a user config file with a zdr block").toBeDefined()
  return found!.file
}

async function userConfig() {
  return JSON.parse(await readFile(await userConfigFile(), "utf8"))
}

// The confirmed state the engine keeps in its state folder.
async function confirmed() {
  const state = path.join(harness().root, "xdg/state/vector")
  const files = (await readdir(state)).filter((file) => file.startsWith("zdr-confirmed-"))
  expect(files).toHaveLength(1)
  return JSON.parse(await readFile(path.join(state, files[0]), "utf8"))
}
