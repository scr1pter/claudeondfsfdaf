import { Egress } from "@vectordevai/core/local-mode/egress"

/**
 * The Vector Cloud requests Vector makes itself: Vercel's and Supabase's APIs, Vector's connection service and a
 * release's own address. Each is labelled "vector-cloud", so Vector Local keeps them off until the user allows Vector
 * Cloud in Settings → Vector Local, and then lets them through. A plain fetch would be unlabelled, which Vector Local
 * blocks whatever the user allows.
 *
 * Two Vector Cloud paths do not come through here. The Vercel CLI that a publish runs (publish.ts) is a program of its
 * own, whose connections Vector Local does not see: publish.ts asks once before it starts. The window that checks a release in a browser
 * (cloud-browser-check.ts) has a session of its own, and Vector Local decides its requests as unlabelled.
 */
export function cloudFetch(input: string | URL | Request, init?: RequestInit) {
  return Egress.fetch("vector-cloud", input, init)
}
