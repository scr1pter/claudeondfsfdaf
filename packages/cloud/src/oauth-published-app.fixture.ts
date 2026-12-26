import {
  constants,
  createHash,
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto"

// How the published desktop apps start a Vercel or Supabase sign-in and read what comes back from this package's
// callback page. The app no longer does; the server answers those versions as long as people use them.
type CloudProviderId = "vercel" | "supabase"

export function createCloudOAuthRelay() {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 })
  return {
    state: `${randomBytes(32).toString("base64url")}.v1.${Buffer.from(JSON.stringify(keys.publicKey.export({ format: "jwk" }))).toString("base64url")}`,
    privateKey: keys.privateKey,
  }
}

function matchesCloudOAuthState(expected: string, returned: string) {
  return timingSafeEqual(createHash("sha256").update(expected).digest(), createHash("sha256").update(returned).digest())
}

export function readCloudOAuthCallback(
  provider: CloudProviderId,
  url: URL,
  flow: { state: string; privateKey?: KeyObject },
) {
  if (!matchesCloudOAuthState(flow.state, url.searchParams.get("state") ?? "")) {
    throw new Error("The OAuth security state did not match. Start the connection again.")
  }
  const error = url.searchParams.get("error")
  if (error) throw new Error(error)
  if (provider === "supabase") {
    const code = url.searchParams.get("code")
    if (!code) throw new Error("Supabase did not return an authorization code.")
    return code
  }
  // Custom URL handlers are not exclusive. Only this pending desktop flow can
  // decrypt the Vercel code; there is no plaintext fallback.
  // RSA wraps only the AES key so provider credentials may exceed OAEP limits.
  const encrypted = url.searchParams.get("encrypted") ?? ""
  const parts = encrypted.split(".")
  if (
    encrypted.length > 24_000 ||
    parts.length !== 4 ||
    parts[0] !== "v1" ||
    !flow.privateKey ||
    parts.slice(1).some((part) => !/^[A-Za-z0-9_-]+$/.test(part))
  ) {
    throw new Error(`${provider} did not return a secure authorization result. Update Vector and start again.`)
  }
  const iv = Buffer.from(parts[2], "base64url")
  const ciphertext = Buffer.from(parts[3], "base64url")
  if (iv.length !== 12 || ciphertext.length < 17 || ciphertext.length > 16_400) {
    throw new Error("The secure authorization envelope is invalid.")
  }
  const key = privateDecrypt(
    { key: flow.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    Buffer.from(parts[1], "base64url"),
  )
  const decipher = createDecipheriv("aes-256-gcm", key, iv)
  decipher.setAAD(Buffer.from(`${provider}\n${flow.state}`))
  decipher.setAuthTag(ciphertext.subarray(-16))
  return Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]).toString("utf8")
}
