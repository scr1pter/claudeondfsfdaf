// Import sign-ins from Chrome (U59): the row in Settings › Browser › Profile, its dialog, Remove, and the link in the
// empty browser. The desktop is a stand-in that replies as its main process does (packages/desktop, cookie-import);
// no Chrome, keychain or real site is opened.
// Run: bunx playwright test e2e/signature/import-signins.spec.ts
import { expect, test, type Page } from "@playwright/test"
import type { ImportedSite, ImportSigninsProblem } from "../../src/features/browser-agent/import-signins"
import { installScenario } from "../tools/signature-scenarios/base"
import browserScenario from "../tools/signature-scenarios/browser"
import { settingsSample } from "../tools/signature-scenarios/settings"
import scenario from "../tools/signature-scenarios/settings-general"
import { seedSignature, signatureStorage } from "./flag"

type Desktop = {
  supported?: boolean
  profiles?: { id: string; name: string }[]
  sites?: Record<string, string[]>
  /** What `listProfiles` or `importSites` answers instead. */
  problem?: { at: "profiles" | "import"; reason: ImportSigninsProblem; setting?: string }
  /** A profile that cannot be read. */
  unreadable?: string
  results?: ImportedSite[]
}
type Fake = { calls: [string, unknown?][]; answer?: () => void }

/** The desktop's half, in the page before the app. An import waits for `answer`, as it waits for macOS. */
function fakeDesktop(input: Desktop) {
  const state = {
    calls: [] as [string, unknown?][],
    imported: [] as string[],
    answer: undefined as (() => void) | undefined,
  }
  const say = <T>(call: [string, unknown?], reply: T) => {
    state.calls.push(call)
    return Promise.resolve(reply)
  }
  const sites = input.sites ?? { Default: ["github.com", "google.com", "vercel.com"] }
  const before = window as unknown as { api?: Record<string, unknown> }
  Object.assign(window, {
    __import: state,
    api: {
      ...before.api,
      // The browser's own stand-in, where a test has one, answers itself.
      runBrowserAgent:
        before.api?.runBrowserAgent ??
        (async (command: { command: string }) => {
          state.calls.push(["browser", command])
          return { ok: true }
        }),
      importSignins: {
        supported: input.supported ?? true,
        imported: async () => ({ ok: true, sites: state.imported }),
        listProfiles: () =>
          say(
            ["profiles"],
            input.problem?.at === "profiles"
              ? { ok: false, reason: input.problem.reason }
              : { ok: true, profiles: input.profiles ?? [{ id: "Default", name: "Home" }] },
          ),
        listSites: (profile: string) =>
          say(
            ["sites", profile],
            profile === input.unreadable
              ? { ok: false, reason: "format" }
              : {
                  ok: true,
                  sites: (sites[profile] ?? []).map((site) => ({
                    site,
                    cookies: 1,
                    mayAskAgain: site === "google.com",
                  })),
                },
          ),
        importSites: (request: { sites: string[] }) => {
          state.calls.push(["import", request])
          return new Promise((resolve) => {
            state.answer = () => {
              if (input.problem?.at === "import") return resolve({ ok: false, ...input.problem })
              const results = input.results ?? request.sites.map((site) => ({ site, ok: true as const }))
              state.imported = results.filter((item) => item.ok).map((item) => item.site)
              resolve({ ok: true, sites: results })
            }
          })
        },
        removeImported: async () => {
          state.calls.push(["remove"])
          const removed = state.imported.length
          state.imported = []
          return { ok: true, removed }
        },
      },
    },
  })
}

async function openSettings(
  page: Page,
  desktop: Desktop = {},
  setup = scenario({ settings: "browser", board: "general" }),
) {
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/global\/config(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "*",
        "access-control-allow-headers": "*",
      },
      contentType: "application/json",
      body: "{}",
    }),
  )
  const sample = Object.fromEntries(
    Object.entries(settingsSample("general").storage ?? {}).map(([key, value]) => {
      const parsed = JSON.parse(value) as { settings: object }
      return [key, JSON.stringify({ ...parsed, settings: { ...parsed.settings, desktopBrowser: true } })]
    }),
  )
  await page.addInitScript(
    (entries) => Object.entries(entries).forEach(([key, value]) => localStorage.setItem(key, value)),
    signatureStorage({ storage: { ...setup.storage, ...sample } }),
  )
  await page.addInitScript(fakeDesktop, desktop)
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
}

const calls = (page: Page, name: string) =>
  page.evaluate(
    (name) => (window as unknown as { __import: Fake }).__import.calls.filter((call) => call[0] === name),
    name,
  )
/** macOS has its answer. */
const answer = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { __import: Fake }).__import.answer)).toBe(true)
  await page.evaluate(() => (window as unknown as { __import: Fake }).__import.answer!())
}
const dialog = (page: Page) => page.getByRole("dialog")
const button = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true })
const openDialog = (page: Page) => page.getByRole("button", { name: "Import…" }).click()

test("imports the ticked sites only, then removes them", async ({ page }) => {
  await openSettings(page)
  await openDialog(page)
  const box = (name: string) => dialog(page).getByRole("checkbox", { name })
  // Nothing is ticked at first, so there is nothing to import.
  for (const site of ["github.com", "google.com", "vercel.com"]) await expect(box(site)).not.toBeChecked()
  await expect(button(page, "Import")).toBeDisabled()
  await expect(dialog(page).getByText("May ask you to sign in again")).toHaveCount(1)
  await expect(dialog(page).getByRole("button", { name: "Chrome profile" })).toHaveCount(0)
  await expect(dialog(page).getByText("Choose Allow, not Always Allow")).toBeVisible()

  // Select all takes the sites the search shows.
  await dialog(page).getByRole("textbox", { name: "Search sites" }).fill("git")
  await box("Select all").check()
  await dialog(page).getByRole("textbox", { name: "Search sites" }).fill("")
  await expect(box("github.com")).toBeChecked()
  await expect(box("google.com")).not.toBeChecked()
  await box("vercel.com").focus()
  await page.keyboard.press("Space")
  await expect(dialog(page).getByText("2 selected")).toBeVisible()
  await button(page, "Import").click()

  // While macOS asks, the dialog says so and stays.
  await expect(dialog(page).getByText("If macOS asks to open “Chrome Safe Storage”")).toBeVisible()
  await expect(dialog(page).locator('[data-step="running"]')).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toBeVisible()
  await answer(page)
  await expect(dialog(page).getByText("Imported 2 sites")).toBeVisible()
  await expect(button(page, "Done")).toBeFocused()
  expect(await calls(page, "import")).toEqual([["import", { profile: "Default", sites: ["github.com", "vercel.com"] }]])
  await page.keyboard.press("Enter")
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Import…" })).toBeFocused()

  await expect(page.getByText("github.com, vercel.com")).toBeVisible()
  await page.getByRole("button", { name: "Remove imported sign-ins" }).click()
  const confirm = page.getByRole("group", { name: "Confirm remove imported sign-ins" })
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(page.getByRole("button", { name: "Remove imported sign-ins" })).toBeFocused()
  expect(await calls(page, "remove")).toEqual([])
  await page.getByRole("button", { name: "Remove imported sign-ins" }).click()
  await confirm.getByRole("button", { name: "Remove" }).click()
  await expect(page.getByRole("button", { name: "Remove imported sign-ins" })).toHaveCount(0)
  expect(await calls(page, "remove")).toEqual([["remove"]])
})

test("another Chrome profile shows its own sites, with nothing ticked", async ({ page }) => {
  await openSettings(page, {
    profiles: [
      { id: "Default", name: "Home" },
      { id: "Profile 1", name: "Work" },
    ],
    sites: { Default: ["github.com"], "Profile 1": ["linear.app"] },
  })
  await openDialog(page)
  await dialog(page).getByRole("checkbox", { name: "github.com" }).check()
  await dialog(page).getByRole("button", { name: "Chrome profile" }).click()
  await page.getByRole("menuitemradio", { name: "Work" }).click()
  await expect(dialog(page).getByRole("checkbox", { name: "linear.app" })).not.toBeChecked()
  await expect(dialog(page).getByRole("checkbox", { name: "github.com" })).toHaveCount(0)
  await expect(button(page, "Import")).toBeDisabled()
})

test("a profile that cannot be read leaves the others to choose", async ({ page }) => {
  await openSettings(page, {
    profiles: [
      { id: "Default", name: "Home" },
      { id: "Profile 1", name: "Work" },
    ],
    sites: { "Profile 1": ["linear.app"] },
    unreadable: "Default",
  })
  await openDialog(page)
  await expect(dialog(page).getByText("Vector cannot read cookies from this version of Chrome.")).toBeVisible()
  await dialog(page).getByRole("button", { name: "Chrome profile" }).click()
  await page.getByRole("menuitemradio", { name: "Work" }).click()
  await expect(dialog(page).getByRole("checkbox", { name: "linear.app" })).toBeVisible()
})

test("a site that did not work opens in the session's browser to sign in", async ({ page }) => {
  await openSettings(page, {
    results: [
      { site: "github.com", ok: true },
      { site: "google.com", ok: false, reason: "gone" },
      { site: "vercel.com", ok: false, reason: "refused" },
    ],
  })
  await openDialog(page)
  await dialog(page).getByRole("checkbox", { name: "github.com" }).check()
  await dialog(page).getByRole("checkbox", { name: "vercel.com" }).check()
  await button(page, "Import").click()
  await answer(page)
  await expect(dialog(page).getByText("Imported 1 site")).toBeVisible()
  await expect(dialog(page).getByText("Sites that did not work")).toBeVisible()
  await expect(dialog(page).getByText("Vector's browser did not accept this site's cookies.")).toBeVisible()
  await expect(dialog(page).getByRole("button", { name: "Open and sign in to github.com" })).toHaveCount(0)
  await dialog(page).getByRole("button", { name: "Open and sign in to vercel.com" }).click()
  await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
  await expect
    .poll(async () =>
      (await calls(page, "browser")).filter((call) => (call[1] as { command: string }).command === "openTab"),
    )
    .toMatchObject([["browser", { url: "https://vercel.com/", allowExternal: true }]])

  // Settings opens the list again with the sites that are left.
  await page.keyboard.press("F9")
  await expect(dialog(page).getByText("Chrome no longer has a cookie for this site.")).toBeVisible()
  await expect(dialog(page).getByText("vercel.com")).toHaveCount(0)
  // Once: whoever leaves it for another place has seen it.
  await page.goBack()
  await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
  await page.keyboard.press("F9")
  await expect(page.getByRole("button", { name: "Import…" })).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
})

test("an import goes on while Settings is left, and says how it went on the way back", async ({ page }) => {
  await openSettings(page, {
    results: [
      { site: "github.com", ok: true },
      { site: "vercel.com", ok: false, reason: "refused" },
    ],
  })
  await openDialog(page)
  await dialog(page).getByRole("checkbox", { name: "github.com" }).check()
  await dialog(page).getByRole("checkbox", { name: "vercel.com" }).check()
  await button(page, "Import").click()
  await expect(dialog(page).getByText("If macOS asks to open “Chrome Safe Storage”")).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
  await page.keyboard.press("F9")
  await expect(dialog(page).getByText("If macOS asks to open “Chrome Safe Storage”")).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
  await answer(page)
  await page.keyboard.press("F9")
  await expect(dialog(page).getByText("Imported 1 site")).toBeVisible()
  await expect(dialog(page).getByText("Vector's browser did not accept this site's cookies.")).toBeVisible()
  await button(page, "Done").click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Remove imported sign-ins" })).toBeVisible()
  // The next one starts from the beginning.
  await openDialog(page)
  await expect(dialog(page).getByRole("checkbox", { name: "github.com" })).not.toBeChecked()
})

test("a refusal says nothing was imported, and offers to sign in or try again", async ({ page }) => {
  await openSettings(page, { problem: { at: "import", reason: "refused" } })
  await openDialog(page)
  await dialog(page).getByRole("checkbox", { name: "github.com" }).check()
  await button(page, "Import").click()
  await answer(page)
  await expect(dialog(page).getByText("Nothing was imported")).toBeVisible()
  await expect(dialog(page).getByText("macOS did not open “Chrome Safe Storage”. Press Try again")).toBeVisible()
  await expect(dialog(page).getByRole("button", { name: "Open and sign in to github.com" })).toBeVisible()
  await expect(dialog(page).getByText("Sites you picked")).toBeVisible()
  await button(page, "Try again").click()
  await expect(dialog(page).locator('[data-step="pick"]')).toBeFocused()
  await expect(dialog(page).getByRole("checkbox", { name: "github.com" })).toBeChecked()
})

test("names the setting that keeps the sites from asking", async ({ page }) => {
  await openSettings(page, { problem: { at: "import", reason: "rules", setting: "agent.build.permission" } })
  await openDialog(page)
  await dialog(page).getByRole("checkbox", { name: "github.com" }).check()
  await button(page, "Import").click()
  await answer(page)
  await expect(dialog(page).getByText("“agent.build.permission” in your settings file allows them.")).toBeVisible()
})

test("Import and Remove ask before they stop a background command", async ({ page }) => {
  const setup = scenario({ settings: "browser", board: "general" })
  Object.assign(setup.mock, {
    capabilities: { backgroundShells: true },
    taskList: ({ sessionID }) => ({
      tasks: [],
      shells: sessionID === "ses_recheck" ? [{ status: "running" }] : [],
    }),
  } satisfies Partial<typeof setup.mock>)
  await openSettings(page, {}, setup)
  const question = (name: string) => page.getByRole("alertdialog", { name })
  await openDialog(page)
  await dialog(page).getByRole("checkbox", { name: "github.com" }).check()
  await button(page, "Import").click()
  const first = question("Import sign-ins from Chrome")
  await expect(first).toContainText("1 background command is running. This stops it.")
  await first.getByRole("button", { name: "Cancel" }).click()
  await expect(first).toHaveCount(0)
  // The dialog is as it was, with the focus on its button.
  await expect(dialog(page).getByRole("checkbox", { name: "github.com" })).toBeChecked()
  await expect(button(page, "Import")).toBeFocused()
  expect(await calls(page, "import")).toEqual([])
  await button(page, "Import").click()
  await first.getByRole("button", { name: "Import anyway" }).click()
  await answer(page)
  await button(page, "Done").click()

  await page.getByRole("button", { name: "Remove imported sign-ins" }).click()
  const confirm = page.getByRole("group", { name: "Confirm remove imported sign-ins" })
  await confirm.getByRole("button", { name: "Remove" }).click()
  const second = question("Remove imported sign-ins")
  await second.getByRole("button", { name: "Cancel" }).click()
  expect(await calls(page, "remove")).toEqual([])
  await page.getByRole("button", { name: "Remove imported sign-ins" }).click()
  await confirm.getByRole("button", { name: "Remove" }).click()
  await second.getByRole("button", { name: "Remove anyway" }).click()
  await expect(page.getByRole("button", { name: "Remove imported sign-ins" })).toHaveCount(0)
  expect(await calls(page, "remove")).toEqual([["remove"]])
})

test("no Chrome on this Mac", async ({ page }) => {
  await openSettings(page, { problem: { at: "profiles", reason: "missing" } })
  await openDialog(page)
  await expect(dialog(page).getByText("Vector did not find Chrome's sign-ins on this Mac.")).toBeVisible()
  await expect(button(page, "Try again")).toHaveCount(0)
  await button(page, "Done").click()
  await expect(dialog(page)).toHaveCount(0)
})

test("Windows and Linux say to sign in once instead", async ({ page }) => {
  await openSettings(page, { supported: false })
  await expect(page.getByText("Sign in once in Vector's browser. It stays signed in.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Import…" })).toHaveCount(0)
})

test("the empty browser links to the row", async ({ page }) => {
  const setup = browserScenario({ browser: "empty" })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.addInitScript(fakeDesktop, {})
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  await page.getByRole("button", { name: "Import sign-ins from Chrome" }).click()
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  await expect(page).toHaveURL(/settings\/browser\/vxs\.settings\.browser\.profile/)
})
