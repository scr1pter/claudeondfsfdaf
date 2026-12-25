// Takes keys, tokens, passwords, email addresses and the names of home folders out of an error's text. The error page
// uses it for what it shows, copies and logs, and the crash reports for everything they send (features/privacy/telemetry.ts).
// It hides rather too much than too little, but leaves what makes an error useful: file:line:column, codes, and settings
// with harmless names. The desktop's own list (packages/desktop/src/main/security-redaction.ts) covers the same shapes of
// keys; the app cannot import it. No lookbehind: an older Safari would then not load the app at all.
import { REDACTED, redactSecrets } from "@vectordevai/core/review/redact"

/** Keys that are known by how they look. redactSecrets has a few more. */
const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\beyJ[\w-]{5,1024}\.[\w-]{5,}(?:\.[\w-]*)*/g,
  /\bAIza[\w-]{30,}/g,
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\b(?:gsk|nfp|sbp|npm|hf|whsec)_[A-Za-z0-9]{20,}/g,
  /\bglpat-[\w-]{16,}/g,
  /\bxapp-[\w-]{10,}/g,
  /\bASIA[0-9A-Z]{16}\b/g,
]

const QUOTE = "\\\\*[\"'`]"
const GAP = "[^\\S\\r\\n]*"
/** What joins a name and its value. `token:12:3` is a place in a file and `token === x` is code, so neither counts. */
const JOIN = `(?:(?:${QUOTE})?${GAP}(?::(?!\\d+:\\d+)|=(?![=>]))|${QUOTE}${GAP}=>|${GAP}=>(?=${GAP}${QUOTE}))${GAP}`
const NAME =
  "(?:api[-_]?(?:key|token)|access[-_]?key|account[-_]?key|private[-_]?key|secret[-_]?key|encryption[-_]?key|signing[-_]?key|passw(?:or)?d|passphrase|pwd|secret|token|credentials?|bearer|auth)(?:[-_]?(?:hash|base|value|id))?(?:[-_]?\\d+)?"
/** A quoted value, also inside JSON that is itself quoted; a quote that never closes; a list. */
const CLOSED = `(${QUOTE})(?:[^\\r\\n]*?[^\\\\\\r\\n])?\\2`
const OPEN = `${QUOTE}[^\\r\\n]*`
const LIST = `\\[(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|[^\\]"'])*\\]?`
/** A bare value ends at a space, at the next `&name=` and at a quote that closes what is around it. */
const BARE =
  "(?!(?:true|false|null|undefined)(?![\\w-])|\\{)(?:[^\\s&\"'`\\\\]|&(?![\\w.-]+=)|[\"'`\\\\](?![\\\\\"'`,;:)}\\]\\s]|$))+"

/** These two hold several words, so without quotes they go to the end of the line. */
const HEADER = new RegExp(`((?:authorization|cookie)${JOIN})(?:${CLOSED}|${OPEN}|${LIST}|[^\\r\\n]+)`, "gi")
const NAMED = new RegExp(`(unexpected token|${NAME}${JOIN})(?:${CLOSED}|${OPEN}|${LIST}|${BARE})`, "gi")
/** `--token value` on a command line. Not the next flag, and not a sentence about the flag ("--token is missing"). */
const FLAG = new RegExp(
  `(--(?:[\\w]+-)*${NAME}[^\\S\\r\\n]+)(?!-|(?:is|was|are|or|and|to|for|must|cannot|needs|requires|has|with|without|in|on|flag|option)(?![\\w-]))(?:${CLOSED}|${OPEN}|${BARE})`,
  "gi",
)
/** A chat bot's token is a part of the address it is used at: `/bot<digits>:<value>/send`. */
const BOT = /(\/bot)\d+:[\w-]{8,}/gi
const VARIABLE = /([A-Z0-9]_KEY(?:_\d+)?=)[^\s"'`]+/g
const ADDRESS = /(:\/\/)[^\s/?#"'<>]+@/g
const QUERY = /([?&#](?:[\w.-]*(?:signature|credential)|code|key|sig)=)[^\s&#"'<>\\)]+/gi
/** A cookie's or an address's `session=value`. Vector's own session ids are no secrets. */
const SESSION = new RegExp(`(session(?:[-_]?id)?=)(?!ses_)(?:${CLOSED}|${OPEN}|${BARE})`, "gi")
const SCHEME = /\b((?:bearer|basic)\s+)([\w.:~+/=-]+)/gi

/** An address with a name in front of the @. `solid-js@1.9.10` is a package. */
const EMAIL = /[\p{L}\p{N}_.+-]{1,64}(?:@|%40)(?!\d+\.\d)(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}(?![\p{L}\p{N}_-])/giu
/** Home folders: only the person's name goes. It can hold spaces. `src/home/a.ts` is no home folder. */
const HOMES = [
  /((?:^|[^\w.-]|@fs|\/var|\/Data|\/mnt\/[a-z]|\/[a-z])\/(?:Users|home)\/)[^\s\\/:*?"'`<>|,;()[\]{}]+(?:(?: [^\s\\/:*?"'`<>|,;()[\]{}]+){1,3}(?=\/))?/g,
  /(\b[a-z]:[\\/]+Users[\\/]+)(?:[^\\/:*?"<>|\r\n]+(?=[\\/])|[^\s\\/:*?"'`<>|,;()[\]{}]+)/gi,
  /((?:%2F|%5C)(?:Users|home)(?:%2F|%5C))(?:(?!%2F|%5C)[^\s&"'`#<>])+/gi,
]

/** "token: expected string" is a sentence. */
const PLAIN_WORD = /^(?:failed|expected|not|must|is|invalid|missing|required|cannot)[,.;:!?)]*$/i

function hide(match: string, name: string, quote: string | undefined) {
  if (/^unexpected token$/i.test(name)) return match
  if (quote) return `${name}${quote}${REDACTED}${quote}`
  const value = match.slice(name.length)
  if (/:[^\S\r\n]+$/.test(name) && (PLAIN_WORD.test(value) || plainAddress(value))) return match
  // Punctuation after a bare value belongs to the text around it.
  return `${name}${REDACTED}${value.startsWith("[") ? "" : ending(value, ",;)}]")}`
}

/** An address with no sign-in, no telling name in its query and no long word that could be a key. */
function plainAddress(value: string) {
  return /^https?:\/\//i.test(value) && !/@|[\w-]{20}/.test(value) && withoutSecrets(value) === value
}

/** "Basic authentication failed" is a sentence. A token has a digit, a dot, a `=`, mixed case or 20 characters. */
function hideScheme(match: string, name: string, value: string) {
  const after = ending(value, ".:")
  const word = value.slice(0, value.length - after.length)
  const lower = word.search(/[a-z]/)
  const upper = word.search(/[A-Z]{2}/)
  const token =
    word.length >= 20 ||
    /[\d=.:]/.test(word) ||
    (lower >= 0 && /[A-Z]/.test(word.slice(lower))) ||
    (upper >= 0 && /[a-z]/.test(word.slice(upper)))
  return token ? `${name}${REDACTED}${after}` : match
}

/** The run of these characters that `text` ends with. */
function ending(text: string, characters: string) {
  let start = text.length
  while (start > 0 && characters.includes(text[start - 1]!)) start--
  return text.slice(start)
}

/** The text without keys, tokens, passwords, email addresses and home folder names. */
export function withoutSecrets(text: string) {
  return SHAPES.reduce((out, shape) => out.replace(shape, REDACTED), redactSecrets(text, []))
    .replace(ADDRESS, `$1${REDACTED}@`)
    .replace(HEADER, (match, name: string, quote?: string) =>
      quote ? `${name}${quote}${REDACTED}${quote}` : `${name}${REDACTED}`,
    )
    .replace(NAMED, hide)
    .replace(SESSION, hide)
    .replace(FLAG, hide)
    .replace(BOT, `$1${REDACTED}`)
    .replace(VARIABLE, `$1${REDACTED}`)
    .replace(QUERY, `$1${REDACTED}`)
    .replace(SCHEME, hideScheme)
    .replace(EMAIL, REDACTED)
    .replace(HOMES[0], `$1${REDACTED}`)
    .replace(HOMES[1], `$1${REDACTED}`)
    .replace(HOMES[2], `$1${REDACTED}`)
}

const LONGEST = 32_000

/**
 * `withoutSecrets` for a text of any length: a very long one is cut first. The word at the cut goes too, because the
 * start of a key no longer looks like one.
 */
export function shortWithoutSecrets(text: string) {
  if (text.length <= LONGEST) return withoutSecrets(text)
  let end = LONGEST
  while (end > 0 && !/\s/.test(text[end]!)) end--
  return `${withoutSecrets(text.slice(0, end))} [cut]`
}

/**
 * Every text in `value`, however deep, without secrets; also what sits under a name such as `password`. It never throws:
 * what cannot be read or cleaned is left out.
 */
export function withoutSecretsDeep(value: unknown, above: object[] = []): unknown {
  try {
    if (typeof value === "string") return shortWithoutSecrets(value)
    if (typeof value === "number" || typeof value === "boolean" || value === null) return value
    if (typeof value !== "object" || above.includes(value) || above.length > 20) return undefined
    if (Array.isArray(value)) return value.map((item) => withoutSecretsDeep(item, [...above, value]))
    return Object.fromEntries(
      Object.keys(value).flatMap((key) => {
        const item = readKey(value, key)
        if (item === undefined) return []
        if (typeof item === "string" && shortWithoutSecrets(`${key}: value`) !== `${key}: value`)
          return [[shortWithoutSecrets(key), REDACTED]]
        return [[shortWithoutSecrets(key), withoutSecretsDeep(item, [...above, value])]]
      }),
    )
  } catch {
    return undefined
  }
}

function readKey(value: object, key: string) {
  try {
    return (value as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}
