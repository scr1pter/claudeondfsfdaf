import { createClient, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js"

let client: Promise<SupabaseClient> | undefined
const RETURN_PATH_KEY = "vector-account-return-path"

export function vectorAccountClient() {
  if (client) return client
  client = fetch("/api/auth/config", { headers: { accept: "application/json" } })
    .then(readAccountConfiguration)
    .then((configuration) => {
      return createClient(configuration.url, configuration.publishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // The /account page owns the PKCE exchange. Enabling URL detection
          // here would race that explicit exchange and consume the one-use code.
          detectSessionInUrl: false,
          flowType: "pkce",
        },
      })
    })
    .catch((cause) => {
      client = undefined
      throw cause
    })
  return client
}

/** Shown whatever the auth service answers, so the form never tells anyone which emails have an account. */
export const PASSWORD_RESET_NOTICE =
  "If an account uses this email, a reset link is on its way. Open it in this browser to choose a new password."

/**
 * Asks Supabase to email a password reset link. The link lands on /account, which already finishes sign-in links;
 * it stays exactly /account because a query string may not match the project's allowed redirect URLs. The answer is
 * not shown: an unknown email, or a per-address rate limit, would otherwise tell a stranger the address has an account.
 *
 * Only a request that never reached the service (no connection, or its gateway's 502 or 503) is an error, since that
 * says nothing about the address. A 500 or a 504 stays behind the notice: the service sends mail only for an account it
 * has, so its mail failing or timing out would.
 */
export async function requestPasswordReset(
  auth: { resetPasswordForEmail(email: string, options: { redirectTo: string }): Promise<{ error: unknown }> },
  email: string,
  origin: string,
) {
  const answer = await auth.resetPasswordForEmail(email, { redirectTo: `${origin}/account` })
  if (isAuthRetryableFetchError(answer.error) && answer.error.status !== 504)
    throw new Error("Vector could not ask for a reset link. Check your connection and try again.")
  return PASSWORD_RESET_NOTICE
}

/** Shown when an email link no longer works: a password reset, or the link that confirms a new account. */
export const LINK_EXPIRED = "That email link has expired or was already used."

/**
 * Whether /account was opened by an email link that no longer works. The auth service then sends the browser here with
 * `error_code=otp_expired`, in the query, the hash or both, and no code. Only that code is read: the address's own
 * description is never shown, since anyone can write one.
 */
export function accountLinkExpired(address: { search: string; hash: string }) {
  return [address.search, address.hash.replace(/^#/, "")].some(
    (part) => new URLSearchParams(part).get("error_code") === "otp_expired",
  )
}

/**
 * Finishes the sign-in link /account was opened with. True when the link came from a password reset: PKCE marks it
 * PASSWORD_RECOVERY (from the verifier the reset request stored in this browser), an implicit link `recovery`.
 */
export async function exchangeAccountCode(
  auth: { exchangeCodeForSession(code: string): Promise<{ data: object; error: Error | null }> },
  code: string,
) {
  const exchange = await auth.exchangeCodeForSession(code)
  if (exchange.error) throw exchange.error
  const redirectType = "redirectType" in exchange.data ? exchange.data.redirectType : undefined
  return redirectType === "PASSWORD_RECOVERY" || redirectType === "recovery"
}

/** Sets the signed-in account's new password, which /account asks for after a reset link signs in. */
export async function setAccountPassword(
  auth: { updateUser(attributes: { password: string }): Promise<{ error: Error | null }> },
  password: string,
) {
  if (password.length < 8) throw new Error("Use at least 8 characters.")
  const result = await auth.updateUser({ password })
  if (result.error) throw result.error
}

/**
 * Stops every CLI token the account holds now: terminals, the desktop app, and a token saved as a VECTOR_CLI_TOKEN
 * secret. Each has to sign in again. Tokens made afterwards, such as the one this page mints next, keep working.
 */
export async function signOutAllTerminals(request: typeof fetch, accessToken: string) {
  const response = await request("/api/account/cli-revoke", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: "{}",
  })
  await readAccountApiResponse(response, "Vector could not sign out your terminals and apps. Try again.")
}

export async function readAccountConfiguration(response: Response) {
  const configuration = await jsonPayload(response)
  if (
    !response.ok ||
    !configuration ||
    typeof configuration !== "object" ||
    !("available" in configuration) ||
    configuration.available !== true ||
    !("url" in configuration) ||
    typeof configuration.url !== "string" ||
    !configuration.url.trim() ||
    !("publishableKey" in configuration) ||
    typeof configuration.publishableKey !== "string" ||
    !configuration.publishableKey.trim()
  ) {
    throw new Error("Vector accounts are temporarily unavailable.")
  }
  return { url: configuration.url.trim().replace(/\/+$/, ""), publishableKey: configuration.publishableKey.trim() }
}

export async function readAccountApiResponse(response: Response, fallback: string) {
  const payload = await jsonPayload(response)
  if (!isRecord(payload)) throw new Error(fallback)
  if (!response.ok) {
    const detail = "error" in payload ? payload.error : undefined
    const message = detail && typeof detail === "object" && "message" in detail ? detail.message : undefined
    throw new Error(typeof message === "string" && message.trim() ? message : fallback)
  }
  return payload
}

export function safeReturnPath(value: string | null | undefined, fallback = "/account") {
  if (!value?.startsWith("/")) return fallback
  try {
    const base = new URL("https://vectordev.ai")
    const destination = new URL(value, base)
    if (destination.origin !== base.origin) return fallback
    return `${destination.pathname}${destination.search}${destination.hash}`
  } catch {
    return fallback
  }
}

export function rememberAccountReturnPath(value: string | null | undefined) {
  try {
    sessionStorage.setItem(RETURN_PATH_KEY, safeReturnPath(value))
  } catch {
    // Authentication should still work when browser privacy settings disable storage.
  }
}

export function takeAccountReturnPath() {
  try {
    const value = safeReturnPath(sessionStorage.getItem(RETURN_PATH_KEY))
    sessionStorage.removeItem(RETURN_PATH_KEY)
    return value
  } catch {
    return "/account"
  }
}

async function jsonPayload(response: Response) {
  if (!response.headers.get("content-type")?.toLowerCase().includes("json")) return undefined
  const payload: unknown = await response.json().catch(() => undefined)
  return payload
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}
