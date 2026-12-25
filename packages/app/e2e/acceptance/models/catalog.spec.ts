import { writeFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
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
import { catalogWith, keepSavedKeys, modelButton, paths, providerList, savedKeys } from "./support"

// Feature 20: the model catalog (the file the engine reads its providers and models from, VECTOR_MODELS_PATH here) and
// the notices that say a saved credential or model was not used.

const kept: { restore?: () => Promise<void> } = {}

// The saved keys as the test found them, also after one that failed, so a later spec never sees Groq connected.
test.afterEach(async () => {
  await kept.restore?.()
  delete kept.restore
})

test.afterAll(async () => {
  await restartEngine()
})

function toast(page: Page, title: string | RegExp) {
  return page
    .locator('[data-component="toast"], [data-component="toast-v2"], [data-vxs="toast"]')
    .filter({ hasText: title })
    .first()
}

async function allProviders(page: Page) {
  const settings = await openSettings(page, "Providers & keys")
  await settings.getByRole("button", { name: "Show more providers" }).click()
  const dialog = page.getByRole("dialog").filter({ has: page.getByPlaceholder("Search providers") })
  await expect(dialog).toBeVisible()
  return dialog
}

test("Show more providers lists the catalog's providers, Custom first, and its search filters them", async ({
  page,
}) => {
  // A provider renamed in the catalog file shows under the new name: the list is the catalog, not a list in the app.
  const catalog = await catalogWith("catalog-renamed", {
    groq: (provider) => ({ ...provider, name: "Groq Acceptance Edition" }),
  })
  await restartEngine({ env: { VECTOR_MODELS_PATH: catalog } })
  const providers = await providerList()
  expect(providers.all.find((provider) => provider.id === "groq")?.name).toBe("Groq Acceptance Edition")

  await openProject(page)
  await newSession(page)
  const dialog = await allProviders(page)
  // The new design's list has headings of its own words, the custom provider under the last.
  const on = await signature(page)
  await expect(dialog.getByText(on ? "Popular providers" : "Popular", { exact: true })).toBeVisible()
  await expect(dialog.getByText(on ? "Custom provider" : "Custom", { exact: true }).first()).toBeVisible()
  const search = dialog.getByPlaceholder("Search providers")
  await search.fill("acceptance edition")
  await expect(dialog.getByText("Groq Acceptance Edition", { exact: true })).toBeVisible()
  await expect(dialog.getByText("Mistral", { exact: true })).toHaveCount(0)
  await search.fill("mistral")
  await expect(dialog.getByText("Mistral", { exact: true })).toBeVisible()
  await expect(dialog.getByText("Groq Acceptance Edition", { exact: true })).toHaveCount(0)
  await search.fill("no provider is called this")
  await expect(dialog.getByText("No providers found")).toBeVisible()
})

test("a saved key for a provider Vector does not offer, and one for a disabled provider, each get a notice", async ({
  page,
}) => {
  kept.restore = await keepSavedKeys()
  // Keys saved earlier (by another tool, or before the provider was disabled), as auth.json keeps them.
  await writeFile(
    paths().auth,
    JSON.stringify({
      ...savedKeys(),
      "acme-unlisted": { type: "api", key: "sk-unlisted" },
      groq: { type: "api", key: "sk-groq-disabled" },
    }),
  )
  await restartEngine({ config: { disabled_providers: ["groq"] } })

  // The engine says which credentials it ignored and why.
  const providers = await providerList()
  expect(providers.unavailable).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "acme-unlisted", reason: "provider-not-configured" }),
      expect.objectContaining({ id: "groq", reason: "disabled" }),
    ]),
  )
  expect(providers.connected).not.toContain("acme-unlisted")
  expect(providers.connected).not.toContain("groq")

  // The app tells the user once each, with what to do about it. The new design shows one notice at a time, from the
  // moment the app is open, so they are read as they come.
  await Promise.all([
    openProject(page),
    (async () => {
      await expect(
        toast(page, "acme-unlisted credential ignored").filter({
          hasText:
            "This provider is not configured. Add its endpoint and models to vector.json, or run vector providers logout acme-unlisted.",
        }),
      ).toBeVisible()
      await expect(
        toast(page, /groq credential ignored/i).filter({
          hasText: "This provider is disabled in your configuration. Enable it, or run vector providers logout groq.",
        }),
      ).toBeVisible()
    })(),
  ])
})

test("a saved default model the catalog no longer has is replaced, with a notice naming both", async ({
  page,
  model,
}) => {
  await restartEngine({ config: { model: "scripted/retired-model" } })
  await model.text("Answer from the replacement.")
  await openProject(page)
  await newSession(page)
  await expect(toast(page, "Saved model unavailable")).toBeVisible()
  await expect(toast(page, "Saved model unavailable")).toContainText(
    "scripted/retired-model is unavailable. Vector selected scripted/test-model. Check its pricing before continuing.",
  )
  await expect(modelButton(page)).toContainText("Test Model")
  await sendPrompt(page, "Which model answers?")
  await waitForReply(page, "Answer from the replacement.")
  expect((await model.chats()).at(-1)!.body.model).toBe("test-model")
})
