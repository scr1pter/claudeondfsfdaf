import { Egress } from "@vectordevai/core/local-mode/egress"

/**
 * Every Vector Cloud request from this computer: Vercel's and Supabase's APIs, Vector's connection service and a
 * release's own address. Each is labelled "vector-cloud", so Vector Local keeps them off until the user allows Vector
 * Cloud in Settings → Vector Local, and then lets them through. A plain fetch would be unlabelled, which Vector Local
 * blocks whatever the user allows.
 */
export function cloudFetch(input: string | URL | Request, init?: RequestInit) {
  return Egress.fetch("vector-cloud", input, init)
}
