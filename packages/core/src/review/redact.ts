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

/** The most of one log text that is shown. */
export const LOG_TEXT_MAX = 2_000
// Text past what is shown is read too, so that a secret at the end is masked whole; what is left at the end of a cut
// text may be half a secret, and is dropped.
const LOG_TEXT_READ = LOG_TEXT_MAX * 2
const LOG_TEXT_DROPPED = LOG_TEXT_MAX / 2
const MASK = "[REDACTED]"

const LOG_SHAPES = [
  ...TOKEN_SHAPES,
  /\b[sprw]k_(?:live|test)_[A-Za-z0-9]{8,}/g,
  /\bwhsec_[A-Za-z0-9]{16,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\b(?:nfp|sbp|npm)_[A-Za-z0-9]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*){0,2}/g,
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[^]*?(?:-----END|$)/g,
]
// A user and password in any scheme's address (https, wss, postgres). The password may hold an "@" itself.
const ADDRESS_USER = /\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#"'<>]+@/gi
const SCHEME = /\b(Bearer|Basic|Digest)(\s+)(?!realm\b)[A-Za-z0-9+/=_\-.:~]{4,}/gi
// "password hunter2": no separator, and a word that is not plain prose.
const SPOKEN = /\b(pass(?:word|wd|phrase|code)|pwd|token|jwt|secret)(\s+(?:is\s+)?)(?=[^\s\d]{0,200}\d)[^\s"',;]{4,}/gi
const SPOKEN_CODE = /\b((?:otp|pin)\s+(?:is\s+)?|code\s+is\s+|code\s+(?=\d{6}))\d{4,10}\b/gi
// One cookie of a list, known by what stands after it.
const COOKIE_PAIR =
  /(?<![\w.-])([\w.-]+=)[^\s;,"'=]+={0,2}(?=;\s*(?:path|domain|expires|max-age|secure|httponly|samesite)\b)/gi

// A name and its separator, at the start of the name alone, so a long run of letters is read once.
const NAMED = /(?<![\w.-])([\w.-]+)([\\"'`\]]*[ \t]*(?:=>|[:=]{1,3})\s*)/g
const COOKIE = /(?:cookies?2?|authorization)$/
const PASSWORD = /pass(?:word|wd|phrase|code)$|(?:^|[-_.])pass$|pwd$/
const SECRET =
  /(?:token|secret|bearer|credentials?|signature|jwt|csrf|xsrf|api[-_.]?key|(?:access|private|secret|signing|encryption|service)[-_.]?key(?:[-_.]?id)?)$|(?:^|[-_.])(?:session|session[-_]?id|sess|sess[-_]?id|sid|otp|auth|sig)$|^x-amz-/
const SPACED_KEY = /\b(?:api|access|private|secret|signing|encryption)[ \t]+$/i
/** In an address's query these short names carry sign-ins too. */
const IN_QUERY =
  /token|secret|passw|signature|session|credential|^(?:auth|code|key|jwt|pass|pwd|sid|sig|state|ticket|nonce)$/
const ABSENT = /\b(?:no|missing|without)[ \t]+$/i

// Values, read where a name's separator ends. An earlier mask may stand at the start of one with the rest behind it.
const QUOTED = /"(?:[^"\\\n]|\\.)*"(?:[^\s,;}\])&"'][^"\n]*"?)?|'(?:[^'\\\n]|\\.)*'(?:[^\s,;}\])&"'][^'\n]*'?)?|`[^`]*`/y
const ESCAPED = /(\\+["'])[^\n]*?\1/y
const LIST = /\[(?!REDACTED)[^\]]*\]?|\[REDACTED\]\s*["'][^\]]*\]?/y
const LINE = /[^\n]+/y
const PHRASE = /(?:[^\n,;}&]|[,;}](?=[^\s"'}]))+/y
const WORD = /[^\s,;}&"'<>]+/y

/**
 * Log text a person reads and sends on (a page's console and addresses, a server's output) without its cookies,
 * credentials headers, passwords, tokens and sign-in codes, and cut to what is shown. Where it cannot tell a secret
 * from ordinary text it masks. The text is cut before it is read, so a page cannot make this slow.
 */
export function redactLogText(text: string) {
  const cut = text.length > LOG_TEXT_READ
  const read = maskNamed(
    LOG_SHAPES.reduce((out, shape) => out.replace(shape, MASK), (cut ? text.slice(0, LOG_TEXT_READ) : text))
      .replace(ADDRESS_USER, `$1${MASK}@`)
      .replace(SCHEME, `$1$2${MASK}`),
  )
    .replace(COOKIE_PAIR, `$1${MASK}`)
    .replace(SPOKEN, `$1$2${MASK}`)
    .replace(SPOKEN_CODE, `$1${MASK}`)
  const kept = cut ? read.slice(0, -LOG_TEXT_DROPPED) : read
  return cut || kept.length > LOG_TEXT_MAX ? `${kept.slice(0, LOG_TEXT_MAX - 1)}…` : kept
}

function maskNamed(text: string) {
  const out: string[] = []
  const at = { copied: 0 }
  NAMED.lastIndex = 0
  for (let match = NAMED.exec(text); match; match = NAMED.exec(text)) {
    const from = NAMED.lastIndex
    const value = secretValue(text, match, from)
    if (!value) continue
    out.push(text.slice(at.copied, from), value.masked)
    at.copied = NAMED.lastIndex = from + value.length
  }
  return out.join("") + text.slice(at.copied)
}

/** How long the secret is that a name is given, or undefined when it is given none. */
function secretValue(text: string, match: RegExpExecArray, from: number) {
  const name = match[1]!.slice(-64).toLowerCase().replace(/[-_.]?(?:\d+|value|hash)$/, "")
  const before = text.slice(Math.max(0, match.index - 14), match.index)
  const query = /[?&#;]$/.test(before)
  const cookie = COOKIE.test(name)
  const password = PASSWORD.test(name)
  const secret =
    (SECRET.test(name) && !/^use[A-Z]/.test(match[1]!)) ||
    (query && IN_QUERY.test(name)) ||
    (name === "key" && SPACED_KEY.test(before))
  const read = (value: RegExp) => {
    value.lastIndex = from
    return value.exec(text)?.[0]
  }
  if (!cookie && !password && !secret)
    return /(?:^|[-_.])code$/.test(name) && /^["']?\d{6,10}\b/.test(text.slice(from, from + 12))
      ? { length: read(QUOTED)?.length ?? read(WORD)!.length, masked: MASK }
      : undefined
  const found =
    read(QUOTED) ?? read(ESCAPED) ?? read(LIST) ?? read(cookie ? LINE : password && !query ? PHRASE : WORD)
  if (!found || /^(?:undefined|null|true|false)$/.test(found)) return undefined
  if (/^credentials?$/.test(name) && /^["']?(?:include|omit|same-origin)\b/.test(found)) return undefined
  // "No cookie: request to /api failed" tells of one that is not there.
  if (cookie && ABSENT.test(before) && !/=|[^\s]{24}/.test(found)) return undefined
  // A quoted value stays quoted, so masked JSON is still JSON.
  const quote = /^\\*["'`]/.exec(found)?.[0] ?? ""
  return { length: found.length, masked: `${quote}${MASK}${quote}` }
}
