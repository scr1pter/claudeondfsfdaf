// Onboarding board states (docs/vector/design/signature/canvas/Onboarding.dc.html): the first run.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. U14 holds step=welcome, a new
// session with the "Get set up" card over the composer. The dialogs belong to the units that build them, which add
// their values here. The board's header has a hairline under it and the Chat
// board's (view=new, the same screen) has none, so the stage is compared below it (`--region 383,45,1137,855`).

import { SIDEBAR_KEY, type BoardStates, type Mask, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"

// U30A: signing in, the dialogs and the finished setup.
const settled: StatePatch["actions"] = [
  { do: "wait", selector: '[data-vxs-part="new-dock"] [data-component="prompt-input"]' },
  { do: "wait", selector: '[data-vxs-part="setup"] [data-slot="actions"] button' },
]
/** The model has been read, so the card can name it. */
const model: NonNullable<StatePatch["actions"]>[number] = {
  do: "wait",
  selector: '[data-vxs-part="setup"] :text("Codium Auto, from")',
}
const card = (action: string): NonNullable<StatePatch["actions"]> => [
  ...settled,
  { do: "click", selector: `[data-action="setup-${action}"]` },
]
const signedIn = { [SAMPLE_KEY]: JSON.stringify({ live: [], account: { name: "You", plan: "Max" } }) }
/** The board draws a provider's name as a grey bar; the app writes the name. */
const name = (x: number, y: number, width: number, height = 20): Mask => ({
  x,
  y,
  width,
  height,
  note: "a provider's name, drawn on the board as a grey bar",
})

/**
 * One line of the trust question's last sentence. The app names the repository's menu on Home, the board the ⋯ menu of
 * its sidebar row. It is consent text, so it stays as it is until the owner decides; the rest of the question is compared.
 */
const later = (x: number, y: number, width: number): Mask => ({
  x,
  y,
  width,
  height: 16,
  note: "where a repository can be trusted later: consent text that waits for the owner's decision",
})

const states: BoardStates = {
  board: "Onboarding",
  viewport: { width: 1520, height: 900 },
  defaults: { step: "welcome" },
  base: {
    route: "new-session",
    scenario: "new-session",
    scenarioOptions: { first: true },
    // Signed out: no account and no counts beside the verbs.
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      [SAMPLE_KEY]: JSON.stringify({ live: [] }),
    },
    masks: [],
  },
  tweaks: {
    step: {
      welcome: {
        actions: [
          { do: "wait", selector: '[data-vxs-part="new-dock"] [data-component="prompt-input"]' },
          { do: "click", selector: '[data-vxs-part="new-hero"] h1' },
        ],
      },
      // U30B, the startup screens. They need the desktop's own start, so they are shot on a fixture that has it
      // (e2e/fixtures/signature-startup.tsx says what each word after the ? does). launch and error are the page's own
      // launch screen (features/launch), at a start where the desktop is not ready yet. The app draws launch once more
      // after a server switch; startup.spec.ts holds that one to this one, pixel for pixel.
      launch: {
        route: "/e2e/fixtures/signature-startup.html?hold=1",
        actions: [{ do: "wait", selector: '#vector-launch:is([data-state="veiled"], [data-state="slow"])' }],
        launching: true,
      },
      error: {
        route: "/e2e/fixtures/signature-startup.html?hold=1&fail=1",
        actions: [{ do: "wait", selector: '#vector-launch[data-state="failed"]' }],
        launching: true,
      },
      unreachable: {
        route: "/e2e/fixtures/signature-startup.html",
        scenarioOptions: { offline: true, other: "down" },
        actions: [{ do: "wait", selector: '[data-vxs-startup="unreachable"]' }],
      },
      crash: {
        route: "/e2e/fixtures/signature-startup.html?crash=1",
        actions: [{ do: "wait", selector: '[data-vxs-startup="crash"]' }],
      },
      // U30A: signing in, the dialogs and the finished setup.
      signin: {
        scenario: "onboarding",
        scenarioOptions: { desktop: { account: "pending" } },
        actions: [
          { do: "wait", selector: '[data-action="setup-cancel"]' },
          { do: "click", selector: '[data-vxs-part="new-hero"] h1' },
        ],
      },
      connect: {
        scenario: "onboarding",
        scenarioOptions: { providers: true },
        masks: [name(546, 403, 110), name(546, 454, 110), name(546, 505, 110)],
        actions: [...card("own-key"), { do: "click", selector: '[data-onboarding="connect"] h2' }],
      },
      "connect-key": {
        scenario: "onboarding",
        scenarioOptions: { providers: true },
        masks: [name(599, 371, 100), name(557, 409, 68), name(859, 409, 68), name(496, 457, 116)],
        actions: [
          ...card("own-key"),
          { do: "click", selector: '[data-onboarding="connect"] [aria-label^="Connect Provider V"]' },
          { do: "click", selector: '[data-onboarding="method"] [data-slot="choice"]' },
          { do: "click", selector: '[data-onboarding="key"] h2' },
        ],
      },
      "connect-oauth": {
        scenario: "onboarding",
        scenarioOptions: { providers: true },
        masks: [name(599, 379, 100), name(907, 417, 68)],
        actions: [
          ...card("own-key"),
          { do: "click", selector: '[data-onboarding="connect"] [aria-label^="Connect Provider V"]' },
          { do: "click", selector: '[data-onboarding="method"] [data-slot="choice"]:last-child' },
          { do: "wait", selector: '[data-onboarding="browser"] [data-code]' },
          { do: "click", selector: '[data-onboarding="browser"] h2' },
        ],
      },
      "connect-custom": {
        scenario: "onboarding",
        scenarioOptions: { providers: true },
        masks: [name(496, 241, 480, 26)],
        actions: [
          ...card("own-key"),
          { do: "click", selector: '[data-onboarding="connect"] [aria-label="Connect a custom provider"]' },
          { do: "click", selector: '[data-onboarding="custom"] h2' },
        ],
      },
      folder: {
        scenario: "onboarding",
        scenarioOptions: { codium: true },
        storage: signedIn,
        actions: [
          ...card("folder"),
          { do: "type", selector: '[data-onboarding="folder"] input', text: "~/code" },
          { do: "click", selector: '[data-onboarding="folder"] [aria-label="vector, branch main"]' },
          { do: "click", selector: '[data-onboarding="folder"] h2' },
        ],
      },
      clone: {
        scenario: "onboarding",
        scenarioOptions: { codium: true, desktop: { github: "in" } },
        storage: signedIn,
        actions: [
          ...card("clone"),
          { do: "click", selector: '[data-onboarding="clone"] [aria-label="you/vector"]' },
          { do: "click", selector: '[data-onboarding="clone"] h2' },
        ],
      },
      trust: {
        scenario: "onboarding",
        scenarioOptions: { codium: true, repository: "ask" },
        storage: signedIn,
        masks: [later(576, 466, 383), later(576, 482, 138)],
        actions: [model, { do: "click", selector: '[data-onboarding="trust"] h2' }],
      },
      ready: {
        scenario: "onboarding",
        scenarioOptions: { codium: true, repository: true },
        storage: signedIn,
        actions: [
          model,
          { do: "wait", selector: '[data-action="setup-try"]' },
          { do: "click", selector: '[data-vxs-part="new-hero"] h1' },
        ],
      },
    },
  },
}

export default states
