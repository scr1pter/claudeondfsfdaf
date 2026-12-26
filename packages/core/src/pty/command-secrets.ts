export * as CommandSecrets from "./command-secrets"

import { BrainScan } from "../brain/scan"
import { REDACTED } from "../review/redact"

// Hides what looks like a secret in a command a person typed and in what a program printed, before either can go into a
// message. A value is hidden whenever its name smells of a secret (a variable, an option, a setting, a header, a tag),
// whatever its quoting, or when it looks like one itself. Where that is unsure it is hidden: a little output lost is
// less than a secret shown. Everything here takes time in proportion to the text, however hostile.

export type Env = Record<string, string | undefined>

/** `typed` marks a command as a person wrote it: a shell's quotes hold over lines, and programs get secrets by place. */
export function mask(text: string, env: Env, typed = false) {
  const aside = asideOf(env)
  const lines = keys(text.replace(PRIVATE_USE, "").replace(SHAPES, REDACTED)).replace(
    typed ? TYPED_LINES : PRINTED_LINES,
    (line) => named(placed(line, typed), aside.put),
  )
  const plain = blocks(lines)
  const read = HAS_HARMLESS.test(plain) ? plain.replace(HARMLESS, aside.put) : plain
  const mixed = short(env)
    .reduce((out, value) => out.replaceAll(value, REDACTED), BrainScan.named(read, known(env), { code: true }).text)
    .replace(RANDOM, (run) => (random(run) ? REDACTED : run))
    .replace(MIXED, (run) => (/\d/.test(run) && random(run) ? REDACTED : run))
    .replace(ALONE, (line, run: string) => (mixes(run) && random(run) ? line.replace(run, REDACTED) : line))
    .replace(CARD, (run) => (card(run) ? REDACTED : run))
  return aside.back(
    BrainScan.secrets(mixed, {}, { code: true })
      // Of a path, only the parts that are as long: the rest is where to look.
      .flatMap((item) => item.value.split("/"))
      .filter((value) => value.length >= 32)
      .toSorted((a, b) => b.length - a.length)
      .reduce((out, value) => out.replaceAll(value, REDACTED), mixed),
  )
}

/** A folder's path, which has long names of its own: only what its name or a token's shape gives away is hidden. */
export function folder(path: string, env: Env) {
  return BrainScan.named(named(path), known(env), { code: true }).text
}

// ---- What is no secret by its form

// A checksum with its kind before it and as long as its kind is, an id or a commit in a path, the hash a build puts
// into a file's name, and what joins the names of a language's path ("TestPassword::test_reset"). They are looked at
// after the names ("API_KEY=<id>"), and only what is no secret of the environment is left.
const HARMLESS =
  /(?<=\w)::(?=(?:[a-z_]+(?!\w)|[a-z][a-z0-9]{0,40}_\w*)(?:::(?:[a-z_]+(?!\w)|[a-z][a-z0-9]{0,40}_\w*)){0,6}(?!::\w|[-.+/@!#$%&*~^]\w| {0,2}=(?![=>])))|\bsha256:[0-9a-f]{64}(?![\w+/=-])|\b(?:h1:[A-Za-z0-9+/]{43}=|sha1-[A-Za-z0-9+/]{27}=|sha256-[A-Za-z0-9+/]{43}=|sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{64,86}==)(?![\w+/=-])|(?<=\/)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\w-])|(?<=\/(?:commit|tree|blob)\/)[0-9a-f]{40}(?![\w-])|(?<=\w[.-])[0-9a-f]{8,64}(?=\.(?:chunk\.|min\.|module\.)?(?:[cm]?js|css|map|svg|png|jpe?g|gif|webp|woff2?|wasm|html)\b)/gi

const HAS_HARMLESS = /::|sha|h1:|[0-9a-f]{8}/i

// Characters no text means anything by, which stand for what is put aside while the rest is read.
const PRIVATE_USE = /[\ue000-\uf8ff]/g
function asideOf(env: Env) {
  const kept: string[] = []
  // A switch ("SSO_AUTH=1") is none, and its one sign stands in every checksum.
  const secrets = Object.entries(env).flatMap(([name, value]) =>
    value && value.length >= 6 && smells(name) ? [value] : [],
  )
  return {
    put: (text: string) =>
      kept.length < 6_000 && !secrets.some((value) => text.includes(value) || value.includes(text))
        ? String.fromCharCode(0xe000 + kept.push(text) - 1)
        : text,
    back: (text: string) => text.replace(PRIVATE_USE, (char) => kept[char.charCodeAt(0) - 0xe000]),
  }
}

// What a name can be given that says there is none, or whether there is one. BrainScan would hide it.
const PLAINLY = /auth|cookie|cred|key|pass|pwd|secret|token/i
const PLAIN =
  /["']?(?:\d{1,3}(?![\w.-])|(?:undefined|null|none|true|false|yes|no|on|off|enabled|disabled|required|optional)\b(?=["']?[ \t]*(?:$|[,;)}\]|&]|["']?[\w-]{1,64}["']?[ \t]*[:=])))["']?/iy
// "Unexpected token = in line 4": a parser's word for a character.
const CHARACTER = /["'`]?(?:\w{1,2}|[^\w\s])["'`]?(?=\s|$)/y
// What a shell says of a file or a variable of that name: "TOKEN: unbound variable", "server.key: Permission denied".
const SHELL_SAYS =
  /(?:command not found|(?:permission|access) denied|operation not permitted|no such file or directory|is a directory|not found|unbound variable|parameter (?:not set|null)|unable to)\b|line \d{1,6}(?=:)/iy
// The first word of a sentence ("auth: reject expired tokens", "TokenExpiredError: jwt expired"), which no token or key
// is. A password may be several plain words, so it is not asked after a name that says it holds one.
const SENTENCE_STARTS =
  /[A-Za-z][a-z]{0,13}(?:\.{3}(?=\s|$)|(?=[ \t]+["'(<`]?(?![\w.-]{1,64}["']?[ \t]{0,8}[:=])[A-Za-z]))/y
const PHRASED = /(?:pass\w*|pwd|pw|secrets?|phrase|pin|cred\w*)["'\\]*$/i
// A test runner's "PASS: TestToken (0.00s)".
const TEST = /(?:[\w.-]{1,64}(?:\/|::)){0,8}[Tt]ests?(?=[A-Z_/-])[\w./:[\]-]{0,256}/y
// Where code reads it from: the environment. What it falls back to ("process.env.KEY || 'abc'") is a value.
const REFERENCE =
  /(?:(?:process\.env|import\.meta\.env|(?:Bun|Deno)\.env|os\.environ|env|ENV)(?:\.(?:get|fetch))?(?:\.[A-Z][A-Z0-9_]*|[[(]["'][A-Z][A-Z0-9_]*["'][\])])|(?:os\.getenv|env)\(["'][A-Z][A-Z0-9_]*["']\)|\$env:[A-Za-z_]\w*)(?![\w.])/y
const FALLBACK = /!?[ \t]{0,8}(?:\|\||\?\?|\bor\b)[ \t]{0,8}(?=["'`])/y

// Code that asks for a secret: a constant or a variable that is given a call with no number in it and no text but the
// word a person is asked with. The same for a shell's `$(…)`, unless it prints what it is given.
const CALL = /(?:(?:await|new)[ \t]+)?[A-Za-z_$]+(?:\??\.[A-Za-z_$]+)*(?=\()/y
const DECLARED = /\b(?:const|let|var)[ \t]+$/
const SUBSTITUTION = /\$(?=\()/y
const asks = (call: string) =>
  !/\d|\b(?:echo|printf)\b|<<</.test(call) &&
  Array.from(call.matchAll(/(["'`])(.*?)\1/g)).every((item) =>
    /^(?:(?:enter|the|your|new|old|current|repeat)\s+)*(?:pass(?:word|phrase|code)|token|secret|(?:api|access)[ _-]?key)\W*$/i.test(
      item[2],
    ),
  ) &&
  (call.match(/["'`]/g)?.length ?? 0) % 2 === 0

// The lines of a command go on inside a quote, those of an output after a backslash alone.
const TYPED_LINES = /(?:[^\n"'\\]+|\\[\s\S]|"[^"\\]*(?:\\[\s\S][^"\\]*)*"|'[^']*'|["'\\])+/g
const PRINTED_LINES = /(?:[^\n\\]+|\\\n|\\)+/g

// A word as a shell reads it: quoted and bare pieces with nothing between them, and a command whose output it is. A
// quote that nothing closes is a piece of its own, so what was cut inside one is still read.
const VALUE = String.raw`((?:[^\s"'\\$]+|"[^"\\]*(?:\\[\s\S][^"\\]*)*"|\$'[^'\\]*(?:\\[\s\S][^'\\]*)*'|'[^']*'|\$\([^()]*(?:\([^()]*\)[^()]*)*\)|\\[\s\S]|[$"'])+)`

// What stands where nobody gave a value: a variable or a command (in single quotes the shell reads neither, so there
// only a name in capitals is one; `${TOKEN:-abc}` gives one), a slot to fill in, a file that holds it, no letter or
// digit at all, or the words of an error, a schema or a usage text ("--token requires a value", "password: string").
const FILLED_IN = String.raw`(?:\$\{[^{}:=|?-]*(?::?\?[^{}"'?]*|:?-)?\}|\$env:\w+|\$\((?![^()]*\b(?:echo|printf)\b)(?:[^()\d]|\([^()\d]*\))*\)|\$\w+|[:/.,@-])+`
const NOT_GIVEN = [
  new RegExp(String.raw`^(?:"${FILLED_IN}"|${FILLED_IN})[^\w"']*$`),
  /^["']?\$?\{?\$?[A-Z_]*\}\}?["']?\W*$/,
  /^'?\$\{?[A-Z_][A-Z0-9_]*\}?'?\W*$/,
  /^["']?(?:<[^<>\d]*>|\[[A-Za-z .-]*\]|\{+[A-Za-z .-]*\}+|%\w+%|%[a-z])["']?\W*$/,
  /^[<[{][A-Za-z.-]*$/,
  /^\W*$/,
  /^["']?[\w./~-]*\.(?:json|ya?ml|toml|pem|key|crt|cert|p12|pfx|pub|txt|env|[cm]?[jt]sx?|py|rb|go|rs|java|kt|php|cs|html?|s?css|md)(?::\d+)*["']?\W*$/i,
  /^["'(]?(?:a|an|and|are|argument|as|authentication|be|been|boolean|bytes|can|cannot|contains|could|does|enabled|disabled|empty|error|exceeded|expected|expects|expired|expires|failed|false|field|file|flag|for|found|from|has|have|header|if|in|include|incorrect|input|int|integer|invalid|is|it|just|length|login|mismatch|missing|must|needed|needs|new|no|none|not|null|number|object|of|ok|omit|on|option|optional|or|path|please|protected|rejected|required|requires|resolving|see|set|should|string|text|than|that|the|this|to|too|true|type|undefined|unexpected|unknown|unset|use|using|value|variable|was|were|when|will|with|within|without|wrong|yes|you|your|add|check|fix|handle|refresh|remove|rename|support|update|validate|basic|bearer|oauth2?|sso|edit|same-origin)["']?\W*$/i,
]
// None of those is long, and only a short text is worth the patterns' time.
const given = (value: string) =>
  !value.startsWith(REDACTED) && (value.length > 512 || !NOT_GIVEN.some((pattern) => pattern.test(value)))

// ---- Names

const wordsOf = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

const SMELLS =
  /^(?:pw|auth|dsn|creds?|otp|totp|pin|jwt|salt|cvc|cvv|sig|sid|sess|sessid|phpsessid|jsessionid|csrf|xsrf)$|(?<!by|com|en|over|sur|tres|under)pass$|(?:ssword|pass(?:wd|phrase|code|key)|pwd|token|secret|credential|bearer|authorization|signature|cookie|(?:api|auth|access|account|client|encryption|license|master|private|secret|service|session|shared|signing|storage)key)s?\d*$/
// A `key` opens something, unless it finds something in a table, a list or a file.
const FINDS =
  /^(?:accessor|cache|column|foreign|group|host|hot|i18n|index|object|partition|primary|public|query|row|sort|unique)$/
// The key a person pressed, and gpg's options that say what to do with its own keys.
const NO_HOLDER = /(?:^|\.)(?:e|ev|evt|event)\.key$|^--(?:export|list)-(?:secret-)?(?:sub)?keys$/
// What a word before or after makes of it: a switch, a count, a kind of it.
const SWITCH =
  /^(?:allow|ask|disable|enable|has|is|max|min|missing|need|needs|no|num|require|requires|show|skip|total|use|without)$/
const ABOUT =
  /^(?:algorithm|audience|board|code|codes|count|counts|domain|down|endpoint|error|errors|event|exception|exceptions|expired?|expires|expiry|field|fields|file|frame|helper|host|index|issuer|length|limit|limits|manager|method|mode|name|path|policy|port|press|prompt|protected|provider|rate|scheme|size|sock|stdin|through|ttl|type|types|up|ur[il]|usage)$/

/** Whether a name says that it holds a secret, in any of its words. */
function smells(name: string) {
  const words = wordsOf(name)
  if (SWITCH.test(words[0] ?? "") || SOURCE_FILE.test(name) || NO_HOLDER.test(name)) return false
  return words.some((word, index) => {
    if (ABOUT.test(words[index + 1] ?? "")) return false
    // GITHUB_PAT is a personal access token, and a `pat` alone a pattern.
    if (/^(?:keys?|pat)$/.test(word))
      return (words.length > 1 || /^--?(?:key|pat)/.test(name)) && !FINDS.test(words[index - 1] ?? "")
    return SMELLS.test(word)
  })
}

// Names that hold a secret only at times: with a value of letters and digits in one, which is no word.
const HINTS =
  /(?:^|[^A-Za-z])(?:key|Key|KEY|[Ss]ession(?:_?[Ii][Dd])?|SESSION(?:_?ID)?)["']?$|[a-z](?:Key|Session(?:I[Dd])?)["']?$/
const HINTED = /["']?(?=[A-Za-z]{0,128}\d)(?=\d{0,128}[A-Za-z])[A-Za-z0-9]{6,128}["']?(?![\w.=/:-])/y

const SOURCE_FILE =
  /\.(?:[cm]?[jt]sx?|vue|svelte|astro|s?css|html?|json|mdx?|py|rb|go|rs|java|kt|swift|php|cs|sh|ps1|bat|log|pem|crt|cer|pub)["']?$/i
// Three digits are no secret ("PASS=1"), and neither is any number of them ("tokens=4096", "key_id: 12045").
const counted = (name: string, value: string) =>
  !/cv[cv]$/i.test(name) &&
  /^["']?[\d.,]{1,32}["']?\W*$/.test(value) &&
  (value.replace(/\D/g, "").length <= 3 || /tokens$|token_?id$|(?:^|[^a-z])keys?(?:[^a-z]|$)/i.test(name))

// What is not hidden is read again for the names in it. A value longer than this is hidden instead, or a text that
// repeats "PWD=/" or "tokens: {" would be read to its end from each of them.
const READ_AGAIN = 1_024

const hides = (name: string, value: string) =>
  smells(name) &&
  given(value) &&
  !counted(name, value) &&
  // The folder a shell is in.
  !(/^(?:OLD)?PWD$/.test(name) && value.startsWith("/") && value.length <= READ_AGAIN) &&
  // A usage text's "--token TOKEN".
  !(/^[A-Z_]+\W*$/.test(value) && name.toUpperCase().replace(/\W/g, "_").endsWith(value.replace(/\W/g, "")))

// ---- A value after its name

// A name with its separator: "=", ":", "=>", "+=", or "=" as an address inside an address writes it, also as code writes
// it in brackets ("headers['X-Api-Key'] = "). A path of a language ("Token::new") is none. Read from the start of the
// name alone, so a long run of letters is read once.
const NAMED =
  /(?<![\w.$%-])(["']?(?:(?!%(?:25){0,3}3D)[\w.$%-])+)((?:\[\w{0,40}\])?[\\"'`]{0,8}(?:(?<=["'`])\]|\](?=[ \t]*=>))?[ \t]*(?:=>|\+=|={1,3}|:(?!:)|%(?:25){0,3}3[AD])(?:[ \t]|\\ )*)/gi
const HAS_NAMED = /[=:]|%(?:25){0,3}3[AD]/i
const SPACED = /\b(?:access|api|encryption|license|master|private|secret|signing)[ \t]+$/i
const ABSENT = /\b(?:missing|no|without)[ \t]+$/i
const SCHEME = /["'`]?(?:basic|bearer|digest|token|apikey)(?:[ \t]|\\ )+/iy
const ESCAPED = /(\\{1,8}["'])[^\n]*?\1/y
const WHOLE = new RegExp(VALUE, "y")
const TO_QUOTE = /[^"'\n]+/y
const PHRASE = /[^\n,;}"']+/y
const SENTENCE = /[^\n,;}"']{1,512}/y
const MIX = /\b(?=[a-z]{0,64}\d)(?=\d{0,64}[a-z])[a-z0-9]{6,64}\b/i
const TO_END = /\S[^\n]*/y
// A value in JSON, whose end is no space: `{"token":"abc","error":"not allowed"}`.
const JSON_VALUE = /(?:"[^"\\\n]*(?:\\.[^"\\\n]*)*"|\d[\d.]{0,31})(?=[ \t]{0,8}(?:,[ \t]{0,8}["{[]|[}\]]))/y

function named(line: string, aside = (text: string) => text) {
  if (!HAS_NAMED.test(line)) return line
  const out: string[] = []
  const at = { copied: 0 }
  NAMED.lastIndex = 0
  for (let match = NAMED.exec(line); match; match = NAMED.exec(line)) {
    const from = NAMED.lastIndex
    const name = match[1]
    const spaced = name === "key" ? SPACED.exec(line.slice(Math.max(0, match.index - 16), match.index))?.[0] : undefined
    const called = spaced ? `${spaced.trim()}_key` : name
    const read = (pattern: RegExp, start = from) => {
      pattern.lastIndex = start
      return pattern.exec(line)?.[0]
    }
    const hide = (start: number, length: number, quote = "") => {
      out.push(line.slice(at.copied, start), quote, REDACTED, quote)
      at.copied = NAMED.lastIndex = start + length
    }
    const smelly = smells(called)
    const told = /:[ \t]+$/.test(match[2]) && (smelly || PLAINLY.test(name))
    const header = /(?:cookie2?|authorization)["']?$/i.test(name)
    const reference = smelly ? read(REFERENCE) : undefined
    const plain =
      (PLAINLY.test(name) ? read(PLAIN) : undefined) ??
      (/\bunexpected $/i.test(line.slice(Math.max(0, match.index - 12), match.index)) ? read(CHARACTER) : undefined) ??
      (told ? read(SHELL_SAYS) : undefined) ??
      (told && !header && !PHRASED.test(name) && !read(SCHEME) ? read(SENTENCE_STARTS) : undefined) ??
      (told && /^X?PASS$/.test(name) ? read(TEST) : undefined) ??
      reference
    if (plain) {
      out.push(line.slice(at.copied, match.index), aside(match[0] + plain))
      at.copied = NAMED.lastIndex = from + plain.length
      const fallback = reference && read(FALLBACK, at.copied)
      const value = fallback && read(WHOLE, at.copied + fallback.length)
      if (value && given(value)) hide(at.copied + fallback.length, value.length)
      continue
    }
    if (!smelly) {
      const value = HINTS.test(name) ? read(HINTED) : undefined
      if (value) hide(from, value.length)
      continue
    }
    // A header's: all of the line, after the scheme that says how to read it.
    if (header) {
      const scheme = read(SCHEME)
      const start = from + (scheme?.length ?? 0)
      // Digest's are quoted one by one.
      const value = (/^digest/i.test(scheme ?? "") ? undefined : read(TO_QUOTE, start)) ?? read(TO_END, start)
      // "No cookie: request to /api failed" tells of one that is not there.
      if (
        value &&
        value.length <= READ_AGAIN &&
        ABSENT.test(line.slice(Math.max(0, match.index - 10), match.index)) &&
        !/=|\S{24}/.test(value)
      )
        continue
      if (
        value &&
        ((start > from && given(value)) ||
          value.length > 512 ||
          (given(value) && (/=|\d/.test(value) || /authorization["']?$/i.test(name))))
      )
        hide(start, value.length)
      continue
    }
    const escaped = read(ESCAPED)
    if (escaped) {
      const quote = /^\\+["']/.exec(escaped)![0]
      if (hides(called, escaped.slice(quote.length, -quote.length))) hide(from, escaped.length, quote)
      continue
    }
    const callee = read(CALL) ?? read(SUBSTITUTION)
    if (callee) {
      const call = callee + line.slice(from + callee.length, from + callee.length + nesting(line, from + callee.length))
      const code = callee === "$" || DECLARED.test(line.slice(Math.max(0, match.index - 8), match.index))
      if (!code || !asks(call)) {
        hide(from, call.length)
        continue
      }
      out.push(line.slice(at.copied, match.index), aside(match[0] + call))
      at.copied = NAMED.lastIndex = from + call.length
      continue
    }
    // A list or an object under such a name is hidden whole.
    const nested = /[[{(]/.test(line[from] ?? "") && !line.startsWith(REDACTED, from)
    const whole = nested
      ? line.slice(from, from + nesting(line, from))
      : ((/^\\*["']/.test(match[2]) ? read(JSON_VALUE) : undefined) ?? read(WHOLE) ?? read(TO_END))
    if (!whole) continue
    // What closes the list or the sentence it stands in is not part of it.
    const value = nested || /^["']/.test(whole) ? whole : whole.replace(/(?<![,;)}\]])[,;)}\]]+$/, "")
    const password = /pass|pwd/i.test(name) && /:\s*$/.test(match[2]) && !/^["'\\]/.test(value)
    if (!hides(called, value) && password) {
      // "password: the hill 7oaks": words of a sentence, unless one of them is none.
      const sentence = read(SENTENCE)
      if (sentence && MIX.test(sentence)) hide(from, sentence.trimEnd().length)
      continue
    }
    if (!hides(called, value) || (nested && /tokens$/i.test(name) && numbers(value))) continue
    // A password may be several words, up to the end of what it stands in.
    const phrase = password ? read(PHRASE) : undefined
    hide(from, Math.max(value.length, phrase?.trimEnd().length ?? 0))
  }
  return out.join("") + line.slice(at.copied)
}

// "tokens: { prompt: 12, completion: 30 }"
const numbers = (list: string) =>
  list.length <= READ_AGAIN && !/[a-z]/i.test(list.replace(/["']?\b\w{1,40}["']?\s{0,8}:/g, ""))

/** How long the list, the object or the arguments are that open at `from`. */
function nesting(text: string, from: number) {
  const at = { depth: 0, quote: "" }
  for (let index = from; index < text.length; index++) {
    const char = text[index]
    if (char === "\\") index++
    else if (at.quote) at.quote = char === at.quote ? "" : at.quote
    else if (/["'`]/.test(char)) at.quote = char
    else if (/[[{(]/.test(char)) at.depth++
    else if (/[\]})]/.test(char) && --at.depth <= 0) return index + 1 - from
  }
  return text.length - from
}

// ---- A value on the lines under its name

const OPENS = /^([ \t]*(?:- )?)["']?([\w.-]{1,128})["']?[ \t]*[:=][ \t]*(?:[|>][-+]?|[[{]|"""|''')?[ \t]*$/

/** YAML's `password: |`, a list or an object that goes on: what is set in under such a name is hidden line by line. */
function blocks(text: string) {
  if (!text.includes("\n")) return text
  // A Kubernetes secret names its values freely.
  const secret = /^[ \t]*["']?kind["']?:[ \t]*["']?Secret\b/m.test(text)
  const at = { indent: -1, next: false }
  return text
    .split("\n")
    .map((line) => {
      const indent = line.length - line.trimStart().length
      // "Token created:" and the token alone on the next line.
      if (at.next && line.trim() !== "") {
        at.next = false
        if (/^\s*(?=\S{0,256}\d)\S{6,}\s*$/.test(line)) return line.replace(/\S+/, REDACTED)
      }
      if (at.indent >= 0 && (line.trim() === "" || indent > at.indent))
        return line.replace(/\S.*$/, (rest) => (given(rest.trim()) ? REDACTED : rest))
      at.indent = -1
      if (line.length < 512 && /\b(?:pass(?:word|phrase|code)|token|secret|key|code)\b.*:\s*$/i.test(line))
        at.next = true
      const open = OPENS.exec(line)
      if (open && (smells(open[2]) || (secret && /^(?:data|stringData)$/.test(open[2])))) at.indent = open[1].length
      return line
    })
    .join("\n")
}

// ---- A value by its place

// Of each pattern, the first group is what comes before the secret and the second is the secret. An option that only
// some programs take a secret with is read on their lines alone (`of`), and what a printed text says as often of
// something else on typed lines alone (`typed`). `of` is also the sign without which a rule finds nothing: a quick look
// for it spares a long line the search at every place.
type Rule = { readonly of?: RegExp; readonly typed?: boolean; readonly secret: RegExp }

const after = (before: string, flags = "g") => new RegExp(`(${before})${VALUE}`, flags)
// `-u name:secret`, quoted whole, in parts or not at all.
const account = (option: string): readonly RegExp[] => [
  new RegExp(String.raw`(\s${option}(?:\s+|=)?"[^\s:"]+:)((?:\\[\s\S]|[^"\\])+)`, "g"),
  new RegExp(String.raw`(\s${option}(?:\s+|=)?'[^\s:']+:)([^']+)`, "g"),
  after(String.raw`\s${option}(?:\s+|=)?(?:"[^\s:"]+"|'[^\s:']+'|[^\s:"']+):`),
]

const PLACED: readonly Rule[] = [
  ...account(String.raw`(?:-[A-Za-z]{0,16}?u|--user|-U|--proxy-user)`).map((secret) => ({
    of: /\b(?:curl|curlie|wget)\b/,
    secret,
  })),
  ...account(String.raw`(?:-a|--auth)`).map((secret) => ({ of: /\b(?:https?|xhs?)\s/, secret })),
  { of: /\bcurl\b/, secret: after(String.raw`\s(?:-b|--cookie)(?:\s+|=)?(?=["']?[^\s"'=]+=)`) },
  // `mysql -psecret`: after a space, the next word is the database.
  { of: /\b(?:mysql|mariadb)/, secret: after(String.raw`\s-p(?!\d+:\d+)`) },
  { of: /\bsshpass\b/, secret: after(String.raw`\bsshpass\s+-p\s*`) },
  { of: /^(?=.*\b(?:docker|podman|nerdctl|helm|oras)\b).*\slogin\b/s, secret: after(String.raw`\s-p(?:\s*|=)`) },
  // The same as the arguments of a call.
  { of: /\b(?:mysql|mariadb|sshpass|7z|unrar|rar)/, secret: /(["']-p)([^"'\n]+)/g },
  {
    of: /\b(?:sshpass|mongo|login|redis-cli|zip|sqlcmd|ldap)/,
    secret: /(["']-[apPw]["'],\s*["'])([^"'\n]+)/g,
  },
  { of: /\bredis-cli\b/, secret: after(String.raw`\s(?:-a|(?:auth|AUTH)(?:\s+default)?|requirepass)\s+`) },
  { of: /\b(?:mongo\w*|az\s+login)\b/, secret: after(String.raw`\s-p(?:\s+|=)`) },
  { of: /\b(?:7z[arz]?|unrar|rar)\s/, secret: after(String.raw`\s-p`) },
  // Never the port of an scp on the same line.
  { of: /\b(?:zip|unzip|sqlcmd|bcp)\s/, secret: after(String.raw`\s-P\s*(?!\d{1,5}(?:\s|$))`) },
  { of: /\bssh-keygen\b/, secret: after(String.raw`\s-[NP]\s+`) },
  { of: /\bldap[a-z]+\s/, secret: after(String.raw`\s-w\s*`) },
  { of: /\bsmbclient\b/, secret: /(\s-U\s*["']?[^\s%"']+%)([^\s"']+)/g },
  { of: /\bvercel\s/, secret: after(String.raw`\s-t\s+`) },
  { of: /\bopenssl\s/, secret: after(String.raw`\s-k\s+`) },
  { of: /\bopenssl\s/, secret: /(\bpass:)([^\s"']+)/g },
  {
    of: /^\s*(?:npx\s+|sudo\s+)?(?:cqlsh|eas|expo|psexec|security|twine)\s/,
    typed: true,
    secret: after(String.raw`\s-[pPw]\s+(?!-|\d{1,5}(?:\s|$))`),
  },
  { of: /\bhtpasswd\s/, secret: after(String.raw`\s-\w{0,8}b\w{0,8}\s+\S+\s+\S+\s+`) },
  { of: /\bgh\s+secret\s+set\b/, secret: after(String.raw`\s(?:-b|--body)(?:\s+|=)?`) },
  // What a store of secrets is given, whatever it is called there.
  {
    of: /\b(?:secrets?\s+(?:set|put|create|add)|create\s+secret|vault\s+(?:kv\s+put|write))\b/,
    secret: after(String.raw`(?<![\w.-])[\w.-]{1,128}=`),
  },
  {
    typed: true,
    secret: after(
      // `vercel env add NAME production` names where it is for, and asks for the value.
      String.raw`\b(?:secrets?\s+(?:put|set)|env\s+add)\s+["']?[\w.:-]+["']?\s+(?!-|(?:production|preview|development|staging)(?:\s|$))`,
    ),
  },
  {
    typed: true,
    secret: after(
      String.raw`\b(?:(?:vault|cargo|wandb)\s+login|bw\s+unlock|bw\s+login\s+\S+|snyk\s+auth|ngrok\s+authtoken|nuget\s+setapikey)\s+(?!-)`,
    ),
  },
  { of: /\bsecrets?\s|\bSecureString\b/, typed: true, secret: after(String.raw`\s--value(?:\s+|=)`) },
  { secret: after(String.raw`\b[Cc]onvert[Tt]o-[Ss]ecure[Ss]tring\s+(?:-[Ss]tring\s+)?(?!-)`) },
  { secret: after(String.raw`\blogin\s+\S{1,256}\s+password\s+`) },
  // Written into a program that reads its password there, or into a file that keeps one.
  {
    of: /\bsudo\s[^\n|]{0,64}-\w{0,8}S\b|-stdin\b|--with-token\b|\bchpasswd\b|>{1,2}\s*\S{0,256}(?:token|secret|passw|credential|netrc|pgpass)/i,
    typed: true,
    secret: /(\b(?:echo|printf)\s+(?:-\w+\s+){0,4})((?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\|>]|["'])+)/g,
  },
  { of: /-stdin|-S\b|token|passw|secret/i, typed: true, secret: after(String.raw`<<<\s*`) },
  // SQL's, also as a database's error quotes it, and the same as a call.
  { secret: /(\b(?:password|identified\s{1,8}(?:with\s{1,8}\S{1,64}\s{1,8})?by)\s{1,8}["'])([^"'\n]+)/gi },
  { secret: /(\bpassword\s{0,8}\(\s{0,8}["'])(?=[^"'\n]{0,256}\d)([^"'\n]+)/gi },
  // Go's address of a MySQL database.
  { of: /@(?:tcp|unix)\(/, secret: /((?<![\w.-])[\w.-]{1,64}:)([^\s:@"'/]{1,256})(?=@(?:tcp|unix)\()/g },
  // A row of a password file and of a cookie jar.
  { secret: /^([^\s:]{1,256}:(?:\d{2,5}|\*):[^\s:]{1,256}:[^\s:]{1,256}:)(\S+)$/g },
  { secret: /(\b(?:TRUE|FALSE)\s+\/\S{0,256}\s+(?:TRUE|FALSE)\s+\d{1,16}\s+\S{1,256}\s+)(\S[^\n]*)/g },
  // An address: a password, also one with a slash or an "@" in it, and a name that stands alone where a token would.
  {
    secret: /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/@:"'<>[]{0,256}:)(?!\d{1,5}(?:[/?#\s"'<>]|$))([^\s"'<>]{1,256})(?=@)/gi,
  },
  { secret: /(\bhttps?:\/\/)(?!(?:git|hg|svn)@)([^\s:/@?#"'<>]{1,256})(?=@)/gi },
  { secret: /(\b[a-z][a-z0-9+.-]{0,31}:\/\/)(?=[^\s:/@?#"'<>]{0,256}\d)([^\s:/@?#"'<>]{12,256})(?=@)/gi },
  {
    secret:
      /(\bhttps?:\/\/(?:hooks\.[^\s"'<>/]{1,256}\/|[^\s"'<>]{1,256}?\/(?:webhooks?|reset|reset-password|invites?|verify|confirm|magic|share)\/))([^\s"'<>]{12,})/gi,
  },
  { secret: /(\bcookie\b[^\n{]{0,16}\{[^\n}]{0,256}?\bvalue["']?\s{0,8}:\s{0,8}["'])([^"'\n]+)/gi },
  // One cookie of a list, known by what stands after it.
  {
    of: /;\s{0,8}(?:path|domain|expires|max-age|secure|httponly|samesite)\b/i,
    secret:
      /((?<![\w.-])[\w.-]{1,128}=)([^\s;,"'=]+={0,2})(?=;\s{0,8}(?:path|domain|expires|max-age|secure|httponly|samesite)\b)/gi,
  },
  { secret: /([?&](?:key|code|state|ticket|nonce)=)(?=[^\s?&"'#]{0,256}\d)([^\s?&"'#]{6,})/gi },
  { secret: /(\bBearer\s+)(?=[^\s"']{0,256}\d)([^\s"']{6,})/gi },
  { secret: /(\bcode["']?\s{0,8}[:=]\s{0,8}["']?)(\d{6})(?!\d)/gi },
  // "Your token is: …", "one-time code: …", "code 482913".
  {
    secret:
      /(\b(?:password|passphrase|secret|code|(?:token|key)(?!\s+[^\n:=]{1,64}:\s+[\d.,]{1,32}(?:\s|$)))\s+(?:is:?|[^\n:=]{1,64}:)\s+)(?=[^\s]{0,256}\d)(\S{4,})/gi,
  },
  // "Invalid token abc12def34": letters with two digits among them, which no word of a sentence has.
  {
    secret:
      /(\b(?:password|passphrase|passcode|token|secret|api[ _-]?key|access[ _-]?key)\s{1,8}["'`(]{0,2})(?=[a-z]{0,128}\d[a-z]{0,128}\d|\d[a-z]{0,128}\d)(?=\d{0,128}[a-z])([a-z0-9_]{8,128})(?![\w./:=(-])/gi,
  },
  { secret: /(\b(?:one-time|verification|device|user|login|security)\s+code:?\s+)([^\s"',;]{4,16})/gi },
]

// Where the name stands beside its value with no separator between them: an option, the arguments of a call as an error
// prints them, a setting and its value, the row of a table, a tag and its text, a pair of a name and a value.
// In a printed table of options, a plain word after two spaces describes it ("--password  prompt for a password").
const BESIDE: readonly (Rule & { readonly digit?: boolean; readonly option?: boolean })[] = [
  {
    option: true,
    of: /-[\w.-]/,
    secret: new RegExp(String.raw`((?<![\w-])(--?[\w.-]{2,128})(?:[ \t]|\\\n)+)(?!--|-\w(?!\w))${VALUE}`, "g"),
  },
  { secret: /(["'`]--?([\w.-]{2,128})["'`],\s*["'`])(?!-)([^"'`\n]+)/g },
  // "headers.set('X-Api-Key', 'abc1')", "[('password', 'abc1')]": the next name of a list has seldom a digit.
  { digit: true, secret: /(["'`]([A-Za-z][\w.:-]{1,128})["'`],\s{0,8}["'`])([^"'`\n]{6,})/g },
  {
    typed: true,
    secret: new RegExp(
      String.raw`((?<![\w-])(?:config|configure|config:set|set|setenv)[ \t]+(?:set[ \t]+)?(?:-[\w-]+[ \t]+)*([\w./:@-]{1,256})[ \t]+)${VALUE}`,
      "g",
    ),
  },
  {
    digit: true,
    of: /[ \t]{2}|[|│]/,
    secret: /((?<![\w.$/-])([A-Za-z][\w.-]{1,128})(?:[ \t]{2,}|[ \t]*[|│][ \t]*))([^\s|│]+)/g,
  },
  // "accessToken X": a name of several words, which prose has none of.
  {
    digit: true,
    of: /\d/,
    secret:
      /((?<![\w.$-])((?=[\w.-]*(?:[a-z][A-Z]|\w[-_.]\w))[A-Za-z][\w.-]{1,128})[ \t])([^\s"'`,;:=()[\]{}<>|│]{6,})/g,
  },
  { secret: /(<([\w:.-]{1,128})(?:\s[^<>\n]{0,256})?>)([^<>\n]+)(?=<\/)/g },
  {
    secret:
      /(\b(?:key|name)["']?\s{0,8}[:=]\s{0,8}["']([\w:.-]{1,128})["'],?\s{1,8}["']?value["']?\s{0,8}[:=]\s{0,8}["'])([^"'\n]+)/gi,
  },
]
const ACCOUNTS = /(["'](?:-u|--user|-U|--proxy-user|-a|--auth)["'],\s*["'][^\s:"',\d][^\s:"',]{0,256}:)([^"'\n]+)/g
const VALUE_FIRST =
  /(\bvalue["']?\s{0,8}[:=]\s{0,8}["'])([^"'\n]{1,512})(?=["'],?\s{1,8}["']?(?:key|name)["']?\s{0,8}[:=]\s{0,8}["']([\w:.-]{1,128})["'])/gi

function placed(line: string, typed: boolean) {
  const reads = (item: Rule) => (typed || !item.typed) && (!item.of || item.of.test(line))
  const beside = BESIDE.filter(reads).reduce(
    (out, item) =>
      replaced(out, item.secret, (before, name, value) => {
        const plain = item.digit || (item.option && !typed && /[ \t]{2}$/.test(before))
        return hides(name, value) && (!plain || /\d/.test(value))
      }),
    line,
  )
  return PLACED.filter(reads)
    .reduce(
      (out, item) =>
        out.replace(item.secret, (match, before: string, value: string) =>
          given(value) ? `${before}${REDACTED}` : match,
        ),
      beside,
    )
    .replace(ACCOUNTS, (_, before: string) => `${before}${REDACTED}`)
    .replace(VALUE_FIRST, (match, before: string, value: string, name: string) =>
      hides(name, value) ? `${before}${REDACTED}` : match,
    )
}

/**
 * Hides each value `pattern` finds beside a name that `secret` says yes to. Otherwise the value is read again as a name
 * of its own: of "-genkey -storepass abc" the second option has the secret.
 */
function replaced(text: string, pattern: RegExp, secret: (before: string, name: string, value: string) => boolean) {
  const out: string[] = []
  const at = { copied: 0 }
  pattern.lastIndex = 0
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const from = match.index + match[1].length
    if (!secret(match[1], match[2], match[3])) {
      pattern.lastIndex = from - 1
      continue
    }
    out.push(text.slice(at.copied, from), REDACTED)
    at.copied = pattern.lastIndex
  }
  return out.join("") + text.slice(at.copied)
}

// ---- A value by its look

// The environment's secrets by the names BrainScan reads, also where they have others: PGPASSWORD, or DATABASE_URL with
// a password in its address. A path is none ("SSH_KEY=/home/me/.ssh/id"). An address and a header write them otherwise.
function known(env: Env): Env {
  return Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) => {
      if (!value) return []
      const secret = smells(name) && !/^(?:~|[A-Za-z]:)?[\\/]/.test(value)
      const password = /^[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]*:([^\s@]+)@/i.exec(value)?.[1]
      return [
        [name, value],
        ...(secret
          ? [
              [`${name}_SECRET`, value],
              [`${name}_ENCODED_SECRET`, encodeURIComponent(value)],
              [`${name}_BASE64_SECRET`, Buffer.from(value).toString("base64").replace(/=+$/, "")],
            ]
          : []),
        ...(password ? [[`${name}_PASSWORD`, password]] : []),
      ]
    }),
  )
}

// The environment's secrets that are too short for BrainScan. One that could be a word ("postgres") is not looked for.
const short = (env: Env) =>
  Object.entries(env).flatMap(([name, value]) =>
    value &&
    value.length >= 6 &&
    value.length < 12 &&
    /[a-z]/i.test(value) &&
    /[^a-z]/i.test(value) &&
    hides(name, value)
      ? [value]
      : [],
  )

// Tokens of services that BrainScan has no shape for, and those it has that a program broke over lines. A digit is looked
// for near the start alone, so a long run of such starts ("sk-sk-sk-") is read once.
const SHAPES =
  /\beyJ[\w-]{10,}(?:\.[\w-]*){0,2}(?:\n(?=[\w.-]{0,256}\d)[\w.-]{6,}(?=\n|$))*|\b(?:gh[a-z]_|github_pat_|gl[a-z]{2,5}-|npm_|hf_|sk[-_]|xox[a-z]-)(?=[\w-]{0,256}\d)[\w-]{12,}(?:\n(?=[\w-]{0,256}\d)[\w-]{6,}(?=\n|$))?|\b(?:AGE-SECRET-KEY-1[0-9A-Z]{20,}|xapp-\d-[\w-]{10,}|SG\.[\w-]{16,}\.[\w-]{16,}|whsec_[\w+/=-]{16,}|ya29\.[\w.-]{16,}|dckr_[a-z]{3}_[\w-]{20,}|hv[bsr]\.[\w-]{16,}|(?:nfp|sbp|lin_api|shp[a-z]{2}|dop_v1|pypi)[_-][\w-]{20,}|ASIA[0-9A-Z]{16})|\b1\/\/0[\w-]{20,}/g

// Random letters in base64, which BrainScan leaves alone where slashes cut them into what could be the words of a path.
// In random text most letters are of another kind than the one before (capital, small, digit or sign), in words few.
const RANDOM = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{32,}={0,2}/g
function random(run: string) {
  // Hex is a commit as often as a key, which BrainScan tells by the words beside it.
  if (/^[0-9a-f]+$/i.test(run)) return false
  const kinds = run.replace(/[A-Z]/g, "A").replace(/[a-z]/g, "a").replace(/\d/g, "0")
  const changes = Array.from(kinds).filter((kind, index) => index > 0 && kind !== kinds[index - 1]).length
  return changes >= run.length * 0.4
}

// The same without a slash, from a length no word or name has that mixes letters and digits like this. Not in a file name.
const MIXED = /(?<![\w.+/-])[A-Za-z0-9]{24,31}(?![\w+/=-]|\.\w)/g

// A shorter one that is alone on its line, where a program prints what it was asked for.
const ALONE = /^[ \t]*([\w+/.-]{12,64}={0,2})[ \t]*$/gm
const mixes = (run: string) => /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run)

// The number of a payment card: its length, how it begins and its check digit.
const CARD = /(?<![\w.-])[2-6]\d{3}([ -]?)\d{4}\1\d{4}\1\d{1,7}(?![\w.-])/g
const card = (run: string) =>
  Array.from(run.replace(/\D/g, ""))
    .toReversed()
    .map((digit, index) => Number(digit) * (index % 2 ? 2 : 1))
    .reduce((sum, value) => sum + (value > 9 ? value - 9 : value), 0) %
    10 ===
  0

// The lines of a private key that BrainScan does not take for one: its start or its end is missing, or a number, a file
// name or a mark stands before each line. Its last line may be of any length.
const KEY_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/
const KEY_LINE = /(?<![A-Za-z0-9+/=])([A-Za-z0-9+/]+)={0,2}(?=[^A-Za-z0-9+/=]*$)/
function keys(text: string) {
  if (!KEY_END.test(text)) return text
  const lines = text.split("\n")
  // How many lines of a key were read, going up from its end.
  const read = { count: 0 }
  for (const index of lines.keys().toArray().reverse()) {
    const line = lines[index]
    if (KEY_END.test(line)) {
      read.count = 1
      continue
    }
    const run = read.count === 0 ? undefined : KEY_LINE.exec(line)?.[1]
    if (!run || line.includes("-----BEGIN") || (read.count > 1 && run.length < 16)) {
      read.count = 0
      continue
    }
    lines[index] = line.replace(KEY_LINE, REDACTED)
    read.count += 1
  }
  return lines.join("\n")
}
