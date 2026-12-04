import { requireTrustedJsonRequest } from "../_lib/abuse.js"
import { requireAccountUser } from "../_lib/account.js"
import { verifyCliTokenClaims } from "../_lib/cli-token.js"
import { ApiError, handleApiError, json, requireMethod, type ApiRequest, type ApiResponse } from "../_lib/http.js"
import { revokeCliToken, revokeCliTokensBefore } from "../_lib/revocation.js"

export default async function handler(request: ApiRequest, response: ApiResponse) {
  return handleCliRevoke(request, response)
}

/**
 * Signs CLI tokens out. With a CLI token, `vector logout` revokes that token and no other. With a website sign-in, the
 * account page's "Sign out all terminals and apps" stops every CLI token the account holds now.
 */
export async function handleCliRevoke(
  request: ApiRequest,
  response: ApiResponse,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
) {
  try {
    requireMethod(request, "POST")
    requireTrustedJsonRequest(request, 4_000)
    const token = /^Bearer (vct_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? "")?.[1]
    if (token) {
      const claims = verifyCliTokenClaims(token, now)
      // Tokens made before each carried its own ID can only be stopped all at once, from the account page.
      if (!claims.jti)
        throw new ApiError(
          409,
          "CLI_TOKEN_NOT_REVOCABLE",
          "This token can only be stopped with Sign out all terminals and apps on vectordev.ai/account.",
        )
      await revokeCliToken(claims.id, claims.jti, claims.expiresAt, fetcher, now)
      json(response, 200, { revoked: "token" })
      return
    }
    const user = await requireAccountUser(request, fetcher)
    await revokeCliTokensBefore(user.id, fetcher, now)
    json(response, 200, { revoked: "all" })
  } catch (error) {
    handleApiError(response, error)
  }
}
