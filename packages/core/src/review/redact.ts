// Removes secrets from everything Vector posts: values of secret-looking environment variables, and well-known token
// shapes that may not be in the environment at all. Pure and browser-safe.

export const REDACTED = "[redacted]"

const SECRET_NAME = /_(?:TOKEN|KEY|SECRET|PASSWORD)$/i
const MIN_LENGTH = 12

const TOKEN_SHAPES = [
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
]

// Values of `*_TOKEN`, `*_KEY`, `*_SECRET` and `*_PASSWORD` variables of 12 characters or more, longest first so a
// secret that contains another is replaced whole. Shorter values would match ordinary words.
export function collectSecretValues(env: Record<string, string | undefined>): string[] {
  const values = new Set<string>()
  for (const [name, value] of Object.entries(env)) {
    if (!value || !SECRET_NAME.test(name)) continue
    const trimmed = value.trim()
    if (trimmed.length >= MIN_LENGTH) values.add(trimmed)
    // A multi-line value, such as a private key, can leak one line at a time.
    for (const line of trimmed.split(/\r?\n/)) {
      const part = line.trim()
      if (part.length >= MIN_LENGTH && !part.startsWith("-----")) values.add(part)
    }
  }
  return [...values].sort((a, b) => b.length - a.length)
}

// `hide` gives what a value is replaced with, and is called once for each value the text holds.
export function redactSecrets(text: string, values: string[], hide = (_value: string) => REDACTED): string {
  let out = text
  for (const value of values)
    if (value.length >= MIN_LENGTH && out.includes(value)) out = out.split(value).join(hide(value))
  for (const shape of TOKEN_SHAPES) out = out.replace(shape, hide)
  return out
}

// What a page's console, its addresses and a server's output can carry: a whole cookie or credentials header, a
// password with spaces in it, the names sign-ins go by, and the user in any scheme's address (https, wss, ftp).
const HEADER = /((?:set-)?cookie2?|(?:proxy-)?authorization)([\\"']*\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\n]+)/gi
const PASSWORD = /(pass(?:word|wd|phrase|code)|\bpwd)([\\"']*\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\n,;}&]+)/gi
const SIGN_IN =
  /((?:sess(?:ion)?[-_]?id|\bsid|\bjwt|csrf[\w-]*|xsrf[\w-]*|credentials?|x-amz-[\w-]+|\botp)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}&]+)/gi
const QUERY =
  /([?&#;](?:[\w.-]*(?:token|secret|password|passwd|signature|session|credential)[\w.-]*|auth|code|key|jwt|pass|pwd|sid|sig|state|ticket)=)[^&#\s"'<>]+/gi
// "password hunter2": no separator, and a word that is not plain prose.
const SPOKEN = /\b(pass(?:word|wd|phrase|code)|pwd|token|jwt)(\s+(?:is\s+)?)(?=[^\s\d]{0,200}\d)[^\s"',;]{4,}/gi

/** Log text a person reads and sends on, without its cookies, credentials headers, passwords and sign-in codes. */
export function redactSignIns(text: string) {
  return text
    .replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#"'<>@]+@/gi, "$1[REDACTED]@")
    .replace(HEADER, "$1$2[REDACTED]")
    .replace(PASSWORD, "$1$2[REDACTED]")
    .replace(SIGN_IN, "$1[REDACTED]")
    .replace(QUERY, "$1[REDACTED]")
    .replace(SPOKEN, "$1$2[REDACTED]")
    .replace(/\bAIza[A-Za-z0-9_-]{30,}/g, "[REDACTED]")
}
