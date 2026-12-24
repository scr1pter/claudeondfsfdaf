// Zero data retention as the fake engine answers it, for the screens of the cloud computer (cloud-computer.spec.ts and
// codium.spec.ts). The engine must also say that it has it: `capabilities: { zeroDataRetention: true }`.
import type { Page } from "@playwright/test"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"

/** What the engine answers each time it is asked. Undefined: the read fails. */
export type Retention = () => Partial<ZdrStatus> | undefined | Promise<Partial<ZdrStatus>>

export const answerRetention = (page: Page, retention: Retention) =>
  page.route(/\/zdr(?:\?|$)/, async (route) => {
    const answer = await retention()
    if (!answer) return route.abort()
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        attested: [],
        forced: false,
        locked: false,
        held: [],
        problems: [],
        unreadable: [],
        legacy: [],
        models: [],
        review: { privacy: "standard", attested: [] },
        ...answer,
      },
    })
  })
