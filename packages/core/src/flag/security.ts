import { legacyPrefix } from "./legacy"

const securitySuffixes = [
  "SERVER_PASSWORD",
  "SERVER_USERNAME",
  "SERVER_GUEST_PASSWORD",
  "SERVER_GUEST_USERNAME",
  "PERMISSION",
  "PURE",
  "DISABLE_PROJECT_CONFIG",
  "SHELL_SANDBOX",
  "CONFIG_CONTENT",
] as const

export class SecurityConfigurationError extends Error {
  override readonly name = "SecurityConfigurationError"
}

/**
 * Refuse to discard a security setting the earlier product's variable still carries.
 * Only that product's exact prefix counts; other tools' *_SERVER_PASSWORD and similar
 * variables are theirs, not Vector settings. An empty earlier variable meant unset.
 */
export function assertSecurityEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const messages = securitySuffixes.flatMap((suffix) => {
    const key = `${legacyPrefix}${suffix}`
    if (!legacyPrefix || !env[key] || env[`VECTOR_${suffix}`]) return []
    if (suffix.startsWith("SERVER_GUEST_"))
      return [`Found ${key}; Vector takes no guests and reads neither it nor VECTOR_${suffix}. Remove the variable.`]
    return [`Found ${key}; Vector only reads VECTOR_${suffix}. Rename the variable or explicitly set VECTOR_${suffix}.`]
  })
  if (messages.length) throw new SecurityConfigurationError(messages.join("\n"))
}

/**
 * Vector takes no guests, so a server given only a guest's password would have none at all. It refuses to listen
 * instead, whatever else it was told, and says which variable to remove.
 */
export function assertOwnerPassword(password: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  if (password || !env.VECTOR_SERVER_GUEST_PASSWORD) return
  throw new SecurityConfigurationError(
    "Refusing to listen: VECTOR_SERVER_GUEST_PASSWORD is set, but Vector takes no guests and VECTOR_SERVER_PASSWORD is not set. Set VECTOR_SERVER_PASSWORD, or remove VECTOR_SERVER_GUEST_PASSWORD.",
  )
}

let named = false

/** Beside the owner's password a guest's opens nothing. The first server of a process says so. */
export function nameIgnoredGuestPassword(env: NodeJS.ProcessEnv = process.env) {
  if (named || !env.VECTOR_SERVER_GUEST_PASSWORD) return
  named = true
  process.stderr.write("VECTOR_SERVER_GUEST_PASSWORD is ignored: Vector takes no guests.\n")
}
