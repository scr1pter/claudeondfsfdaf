import { homedir } from "node:os"

// One alternation feeds both the object-key check and the inline `key: value`
// match. They used to be written out twice and had already drifted: an object
// key of `VERCEL_TOKEN` passed through untouched while `accessToken` was caught.
const SECRET_KEY_SOURCE =
  "api[-_]?key|api[-_]?token|access[-_]?token|auth(?:orization)?|bearer|client[-_]?secret|cookie|password|private[-_]?key|refresh[-_]?token|secret[-_]?key|secret|session[-_]?token|token"
const SECRET_KEY = new RegExp(`(?:${SECRET_KEY_SOURCE})`, "i")
// The optional quote before the separator is what makes JSON work: `"token":"x"`
// puts a closing quote between the key and the colon, which defeated the older
// pattern — and JSON is the shape every provider API and `--json` CLI emits.
const SECRET_ASSIGNMENT = new RegExp(
  `((?:${SECRET_KEY_SOURCE})["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,;}]+)`,
  "gi",
)
const SENSITIVE_QUERY_KEY = /^(access_token|api[-_]?key|auth|authorization|code|key|password|refresh_token|secret|signature|sig|token)$/i

export function redactText(input: string) {
  return input
    .replaceAll(homedir(), "~")
    .replace(/https?:\/\/[^\s"'<>]+/gi, redactUrl)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/=_\-.:]+/gi, "$1 [REDACTED]")
    .replace(SECRET_ASSIGNMENT, (_match, prefix: string, value: string) =>
      // Keep a quoted value quoted so a redacted JSON log still parses.
      /^["']/.test(value) ? `${prefix}${value[0]}[REDACTED]${value[0]}` : `${prefix}[REDACTED]`,
    )
    .replace(/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, "[REDACTED]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED]")
    .replace(/\b(?:glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{16,})\b/g, "[REDACTED]")
    .replace(/\bAKIA[A-Z0-9]{16}\b/g, "[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]")
    .replace(/\b(?:nfp_[A-Za-z0-9]{20,}|sbp_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,})\b/g, "[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED]")
}

// What a page's own console and addresses carry that `redactText` leaves in part: a whole cookie or credentials header
// (it stops at the first space or semicolon), sign-in names it does not know, and any scheme's address (wss, ftp).
const HEADER = /((?:set-)?cookie2?|(?:proxy-)?authorization)([\\"']*\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\n]+)/gi
const PASSWORD = /(pass(?:word|wd|phrase|code)|\bpwd)([\\"']*\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\n,;}&]+)/gi
const SIGN_IN =
  /((?:sess(?:ion)?[-_]?id|\bsid|\bjwt|csrf[\w-]*|xsrf[\w-]*|credentials?|x-amz-[\w-]+|\botp)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}&]+)/gi
const QUERY =
  /([?&#;](?:[\w.-]*(?:token|secret|password|passwd|signature|session|credential)[\w.-]*|auth|code|key|jwt|pass|pwd|sid|sig|state|ticket)=)[^&#\s"'<>]+/gi
// "password hunter2": no separator, and a word that is not plain prose.
const SPOKEN = /\b(pass(?:word|wd|phrase|code)|pwd|token|jwt)(\s+(?:is\s+)?)(?=[^\s\d]{0,200}\d)[^\s"',;]{4,}/gi

/** Text of a page's console, requests and addresses, for a person to read and send on: no cookie, credentials header or password. */
export function redactPageLog(input: string) {
  return redactText(input)
    .replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#"'<>@]+@/gi, "$1[REDACTED]@")
    .replace(HEADER, "$1$2[REDACTED]")
    .replace(PASSWORD, "$1$2[REDACTED]")
    .replace(SIGN_IN, "$1[REDACTED]")
    .replace(QUERY, "$1[REDACTED]")
    .replace(SPOKEN, "$1$2[REDACTED]")
    .replace(/\bAIza[A-Za-z0-9_-]{30,}/g, "[REDACTED]")
}

/**
 * A page's address for the log: where it is, without the query and the part after `#`. A live view's link carries its
 * single-use token there, and `redactText` leaves that part as it is.
 */
export const loggedAddress = (address: string) => address.replace(/[?#][^]*$/, "")

export function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactText(value)
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      stack: value.stack ? redactText(value.stack) : undefined,
    }
  }
  if (!value || typeof value !== "object") return value
  if (seen.has(value)) return "[Circular]"
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => redactValue(item, seen))
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY.test(key) && typeof item === "string" ? "[REDACTED]" : redactValue(item, seen),
    ]),
  )
}

function redactUrl(raw: string) {
  try {
    const url = new URL(raw)
    for (const key of Array.from(url.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEY.test(key)) url.searchParams.set(key, "[REDACTED]")
    }
    if (url.username) url.username = "[REDACTED]"
    if (url.password) url.password = "[REDACTED]"
    return url.toString()
  } catch {
    return raw
  }
}
