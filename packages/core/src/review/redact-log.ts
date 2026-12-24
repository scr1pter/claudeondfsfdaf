// Removes secrets from what a page or a server logs, for a person to read and send on. Two sets of rules read the same
// text: the command masker's (pty/command-secrets.ts), then the ones here, which know what pages and servers log. What
// either hides stays hidden. Pure and browser-safe.
import { CommandSecrets } from "../pty/command-secrets"
import { REDACTED, TOKEN_SHAPES } from "./redact"

/** The most of one log text that is shown. */
export const LOG_TEXT_MAX = 2_000
// Text past what is shown is read too, so that a secret at the end is masked whole. What is left at the end of a cut
// text may be half a secret that no pattern knows, and is dropped.
const LOG_TEXT_DROPPED = LOG_TEXT_MAX / 2
const LOG_TEXT_READ = LOG_TEXT_MAX + LOG_TEXT_DROPPED
/** The longest line of which it is known what it leaves open. */
const OPEN_LINE_READ = LOG_TEXT_MAX * 2
/** The most of one text that is looked at before its colours are taken out. */
export const LOG_TEXT_RAW = LOG_TEXT_MAX * 20
const MASK = "[REDACTED]"

// Colours, cursor moves, window titles and the other control characters a terminal acts on.
const ESCAPES =
  // oxlint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[ -/]*[0-~]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
export const withoutTerminalCodes = (text: string) => text.replace(ESCAPES, "")

const LOG_SHAPES = [
  ...TOKEN_SHAPES,
  /\b[sprw]k_(?:live|test)_[A-Za-z0-9]{8,}/g,
  /\bwhsec_[A-Za-z0-9]{16,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\b(?:nfp|sbp|npm|hf)_[A-Za-z0-9]{20,}/g,
  /\bnpg_[A-Za-z0-9]{10,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\bASIA[0-9A-Z]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*){0,2}/g,
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[^]*?(?:-----END|$)/g,
]
/** Hides the keys and tokens that are known by their own look, for every masker of a log. */
export const maskShapes = (text: string) => LOG_SHAPES.reduce((out, shape) => out.replace(shape, MASK), text)
/** Addresses whose path is the secret. */
const SECRET_PATH = /\b(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[^\s"'<>]+/gi
// A user and password in any scheme's address (https, wss, postgres). The password may hold an "@" itself.
// The same with a `/`, `?` or `#` left as it is in the password. A port is no password.
const ADDRESS_PASSWORD = /(:\/\/)[^\s/@:"'<>[]{0,200}:(?!\d{1,5}(?:[/?#\s"'<>]|$))[^\s"'<>@]{1,200}@/g
const ADDRESS_USER = /\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#"'<>]+@/gi
const SCHEME = /\b(Bearer|Basic|Digest)(\s+)(?!realm\b)[A-Za-z0-9+/=_\-.:~]{4,}/gi
// "password hunter2": no separator, and a word that is not plain prose: it has a digit before it ends.
const SPOKEN =
  /\b((?:pass(?:word|wd|phrase|code)|pwd|token|jwt|secret)\d{0,3})(\s+(?:is\s+)?)(?!\(\d{1,3}\))(?=[^\s\d"',;]{0,200}\d)[^\s"',;]{4,}/gi
// `password "x"` and "password is: x": what is quoted, or stands after the colon, is a value whatever it looks like.
const SPOKEN_VALUE =
  /(?<!\bunexpected[ \t])\b((?:pass(?:word|wd|phrase|code)|pwd|token|jwt|secret)\d{0,3})(\s+is\s*:\s*|\s+(?:is\s+)?(?=["'`]))("[^"\n]+"|'[^'\n]+'|`[^`\n]+`|[^\s"'`,;]+)/gi
const SPOKEN_CODE = /\b((?:otp|pin)\s+(?:is:?\s+)?|code\s+is:?\s+|code\s+(?=\d{6}))\d{4,10}\b/gi
// "accessToken X": a name of several words, which prose has only before the words of NOT_GIVEN.
const SPOKEN_NAME = /(?<![\w.-])([\w.-]+)([ \t]+)([^\s"'`,;:=()[\]{}<>]{6,})/g
const SEVERAL_WORDS = /[a-z][A-Z]|\w[-_.]\w/
const SPOKEN_WORD = /pass|pwd|token|jwt|secret/i
const NOT_GIVEN =
  /^(?:accepted|cannot|changed|check|cleared|constraint|created|deleted|error|exists|expired|expires|expiry|failed|generated|header|invalid|loaded|middleware|missing|provided|received|refresh|refreshed|rejected|removed|required|should|source|stored|undefined|updated|validated|validation|verified|violates|violation|without)\b/i
// "--token X" and "-u name:X", as commands are given them.
const FLAG = /(?<![\w.-])(--?)([\w.-]+)([ \t]+)("[^"\n]*"?|'[^'\n]*'?|[^\s-]\S*)/g
const FLAG_USER = /(?<![\w-])(-u|--user)([ \t]+[^\s:]{1,100}:)\S+/g
// One cookie of a list, known by what stands after it.
const COOKIE_PAIR =
  /(?<![\w.-])([\w.-]+=)[^\s;,"'=]+={0,2}(?=;\s*(?:path|domain|expires|max-age|secure|httponly|samesite)\b)/gi
// A row of a cookie jar file: site, subsites, path, secure, end, name, value.
const COOKIE_ROW = /\b((?:TRUE|FALSE)[ \t]+\/\S{0,200}[ \t]+(?:TRUE|FALSE)[ \t]+\d+[ \t]+\S{1,200}[ \t]+)\S[^\n]*/g

/** Without one of these no name is given a value. */
const SEPARATOR = /[:=]/
// A name and its separator, at the start of the name alone, so a long run of letters is read once.
const NAMED =
  /(?<![\w.-])([\w.-]+)((?:\[[\w.-]{0,40}\]){0,8}[\\"'`\]]*[ \t]*(?:\(\d{1,3}\)[ \t]*)?(?:=>|[:=]{1,3})\s*)/g
// Words that make a name a secret's wherever they stand in it, whole or run together with another (`authtoken`), and
// those that do so only at its end. `author`, `keyboard` and `passed` are other words.
const PASSWORD_WORD = /^(?:pass|pw|passkeys?)$|(?:pass(?:word|wd|phrase|code)s?|pwd)$/
const SECRET_WORD =
  /^(?:auth|dsn|creds?)$|(?:token|secrets?|bearer|credentials?|jwt|(?:api|auth|access|private|public|secret|signing|encryption|service|master|client)keys?(?:id)?)$|^(?:api|access|secret|private)key/
const TOKENS_WORD = /tokens$/
/** What opens a wallet or an account without its password: several words, or a code for the day the phone is lost. */
const RECOVERY = /\bmnemonic\b|\b(?:seed|recovery|backup)[ \t]+(?:phrase|words|codes?)$/i
const LAST_WORD = /^(?:.*(?:signature|csrf|xsrf)|session|sessionid|phpsessid|sess|sessid|sid|otp|sig)$/
const COOKIE_WORD = /(?:cookies?2?|authorization)$/
/** What a name can end with after the word that says what it is. */
const TAIL_WORD = /^(?:v?\d*|value|hash|id|base|prod|production|dev|development|staging|stage|test|live|local|old|new)$/
const SPACED_KEY = /\b(?:api|access|private|secret|signing|encryption)[ \t]+$/i
/** In an address's query these short names carry sign-ins too. */
const IN_QUERY =
  /token|secret|passw|signature|session|credential|^(?:auth|code|key|jwt|pass|pwd|sid|sig|state|ticket|nonce)$/
const ABSENT = /\b(?:no|missing|without)[ \t]+$/i
/** "Unexpected token: {" is a parser's word for a character. */
const UNEXPECTED = /\bunexpected[ \t]+$/i
/** `src/token.ts:41`: a place in a file. */
const FILE_END =
  /^\.(?:chunk\.|min\.|module\.)?(?:[cm]?[jt]sx?|s?css|html?|json|map|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|mp4|webm|wasm|txt|xml)\b/i
const FILE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|s?css|html?|json|mdx?|py|rb|go|rs|java|kt|swift|php|cs)$/i

// The value of an element, or of one part of a form, that has such a name.
const ELEMENT = /(<(?:[\w-]{1,40}:)?([\w.-]{1,60})(?:\s[^<>]{0,200})?>)([^<>]+)(?=<\/)/g
const FORM_PART = /(\bform-data;[^\n]{0,40}?\bname="([^"\n]{1,100})"[^\n]*\n(?:[\w-]+:[^\n]*\n){0,3}\r?\n)[^\n]+/g
const FORM_LINE = /\bform-data;[^\n]{0,40}?\bname="([^"\n]{1,100})"[^\n]*$/
/** `Session {`, `Set(2) {`, `[Object: null prototype] {`: what an object is, before it. */
const CLASS_NAME = /^(?:\[[\w: ]{1,60}\]|[\w.$]{1,60}(?:\(\d{1,9}\))?)[ \t]{1,9}(?=[[{])/
/** Signs that JSON or HTML writes as escapes. A run of backslashes is read once, from its start. */
const ESCAPED_SIGN = /(?<!\\)\\+u00(2[267]|3[cde])|&(?:quot|amp|apos|lt|gt|#34|#38|#39|#x2[267]);/gi
const ENTITIES: Record<string, string> = {
  "&quot;": '"',
  "&#34;": '"',
  "&#x22;": '"',
  "&amp;": "&",
  "&#38;": "&",
  "&#x26;": "&",
  "&apos;": "'",
  "&#39;": "'",
  "&#x27;": "'",
  "&lt;": "<",
  "&gt;": ">",
}

// Values, read where a name's separator ends. An earlier mask may stand at the start of one with the rest behind it.
const TRIPLE = /("""|''')[^]*?(?:\1|$)/y
const QUOTED =
  /"(?:[^"\\\n]|\\.)*"(?:[^\s,;}\])&"'][^"\n]*"?)?|'(?:[^'\\\n]|\\.)*'(?:[^\s,;}\])&"'][^'\n]*'?)?|`[^`]*`/y
const ESCAPED = /(\\+["'])[^\n]*?\1/y
const MASKED_LIST = /\[REDACTED\]\s*["'][^\]]*\]?/y
// `password: |` and the lines set in under it.
const BLOCK = /[|>][-+]?[ \t]*(?:\n[ \t]+[^\n]*)+/y
const LINE = /[^\n]+/y
const PHRASE = /(?:[^\n,;}]|[,;}](?=[^\s"'}]))+/y
const WORD = /[^\s,;}&"'<>]+/y
/** A quote that is never closed. */
const OPEN_QUOTE = /\\*["'`][^\n]+/y

/**
 * Log text a person reads and sends on (a page's console and addresses, a server's output) without its colours,
 * cookies, credentials headers, passwords, tokens and sign-in codes, and cut to what is shown. Where it cannot tell a
 * secret from ordinary text it masks. The text is cut before it is read, so a page cannot make this slow. `more` says
 * that the text given is itself the start of a longer one.
 */
export function redactLogText(text: string, more = false) {
  const plain = withoutTerminalCodes(text.slice(0, LOG_TEXT_RAW))
  const cut = more || text.length > LOG_TEXT_RAW || plain.length > LOG_TEXT_READ
  const read = redactLogWhole(plain.slice(0, LOG_TEXT_READ))
  const kept = cut ? withoutCutEnd(read) : read
  return cut || kept.length > LOG_TEXT_MAX ? `${kept.slice(0, LOG_TEXT_MAX - 1)}…` : kept
}

/**
 * The same without cutting it, for a caller that bounds its text itself: a long one takes longer than its length says.
 * A secret that stands between escaped signs (`\u0022token\u0022:…`, `&quot;token&quot;:…`) shows the text without them.
 */
export function redactLogWhole(text: string) {
  const mask = (part: string) => maskText(maskEncoded(byCommandRules(part)))
  const signs = text.replace(ESCAPED_SIGN, (sign, code: string | undefined) =>
    code ? String.fromCharCode(parseInt(code, 16)) : ENTITIES[sign.toLowerCase()]!,
  )
  const read = mask(signs)
  return signs !== text && read === signs ? mask(text) : read
}

/** Whether what has this name is a secret by the rules here. */
export const namesSecret = (name: string) => !!kindOf(name)

/** Whether it is what opens a wallet or an account without its password. */
export const namesRecovery = (name: string) => RECOVERY.test(wordsOf(name).join(" "))

/**
 * Masked text whose raw text was cut, without its end, which may be half a secret that no pattern knows. A mask read
 * what stands before it to its end, so only what follows the last one goes.
 */
export const withoutCutEnd = (read: string) => {
  const last = read.lastIndexOf(MASK)
  return read.slice(0, Math.max(read.length - LOG_TEXT_DROPPED, last < 0 ? 0 : last + MASK.length))
}

// An id of its own kind, which the command masker takes for a random value, and the end of a line whose next one has
// several words, so is no value of the name before it. Both are written so that it leaves them, and read again after it:
// an id is still hidden under a secret's name. The signs are ones no text may hold.
const WHOLE_ID = /(?<![\w-])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\w-])/gi
const NEXT_IS_TEXT = /([:=][ \t]*)\n(?=[^\s,]+[ \t]+\S)/g
const PUT_ASIDE = /\ufdd0id(\d+)\ufdd0/g
/** The rules for commands and what they print. Nothing they hide has neither a letter nor four digits together. */
function byCommandRules(text: string) {
  if (!/[a-z]|\d{4}/i.test(text)) return text
  const ids: string[] = []
  const read = text
    .replace(/[\ufdd0\ufdd1]/g, "")
    .replace(WHOLE_ID, (id) => `\ufdd0id${ids.push(id) - 1}\ufdd0`)
    .replace(NEXT_IS_TEXT, "$1,\ufdd1\n")
  return CommandSecrets.mask(read, {})
    .replaceAll(REDACTED, MASK)
    .replaceAll(",\ufdd1", "")
    .replaceAll("\ufdd1", "")
    .replace(PUT_ASIDE, (_, index: string) => ids[Number(index)] ?? MASK)
}

function maskText(text: string) {
  const named = maskNamed(
    maskShapes(text)
      .replace(SECRET_PATH, `$1${MASK}`)
      .replace(ADDRESS_USER, `$1${MASK}@`)
      .replace(ADDRESS_PASSWORD, `$1${MASK}@`)
      .replace(SCHEME, `$1$2${MASK}`)
      .replace(COOKIE_ROW, `$1${MASK}`)
      .replace(ELEMENT, (whole, start: string, name: string) => (kindOf(name) ? `${start}${MASK}` : whole))
      .replace(FORM_PART, (whole, start: string, name: string) => (kindOfField(name) ? `${start}${MASK}` : whole))
      .replace(FLAG_USER, `$1$2${MASK}`)
      .replace(FLAG, (whole, dash: string, name: string, space: string) =>
        kindOf(name) ? `${dash}${name}${space}${MASK}` : whole,
      ),
  )
  return maskRuns(maskSpoken(named.includes(";") ? named.replace(COOKIE_PAIR, `$1${MASK}`) : named))
}

/** What stands after its name with no separator. The rules are dear, so a text without such a name is not read by them. */
function maskSpoken(text: string) {
  const read = SEVERAL_WORDS.test(text)
    ? text.replace(SPOKEN_NAME, (whole, name: string, space: string, value: string) =>
        value.startsWith(MASK) ||
        NOT_GIVEN.test(value) ||
        FILE.test(name) ||
        !SEVERAL_WORDS.test(name) ||
        !endsSecret(name)
          ? whole
          : `${name}${space}${MASK}`,
      )
    : text
  const spoken = SPOKEN_WORD.test(read)
    ? read
        .replace(SPOKEN, `$1$2${MASK}`)
        .replace(SPOKEN_VALUE, (whole, name: string, space: string, value: string) =>
          NOT_GIVEN.test(value) ? whole : `${name}${space}${masked(value).masked}`,
        )
    : read
  return spoken.replace(SPOKEN_CODE, `$1${MASK}`)
}

/** An address inside an address is written in escapes (`redirect=https%3A%2F%2F…%3Ftoken%3D…`), and read without them. */
function maskEncoded(text: string) {
  if (!/%[2-7]/.test(text)) return text
  const holds = (part: string) => {
    const plain = [1, 2, 3].reduce(
      (out) => out.replace(/%([2-7][0-9a-f])/gi, (_escape, code: string) => String.fromCharCode(parseInt(code, 16))),
      part,
    )
    return plain !== part && maskText(plain) !== plain
  }
  return text.replace(/[^\s"'<>&]+/g, (run) => {
    if (!holds(run)) return run
    const value = run.indexOf("=") + 1
    return `${value && !holds(run.slice(0, value - 1)) ? run.slice(0, value) : run.slice(0, run.indexOf("%"))}${MASK}`
  })
}

function maskNamed(text: string) {
  if (!SEPARATOR.test(text)) return text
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

const wordsOf = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[-_.]+/)
    // `password1`, `API_KEY2`: which one of them it is.
    .map((word) => word.replace(/(?<=[a-z])\d+$/, ""))
    .filter(Boolean)

/** What kind of secret a name says it holds, if any. */
function kindOf(name: string): "cookie" | "password" | "secret" | undefined {
  const words = wordsOf(name)
  // `AuthError: Token expired` names what went wrong.
  if (/^(?:error|exception)$/.test(words.at(-1) ?? "")) return undefined
  if (words.some((word) => PASSWORD_WORD.test(word)) || namesRecovery(name)) return "password"
  if (words.some((word) => SECRET_WORD.test(word) || TOKENS_WORD.test(word))) return "secret"
  // A `key` alone finds something in a list as often as it opens something.
  if (words.length > 1 && words.some((word) => /^keys?$/.test(word))) return "secret"
  if (/^x-amz-/i.test(name)) return "secret"
  const word = lastWord(words)
  if (COOKIE_WORD.test(word)) return "cookie"
  return LAST_WORD.test(word) && !/^use[A-Z]/.test(name) ? "secret" : undefined
}

/** The same for a name with others in brackets, as forms send them: `user[password][first]`. */
const kindOfAll = (match: RegExpExecArray) => namesOf(match).reduce(firstKind, undefined)
const kindOfField = (name: string) => (name.match(/[\w.-]+/g) ?? []).reduce(firstKind, undefined)
const firstKind = (kind: ReturnType<typeof kindOf>, name: string) => kind ?? kindOf(name)
const namesOf = (match: RegExpExecArray) => [
  match[1]!,
  ...Array.from(match[2]!.matchAll(/\[([\w.-]+)\]/g), (inner) => inner[1]!),
]
const withoutCount = (name: string) => name.toLowerCase().replace(/[-_.]?(?:\d+|value|hash)$/, "")

const lastWord = (words: string[]) => words.findLast((word) => !TAIL_WORD.test(word)) ?? ""

/** Whether it is the end of a name that says so: `accessToken`, not `token-service`. */
const endsSecret = (name: string) => {
  const word = lastWord(wordsOf(name))
  return word === "key" || (!TOKENS_WORD.test(word) && !!kindOf(word))
}

// A long run of letters and digits that no one writes. A path is read as a whole and by its parts.
const LONG_RUN = /[\w+/=-]{24,}/g
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
// What a run is when this stands before it: a commit, a checksum.
const KNOWN_RUN =
  /(?:\b(?:commits?|git|rev(?:ision)?|HEAD|merge[ds]?|tree|parent|object|checkout|checksum|digest|integrity)|_?sha-?(?:1|256|384|512)?)["']?[\s:=/(-]{1,3}["']?$/i
const maskRuns = (text: string) =>
  text.replace(LONG_RUN, (run, at: number) => {
    // `logo.6ce24c58023cc2f8fd88fe9d219db6c6.svg`: a file that a build named.
    if (FILE_END.test(text.slice(at + run.length, at + run.length + 12))) return run
    if (/^sha\d{1,3}-/.test(run) || KNOWN_RUN.test(text.slice(Math.max(0, at - 16), at))) return run
    if (!run.includes("/")) return isRandom(run) ? MASK : run
    const parts = run.split("/")
    const masked = parts
      .map((part, index) =>
        part.length >= 24 && isRandom(part) && !KNOWN_RUN.test(`${parts[index - 1] ?? ""}/`) ? MASK : part,
      )
      .join("/")
    if (masked !== run) return masked
    // Base64 has slashes of its own.
    const path = /^\/|[-_]/.test(run) || run.length < 32 || parts.some((part) => part.length >= 24)
    return path || !isRandom(run) ? run : MASK
  })

/** Whether letters, capitals and digits change places as often as chance would have it. */
function isRandom(run: string) {
  if (UUID.test(run)) return false
  const kinds = Array.from(run.replace(/[^A-Za-z0-9]/g, ""), (char) =>
    /\d/.test(char) ? "0" : /[a-z]/.test(char) ? "a" : "A",
  )
  const changes = kinds.filter((kind, index) => index > 0 && kind !== kinds[index - 1]).length / kinds.length
  const has = (wanted: string) => kinds.some((kind) => kind === wanted)
  if (has("a") && has("A")) return changes >= 0.38
  return kinds.filter((kind) => kind === "0").length >= 3 && has("0") && (has("a") || has("A")) && changes >= 0.2
}

const reading = (text: string, from: number) => (value: RegExp) => {
  value.lastIndex = from
  return value.exec(text)?.[0]
}

/** How long the secret is that a name is given, or undefined when it is given none. */
function secretValue(text: string, match: RegExpExecArray, from: number) {
  const name = match[1]!
  const short = withoutCount(namesOf(match).at(-1)!)
  const before = text.slice(Math.max(0, match.index - 14), match.index)
  const query = /[?&#;]$/.test(before)
  const read = reading(text, from)
  const kind =
    kindOfAll(match) ??
    (RECOVERY.test(before + short) ? "password" : undefined) ??
    ((query && namesOf(match).some((item) => IN_QUERY.test(withoutCount(item)))) ||
    (short === "key" && SPACED_KEY.test(before))
      ? "secret"
      : undefined)
  if (!kind && name === "value") {
    const found = read(QUOTED) ?? read(WORD)
    // `{ name: 'sid', value: 'X' }`: what it is called stands beside it.
    const start = Math.max(0, match.index - 120)
    const beside = `${text.slice(Math.max(start, text.lastIndexOf("{", match.index)), match.index)}${text.slice(from + (found?.length ?? 0), from + (found?.length ?? 0) + 120).split("}")[0]}`
    const called = /\b(?:name|key)["']?\s{0,9}[:=]\s{0,9}["']?([\w.-]{1,100})/.exec(beside)?.[1]
    const cookie = /cookie\s{0,9}[({]?\s{0,9}$/i.test(
      text.slice(start, Math.max(start, text.lastIndexOf("{", match.index))),
    )
    return found && called && (cookie || kindOf(called)) ? masked(found) : undefined
  }
  // A name with nothing after it, and an ordinary line below.
  if (match[2]!.includes("\n") && !isLone(text.slice(from).split("\n", 1)[0]!)) return undefined
  if (!kind)
    return /(?:^|[-_.])code$/.test(short) && /^["']?\d{6,10}\b/.test(text.slice(from, from + 12))
      ? { length: read(QUOTED)?.length ?? read(WORD)!.length, masked: MASK }
      : undefined
  if (UNEXPECTED.test(before) || (FILE.test(name) && /^\d+\b/.test(text.slice(from, from + 12)))) return undefined
  const called = text.startsWith(MASK, from) ? "" : (CLASS_NAME.exec(text.slice(from, from + 90))?.[0] ?? "")
  const nested = /[[{]/.test(text[from + called.length] ?? "") && !text.startsWith(MASK, from + called.length)
  const found = nested
    ? text.slice(from, from + called.length + nesting(text.slice(from + called.length)).length)
    : (read(TRIPLE) ??
      read(QUOTED) ??
      read(ESCAPED) ??
      read(MASKED_LIST) ??
      read(BLOCK) ??
      read(kind === "cookie" ? LINE : kind === "password" && !query ? PHRASE : WORD) ??
      read(OPEN_QUOTE))
  if (!found || /^(?:undefined|null|true|false)$/.test(found)) return undefined
  if (/^credentials?$/.test(short) && /^["']?(?:include|omit|same-origin)\b/.test(found)) return undefined
  // Counts of tokens: `max_tokens: 4096`, `tokens: { prompt: 12 }`.
  if (TOKENS_WORD.test(wordsOf(name).find((word) => SECRET_WORD.test(word) || TOKENS_WORD.test(word)) ?? "")) {
    if (!/[a-z]/i.test(found.replace(/["']?\b\w{1,40}["']?\s*:/g, ""))) return undefined
  }
  // "No cookie: request to /api failed" tells of one that is not there.
  if (kind === "cookie" && ABSENT.test(before) && !/=|[^\s]{24}/.test(found)) return undefined
  return masked(found)
}

/** A quoted value stays quoted, so masked JSON is still JSON. */
function masked(found: string) {
  const quote = /^\\*["'`]/.exec(found)?.[0] ?? ""
  return { length: found.length, masked: `${quote}${MASK}${quote}` }
}

/** How far a list or an object goes, and how deep in it the text ends. A string in it ends with its line. */
function nesting(text: string, inside = 0) {
  const at = { depth: inside, quote: "" }
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (char === "\\") index++
    else if (at.quote) at.quote = char === at.quote || char === "\n" ? "" : at.quote
    else if (/["'`]/.test(char)) at.quote = char
    else if (/[[{]/.test(char)) at.depth++
    else if (/[\]}]/.test(char) && --at.depth <= 0) return { length: index + 1, depth: 0 }
  }
  return { length: text.length, depth: at.depth }
}

/**
 * A secret that goes on after its line: on the next one, on those set in under it, or to the end of a list. `lead` is
 * what stands before the name, such as the process or the time a runner prints on every line.
 */
export type OpenSecret = { lead: string } & (
  | { until: "next" }
  | { until: "indent" }
  | { until: "close"; depth: number }
)

/** What a line of a log (without its colours) leaves open, for the lines after it to be masked. */
export function openSecret(line: string): OpenSecret | undefined {
  if (line.length > OPEN_LINE_READ) return undefined
  const field = FORM_LINE.exec(line)
  if (field && kindOfField(field[1]!)) return { until: "next", lead: line.slice(0, field.index) }
  if (!SEPARATOR.test(line)) return undefined
  NAMED.lastIndex = 0
  for (let match = NAMED.exec(line); match; match = NAMED.exec(line)) {
    const from = NAMED.lastIndex
    if (!kindOfAll(match) || UNEXPECTED.test(line.slice(Math.max(0, match.index - 14), match.index))) continue
    const lead = line.slice(0, match.index)
    const rest = line.slice(from).trim().replace(CLASS_NAME, "")
    if (!rest || /^(?:"""|''')$/.test(rest)) return { until: "next", lead }
    if (/^[|>][-+]?$/.test(rest)) return { until: "indent", lead }
    if (!/^[[{]/.test(rest)) continue
    const { length, depth } = nesting(rest)
    if (depth > 0) return /[[{]$/.test(rest) ? { until: "close", depth, lead } : undefined
    NAMED.lastIndex = from + length
  }
  return undefined
}

/**
 * A line without the words at its start that `lead` has too, but for their numbers (`[0]`, `web-1  |`, a time), and
 * whether it is set in deeper than what `lead` stands before.
 */
export function under(lead: string, line: string) {
  const start = lead.trimEnd()
  const at = { lead: 0, line: 0 }
  for (let count = 0; count < 8; count++) {
    const [ours, theirs] = [wordAt(start, at.lead), wordAt(line, at.line)]
    if (!ours || !theirs || ours.trim().replace(/\d+/g, "0") !== theirs.trim().replace(/\d+/g, "0")) break
    at.lead += ours.length
    at.line += theirs.length
  }
  const text = line.slice(at.line)
  const setIn = (part: string) => /^\s*/.exec(part)![0].length
  return { text: text.trimStart(), deeper: setIn(text) > setIn(lead.slice(at.lead)) }
}
const wordAt = (text: string, at: number) => {
  const word = /\s*\S+/y
  word.lastIndex = at
  return word.exec(text)?.[0]
}

/** One value and nothing else, or cookies: `ab12`, `"a b"`, `- ab12`, `{ value: 1 }`, `a=1; b=2`. */
const isLone = (line: string) => /^\s*(?:(?:- )?\S+\s*$|["'`]|[[{](?:[\s"'{[]|$)|[\w.-]+=[^\s;]+;)/.test(line)

// A line that is not set in under the one that opened a list or an object: it has to say that it is inside.
const VALUE = /(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s"'`,]+|[[{].*)/.source
const INSIDE = [
  // The end of a list or an object, and a string in one.
  /^[\]})"'`]/,
  // A name with a value and more to follow, or with another list or object.
  new RegExp(`^[\\w.$-]+\\s*(?::|=>)\\s*(?:${VALUE},|[[{])\\s*$`),
  /^(?:[\w.+/=-]+,|\{.*\},|[[{])\s*$/,
]

/** Whether a line can belong to what the one before it left open. An ordinary line of the log does not. */
export function holdsSecret(open: OpenSecret, line: string) {
  const { text, deeper } = under(open.lead, line.slice(0, OPEN_LINE_READ))
  if (open.until === "next") return isLone(text)
  return deeper || (open.until === "close" && INSIDE.some((shape) => shape.test(text)))
}

/** How a line changes what the one before it left open. */
export function closeSecret(open: OpenSecret, line: string): OpenSecret | undefined {
  if (open.until !== "close") return open.until === "indent" ? open : undefined
  const { text, deeper } = under(open.lead, line.slice(0, OPEN_LINE_READ))
  const { depth } = nesting(text, open.depth)
  // What is set in deeper is not its end, whatever brackets a comment or a text there has.
  return depth > 0 || deeper ? { ...open, depth: Math.max(1, depth) } : undefined
}
