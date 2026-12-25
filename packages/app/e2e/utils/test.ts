// The `test` for every spec that opens the app. It adds one thing to Playwright's own: which of the app's two designs a
// page opens in, so the same suite runs against both.
//
//   VECTOR_E2E_DESIGN=new bunx playwright test e2e/regression/race.spec.ts   every page opens in the new design
//   VECTOR_E2E_DESIGN=old bunx playwright test e2e/regression/race.spec.ts   every page opens in the old one
//
// Without the variable a page opens in the design the app ships with. A spec that is about one design only pins it
// for the file or a describe block: `test.use({ design: "old" })`. A spec that writes `shell.signatureChoice` into its
// saved settings itself, as e2e/signature does with signature/flag.ts, keeps what it wrote.

import { test as base, type BrowserContext } from "@playwright/test"
import { ONBOARDING_KEY, SETTINGS_KEY, SIGNATURE_MIRROR_KEY } from "../signature/flag"

export * from "@playwright/test"

export type Design = "new" | "old"

type DesignOptions = {
  /** The design pages open in. Undefined leaves the app's own default. */
  design: Design | undefined
}

export const test = base.extend<DesignOptions>({
  design: [designFromEnvironment(), { option: true }],
  context: async ({ context, design }, use) => {
    await openIn(context, design)
    await use(context)
  },
})

/**
 * Makes the app read `design` as its default; undefined leaves the app's own, and keeps only the quick tour away. Only a
 * context a spec opens itself with `browser.newContext()` needs this; the ones Playwright opens have it already.
 *
 * It answers the read instead of writing an entry first, because most specs save their own `settings.v3` before the
 * page loads and that would replace whatever was written here.
 */
export async function openIn(context: BrowserContext, design: Design | undefined) {
  await context.addInitScript(
    ({ settingsKey, mirrorKey, onboardingKey, on }) => {
      const read = Storage.prototype.getItem
      const settings = (storage: Storage) => {
        try {
          const saved = JSON.parse(read.call(storage, settingsKey) ?? "{}")
          if (on === undefined || typeof saved.shell?.signatureChoice === "boolean") return saved
          return { ...saved, shell: { ...saved.shell, signatureChoice: on } }
        } catch {
          return undefined
        }
      }
      Storage.prototype.getItem = function (key) {
        const value = read.call(this, key)
        if (key === settingsKey && on !== undefined) return JSON.stringify(settings(this)) ?? value
        // The app removes the mirror in the old design, so a missing one follows the settings, not `on`.
        if (key === mirrorKey && on !== undefined) return value ?? (settings(this)?.shell.signatureChoice ? "1" : "0")
        // The new design's quick tour opens over the first finished reply. A spec about it says so in its own flags.
        if (key === onboardingKey && settings(this)?.shell?.signatureChoice !== false) {
          try {
            return JSON.stringify({ "tour-signature": true, ...JSON.parse(value ?? "{}") })
          } catch {
            return value
          }
        }
        return value
      }
    },
    {
      settingsKey: SETTINGS_KEY,
      mirrorKey: SIGNATURE_MIRROR_KEY,
      onboardingKey: ONBOARDING_KEY,
      on: design && design === "new",
    },
  )
}

function designFromEnvironment(): Design | undefined {
  const value = process.env.VECTOR_E2E_DESIGN
  if (!value) return undefined
  if (value === "new" || value === "old") return value
  throw new Error(`VECTOR_E2E_DESIGN is "${value}". Use "new", "old", or leave it out.`)
}
