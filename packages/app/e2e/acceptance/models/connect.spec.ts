import type { Locator, Page } from "@playwright/test"
import {
  expect,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { signature } from "../../utils/app"
import {
  catalogWith,
  globalConfigFile,
  keepSavedKeys,
  pickModel,
  pickerRows,
  providerList,
  providerStandIn,
  savedKeys,
} from "./support"

// Features 15 and 16: connecting a provider (an API key for a built-in provider, OpenRouter's two ways in, a custom
// OpenAI-compatible provider) and disconnecting it. A built-in provider's endpoint comes from the model catalog, so the
// specs point DeepSeek's and OpenRouter's at a loopback stand-in of their own (a recording proxy in front of the scripted
// model server): the key the app saves is the one the stand-in sees, and no request leaves the machine.

test.afterAll(async () => {
  await restartEngine()
})

/** The row of a provider in Settings > Providers & keys > Connected providers. */
function connectedRow(settings: Locator, name: string) {
  return settings
    .locator('[data-component="connected-providers-section"]')
    .locator('.group, [data-vxs-settings="card-row"]')
    .filter({ has: settings.page().getByText(name, { exact: true }) })
}

/** A notice the app shows, by its title (the app renders either toast style). */
function toast(page: Page, title: string) {
  return page
    .locator('[data-component="toast"], [data-component="toast-v2"], [data-vxs="toast"]')
    .filter({ hasText: title })
    .first()
}

/** Opens Show more providers from Settings and picks `name` after searching for `search`. */
async function connectFromAllProviders(page: Page, settings: Locator, search: string, name: string) {
  await settings.getByRole("button", { name: "Show more providers" }).click()
  const all = page.getByRole("dialog").filter({ has: page.getByPlaceholder("Search providers") })
  await expect(all).toBeVisible()
  await all.getByPlaceholder("Search providers").fill(search)
  // A provider's whole row in the old design, the button in it in the new one.
  await (
    (await signature(page))
      ? all.getByRole("button", { name: `Connect ${name}`, exact: true })
      : all.getByText(name, { exact: true }).first()
  ).click()
  const dialog = page.getByRole("dialog").filter({ has: page.getByText(`Connect ${name}`, { exact: true }) })
  await expect(dialog).toBeVisible()
  return dialog
}

test("an API key from Show more providers connects DeepSeek; its model answers with that key; Disconnect removes it", async ({
  page,
  model,
}) => {
  const restore = await keepSavedKeys()
  const standIn = await providerStandIn()
  const catalog = await catalogWith("connect-deepseek", {
    deepseek: (provider) => ({ ...provider, api: `${standIn.url}/v1` }),
  })
  await restartEngine({ env: { VECTOR_MODELS_PATH: catalog } })
  await model.text("Answer through DeepSeek.")
  await openProject(page)
  await newSession(page)
  expect(await pickerRows(page, "deepseek")).toEqual([])

  const settings = await openSettings(page, "Providers & keys")
  await expect(connectedRow(settings, "DeepSeek")).toHaveCount(0)
  const dialog = await connectFromAllProviders(page, settings, "deeps", "DeepSeek")
  const key = dialog.getByRole("textbox", { name: "DeepSeek API key" })
  await expect(key).toBeVisible()
  // An empty key is refused in the dialog; nothing is saved.
  await dialog.getByRole("button", { name: "Continue" }).click()
  await expect(dialog.getByText("API key is required")).toBeVisible()
  expect(savedKeys().deepseek).toBeUndefined()
  await key.fill("sk-acceptance-deepseek")
  await dialog.getByRole("button", { name: "Continue" }).click()
  await expect(toast(page, "DeepSeek connected")).toBeVisible()
  await expect(dialog).toBeHidden()

  // The key is in auth.json and the engine lists DeepSeek as connected by key.
  expect(savedKeys().deepseek).toEqual({ type: "api", key: "sk-acceptance-deepseek" })
  const connected = await providerList()
  expect(connected.connected).toContain("deepseek")
  expect(connected.all.find((provider) => provider.id === "deepseek")?.source).toBe("api")
  const again = await openSettings(page, "Providers & keys")
  await expect(connectedRow(again, "DeepSeek")).toBeVisible()
  await expect(connectedRow(again, "DeepSeek")).toContainText("API key")
  await page.keyboard.press("Escape")

  // Its models are in the picker, and a prompt to one goes to DeepSeek's endpoint with the saved key.
  await pickModel(page, "deepseek chat", "DeepSeek Chat")
  await sendPrompt(page, "Say hello through DeepSeek")
  await waitForReply(page, "Answer through DeepSeek.")
  const sent = standIn.chats()
  expect(sent).toHaveLength(1)
  expect(sent[0].path).toBe("/v1/chat/completions")
  expect(sent[0].headers.authorization).toBe("Bearer sk-acceptance-deepseek")
  expect(sent[0].body.model).toBe("deepseek-chat")

  // Disconnect takes the key out of auth.json and the provider off the list and out of the picker.
  const last = await openSettings(page, "Providers & keys")
  await connectedRow(last, "DeepSeek").getByRole("button", { name: "Disconnect" }).click()
  await expect(toast(page, "DeepSeek disconnected")).toBeVisible()
  await expect(connectedRow(last, "DeepSeek")).toHaveCount(0)
  expect(savedKeys().deepseek).toBeUndefined()
  expect((await providerList()).connected).not.toContain("deepseek")
  await page.keyboard.press("Escape")
  // The page reads the project's models again once the engine has reloaded for the removed key.
  await expect.poll(() => pickerRows(page, "deepseek")).toEqual([])

  await standIn.close()
  await restore()
})

test("a custom OpenAI-compatible provider: the form checks its fields, saves key and headers, answers, and Disconnect turns it off", async ({
  page,
  model,
}) => {
  const restore = await keepSavedKeys()
  const standIn = await providerStandIn()
  await restartEngine()
  await model.text("Answer from the custom provider.")
  await openProject(page)
  await newSession(page)

  const settings = await openSettings(page, "Providers & keys")
  await settings.locator('[data-component="custom-provider-section"]').getByRole("button", { name: "Connect" }).click()
  const form = page.getByRole("dialog").filter({ has: page.getByRole("textbox", { name: "Provider ID" }) })
  await expect(form).toBeVisible()
  const field = (name: string) => form.getByRole("textbox", { name, exact: true })
  const submit = form.getByRole("button", { name: "Submit" })

  // An empty form names every missing field.
  await submit.click()
  await expect(form.getByText("Provider ID is required")).toBeVisible()
  await expect(form.getByText("Display name is required")).toBeVisible()
  await expect(form.getByText("Base URL is required")).toBeVisible()
  await expect(form.getByText("Required", { exact: true }).first()).toBeVisible()

  // An ID that is taken, a malformed ID and an address that is not http(s) are each refused.
  await field("Provider ID").fill("scripted")
  await field("Display name").fill("Acme Local")
  await field("Base URL").fill("ftp://127.0.0.1/v1")
  await field("ID").fill("acme-coder")
  await field("Name").fill("Acme Coder")
  await submit.click()
  await expect(form.getByText("That provider ID already exists")).toBeVisible()
  await expect(form.getByText("Must start with http:// or https://")).toBeVisible()
  await field("Provider ID").fill("Acme Local")
  await submit.click()
  await expect(form.getByText("Use lowercase letters, numbers, hyphens, or underscores")).toBeVisible()
  expect(globalConfigFile().provider).toBeUndefined()

  await field("Provider ID").fill("acme-local")
  await field("Base URL").fill(`${standIn.url}/v1`)
  await field("API key").fill("acme-secret-key")
  await field("Header").fill("X-Acme-Team")
  await field("Value").fill("acceptance")
  // The agent refuses a model of unknown context on a server someone hosts, and the form says so until it is set.
  const unknown = form.getByText("Context unknown: set it here, or Vector's agent will refuse this model")
  await expect(unknown).toBeVisible()
  await field("Context (tokens)").fill("32768")
  await expect(unknown).toBeHidden()
  await submit.click()
  await expect(toast(page, "Acme Local connected")).toBeVisible()
  await expect(form).toBeHidden()

  // The key went to auth.json; the provider, its header and its model to the global config.
  expect(savedKeys()["acme-local"]).toEqual({ type: "api", key: "acme-secret-key" })
  const saved = globalConfigFile().provider as Record<string, Record<string, unknown>>
  expect(saved["acme-local"]).toMatchObject({
    npm: "@ai-sdk/openai-compatible",
    name: "Acme Local",
    options: { baseURL: `${standIn.url}/v1`, headers: { "X-Acme-Team": "acceptance" } },
    models: { "acme-coder": { name: "Acme Coder", limit: { context: 32768, output: 8192 } } },
  })
  // The engine answers the save before its folders have reloaded with it.
  await expect.poll(async () => (await providerList()).connected).toContain("acme-local")
  const listed = await openSettings(page, "Providers & keys")
  await expect(connectedRow(listed, "Acme Local")).toContainText("Custom")
  await page.keyboard.press("Escape")

  // A prompt to its model reaches the address typed, with the key and the header.
  await pickModel(page, "acme", "Acme Coder")
  await sendPrompt(page, "Say hello from Acme")
  await waitForReply(page, "Answer from the custom provider.")
  const sent = standIn.chats()
  expect(sent).toHaveLength(1)
  expect(sent[0].path).toBe("/v1/chat/completions")
  expect(sent[0].headers.authorization).toBe("Bearer acme-secret-key")
  expect(sent[0].headers["x-acme-team"]).toBe("acceptance")
  expect(sent[0].body.model).toBe("acme-coder")

  // Disconnect removes the key and turns the provider off in the config, which keeps its entry.
  const last = await openSettings(page, "Providers & keys")
  await connectedRow(last, "Acme Local").getByRole("button", { name: "Disconnect" }).click()
  await expect(toast(page, "Acme Local disconnected")).toBeVisible()
  await expect(connectedRow(last, "Acme Local")).toHaveCount(0)
  expect(savedKeys()["acme-local"]).toBeUndefined()
  expect(globalConfigFile().disabled_providers).toContain("acme-local")
  expect((await providerList()).connected).not.toContain("acme-local")
  await page.keyboard.press("Escape")
  await expect.poll(() => pickerRows(page, "acme")).toEqual([])

  await standIn.close()
  await restore()
})

test("OpenRouter offers its own sign-in and an API key; the key connects it and Disconnect removes it", async ({
  page,
}) => {
  const restore = await keepSavedKeys()
  const standIn = await providerStandIn()
  const catalog = await catalogWith("connect-openrouter", {
    openrouter: (provider) => ({ ...provider, api: `${standIn.url}/v1` }),
  })
  await restartEngine({ env: { VECTOR_MODELS_PATH: catalog } })
  await openProject(page)
  await newSession(page)

  const settings = await openSettings(page, "Providers & keys")
  await expect(connectedRow(settings, "OpenRouter")).toHaveCount(0)
  const dialog = await connectFromAllProviders(page, settings, "openrouter", "OpenRouter")
  // Both ways in are offered. "Connect OpenRouter" signs in at openrouter.ai in the browser, which this suite cannot
  // reach, so the spec stops at the choice and takes the key.
  await expect(dialog.getByText("Select login method for OpenRouter.")).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Connect OpenRouter", exact: true })).toBeVisible()
  await dialog.getByText("API key", { exact: true }).click()
  await dialog.getByRole("textbox", { name: "OpenRouter API key" }).fill("sk-or-acceptance")
  await dialog.getByRole("button", { name: "Continue" }).click()
  await expect(toast(page, "OpenRouter connected")).toBeVisible()
  expect(savedKeys().openrouter).toEqual({ type: "api", key: "sk-or-acceptance" })
  expect((await providerList()).connected).toContain("openrouter")

  const last = await openSettings(page, "Providers & keys")
  await expect(connectedRow(last, "OpenRouter")).toContainText("API key")
  await connectedRow(last, "OpenRouter").getByRole("button", { name: "Disconnect" }).click()
  await expect(toast(page, "OpenRouter disconnected")).toBeVisible()
  expect(savedKeys().openrouter).toBeUndefined()
  expect((await providerList()).connected).not.toContain("openrouter")

  await standIn.close()
  await restore()
})

// GCP_PROJECT (Google Cloud's own variable, which the Vertex loader reads; the catalog's variables for Vertex are
// GOOGLE_VERTEX_*) connects Vertex with a Custom tag and nothing saved, so Disconnect has nothing to remove and Vertex
// stays listed: the notice must not say it is gone.
test("Disconnect on a provider Vector found from the environment does not claim it is gone", async ({ page }) => {
  await restartEngine({ env: { GCP_PROJECT: "acceptance-project" } })
  const before = await providerList()
  expect(before.connected).toContain("google-vertex")
  expect(before.all.find((provider) => provider.id === "google-vertex")?.source).toBe("custom")
  await openProject(page)
  await newSession(page)
  const settings = await openSettings(page, "Providers & keys")
  const row = connectedRow(settings, "Vertex")
  await expect(row).toBeVisible()
  // The row may instead offer no Disconnect, as for a provider from an environment variable the catalog names.
  const disconnect = row.getByRole("button", { name: "Disconnect" })
  if ((await disconnect.count()) === 0) return
  await disconnect.click()
  // A notice, or in the new design the row itself, which says why Vertex is still there.
  await expect(toast(page, "Vertex").or(row.getByText("Vertex stays listed while")).first()).toBeVisible()
  // What a user should get: either Vertex is really gone, or no notice that says it is.
  const gone = !(await providerList()).connected.includes("google-vertex")
  const claimed = (await toast(page, "Vertex disconnected").count()) > 0
  expect(claimed && !gone, `notice says disconnected: ${claimed}; engine still lists it: ${!gone}`).toBe(false)
})
