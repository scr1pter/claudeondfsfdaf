export * as CommandFailure from "./command-failure"

import path from "node:path"
import { BrainScan } from "../brain/scan"
import { REDACTED } from "../review/redact"
import { VisibleText } from "./visible-text"

// What Vector tells about a command that failed in the user's terminal: whether it did, which command it was, and the
// end of its output as text, with what looks like a secret masked.

/** The most lines of output a failure is given with. */
export const LINES = 50
const LINE_CHARS = 1_000
const OUTPUT_CHARS = 16_000

// The raw output that is read. A command that printed more is read from its end.
const RAW_CHARS = 256 * 1024
// Secrets are masked in more than is kept, so one that starts above the first kept line or runs past the end of a cut
// line is still whole when it is looked for.
const SCANNED_LINES = 400
const SCANNED_LINE_CHARS = 4_000

// Not failures: success, Ctrl+C (130, and STATUS_CONTROL_C_EXIT on Windows), a closed pipe (141), and a job that was
// stopped, by Ctrl+Z or for reading the terminal in the background (128 plus SIGSTOP, SIGTSTP, SIGTTIN or SIGTTOU, whose
// numbers differ between Linux and macOS).
const NOT_FAILURES = new Set([0, 130, 141, 145, 146, 147, 148, 149, 150, -1073741510, 3221225786])

const ALTERNATE = /\x1b\[\?(?:1049|1047|47)([hl])/
// What zsh prints before a prompt: a mark for a last line without a line break, and spaces to move past it. The
// prompt's own output follows it.
const ZSH_PROMPT = /\x1b\[1m\x1b\[7m[%#]\x1b\[27m\x1b\[1m\x1b\[0m +\r \r/g

const SHELL = /^(?:bash|dash|fish|ksh|nu|powershell|pwsh|sh|zsh)$/
// ssh options that take the word after them.
const SSH_VALUE = /^-[A-Za-z]*[BbcDEeFIiJLlmOopQRSWw]$/

export function failed(command: string, exitCode: number) {
  return !NOT_FAILURES.has(exitCode) && !mirrored(command, exitCode)
}

// A shell the user worked in ends with the code of the last command they ran there, which says nothing about the shell:
// `bash`, `sudo -i`, `su`, `ssh host`. ssh's own failure to connect is 255.
function mirrored(command: string, exitCode: number): boolean {
  if (/[;&|\n`]|\$\(/.test(command)) return false
  const words = command
    .trim()
    .split(/\s+/)
    .filter((word, index, all) => index > 0 || all.length === 1 || !/^\w+=/.test(word))
  const name = path.posix.basename(words[0] ?? "").replace(/\.exe$/i, "")
  const rest = words.slice(1)
  if (name === "exec" || name === "command") return mirrored(rest.join(" "), exitCode)
  if (name === "sudo") {
    if (rest.some((word) => /^(?:-[A-Za-z]*[is]|--login|--shell)$/.test(word)))
      return rest.every((word) => /^-/.test(word))
    return rest.length > 0 && mirrored(rest.join(" "), exitCode)
  }
  if (name === "su") return !rest.some((word) => /^(?:-c|--command)/.test(word))
  if (SHELL.test(name)) return rest.every((word) => word.startsWith("-") && !/^-[a-z]*c/i.test(word))
  if (name !== "ssh" || exitCode === 255) return false
  return rest.filter((word, index) => !word.startsWith("-") && !SSH_VALUE.test(rest[index - 1] ?? "")).length === 1
}

/**
 * The command a shell named, for people to read. A shell that is not sure names the last command in its history, which is
 * another one when this command was not saved (a leading space). `prompt` is the output from the prompt to the
 * command's start, where the command is as it was typed: unless it shows the same command, the name is left out.
 */
export function command(input: { command: string; sure: boolean; prompt: string; size: VisibleText.Size; env: Env }) {
  const text = input.command.trim()
  if (!text) return ""
  if (!input.sure && !typed(text, VisibleText.lines(input.prompt, input.size))) return ""
  return masked(BrainScan.stripHidden(text), input.env, true)
}

function typed(command: string, screen: string[]) {
  return screen.some((line) => {
    if (!line.endsWith(command)) return false
    const before = line.slice(0, line.length - command.length)
    // The end of a longer command line is not the command.
    return /(?:^|\s)$/.test(before) && !/(?:[;|&({!]|\b(?:do|else|env|exec|sudo|then|time))\s*$/.test(before)
  })
}

export type Env = Record<string, string | undefined>
export type Output = { readonly output: string; readonly truncated: boolean }

/** The end of a command's output as the terminal shows it, from the raw output between its start and its end. */
export function output(raw: string, size: VisibleText.Size, env: Env): Output {
  const whole = raw.slice(0, [...raw.matchAll(ZSH_PROMPT)].at(-1)?.index)
  const lines = VisibleText.lines(tail(whole), size)
  const scanned = masked(
    lines
      .slice(-SCANNED_LINES)
      .map((line) => BrainScan.stripHidden(line).slice(0, SCANNED_LINE_CHARS))
      .join("\n"),
    env,
  ).split("\n")
  const last = scanned
    .slice(-LINES)
    .map((line) => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS).replace(/[\ud800-\udbff]$/, "")}…` : line))
  // From the end, the lines that fit.
  const fitting = last.toReversed().reduce(
    (kept, line) => {
      if (kept.full || kept.size + line.length + 1 > OUTPUT_CHARS) return { ...kept, full: true }
      return { lines: [line, ...kept.lines], size: kept.size + line.length + 1, full: false }
    },
    { lines: [] as string[], size: 0, full: false },
  )
  return {
    output: fitting.lines.join("\n"),
    truncated: whole.length > RAW_CHARS || lines.length > SCANNED_LINES || scanned.length > fitting.lines.length,
  }
}

// The end of a long output, from the start of a line and never from inside a full-screen program's screen.
function tail(raw: string) {
  if (raw.length <= RAW_CHARS) return raw
  const cut = raw.slice(-RAW_CHARS)
  const first = ALTERNATE.exec(cut)
  if (first?.[1] === "l") return cut.slice(first.index)
  const lines = cut.slice(cut.indexOf("\n") + 1)
  // Nothing after it: the output is one line longer than what is read.
  return lines.trim() ? lines : cut
}

// Reads the text as command output, which names keys and tokens far more often than it gives them: values that their
// shape, their name or the terminal's own environment give away, and long mixed runs, which are as likely a key as a
// checksum and are no use to a reader either way.
function masked(text: string, env: Env, typed = false) {
  const named = BrainScan.named(keys(passed(text, typed)), env, { code: true }).text
  const mixed = named.replace(RANDOM, (run) => (random(run) ? REDACTED : run))
  return (
    BrainScan.secrets(mixed, {}, { code: true })
      // Of a path, only the parts that are as long: the rest is where to look.
      .flatMap((item) => item.value.split("/"))
      .filter((value) => value.length >= 32)
      .toSorted((a, b) => b.length - a.length)
      .reduce((out, value) => out.replaceAll(value, REDACTED), mixed)
  )
}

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

// Secrets as a command line or an HTTP client's log gives them, which memories and code seldom do. Of each pattern, the
// first group is what comes before the secret and the second is the secret. An option that only some programs take a
// secret with is read on their lines alone (`of`), a line that a backslash or an open quote carries on being one with
// the next.

// A word as a shell reads it: quoted and bare pieces with nothing between them, and a command whose output it is. A
// quote that nothing closes is a piece of its own, so a command that was cut inside one is still read.
const piece = (bare: string) =>
  String.raw`"(?:\\[\s\S]|[^"\\])*"|\$'(?:\\[\s\S]|[^'\\])*'|'[^']*'|\$\((?:[^()]|\([^()]*\))*\)|\\[\s\S]|${bare}|["']`
const VALUE = `((?:${piece(String.raw`[^\s"'\\]`)})+)`
// A value given to a name ends where a shell, an address or a list would end it.
const ASSIGNED = `((?:${piece(String.raw`[^\s"'\\;&|,]`)})+)`

// Names of a secret. "key" alone names a file, a column or a place in a list as well, so only a kind of key is one.
const KEY = String.raw`(?:api|access|secret|private|account|encryption|signing|license|master|shared|storage|session)[_-]?(?:access[_-]?)?key(?:[_-]?base)?`
const NAME = String.raw`(?:pass(?:word|wd|phrase|code)|pwd|secret|token|credential|bearer|jwt|${KEY})`
// An environment variable that ends in _KEY, but for the keys of tables, caches and lists.
const VARIABLE_KEY = String.raw`(?!(?:[A-Z0-9_]*_)?(?:PRIMARY|FOREIGN|PUBLIC|UNIQUE|SORT|PARTITION|CACHE|GROUP|HOST|ROW|INDEX)_KEY)[A-Z][A-Z0-9_]*_KEY`
// Several secrets, and never a number of them ("max_tokens=4096").
const NOT_COUNTED = String.raw`(?!["']?\d{1,9}\b)`
const OPTION = String.raw`--?[\w-]{0,64}?(?:${NAME}|(?<!by|com)pass)`
const CURL = /\bcurl\b/
// `typed` reads only what the user typed: in what a program printed, the same words are as often a sentence.
type Rule = { readonly of?: RegExp; readonly typed?: boolean; readonly secret: RegExp }

// `-u name:secret`, quoted whole, in parts or not at all.
const account = (option: string): readonly RegExp[] => [
  new RegExp(String.raw`(\s${option}(?:\s+|=)?"[^\s:"]+:)((?:\\[\s\S]|[^"\\])+)`, "g"),
  new RegExp(String.raw`(\s${option}(?:\s+|=)?'[^\s:']+:)([^']+)`, "g"),
  new RegExp(String.raw`(\s${option}(?:\s+|=)?(?:"[^\s:"]+"|'[^\s:']+'|[^\s:"']+):)${VALUE}`, "g"),
]

const PASSED: readonly Rule[] = [
  { secret: new RegExp(String.raw`((?<![\w.$-])[\w.-]{0,128}?${NAME}\+?=)${ASSIGNED}`, "gi") },
  { secret: new RegExp(String.raw`((?<![\w.$-])[\w.-]{0,128}?${NAME}s\+?=)${NOT_COUNTED}${VALUE}`, "gi") },
  { secret: new RegExp(String.raw`((?<![\w.$-])${VARIABLE_KEY}=)${ASSIGNED}`, "g") },
  { secret: new RegExp(String.raw`((?<![\w.$-])(?:\w{0,128}_)?(?:auth|creds)=)(?=[^\s=]*\d)${ASSIGNED}`, "gi") },
  // After a colon the value may be a word of a sentence or a schema, so only one with a digit is a key.
  { secret: new RegExp(String.raw`((?<![\w.$-])${VARIABLE_KEY}["']?:\s+)(?=[^\s,;]*\d)${ASSIGNED}`, "g") },
  { secret: new RegExp(String.raw`((?<![\w.$-])[\w.-]{0,128}?${KEY}["']?:\s+)(?=[^\s,;]*\d)${ASSIGNED}`, "gi") },
  { secret: new RegExp(String.raw`((?:^|\s)${OPTION}(?:\s|\\\n)+)(?!-)${VALUE}`, "gi") },
  { secret: new RegExp(String.raw`((?:^|\s)${OPTION}s(?:\s|\\\n)+)(?!-)${NOT_COUNTED}${VALUE}`, "gi") },
  { secret: /((?:^|\s)--(?:[\w-]{1,64}-)?(?:pin|otp|totp)(?:\s+|=))(\d{4,8})(?!\S)/g },
  ...account(String.raw`(?:-[A-Za-z]{0,16}?u|--user|-U|--proxy-user)`).map((secret) => ({ of: CURL, secret })),
  { of: CURL, secret: new RegExp(String.raw`(\s(?:-b|--cookie)(?:\s+|=)?)(?=["']?[^\s"'=]+=)${VALUE}`, "g") },
  // `mysql -psecret`: after a space, the next word is the database.
  { of: /\b(?:mysql|mariadb)/, secret: new RegExp(String.raw`(\s-p)(?!\d+:\d+)${VALUE}`, "g") },
  { of: /\bsshpass\b/, secret: new RegExp(String.raw`(\bsshpass\s+-p\s*)${VALUE}`, "g") },
  {
    of: /^(?=.*\b(?:docker|podman|nerdctl|helm|oras)\b).*\slogin\b/s,
    secret: new RegExp(String.raw`(\s-p(?:\s*|=))${VALUE}`, "g"),
  },
  { of: /\bredis-cli\b/, secret: new RegExp(String.raw`(\s-a\s+)${VALUE}`, "g") },
  { of: /\b(?:mongo\w*|az\s+login)\b/, secret: new RegExp(String.raw`(\s-p(?:\s+|=))${VALUE}`, "g") },
  { of: /\b7z[arz]?\s/, secret: new RegExp(String.raw`(\s-p)${VALUE}`, "g") },
  // Never the port of an scp on the same line.
  { of: /\b(?:zip|unzip|sqlcmd|bcp)\s/, secret: new RegExp(String.raw`(\s-P\s*)(?!\d{1,5}(?:\s|$))${VALUE}`, "g") },
  { of: /\bssh-keygen\b/, secret: new RegExp(String.raw`(\s-[NP]\s+)${VALUE}`, "g") },
  { of: /\bldap[a-z]+\s/, secret: new RegExp(String.raw`(\s-w\s*)${VALUE}`, "g") },
  { of: /\bsmbclient\b/, secret: /(\s-U\s*["']?[^\s%"']+%)([^\s"']+)/g },
  { of: /\bvercel\s/, secret: new RegExp(String.raw`(\s-t\s+)${VALUE}`, "g") },
  { of: /\bgh\s+secret\s+set\b/, secret: new RegExp(String.raw`(\s(?:-b|--body)(?:\s+|=)?)${VALUE}`, "g") },
  ...account(String.raw`(?:-a|--auth)`).map((secret) => ({ of: /\b(?:https?|xh)\s/, secret })),
  // A setting named after a secret, with its value as the next word.
  {
    typed: true,
    secret: new RegExp(
      String.raw`((?:^|[\s;&|])(?:(?:config|configure)(?::set|[^\S\n]+set)?|set|setenv)[^\S\n]+(?:-[\w-]+[^\S\n]+)*[\w./:@-]{0,128}?${NAME}[^\S\n]+)${VALUE}`,
      "gi",
    ),
  },
  { secret: new RegExp(String.raw`(\blogin\s+\S{1,256}\s+password\s+)${VALUE}`, "g") },
  // Written into a program that reads its password there.
  {
    typed: true,
    secret: new RegExp(
      String.raw`(\b(?:echo|printf)\s+(?:-\w+\s+)*)${ASSIGNED}(?=\s*\|[^\n]{0,256}(?:\ssudo\s[^\n|]{0,64}-S\b|-stdin\b|--with-token\b|\bchpasswd\b))`,
      "g",
    ),
  },
  { typed: true, secret: new RegExp(String.raw`((?:-stdin|--with-token|-S)\b[^\n;|<]{0,256}<<<\s*)${VALUE}`, "g") },
  // Any header of a request that is named after a secret.
  {
    of: /\s(?:-H|--header)/,
    typed: true,
    secret:
      /((?<![\w-])[\w-]{0,64}?(?:auth|authorization|key|token|secret|session|signature):(?!(?:\s|\\ )*(?:basic|bearer|digest|token|apikey)\b)(?:\s|\\ )*)([^\s"'\\](?:\\ |[^\s"'])*)/gi,
  },
  // An address: a password with no user name ("redis://:secret@host"), a token in the user name's place, and what signs
  // or opens it in its query. "https://git@host" and "?key=value" give none.
  { secret: /(\b[a-z][a-z0-9+.-]{0,31}:\/\/:)([^\s/@]+)(?=@)/gi },
  { secret: /(\bhttps?:\/\/)(?=[^\s:/@?#]*(?:\d|[^\s:/@?#]{20}))([^\s:/@?#]{8,})(?=@)/gi },
  {
    secret: /([?&](?:[\w-]{0,64}[_-])?(?:key|sig|signature|auth|code|credential)=)(?=[^\s?&"'#]*\d)([^\s?&"'#]{6,})/gi,
  },
  // JSON, a literal of code or markup: a quoted value with quotes of its own, one inside another string, a tag's text.
  {
    secret: new RegExp(
      String.raw`((?<![\w.$-])[\w.-]{0,128}?${NAME}s?["']?\s*(?::|=>)\s*)("(?:\\.|[^"\\\n])+"|'(?:\\.|[^'\\\n])+')`,
      "gi",
    ),
  },
  {
    secret: new RegExp(
      String.raw`((?<![\w.$-])[\w.-]{0,128}?${NAME}s?\\{1,8}["']\s*:\s*\\{1,8}["'])((?:[^\\"'\n]|\\{1,8}(?![\\"']))+)`,
      "gi",
    ),
  },
  { secret: new RegExp(String.raw`(<[\w:.-]{0,128}?${NAME}>)([^<>\s][^<>\n]*)(?=</)`, "gi") },
  { secret: new RegExp(String.raw`(\b(?:key|name)=["'][\w:.-]{0,128}?${NAME}["']\s+value=["'])([^"'\n]+)`, "gi") },
  // A program's list of arguments, as an error prints it: ['--password', 'secret'], ['-u', 'name:secret'].
  { secret: new RegExp(String.raw`(["']${OPTION}["'],\s*["'])(?!-)([^"'\n]+)`, "gi") },
  { secret: /(["'](?:-u|--user|-U|--proxy-user|-a|--auth)["'],\s*["'][^\s:"',\d][^\s:"',]*:)([^"'\n]+)/g },
  // "Your token is: …", and a table of variables: only what has a digit is a value there and not a word or a heading.
  { secret: /(\b(?:password|passphrase|token|secret|key|code)\s+is:\s+)(?=[^\s]*\d)(\S{4,})/gi },
  {
    secret: new RegExp(
      String.raw`((?<![\w.$-])(?:[A-Z][A-Z0-9_]{0,128}(?:PASSWORD|TOKEN|SECRET|_KEY)(?:\s{2,}|\s*[|│]\s*)|[|│]\s*[\w.-]{0,128}?${NAME}\s*[|│]\s*))(?=[^\s|│]*\d)([^\s|│]+)`,
      "g",
    ),
  },
  { secret: /((?:^|\s)x-[\w-]{0,64}?(?:auth|token|key|secret|signature):\s+)([^\s"']+)/gi },
  // Headers, in a command or in what `curl -v` prints: a token of any length, and every cookie of the line.
  { secret: /(\bauthorization["']?:(?:\s|\\ )*["']?(?:basic|bearer|digest|token|apikey)(?:\s|\\ )+)([^\s"']+)/gi },
  { secret: /(\bauthorization["']?:\s*["']?)([^\s"']*\d[^\s"']*)/gi },
  { secret: /(\bcookie["']?:\s*["']?)([^\s"'=;:]+=[^"'\n]*)/gi },
]

// What stands where nobody gave a value: a variable or a command (in single quotes the shell reads neither, so there
// only a name in capitals is one), a slot to fill in, or the words of an error or a usage text ("--token requires a
// value", "--password string").
const FILLED_IN = String.raw`(?:\$\{[^{}]*\}|\$\((?:[^()]|\([^()]*\))*\)|\$\w+|[:/.,@-])+`
const NOT_GIVEN = [
  new RegExp(String.raw`^(?:"${FILLED_IN}"|${FILLED_IN})[^\w"']*$`),
  /^'?\$\{?[A-Z_][A-Z0-9_]*\}?'?\W*$/,
  /^["']?(?:<[^<>]*>|\[[^[\]]*\]|\{+[^{}]*\}+|%\w+%|%[a-z])["']?\W*$/,
  /^(?:[<[{][\w.-]*|["']*)$/,
  // A file that holds it.
  /^["']?[\w./~-]+\.(?:json|ya?ml|pem|key|crt|cert|p12|pfx|pub|txt|env)["']?$/i,
  /^["']?(?:a|an|and|are|argument|cannot|expects|file|flag|for|from|has|in|is|must|needs|not|on|option|or|path|requires|should|string|text|the|to|value|was|with)\W*$/i,
]

// The lines of a command, which go on inside a quote, and of what it printed.
const COMMAND_LINES = /(?:\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|[^\n])+/g
const OUTPUT_LINES = /(?:\\\n|[^\n])+/g

function passed(text: string, typed: boolean) {
  return text.replace(typed ? COMMAND_LINES : OUTPUT_LINES, (line) =>
    PASSED.filter((item) => (typed || !item.typed) && (!item.of || item.of.test(line))).reduce(
      (out, item) =>
        out.replace(item.secret, (match, before: string, secret: string) =>
          NOT_GIVEN.some((pattern) => pattern.test(secret)) ? match : `${before}${REDACTED}`,
        ),
      line,
    ),
  )
}
