import { describe, expect, test } from "bun:test"
import { createCloudProviderActivity } from "./cloud-provider-activity"

describe("Connections activity", () => {
  test("a second provider's sign-in leaves the first one waiting and cancellable", () => {
    const activity = createCloudProviderActivity()
    expect(activity.start("vercel", "signing-in")).toBe(true)
    expect(activity.start("supabase", "signing-in")).toBe(true)
    activity.finish("supabase")
    expect(activity.signingIn("vercel")).toBe(true)
    expect(activity.cancel("vercel")).toBe(true)
    expect(activity.of("vercel")).toBe("cancelling")
    // Still waiting until the desktop answers, so the card keeps saying so.
    expect(activity.signingIn("vercel")).toBe(true)
    expect(activity.of("supabase")).toBeUndefined()
    activity.finish("vercel")
    expect(activity.signingIn("vercel")).toBe(false)
  })

  test("another provider's sign-in does not stop a token being saved", () => {
    const activity = createCloudProviderActivity()
    activity.start("vercel", "signing-in")
    expect(activity.start("supabase", "working")).toBe(true)
    expect(activity.of("supabase")).toBe("working")
    expect(activity.signingIn("supabase")).toBe(false)
  })

  test("a provider already busy refuses a second start, and only a waiting sign-in cancels", () => {
    const activity = createCloudProviderActivity()
    expect(activity.cancel("vercel")).toBe(false)
    activity.start("vercel", "working")
    expect(activity.start("vercel", "signing-in")).toBe(false)
    expect(activity.cancel("vercel")).toBe(false)
    expect(activity.of("vercel")).toBe("working")
    activity.finish("vercel")
    expect(activity.start("vercel", "signing-in")).toBe(true)
    expect(activity.cancel("vercel")).toBe(true)
    expect(activity.cancel("vercel")).toBe(false)
  })
})
