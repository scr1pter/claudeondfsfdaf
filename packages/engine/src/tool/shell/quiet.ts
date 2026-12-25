export * as ShellQuiet from "./quiet"

import path from "node:path"
import type { Node } from "web-tree-sitter"

// Words of a bash line that name no file it opens: what a program looks for, leaves out, prints or keeps as text
// (`find . -name '*.pem'`, `rg foo -g '!.env'`, `git tag -a v1 -m "Load .env"`). They count as such only in a line where
// nothing else can take one of them for a name: each word stands there as the program gets it, nothing goes to a file,
// what a pipe hands on is only printed, and every command is known here with all its options or gets nothing from the
// others. In any other line every word counts as it does without this file.

/** What is known of a command: which of its words are such text (by their place in it), and of the folders it names. */
export type Quiet = {
  readonly texts: readonly number[]
  /** It only lists what lies right in the folders it names (`find ~ -maxdepth 1`). */
  readonly shallow: boolean
  /** The names that a copy into the home folder gives its sources there, where it touches nothing else in it. */
  readonly puts: readonly string[]
}

type Word = { readonly text: string; readonly several: boolean; readonly home: boolean }
type Command = { readonly id: number; readonly words: readonly Word[]; readonly behind: boolean }

/** The commands of a line in which such words can be told, by the id of their nodes. None in any other line. */
export function read(root: Node): ReadonlyMap<number, Quiet> {
  const commands = (plain(root) ?? []).map((command) => ({ ...command, known: known(command.words) }))
  if (commands.some((item) => (item.behind ? !item.known?.program.passes : !item.known && !beside(item.words))))
    return new Map()
  const takers = {
    text: commands.filter((item) => !harmless(item.words, item.known?.program, "text")),
    code: commands.filter((item) => !harmless(item.words, item.known?.program, "code")),
  }
  return new Map(
    commands.map((item) => {
      const keeps = item.known?.program.keeps
      const kept = keeps === undefined || takers[keeps].every((other) => other === item)
      return [
        item.id,
        { texts: kept ? (item.known?.texts ?? []) : [], shallow: shallow(item.words), puts: puts(item.words) },
      ]
    }),
  )
}

// The commands of a line that is made of simple ones, joined by `&&`, `||`, `;`, a new line or `|`, with each of their
// words written out. `behind`: it gets what another command prints.
function plain(root: Node) {
  if (root.hasError) return
  const found: Command[] = []
  const left = [{ node: root, behind: false }]
  while (left.length > 0) {
    const [{ node, behind }] = left.splice(-1)
    const children = node.children.filter((child): child is Node => child !== null)
    if (node.type === "command") {
      const words = children.flatMap((child) => written(child) ?? [])
      if (words.length !== children.length) return
      found.push({ id: node.id, words, behind })
      continue
    }
    if (!["program", "list", "pipeline", "redirected_statement"].includes(node.type)) return
    if (children.some((child) => child.type === "file_redirect" && !NOWHERE.test(child.text))) return
    left.push(
      ...children
        .filter((child) => child.type !== "file_redirect" && !JOINS.has(child.type))
        .map((child, index) => ({ node: child, behind: behind || (node.type === "pipeline" && index > 0) })),
    )
  }
  return found
}
const JOINS = new Set(["&&", "||", ";", "\n", "|", "comment"])
const NOWHERE = /^(?:(?:[12&]?>>?[ \t]*\/dev\/null)|2>&1|1?>&2)$/

// A word as the program gets it, where that can be read from the line alone.
function written(node: Node): Word | undefined {
  if (!WORDS.has(node.type)) return
  const home = HOME_FOLDER.test(node.text)
  const text = node.text.replace(/^("?)\$(?:HOME\b|\{HOME\})/, "$1~")
  const rest = text.replace(QUOTED, "")
  if (/[\s'"\\$`|&;<>()]/.test(rest)) return
  return {
    text: text.replace(
      QUOTED,
      (_, escaped?: string, single?: string, double = "") => escaped ?? single ?? double.replace(/\\([$`"\\])/g, "$1"),
    ),
    // The shell may make other words of it.
    several: /[*?[\]{}]|^=/.test(rest),
    home,
  }
}
const WORDS = new Set([
  "command_name",
  "word",
  "number",
  "string",
  "raw_string",
  "concatenation",
  "simple_expansion",
  "expansion",
])
const QUOTED = /\\([^\n])|'([^']*)'|"((?:[^"\\$`]|\\[^\n])*)"/g
const HOME_FOLDER = /^(?:~\/?|("?)\$(?:HOME|\{HOME\})(?:\/?\1|\1\/))$/

type Program = {
  // The options whose value is such a text, those that take another value, and those that take none. `--a=b` stands in the
  // last as `--a=`.
  readonly text?: RegExp
  readonly valued?: RegExp
  readonly alone?: RegExp
  // How the value of such an option looks, or the command is not known.
  readonly says?: RegExp
  // How its first plain word looks where that is such a text, or the command is not known.
  readonly first?: RegExp
  // Its first plain word names a file, whatever that word looks like.
  readonly opens?: true
  // Which of its plain words are such texts, and which are those behind an option that takes a list of them.
  readonly all?: RegExp
  readonly lists?: RegExp
  // How its other plain words look, or the command is not known, and how many it takes at most.
  readonly files?: RegExp
  readonly most?: number
  // Behind a pipe it only prints what it gets, or part of it.
  readonly passes?: true
  // It runs code of the person's own.
  readonly runs?: true
  // Its text stays in a repository or on GitHub, or in a file of code.
  readonly keeps?: "text" | "code"
}

const ANY = /^/
// A pattern with a slash at its end leaves out only a folder of that name.
const NO_FOLDER = /[^/]$/
const GH: Program = {
  text: /^(?:-[Sbnt]|--(?:body|comment|notes|search|subject|title))$/,
  valued: /^(?:-[BHLRalr]|--(?:assignee|base|head|label|limit|milestone|project|repo|reviewer|state|target))$/,
  alone: /^(?:-[dfw]|--(?:draft|fill|generate-notes|latest|prerelease|verify-tag|web))$/,
  keeps: "text",
}
const TESTS: Program = {
  text: /^(?:-t|--testNamePattern)$/,
  alone: /^--(?:bail|ci|coverage|no-coverage|run|runInBand|silent|verbose|watch)$/,
  runs: true,
}
const GREP: Program = {
  first: ANY,
  valued: /^-[ABCm]$/,
  alone:
    /^(?:-\d+|-[EFGHILPRTabchilnoqrsvwxz]+|--(?:color|exclude|exclude-dir|include)=|--(?:color|count|extended-regexp|files-with-matches|fixed-strings|ignore-case|invert-match|line-number|only-matching|quiet|recursive|word-regexp))$/,
  passes: true,
}
const RG =
  /^(?:-\d+|-[.0FHINSUchilnopqsuvwx]+|--(?:color|context|max-count|max-depth|sort|type|type-not)=|--(?:case-sensitive|column|count|files|files-with-matches|files-without-match|fixed-strings|heading|hidden|ignore-case|json|line-number|multiline|no-filename|no-heading|no-ignore|no-ignore-vcs|no-messages|only-matching|pcre2|quiet|smart-case|stats|trim|vimgrep|with-filename|word-regexp))$/
const RG_VALUED =
  /^(?:-[ABCTMdmt]|--(?:after-context|before-context|color|context|max-count|max-depth|sort|type|type-not))$/
const CODE = /^(?:(?:process|import\.meta)\.env(?:\.\w+)*|[\w\s.()=>[\],]*\.key)$/
// Without a quote or a call it names no file, and on one line it holds no command of the database's own shell.
const QUERY = /^ *select [\w .,*=<>]*$/i
const SQLITE_SHOWS = /^--?(?:batch|box|column|csv|header|json|line|list|markdown|readonly|table)$/
const FD: Program = {
  text: /^(?:-E|--exclude)$/,
  valued: /^(?:-[det]|--(?:extension|max-depth|type))$/,
  alone: /^(?:-[0HIaipsu]+|--(?:absolute-path|hidden|no-ignore|print0))$/,
}
const AG: Program = { first: ANY, alone: /^-[Qilnsw]+$/ }
const MYSQL: Program = {
  text: /^(?:-[BNst]*e|--execute)$/,
  says: QUERY,
  valued: /^-[DPhu]$/,
  alone: /^-[BNst]+$/,
}

// A script of sed that only puts texts for others (`s|a|b|g; 3s/c/d/`), and so opens no file by what stands in it. With
// its flags `e` and `w` it would, and in brackets some versions read the sign between the texts as another letter.
const SUBSTITUTES =
  /^(?:[\s;]*(?:(?:\d+|\$|\/(?:\\.|[^\\/[\n])+\/)(?:,(?:\d+|\$|\/(?:\\.|[^\\/[\n])+\/))? ?!? ?)?s([!"#%&'()*+,\-./:=@^_|~])(?:\\.|\[\^?(?!\])(?:(?!\1)[^\]\\[\n]|\[:\w+:\])+\]|(?!\1)[^\\[\n])*\1(?:\\[\s\S]|(?!\1)[^\\\n])*\1[gpiIM\d]*[ \t]*(?=[;\n]|$))+[\s;]*$/

const PROGRAMS = new Map<string, Program>([
  ["ack", AG],
  ["ag", AG],
  [
    "aws s3",
    {
      text: /^--exclude$/,
      says: NO_FOLDER,
      alone: /^--(?:delete|dryrun|no-progress|only-show-errors|quiet|recursive|size-only)$/,
    },
  ],
  ["bun", { text: /^(?:-e|-p|--eval|--print)$/, says: CODE, most: 0, runs: true }],
  ["cat", { alone: /^-[AETbenstuv]+$/, passes: true }],
  ["cut", { valued: /^-[bcdf]$/, alone: /^-(?:[bcdf].+|s)$/s, passes: true }],
  ["echo", { all: ANY, alone: /^-/ }],
  ["egrep", GREP],
  [
    "eslint",
    {
      text: /^--ignore-pattern$/,
      // A `!` takes in again what stands behind it.
      says: /^(?!!)[\s\S]*[^/]$/,
      valued: /^(?:-f|--(?:ext|format|max-warnings))$/,
      alone: /^--(?:cache|fix|quiet)$/,
      runs: true,
    },
  ],
  ["fd", FD],
  ["fdfind", FD],
  ["fgrep", GREP],
  [
    "find",
    {
      text: /^-i?(?:name|path|wholename)$/,
      valued: /^-(?:maxdepth|mindepth|mmin|mtime|size|type)$/,
      alone: /^-(?:a|and|empty|not|o|or|print0?|prune)$/,
    },
  ],
  ["gh issue", GH],
  ["gh pr", GH],
  ["gh release", GH],
  [
    "gh search",
    {
      all: ANY,
      valued: /^(?:-[LR]|--(?:extension|filename|json|label|language|limit|order|owner|repo|sort|state))$/,
      alone: /^-[in]$/,
    },
  ],
  [
    "git commit",
    {
      text: /^(?:-[aqsv]*m|--message)$/,
      alone: /^(?:-[aqsv]+|--(?:all|allow-empty|amend|no-edit|no-verify|quiet|signoff))$/,
      keeps: "text",
    },
  ],
  [
    "git config",
    {
      first: ANY,
      alone: /^--(?:add|bool|get|get-all|global|int|list|local|show-origin|system|unset|unset-all|worktree)$/,
    },
  ],
  ["git grep", GREP],
  [
    "git log",
    {
      text: /^(?:-[GS]|--(?:author|grep|since|until))$/,
      valued: /^-n$/,
      // None that prints what a commit changed.
      alone:
        /^(?:-\d+|-[EFPi]|--(?:date|decorate|format|pretty|stat)=|--(?:all|decorate|first-parent|follow|graph|merges|name-only|name-status|no-merges|oneline|pickaxe-regex|reverse|stat))$/,
    },
  ],
  [
    "git ls-files",
    {
      all: ANY,
      alone: /^(?:-[cdkmostuvz]+|--(?:cached|deleted|error-unmatch|exclude-standard|modified|others|stage))$/,
    },
  ],
  [
    "git merge",
    {
      text: /^(?:-m|--message)$/,
      alone: /^(?:-q|--(?:ff|ff-only|no-commit|no-edit|no-ff|no-verify|quiet|squash))$/,
      keeps: "text",
    },
  ],
  ["git notes", { text: /^(?:-m|--message)$/, alone: /^(?:-f|--force)$/, keeps: "text" }],
  [
    "git stash",
    {
      text: /^(?:-[akqu]*m|--message)$/,
      alone: /^(?:-[akqu]+|--(?:all|include-untracked|keep-index|quiet|staged))$/,
      keeps: "text",
    },
  ],
  ["git tag", { text: /^(?:-[afs]*m|--message)$/, alone: /^(?:-[afs]+|--(?:annotate|force|sign))$/, keeps: "text" }],
  ["grep", GREP],
  ["head", { valued: /^-[cn]$/, alone: /^(?:-[cn]?\d+|-q)$/, passes: true }],
  ["jest", TESTS],
  [
    "jq",
    {
      first: /^(?![\s\S]*\b(?:import|include|modulemeta)\b)/,
      alone:
        /^(?:-[CMSacejnrs]+|--(?:ascii-output|color-output|compact-output|exit-status|join-output|monochrome-output|null-input|raw-output|slurp|sort-keys|tab))$/,
      passes: true,
    },
  ],
  ["ls", { alone: /^-/ }],
  ["mariadb", MYSQL],
  ["mysql", MYSQL],
  ["node", { text: /^(?:-e|-p|-pe|--eval|--print)$/, says: CODE, most: 0, runs: true }],
  ["prettier", { all: /^![\s\S]*[^/]$/, alone: /^(?:-[clw]|--(?:check|list-different|write))$/, runs: true }],
  ["printf", { all: ANY, alone: /^-(?!v)/ }],
  ["psql", { text: /^(?:-[AXqtx]*c|--command)$/, says: QUERY, valued: /^-[Udhp]$/, alone: /^-[AXqtx]+$/ }],
  // What a later glob, or any without a `!`, takes in again is not left out.
  [
    "rg",
    { first: ANY, text: /^(?:-g|--glob)$/, says: /^!(?![\s\S]*\/$)[^!]/, valued: RG_VALUED, alone: RG, passes: true },
  ],
  ["rg --files", { text: /^(?:-g|--i?glob)$/, valued: RG_VALUED, alone: RG }],
  ["sed", { first: SUBSTITUTES, alone: /^-[Enr]+$/, passes: true }],
  // Not a file that says what a program starts, such as git's settings or a script of a shell.
  [
    "sed -i",
    {
      first: SUBSTITUTES,
      alone: /^-(?:[Enr]+i?|i)$/,
      files: /^(?!.*(?:^|\/)\.git\/).*\.(?:[cm]?[jt]sx?|css|go|html|java|json|mdx?|py|rb|rs|scss|svelte|vue|ya?ml)$/s,
      keeps: "code",
    },
  ],
  ["sort", { valued: /^-[kt]$/, alone: /^-[Mbdfghinrsuz]*(?:[kt].+)?$/s, passes: true }],
  ["sqlite3", { opens: true, all: QUERY, alone: SQLITE_SHOWS, most: 2 }],
  ["tail", { valued: /^-[cn]$/, alone: /^(?:-[cn]?\d+|-q)$/, passes: true }],
  ["tr", { alone: /^-[Ccds]+$/, passes: true }],
  [
    "tree",
    {
      text: /^-[CDadfghpsu]*I$/,
      valued: /^-[CDadfghpsu]*[LP]$/,
      alone: /^(?:-[CDadfghpstu]+|--(?:dirsfirst|noreport))$/,
    },
  ],
  ["uniq", { alone: /^-[cdiu]+$/, most: 1, passes: true }],
  ["vitest", TESTS],
  ["wc", { alone: /^-[Lclmw]+$/, passes: true }],
  ["zip", { lists: /^(?:-x|--exclude)$/, alone: /^-[0-9jqry]+$/ }],
])

// Which words of a command are such text, where each of its options is known: behind another one, none can be told from
// that one's value.
function known(words: readonly Word[]) {
  const texts = words.map((word) => word.text)
  const start = started(texts)
  const verb = texts[start] === "git" ? settings(texts, start + 1) : start + 1
  const program = programOf(texts, start, verb)
  if (!program) return
  const found: number[] = []
  const plain: number[] = []
  const inPlace = program.keeps === "code"
  let at = PROGRAMS.get(texts[start]) === program || inPlace || texts[start] === "rg" ? start + 1 : verb + 1
  let list = false
  let ended = false
  while (at < texts.length) {
    const word = texts[at]
    if (ended || !/^-./s.test(word)) {
      // A Mac's sed takes an empty word for the end of the copy's name.
      if (!(inPlace && word === "" && texts[at - 1] === "-i")) {
        if (list && word === "@") return
        if (list || (program.all?.test(word) && !(program.opens && plain.length === 0))) found.push(at)
        if (!list) plain.push(at)
      }
      at += 1
      continue
    }
    list = program.lists?.test(word) === true
    ended = word === "--"
    const [, long = word, value] = /^(--[\w-]+)=([\s\S]*)$/.exec(word) ?? []
    const text = program.text?.test(long) === true
    const taken = text || program.valued?.test(long) === true
    if (!(list || ended || taken || program.alone?.test(value === undefined ? long : `${long}=`))) return
    const end = taken && value === undefined ? at + 1 : at
    if (end >= texts.length) return
    if (text && !(program.says ?? ANY).test(value ?? texts[end])) return
    if (text) found.push(end)
    at = end + 1
  }
  if (plain.length > (program.most ?? Infinity)) return
  if (program.most !== undefined && words.some((word) => word.several)) return
  if (program.first && plain.length > 0 && !program.first.test(texts[plain[0]])) return
  if (program.files && !plain.slice(1).every((index) => program.files?.test(texts[index]))) return
  // A wildcard may stand for any name, that of an option too.
  if (words.some((word) => word.several && !/^[\w./~]/.test(word.text))) return
  if (words.some((word) => word.several)) return { program, texts: [] }
  return { program, texts: program.first ? [...found, ...plain.slice(0, 1)] : found }
}

// Where the program stands behind one that only starts it.
function started(texts: readonly string[]) {
  if (texts[0] === "timeout" && /^\d+[dhms]?$/.test(texts[1] ?? "")) return 2
  if (texts[0] === "nice" || texts[0] === "sudo") return 1
  return /^(?:bunx|npx|pnpm|yarn)$/.test(texts[0]) && /^(?:eslint|jest|prettier|vitest)$/.test(texts[1] ?? "") ? 1 : 0
}

function programOf(texts: readonly string[], start: number, verb: number) {
  const name = texts[start]
  if (name === "rg") return PROGRAMS.get(texts.includes("--files") ? "rg --files" : "rg")
  if (name === "sed") return PROGRAMS.get(texts.some((word) => /^-(?:-|\w*i)/.test(word)) ? "sed -i" : "sed")
  return PROGRAMS.get(name) ?? PROGRAMS.get(`${name} ${texts[verb]}`)
}

// Where git's own word stands behind settings that start no program.
function settings(texts: readonly string[], at: number): number {
  if (texts[at] === "--no-pager") return settings(texts, at + 1)
  const safe =
    texts[at] === "-C" ||
    (texts[at] === "-c" &&
      /^(?:color\.\w+|commit\.gpgsign|core\.quotepath|user\.(?:email|name))=/i.test(texts[at + 1] ?? ""))
  return safe ? settings(texts, at + 2) : at
}

// Programs that get nothing of what the commands beside them print.
const BESIDE = new Set([
  ...[
    "bun",
    "bunx",
    "cargo",
    "cd",
    "chmod",
    "cp",
    "curl",
    "deno",
    "docker",
    "exit",
    "false",
    "gh",
    "git",
    "go",
    "kill",
    "ln",
  ],
  ...["make", "mkdir", "mv", "node", "npm", "npx", "pnpm", "pwd", "pytest", "python", "python3", "rm", "rsync", "scp"],
  ...["sleep", "touch", "true", "tsc", "which", "yarn"],
])
function beside(words: readonly Word[]) {
  const texts = words.map((word) => word.text)
  const start = started(texts)
  return BESIDE.has(texts[start]) || programOf(texts, start, start + 1) !== undefined
}

/**
 * Whether a command takes names of files from a file or from what it is given, or puts what it prints in a file for
 * others (`git add --pathspec-from-file=a`, `git log --output=a`, `sort --files0-from=a`). An option can be cut short.
 * `git format-patch --stdout` and `--output-directory` do neither.
 */
export function lists(words: readonly string[]) {
  const name = path.basename(words[started(words)] ?? "")
  if (name === "git") return words.some((word) => /^--(?:pathspec|ou(?!tput-[di])|std(?!ou))/.test(word))
  return /^(?:sort|wc)$/.test(name) && words.some((word) => /^--f(?!ie)/.test(word))
}

// Whether a command opens no file by a text that another one keeps in a repository or on GitHub, or in a file of code,
// and starts nothing that may.
function harmless(words: readonly Word[], program: Program | undefined, keeps: "text" | "code") {
  const texts = words.map((word) => word.text)
  if (/^(?:cd|exit|false|mkdir|pwd|sleep|touch|true)$/.test(texts[0])) return true
  if (program?.runs || (keeps === "code" && program?.keeps === "text")) return false
  if (texts[0] !== "git" || program?.keeps === "text") return program !== undefined
  if (lists(texts)) return false
  const verb = settings(texts, 1)
  if (keeps === "code")
    return (
      /^(?:add|diff|status)$/.test(texts[verb]) &&
      texts
        .slice(verb + 1)
        .every(
          (word) =>
            !word.startsWith("-") || /^(?:-[Aspuv]|--(?:cached|check|name-only|short|staged|stat)?)$/.test(word),
        )
    )
  return /^(?:add|branch|checkout|fetch|log|pull|push|status|switch)$/.test(texts[verb])
}

function shallow(words: readonly Word[]) {
  const [name, ...rest] = words.map((word) => word.text)
  if (words.some((word) => word.several)) return false
  const options = rest.filter((word) => word.startsWith("-"))
  const depth = name === "find" ? "-maxdepth" : "-L"
  if (options.filter((word) => word === depth).length !== 1 || !/^[01]$/.test(rest[rest.indexOf(depth) + 1]))
    return false
  if (name === "tree") return options.every((word) => /^(?:-L|-[CDFadfghipstu]+|--(?:dirsfirst|noreport))$/.test(word))
  return name === "find" && options.every((word) => FIND_LISTS.test(word))
}
const FIND_LISTS = /^-(?:a|and|empty|i?name|i?path|maxdepth|mindepth|mtime|not|o|or|print0?|size|type)$/

// None where what lies in a source may go there without the source's own name (`cp -r a/. ~`, `rsync a/ ~`), or where an
// option is not known.
function puts(words: readonly Word[]) {
  const [name, ...rest] = words.map((word) => word.text)
  const letters = COPIES.get(name)
  if (!letters || !words.at(-1)?.home || words.some((word) => word.several)) return []
  const sources = rest.slice(0, -1).filter((word) => !letters.test(word) && !/^--(?:exclude=.*|progress)$/s.test(word))
  const plain = sources.every((word) => /^(?:[\w.@][\w.@-]*:)?(?!\/\/)[\w./~+@][\w./~+@-]*$/.test(word))
  const names = sources.map((word) => path.posix.basename(word.replace(/^[^/]*:/, "")))
  return plain && sources.every((word, index) => !word.endsWith("/") && /^(?!\.{1,2}$)[\w.+@-]+$/.test(names[index]))
    ? names
    : []
}
const COPIES = new Map([
  ["cp", /^-[HLPRafinprv]+$/],
  ["mv", /^-[finv]+$/],
  ["rsync", /^-[Pahnuvz]+$/],
  ["scp", /^-[Cpqrv]+$/],
])
