import { createDecipheriv } from "node:crypto"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { getStore, removeStoreFile } from "./store"
import { VECTOR_USER_AGENT } from "./user-agent"

// The Vercel and Supabase accounts an earlier version of Vector connected. Nothing here connects one or uses it: they
// are listed under Connected tools until the person disconnects them.

export type CloudProviderId = "vercel" | "supabase"

type StoredConnection = {
  provider: CloudProviderId
  accessToken: string
  refreshToken?: string
  account?: string
  teamId?: string
  configurationId?: string
}

const STORE = "cloud-provider-connections"
const STORE_KEY = "records"

function readConnections(): StoredConnection[] {
  const raw = getStore(STORE).get(STORE_KEY)
  if (!Array.isArray(raw)) return []
  return raw.filter((value): value is StoredConnection => {
    if (!value || typeof value !== "object") return false
    const provider = Reflect.get(value, "provider")
    return (provider === "vercel" || provider === "supabase") && typeof Reflect.get(value, "accessToken") === "string"
  })
}

/** The saved accounts, without what Vector signs in with. Throws when they cannot be read. */
export function savedCloudConnections() {
  return readConnections().map((item) => ({ provider: item.provider, account: item.account }))
}

/**
 * Removes Vector's credential and, for an account that was signed in to, its access on the provider too: Supabase's
 * grant through Vector's connection service, and Vercel's integration installation, which its token belongs to. An
 * access token the person pasted is theirs, so only Vector's copy goes. The credential goes also when the provider does
 * not confirm. Accounts that cannot be read cannot be told apart either, so then the file goes with every account in it.
 */
export async function disconnectCloudProvider(provider: CloudProviderId, request = cloudFetch) {
  if (!readable()) {
    removeStoreFile(STORE)
    return { revoked: false }
  }
  const connection = readConnections().find((item) => item.provider === provider)
  // A credential this computer cannot decrypt cannot end the access, and must not keep the account here for ever.
  const revoked = connection ? await revoke(connection, request).catch(() => false) : false
  getStore(STORE).set(
    STORE_KEY,
    readConnections().filter((item) => item.provider !== provider),
  )
  return connection ? { revoked } : { revoked, missing: true }
}

function readable() {
  try {
    readConnections()
    return true
  } catch {
    return false
  }
}

/** Whether the provider confirmed that Vector's access is gone. */
async function revoke(connection: StoredConnection, request: typeof cloudFetch) {
  if (connection.provider === "supabase") {
    if (!connection.refreshToken) return false
    const response = await request("https://vectordev.ai/api/cloud/oauth/revoke", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ provider: "supabase", refreshToken: decrypt(connection.refreshToken) }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    })
    const body: unknown = await response.json()
    return response.ok && !!body && Reflect.get(Object(body), "ok") !== false
  }
  if (!connection.configurationId) return false
  // https://vercel.com/docs/rest-api/reference/endpoints/integrations/delete-an-integration-configuration
  const url = new URL(
    `https://api.vercel.com/v1/integrations/configuration/${encodeURIComponent(connection.configurationId)}`,
  )
  if (connection.teamId) url.searchParams.set("teamId", connection.teamId)
  const response = await request(url, {
    method: "DELETE",
    headers: { authorization: `Bearer ${decrypt(connection.accessToken)}`, "user-agent": VECTOR_USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  })
  // Already removed on Vercel, or the token no longer works: Vector has no access left either way.
  if (response.ok || response.status === 404) return true
  if (response.status !== 401 && response.status !== 403) return false
  const body: unknown = await response.json()
  return Reflect.get(Object(Reflect.get(Object(body), "error")), "invalidToken") === true
}

/** Labelled, so that Vector Local decides these requests by its "vector-cloud" source. */
function cloudFetch(input: string | URL, init: RequestInit) {
  return Egress.fetch("vector-cloud", input, init)
}

function decrypt(value: string) {
  const [version, iv, tag, encrypted] = value.split(".")
  if (version !== "v1" || !iv || !tag || !encrypted) throw new Error("The saved credential is invalid.")
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.VECTOR_CREDENTIAL_KEY ?? "", "base64"),
    Buffer.from(iv, "base64url"),
  )
  decipher.setAuthTag(Buffer.from(tag, "base64url"))
  return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64url")), decipher.final()]).toString("utf8")
}
