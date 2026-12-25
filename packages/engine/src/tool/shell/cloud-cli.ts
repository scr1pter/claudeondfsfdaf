export * as CloudCli from "./cloud-cli"

import path from "node:path"

// Vercel and Supabase command-line calls that act on the user's cloud accounts.
// vector_cloud asks for the same work every time, under a permission that
// auto-accept, permission rules and earlier approvals never answer
// (PermissionPolicy). Typed into the shell instead, it would run on the CLI's
// own login without a prompt, so the shell asks under that same permission.
// This is a best-effort reading of the command line: it reads words as the
// shell does (`ve''rcel`), and sees the CLI behind wrappers, package runners,
// node running its entry file and `sh -c` strings (`script`), but not behind a
// project script (`npm run deploy`), a variable (`$CLI --prod`), an alias, a
// heredoc or an echo piped into a shell, a wrapper it does not list or a
// program that calls the API itself. Only the shell sandbox, which hides the
// CLI logins, closes those routes.

export type Permission =
  | "vector_cloud_publish"
  | "vector_cloud_environment"
  | "vector_cloud_hosting"
  | "vector_cloud_database"

export type Request = {
  permission: Permission
  provider: "Vercel" | "Supabase"
  environment: string
  /** The CLI subcommand, such as "deploy" or "db push". */
  action: string
  summary: string
}

/** What a shell command's tokens ask for, or undefined when it touches no cloud account. */
export function request(tokens: readonly string[]): Request | undefined {
  return readings(tokens)
    .map(unwrap)
    .flatMap((invocation) => (invocation && "cli" in invocation ? [invocation] : []))
    .map((invocation) => (invocation.cli === "vercel" ? vercel(invocation.args) : supabase(invocation.args)))
    .find((found) => found !== undefined)
}

/**
 * The command line a command runs from a string, such as `sh -c "vercel --prod"`,
 * `eval vercel --prod` or `watch 'supabase db push'`. The shell parses it and
 * checks each command in it as its own.
 */
export function script(tokens: readonly string[]): string | undefined {
  return readings(tokens)
    .map(unwrap)
    .flatMap((invocation) => (invocation && "script" in invocation ? [invocation.script] : []))[0]
}

/**
 * The line a command hands to a shell as text, and that shell's name: none where it is the one that runs the command
 * (`eval`). `input`: a shell that reads its lines from its input. The words are as the program gets them.
 */
export function nested(words: readonly string[]) {
  const [first] = words
  // A program whose path has a space in it is no line, but `env -S` and the package runners take one so.
  const quoted = (text: string) => ["env", "npx", "bunx", "pnpx", "npm", "pnpm", "yarn", "bun"].includes(program(text))
  if (!first || /\s/.test(first)) return
  const found = unwrap([/^\$\{?(?:SHELL|BASH)\}?$/.test(first) ? "sh" : first, ...words.slice(1)])
  if (!found || "cli" in found || (found.quoted && !words.some(quoted))) return
  return found
}

/**
 * The commands that a program which only starts others runs on this machine, each to its end (`sudo timeout 60 git push`
 * runs `git push`): one, or as many as a find has (`find . -exec grep -q x {} ; -exec rm {} ;`). The package runners
 * start a package of that name instead. `posix`: a line for bash, which reads `\rm` and `"rm"` as `rm`. Each command is
 * given as it is written, but for its name.
 */
export function started(words: readonly string[], posix = false): readonly (readonly string[])[] {
  return starts(words, posix).flatMap((command) => {
    const inner = started(command, posix)
    return inner.length ? inner : [command]
  })
}

/** A command, and after it each one that it starts: `sudo find x -exec rm {} +`, `find x -exec rm {} +` and `rm {}`. */
export function chain(words: readonly string[], posix = false): readonly (readonly string[])[] {
  return [words, ...starts(words, posix).flatMap((command) => chain(command, posix))]
}

function starts(words: readonly string[], posix: boolean): readonly (readonly string[])[] {
  const [first, ...rest] = posix ? words.map(word) : words
  const name = first === undefined ? "" : program(first)
  const lookup = name === "command" && /^-[pvV]*[vV]/.test(rest[0] ?? "")
  const wrapper = lookup || PACKAGE_RUNNERS.has(name) ? undefined : WRAPPERS[name]
  const inner = wrapper ? inside(rest, wrapper) : []
  const behind = tailOf(rest, inner)
  const commands =
    name === "find"
      ? executed(rest, words.slice(1))
      : [behind === undefined ? inner : [inner[0], ...words.slice(behind + 2)]]
  return commands.filter((command): command is string[] => /^[\w./:@+~][\w./:@+~-]*$/.test(command[0] ?? ""))
}

/** The folders that programs which only start others change to before they do, in order: `env -C a sudo -D b sh -c c`. */
export function folders(words: readonly string[]): readonly string[] {
  const [first, ...rest] = words
  const wrapper = first === undefined ? undefined : WRAPPERS[program(first)]
  if (!wrapper) return []
  const found = opened(rest, wrapper)
  return [...found.folders, ...folders(found.command)]
}

/** The words of a command, with `{}` wherever xargs puts a name for a text of its own (`xargs -I% cat ~/%`). */
export function filled(words: readonly string[]): readonly string[] {
  const at = words.findIndex((text) => program(word(text)) === "xargs")
  if (at === -1) return words
  const rest = words.slice(at + 1).map(word)
  const command = words.length - inside(rest, WRAPPERS.xargs).length
  const text = words
    .slice(at + 1, command)
    .map(word)
    .flatMap((option, index) => {
      const found = /^(?:--replace(?:=|$)|-[0oprtx]*([IJi]))(.*)$/s.exec(option)
      return found ? [found[2] || (/[IJ]/.test(found[1] ?? "") ? rest[index + 1] : "{}")] : []
    })
    .at(-1)
  if (!text || text === "{}") return words
  return words.map((item, index) => (index < command ? item : item.replaceAll(text, "{}")))
}

// The commands of `find a -exec b {} ; -exec c {} +`, each up to its end, with all but its name as it is `written`.
function executed(words: readonly string[], written: readonly string[]) {
  const commands: string[][] = []
  words.reduce((open, item, index) => {
    if (open && [";", "\\;", "';'", '";"', "+"].includes(item)) return false
    const command = commands.at(-1)
    if (open && command) command.push(command.length ? written[index] : item)
    if (open || !FIND_EXEC.has(item)) return open
    commands.push([])
    return true
  }, false)
  return commands
}

// The words as a POSIX shell runs them, with quotes and backslash escapes removed (`ve''rcel`, `v\ercel`,
// `"supa"base`), and as written apart from enclosing quotes, where a backslash separates Windows folders
// (`C:\tools\vercel.cmd`), without and with the escapes of PowerShell and Command Prompt (`ver`cel`, `ver^cel`).
function readings(tokens: readonly string[]) {
  return [tokens.map(word), tokens.map(unquote), tokens.map((token) => unquote(token).replace(/[`^]/g, ""))]
}

type Invocation =
  | { cli: "vercel" | "supabase"; args: string[] }
  | { script?: string; shell?: string; input?: boolean; quoted?: boolean }

// Programs that run the command after them, with their options that take a
// value, how many plain arguments come before the command (`timeout 300 vercel`), and
// an option whose value holds words of its own for it (`env -S'-i vercel --prod'`).
// `folders`: those of its options that name the folder the command runs in.
type Wrapper = { values: Set<string>; positional?: number; words?: RegExp; folders?: readonly string[] }
const WRAPPERS: Record<string, Wrapper> = {
  env: {
    values: new Set(["-u", "--unset", "-C", "--chdir", "-a", "--argv0", "-P"]),
    words: /^(?:--s[a-z-]*(?:=|$)|-[0iv]*S)(.*)$/s,
    folders: ["-C", "--chdir"],
  },
  time: { values: new Set(["-f", "--format", "-o", "--output"]) },
  nohup: { values: new Set() },
  exec: { values: new Set(["-a"]) },
  command: { values: new Set() },
  builtin: { values: new Set() },
  noglob: { values: new Set() },
  nocorrect: { values: new Set() },
  sudo: {
    values: new Set(
      (
        "-u --user -g --group -h --host -p --prompt -C --close-from -D --chdir -R --chroot -T --command-timeout " +
        "-U --other-user -r --role -t --type"
      ).split(" "),
    ),
    folders: ["-D", "--chdir"],
  },
  doas: { values: new Set(["-u", "-C"]) },
  timeout: { values: new Set(["-s", "--signal", "-k", "--kill-after"]), positional: 1 },
  gtimeout: { values: new Set(["-s", "--signal", "-k", "--kill-after"]), positional: 1 },
  nice: { values: new Set(["-n", "--adjustment"]) },
  ionice: { values: new Set(["-c", "--class", "-n", "--classdata", "-p", "--pid", "-P", "--pgid", "-u", "--uid"]) },
  xargs: {
    values: new Set([
      "-I",
      "-J",
      "-L",
      "-n",
      "-P",
      "-R",
      "-S",
      "-s",
      "-d",
      "-E",
      "-a",
      "--max-args",
      "--max-procs",
      "--max-chars",
      "--delimiter",
      "--arg-file",
      "--process-slot-var",
    ]),
  },
  caffeinate: { values: new Set(["-t", "-w"]) },
  stdbuf: { values: new Set(["-i", "-o", "-e", "--input", "--output", "--error"]) },
  chronic: { values: new Set() },
  unbuffer: { values: new Set() },
  setsid: { values: new Set() },
  coproc: { values: new Set() },
  busybox: { values: new Set() },
  // `flock deploy.lock vercel --prod`
  flock: { values: new Set(["-w", "--wait", "--timeout", "-E", "--conflict-exit-code"]), positional: 1 },
  // `taskset 1 vercel`, `chrt -f 10 vercel`
  taskset: { values: new Set(), positional: 1 },
  chrt: {
    values: new Set(["-T", "--sched-runtime", "-P", "--sched-period", "-D", "--sched-deadline"]),
    positional: 1,
  },
  prlimit: { values: new Set(["-p", "--pid", "-o", "--output"]) },
  unshare: {
    values: new Set(
      (
        "-S --setuid -G --setgid -R --root -w --wd -l --load-interp --propagation --setgroups --map-user --map-group " +
        "--map-users --map-groups --monotonic --boottime"
      ).split(" "),
    ),
    folders: ["-w", "--wd"],
  },
  nsenter: { values: new Set(["-t", "--target", "-S", "--setuid", "-G", "--setgid"]) },
  // Command Prompt's `call vercel --prod`.
  call: { values: new Set() },
  // Run the command under another architecture, a tracer or a package manager shim:
  // `arch -arm64 vercel`, `strace -f vercel`, `corepack pnpm dlx vercel`.
  arch: { values: new Set(["-e", "-d"]) },
  strace: {
    values: new Set(["-e", "-o", "-p", "-s", "-u", "-E", "-P", "-I", "-a", "-b", "-X", "-O", "-S", "-U"]),
  },
  ltrace: { values: new Set(["-e", "-o", "-p", "-s", "-u", "-a", "-n", "-l", "-L", "-x", "-F", "-A", "-D"]) },
  corepack: { values: new Set() },
  // Package runners that run a package's binary: `npx --yes vercel@59 deploy`.
  // Their `-c` runs a command line, which the quoted-program rule below reads.
  npx: { values: new Set(["-p", "--package"]) },
  bunx: { values: new Set(["-p", "--package"]) },
  pnpx: { values: new Set(["-p", "--package"]) },
}
// Package managers that run a project or package binary after a verb, with the
// options that may come before or after the verb and take a value:
// `pnpm --filter web exec vercel`, `npm --prefix web exec vercel`.
const RUNNERS: Record<string, { verbs: Set<string>; values: Set<string> }> = {
  npm: { verbs: new Set(["exec", "x"]), values: new Set(["--prefix", "-C", "-w", "--workspace", "-p", "--package"]) },
  pnpm: {
    verbs: new Set(["dlx", "exec"]),
    values: new Set(["--filter", "-F", "-C", "--dir", "--workspace-dir", "--package"]),
  },
  yarn: { verbs: new Set(["dlx", "exec", "run"]), values: new Set(["--cwd", "-p", "--package"]) },
  bun: { verbs: new Set(["x", "run"]), values: new Set(["--cwd", "-c", "--config", "--env-file", "-r", "--preload"]) },
  // `deno run -A npm:vercel --prod`
  deno: {
    verbs: new Set(["run", "x"]),
    values: new Set(["-c", "--config", "--import-map", "--location", "--seed", "--cert", "-L", "--log-level"]),
  },
}
// Node's options that take a value, before the script it runs: `node -r ./hook.js node_modules/vercel/dist/index.js`.
const PACKAGE_RUNNERS = new Set(["npx", "bunx", "pnpx", "corepack"])
const NODE_VALUE_FLAGS = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "--conditions",
  "-C",
])
// `script -q /dev/null vercel --prod` (BSD) runs the command after its log file; `script -c "..."` (Linux) runs a string.
const SCRIPT_VALUE_FLAGS = new Set([
  "-t",
  "-T",
  "-F",
  "-E",
  "--echo",
  "-I",
  "--log-in",
  "-O",
  "--log-out",
  "-B",
  "--log-io",
  "-m",
  "--logging-format",
])
// Shells whose `-c` runs the argument after it as a command line.
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ash", "ksh", "mksh", "fish"])
const SHELL_VALUE_FLAGS = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"])
const START_VALUE_FLAGS = new Set(["-WorkingDirectory", "-WindowStyle", "-Verb"])
const WATCH_VALUE_FLAGS = new Set(["-n", "--interval", "-d", "--differences", "-q", "--equexit"])
/** The options of find that a command to run stands behind. */
export const FIND_EXEC: ReadonlySet<string> = new Set(["-exec", "-execdir", "-ok", "-okdir"])

function unwrap(tokens: string[]): Invocation | undefined {
  const [first, ...rest] = tokens
  if (!first) return
  const name = program(first)
  if (name === "vercel" || name === "vc") return { cli: "vercel", args: rest }
  if (name === "supabase") return { cli: "supabase", args: rest }
  // `eval` and `watch` join their arguments into one command line.
  if (name === "eval") return { script: rest.join(" ") }
  if (name === "iex" || name === "invoke-expression")
    return { script: skipOptions(rest, new Set()).join(" "), shell: "powershell" }
  if (name === "trap") {
    const [text, ...signals] = rest.filter((token) => token !== "--")
    return signals.length === 0 || !text || /^-/.test(text) ? undefined : { script: text }
  }
  if (name === "cmd") {
    // Git's bash needs `//c`, and the line may follow without a space (`/cdir`).
    const run = rest.findIndex((token) => /^\/{1,2}(?:\w(?::\w+)?\/)*[ck]/i.test(token))
    if (run === -1) return
    const text = [rest[run].replace(/^\/{1,2}(?:\w(?::\w+)?\/)*[ck]/i, ""), ...rest.slice(run + 1)].filter(Boolean)
    // Alone it is the line itself. Among others one with a space was in quotes.
    return {
      script: text.length === 1 ? text[0] : text.map((token) => (/\s/.test(token) ? `"${token}"` : token)).join(" "),
      shell: "cmd",
    }
  }
  if (name === "powershell" || name === "pwsh") return powershell(rest, name)
  // `Start-Process -FilePath vercel -ArgumentList '--prod'`, and Command Prompt's `start "" /b vercel --prod`.
  if (name === "start-process" || name === "saps" || name === "start")
    return unwrap(
      skipOptions(
        rest.filter((token) => token !== "" && !/^\/\w+$/.test(token)),
        START_VALUE_FLAGS,
      ),
    )
  if (name === "watch") return { script: skipOptions(rest, WATCH_VALUE_FLAGS).join(" "), shell: "sh" }
  if (SHELLS.has(name)) return shell(rest, name)
  if (name === "find") return find(rest)
  if (name === "node" || name === "nodejs") return node(rest)
  if (name === "script") return scriptCommand(rest)
  if (name === "su" || name === "runuser") {
    const run = rest.findIndex((token) => token === "-c" || token === "--command")
    return run === -1 || rest[run + 1] === undefined ? undefined : { script: rest[run + 1], shell: "sh" }
  }
  // `command -v vercel` only looks the program up.
  if (name === "command" && (rest[0] === "-v" || rest[0] === "-V")) return
  const wrapper = WRAPPERS[name]
  if (wrapper) {
    const inner = inside(rest, wrapper)
    // `flock deploy.lock -c 'vercel --prod'`
    if (name === "flock" && /^(?:-c|--command)$/.test(inner[0] ?? "")) return { script: inner[1], shell: "sh" }
    if (tailOf(rest, inner) !== undefined) return unwrap(inner)
    const line = inner.map((item) => (/[\s"'\\]/.test(item) ? `"${item.replace(/["\\`]/g, "\\$&")}"` : item)).join(" ")
    return line ? { script: line, shell: "sh" } : undefined
  }
  const runner = RUNNERS[name]
  if (runner) return run(rest, runner)
  // A command line passed as one quoted program, as `env -S`, `npx -c` and
  // `pnpm -c exec` run it.
  if (/\s/.test(first)) return { script: tokens.join(" "), shell: "sh", quoted: true }
}

function run(tokens: string[], runner: { verbs: Set<string>; values: Set<string> }) {
  const rest = skipOptions(tokens, runner.values)
  const next = rest[0] ? program(rest[0]) : ""
  // `pnpm vercel`, `yarn supabase` and `bun vercel` run a project binary too.
  if (next === "vercel" || next === "vc" || next === "supabase") return unwrap(rest)
  if (!runner.verbs.has(next)) return
  return unwrap(skipOptions(rest.slice(1), runner.values))
}

// `node node_modules/vercel/dist/index.js deploy` runs the CLI's own entry point; `node -e` runs code, not a command.
function node(tokens: string[]): Invocation | undefined {
  const [file, ...rest] = skipOptions(tokens, NODE_VALUE_FLAGS)
  if (!file) return
  const cli = file.replaceAll("\\", "/").match(/(?:^|\/)node_modules\/(?:\.bin\/)?(vercel|supabase)(?:\/|$)/)?.[1]
  if (cli === "vercel" || cli === "supabase") return { cli, args: rest }
  return unwrap([file, ...rest])
}

function scriptCommand(tokens: string[]): Invocation | undefined {
  const command = tokens.findIndex((token) => token === "-c" || token === "--command")
  if (command !== -1)
    return tokens[command + 1] !== undefined ? { script: tokens[command + 1], shell: "sh" } : undefined
  const inline = tokens.find((token) => token.startsWith("--command="))
  if (inline) return { script: inline.slice("--command=".length), shell: "sh" }
  return unwrap(skipOptions(tokens, SCRIPT_VALUE_FLAGS).slice(1))
}

// `bash -lc "vercel --prod"` runs its argument; `bash deploy.sh` runs a file,
// which is not read here.
function shell(tokens: string[], name: string, command = false, input = false): Invocation | undefined {
  const [first, ...rest] = tokens
  if (first === undefined) return command ? undefined : { shell: name, input: true }
  if (first === "--") {
    if (command) return rest[0] !== undefined ? { script: rest[0], shell: name } : undefined
    return input || rest[0] === undefined ? { shell: name, input: true } : undefined
  }
  const letters = (letter: string) => new RegExp(`^-[A-Za-z]*${letter}[A-Za-z]*$`).test(first)
  // `-o pipefail`, and a cluster ending in o such as `-euo pipefail`.
  if (SHELL_VALUE_FLAGS.has(first) || /^[-+][A-Za-z]*[oO]$/.test(first))
    return shell(rest.slice(1), name, command || letters("c"), input || letters("s"))
  if (first === "--command") return rest[0] !== undefined ? { script: rest[0], shell: name } : undefined
  if (first.startsWith("-") || first.startsWith("+"))
    return shell(rest, name, command || letters("c"), input || letters("s"))
  if (command) return { script: first, shell: name }
  return input ? { shell: name, input: true } : undefined
}

// `powershell -NoProfile -Command "..."`: the rest of the words are the line. An option may be cut short, and a word
// alone is the line for Windows PowerShell and a file for `pwsh`.
function powershell(tokens: string[], name: string): Invocation | undefined {
  const [first, ...rest] = tokens
  if (first === undefined) return
  const option = /^(?:--?|\/)(\w+)$/.exec(first)?.[1].toLowerCase()
  if (!option) return name === "powershell" && first !== "-" ? { script: tokens.join(" "), shell: name } : undefined
  if ("command".startsWith(option)) return rest[0] === "-" ? undefined : { script: rest.join(" "), shell: name }
  if (option === "ec" || "encodedcommand".startsWith(option))
    return rest[0] === undefined
      ? undefined
      : { script: Buffer.from(rest[0], "base64").toString("utf16le"), shell: name }
  if ("file".startsWith(option)) return
  const switches = ["noexit", "nologo", "noprofile", "noninteractive", "noprofileloadtime", "mta", "sta", "login"]
  return powershell(switches.some((item) => item.startsWith(option)) ? rest : rest.slice(1), name)
}

// `find . -exec vercel deploy {} \;` runs the command after -exec for each file.
function find(tokens: string[]) {
  return tokens.reduce<Invocation | undefined>((found, token, index) => {
    if (found || !FIND_EXEC.has(token)) return found
    const rest = tokens.slice(index + 1)
    const end = rest.findIndex((item) => item === ";" || item === "\;" || item === "+")
    return unwrap(end === -1 ? rest : rest.slice(0, end))
  }, undefined)
}

// What a wrapper starts, from the words behind its name.
function inside(tokens: string[], wrapper: Wrapper) {
  return opened(tokens, wrapper).command
}

function opened(tokens: string[], wrapper: Wrapper): { command: string[]; folders: string[] } {
  const read = (tokens: string[], folders: string[]): { command: string[]; folders: string[] } => {
    const [first, ...rest] = tokens
    if (first === undefined) return { command: [], folders }
    // `env NAME=value cmd`
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return read(rest, folders)
    if (first === "--")
      return { command: rest.slice(rest.findIndex((item) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(item))), folders }
    // `env - cmd`
    if (first === "-" && wrapper.words) return read(rest, folders)
    if (!first.startsWith("-") || first === "-") return { command: tokens, folders }
    const held = wrapper.words?.exec(first)
    if (held) return read([...split(held[1] || (rest[0] ?? "")), ...rest.slice(held[1] ? 0 : 1)], folders)
    const option = valued(first, wrapper.values)
    const value = option?.value ?? rest[0]
    return read(
      option && option.value === undefined ? rest.slice(1) : rest,
      option && value !== undefined && wrapper.folders?.includes(option.name) ? [...folders, value] : folders,
    )
  }
  const found = read(tokens, [])
  return { ...found, command: found.command.slice(wrapper.positional ?? 0) }
}

// The option of a word that takes a value, and that value where it stands in the same word (`--chdir=a`, `-Ca`). A long
// one may be cut short.
function valued(token: string, values: ReadonlySet<string>) {
  const [, long, value] = /^(--\w[\w-]*)(?:=(.*))?$/s.exec(token) ?? []
  if (long) {
    const name = values.has(long) ? long : [...values].find((option) => option.startsWith(long))
    return name ? { name, value } : undefined
  }
  if (values.has(token)) return { name: token }
  // `arch -arm64e` is one name.
  const at = token === "-arm64e" ? -1 : [...token.slice(1)].findIndex((letter) => values.has(`-${letter}`))
  return at === -1 ? undefined : { name: `-${token[at + 1]}`, value: token.slice(at + 2) || undefined }
}

// Where the words end with those of a command, or nothing where they stand in one word (`env -S 'rm a'`).
function tailOf(words: readonly string[], command: readonly string[]) {
  const at = words.length - command.length
  return at >= 0 && command.every((item, index) => item === words[at + index]) ? at : undefined
}

function split(text: string) {
  return (text.match(/(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"\\])+/gs) ?? []).map(word)
}

function skipOptions(tokens: string[], values: ReadonlySet<string>): string[] {
  const [first, ...rest] = tokens
  if (first === undefined) return []
  if (first === "--") return rest
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return skipOptions(rest, values)
  if (!first.startsWith("-") || first === "-") return tokens
  return skipOptions(values.has(first) || bundled(first, values) ? rest.slice(1) : rest, values)
}

// Short options in one word, of which the last takes the next word for its value: `sudo -Hu www-data`, `xargs -0I {}`.
// Behind the first one that takes a value the rest of the word is that value (`sudo -udeep`).
function bundled(token: string, values: ReadonlySet<string>) {
  // `arch -arm64e` is one name.
  if (!/^-[A-Za-z0-9]{2,}$/.test(token) || token === "-arm64e") return false
  const at = [...token.slice(1)].findIndex((letter) => values.has(`-${letter}`))
  return at === token.length - 2
}

// The program a token names: a path's file name, without a Windows extension,
// an npm: specifier (`deno run npm:vercel`) or an npm version (`vercel@59.26.0`).
function program(token: string) {
  return path
    .basename(token.replaceAll("\\", "/").replace(/^npm:/i, ""))
    .toLowerCase()
    .replace(/\.(cmd|exe|ps1|bat|js|mjs|cjs)$/, "")
    .replace(/@[^@/]*$/, "")
}

// A word as a POSIX shell reads it: single quotes keep everything literally, double quotes keep all but a
// backslash before $ ` " \ or a newline, and outside quotes a backslash keeps the next character.
function word(text: string) {
  return text.replace(
    /'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/gs,
    (_, single?: string, double?: string, escaped?: string) =>
      single ?? (double === undefined ? escaped : double.replace(/\\([$`"\\\n])/g, "$1")) ?? "",
  )
}

function unquote(text: string) {
  if (text.length < 2) return text
  const first = text[0]
  if ((first === '"' || first === "'") && text[text.length - 1] === first) return text.slice(1, -1)
  return text
}

// The words of a command line that are not flags or flag values.
function words(args: string[], valueFlags: Set<string>) {
  return args.flatMap((arg, index) => {
    if (arg.startsWith("-")) return []
    const previous = args[index - 1]
    if (previous && valueFlags.has(previous)) return []
    return [arg.toLowerCase()]
  })
}

const INFO_FLAGS = new Set(["-v", "--version", "-h", "--help"])
const HELP_FLAGS = new Set(["-h", "--help"])
const READS = new Set(["ls", "list", "inspect", "get", "show"])

const VERCEL_VALUE_FLAGS = new Set([
  "--scope",
  "-S",
  "--team",
  "-T",
  "--token",
  "-t",
  "--cwd",
  "--local-config",
  "-A",
  "--global-config",
  "-Q",
  "--api",
  "--target",
  "--meta",
  "-m",
  "--env",
  "-e",
  "--build-env",
  "-b",
  "--environment",
])
// Run on this machine or only read: no account changes. `dev` and `build`
// can download the project's variables, so they are read in vercel() below.
const VERCEL_LOCAL = new Set([
  "help",
  "whoami",
  "list",
  "ls",
  "inspect",
  "logs",
  "open",
  "telemetry",
  "init",
  "bisect",
  "httpstat",
  "curl",
  "login",
  "logout",
  "switch",
  "completion",
])
const VERCEL_RELEASES = new Set([
  "promote",
  "rollback",
  "redeploy",
  "remove",
  "rm",
  "alias",
  "aliases",
  "rolling-release",
])
const VERCEL_ENVIRONMENT = new Set(["env", "pull"])

function vercel(args: string[]): Request | undefined {
  const [sub, second] = words(args, VERCEL_VALUE_FLAGS)
  if (!sub && args.length && args.every((arg) => INFO_FLAGS.has(arg))) return
  if (help(args)) return
  if (sub && VERCEL_LOCAL.has(sub)) return
  // `vercel dev` downloads the Development variables into the server it runs.
  if (sub === "dev") {
    return {
      permission: "vector_cloud_environment",
      provider: "Vercel",
      environment: "development",
      action: "dev",
      summary:
        "run the app on this machine with the Vercel project's Development environment variables, secrets included, downloaded from Vercel",
    }
  }
  if (sub === "build") {
    // With --yes, a build without project settings on this machine first runs
    // `vercel pull`, writing that environment's variables into .vercel.
    if (!args.some((arg) => arg === "--yes" || arg === "-y")) return
    const environment = isProduction(args) ? "production" : "preview"
    return {
      permission: "vector_cloud_environment",
      provider: "Vercel",
      environment,
      action: "build",
      summary: `build the Vercel project, first writing its ${environment} environment variables, secrets included, into .vercel when its settings are not on this machine`,
    }
  }
  // `vercel`, `vercel --prod` and `vercel <dir>` deploy, as `vercel deploy` does.
  if (!sub || sub === "deploy" || !KNOWN_VERCEL.has(sub)) {
    const production = isProduction(args)
    return {
      permission: "vector_cloud_publish",
      provider: "Vercel",
      environment: production ? "production" : "preview",
      action: "deploy",
      summary: `deploy this folder to ${production ? "production" : "a preview"}`,
    }
  }
  // `vercel env ls` lists names only; nothing else under env or pull is a plain read.
  if (second && READS.has(second) && !VERCEL_ENVIRONMENT.has(sub)) return
  if (sub === "env" && (second === "ls" || second === "list")) return
  if (VERCEL_RELEASES.has(sub)) {
    return {
      permission: "vector_cloud_publish",
      provider: "Vercel",
      environment: "production",
      action: sub,
      summary: "change which deployment serves the Vercel project, or remove deployments",
    }
  }
  if (VERCEL_ENVIRONMENT.has(sub)) {
    return {
      permission: "vector_cloud_environment",
      provider: "Vercel",
      environment: "environment variables",
      action: [sub, second].filter(Boolean).join(" "),
      summary:
        sub === "pull" || second === "pull"
          ? "write the Vercel project's environment variables, secrets included, into local files"
          : "change the Vercel project's environment variables",
    }
  }
  return {
    permission: "vector_cloud_hosting",
    provider: "Vercel",
    environment: "account",
    action: [sub, second].filter(Boolean).join(" "),
    summary: "change the Vercel project, its domains or the account",
  }
}

function isProduction(args: string[]) {
  return args.some(
    (arg, index) =>
      arg === "--prod" || arg === "--target=production" || (arg === "--target" && args[index + 1] === "production"),
  )
}

// Help prints usage and changes nothing (`vercel deploy --help`). After `--`
// the words belong to the command the CLI runs.
function help(args: string[]) {
  const end = args.indexOf("--")
  return (end === -1 ? args : args.slice(0, end)).some((arg) => HELP_FLAGS.has(arg))
}

// Subcommands the Vercel CLI has; any other first word is a folder to deploy.
const KNOWN_VERCEL = new Set([
  ...VERCEL_LOCAL,
  "dev",
  "build",
  ...VERCEL_RELEASES,
  ...VERCEL_ENVIRONMENT,
  "deploy",
  "link",
  "unlink",
  "project",
  "projects",
  "domains",
  "domain",
  "dns",
  "certs",
  "cert",
  "teams",
  "team",
  "git",
  "integration",
  "integrations",
  "integration-resource",
  "install",
  "blob",
  "cache",
  "target",
  "targets",
  "microfrontends",
  "redirects",
  "routes",
  "webhooks",
  "edge-config",
  "flags",
  "mcp",
  "api",
  "guidance",
])

const SUPABASE_VALUE_FLAGS = new Set([
  "--workdir",
  "--project-ref",
  "--db-url",
  "-p",
  "--password",
  "--profile",
  "-o",
  "--output",
  "--schema",
  "-s",
  "--org-id",
  "--region",
  "--name",
  "--env-file",
])
// Local development and reads of the linked project that return no data or keys.
const SUPABASE_LOCAL = new Set([
  "start",
  "stop",
  "status",
  "init",
  "help",
  "completion",
  "gen",
  "inspect",
  "services",
  "login",
  "logout",
])
// Second words that only work on this machine or only read.
const SUPABASE_LOCAL_SECOND: Record<string, Set<string>> = {
  test: new Set(["new"]),
  functions: new Set(["new", "serve", "download", "list"]),
  migration: new Set(["new", "list", "fetch"]),
  db: new Set(["diff", "lint", "start", "pull"]),
  secrets: new Set(["list"]),
  projects: new Set(["list"]),
  orgs: new Set(["list"]),
  branches: new Set(["list"]),
  snippets: new Set(["list", "download"]),
  storage: new Set(["ls"]),
  backups: new Set(["list"]),
}
// These change or read only the local database unless pointed at the linked
// one: `supabase test db --linked` runs its SQL tests against the linked database.
const SUPABASE_LOCAL_BY_DEFAULT = new Set([
  "db reset",
  "migration up",
  "migration down",
  "migration squash",
  "seed",
  "test db",
])
// These change the linked project unless told to use the local one.
const SUPABASE_REMOTE_BY_DEFAULT = new Set(["db push", "migration repair", "storage cp", "storage mv", "storage rm"])

function supabase(args: string[]): Request | undefined {
  const [sub, second] = words(args, SUPABASE_VALUE_FLAGS)
  if (!sub || help(args)) return
  if (SUPABASE_LOCAL.has(sub)) return
  if (second && SUPABASE_LOCAL_SECOND[sub]?.has(second)) return
  const action = [sub, second].filter(Boolean).join(" ")
  const remoteFlag = args.some(
    (arg) => arg === "--linked" || arg.startsWith("--db-url") || arg.startsWith("--project-ref"),
  )
  if (SUPABASE_LOCAL_BY_DEFAULT.has(action) || SUPABASE_LOCAL_BY_DEFAULT.has(sub)) {
    if (!remoteFlag) return
  }
  if (SUPABASE_REMOTE_BY_DEFAULT.has(action) && args.includes("--local")) return
  // Project settings read with get or list return no data or keys, except the
  // root key encryption reveals.
  if (second && READS.has(second) && sub !== "projects" && sub !== "branches" && sub !== "encryption") return
  return {
    permission: "vector_cloud_database",
    provider: "Supabase",
    environment: "linked Supabase project",
    action,
    summary: "change the Supabase project or account, or read its data or keys",
  }
}
