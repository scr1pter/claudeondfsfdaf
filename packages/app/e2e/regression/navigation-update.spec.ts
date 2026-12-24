import { base64Encode } from "@vectordevai/core/util/encode"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { closeSettings } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"
import { expect, test, type Page, type TestInfo } from "../utils/test"
import { expectSessionTitle } from "../utils/waits"

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { navigationFixture: { calls: string[] } }).navigationFixture.calls)
const setUpdater = (page: Page, state: string) =>
  page.evaluate(
    (name) => (window as unknown as { navigationFixture: { set: (name: string) => void } }).navigationFixture.set(name),
    state,
  )
const open = async (page: Page, query: string) => {
  await page.goto(`/e2e/fixtures/navigation-update.html?${query}`)
  const footer = page.locator("[data-vector-nav-footer]")
  await expect(footer).toBeVisible()
  return footer
}
// The launch screen lifts over the page first, so a capture waits until it has gone.
const capture = async (page: Page, testInfo: TestInfo, name: string) => {
  await expect(page.locator("#vector-launch")).toHaveCount(0)
  await page.locator("[data-vector-navigation]").screenshot({ path: testInfo.outputPath(name) })
}

// The old design's sidebar by itself, from e2e/fixtures/navigation-update.jsx.
test.describe("the old design", () => {
  test.use({ design: "old" })

  test("a downloaded update takes the Settings gear's place, and the name still opens Settings", async ({
    page,
  }, testInfo) => {
    const footer = await open(page, "updater=ready&account=signed-in")
    const update = footer.getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true })
    await expect(update).toBeVisible()
    await expect(update).toHaveText("Update")
    await expect(update).toHaveAttribute("data-state", "ready")
    await expect(footer.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0)
    await capture(page, testInfo, "sidebar-update-ready.png")

    // Settings stays one click away: the account chip opens it at Account, and the Help menu has it too.
    await footer.getByRole("button", { name: "Account: Ana Diaz. Open account settings" }).click()
    await footer.getByRole("button", { name: "Help", exact: true }).click()
    const settings = page.getByRole("dialog", { name: "Vector help" }).getByRole("button", { name: /^Settings/ })
    await expect(settings).toContainText("⌘,")
    await settings.click()
    expect(await calls(page)).toEqual(["account", "settings"])
  })

  test("Update restarts into the update, shows that it is updating, and gives the gear back if it fails", async ({
    page,
  }, testInfo) => {
    const footer = await open(page, "updater=ready&account=signed-in")
    await footer.getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true }).click()
    expect(await calls(page)).toEqual(["install"])
    const updating = footer.getByRole("button", { name: "Updating to Vector 1.99.110", exact: true })
    await expect(updating).toBeDisabled()
    await expect(updating).toHaveAttribute("aria-busy", "true")
    await expect(updating).toHaveText("Updating…")
    await capture(page, testInfo, "sidebar-update-installing.png")

    const failing = await open(page, "updater=ready&account=signed-in&fail=1")
    await failing.getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true }).click()
    await expect(failing.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
    await expect(failing.locator("[data-vector-update]")).toHaveCount(0)
    expect(await calls(page)).toEqual(["install", "failed: Vector could not install the update."])
  })

  test("the chip shows the first name and the plan: Free without a Codium plan, else Plus, Pro, Max or Ultra", async ({
    page,
  }, testInfo) => {
    for (const [plan, name] of [
      ["free", "Free"],
      ["vector-10", "Plus"],
      ["vector-50", "Pro"],
      ["vector-100", "Max"],
      ["vector-200", "Ultra"],
    ] as const) {
      const footer = await open(page, `updater=idle&account=signed-in&plan=${plan}`)
      const chip = footer.getByRole("button", {
        name: `Account: Ana Diaz, ${name} plan. Open account settings`,
        exact: true,
      })
      await expect(chip).toBeVisible()
      await expect(chip).toContainText(`Ana · ${name}`)
      await expect(chip).not.toContainText("Diaz")
      // The separator is muted, and the plan sits apart from the name so a long name truncates before it.
      const separator = chip.locator("[data-vector-account-plan] > [aria-hidden='true']")
      await expect(separator).toHaveText(" · ")
      const [nameColor, separatorColor] = await Promise.all([
        chip.locator(".truncate").evaluate((element) => getComputedStyle(element).color),
        separator.evaluate((element) => getComputedStyle(element).color),
      ])
      expect(separatorColor).not.toBe(nameColor)
      if (plan === "free" || plan === "vector-50") {
        await expect(page.locator("#vector-launch")).toHaveCount(0)
        await footer.screenshot({ path: testInfo.outputPath(`sidebar-account-${name.toLowerCase()}.png`) })
      }
    }
    expect(await calls(page)).toEqual([])
  })

  test("the chip reads the plan again after a billing window, and leaves it out until it is known", async ({
    page,
  }) => {
    const footer = await open(page, "updater=idle&account=signed-in&plan=free")
    const chip = footer.locator("[data-vector-account-chip]")
    await expect(chip).toContainText("Ana · Free")
    await page.evaluate(() => {
      const fixture = (
        window as unknown as { navigationFixture: { setPlan: (id: string) => void; changed: () => void } }
      ).navigationFixture
      fixture.setPlan("vector-200")
      fixture.changed()
    })
    await expect(chip).toContainText("Ana · Ultra")
    await expect(chip).toHaveAccessibleName("Account: Ana Diaz, Ultra plan. Open account settings")

    // A desktop without the Codium status shows the name alone.
    const plain = await open(page, "updater=idle&account=signed-in")
    await expect(plain.locator("[data-vector-account-chip]")).toHaveText("AAna")
    await expect(plain.locator("[data-vector-account-plan]")).toHaveCount(0)
    // Signed out, the chip still offers Sign in, with no plan.
    const out = await open(page, "updater=idle&account=signed-out&plan=vector-50")
    await expect(out.locator("[data-vector-account-chip]")).toHaveText("Sign in to Vector")
    await expect(out.locator("[data-vector-account-plan]")).toHaveCount(0)
  })

  test("signed out, the chip opens Account, which offers Sign in, and Update still replaces the gear", async ({
    page,
  }) => {
    for (const [account, label] of [
      ["signed-out", "Sign in to Vector"],
      ["pending", "Finish signing in in your browser"],
    ] as const) {
      const footer = await open(page, `updater=ready&account=${account}`)
      const chip = footer.getByRole("button", { name: `${label}. Open account settings`, exact: true })
      await expect(chip).toHaveText(label)
      await expect(chip).toBeEnabled()
      await chip.click()
      expect(await calls(page)).toEqual(["account"])
      await expect(footer.locator("[data-vector-update]")).toBeVisible()
      await expect(footer.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0)
    }
  })

  test("without the account bridge the chip cannot open Settings, so the gear stays beside Update", async ({
    page,
  }) => {
    const footer = await open(page, "updater=ready&account=none")
    await expect(footer.getByText("Vector workspace", { exact: true })).toBeVisible()
    await expect(footer.locator("[data-vector-update]")).toBeVisible()
    await expect(footer.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
  })

  test("with nothing to install, and in the web build, the gear stays", async ({ page }) => {
    for (const state of ["idle", "checking", "downloading", "up-to-date", "error", "disabled", "none"]) {
      const footer = await open(page, `updater=${state}&account=${state === "none" ? "none" : "signed-in"}`)
      await expect(footer.getByRole("button", { name: "Settings", exact: true }), state).toBeVisible()
      await expect(footer.locator("[data-vector-update]"), state).toHaveCount(0)
    }
  })

  test("Update is reached with Tab after Help and runs with Enter", async ({ page }) => {
    const footer = await open(page, "updater=ready&account=signed-in")
    await footer.getByRole("button", { name: "Account: Ana Diaz. Open account settings" }).focus()
    await page.keyboard.press("Tab")
    await expect(footer.getByRole("button", { name: "Help", exact: true })).toBeFocused()
    await page.keyboard.press("Tab")
    const update = footer.getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true })
    await expect(update).toBeFocused()
    await page.keyboard.press("Enter")
    expect(await calls(page)).toEqual(["install"])
  })

  test("with agents running, Update asks first and Later or Escape keeps them running", async ({ page }, testInfo) => {
    const footer = await open(page, "updater=ready&account=signed-in&agents=2")
    const update = footer.getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true })
    await expect(update).toHaveAttribute("aria-haspopup", "dialog")
    await update.click()
    const confirm = page.getByRole("dialog", { name: "Restart to update" })
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText("Restart to update to Vector 1.99.110?")
    await expect(confirm).toContainText("2 agents in the workspace are still running and will stop.")
    await expect(confirm.getByRole("button", { name: "Later" })).toBeFocused()
    await expect(update).toHaveAttribute("aria-expanded", "true")
    await capture(page, testInfo, "sidebar-update-confirm.png")
    expect(await calls(page)).toEqual([])

    await page.keyboard.press("Escape")
    await expect(confirm).toHaveCount(0)
    await expect(update).toBeFocused()

    await update.click()
    await confirm.getByRole("button", { name: "Later" }).click()
    await expect(confirm).toHaveCount(0)
    expect(await calls(page)).toEqual([])

    await update.click()
    await confirm.getByRole("button", { name: "Restart now" }).click()
    expect(await calls(page)).toEqual(["install"])
    await expect(confirm).toHaveCount(0)

    await open(page, "updater=ready&account=signed-in&agents=1")
    await page.locator("[data-vector-update]").click()
    await expect(page.getByRole("dialog", { name: "Restart to update" })).toContainText(
      "1 agent in the workspace is still running and will stop.",
    )
  })

  test("your own busy task counts, with no parallel or background agents running", async ({ page }) => {
    const footer = await open(page, "updater=ready&account=signed-in&busy=1")
    await footer.getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true }).click()
    const confirm = page.getByRole("dialog", { name: "Restart to update" })
    await expect(confirm).toContainText("1 agent in the workspace is still running and will stop.")
    expect(await calls(page)).toEqual([])

    // Counted when Update is clicked, so a task that started after the page opened counts too.
    await open(page, "updater=ready&account=signed-in")
    await page.evaluate(() =>
      (window as unknown as { navigationFixture: { setRunning: (next: object) => void } }).navigationFixture.setRunning(
        {
          busy: 1,
          agents: 2,
        },
      ),
    )
    await page.locator("[data-vector-update]").click()
    await expect(confirm).toContainText("3 agents in the workspace are still running and will stop.")
  })

  test("agents that finish while the question is open never make it say 0 agents", async ({ page }) => {
    await open(page, "updater=ready&account=signed-in&agents=2")
    await page.locator("[data-vector-update]").click()
    const confirm = page.getByRole("dialog", { name: "Restart to update" })
    await expect(confirm).toContainText("2 agents in the workspace are still running and will stop.")
    await page.evaluate(() =>
      (window as unknown as { navigationFixture: { setRunning: (next: object) => void } }).navigationFixture.setRunning(
        {
          agents: 0,
        },
      ),
    )
    await page.waitForTimeout(100)
    await expect(confirm).not.toContainText("0 agents")
    await confirm.getByRole("button", { name: "Restart now" }).click()
    expect(await calls(page)).toEqual(["install"])

    // Once nothing is running, Update restarts straight away.
    await open(page, "updater=ready&account=signed-in&agents=2")
    await page.evaluate(() =>
      (window as unknown as { navigationFixture: { setRunning: (next: object) => void } }).navigationFixture.setRunning(
        {
          agents: 0,
        },
      ),
    )
    await page.locator("[data-vector-update]").click()
    await expect.poll(() => calls(page)).toEqual(["install"])
  })

  test("an update that becomes ready is announced once, and nothing is said at launch", async ({ page }) => {
    const footer = await open(page, "updater=ready&account=signed-in")
    const status = footer.getByRole("status")
    await expect(status).toHaveText("")

    await open(page, "updater=downloading&account=signed-in")
    await expect(status).toHaveText("")
    await setUpdater(page, "ready")
    await expect(status).toHaveText("Vector 1.99.110 is ready. Restart to update.")
    await setUpdater(page, "installing")
    await expect(status).toHaveText("")
  })

  test("the updating spinner stops turning with reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    const footer = await open(page, "updater=installing&account=signed-in")
    const spinner = footer.locator("[data-vector-update-spinner]")
    await expect(spinner).toBeVisible()
    expect(await spinner.evaluate((element) => getComputedStyle(element).animationName)).toBe("none")

    await page.emulateMedia({ reducedMotion: "no-preference" })
    await expect
      .poll(() => spinner.evaluate((element) => getComputedStyle(element).animationName))
      .toBe("vector-update-spin")
  })
})

// The new sidebar's footer in the app itself, with stand-ins for the desktop's updater and account. The app cannot see
// the updater change by itself here, so a test that changes it draws the sidebar again (redraw).
test.describe("the new design", () => {
  test.use({ design: "new" })

  const directory = "/tmp/vector-sidebar-update"
  const sessionID = "ses_sidebar_update"
  const status = (type: "busy" | "idle") => ({
    directory,
    payload: { type: "session.status", properties: { sessionID, status: { type } } },
  })

  type Input = {
    updater?: string
    account?: "signed-in" | "signed-out" | "pending" | "none"
    plan?: string
    agents?: number
    busy?: boolean
    fail?: boolean
    events?: () => unknown[]
    /** The sidebar as a person left it: the narrow one, or none. */
    sidebar?: "rail" | "hidden"
  }

  const openApp = async (page: Page, input: Input = {}) => {
    await page.unrouteAll({ behavior: "ignoreErrors" })
    await mockVectorServer(page, {
      directory,
      project: { id: "project-sidebar-update", worktree: directory, vcs: "git", name: "Sidebar Update" },
      provider: { all: [], connected: [], default: {} },
      sessions: [
        {
          id: sessionID,
          title: "Sidebar update session",
          directory,
          projectID: "project-sidebar-update",
          time: { created: 1, updated: 1 },
        },
      ],
      pageMessages: () => ({ items: [] }),
      sessionStatus: input.busy ? { [sessionID]: { type: "busy" } } : {},
      events: input.events,
      eventRetry: 50,
    })
    await page.addInitScript(
      ({ directory, input, plans }) => {
        localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
        localStorage.setItem(
          "vector.global.dat:server",
          JSON.stringify({
            projects: { local: [{ worktree: directory, expanded: true }] },
            lastProject: { local: directory },
          }),
        )
        if (input.sidebar)
          localStorage.setItem(
            "vector.global.dat:shell.sidebar",
            JSON.stringify({ mode: input.sidebar, collapsed: input.sidebar, width: 383 }),
          )
        const version = "1.99.110"
        const calls: string[] = []
        const state = { updater: input.updater ?? "ready", agents: input.agents ?? 0, plan: input.plan }
        const updater = {
          state: () =>
            state.updater === "error"
              ? { status: "error", message: "Vector could not install the update." }
              : { status: state.updater, version },
          check: async () => updater.state(),
          install: async () => {
            calls.push("install")
            state.updater = input.fail ? "error" : "installing"
            if (input.fail) throw new Error("updater-install: failed")
          },
        }
        const signedIn = input.account === undefined || input.account === "signed-in"
        const account = {
          authenticated: signedIn,
          pending: input.account === "pending",
          ...(signedIn ? { name: "Ana Diaz", email: "ana@example.com" } : {}),
        }
        const codium = async () => ({
          signedIn,
          enabled: true,
          access: state.plan !== "free",
          purchased: { bought: false },
          empty: false,
          low: false,
          ...(state.plan === undefined || state.plan === "free"
            ? {}
            : {
                plan: {
                  id: state.plan,
                  name: plans[state.plan],
                  renewsAt: Date.UTC(2026, 10, 1),
                  cancelAtPeriodEnd: false,
                },
              }),
        })
        // The app builds its platform object itself, so the desktop's parts are offered to that object alone.
        const offer = (key: string, value: unknown) =>
          Object.defineProperty(Object.prototype, key, {
            configurable: true,
            get() {
              return this && this.platform === "web" && typeof this.openLink === "function" ? value : undefined
            },
            set(next) {
              Object.defineProperty(this, key, { configurable: true, enumerable: true, writable: true, value: next })
            },
          })
        // Offered as undefined too, over what an earlier open of the same page left.
        offer("updater", input.updater === "none" ? undefined : updater)
        offer(
          "vectorAccount",
          input.account === "none"
            ? undefined
            : {
                status: async () => account,
                start: async () => account,
                cancel: async () => account,
                logout: async () => account,
                onChange: () => () => undefined,
                ...(state.plan ? { codium } : {}),
              },
        )
        // The desktop's agent workspaces: every repository's, as a click on Update counts them.
        const list = async (scope?: unknown) =>
          scope
            ? []
            : [
                ...Array.from({ length: state.agents }, (_, index) => ({
                  id: `agent_${index}`,
                  status: "editing",
                  mergeState: "none",
                })),
                { id: "agent_done", status: "complete", mergeState: "none" },
              ]
        Object.assign(window, {
          api: { parallelWorkspaces: { list, refresh: async () => undefined } },
          sidebarFixture: { calls, state },
        })
      },
      {
        directory,
        input: { ...input, events: undefined },
        plans: Object.fromEntries(
          ["vector-10", "vector-50", "vector-100", "vector-200"].map((id) => [id, CodiumPlan.name(id)]),
        ),
      },
    )
    await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
    await expectSessionTitle(page, "Sidebar update session")
    await expect(page.locator("#vector-launch")).toHaveCount(0)
    return sidebarFooter(page)
  }
  const sidebar = (page: Page) => page.getByRole("navigation", { name: "Vector sidebar", exact: true })
  const sidebarFooter = (page: Page) => sidebar(page).locator("[data-vector-nav-footer]")
  const change = (page: Page, next: { updater?: string; agents?: number; plan?: string }) =>
    page.evaluate((next) => {
      Object.assign((window as unknown as { sidebarFixture: { state: object } }).sidebarFixture.state, next)
    }, next)
  const asked = (page: Page) =>
    page.evaluate(() => (window as unknown as { sidebarFixture: { calls: string[] } }).sidebarFixture.calls)
  const redraw = async (page: Page) => {
    await page.getByRole("button", { name: "Hide sidebar", exact: true }).click()
    await expect(page.locator("[data-vector-nav-footer]")).toHaveCount(0)
    await page.getByRole("button", { name: "Show sidebar", exact: true }).click()
    await expect(sidebarFooter(page)).toBeVisible()
  }
  const updateButton = (page: Page) =>
    sidebarFooter(page).getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true })
  // The Settings page on screen. One the new design does not have yet is the old dialog's tab.
  const settingsPage = (page: Page, name: string) =>
    page
      .locator('[data-vxs-settings="root"]')
      .getByRole("heading", { level: 1, name, exact: true })
      .or(page.locator(".settings-v2-workspace").getByRole("tab", { name, exact: true, selected: true }))
      .filter({ visible: true })
  const question = (page: Page) =>
    page.getByRole("alertdialog", { name: "Restart to update to Vector 1.99.110?", exact: true })

  test("a downloaded update shows Update beside the Settings gear, and the name still opens the account", async ({
    page,
  }, testInfo) => {
    const footer = await openApp(page)
    await expect(updateButton(page)).toBeVisible()
    await expect(updateButton(page)).toHaveText("Update")
    await expect(updateButton(page)).toBeEnabled()
    await expect(updateButton(page)).not.toHaveAttribute("aria-busy")
    await expect(footer.getByRole("button")).toHaveCount(4)
    await sidebar(page).screenshot({ path: testInfo.outputPath("new-sidebar-update-ready.png") })

    // Settings stays one click away, by its own gear; the account chip leads to Account, and Help still opens.
    await footer.getByRole("button", { name: "Help", exact: true }).click()
    await expect(
      page.getByRole("menu", { name: "Help" }).getByRole("menuitem", { name: "Take the tour" }),
    ).toBeVisible()
    await page.keyboard.press("Escape")
    await footer.getByRole("button", { name: "Account: Ana", exact: true }).click()
    await page
      .getByRole("dialog", { name: "Account", exact: true })
      .getByRole("button", { name: "Account settings" })
      .click()
    await expect(settingsPage(page, "Account")).toBeVisible()
    await closeSettings(page)
    // The gear says its shortcut, as the Settings row of the old design's Help menu does.
    const gear = footer.getByRole("button", { name: "Settings", exact: true })
    await expect(gear).toHaveAttribute("title", /^Settings\s+(⌘|Ctrl\+),$/)
    await gear.click()
    await expect(settingsPage(page, "General")).toBeVisible()
    expect(await asked(page)).toEqual([])
  })

  test("Update restarts into the update, shows that it is updating, and says why if it fails", async ({
    page,
  }, testInfo) => {
    const footer = await openApp(page)
    await updateButton(page).click()
    await expect.poll(() => asked(page)).toEqual(["install"])
    await expect(question(page)).toHaveCount(0)
    await redraw(page)
    const updating = footer.getByRole("button", { name: "Updating to Vector 1.99.110", exact: true })
    await expect(updating).toHaveAttribute("aria-busy", "true")
    await expect(updating).toHaveText("Updating…")
    await expect(updateButton(page)).toHaveCount(0)
    await sidebar(page).screenshot({ path: testInfo.outputPath("new-sidebar-update-installing.png") })
    await updating.click()
    expect(await asked(page)).toEqual(["install"])

    await openApp(page, { fail: true })
    await updateButton(page).click()
    const toast = page.getByRole("status").filter({ hasText: "Vector couldn't install the update" })
    await expect(toast).toContainText("Vector could not install the update.")
    expect(await asked(page)).toEqual(["install"])
    await toast.getByRole("button", { name: "Open Updates" }).click()
    await expect(settingsPage(page, "Updates & about")).toBeVisible()
    await closeSettings(page)
    await redraw(page)
    await expect(footer.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
    await expect(footer.locator("[data-vector-update]")).toHaveCount(0)
  })

  test("the chip shows the first name and the plan: Free without a Codium plan, else Plus, Pro, Max or Ultra", async ({
    page,
  }) => {
    for (const [plan, name] of [
      ["free", "Free"],
      ["vector-10", "Codium Plus"],
      ["vector-50", "Codium Pro"],
      ["vector-100", "Codium Max"],
      ["vector-200", "Codium Ultra"],
    ] as const) {
      const footer = await openApp(page, { updater: "idle", plan })
      const chip = footer.getByRole("button", { name: `Account: Ana, ${name}`, exact: true })
      await expect(chip).toBeVisible()
      await expect(chip).toContainText(`Ana · ${name}`)
      await expect(chip).not.toContainText("Diaz")
      // The separator is muted, and the plan sits apart from the name so a long name truncates before it.
      const separator = chip.locator("[data-vector-account-plan] > [aria-hidden='true']")
      await expect(separator).toHaveText(" · ")
      const [nameColor, separatorColor] = await Promise.all([
        chip.locator('[data-slot="name"]').evaluate((element) => getComputedStyle(element).color),
        separator.evaluate((element) => getComputedStyle(element).color),
      ])
      expect(separatorColor).not.toBe(nameColor)
      expect(await asked(page)).toEqual([])
    }
  })

  test("the chip reads the plan again when Vector comes back to the front, and leaves it out until it is known", async ({
    page,
  }) => {
    const footer = await openApp(page, { updater: "idle", plan: "free" })
    const chip = footer.locator("[data-vector-account-chip]")
    await expect(chip).toContainText("Ana · Free")
    // A purchase ends in the browser: a minute later the person is back in Vector with another plan.
    await change(page, { plan: "vector-200" })
    await page.evaluate(() => {
      const now = Date.now
      Date.now = () => now() + 61_000
      window.dispatchEvent(new Event("focus"))
    })
    await expect(chip).toContainText("Ana · Codium Ultra")
    await expect(chip).toHaveAccessibleName("Account: Ana, Codium Ultra")

    // A desktop without the Codium status shows the name alone.
    const plain = await openApp(page, { updater: "idle" })
    await expect(plain.locator("[data-vector-account-chip]")).toHaveText("AAna")
    await expect(plain.locator("[data-vector-account-plan]")).toHaveCount(0)
    // Signed out, the chip still offers Sign in, with no plan.
    const out = await openApp(page, { updater: "idle", account: "signed-out", plan: "vector-50" })
    await expect(out.locator("[data-vector-account-chip]")).toHaveText("Sign in to Vector")
    await expect(out.locator("[data-vector-account-plan]")).toHaveCount(0)
  })

  test("signed out, the chip opens Account, which offers Sign in, and Update and the gear both stay", async ({
    page,
  }) => {
    for (const [account, label] of [
      ["signed-out", "Sign in to Vector"],
      ["pending", "Finish signing in in your browser"],
    ] as const) {
      const footer = await openApp(page, { account })
      await expect(footer.locator("[data-vector-update]")).toBeVisible()
      await expect(footer.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
      const chip = footer.getByRole("button", { name: label, exact: true })
      await expect(chip).toHaveText(label)
      await expect(chip).toBeEnabled()
      await chip.click()
      await expect(settingsPage(page, "Account")).toBeVisible()
      if (account === "signed-out")
        await expect(
          page.locator('[data-vxs-settings="content"]').getByRole("button", { name: "Sign in to Vector", exact: true }),
        ).toBeVisible()
      expect(await asked(page)).toEqual([])
    }
  })

  test("without the account bridge the footer names the workspace, with Update and the gear", async ({ page }) => {
    const footer = await openApp(page, { account: "none" })
    await expect(footer.getByText("Vector workspace", { exact: true })).toBeVisible()
    await expect(footer.locator("[data-vector-update]")).toBeVisible()
    await expect(footer.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
  })

  test("with nothing to install, and in the web build, there is a gear and no Update", async ({ page }) => {
    const footer = await openApp(page)
    await expect(footer.locator("[data-vector-update]")).toBeVisible()
    for (const updater of ["idle", "checking", "downloading", "up-to-date", "error", "disabled"]) {
      await change(page, { updater })
      await redraw(page)
      await expect(footer.getByRole("button", { name: "Settings", exact: true }), updater).toBeVisible()
      await expect(footer.locator("[data-vector-update]"), updater).toHaveCount(0)
    }
    await openApp(page, { updater: "none", account: "none" })
    await expect(footer.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
    await expect(footer.locator("[data-vector-update]")).toHaveCount(0)
  })

  test("Update is reached with Tab after Help, runs with Enter, and the gear follows it", async ({ page }) => {
    const footer = await openApp(page)
    await footer.getByRole("button", { name: "Account: Ana", exact: true }).focus()
    await page.keyboard.press("Tab")
    await expect(footer.getByRole("button", { name: "Help", exact: true })).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(updateButton(page)).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(footer.getByRole("button", { name: "Settings", exact: true })).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await expect(updateButton(page)).toBeFocused()
    await page.keyboard.press("Enter")
    await expect.poll(() => asked(page)).toEqual(["install"])
  })

  test("with agents running, Update asks first and Later or Escape keeps them running", async ({ page }, testInfo) => {
    await openApp(page, { agents: 2 })
    await updateButton(page).click()
    await expect(question(page)).toBeVisible()
    await expect(question(page)).toContainText("2 agents in the workspace are still running and will stop.")
    await expect(question(page).getByRole("button", { name: "Later" })).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath("new-sidebar-update-confirm.png") })
    expect(await asked(page)).toEqual([])

    await page.keyboard.press("Escape")
    await expect(question(page)).toHaveCount(0)
    await expect(updateButton(page)).toBeFocused()

    await updateButton(page).click()
    await question(page).getByRole("button", { name: "Later" }).click()
    await expect(question(page)).toHaveCount(0)
    expect(await asked(page)).toEqual([])

    await updateButton(page).click()
    await question(page).getByRole("button", { name: "Restart now" }).click()
    await expect.poll(() => asked(page)).toEqual(["install"])
    await expect(question(page)).toHaveCount(0)

    await openApp(page, { agents: 1 })
    await updateButton(page).click()
    await expect(question(page)).toContainText("1 agent in the workspace is still running and will stop.")
  })

  test("your own busy task counts, with no parallel or background agents running", async ({ page }) => {
    await openApp(page, { busy: true })
    await updateButton(page).click()
    await expect(question(page)).toContainText("1 agent in the workspace is still running and will stop.")
    expect(await asked(page)).toEqual([])

    // Counted when Update is clicked, so a task that started after the page opened counts too.
    const sent: unknown[] = []
    await openApp(page, { events: () => sent.splice(0) })
    sent.push(status("busy"))
    await expect(
      sidebar(page)
        .getByRole("button", { name: /Sidebar update session.*Running/ })
        .first(),
    ).toBeVisible()
    await change(page, { agents: 2 })
    await updateButton(page).click()
    await expect(question(page)).toContainText("3 agents in the workspace are still running and will stop.")
    expect(await asked(page)).toEqual([])
  })

  test("agents that finish while the question is open never make it say 0 agents", async ({ page }) => {
    await openApp(page, { agents: 2 })
    await updateButton(page).click()
    await expect(question(page)).toContainText("2 agents in the workspace are still running and will stop.")
    await change(page, { agents: 0 })
    await page.waitForTimeout(100)
    await expect(question(page)).toContainText("2 agents in the workspace are still running and will stop.")
    await question(page).getByRole("button", { name: "Restart now" }).click()
    await expect.poll(() => asked(page)).toEqual(["install"])

    // Once nothing is running, Update restarts straight away.
    await openApp(page, { agents: 2 })
    await change(page, { agents: 0 })
    await updateButton(page).click()
    await expect.poll(() => asked(page)).toEqual(["install"])
    await expect(question(page)).toHaveCount(0)
  })

  test("nothing is announced at launch for an update that is already there", async ({ page }) => {
    await openApp(page)
    await expect(updateButton(page)).toBeVisible()
    await expect(page.locator('[data-vxs-part="update-status"]')).toHaveText("")
  })

  const rail = (page: Page) => page.getByRole("navigation", { name: "Vector sidebar, collapsed", exact: true })
  const icon = (page: Page) =>
    rail(page).getByRole("button", { name: "Restart to update to Vector 1.99.110", exact: true })

  test("the narrow sidebar has an icon for it above the account picture, which restarts at once", async ({
    page,
  }, testInfo) => {
    await openApp(page, { sidebar: "rail" })
    await expect(icon(page)).toHaveAttribute("title", "Restart to update to Vector 1.99.110")
    await expect(icon(page)).not.toHaveAttribute("aria-busy")
    const [update, account] = await Promise.all([
      icon(page).boundingBox(),
      rail(page).getByRole("button", { name: "Account: Ana", exact: true }).boundingBox(),
    ])
    expect(update!.y + update!.height).toBe(account!.y)
    expect(update!.x + update!.width / 2).toBe(account!.x + account!.width / 2)
    await rail(page).screenshot({ path: testInfo.outputPath("new-rail-update-ready.png") })
    await icon(page).focus()
    await page.keyboard.press("Tab")
    await expect(rail(page).getByRole("button", { name: "Account: Ana", exact: true })).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Enter")
    await expect.poll(() => asked(page)).toEqual(["install"])
    await expect(question(page)).toHaveCount(0)
  })

  test("with agents running, the narrow sidebar's icon asks first, and has the focus again after Later or Escape", async ({
    page,
  }) => {
    await openApp(page, { sidebar: "rail", agents: 2 })
    await icon(page).click()
    await expect(question(page)).toContainText("2 agents")
    await question(page).getByRole("button", { name: "Later" }).click()
    await expect(question(page)).toHaveCount(0)
    await expect(icon(page)).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(question(page).getByRole("button", { name: "Later" })).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(question(page)).toHaveCount(0)
    await expect(icon(page)).toBeFocused()
    expect(await asked(page)).toEqual([])
    await page.keyboard.press("Enter")
    await question(page).getByRole("button", { name: "Restart now" }).click()
    await expect.poll(() => asked(page)).toEqual(["install"])
  })

  test("the narrow sidebar's icon turns while the update installs, and a click then does nothing", async ({ page }) => {
    await openApp(page, { sidebar: "rail", updater: "installing" })
    const updating = rail(page).getByRole("button", { name: "Updating to Vector 1.99.110", exact: true })
    await expect(updating).toHaveAttribute("aria-busy", "true")
    await expect(updating.locator("[data-vector-update-spinner]")).toHaveCSS("animation-name", "vxs-orbit")
    await updating.click()
    await expect(question(page)).toHaveCount(0)
    expect(await asked(page)).toEqual([])
  })

  const show = (page: Page) => page.locator('[data-vxs-part="hidden-chrome"]').getByRole("button").first()

  test("with the sidebar hidden, a dot on Show sidebar says that an update is ready, and Update is behind it", async ({
    page,
  }, testInfo) => {
    await openApp(page, { sidebar: "hidden" })
    await expect(show(page)).toHaveAccessibleName("Show sidebar, an update is ready")
    await expect(show(page)).toHaveAttribute("title", /^Show sidebar, an update is ready {2}(⌘B|Ctrl\+B)$/)
    const dot = () => show(page).evaluate((element) => getComputedStyle(element, "::after").width)
    expect(await dot()).toBe("6px")
    await expect(page.locator('[data-vxs-part="hidden-chrome"]').getByRole("button")).toHaveCount(3)
    await page
      .locator('[data-vxs-part="hidden-chrome"]')
      .screenshot({ path: testInfo.outputPath("new-hidden-update-ready.png") })
    await show(page).click()
    await expect(updateButton(page)).toBeVisible()
    expect(await asked(page)).toEqual([])
  })

  test("with nothing to install, the narrow and the hidden sidebar show nothing of it", async ({ page }) => {
    await openApp(page, { sidebar: "rail" })
    const expand = () => page.getByRole("button", { name: /^Show sidebar/ }).click()
    const collapse = () => page.getByRole("button", { name: "Hide sidebar", exact: true }).click()
    for (const updater of ["idle", "checking", "downloading", "up-to-date", "error", "disabled"]) {
      await change(page, { updater })
      await expand()
      await collapse()
      await expect(rail(page).getByRole("button", { name: "Settings", exact: true }), updater).toBeVisible()
      await expect(page.locator("[data-vector-update]"), updater).toHaveCount(0)
    }
    await openApp(page, { sidebar: "hidden" })
    // While it installs there is nothing to press behind Show sidebar.
    for (const updater of ["idle", "error", "installing"]) {
      await change(page, { updater })
      await expand()
      await collapse()
      await expect(show(page), updater).toHaveAccessibleName("Show sidebar")
      await expect(show(page), updater).not.toHaveAttribute("data-update")
    }
    // A web build has no updater at all.
    await openApp(page, { sidebar: "rail", updater: "none" })
    await expect(rail(page).getByRole("button", { name: "Settings", exact: true })).toBeVisible()
    await expect(page.locator("[data-vector-update]")).toHaveCount(0)
  })

  test("the updating spinner stops turning with reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await openApp(page, { updater: "installing" })
    const spinner = page.locator("[data-vector-update-spinner]")
    await expect(spinner).toBeVisible()
    expect(await spinner.evaluate((element) => getComputedStyle(element).animationName)).toBe("none")

    await page.emulateMedia({ reducedMotion: "no-preference" })
    await expect.poll(() => spinner.evaluate((element) => getComputedStyle(element).animationName)).toBe("vxs-orbit")

    // The narrow sidebar's too.
    await page.emulateMedia({ reducedMotion: "reduce" })
    await openApp(page, { sidebar: "rail", updater: "installing" })
    await expect(rail(page).locator("[data-vector-update-spinner]")).toHaveCSS("animation-name", "none")
  })
})
