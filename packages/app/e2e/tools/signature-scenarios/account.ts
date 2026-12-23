// Settings-Account (U38B): a stand-in for the desktop's account bridge and report tracker, which a web build does not
// have. It runs on top of the Settings scenario, is made up whole in the page, and reaches no host: billing requests,
// sign-in steps and links are only written down, on `window.accountBridge`, for the spec to read.
//
// The app builds its platform object itself, so the stand-in is offered on the prototype, to that object alone.

import { PLANS } from "@vectordevai/schema/codium-plan"
import type { Scenario } from "./base"
import settingsScenario from "./settings"

export type AccountOptions = {
  /** Which account: signed in (default), signed out, or a sign-in waiting in the browser. */
  who?: "signed-in" | "signed-out" | "pending"
  /** The account's email. The boards name none. */
  email?: string
  /** The Codium status. */
  codium?: "plan" | "none" | "ending" | "soon" | "downgrade" | "update-card" | "confirm-payment" | "founding"
  /** How a billing request ends: on the website (default), failed, or with the window still open. */
  billing?: "website" | "failed" | "open"
  /** Signing out cannot be finished: the desktop answers with the account still signed in. */
  stuck?: boolean
  /** Also the bug reports this computer sent. */
  reports?: boolean
  /** Fields over the Codium status, and over its plan: a page's own case (Usage's "Today", its history). */
  codiumStatus?: Record<string, unknown>
  codiumPlan?: Record<string, unknown>
  /** A plain browser: no desktop bridge for the account. */
  browser?: boolean
}

type Options = Parameters<typeof settingsScenario>[0] & AccountOptions

const renewsAt = Date.UTC(2026, 11, 1, 12)

function codiumStatus(kind: NonNullable<AccountOptions["codium"]>) {
  const base = { signedIn: true, enabled: true, access: true, purchased: { bought: false }, empty: false, low: false }
  const plan = { id: "vector-100", name: "Max", left: 0.64, renewsAt, cancelAtPeriodEnd: false, state: "active" }
  if (kind === "soon") return { ...base, enabled: false, access: false }
  if (kind === "none") return { ...base, access: false }
  if (kind === "ending") return { ...base, plan: { ...plan, cancelAtPeriodEnd: true } }
  if (kind === "downgrade")
    return { ...base, plan: { ...plan, scheduled: { id: "vector-50", name: "Pro", at: renewsAt } } }
  if (kind === "update-card" || kind === "confirm-payment")
    return { ...base, access: false, plan: { ...plan, state: "paused", action: kind } }
  if (kind === "founding") return { ...base, plan, founding: { number: 214 } }
  return { ...base, plan }
}

const reports = [
  {
    hash: "a1",
    title: "Tasks pane jumps when a card finishes",
    sentAt: Date.UTC(2026, 10, 9, 12),
    status: "fixed",
    fixedIn: "1.99.113",
    commit: "c41e2a9d5b7f",
  },
  {
    hash: "b2",
    title: "Composer loses focus after a browser step",
    sentAt: Date.UTC(2026, 10, 10, 12),
    status: "fixing",
  },
]

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario(options)
  const kind = options.codium ?? "plan"
  const who = options.who ?? "signed-in"
  const status = { ...codiumStatus(kind), ...options.codiumStatus }
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      // The organizations this account belongs to: none, unless a spec routes some.
      await page.route(/\/experimental\/console\/orgs(?:\?|$)/, (route) =>
        route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*" },
          contentType: "application/json",
          body: JSON.stringify({ enabled: true, orgs: [] }),
        }),
      )
      await page.addInitScript(
        (input) => {
          const signedIn = {
            authenticated: true,
            pending: false,
            name: "You",
            ...(input.email ? { email: input.email } : {}),
          }
          const signedOut = { authenticated: false, pending: false }
          const listeners = new Set<(status: unknown) => void>()
          const state = {
            account: (input.who === "signed-in"
              ? signedIn
              : { ...signedOut, pending: input.who === "pending" }) as Record<string, unknown>,
            calls: [] as unknown[],
            /** Set by a spec: the plan can no longer be read. */
            offline: false,
            /** The fresh sign-in in the browser came back with its confirmation. */
            confirm: () => change({ ...state.account, deletion: "confirmed" }),
          }
          const change = (next: Record<string, unknown>) => {
            state.account = next
            listeners.forEach((listener) => listener(next))
            return next
          }
          const call = (name: string, ...args: unknown[]) => state.calls.push([name, ...args])
          const step = (name: string, next: () => Record<string, unknown>) => async () => {
            call(name)
            return change(next())
          }
          const vectorAccount = {
            status: async () => state.account,
            start: step("start", () => ({ ...signedOut, pending: true })),
            cancel: step("cancel", () => signedOut),
            logout: step("logout", () => (input.stuck ? { ...state.account, error: "Could not finish." } : signedOut)),
            codium: async () =>
              state.offline && call("codium")
                ? { ...input.status, plan: undefined, error: "Offline" }
                : state.account.authenticated
                  ? input.status
                  : { ...input.status, signedIn: false, plan: undefined },
            offers: async () => input.offers,
            billing: async (request: unknown) => {
              call("billing", request)
              if (input.billing === "open") return new Promise(() => {})
              if (input.billing === "failed") return { outcome: "failed", message: "The card was declined." }
              return { outcome: "website" }
            },
            confirmDeletion: step("confirmDeletion", () => ({ ...state.account, deletion: "confirming" })),
            cancelDeletion: step("cancelDeletion", () => ({ ...state.account, deletion: undefined })),
            deleteAccount: async (email: string) => {
              call("deleteAccount", email)
              change(signedOut)
              return { deleted: true }
            },
            onChange: (listener: (status: unknown) => void) => {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
          }
          const reports = {
            list: async () => input.reports,
            status: async () => ({ reports: input.reports, checked: "ok" }),
          }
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
          if (!input.browser) offer("vectorAccount", vectorAccount)
          offer("reports", reports)
          Object.assign(window, { accountBridge: state })
        },
        {
          who,
          browser: options.browser,
          stuck: options.stuck,
          email: options.email,
          billing: options.billing ?? "website",
          status:
            "plan" in status ? { ...status, plan: { ...(status.plan as object), ...options.codiumPlan } } : status,
          offers: {
            enabled: kind !== "soon",
            plans: PLANS.map((plan) => ({
              id: plan.id,
              name: plan.name,
              price: plan.price,
              available: kind !== "soon",
            })),
          },
          reports: options.reports ? reports : [],
        },
      )
    },
  }
}
