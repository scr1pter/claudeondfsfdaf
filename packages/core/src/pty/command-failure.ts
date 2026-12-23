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
  return masked(BrainScan.stripHidden(text), input.env)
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
function masked(text: string, env: Env) {
  const named = BrainScan.named(text, env, { code: true }).text
  return BrainScan.secrets(named, {}, { code: true })
    .map((item) => item.value)
    .filter((value) => value.length >= 32)
    .toSorted((a, b) => b.length - a.length)
    .reduce((out, value) => out.replaceAll(value, REDACTED), named)
}
